//! Phase 6 P6-3: one deterministic Model ID / entry-name resolver.
//!
//! Bent's decisions (final, recorded in PHASE_6_PLAN.md P6-3):
//! 1. COL is name-first (implemented in `col_index::resolve_candidates`):
//!    an exact model-name match in the COL index is used even when the
//!    header Model ID differs; the header ID is only used when the name is
//!    not found. Discrepancies stay in provenance.
//! 2. Duplicate Model ID definitions and cross-archive entry-name
//!    conflicts are decided by, in order: (a) IDE category
//!    map/core/gameplay above samp/unreferenced, (b) completeness of the
//!    resolved DFF/TXD/COL relations, (c) `gta.dat` discovery order,
//!    (d) a stable recorded tiebreak (file + line for definitions;
//!    archive path + entry index for entries). Losing definitions and
//!    entries stay stored and visible; nothing is deleted or merged and
//!    no Model ID is changed or invented.
//!
//! Baseline behaviour this replaces (three different precedences):
//! * IDE import (`img_name_lookup`): first row the query happened to
//!   return won (`or_insert`, no ORDER BY) — non-deterministic.
//! * Runtime reads (convert/explorer/commands): `ORDER BY e.id DESC`,
//!   i.e. the most recently scanned archive won.
//! * Explorer list: `GROUP BY e.name_lower` picked an arbitrary joined
//!   IDE row; `model_details` picked the newest IDE definition
//!   (`ORDER BY m.id DESC`), i.e. the most recently imported file won.
//! All of those paths now call this module. Decisions are derived
//! deterministically from current DB state (never persisted as a stale
//! copy) and every decision carries the winner, the losers, the deciding
//! factor and a human-readable reason for UI/report audit.
//!
//! Evidence for category / discovery order, in order of preference:
//! the latest IDE discovery snapshot (category + position in its file
//! list, which is gta.dat order for map files), the category/order
//! recorded at import time (migration 0009), a path heuristic for the
//! well-known files (SAMP.ide, default/txdcut, vehicles/peds), else
//! "unknown". Unknown category ranks with samp/unreferenced (not proven
//! map/core/gameplay) and unknown discovery order sorts last; both are
//! named in the reason instead of being hidden. Since P7-1c, completeness
//! built from frozen relations of a stale category is flagged
//! (`relations_stale`) and named in every decision reason instead of
//! being used silently; the precedence order itself is unchanged.
//! Archive discovery order
//! comes from the `IMG` lines of the gta.dat named by the latest IDE
//! discovery snapshot; archives not declared there (models/*.img
//! candidates) sort after declared ones, by path.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use crate::error::AppResult;

pub const CATEGORY_UNKNOWN: &str = "unknown";
/// Discovery order used when an archive/IDE file has no known position.
pub const ORDER_UNKNOWN: i64 = i64::MAX / 4;

const REPORT_CAP: usize = 5000;

// ------------------------------------------------------------------ types

/// One IDE definition with every resolver factor attached.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IdeDefinition {
    pub ide_model_id: i64,
    pub model_id: i64,
    pub model_name: String,
    pub txd_name: String,
    pub section: String,
    pub file_name: String,
    pub source_path: String,
    pub line_no: i64,
    /// map | core | gameplay | samp | unreferenced | unknown
    pub category: String,
    /// snapshot | import | path-heuristic | unknown
    pub category_source: String,
    /// Position in discovery order; None = unknown (sorts last).
    pub discovery_order: Option<i64>,
    pub dff_resolved: bool,
    pub txd_resolved: bool,
    pub col_resolved: bool,
    /// Resolved DFF+TXD+COL relations, 0..=3 (stored relation flags).
    pub completeness: i64,
    /// P7-1c: the frozen relations behind `completeness` predate the
    /// last IMG scan for this definition's category (coverage stale), so
    /// the completeness value is marked stale wherever it is shown or
    /// used to decide, never used silently.
    pub relations_stale: bool,
}

impl IdeDefinition {
    pub fn describe(&self) -> String {
        format!(
            "'{}' (txd '{}') di {} section {} baris {} [kategori {} via {}, discovery {}, relasi {}/3{}]",
            self.model_name,
            self.txd_name,
            self.file_name,
            self.section,
            self.line_no,
            self.category,
            self.category_source,
            self.discovery_order
                .map(|o| o.to_string())
                .unwrap_or_else(|| "tidak diketahui".to_string()),
            self.completeness,
            if self.relations_stale {
                ", relasi frozen BASI (stale: kategori belum diimpor ulang sejak scan IMG terakhir)"
            } else {
                ""
            }
        )
    }
}

/// Recorded decision for one Model ID (or one model name): winner,
/// losers (still stored), deciding factor and reason.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DefinitionDecision {
    pub model_id: i64,
    pub model_name: String,
    pub chosen: IdeDefinition,
    pub losers: Vec<IdeDefinition>,
    /// tunggal | kategori | kelengkapan | discovery | file-baris
    pub deciding_factor: String,
    pub reason: String,
}

/// One IMG entry candidate for an entry name.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntryCandidate {
    pub entry_id: i64,
    pub entry_name: String,
    pub archive_path: String,
    pub archive_label: String,
    pub index_no: i64,
    pub size_bytes: i64,
    pub offset_bytes: i64,
    /// gta.dat IMG order; None = not declared / unknown (sorts last).
    pub discovery_order: Option<i64>,
    pub is_duplicate: bool,
}

impl EntryCandidate {
    pub fn describe(&self) -> String {
        format!(
            "{} di {} ({}) [discovery {}, index {}]",
            self.entry_name,
            self.archive_label,
            self.archive_path,
            self.discovery_order
                .map(|o| o.to_string())
                .unwrap_or_else(|| "tidak diketahui".to_string()),
            self.index_no
        )
    }
}

/// Recorded decision for one entry name held by several archives.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EntryDecision {
    pub name: String,
    pub chosen: EntryCandidate,
    pub losers: Vec<EntryCandidate>,
    /// tunggal | discovery | arsip-index
    pub deciding_factor: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResolverEvidence {
    pub snapshot_id: Option<i64>,
    pub gta_dat: Option<String>,
    pub gta_dat_readable: bool,
    pub declared_img_archives: Vec<String>,
    /// Definitions per category actually used by the resolver.
    pub definitions_by_category: BTreeMap<String, i64>,
    /// Definitions per category evidence source.
    pub category_sources: BTreeMap<String, i64>,
    /// P7-1c: categories whose frozen relations are stale; completeness
    /// of definitions in them is flagged, not used silently.
    pub stale_categories: Vec<String>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColLiveSummary {
    pub definitions: i64,
    /// Body-valid links only (P7-1a); header-only/malformed are separate.
    pub resolved: i64,
    pub body_valid: i64,
    pub header_only: i64,
    pub malformed: i64,
    pub phase6_baseline_col_link: i64,
    pub body_valid_delta_vs_baseline: i64,
    pub pair_delta_vs_baseline: i64,
    pub by_status: BTreeMap<String, i64>,
    /// Name-first resolutions whose chosen header ID differs from the IDE
    /// Model ID (the former name-vs-ID conflicts, now resolved by name).
    pub header_mismatch: i64,
    /// Resolutions where the Model ID also points at a different COL
    /// model that was deliberately not used (name-first).
    pub id_points_elsewhere: i64,
    /// Name matched several distinct COL models (different header IDs).
    pub name_multiple_distinct: i64,
    pub unsupported: i64,
    pub not_in_index: i64,
    pub index_models: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CoverageNumbers {
    pub definitions: i64,
    pub unique_model_ids: i64,
    pub dff_resolved: i64,
    pub txd_resolved: i64,
    pub col_resolved: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResolverReport {
    pub evidence: ResolverEvidence,
    pub coverage: CoverageNumbers,
    pub duplicate_ids_total: i64,
    pub duplicate_decisions: Vec<DefinitionDecision>,
    pub duplicate_decisions_truncated: bool,
    /// How many duplicate decisions each factor decided.
    pub deciding_factors: BTreeMap<String, i64>,
    pub entry_conflict_total: i64,
    pub entry_conflicts: Vec<EntryDecision>,
    pub entry_conflicts_truncated: bool,
    pub col_live: ColLiveSummary,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResolverPage {
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
    pub items: Vec<DefinitionDecision>,
    pub entry_conflict_total: i64,
    pub entry_conflicts: Vec<EntryDecision>,
    pub evidence: ResolverEvidence,
}

// ---------------------------------------------------------------- context

fn normalize_path(path: &str) -> String {
    path.replace('\\', "/").to_ascii_lowercase()
}

/// Category from a well-known path shape, mirroring ide_catalog's
/// WELL_KNOWN_IDES. Map vs unreferenced cannot be told apart without
/// gta.dat, so those stay unknown rather than guessed.
pub fn category_from_path(path: &str) -> Option<&'static str> {
    let norm = normalize_path(path);
    let base = norm.rsplit('/').next().unwrap_or("");
    if base == "samp.ide" && (norm.contains("/samp/") || norm.starts_with("samp/")) {
        return Some(crate::ide_catalog::CATEGORY_SAMP);
    }
    if norm.contains("/data/") || norm.starts_with("data/") {
        match base {
            "default.ide" | "txdcut.ide" => return Some(crate::ide_catalog::CATEGORY_CORE),
            "vehicles.ide" | "peds.ide" => {
                return Some(crate::ide_catalog::CATEGORY_GAMEPLAY)
            }
            _ => {}
        }
    }
    None
}

fn category_rank(category: &str) -> i64 {
    match category {
        "map" | "core" | "gameplay" => 0,
        // samp / unreferenced / unknown: not proven map/core/gameplay.
        _ => 1,
    }
}

/// Snapshot + gta.dat evidence shared by every resolver call in one
/// operation, so import/coverage/explorer/viewer cannot drift apart.
#[derive(Debug, Clone, Default)]
pub struct ResolverContext {
    snapshot_id: Option<i64>,
    gta_dat: Option<String>,
    gta_dat_readable: bool,
    /// normalized IDE source path -> (category, discovery order)
    ide_files: HashMap<String, (String, i64)>,
    /// normalized relative IDE path -> (category, discovery order)
    ide_relative: HashMap<String, (String, i64)>,
    /// IMG references from gta.dat, normalized ("models/gta3.img").
    declared_img: Vec<String>,
    /// P7-1c: categories with stale frozen coverage relations.
    stale_categories: HashSet<String>,
}

impl ResolverContext {
    pub fn load(conn: &Connection) -> AppResult<Self> {
        let mut ctx = ResolverContext {
            stale_categories: crate::img_discovery::stale_category_names(conn),
            ..ResolverContext::default()
        };
        if let Some(discovery) = crate::ide_catalog::latest_discovery(conn)? {
            ctx.snapshot_id = Some(discovery.id);
            ctx.gta_dat = Some(discovery.gta_dat.clone());
            for (idx, file) in discovery.files.iter().enumerate() {
                let value = (file.category.clone(), idx as i64);
                ctx.ide_files.insert(normalize_path(&file.path), value.clone());
                ctx.ide_relative
                    .insert(normalize_path(&file.relative_path), value);
            }
            match std::fs::read_to_string(&discovery.gta_dat) {
                Ok(text) => {
                    ctx.gta_dat_readable = true;
                    ctx.declared_img = crate::img_discovery::parse_gta_dat_img_refs(&text)
                        .iter()
                        .map(|r| normalize_path(r.trim_start_matches("./")))
                        .collect();
                }
                Err(_) => ctx.gta_dat_readable = false,
            }
        }
        Ok(ctx)
    }

    /// (category, source, discovery order) for one IDE source path,
    /// given what was recorded at import time.
    pub fn ide_evidence(
        &self,
        source_path: &str,
        stored_category: &str,
        stored_order: Option<i64>,
    ) -> (String, String, Option<i64>) {
        let norm = normalize_path(source_path);
        if let Some((category, order)) = self.ide_files.get(&norm) {
            return (category.clone(), "snapshot".to_string(), Some(*order));
        }
        // Suffix match against the snapshot relative path, only when it
        // is unambiguous (exactly one candidate).
        let mut suffix_hits: Vec<&(String, i64)> = self
            .ide_relative
            .iter()
            .filter(|(rel, _)| {
                !rel.is_empty()
                    && (norm == **rel || norm.ends_with(&format!("/{rel}")))
            })
            .map(|(_, v)| v)
            .collect();
        suffix_hits.dedup();
        if suffix_hits.len() == 1 {
            let (category, order) = suffix_hits[0];
            return (category.clone(), "snapshot".to_string(), Some(*order));
        }
        if !stored_category.trim().is_empty() {
            return (
                stored_category.trim().to_ascii_lowercase(),
                "import".to_string(),
                stored_order,
            );
        }
        if let Some(category) = category_from_path(source_path) {
            return (
                category.to_string(),
                "path-heuristic".to_string(),
                stored_order,
            );
        }
        (
            CATEGORY_UNKNOWN.to_string(),
            "unknown".to_string(),
            stored_order,
        )
    }

    /// gta.dat discovery order of an IMG archive path, if declared.
    /// Matching is by normalized suffix ("models/gta3.img"), then by a
    /// unique basename among declared archives.
    pub fn archive_order(&self, archive_path: &str) -> Option<i64> {
        let norm = normalize_path(archive_path);
        for (idx, declared) in self.declared_img.iter().enumerate() {
            if norm == *declared || norm.ends_with(&format!("/{declared}")) {
                return Some(idx as i64);
            }
        }
        let base = norm.rsplit('/').next().unwrap_or("");
        let hits: Vec<usize> = self
            .declared_img
            .iter()
            .enumerate()
            .filter(|(_, d)| d.rsplit('/').next().unwrap_or("") == base)
            .map(|(i, _)| i)
            .collect();
        if hits.len() == 1 {
            return Some(hits[0] as i64);
        }
        None
    }

    pub fn evidence(
        &self,
        definitions_by_category: BTreeMap<String, i64>,
        category_sources: BTreeMap<String, i64>,
    ) -> ResolverEvidence {
        let note = match (self.snapshot_id, self.gta_dat_readable) {
            (Some(id), true) => format!(
                "kategori + urutan discovery IDE dari snapshot discovery #{id}; \
                 urutan arsip dari baris IMG gta.dat snapshot itu"
            ),
            (Some(id), false) => format!(
                "kategori + urutan discovery IDE dari snapshot discovery #{id}; \
                 gta.dat snapshot tidak terbaca saat ini, jadi urutan arsip \
                 tidak diketahui dan penentu stabil yang dipakai"
            ),
            (None, _) => "tidak ada snapshot discovery IDE: kategori dari catatan \
                          impor / heuristik path well-known / unknown, urutan \
                          discovery tidak diketahui (jalankan Discover IDE dulu \
                          untuk bukti penuh)"
                .to_string(),
        };
        let mut stale_categories: Vec<String> =
            self.stale_categories.iter().cloned().collect();
        stale_categories.sort();
        ResolverEvidence {
            snapshot_id: self.snapshot_id,
            gta_dat: self.gta_dat.clone(),
            gta_dat_readable: self.gta_dat_readable,
            declared_img_archives: self.declared_img.clone(),
            definitions_by_category,
            category_sources,
            stale_categories,
            note,
        }
    }
}

// ------------------------------------------------------------- definitions

/// The one precedence order for IDE definitions (Bent, P6-3):
/// category, completeness, discovery order, file + line (+ row id as a
/// final stable guard). Returns Less when `a` wins over `b`.
pub fn compare_definitions(a: &IdeDefinition, b: &IdeDefinition) -> Ordering {
    category_rank(&a.category)
        .cmp(&category_rank(&b.category))
        .then_with(|| b.completeness.cmp(&a.completeness))
        .then_with(|| {
            a.discovery_order
                .unwrap_or(ORDER_UNKNOWN)
                .cmp(&b.discovery_order.unwrap_or(ORDER_UNKNOWN))
        })
        .then_with(|| {
            normalize_path(&a.source_path).cmp(&normalize_path(&b.source_path))
        })
        .then_with(|| a.line_no.cmp(&b.line_no))
        .then_with(|| a.ide_model_id.cmp(&b.ide_model_id))
}

/// First factor that separates winner from the best loser.
fn deciding_factor(winner: &IdeDefinition, best_loser: &IdeDefinition) -> &'static str {
    if category_rank(&winner.category) != category_rank(&best_loser.category) {
        "kategori"
    } else if winner.completeness != best_loser.completeness {
        "kelengkapan"
    } else if winner.discovery_order.unwrap_or(ORDER_UNKNOWN)
        != best_loser.discovery_order.unwrap_or(ORDER_UNKNOWN)
    {
        "discovery"
    } else {
        "file-baris"
    }
}

fn factor_reason(
    factor: &str,
    winner: &IdeDefinition,
    best_loser: &IdeDefinition,
) -> String {
    match factor {
        "kategori" => format!(
            "kategori {} di atas {} (map/core/gameplay di atas samp/unreferenced)",
            winner.category, best_loser.category
        ),
        "kelengkapan" => format!(
            "kategori setara ({}), relasi ter-resolve {}/3 melawan {}/3",
            winner.category, winner.completeness, best_loser.completeness
        ),
        "discovery" => format!(
            "kategori dan kelengkapan setara, urutan discovery gta.dat {} melawan {}",
            winner
                .discovery_order
                .map(|o| o.to_string())
                .unwrap_or_else(|| "tidak diketahui".to_string()),
            best_loser
                .discovery_order
                .map(|o| o.to_string())
                .unwrap_or_else(|| "tidak diketahui".to_string())
        ),
        _ => format!(
            "kategori, kelengkapan, dan discovery setara/tidak diketahui; \
             penentu stabil file+baris: {}:{} melawan {}:{}",
            winner.file_name, winner.line_no, best_loser.file_name, best_loser.line_no
        ),
    }
}

/// Pure decision over one candidate set (same Model ID, or same model
/// name for explorer/viewer). Losers stay in the decision, in resolver
/// order, and remain stored in `ide_models`.
pub fn decide_definitions(
    model_id: i64,
    model_name: &str,
    mut candidates: Vec<IdeDefinition>,
) -> Option<DefinitionDecision> {
    if candidates.is_empty() {
        return None;
    }
    candidates.sort_by(compare_definitions);
    let chosen = candidates.remove(0);
    let losers = candidates;
    // P7-1c: stale frozen completeness is named in the reason, never
    // used silently (precedence itself is Bent's P6-3 order, unchanged).
    let stale_note = {
        let mut stale_categories: Vec<&str> = std::iter::once(&chosen)
            .chain(losers.iter())
            .filter(|d| d.relations_stale)
            .map(|d| d.category.as_str())
            .collect();
        stale_categories.sort();
        stale_categories.dedup();
        if stale_categories.is_empty() {
            String::new()
        } else {
            format!(
                "; PERINGATAN: kelengkapan relasi frozen kategori {} basi (stale) —                  nilai relasi berasal dari impor sebelum scan IMG terakhir dan                  belum dihitung ulang; impor ulang semua IDE kategori itu untuk                  keputusan yang segar",
                stale_categories.join(", ")
            )
        }
    };
    let (factor, reason) = match losers.first() {
        None => (
            "tunggal".to_string(),
            format!("definisi tunggal{stale_note}"),
        ),
        Some(best_loser) => {
            let factor = deciding_factor(&chosen, best_loser);
            let reason = format!(
                "terpilih {} karena {}; {} definisi lain tetap tersimpan dan terlihat: {}{}",
                chosen.describe(),
                factor_reason(factor, &chosen, best_loser),
                losers.len(),
                losers
                    .iter()
                    .map(|d| d.describe())
                    .collect::<Vec<_>>()
                    .join("; "),
                stale_note
            );
            (factor.to_string(), reason)
        }
    };
    Some(DefinitionDecision {
        model_id,
        model_name: model_name.to_string(),
        chosen,
        losers,
        deciding_factor: factor,
        reason,
    })
}

const DEFINITION_SELECT: &str = "SELECT m.id, m.model_id, m.model_name, m.txd_name, \
     m.section, m.file_name, s.path, m.line_no, m.category, m.discovery_order, \
     COALESCE((SELECT a.resolved FROM model_assets a \
               WHERE a.ide_model_id = m.id AND a.asset_kind = 'dff'), 0), \
     COALESCE((SELECT a.resolved FROM model_assets a \
               WHERE a.ide_model_id = m.id AND a.asset_kind = 'txd'), 0), \
     COALESCE((SELECT a.resolved FROM model_assets a \
               WHERE a.ide_model_id = m.id AND a.asset_kind = 'col'), 0) \
     FROM ide_models m JOIN asset_sources s ON s.id = m.source_id";

fn definition_from_row(
    ctx: &ResolverContext,
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<IdeDefinition> {
    let source_path: String = row.get(6)?;
    let stored_category: String = row.get(8)?;
    let stored_order: Option<i64> = row.get(9)?;
    let (category, category_source, discovery_order) =
        ctx.ide_evidence(&source_path, &stored_category, stored_order);
    let relations_stale = ctx.stale_categories.contains(&category);
    let dff: i64 = row.get(10)?;
    let txd: i64 = row.get(11)?;
    let col: i64 = row.get(12)?;
    Ok(IdeDefinition {
        ide_model_id: row.get(0)?,
        model_id: row.get(1)?,
        model_name: row.get(2)?,
        txd_name: row.get(3)?,
        section: row.get(4)?,
        file_name: row.get(5)?,
        source_path,
        line_no: row.get(7)?,
        category,
        category_source,
        discovery_order,
        dff_resolved: dff != 0,
        txd_resolved: txd != 0,
        col_resolved: col != 0,
        completeness: (dff != 0) as i64 + (txd != 0) as i64 + (col != 0) as i64,
        relations_stale,
    })
}

fn load_definitions(
    conn: &Connection,
    ctx: &ResolverContext,
    where_clause: &str,
    param: Option<&dyn rusqlite::ToSql>,
) -> AppResult<Vec<IdeDefinition>> {
    let sql = format!("{DEFINITION_SELECT} {where_clause}");
    let mut stmt = conn.prepare(&sql)?;
    let mut out = Vec::new();
    match param {
        Some(p) => {
            let rows = stmt.query_map([p], |r| definition_from_row(ctx, r))?;
            for row in rows {
                out.push(row?);
            }
        }
        None => {
            let rows = stmt.query_map([], |r| definition_from_row(ctx, r))?;
            for row in rows {
                out.push(row?);
            }
        }
    }
    Ok(out)
}

/// Every imported definition with resolver factors (batch paths).
pub fn all_definitions(
    conn: &Connection,
    ctx: &ResolverContext,
) -> AppResult<Vec<IdeDefinition>> {
    load_definitions(conn, ctx, "", None)
}

/// Canonical definition for one Model ID, with losers and reason.
pub fn resolve_model_id(
    conn: &Connection,
    ctx: &ResolverContext,
    model_id: i64,
) -> AppResult<Option<DefinitionDecision>> {
    let defs = load_definitions(
        conn,
        ctx,
        "WHERE m.model_id = ?1",
        Some(&model_id as &dyn rusqlite::ToSql),
    )?;
    let name = defs.first().map(|d| d.model_name.clone()).unwrap_or_default();
    Ok(decide_definitions(model_id, &name, defs))
}

/// Canonical definition for one model name (explorer/viewer/studio
/// library entry point: a DFF name may have several definitions, even
/// with different Model IDs; the same factor order decides).
pub fn resolve_model_name(
    conn: &Connection,
    ctx: &ResolverContext,
    model_name: &str,
) -> AppResult<Option<DefinitionDecision>> {
    let defs = load_definitions(
        conn,
        ctx,
        "WHERE m.model_name COLLATE NOCASE = ?1",
        Some(&model_name as &dyn rusqlite::ToSql),
    )?;
    let model_id = defs.first().map(|d| d.model_id).unwrap_or(0);
    let mut decision = decide_definitions(model_id, model_name, defs);
    if let Some(d) = decision.as_mut() {
        d.model_id = d.chosen.model_id;
    }
    Ok(decision)
}

/// Decisions for every duplicate Model ID, ordered by Model ID.
pub fn duplicate_decisions(
    conn: &Connection,
    ctx: &ResolverContext,
) -> AppResult<Vec<DefinitionDecision>> {
    let defs = all_definitions(conn, ctx)?;
    let mut by_id: BTreeMap<i64, Vec<IdeDefinition>> = BTreeMap::new();
    for def in defs {
        by_id.entry(def.model_id).or_default().push(def);
    }
    let mut out = Vec::new();
    for (model_id, group) in by_id {
        if group.len() > 1 {
            let name = group[0].model_name.clone();
            if let Some(decision) = decide_definitions(model_id, &name, group) {
                out.push(decision);
            }
        }
    }
    Ok(out)
}

// ----------------------------------------------------------------- entries

/// The one precedence order for entry-name conflicts (Bent, P6-3):
/// gta.dat archive discovery order, then the stable recorded tiebreak
/// archive path + entry index (+ entry id as a final guard). Returns
/// Less when `a` wins over `b`.
pub fn compare_entries(a: &EntryCandidate, b: &EntryCandidate) -> Ordering {
    a.discovery_order
        .unwrap_or(ORDER_UNKNOWN)
        .cmp(&b.discovery_order.unwrap_or(ORDER_UNKNOWN))
        .then_with(|| {
            normalize_path(&a.archive_path).cmp(&normalize_path(&b.archive_path))
        })
        .then_with(|| a.index_no.cmp(&b.index_no))
        .then_with(|| a.entry_id.cmp(&b.entry_id))
}

/// Pure decision over the candidates of one entry name.
pub fn decide_entry(name: &str, mut candidates: Vec<EntryCandidate>) -> Option<EntryDecision> {
    if candidates.is_empty() {
        return None;
    }
    candidates.sort_by(compare_entries);
    let chosen = candidates.remove(0);
    let losers = candidates;
    let (factor, reason) = match losers.first() {
        None => ("tunggal".to_string(), "entry tunggal".to_string()),
        Some(best_loser) => {
            let by_discovery = chosen.discovery_order.unwrap_or(ORDER_UNKNOWN)
                != best_loser.discovery_order.unwrap_or(ORDER_UNKNOWN);
            let factor = if by_discovery { "discovery" } else { "arsip-index" };
            let why = if by_discovery {
                format!(
                    "urutan discovery arsip gta.dat {} melawan {}",
                    chosen
                        .discovery_order
                        .map(|o| o.to_string())
                        .unwrap_or_else(|| "tidak diketahui".to_string()),
                    best_loser
                        .discovery_order
                        .map(|o| o.to_string())
                        .unwrap_or_else(|| "tidak diketahui".to_string())
                )
            } else {
                "urutan discovery setara/tidak diketahui; penentu stabil \
                 path arsip + index entry"
                    .to_string()
            };
            (
                factor.to_string(),
                format!(
                    "terpilih {} karena {}; {} kandidat lain tetap tersimpan dan terlihat: {}",
                    chosen.describe(),
                    why,
                    losers.len(),
                    losers
                        .iter()
                        .map(|c| c.describe())
                        .collect::<Vec<_>>()
                        .join("; ")
                ),
            )
        }
    };
    Some(EntryDecision {
        name: name.to_string(),
        chosen,
        losers,
        deciding_factor: factor,
        reason,
    })
}

/// SQL fragment: the scan whose entries represent each archive — the
/// newest *completed* scan only (P7-1c). Entries belonging to a partial,
/// cancelled, failed, or still-running scan never represent the archive:
/// they are not shown or resolved as if the scan had completed. An
/// archive that was never completed contributes no entries until a scan
/// really completes. Alias `r` is the scan_runs join.
pub const LATEST_IMG_SCAN: &str = "r.kind = 'img' AND r.status = 'completed' \
    AND r.id = (SELECT r2.id FROM scan_runs r2 \
                WHERE r2.source_id = r.source_id AND r2.kind = 'img' \
                  AND r2.status = 'completed' \
                ORDER BY r2.id DESC LIMIT 1)";

const ENTRY_SELECT: &str = "SELECT e.id, e.name, s.path, s.label, e.index_no, \
     e.size_bytes, e.offset_bytes, e.is_duplicate \
     FROM img_entries e \
     JOIN scan_runs r ON r.id = e.scan_id \
     JOIN asset_sources s ON s.id = e.source_id";

fn entry_from_row(
    ctx: &ResolverContext,
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<EntryCandidate> {
    let archive_path: String = row.get(2)?;
    let discovery_order = ctx.archive_order(&archive_path);
    Ok(EntryCandidate {
        entry_id: row.get(0)?,
        entry_name: row.get(1)?,
        archive_path,
        archive_label: row.get(3)?,
        index_no: row.get(4)?,
        size_bytes: row.get(5)?,
        offset_bytes: row.get(6)?,
        discovery_order,
        is_duplicate: row.get::<_, i64>(7)? != 0,
    })
}

/// All readable candidates for one entry name, in resolver order
/// (winner first). Only bounds-ok entries can win.
pub fn entry_candidates(
    conn: &Connection,
    ctx: &ResolverContext,
    entry_name: &str,
) -> AppResult<Vec<EntryCandidate>> {
    let sql = format!(
        "{ENTRY_SELECT} WHERE e.name_lower = ?1 AND e.bounds_ok = 1 AND {LATEST_IMG_SCAN}"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![entry_name.trim().to_ascii_lowercase()], |r| {
        entry_from_row(ctx, r)
    })?;
    let mut out: Vec<EntryCandidate> = rows.collect::<Result<Vec<_>, _>>()?;
    out.sort_by(compare_entries);
    Ok(out)
}

/// The winning entry for a name, with the full recorded decision.
pub fn resolve_entry(
    conn: &Connection,
    ctx: &ResolverContext,
    entry_name: &str,
) -> AppResult<Option<EntryDecision>> {
    let candidates = entry_candidates(conn, ctx, entry_name)?;
    Ok(decide_entry(entry_name, candidates))
}

/// Batch winner lookup for IDE import: name_lower -> decision, for every
/// readable entry name. One query; the same order as `resolve_entry`.
pub fn entry_decisions_by_name(
    conn: &Connection,
    ctx: &ResolverContext,
) -> AppResult<HashMap<String, EntryDecision>> {
    entry_decisions_filtered(conn, ctx, None)
}

/// Same batch lookup restricted to one extension (explorer DFF list),
/// so paging the library does not decide every TXD/COL name too.
pub fn entry_decisions_by_extension(
    conn: &Connection,
    ctx: &ResolverContext,
    extension: &str,
) -> AppResult<HashMap<String, EntryDecision>> {
    entry_decisions_filtered(conn, ctx, Some(extension))
}

fn entry_decisions_filtered(
    conn: &Connection,
    ctx: &ResolverContext,
    extension: Option<&str>,
) -> AppResult<HashMap<String, EntryDecision>> {
    let ext_filter = match extension {
        Some(ext) if ext.chars().all(|c| c.is_ascii_alphanumeric()) => {
            format!(" AND e.extension = '{ext}'")
        }
        _ => String::new(),
    };
    let sql = format!(
        "SELECT e.name_lower, e.id, e.name, s.path, s.label, e.index_no, \
                e.size_bytes, e.offset_bytes, e.is_duplicate \
         FROM img_entries e \
         JOIN scan_runs r ON r.id = e.scan_id \
         JOIN asset_sources s ON s.id = e.source_id \
         WHERE e.bounds_ok = 1 AND {LATEST_IMG_SCAN}{ext_filter}"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |row| {
        let lower: String = row.get(0)?;
        let archive_path: String = row.get(3)?;
        let discovery_order = ctx.archive_order(&archive_path);
        Ok((
            lower,
            EntryCandidate {
                entry_id: row.get(1)?,
                entry_name: row.get(2)?,
                archive_path,
                archive_label: row.get(4)?,
                index_no: row.get(5)?,
                size_bytes: row.get(6)?,
                offset_bytes: row.get(7)?,
                discovery_order,
                is_duplicate: row.get::<_, i64>(8)? != 0,
            },
        ))
    })?;
    let mut grouped: HashMap<String, Vec<EntryCandidate>> = HashMap::new();
    for row in rows {
        let (lower, candidate) = row?;
        grouped.entry(lower).or_default().push(candidate);
    }
    let mut out = HashMap::new();
    for (lower, candidates) in grouped {
        if let Some(decision) = decide_entry(&lower, candidates) {
            out.insert(lower, decision);
        }
    }
    Ok(out)
}

/// Every entry name held by more than one archive, with its decision,
/// ordered by name. Same-archive duplicates are included as losers but
/// do not by themselves make a cross-archive conflict.
pub fn entry_conflicts(
    conn: &Connection,
    ctx: &ResolverContext,
) -> AppResult<Vec<EntryDecision>> {
    let by_name = entry_decisions_by_name(conn, ctx)?;
    let mut out: Vec<EntryDecision> = by_name
        .into_values()
        .filter(|d| {
            let mut archives: HashSet<String> = HashSet::new();
            archives.insert(normalize_path(&d.chosen.archive_path));
            for loser in &d.losers {
                archives.insert(normalize_path(&loser.archive_path));
            }
            archives.len() > 1
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

// ------------------------------------------------------------------ report

fn coverage_numbers(conn: &Connection) -> AppResult<CoverageNumbers> {
    let scalar = |sql: &str| -> AppResult<i64> { Ok(conn.query_row(sql, [], |r| r.get(0))?) };
    Ok(CoverageNumbers {
        definitions: scalar("SELECT COUNT(*) FROM ide_models")?,
        unique_model_ids: scalar("SELECT COUNT(DISTINCT model_id) FROM ide_models")?,
        dff_resolved: scalar(
            "SELECT COUNT(*) FROM model_assets WHERE asset_kind = 'dff' AND resolved = 1",
        )?,
        txd_resolved: scalar(
            "SELECT COUNT(*) FROM model_assets WHERE asset_kind = 'txd' AND resolved = 1",
        )?,
        col_resolved: scalar(
            "SELECT COUNT(*) FROM model_assets WHERE asset_kind = 'col' AND resolved = 1",
        )?,
    })
}

/// Live COL summary: every definition re-resolved against the current
/// index with the name-first rule, independent of the stored relation
/// flags (so a stale stored relation cannot hide the real outcome).
fn col_live_summary(
    conn: &Connection,
    ctx: &ResolverContext,
) -> AppResult<ColLiveSummary> {
    let lookup = crate::col_index::ColIndexLookup::load_with_context(conn, ctx)?;
    let definitions: Vec<(i64, String)> = {
        let mut stmt =
            conn.prepare("SELECT model_id, model_name FROM ide_models ORDER BY id")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let mut by_status: BTreeMap<String, i64> = BTreeMap::new();
    let mut resolved = 0i64;
    let mut header_only = 0i64;
    let mut malformed = 0i64;
    let mut header_mismatch = 0i64;
    let mut id_points_elsewhere = 0i64;
    let mut name_multiple_distinct = 0i64;
    for (model_id, model_name) in &definitions {
        let res = lookup.resolve(model_name, *model_id);
        *by_status.entry(res.status.clone()).or_insert(0) += 1;
        if res.resolved {
            resolved += 1;
        }
        if res.is_header_only() {
            header_only += 1;
        }
        if res.is_malformed() {
            malformed += 1;
        }
        if res.header_mismatch {
            header_mismatch += 1;
        }
        if res.id_points_elsewhere {
            id_points_elsewhere += 1;
        }
        if res.name_multiple_distinct {
            name_multiple_distinct += 1;
        }
    }
    let count = |pred: &dyn Fn(&str) -> bool| -> i64 {
        by_status
            .iter()
            .filter(|(k, _)| pred(k))
            .map(|(_, v)| *v)
            .sum()
    };
    Ok(ColLiveSummary {
        definitions: definitions.len() as i64,
        resolved,
        body_valid: resolved,
        header_only,
        malformed,
        phase6_baseline_col_link: crate::col_index::PHASE6_BASELINE_COL_LINK,
        body_valid_delta_vs_baseline: resolved - crate::col_index::PHASE6_BASELINE_COL_LINK,
        pair_delta_vs_baseline: resolved + header_only
            - crate::col_index::PHASE6_BASELINE_COL_LINK,
        unsupported: count(&|k| k.starts_with("unsupported")),
        not_in_index: count(&|k| k == "not-in-index"),
        by_status,
        header_mismatch,
        id_points_elsewhere,
        name_multiple_distinct,
        index_models: lookup.total,
    })
}

/// Full resolver report for UI export and the Windows validation script.
/// Read-only.
pub fn report(conn: &Connection) -> AppResult<ResolverReport> {
    let ctx = ResolverContext::load(conn)?;
    let defs = all_definitions(conn, &ctx)?;
    let mut by_category: BTreeMap<String, i64> = BTreeMap::new();
    let mut by_source: BTreeMap<String, i64> = BTreeMap::new();
    for def in &defs {
        *by_category.entry(def.category.clone()).or_insert(0) += 1;
        *by_source.entry(def.category_source.clone()).or_insert(0) += 1;
    }

    let mut decisions = duplicate_decisions(conn, &ctx)?;
    let duplicate_ids_total = decisions.len() as i64;
    let mut deciding_factors: BTreeMap<String, i64> = BTreeMap::new();
    for decision in &decisions {
        *deciding_factors
            .entry(decision.deciding_factor.clone())
            .or_insert(0) += 1;
    }
    let duplicate_truncated = decisions.len() > REPORT_CAP;
    decisions.truncate(REPORT_CAP);

    let mut conflicts = entry_conflicts(conn, &ctx)?;
    let entry_conflict_total = conflicts.len() as i64;
    let conflicts_truncated = conflicts.len() > REPORT_CAP;
    conflicts.truncate(REPORT_CAP);

    Ok(ResolverReport {
        evidence: ctx.evidence(by_category, by_source),
        coverage: coverage_numbers(conn)?,
        duplicate_ids_total,
        duplicate_decisions: decisions,
        duplicate_decisions_truncated: duplicate_truncated,
        deciding_factors,
        entry_conflict_total,
        entry_conflicts: conflicts,
        entry_conflicts_truncated: conflicts_truncated,
        col_live: col_live_summary(conn, &ctx)?,
    })
}

/// Paginated duplicate decisions for the IDE view (full audit, not just
/// the first 60), plus the cross-archive entry conflicts.
pub fn decisions_page(
    conn: &Connection,
    limit: Option<i64>,
    offset: Option<i64>,
) -> AppResult<ResolverPage> {
    let ctx = ResolverContext::load(conn)?;
    let defs = all_definitions(conn, &ctx)?;
    let mut by_category: BTreeMap<String, i64> = BTreeMap::new();
    let mut by_source: BTreeMap<String, i64> = BTreeMap::new();
    for def in &defs {
        *by_category.entry(def.category.clone()).or_insert(0) += 1;
        *by_source.entry(def.category_source.clone()).or_insert(0) += 1;
    }
    let decisions = duplicate_decisions(conn, &ctx)?;
    let total = decisions.len() as i64;
    let limit = limit.unwrap_or(20).clamp(1, 200);
    let offset = offset.unwrap_or(0).max(0);
    let start = (offset as usize).min(decisions.len());
    let end = (start + limit as usize).min(decisions.len());
    let items = decisions[start..end].to_vec();

    let mut conflicts = entry_conflicts(conn, &ctx)?;
    let entry_conflict_total = conflicts.len() as i64;
    conflicts.truncate(200);

    Ok(ResolverPage {
        total,
        limit,
        offset,
        items,
        entry_conflict_total,
        entry_conflicts: conflicts,
        evidence: ctx.evidence(by_category, by_source),
    })
}

/// Category + discovery order to record for an IDE file being imported
/// now (migration 0009 columns). Empty category = unknown.
pub fn import_evidence(
    conn: &Connection,
    source_path: &str,
) -> AppResult<(String, Option<i64>)> {
    let ctx = ResolverContext::load(conn)?;
    let (category, _source, order) = ctx.ide_evidence(source_path, "", None);
    if category == CATEGORY_UNKNOWN {
        Ok((String::new(), order))
    } else {
        Ok((category, order))
    }
}

/// Existence check used by TXD tiers: any readable entry with this name
/// in an archive's latest completed scan (P7-1c: partial/cancelled entry
/// rows do not count as present).
pub fn entry_exists(conn: &Connection, entry_name: &str) -> AppResult<bool> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM img_entries e JOIN scan_runs r ON r.id = e.scan_id
             WHERE e.name_lower = ?1 AND e.bounds_ok = 1
               AND r.kind = 'img' AND r.status = 'completed'
               AND r.id = (SELECT r2.id FROM scan_runs r2
                            WHERE r2.source_id = r.source_id AND r2.kind = 'img'
                              AND r2.status = 'completed'
                            ORDER BY r2.id DESC LIMIT 1)
             LIMIT 1",
            params![entry_name.trim().to_ascii_lowercase()],
            |r| r.get(0),
        )
        .optional()?;
    Ok(found.is_some())
}

// ------------------------------------------------------------------ tests

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assets::{explorer, store};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    fn def(
        row: i64,
        category: &str,
        completeness: i64,
        order: Option<i64>,
        path: &str,
        line: i64,
    ) -> IdeDefinition {
        IdeDefinition {
            ide_model_id: row,
            model_id: 100,
            model_name: "house".to_string(),
            txd_name: "house".to_string(),
            section: "objs".to_string(),
            file_name: path.rsplit('/').next().unwrap_or(path).to_string(),
            source_path: path.to_string(),
            line_no: line,
            category: category.to_string(),
            category_source: "snapshot".to_string(),
            discovery_order: order,
            dff_resolved: completeness > 0,
            txd_resolved: completeness > 1,
            col_resolved: completeness > 2,
            completeness,
            relations_stale: false,
        }
    }

    #[test]
    fn precedence_factors_in_bent_order() {
        // (a) category: map/core/gameplay above samp/unreferenced, even
        // when the samp definition is more complete and earlier.
        let map = def(1, "map", 0, Some(9), "data/maps/a.ide", 5);
        let samp = def(2, "samp", 3, Some(0), "SAMP/SAMP.ide", 2);
        let d = decide_definitions(100, "house", vec![samp.clone(), map.clone()]).unwrap();
        assert_eq!(d.chosen.ide_model_id, 1);
        assert_eq!(d.deciding_factor, "kategori");
        assert_eq!(d.losers.len(), 1, "loser kept in decision");
        for core_like in ["core", "gameplay"] {
            let a = def(3, core_like, 0, None, "data/x.ide", 1);
            let b = def(4, "unreferenced", 3, Some(0), "data/y.ide", 1);
            assert_eq!(
                decide_definitions(100, "house", vec![b, a]).unwrap().chosen.ide_model_id,
                3,
                "{core_like} above unreferenced"
            );
        }
        // (b) completeness within the same category group.
        let complete = def(5, "map", 3, Some(9), "data/maps/b.ide", 5);
        let partial = def(6, "core", 1, Some(0), "data/default.ide", 2);
        let d = decide_definitions(100, "house", vec![partial, complete]).unwrap();
        assert_eq!(d.chosen.ide_model_id, 5);
        assert_eq!(d.deciding_factor, "kelengkapan");
        // (c) discovery order when category + completeness tie.
        let early = def(7, "map", 2, Some(1), "data/maps/z.ide", 9);
        let late = def(8, "map", 2, Some(4), "data/maps/a.ide", 1);
        let d = decide_definitions(100, "house", vec![late, early]).unwrap();
        assert_eq!(d.chosen.ide_model_id, 7);
        assert_eq!(d.deciding_factor, "discovery");
        // Unknown discovery sorts after known.
        let known = def(9, "map", 2, Some(50), "data/maps/z.ide", 9);
        let unknown = def(10, "map", 2, None, "data/maps/a.ide", 1);
        assert_eq!(
            decide_definitions(100, "house", vec![unknown, known]).unwrap().chosen.ide_model_id,
            9
        );
        // (d) stable file + line last.
        let first_line = def(11, "unknown", 1, None, "x/a.ide", 3);
        let second_line = def(12, "unknown", 1, None, "x/a.ide", 7);
        let other_file = def(13, "unknown", 1, None, "x/b.ide", 1);
        let d = decide_definitions(100, "house", vec![other_file, second_line, first_line]).unwrap();
        assert_eq!(d.chosen.ide_model_id, 11);
        assert_eq!(d.deciding_factor, "file-baris");
        assert_eq!(d.losers.len(), 2);
    }

    #[test]
    fn samp_vs_map_overlap_is_explicit() {
        // The known SAMP-vs-map overlap: same Model ID defined by a map
        // IDE and SAMP.ide. Map wins by category; samp definition stays.
        let samp = def(1, "samp", 3, Some(20), "SAMP/SAMP.ide", 10);
        let map = def(2, "map", 3, Some(3), "data/maps/LAs.IDE", 40);
        let d = decide_definitions(19000, "samp_obj", vec![samp, map]).unwrap();
        assert_eq!(d.chosen.category, "map");
        assert_eq!(d.losers[0].category, "samp");
        assert!(d.reason.contains("kategori map di atas samp"), "{}", d.reason);
        assert!(d.reason.contains("tetap tersimpan"), "{}", d.reason);
    }

    fn entry(id: i64, archive: &str, order: Option<i64>, index: i64) -> EntryCandidate {
        EntryCandidate {
            entry_id: id,
            entry_name: "barrier.txd".to_string(),
            archive_path: archive.to_string(),
            archive_label: archive.rsplit('/').next().unwrap_or(archive).to_string(),
            index_no: index,
            size_bytes: 10,
            offset_bytes: 2048,
            discovery_order: order,
            is_duplicate: false,
        }
    }

    #[test]
    fn entry_precedence_discovery_then_stable() {
        // gta_int declared before gta3 in gta.dat wins even though its
        // path sorts later and it was scanned last (higher entry id).
        let int = entry(99, "models/gta_int.img", Some(0), 5);
        let gta3 = entry(3, "models/gta3.img", Some(1), 1);
        let d = decide_entry("barrier.txd", vec![gta3, int]).unwrap();
        assert_eq!(d.chosen.archive_label, "gta_int.img");
        assert_eq!(d.deciding_factor, "discovery");
        // No discovery evidence: stable archive path + index.
        let a = entry(50, "models/a.img", None, 9);
        let b = entry(2, "models/b.img", None, 0);
        let d = decide_entry("barrier.txd", vec![b, a]).unwrap();
        assert_eq!(d.chosen.archive_label, "a.img");
        assert_eq!(d.deciding_factor, "arsip-index");
        // Same archive duplicates: lower index wins.
        let first = entry(7, "models/a.img", Some(0), 1);
        let second = entry(8, "models/a.img", Some(0), 4);
        assert_eq!(
            decide_entry("barrier.txd", vec![second, first]).unwrap().chosen.entry_id,
            7
        );
    }

    fn temp_install(tag: &str) -> PathBuf {
        static SEQ: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "object-explorer-p63-{}-{tag}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        std::fs::create_dir_all(root.join("data/maps")).unwrap();
        std::fs::create_dir_all(root.join("models")).unwrap();
        std::fs::create_dir_all(root.join("SAMP")).unwrap();
        root
    }

    fn write_img(path: &Path, entries: &[(&str, u8)]) {
        let mut buf = vec![0u8; 2048 * (entries.len() + 1)];
        buf[0..4].copy_from_slice(b"VER2");
        buf[4..8].copy_from_slice(&(entries.len() as u32).to_le_bytes());
        for (i, (name, fill)) in entries.iter().enumerate() {
            let base = 8 + i * 32;
            buf[base..base + 4].copy_from_slice(&((i + 1) as u32).to_le_bytes());
            buf[base + 4..base + 8].copy_from_slice(&1u32.to_le_bytes());
            buf[base + 8..base + 8 + name.len()].copy_from_slice(name.as_bytes());
            let at = 2048 * (i + 1);
            buf[at..at + 16].copy_from_slice(&[*fill; 16]);
        }
        std::fs::write(path, buf).unwrap();
    }

    /// Install fixture: gta.dat declares gta_int.img before gta3.img and
    /// map IDEs a.ide before b.ide; SAMP.ide overlaps Model ID 100.
    fn fixture(tag: &str) -> (PathBuf, Connection) {
        let root = temp_install(tag);
        std::fs::write(
            root.join("data/gta.dat"),
            "IMG MODELS\\GTA_INT.IMG\nIMG MODELS\\GTA3.IMG\nIDE DATA\\MAPS\\A.IDE\nIDE DATA\\MAPS\\B.IDE\n",
        )
        .unwrap();
        std::fs::write(
            root.join("data/maps/a.ide"),
            "objs\n100, house, house, 100, 0\n200, shared, shared, 100, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            root.join("data/maps/b.ide"),
            "objs\n200, shared, missing_txd, 100, 0\n300, only_b, only_b, 100, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            root.join("SAMP/SAMP.ide"),
            "objs\n100, samp_house, samp_house, 100, 0\nend\n",
        )
        .unwrap();
        write_img(
            &root.join("models/gta3.img"),
            &[("house.dff", 1), ("house.txd", 2), ("shared.dff", 3), ("barrier.txd", 4)],
        );
        write_img(
            &root.join("models/gta_int.img"),
            &[("barrier.txd", 9), ("samp_house.dff", 5), ("samp_house.txd", 6)],
        );
        let mut conn = crate::db::open_in_memory().unwrap();
        let cancel = AtomicBool::new(false);
        // Scan/import in the "wrong" order on purpose: gta3 first,
        // SAMP before map. Resolver outcome must not follow import order.
        store::import_img(&mut conn, &root.join("models/gta3.img"), &cancel).unwrap();
        store::import_img(&mut conn, &root.join("models/gta_int.img"), &cancel).unwrap();
        crate::ide_catalog::discover(&conn, &root.join("data/gta.dat")).unwrap();
        store::import_ide(&mut conn, &root.join("SAMP/SAMP.ide"), &cancel).unwrap();
        store::import_ide(&mut conn, &root.join("data/maps/b.ide"), &cancel).unwrap();
        store::import_ide(&mut conn, &root.join("data/maps/a.ide"), &cancel).unwrap();
        (root, conn)
    }

    #[test]
    fn db_duplicate_decisions_category_completeness_and_losers_kept() {
        let (_root, conn) = fixture("dups");
        let ctx = ResolverContext::load(&conn).unwrap();
        let decisions = duplicate_decisions(&conn, &ctx).unwrap();
        assert_eq!(decisions.len(), 2, "Model ID 100 and 200");

        let d100 = decisions.iter().find(|d| d.model_id == 100).unwrap();
        assert_eq!(d100.chosen.category, "map");
        assert_eq!(d100.chosen.model_name, "house");
        assert_eq!(d100.deciding_factor, "kategori");
        assert_eq!(d100.losers[0].category, "samp");

        // 200: both map; a.ide definition has DFF resolved, b.ide also
        // DFF but TXD missing in both (shared.txd absent, missing_txd
        // absent) -> completeness ties, discovery order (a before b)
        // decides. Import order was b before a.
        let d200 = decisions.iter().find(|d| d.model_id == 200).unwrap();
        assert_eq!(d200.chosen.file_name, "a.ide");
        assert_eq!(d200.deciding_factor, "discovery");

        // Losers are never deleted.
        let rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM ide_models", [], |r| r.get(0))
            .unwrap();
        assert_eq!(rows, 5);
        // Deterministic: same state, same decisions.
        let again = duplicate_decisions(&conn, &ctx).unwrap();
        assert_eq!(decisions, again);
        // Pagination covers the full set.
        let page1 = decisions_page(&conn, Some(1), Some(0)).unwrap();
        let page2 = decisions_page(&conn, Some(1), Some(1)).unwrap();
        assert_eq!(page1.total, 2);
        assert_eq!(page1.items[0].model_id, 100);
        assert_eq!(page2.items[0].model_id, 200);
        // Report aggregates factors + evidence.
        let rep = report(&conn).unwrap();
        assert_eq!(rep.duplicate_ids_total, 2);
        assert_eq!(rep.deciding_factors.get("kategori"), Some(&1));
        assert_eq!(rep.deciding_factors.get("discovery"), Some(&1));
        assert!(rep.evidence.snapshot_id.is_some());
        assert!(rep.evidence.gta_dat_readable);
        assert_eq!(rep.entry_conflict_total, 1, "barrier.txd");
        assert_eq!(
            rep.entry_conflicts[0].chosen.archive_label, "gta_int.img",
            "gta.dat declares gta_int first"
        );
    }

    #[test]
    fn db_completeness_beats_discovery() {
        let root = temp_install("complete");
        std::fs::write(
            root.join("data/gta.dat"),
            "IMG MODELS\\GTA3.IMG\nIDE DATA\\MAPS\\A.IDE\nIDE DATA\\MAPS\\B.IDE\n",
        )
        .unwrap();
        // a.ide earlier in discovery but its TXD is missing; b.ide later
        // but complete (DFF+TXD). Completeness must win.
        std::fs::write(root.join("data/maps/a.ide"), "objs\n100, house, missing, 100, 0\nend\n").unwrap();
        std::fs::write(root.join("data/maps/b.ide"), "objs\n100, house, house, 100, 0\nend\n").unwrap();
        write_img(&root.join("models/gta3.img"), &[("house.dff", 1), ("house.txd", 2)]);
        let mut conn = crate::db::open_in_memory().unwrap();
        let cancel = AtomicBool::new(false);
        store::import_img(&mut conn, &root.join("models/gta3.img"), &cancel).unwrap();
        crate::ide_catalog::discover(&conn, &root.join("data/gta.dat")).unwrap();
        store::import_ide(&mut conn, &root.join("data/maps/a.ide"), &cancel).unwrap();
        store::import_ide(&mut conn, &root.join("data/maps/b.ide"), &cancel).unwrap();
        let ctx = ResolverContext::load(&conn).unwrap();
        let d = resolve_model_id(&conn, &ctx, 100).unwrap().unwrap();
        assert_eq!(d.chosen.file_name, "b.ide");
        assert_eq!(d.deciding_factor, "kelengkapan");
        assert!(d.chosen.completeness > d.losers[0].completeness);
    }

    #[test]
    fn all_paths_use_the_same_entry_winner() {
        let (_root, mut conn) = fixture("paths");
        let ctx = ResolverContext::load(&conn).unwrap();
        // Resolver: barrier.txd from gta_int (discovery first).
        let decision = resolve_entry(&conn, &ctx, "barrier.txd").unwrap().unwrap();
        assert_eq!(decision.chosen.archive_label, "gta_int.img");
        // Runtime read returns the gta_int payload (fill byte 9).
        let bytes = crate::assets::convert::read_at_entry(&conn, "barrier.txd").unwrap();
        assert_eq!(bytes[0], 9);
        // Import relation provenance names the same winner + losers.
        let root2 = temp_install("paths2");
        std::fs::write(root2.join("c.ide"), "objs\n400, barrier, barrier, 100, 0\nend\n").unwrap();
        store::import_ide(&mut conn, &root2.join("c.ide"), &AtomicBool::new(false)).unwrap();
        let provenance: String = conn
            .query_row(
                "SELECT a.provenance FROM model_assets a
                 JOIN ide_models m ON m.id = a.ide_model_id
                 WHERE m.model_id = 400 AND a.asset_kind = 'txd'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(provenance.contains("gta_int.img"), "{provenance}");
        assert!(provenance.contains("resolver P6-3"), "{provenance}");
        assert!(provenance.contains("gta3.img"), "loser named: {provenance}");
        // Explorer + viewer show the resolver-winning definition.
        let page = explorer::explorer_models(
            &conn,
            &explorer::ExplorerQuery { query: "house".into(), limit: None, offset: None, with_model_id: None },
        )
        .unwrap();
        let house = page.items.iter().find(|i| i.entry_name == "house.dff").unwrap();
        assert_eq!(house.model_id, Some(100));
        assert_eq!(house.ide_category.as_deref(), Some("map"));
        let details = explorer::model_details(&conn, "house.dff").unwrap();
        assert_eq!(details.ide_category.as_deref(), Some("map"));
        assert_eq!(details.txd_archive_label.as_deref(), Some("gta3.img"));
    }

    #[test]
    fn migration_0008_to_0009_keeps_existing_data() {
        let mut conn = Connection::open_in_memory().unwrap();
        for m in &crate::db::migrations::MIGRATIONS[..8] {
            conn.execute_batch(m.sql).unwrap();
            conn.pragma_update(None, "user_version", m.version).unwrap();
        }
        conn.execute(
            "INSERT INTO asset_sources (id, path, kind, label) VALUES (1, 'C:/data/maps/a.ide', 'ide', 'a.ide')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO scan_runs (id, source_id, kind, status) VALUES (1, 1, 'ide', 'completed')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ide_models (id, scan_id, source_id, file_name, section, line_no,
                                     model_id, model_name, txd_name)
             VALUES (1, 1, 1, 'a.ide', 'objs', 3, 100, 'house', 'house')",
            [],
        )
        .unwrap();
        let version = crate::db::migrations::apply(&mut conn).unwrap();
        assert_eq!(version, crate::db::migrations::LATEST_VERSION);
        let (category, order): (String, Option<i64>) = conn
            .query_row(
                "SELECT category, discovery_order FROM ide_models WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(category, "", "legacy row unknown, not backfilled silently");
        assert_eq!(order, None);
        // Resolver still works on the legacy row (unknown evidence).
        let ctx = ResolverContext::load(&conn).unwrap();
        let d = resolve_model_id(&conn, &ctx, 100).unwrap().unwrap();
        assert_eq!(d.chosen.category, "unknown");
        assert_eq!(d.deciding_factor, "tunggal");
    }

    #[test]
    fn category_path_heuristic_is_honest() {
        assert_eq!(category_from_path("D:\\GTA\\SAMP\\SAMP.ide"), Some("samp"));
        assert_eq!(category_from_path("D:\\GTA\\data\\default.ide"), Some("core"));
        assert_eq!(category_from_path("D:\\GTA\\data\\peds.ide"), Some("gameplay"));
        assert_eq!(category_from_path("D:\\GTA\\data\\maps\\LAs.IDE"), None);
        assert_eq!(category_from_path("D:\\elsewhere\\samp.ide"), None);
    }

    #[test]
    fn stale_frozen_completeness_is_named_not_used_silently() {
        // Same category, completeness decides — but the winner's frozen
        // relations are stale, so the decision must say so (P7-1c).
        let mut winner = def(1, "map", 3, Some(5), "data/maps/a.ide", 10);
        winner.relations_stale = true;
        let loser = def(2, "map", 1, Some(1), "data/maps/b.ide", 10);
        let d = decide_definitions(100, "house", vec![loser, winner]).unwrap();
        assert_eq!(d.deciding_factor, "kelengkapan");
        assert!(d.chosen.relations_stale);
        assert!(d.reason.contains("BASI"), "{}", d.reason);
        assert!(d.reason.contains("PERINGATAN"), "{}", d.reason);
        assert!(d.reason.contains("kategori map"), "{}", d.reason);

        // A single stale definition is flagged too.
        let mut only = def(3, "samp", 2, None, "SAMP/SAMP.ide", 7);
        only.relations_stale = true;
        let d = decide_definitions(100, "house", vec![only]).unwrap();
        assert_eq!(d.deciding_factor, "tunggal");
        assert!(d.reason.contains("PERINGATAN"), "{}", d.reason);
        assert!(d.reason.contains("samp"), "{}", d.reason);

        // Fresh relations carry no warning.
        let fresh = def(4, "map", 3, Some(0), "data/maps/a.ide", 1);
        let d = decide_definitions(100, "house", vec![fresh]).unwrap();
        assert!(!d.reason.contains("PERINGATAN"), "{}", d.reason);
        assert!(!d.chosen.describe().contains("BASI"));
    }
}
