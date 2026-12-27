//! Phase 6 P6-2: COL content index and unified asset relations.
//!
//! Real GTA collision lives in grouped COL archives (`objs.col`,
//! `barriers.col`, …), so the Phase 2 relation key `<model>.col` almost
//! never matched an IMG entry and the COL link count stayed 0. This module
//! persists a body-validated index of every COL model (`col_models`,
//! migration 0008; entry status migration 0010) and resolves the `model_assets` COL relation from it by model name
//! and/or header Model ID, with the resolution tier and provenance recorded
//! on the relation row itself.
//!
//! Resolution rules (explicit, tested, same at IDE import, relink and in
//! `model_details`). P6-3 (Bent's decision): COL is **name-first** —
//! Windows validation showed header IDs shifted systematically against
//! IDE Model IDs (1,303 name-vs-ID conflicts) while names matched exactly:
//! * name matches an indexed model → that model is used (`name`, or
//!   `name+id` when its header also equals the Model ID), even when the
//!   header ID differs; the difference is recorded in provenance. When
//!   the Model ID also points at a *different* COL model, that model is
//!   named in provenance and deliberately not used.
//! * name matches several distinct models → the resolver order decides
//!   (supported body, gta.dat archive discovery order, archive path,
//!   entry name, offset); every candidate stays named in provenance.
//! * only the ID matches (name not found) → `id`, resolved (COL name may
//!   differ; recorded).
//! * the chosen name/ID match is COL4 → `unsupported:name|id|name+id`,
//!   not counted resolved (the entry exists, the body is not decoded).
//!   An unsupported name match is never bypassed for a supported ID match:
//!   name-first means the name match is the model.
//! * no match → `not-in-index`, not resolved.
//!
//! Phase 7 P7-1a body states: indexing validates every model body, so an
//! index row is body-valid (`ok`), header-only (`unsupported: COL4`, or a
//! legacy pre-P7-1a `header-indexed` row not yet rescanned/backfilled),
//! or malformed (`malformed: …`, including the 6 documented known-corrupt
//! COLL entries and corrupt COL2/COL3 headers). **Resolved counts
//! body-valid only**; a header-only match resolves as
//! `header-only:<tier>` and a malformed match as `malformed:<tier>`, both
//! unresolved with the reason in provenance — reported separately, never
//! hidden and never bypassed for an ID match (name-first). Among
//! same-name candidates a body-valid duplicate wins over header-only,
//! which wins over malformed; losers stay named in provenance. An exact
//! sibling `<model>.col` with no index rows is classified from its
//! recorded entry status (migration 0010): empty/corrupt/over-limit →
//! `malformed:sibling-entry`, never indexed/unreadable →
//! `header-only:sibling-entry`; neither counts resolved (the Phase 6
//! `sibling-entry` resolved claim is retired). Link counts are reported
//! as the pair (body-valid, header-only) plus malformed, against the
//! Phase 6 baseline of 10,662 header-counted links on Bent's install, so
//! the change is explained instead of looking like a silent regression.
//! * several identical matches in different archives: the P6-3 archive
//!   precedence (gta.dat discovery order, then stable path/entry/offset)
//!   picks the recorded winner; duplicates stay named in provenance.
//!
//! Baseline (P6-2): name-vs-ID disagreement was `conflict`, unresolved.
//! Those 1,303 definitions now resolve at the name tier with the header
//! discrepancy recorded; `conflict` no longer occurs from this rule.
//!
//! Nothing here invents Model IDs or assets, deletes duplicates, or touches
//! GTA files: archives are only read at the offsets the scan recorded.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::time::Instant;

use rusqlite::{params, Connection};
use serde::Serialize;

use crate::assets::col;
use crate::error::AppResult;

/// Largest COL entry payload the indexer will read into memory: the
/// single unified COL limit (P7-1d), identical to the parser's per-model
/// limit and the validation scripts'. Grouped COL archives in a real
/// install are a few MB; anything past this is recorded malformed
/// (over-limit) instead of being read unbounded or indexed as resolved.
pub const MAX_COL_ENTRY_BYTES: i64 = col::MAX_ENTRY_BYTES as i64;

/// Phase 6 COL link baseline on Bent's install (RESOLVER_REPORT.md):
/// 10,662 definitions counted resolved when only headers were indexed.
/// P7-1a reports the (body-valid, header-only) pair against this number;
/// it is a comparison baseline for that install, not a universal target.
pub const PHASE6_BASELINE_COL_LINK: i64 = 10_662;

const SAMPLE_CAP: usize = 100;
const CLASSIFY_CAP: usize = 2000;

// ------------------------------------------------------------------ types

/// One indexed COL model with its full provenance chain.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColCandidate {
    pub col_model_id: i64,
    pub img_entry_id: i64,
    pub col_entry_name: String,
    /// IMG archive path that holds the COL entry.
    pub archive_path: String,
    pub archive_label: String,
    pub model_name: String,
    pub header_model_id: i64,
    pub magic: String,
    pub body_status: String,
    pub offset_in_entry: i64,
    /// gta.dat IMG discovery order of the archive (P6-3 precedence);
    /// ORDER_UNKNOWN when undeclared/unknown.
    pub archive_order: i64,
}

impl ColCandidate {
    pub fn state(&self) -> col::ColBodyState {
        col::classify_body_status(&self.body_status)
    }
    pub fn is_body_valid(&self) -> bool {
        self.state() == col::ColBodyState::BodyValid
    }
    pub fn is_malformed(&self) -> bool {
        self.state() == col::ColBodyState::Malformed
    }
    pub fn is_unsupported(&self) -> bool {
        self.body_status.starts_with("unsupported")
    }

    /// Short provenance label, e.g. `objs.col di gta3.img (COL3, header #966)`.
    pub fn describe(&self) -> String {
        format!(
            "{} di {} ({}, model '{}', header #{}, offset {})",
            self.col_entry_name,
            self.archive_label,
            self.magic,
            self.model_name,
            self.header_model_id,
            self.offset_in_entry
        )
    }
}

/// Exact `<model>.col` entry with no index rows, classified honestly
/// (P7-1a): `Malformed` when the recorded entry status proves it
/// empty/corrupt/over-limit, `HeaderOnly` when it was never indexed or
/// could not be read. Never body-valid — a valid sibling has index rows.
#[derive(Debug, Clone, PartialEq)]
pub struct SiblingEntry {
    pub entry_id: i64,
    pub entry_name: String,
    pub archive_label: String,
    pub state: col::ColBodyState,
    pub detail: String,
}

/// Outcome of resolving one IDE definition against the COL index.
#[derive(Debug, Clone, PartialEq)]
pub struct ColResolution {
    /// `name+id` | `name` | `id` (body-valid, resolved) |
    /// `header-only:<tier>` | `malformed:<tier>` | `unsupported:<tier>` |
    /// `header-only:sibling-entry` | `malformed:sibling-entry` |
    /// `not-in-index` (P6-2 `conflict` rows only survive until the next
    /// relink/re-import).
    pub status: String,
    /// True only for a body-valid match (P7-1a).
    pub resolved: bool,
    /// Body state of the chosen match/sibling; `None` when nothing matched.
    pub body_state: Option<col::ColBodyState>,
    pub chosen: Option<ColCandidate>,
    /// Exact `<model>.col` entry that exists but has no index rows,
    /// classified header-only or malformed from its entry status and
    /// kept only when the index has no match at all. Never resolved.
    pub sibling_entry: Option<SiblingEntry>,
    pub name_matches: Vec<ColCandidate>,
    pub id_matches: Vec<ColCandidate>,
    /// Human-readable audit trail stored on the relation / shown in UI.
    pub provenance: String,
    /// Chosen by name but its header ID differs from the IDE Model ID.
    pub header_mismatch: bool,
    /// The Model ID also points at a different COL model that name-first
    /// deliberately did not use.
    pub id_points_elsewhere: bool,
    /// The name matched several distinct COL models (different headers).
    pub name_multiple_distinct: bool,
}

impl ColResolution {
    pub fn is_conflict(&self) -> bool {
        // Legacy P6-2 status; the name-first rule never produces it.
        self.status == "conflict"
    }
    /// Any recorded name-vs-header discrepancy (former conflict cases).
    pub fn has_discrepancy(&self) -> bool {
        self.header_mismatch || self.id_points_elsewhere
    }
    pub fn is_unsupported(&self) -> bool {
        self.status.starts_with("unsupported")
    }
    pub fn is_header_only(&self) -> bool {
        self.body_state == Some(col::ColBodyState::HeaderOnly)
    }
    pub fn is_malformed(&self) -> bool {
        self.body_state == Some(col::ColBodyState::Malformed)
    }
}

// ------------------------------------------------------------- resolution

fn state_rank(state: col::ColBodyState) -> u8 {
    match state {
        col::ColBodyState::BodyValid => 0,
        col::ColBodyState::HeaderOnly => 1,
        col::ColBodyState::Malformed => 2,
    }
}

fn sort_candidates(rows: &mut [ColCandidate]) {
    // P6-3 precedence, recorded as such, with the P7-1a body state first:
    // body-valid, then header-only, then malformed; then gta.dat archive
    // discovery order, then the stable tiebreak archive path / entry
    // name / offset. Duplicates stay named in provenance.
    rows.sort_by(|a, b| {
        state_rank(a.state())
            .cmp(&state_rank(b.state()))
            .then_with(|| a.archive_order.cmp(&b.archive_order))
            .then_with(|| a.archive_path.to_ascii_lowercase().cmp(&b.archive_path.to_ascii_lowercase()))
            .then_with(|| a.col_entry_name_lower().cmp(&b.col_entry_name_lower()))
            .then_with(|| a.offset_in_entry.cmp(&b.offset_in_entry))
            .then_with(|| a.col_model_id.cmp(&b.col_model_id))
    });
}

impl ColCandidate {
    fn col_entry_name_lower(&self) -> String {
        self.col_entry_name.to_ascii_lowercase()
    }
}

fn describe_list(rows: &[ColCandidate]) -> String {
    rows.iter()
        .map(|c| c.describe())
        .collect::<Vec<_>>()
        .join("; ")
}

/// Pure resolution rule over candidate sets (P6-3 name-first).
/// `name_matches` / `id_matches` are the indexed models matching the IDE
/// model name / Model ID.
pub fn resolve_candidates(
    model_name: &str,
    model_id: i64,
    mut name_matches: Vec<ColCandidate>,
    mut id_matches: Vec<ColCandidate>,
) -> ColResolution {
    sort_candidates(&mut name_matches);
    sort_candidates(&mut id_matches);

    if name_matches.is_empty() && id_matches.is_empty() {
        return ColResolution {
            status: "not-in-index".to_string(),
            resolved: false,
            body_state: None,
            chosen: None,
            sibling_entry: None,
            name_matches,
            id_matches,
            provenance: format!(
                "tidak ada model COL terindeks bernama '{model_name}' atau ber-header ID {model_id}"
            ),
            header_mismatch: false,
            id_points_elsewhere: false,
            name_multiple_distinct: false,
        };
    }

    // Name-first (keputusan Bent P6-3): a name match is the model, even
    // when its header ID differs or the Model ID points elsewhere. The
    // header ID is only used when the name is not found at all.
    let by_name = !name_matches.is_empty();
    let pool: Vec<ColCandidate> = if by_name {
        name_matches.clone()
    } else {
        id_matches.clone()
    };
    let chosen = pool[0].clone();
    let tier = if by_name {
        if chosen.header_model_id == model_id && model_id > 0 {
            "name+id"
        } else {
            "name"
        }
    } else {
        "id"
    };

    let header_mismatch = by_name && chosen.header_model_id != model_id;
    let chosen_id = chosen.col_model_id;
    let elsewhere: Vec<ColCandidate> = if by_name {
        id_matches
            .iter()
            .filter(|c| c.col_model_id != chosen_id)
            .cloned()
            .collect()
    } else {
        Vec::new()
    };
    let id_points_elsewhere = !elsewhere.is_empty();
    let distinct_headers: HashSet<i64> =
        name_matches.iter().map(|c| c.header_model_id).collect();
    let name_multiple_distinct = by_name && distinct_headers.len() > 1;

    let mut notes = String::new();
    if pool.len() > 1 {
        notes.push_str(&format!(
            "; {} kandidat {} di arsip/entry berbeda ({}), pemenang menurut precedence P6-3              (body-valid > header-saja > malformed, urutan discovery arsip gta.dat, lalu path/entry/offset stabil);              kandidat lain tetap tercatat, tidak dihapus",
            pool.len(),
            if by_name { "senama" } else { "ber-header sama" },
            describe_list(&pool)
        ));
    }
    if name_multiple_distinct {
        notes.push_str(
            "; nama cocok ke beberapa model COL berbeda (header ID berbeda-beda),              semuanya tercatat di atas",
        );
    }
    if header_mismatch {
        notes.push_str(&format!(
            "; header ID {} berbeda dari Model ID IDE {model_id} — nama dipakai              (nama-dulu, keputusan Bent P6-3), selisih tercatat",
            chosen.header_model_id
        ));
    }
    if id_points_elsewhere {
        notes.push_str(&format!(
            "; Model ID {model_id} juga menunjuk model COL lain ({}) yang sengaja              tidak dipakai karena nama-dulu",
            describe_list(&elsewhere)
        ));
    }
    if !by_name && !chosen.model_name.eq_ignore_ascii_case(model_name) {
        notes.push_str(&format!(
            "; nama tidak ketemu di indeks, header ID dipakai; nama COL '{}'              berbeda dari nama IDE '{model_name}'",
            chosen.model_name
        ));
    }

    // P7-1a: only a body-valid chosen model resolves. Header-only and
    // malformed matches keep their chosen candidate and provenance, are
    // reported under their own status, and are never bypassed for an ID
    // match (name-first) or hidden inside the resolved count.
    let state = chosen.state();
    let (status, resolved, provenance) = match state {
        col::ColBodyState::BodyValid => (
            tier.to_string(),
            true,
            format!(
                "cocok {tier} ke {} (body valid){notes}",
                chosen.describe()
            ),
        ),
        col::ColBodyState::HeaderOnly if chosen.is_unsupported() => (
            format!("unsupported:{tier}"),
            false,
            format!(
                "cocok {tier} ke {} tetapi body {} — entry ada, body tidak ter-decode,                  tidak dihitung resolved{notes}",
                chosen.describe(),
                chosen.body_status
            ),
        ),
        col::ColBodyState::HeaderOnly => (
            format!("header-only:{tier}"),
            false,
            format!(
                "cocok {tier} ke {} tetapi hanya header yang terindeks (status '{}');                  body belum divalidasi — jalankan backfill indeks COL / scan ulang arsip;                  tidak dihitung resolved{notes}",
                chosen.describe(),
                chosen.body_status
            ),
        ),
        col::ColBodyState::Malformed => (
            format!("malformed:{tier}"),
            false,
            format!(
                "cocok {tier} ke {} tetapi body {} — model korup, tidak dihitung resolved                  dan tidak diganti tebakan{notes}",
                chosen.describe(),
                chosen.body_status
            ),
        ),
    };
    ColResolution {
        status,
        resolved,
        body_state: Some(state),
        provenance,
        chosen: Some(chosen),
        sibling_entry: None,
        name_matches,
        id_matches,
        header_mismatch,
        id_points_elsewhere,
        name_multiple_distinct,
    }
}

// ------------------------------------------------------------ index reads

/// SQL fragment restricting img_entries/col_models to the newest completed
/// IMG scan of each archive (the same set `img_name_lookup` uses at import).
const LATEST_COMPLETED: &str = "r.kind = 'img' AND r.status = 'completed' \
    AND r.id = (SELECT MAX(r2.id) FROM scan_runs r2 \
                WHERE r2.source_id = r.source_id AND r2.kind = 'img' AND r2.status = 'completed')";

fn candidate_from_row(
    ctx: &crate::resolver::ResolverContext,
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<ColCandidate> {
    let archive_path: String = row.get(3)?;
    let archive_order = ctx
        .archive_order(&archive_path)
        .unwrap_or(crate::resolver::ORDER_UNKNOWN);
    Ok(ColCandidate {
        col_model_id: row.get(0)?,
        img_entry_id: row.get(1)?,
        col_entry_name: row.get(2)?,
        archive_path,
        archive_label: row.get(4)?,
        model_name: row.get(5)?,
        header_model_id: row.get(6)?,
        magic: row.get(7)?,
        body_status: row.get(8)?,
        offset_in_entry: row.get(9)?,
        archive_order,
    })
}

const CANDIDATE_SELECT: &str = "SELECT c.id, c.img_entry_id, c.col_entry_name, s.path, s.label, \
     c.model_name, c.header_model_id, c.magic, c.body_status, c.offset_in_entry \
     FROM col_models c \
     JOIN img_entries e ON e.id = c.img_entry_id \
     JOIN scan_runs r ON r.id = e.scan_id \
     JOIN asset_sources s ON s.id = c.source_id";

/// Number of indexed COL models in the current (latest completed) scans.
/// Zero alone does not prove the index was never attempted: every COL
/// entry may be malformed (zero model rows, entry status recorded).
/// Callers deciding on the legacy fallback must also check
/// [`index_attempted`].
pub fn index_size(conn: &Connection) -> AppResult<i64> {
    let sql = format!(
        "SELECT COUNT(*) FROM col_models c \
         JOIN img_entries e ON e.id = c.img_entry_id \
         JOIN scan_runs r ON r.id = e.scan_id WHERE {LATEST_COMPLETED}"
    );
    Ok(conn.query_row(&sql, [], |r| r.get(0))?)
}

/// True when any COL entry of the latest completed scans has a recorded
/// indexing attempt (migration 0010), even if it produced zero models.
/// The legacy header-scan fallback only runs when this is false and the
/// index is empty (a pre-P6-2 database that was never backfilled), so a
/// malformed-only archive cannot resurrect a legacy resolved claim.
pub fn index_attempted(conn: &Connection) -> AppResult<bool> {
    let sql = format!(
        "SELECT COUNT(*) FROM col_entry_status st \
         JOIN img_entries e ON e.id = st.img_entry_id \
         JOIN scan_runs r ON r.id = e.scan_id WHERE {LATEST_COMPLETED}"
    );
    let count: i64 = conn.query_row(&sql, [], |r| r.get(0))?;
    Ok(count > 0)
}

/// Classifies an exact sibling entry with no index rows from its size and
/// recorded entry status (P7-1a). Empty/over-limit/recorded-malformed is
/// malformed; never-indexed or unreadable is header-only (body unknown).
fn classify_sibling(
    size_bytes: i64,
    entry_status: Option<&str>,
    entry_detail: &str,
) -> (col::ColBodyState, String) {
    match entry_status {
        Some("malformed") => (
            col::ColBodyState::Malformed,
            if entry_detail.is_empty() {
                "entry sibling tercatat malformed saat pengindeksan".to_string()
            } else {
                entry_detail.to_string()
            },
        ),
        Some("unreadable") => (
            col::ColBodyState::HeaderOnly,
            format!("payload sibling tidak terbaca saat pengindeksan: {entry_detail}"),
        ),
        Some(other) => (
            col::ColBodyState::HeaderOnly,
            format!(
                "entry sibling berstatus '{other}' tetapi tidak ada baris model di indeks; body tidak terbukti valid"
            ),
        ),
        None if size_bytes <= 0 => (
            col::ColBodyState::Malformed,
            "entry sibling kosong (0 byte)".to_string(),
        ),
        None if size_bytes > MAX_COL_ENTRY_BYTES => (
            col::ColBodyState::Malformed,
            format!(
                "entry sibling {size_bytes} byte melebihi batas COL {MAX_COL_ENTRY_BYTES} byte"
            ),
        ),
        None => (
            col::ColBodyState::HeaderOnly,
            "entry sibling belum pernah diindeks/divalidasi body-nya (jalankan backfill indeks COL)"
                .to_string(),
        ),
    }
}

/// Resolves one model against the persisted index (two indexed lookups, no
/// archive bytes read), name-first with P6-3 archive precedence.
pub fn resolve_for_model(
    conn: &Connection,
    model_name: &str,
    model_id: Option<i64>,
) -> AppResult<ColResolution> {
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    resolve_for_model_with_context(conn, &ctx, model_name, model_id)
}

pub fn resolve_for_model_with_context(
    conn: &Connection,
    ctx: &crate::resolver::ResolverContext,
    model_name: &str,
    model_id: Option<i64>,
) -> AppResult<ColResolution> {
    let name_lower = model_name.trim().to_ascii_lowercase();
    let name_matches = if name_lower.is_empty() {
        Vec::new()
    } else {
        let sql = format!("{CANDIDATE_SELECT} WHERE c.model_name_lower = ?1 AND {LATEST_COMPLETED}");
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(params![name_lower], |r| candidate_from_row(ctx, r))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    // Header ID 0 means "unknown" in the index; never match on it.
    let id_matches = match model_id {
        Some(id) if id > 0 => {
            let sql =
                format!("{CANDIDATE_SELECT} WHERE c.header_model_id = ?1 AND {LATEST_COMPLETED}");
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![id], |r| candidate_from_row(ctx, r))?;
            rows.collect::<Result<Vec<_>, _>>()?
        }
        _ => Vec::new(),
    };
    Ok(resolve_candidates(
        model_name,
        model_id.unwrap_or(0),
        name_matches,
        id_matches,
    ))
}

/// In-memory copy of the whole index for batch resolution at IDE import /
/// relink (one query instead of two per definition).
pub struct ColIndexLookup {
    by_name: HashMap<String, Vec<ColCandidate>>,
    by_id: HashMap<i64, Vec<ColCandidate>>,
    /// Exact COL entries with no index rows, classified header-only or
    /// malformed from their entry status, by entry name_lower.
    unindexed_entries: HashMap<String, SiblingEntry>,
    pub total: i64,
}

impl ColIndexLookup {
    pub fn load(conn: &Connection) -> AppResult<Self> {
        let ctx = crate::resolver::ResolverContext::load(conn)?;
        Self::load_with_context(conn, &ctx)
    }

    pub fn load_with_context(
        conn: &Connection,
        ctx: &crate::resolver::ResolverContext,
    ) -> AppResult<Self> {
        let sql = format!("{CANDIDATE_SELECT} WHERE {LATEST_COMPLETED}");
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], |r| candidate_from_row(ctx, r))?;
        let mut by_name: HashMap<String, Vec<ColCandidate>> = HashMap::new();
        let mut by_id: HashMap<i64, Vec<ColCandidate>> = HashMap::new();
        let mut total = 0i64;
        for row in rows {
            let cand = row?;
            total += 1;
            let name_key = cand.model_name.trim().to_ascii_lowercase();
            if !name_key.is_empty() {
                by_name.entry(name_key).or_default().push(cand.clone());
            }
            if cand.header_model_id > 0 {
                by_id.entry(cand.header_model_id).or_default().push(cand);
            }
        }
        let mut unindexed_entries: HashMap<String, SiblingEntry> = HashMap::new();
        {
            let sql = format!(
                "SELECT e.name_lower, e.id, e.name, s.label, s.path, e.index_no,
                        e.size_bytes, st.status, st.detail
                 FROM img_entries e
                 JOIN scan_runs r ON r.id = e.scan_id
                 JOIN asset_sources s ON s.id = e.source_id
                 LEFT JOIN col_entry_status st ON st.img_entry_id = e.id
                 WHERE e.extension = 'col' AND e.bounds_ok = 1 AND {LATEST_COMPLETED}
                   AND NOT EXISTS (SELECT 1 FROM col_models c WHERE c.img_entry_id = e.id)"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, Option<String>>(8)?,
                ))
            })?;
            // Best honest state first (header-only before malformed: an
            // unvalidated sibling might still be valid, a malformed one
            // is proven not), then P6-3 entry precedence (discovery
            // order, then stable path/index), not "newest scan wins".
            let mut pending: Vec<(String, String, i64, SiblingEntry)> = Vec::new();
            for row in rows {
                let (lower, id, name, label, path, index, size, status, detail) = row?;
                let (state, detail) =
                    classify_sibling(size, status.as_deref(), detail.as_deref().unwrap_or(""));
                pending.push((
                    lower,
                    path,
                    index,
                    SiblingEntry {
                        entry_id: id,
                        entry_name: name,
                        archive_label: label,
                        state,
                        detail,
                    },
                ));
            }
            pending.sort_by(|a, b| {
                state_rank(a.3.state)
                    .cmp(&state_rank(b.3.state))
                    .then_with(|| {
                        ctx.archive_order(&a.1)
                            .unwrap_or(crate::resolver::ORDER_UNKNOWN)
                            .cmp(
                                &ctx.archive_order(&b.1)
                                    .unwrap_or(crate::resolver::ORDER_UNKNOWN),
                            )
                    })
                    .then_with(|| a.1.to_ascii_lowercase().cmp(&b.1.to_ascii_lowercase()))
                    .then_with(|| a.2.cmp(&b.2))
                    .then_with(|| a.3.entry_id.cmp(&b.3.entry_id))
            });
            for (lower, _path, _index, sibling) in pending {
                unindexed_entries.entry(lower).or_insert(sibling);
            }
        }
        Ok(Self {
            by_name,
            by_id,
            unindexed_entries,
            total,
        })
    }

    pub fn resolve(&self, model_name: &str, model_id: i64) -> ColResolution {
        let name_matches = self
            .by_name
            .get(&model_name.trim().to_ascii_lowercase())
            .cloned()
            .unwrap_or_default();
        let id_matches = if model_id > 0 {
            self.by_id.get(&model_id).cloned().unwrap_or_default()
        } else {
            Vec::new()
        };
        let mut res = resolve_candidates(model_name, model_id, name_matches, id_matches);
        if res.status == "not-in-index" {
            let key = format!("{}.col", model_name.trim().to_ascii_lowercase());
            if let Some(sibling) = self.unindexed_entries.get(&key) {
                // P7-1a: a sibling without index rows is never resolved.
                // Empty/corrupt is malformed; unvalidated is header-only.
                let state_label = match sibling.state {
                    col::ColBodyState::Malformed => "malformed",
                    _ => "header-only",
                };
                res.status = format!("{state_label}:sibling-entry");
                res.resolved = false;
                res.body_state = Some(sibling.state);
                res.provenance = format!(
                    "model tidak ada di indeks COL; entry sibling persis {} ada di {}                      tetapi {} — tidak dihitung resolved",
                    sibling.entry_name, sibling.archive_label, sibling.detail
                );
                res.sibling_entry = Some(sibling.clone());
            }
        }
        res
    }
}

// ----------------------------------------------------------- index writes

fn read_payload(path: &Path, offset: i64, size: i64) -> Result<Vec<u8>, String> {
    if size < 0 || offset < 0 {
        return Err(format!("offset/ukuran negatif ({offset}+{size})"));
    }
    if size > MAX_COL_ENTRY_BYTES {
        return Err(format!(
            "entry COL {size} byte melebihi batas COL {MAX_COL_ENTRY_BYTES} byte; tidak dibaca"
        ));
    }
    let mut file = std::fs::File::open(path).map_err(|e| format!("buka {}: {e}", path.display()))?;
    let len = file.metadata().map_err(|e| e.to_string())?.len();
    if (offset as u64).checked_add(size as u64).map_or(true, |end| end > len) {
        return Err(format!(
            "range {offset}+{size} di luar arsip {} ({len} byte)",
            path.display()
        ));
    }
    file.seek(SeekFrom::Start(offset as u64))
        .map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; size as usize];
    file.read_exact(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

/// Outcome of indexing one COL entry: model counts by validated body
/// state plus the recorded entry status (migration 0010).
#[derive(Debug, Clone, PartialEq)]
pub struct ColEntryIndexOutcome {
    pub models_indexed: i64,
    pub body_valid_models: i64,
    pub header_only_models: i64,
    pub malformed_models: i64,
    pub unsupported_models: i64,
    pub by_magic: BTreeMap<String, i64>,
    /// `ok` | `partial` | `malformed` | `unreadable`.
    pub entry_status: String,
    pub warnings: Vec<String>,
}

fn record_entry_status(
    conn: &Connection,
    img_entry_id: i64,
    source_id: i64,
    scan_id: i64,
    col_entry_name: &str,
    outcome: &ColEntryIndexOutcome,
    detail: &str,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO col_entry_status
         (img_entry_id, source_id, scan_id, col_entry_name, status, detail,
          models_indexed, body_valid_models, header_only_models, malformed_models)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(img_entry_id) DO UPDATE SET
             source_id = excluded.source_id,
             scan_id = excluded.scan_id,
             col_entry_name = excluded.col_entry_name,
             status = excluded.status,
             detail = excluded.detail,
             models_indexed = excluded.models_indexed,
             body_valid_models = excluded.body_valid_models,
             header_only_models = excluded.header_only_models,
             malformed_models = excluded.malformed_models,
             indexed_at = datetime('now')",
        params![
            img_entry_id,
            source_id,
            scan_id,
            col_entry_name,
            outcome.entry_status,
            detail,
            outcome.models_indexed,
            outcome.body_valid_models,
            outcome.header_only_models,
            outcome.malformed_models,
        ],
    )?;
    Ok(())
}

/// Replaces the index rows of one COL entry and records its entry status,
/// validating every model body (P7-1a): rows are body-valid (`ok`),
/// header-only (`unsupported: COL4`) or malformed, never merely
/// header-indexed. An entry with zero usable models (empty, zero
/// padding, unknown magic) still gets a `malformed` status row with the
/// reason, so sibling classification never has to guess. Caller owns the
/// transaction (or autocommit) on `conn`.
pub fn index_col_entry(
    conn: &Connection,
    img_entry_id: i64,
    source_id: i64,
    scan_id: i64,
    col_entry_name: &str,
    payload: &[u8],
) -> AppResult<ColEntryIndexOutcome> {
    conn.execute(
        "DELETE FROM col_models WHERE img_entry_id = ?1",
        params![img_entry_id],
    )?;
    let report = col::header_index_detailed(payload);
    let mut outcome = ColEntryIndexOutcome {
        models_indexed: report.rows.len() as i64,
        body_valid_models: 0,
        header_only_models: 0,
        malformed_models: 0,
        unsupported_models: 0,
        by_magic: BTreeMap::new(),
        entry_status: String::new(),
        warnings: report.warnings.clone(),
    };
    {
        let mut stmt = conn.prepare(
            "INSERT INTO col_models
             (img_entry_id, source_id, scan_id, col_entry_name, col_entry_name_lower,
              model_name, model_name_lower, header_model_id, magic, body_status,
              offset_in_entry, size_bytes)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        )?;
        for h in &report.rows {
            match h.state() {
                col::ColBodyState::BodyValid => outcome.body_valid_models += 1,
                col::ColBodyState::HeaderOnly => outcome.header_only_models += 1,
                col::ColBodyState::Malformed => outcome.malformed_models += 1,
            }
            if h.is_unsupported() {
                outcome.unsupported_models += 1;
            }
            *outcome.by_magic.entry(h.magic.clone()).or_insert(0) += 1;
            stmt.execute(params![
                img_entry_id,
                source_id,
                scan_id,
                col_entry_name,
                col_entry_name.to_ascii_lowercase(),
                h.name,
                h.name.trim().to_ascii_lowercase(),
                h.model_id as i64,
                h.magic,
                h.body_status,
                h.offset_bytes as i64,
                h.size_bytes as i64,
            ])?;
        }
    }
    outcome.entry_status = if report.rows.is_empty() {
        "malformed".to_string()
    } else if outcome.malformed_models > 0
        || outcome.header_only_models > 0
        || !report.warnings.is_empty()
    {
        "partial".to_string()
    } else {
        "ok".to_string()
    };
    let mut detail_parts: Vec<String> = report.warnings.clone();
    if outcome.entry_status != "ok" {
        detail_parts.push(format!(
            "{} model terindeks: {} body-valid, {} header-saja, {} malformed",
            outcome.models_indexed,
            outcome.body_valid_models,
            outcome.header_only_models,
            outcome.malformed_models
        ));
    }
    record_entry_status(
        conn,
        img_entry_id,
        source_id,
        scan_id,
        col_entry_name,
        &outcome,
        &detail_parts.join("; "),
    )?;
    Ok(outcome)
}

/// Indexes every bounds-ok COL entry of one IMG scan from the archive file,
/// one entry payload at a time. Returns (models indexed, warnings). A
/// payload that cannot be read is a warning plus a recorded entry status
/// (`malformed` when over the unified limit, else `unreadable`), never a
/// scan failure: the directory scan already succeeded and the state stays
/// visible in the report/backfill instead of posing as a resolved link.
pub fn index_scan_col_entries(
    conn: &Connection,
    archive_path: &Path,
    source_id: i64,
    scan_id: i64,
) -> AppResult<(i64, Vec<String>)> {
    let entries: Vec<(i64, String, i64, i64)> = {
        let mut stmt = conn.prepare(
            "SELECT id, name, offset_bytes, size_bytes FROM img_entries
             WHERE source_id = ?1 AND scan_id = ?2 AND extension = 'col' AND bounds_ok = 1
             ORDER BY id",
        )?;
        let rows = stmt.query_map(params![source_id, scan_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let mut models = 0i64;
    let mut warnings = Vec::new();
    for (entry_id, name, offset, size) in entries {
        match read_payload(archive_path, offset, size) {
            Ok(payload) => {
                let outcome =
                    index_col_entry(conn, entry_id, source_id, scan_id, &name, &payload)?;
                models += outcome.models_indexed;
                for warning in &outcome.warnings {
                    warnings.push(format!("indeks COL {name}: {warning}"));
                }
            }
            Err(reason) => {
                let outcome = ColEntryIndexOutcome {
                    models_indexed: 0,
                    body_valid_models: 0,
                    header_only_models: 0,
                    malformed_models: 0,
                    unsupported_models: 0,
                    by_magic: BTreeMap::new(),
                    entry_status: if size > MAX_COL_ENTRY_BYTES {
                        "malformed".to_string()
                    } else {
                        "unreadable".to_string()
                    },
                    warnings: vec![reason.clone()],
                };
                record_entry_status(conn, entry_id, source_id, scan_id, &name, &outcome, &reason)?;
                warnings.push(format!("indeks COL {name}: {reason}"));
            }
        }
    }
    Ok((models, warnings))
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColBackfillSummary {
    pub col_entries_checked: i64,
    pub col_entries_indexed: i64,
    pub col_entries_failed: i64,
    pub models_indexed: i64,
    /// Validated body-state counts over the models (re)indexed (P7-1a).
    pub body_valid_models: i64,
    pub header_only_models: i64,
    pub malformed_models: i64,
    pub unsupported_models: i64,
    pub by_magic: BTreeMap<String, i64>,
    /// Recorded entry statuses over the entries (re)indexed.
    pub entry_status_counts: BTreeMap<String, i64>,
    /// The unified COL entry size limit applied (P7-1d).
    pub col_entry_byte_limit: i64,
    pub errors: Vec<String>,
    pub duration_ms: i64,
}

/// Fills/refreshes the COL index for archives scanned before the index (or
/// body validation) existed, reading each `.col` entry at the offset/size
/// the scan recorded — no full IMG rescan and no IDE re-import needed.
/// Idempotent: rows and entry status are replaced per entry, so running
/// it twice yields the same index. Entries are processed one payload at
/// a time inside one transaction (P7-1d): memory holds a single entry
/// payload (bounded by the unified 64 MiB limit), never every entry of an
/// archive at once, while a database failure still rolls the whole
/// backfill back instead of leaving a half-written index. An entry whose
/// payload cannot be read keeps its previous index rows and status and is
/// reported failed.
pub fn backfill(conn: &mut Connection) -> AppResult<ColBackfillSummary> {
    let started = Instant::now();
    let entries: Vec<(i64, i64, i64, String, String, i64, i64)> = {
        let sql = format!(
            "SELECT e.id, e.source_id, e.scan_id, e.name, s.path, e.offset_bytes, e.size_bytes
             FROM img_entries e
             JOIN scan_runs r ON r.id = e.scan_id
             JOIN asset_sources s ON s.id = e.source_id
             WHERE e.extension = 'col' AND e.bounds_ok = 1 AND {LATEST_COMPLETED}
             ORDER BY lower(s.path), e.name_lower, e.id"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let mut summary = ColBackfillSummary {
        col_entries_checked: entries.len() as i64,
        col_entries_indexed: 0,
        col_entries_failed: 0,
        models_indexed: 0,
        body_valid_models: 0,
        header_only_models: 0,
        malformed_models: 0,
        unsupported_models: 0,
        by_magic: BTreeMap::new(),
        entry_status_counts: BTreeMap::new(),
        col_entry_byte_limit: MAX_COL_ENTRY_BYTES,
        errors: Vec::new(),
        duration_ms: 0,
    };
    {
        let tx = conn.transaction()?;
        for (entry_id, source_id, scan_id, name, path, offset, size) in &entries {
            // One payload in memory at a time; it is dropped at the end of
            // this iteration before the next entry is read.
            match read_payload(Path::new(path), *offset, *size) {
                Ok(payload) => {
                    let outcome =
                        index_col_entry(&tx, *entry_id, *source_id, *scan_id, name, &payload)?;
                    summary.col_entries_indexed += 1;
                    summary.models_indexed += outcome.models_indexed;
                    summary.body_valid_models += outcome.body_valid_models;
                    summary.header_only_models += outcome.header_only_models;
                    summary.malformed_models += outcome.malformed_models;
                    summary.unsupported_models += outcome.unsupported_models;
                    for (magic, count) in outcome.by_magic {
                        *summary.by_magic.entry(magic).or_insert(0) += count;
                    }
                    *summary
                        .entry_status_counts
                        .entry(outcome.entry_status)
                        .or_insert(0) += 1;
                }
                Err(reason) => {
                    summary.col_entries_failed += 1;
                    summary.errors.push(format!("{name} di {path}: {reason}"));
                }
            }
        }
        tx.commit()?;
    }
    summary.duration_ms = started.elapsed().as_millis() as i64;
    Ok(summary)
}


// ---------------------------------------------------------------- relink

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColRelinkSummary {
    pub definitions: i64,
    pub col_resolved_before: i64,
    /// Resolved after relink = body-valid links only (P7-1a).
    pub col_resolved_after: i64,
    /// The reported link pair (body-valid, header-only) plus malformed,
    /// so the change from the Phase 6 header-counted baseline is
    /// explained in the same numbers.
    pub col_link_body_valid: i64,
    pub col_link_header_only: i64,
    pub col_link_malformed: i64,
    pub phase6_baseline_col_link: i64,
    /// body-valid minus baseline (expected negative by roughly the
    /// header-only + malformed counts on Bent's install).
    pub col_link_body_valid_delta_vs_baseline: i64,
    /// (body-valid + header-only) minus baseline: links that still have a
    /// readable header, comparable to the Phase 6 counting rule.
    pub col_link_pair_delta_vs_baseline: i64,
    pub by_resolution: BTreeMap<String, i64>,
    /// Stored `conflict` rows after relink; name-first (P6-3) makes this
    /// 0 unless a legacy row somehow survives.
    pub conflicts: i64,
    /// Resolved by name with a differing header ID (former conflicts).
    pub header_mismatch: i64,
    /// Model ID also pointed at a different COL model, not used.
    pub id_points_elsewhere: i64,
    pub name_multiple_distinct: i64,
    pub unsupported: i64,
    pub not_in_index: i64,
    pub index_models: i64,
    pub duration_ms: i64,
}

/// Recomputes every `model_assets` COL relation from the current index
/// without re-importing IDE files. DFF/TXD relations keep their frozen
/// resolved flag and entry; only their resolution/provenance text is filled
/// from the entry they already point at (tier `name` for DFF, `ide` for
/// TXD — the tiers the frozen relation was built from). The coverage stale
/// marker is deliberately not cleared: DFF/TXD numbers may still be stale.
pub fn relink(conn: &mut Connection) -> AppResult<ColRelinkSummary> {
    let started = Instant::now();
    let lookup = ColIndexLookup::load(conn)?;
    let definitions: Vec<(i64, i64, String)> = {
        let mut stmt =
            conn.prepare("SELECT id, model_id, model_name FROM ide_models ORDER BY id")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let col_resolved_before: i64 = conn.query_row(
        "SELECT COUNT(*) FROM model_assets WHERE asset_kind = 'col' AND resolved = 1",
        [],
        |r| r.get(0),
    )?;

    let mut by_resolution: BTreeMap<String, i64> = BTreeMap::new();
    let mut header_mismatch = 0i64;
    let mut id_points_elsewhere = 0i64;
    let mut name_multiple_distinct = 0i64;
    let tx = conn.transaction()?;
    {
        let mut update_col = tx.prepare(
            "INSERT INTO model_assets
                 (ide_model_id, asset_kind, img_entry_id, img_entry_name, resolved,
                  resolution, provenance, col_model_id)
             VALUES (?1, 'col', ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(ide_model_id, asset_kind) DO UPDATE SET
                 img_entry_id = excluded.img_entry_id,
                 img_entry_name = excluded.img_entry_name,
                 resolved = excluded.resolved,
                 resolution = excluded.resolution,
                 provenance = excluded.provenance,
                 col_model_id = excluded.col_model_id",
        )?;
        for (ide_row_id, model_id, model_name) in &definitions {
            let res = lookup.resolve(model_name, *model_id);
            *by_resolution.entry(res.status.clone()).or_insert(0) += 1;
            header_mismatch += res.header_mismatch as i64;
            id_points_elsewhere += res.id_points_elsewhere as i64;
            name_multiple_distinct += res.name_multiple_distinct as i64;
            let (entry_id, entry_name, col_model_id) = match (&res.chosen, &res.sibling_entry) {
                (Some(c), _) => (
                    Some(c.img_entry_id),
                    c.col_entry_name.clone(),
                    Some(c.col_model_id),
                ),
                (None, Some(sibling)) => {
                    (Some(sibling.entry_id), sibling.entry_name.clone(), None)
                }
                (None, None) => (
                    None,
                    format!("{}.col", model_name.to_ascii_lowercase()),
                    None,
                ),
            };
            update_col.execute(params![
                ide_row_id,
                entry_id,
                entry_name,
                res.resolved as i64,
                res.status,
                res.provenance,
                col_model_id,
            ])?;
        }
    }
    // Fill DFF/TXD audit text from the entry each frozen relation already
    // points at; resolved flags and entry ids are untouched.
    tx.execute(
        "UPDATE model_assets SET
             resolution = CASE asset_kind WHEN 'dff' THEN 'name' WHEN 'txd' THEN 'ide' ELSE resolution END,
             provenance = COALESCE((
                 SELECT e.name || ' di ' || s.label || ' (' || s.path || ')'
                 FROM img_entries e JOIN asset_sources s ON s.id = e.source_id
                 WHERE e.id = model_assets.img_entry_id), provenance)
         WHERE asset_kind IN ('dff', 'txd') AND resolved = 1 AND resolution = ''",
        [],
    )?;
    tx.execute(
        "UPDATE model_assets SET
             resolution = CASE asset_kind WHEN 'dff' THEN 'name-unresolved' WHEN 'txd' THEN 'ide-unresolved' ELSE resolution END,
             provenance = 'tidak ada entry ' || img_entry_name || ' di arsip ter-scan saat relasi dibekukan'
         WHERE asset_kind IN ('dff', 'txd') AND resolved = 0 AND resolution = ''",
        [],
    )?;
    tx.commit()?;

    let col_resolved_after: i64 = conn.query_row(
        "SELECT COUNT(*) FROM model_assets WHERE asset_kind = 'col' AND resolved = 1",
        [],
        |r| r.get(0),
    )?;
    let count_status = |pred: &dyn Fn(&str) -> bool| -> i64 {
        by_resolution
            .iter()
            .filter(|(k, _)| pred(k))
            .map(|(_, v)| *v)
            .sum()
    };
    let col_link_header_only = count_status(&|k| {
        k.starts_with("header-only") || k.starts_with("unsupported")
    });
    let col_link_malformed = count_status(&|k| k.starts_with("malformed"));
    Ok(ColRelinkSummary {
        definitions: definitions.len() as i64,
        col_resolved_before,
        col_resolved_after,
        col_link_body_valid: col_resolved_after,
        col_link_header_only,
        col_link_malformed,
        phase6_baseline_col_link: PHASE6_BASELINE_COL_LINK,
        col_link_body_valid_delta_vs_baseline: col_resolved_after - PHASE6_BASELINE_COL_LINK,
        col_link_pair_delta_vs_baseline: col_resolved_after + col_link_header_only
            - PHASE6_BASELINE_COL_LINK,
        conflicts: count_status(&|k| k == "conflict"),
        header_mismatch,
        id_points_elsewhere,
        name_multiple_distinct,
        unsupported: count_status(&|k| k.starts_with("unsupported")),
        not_in_index: count_status(&|k| k == "not-in-index"),
        by_resolution,
        index_models: lookup.total,
        duration_ms: started.elapsed().as_millis() as i64,
    })
}

// ---------------------------------------------------------------- report

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColArchiveIndexReport {
    pub archive_path: String,
    pub archive_label: String,
    pub col_entries: i64,
    pub col_entries_indexed: i64,
    pub models_indexed: i64,
    pub body_valid_models: i64,
    pub header_only_models: i64,
    pub malformed_models: i64,
    pub unsupported_models: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColRelationSample {
    pub model_id: i64,
    pub model_name: String,
    pub ide_file: String,
    pub section: String,
    pub line_no: i64,
    pub resolution: String,
    pub provenance: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UnresolvedDffItem {
    pub entry_name: String,
    pub archives: Vec<String>,
    /// `opt-in-not-imported` | `similar-name` | `no-ide`.
    pub classification: String,
    pub detail: String,
    pub similar_to: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UnresolvedDffClassification {
    pub total: i64,
    pub by_class: BTreeMap<String, i64>,
    /// How the opt-in check could be performed: `snapshot`,
    /// `no-snapshot`, or `snapshot-no-optin-files`. When the check could
    /// not run, `no-ide` means "no imported IDE and opt-in unknown".
    pub opt_in_check: String,
    pub opt_in_files_checked: i64,
    pub opt_in_files_unreadable: i64,
    pub items: Vec<UnresolvedDffItem>,
    pub items_truncated: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColLinkReport {
    pub index_models: i64,
    pub index_empty: bool,
    pub col_entries_total: i64,
    pub col_entries_indexed: i64,
    pub by_magic: BTreeMap<String, i64>,
    /// Indexed model population by validated body state (P7-1a); the
    /// three counts sum to `index_models`.
    pub index_body_valid_models: i64,
    pub index_header_only_models: i64,
    pub index_malformed_models: i64,
    pub unsupported_indexed_models: i64,
    /// Recorded per-entry indexing statuses (ok/partial/malformed/
    /// unreadable), including zero-model entries.
    pub col_entry_status_counts: BTreeMap<String, i64>,
    /// The unified COL entry size limit applied (P7-1d).
    pub col_entry_byte_limit: i64,
    pub archives: Vec<ColArchiveIndexReport>,
    pub definitions: i64,
    /// Stored resolved flag count. After a P7-1a relink/re-import this
    /// is body-valid links; before that it may still carry the Phase 6
    /// header-counted claim, which is why the live pair below exists.
    pub col_resolved: i64,
    pub col_unresolved: i64,
    /// Live link pair re-resolved from the current index (P7-1a):
    /// body-valid (= resolved), header-only (incl. unsupported), and
    /// malformed, against the Phase 6 baseline of 10,662.
    pub col_link_body_valid: i64,
    pub col_link_header_only: i64,
    pub col_link_malformed: i64,
    pub phase6_baseline_col_link: i64,
    pub col_link_body_valid_delta_vs_baseline: i64,
    pub col_link_pair_delta_vs_baseline: i64,
    /// Stored relation resolution tiers; `legacy-empty` = frozen before
    /// P6-2 and not yet recomputed by re-import/relink.
    pub by_resolution: BTreeMap<String, i64>,
    pub unresolved_by_reason: BTreeMap<String, i64>,
    pub txd_by_resolution: BTreeMap<String, i64>,
    pub conflict_total: i64,
    pub conflict_sample: Vec<ColRelationSample>,
    /// Live name-first discrepancy counts (re-resolved from the index,
    /// independent of stored relation text): header differs, ID points
    /// at another model, name matches several distinct models.
    pub header_mismatch_total: i64,
    pub id_points_elsewhere_total: i64,
    pub name_multiple_distinct_total: i64,
    pub unsupported_sample: Vec<ColRelationSample>,
    pub header_only_sample: Vec<ColRelationSample>,
    pub malformed_sample: Vec<ColRelationSample>,
    pub not_in_index_sample: Vec<ColRelationSample>,
    pub unresolved_dff: UnresolvedDffClassification,
}

fn relation_sample(
    conn: &Connection,
    resolution_like: &str,
) -> AppResult<Vec<ColRelationSample>> {
    let mut stmt = conn.prepare(
        "SELECT m.model_id, m.model_name, m.file_name, m.section, m.line_no,
                a.resolution, a.provenance
         FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
         WHERE a.asset_kind = 'col' AND a.resolution LIKE ?1
         ORDER BY m.model_id, lower(m.file_name), m.line_no LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![resolution_like, SAMPLE_CAP as i64], |r| {
        Ok(ColRelationSample {
            model_id: r.get(0)?,
            model_name: r.get(1)?,
            ide_file: r.get(2)?,
            section: r.get(3)?,
            line_no: r.get(4)?,
            resolution: r.get(5)?,
            provenance: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn resolution_counts(conn: &Connection, kind: &str) -> AppResult<BTreeMap<String, i64>> {
    let mut stmt = conn.prepare(
        "SELECT CASE WHEN resolution = '' THEN 'legacy-empty' ELSE resolution END, COUNT(*)
         FROM model_assets WHERE asset_kind = ?1 GROUP BY 1 ORDER BY 1",
    )?;
    let rows = stmt.query_map(params![kind], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    })?;
    let mut out = BTreeMap::new();
    for row in rows {
        let (k, v) = row?;
        out.insert(k, v);
    }
    Ok(out)
}

/// Full P6-2 report from current DB state: index population, COL link
/// counts with unresolved reasons, and the unresolved-DFF classification.
/// Read-only except for reading opt-in IDE files named by the latest
/// discovery snapshot (classification only, nothing is imported).
pub fn report(conn: &Connection) -> AppResult<ColLinkReport> {
    let index_models = index_size(conn)?;

    let (col_entries_total, col_entries_indexed): (i64, i64) = {
        let sql = format!(
            "SELECT COUNT(*),
                    COUNT(DISTINCT CASE WHEN EXISTS (
                        SELECT 1 FROM col_models c WHERE c.img_entry_id = e.id)
                        THEN e.id END)
             FROM img_entries e JOIN scan_runs r ON r.id = e.scan_id
             WHERE e.extension = 'col' AND e.bounds_ok = 1 AND {LATEST_COMPLETED}"
        );
        conn.query_row(&sql, [], |r| Ok((r.get(0)?, r.get(1)?)))?
    };

    let mut by_magic: BTreeMap<String, i64> = BTreeMap::new();
    let mut unsupported_indexed_models = 0i64;
    {
        let sql = format!(
            "SELECT c.magic, COUNT(*),
                    SUM(CASE WHEN c.body_status LIKE 'unsupported%' THEN 1 ELSE 0 END)
             FROM col_models c
             JOIN img_entries e ON e.id = c.img_entry_id
             JOIN scan_runs r ON r.id = e.scan_id
             WHERE {LATEST_COMPLETED} GROUP BY c.magic ORDER BY c.magic"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (magic, count, unsupported) = row?;
            by_magic.insert(magic, count);
            unsupported_indexed_models += unsupported;
        }
    }

    let (index_body_valid_models, index_header_only_models, index_malformed_models): (i64, i64, i64) = {
        let sql = format!(
            "SELECT
                    SUM(CASE WHEN c.body_status = 'ok' THEN 1 ELSE 0 END),
                    SUM(CASE WHEN c.body_status != 'ok' AND c.body_status NOT LIKE 'malformed%' THEN 1 ELSE 0 END),
                    SUM(CASE WHEN c.body_status LIKE 'malformed%' THEN 1 ELSE 0 END)
             FROM col_models c
             JOIN img_entries e ON e.id = c.img_entry_id
             JOIN scan_runs r ON r.id = e.scan_id
             WHERE {LATEST_COMPLETED}"
        );
        conn.query_row(&sql, [], |r| {
            Ok((
                r.get::<_, Option<i64>>(0)?.unwrap_or(0),
                r.get::<_, Option<i64>>(1)?.unwrap_or(0),
                r.get::<_, Option<i64>>(2)?.unwrap_or(0),
            ))
        })?
    };

    let mut col_entry_status_counts: BTreeMap<String, i64> = BTreeMap::new();
    {
        let sql = format!(
            "SELECT st.status, COUNT(*) FROM col_entry_status st
             JOIN img_entries e ON e.id = st.img_entry_id
             JOIN scan_runs r ON r.id = e.scan_id
             WHERE {LATEST_COMPLETED} GROUP BY st.status ORDER BY st.status"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (status, count) = row?;
            col_entry_status_counts.insert(status, count);
        }
    }

    let archives: Vec<ColArchiveIndexReport> = {
        let sql = format!(
            "SELECT s.path, s.label, COUNT(DISTINCT e.id),
                    COUNT(DISTINCT CASE WHEN EXISTS (
                        SELECT 1 FROM col_models c WHERE c.img_entry_id = e.id)
                        THEN e.id END),
                    (SELECT COUNT(*) FROM col_models c2
                     JOIN img_entries e2 ON e2.id = c2.img_entry_id
                     JOIN scan_runs r2 ON r2.id = e2.scan_id
                     WHERE c2.source_id = s.id AND r2.kind = 'img' AND r2.status = 'completed'
                       AND r2.id = (SELECT MAX(r3.id) FROM scan_runs r3
                                    WHERE r3.source_id = r2.source_id AND r3.kind = 'img'
                                      AND r3.status = 'completed')),
                    (SELECT COUNT(*) FROM col_models c2
                     JOIN img_entries e2 ON e2.id = c2.img_entry_id
                     JOIN scan_runs r2 ON r2.id = e2.scan_id
                     WHERE c2.source_id = s.id AND c2.body_status = 'ok'
                       AND r2.kind = 'img' AND r2.status = 'completed'
                       AND r2.id = (SELECT MAX(r3.id) FROM scan_runs r3
                                    WHERE r3.source_id = r2.source_id AND r3.kind = 'img'
                                      AND r3.status = 'completed')),
                    (SELECT COUNT(*) FROM col_models c2
                     JOIN img_entries e2 ON e2.id = c2.img_entry_id
                     JOIN scan_runs r2 ON r2.id = e2.scan_id
                     WHERE c2.source_id = s.id AND c2.body_status != 'ok'
                       AND c2.body_status NOT LIKE 'malformed%'
                       AND r2.kind = 'img' AND r2.status = 'completed'
                       AND r2.id = (SELECT MAX(r3.id) FROM scan_runs r3
                                    WHERE r3.source_id = r2.source_id AND r3.kind = 'img'
                                      AND r3.status = 'completed')),
                    (SELECT COUNT(*) FROM col_models c2
                     JOIN img_entries e2 ON e2.id = c2.img_entry_id
                     JOIN scan_runs r2 ON r2.id = e2.scan_id
                     WHERE c2.source_id = s.id AND c2.body_status LIKE 'malformed%'
                       AND r2.kind = 'img' AND r2.status = 'completed'
                       AND r2.id = (SELECT MAX(r3.id) FROM scan_runs r3
                                    WHERE r3.source_id = r2.source_id AND r3.kind = 'img'
                                      AND r3.status = 'completed')),
                    (SELECT COUNT(*) FROM col_models c2
                     JOIN img_entries e2 ON e2.id = c2.img_entry_id
                     JOIN scan_runs r2 ON r2.id = e2.scan_id
                     WHERE c2.source_id = s.id AND c2.body_status LIKE 'unsupported%'
                       AND r2.kind = 'img' AND r2.status = 'completed'
                       AND r2.id = (SELECT MAX(r3.id) FROM scan_runs r3
                                    WHERE r3.source_id = r2.source_id AND r3.kind = 'img'
                                      AND r3.status = 'completed'))
             FROM img_entries e
             JOIN scan_runs r ON r.id = e.scan_id
             JOIN asset_sources s ON s.id = e.source_id
             WHERE e.extension = 'col' AND e.bounds_ok = 1 AND {LATEST_COMPLETED}
             GROUP BY s.id ORDER BY lower(s.path)"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], |r| {
            Ok(ColArchiveIndexReport {
                archive_path: r.get(0)?,
                archive_label: r.get(1)?,
                col_entries: r.get(2)?,
                col_entries_indexed: r.get(3)?,
                models_indexed: r.get(4)?,
                body_valid_models: r.get(5)?,
                header_only_models: r.get(6)?,
                malformed_models: r.get(7)?,
                unsupported_models: r.get(8)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let definitions: i64 = conn.query_row("SELECT COUNT(*) FROM ide_models", [], |r| r.get(0))?;
    let col_resolved: i64 = conn.query_row(
        "SELECT COUNT(*) FROM model_assets WHERE asset_kind = 'col' AND resolved = 1",
        [],
        |r| r.get(0),
    )?;
    let by_resolution = resolution_counts(conn, "col")?;
    let txd_by_resolution = resolution_counts(conn, "txd")?;

    let mut unresolved_by_reason: BTreeMap<String, i64> = BTreeMap::new();
    for (status, count) in &by_resolution {
        let reason = if status == "conflict" {
            "conflict"
        } else if status.starts_with("malformed") {
            "malformed"
        } else if status.starts_with("header-only") {
            "header-only"
        } else if status.starts_with("unsupported") {
            "unsupported"
        } else if status == "not-in-index" {
            "not-in-index"
        } else if status == "legacy-empty" {
            "legacy-empty"
        } else {
            continue;
        };
        *unresolved_by_reason.entry(reason.to_string()).or_insert(0) += count;
    }
    // Definitions without any COL relation row at all (should not happen
    // after import, but report honestly instead of dropping them).
    let col_rows: i64 = by_resolution.values().sum();
    if definitions > col_rows {
        unresolved_by_reason.insert("no-relation-row".to_string(), definitions - col_rows);
    }

    let (
        header_mismatch_total,
        id_points_elsewhere_total,
        name_multiple_distinct_total,
        col_link_body_valid,
        col_link_header_only,
        col_link_malformed,
    ) = {
        let lookup = ColIndexLookup::load(conn)?;
        let mut stmt =
            conn.prepare("SELECT model_id, model_name FROM ide_models ORDER BY id")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        let (mut hm, mut ipe, mut nmd) = (0i64, 0i64, 0i64);
        let (mut body_valid, mut header_only, mut malformed) = (0i64, 0i64, 0i64);
        for row in rows {
            let (model_id, model_name) = row?;
            let res = lookup.resolve(&model_name, model_id);
            hm += res.header_mismatch as i64;
            ipe += res.id_points_elsewhere as i64;
            nmd += res.name_multiple_distinct as i64;
            match res.body_state {
                Some(col::ColBodyState::BodyValid) => body_valid += 1,
                Some(col::ColBodyState::HeaderOnly) => header_only += 1,
                Some(col::ColBodyState::Malformed) => malformed += 1,
                None => {}
            }
        }
        (hm, ipe, nmd, body_valid, header_only, malformed)
    };

    Ok(ColLinkReport {
        index_empty: index_models == 0,
        index_models,
        col_entries_total,
        col_entries_indexed,
        by_magic,
        index_body_valid_models,
        index_header_only_models,
        index_malformed_models,
        unsupported_indexed_models,
        col_entry_status_counts,
        col_entry_byte_limit: MAX_COL_ENTRY_BYTES,
        archives,
        definitions,
        col_resolved,
        col_unresolved: definitions - col_resolved,
        col_link_body_valid,
        col_link_header_only,
        col_link_malformed,
        phase6_baseline_col_link: PHASE6_BASELINE_COL_LINK,
        col_link_body_valid_delta_vs_baseline: col_link_body_valid - PHASE6_BASELINE_COL_LINK,
        col_link_pair_delta_vs_baseline: col_link_body_valid + col_link_header_only
            - PHASE6_BASELINE_COL_LINK,
        conflict_total: by_resolution.get("conflict").copied().unwrap_or(0),
        conflict_sample: relation_sample(conn, "conflict")?,
        header_mismatch_total,
        id_points_elsewhere_total,
        name_multiple_distinct_total,
        unsupported_sample: relation_sample(conn, "unsupported%")?,
        header_only_sample: relation_sample(conn, "header-only%")?,
        malformed_sample: relation_sample(conn, "malformed%")?,
        not_in_index_sample: relation_sample(conn, "not-in-index")?,
        by_resolution,
        unresolved_by_reason,
        txd_by_resolution,
        unresolved_dff: classify_unresolved_dff(conn)?,
    })
}

// ------------------------------------------------- unresolved DFF classes

fn normalize_name(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase()
}

fn strip_trailing_digits(name: &str) -> &str {
    name.trim_end_matches(|c: char| c.is_ascii_digit() || c == '_')
}

/// Bounded Levenshtein (early exit past `max`).
fn edit_distance_le(a: &str, b: &str, max: usize) -> Option<usize> {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.len().abs_diff(b.len()) > max {
        return None;
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut cur = vec![i; b.len() + 1];
        let mut row_min = cur[0];
        for j in 1..=b.len() {
            let cost = if a[i - 1] == b[j - 1] { 0 } else { 1 };
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + cost);
            row_min = row_min.min(cur[j]);
        }
        if row_min > max {
            return None;
        }
        prev = cur;
    }
    let dist = prev[b.len()];
    if dist <= max {
        Some(dist)
    } else {
        None
    }
}

/// Similarity rule for classification only (never assigns a Model ID):
/// same name after stripping trailing digits/underscores, one name a prefix
/// of the other (min length 4, length difference ≤ 4), or edit distance ≤ 2
/// on the alphanumeric-normalised names (min length 5).
fn similar_ide_name(
    base_lower: &str,
    ide_names: &[(String, String)], // (name, alphanumeric-normalised)
) -> Option<String> {
    let norm = normalize_name(base_lower);
    let stripped = strip_trailing_digits(base_lower);
    let mut best: Option<(usize, String)> = None;
    for (ide, ide_norm) in ide_names {
        let score = if !stripped.is_empty()
            && strip_trailing_digits(ide) == stripped
            && ide != base_lower
        {
            Some(0)
        } else if norm.len() >= 4
            && ide_norm.len() >= 4
            && norm.len().abs_diff(ide_norm.len()) <= 4
            && (ide_norm.starts_with(&norm) || norm.starts_with(ide_norm.as_str()))
            && *ide_norm != norm
        {
            Some(1 + norm.len().abs_diff(ide_norm.len()))
        } else if norm.len() >= 5 && ide_norm.len() >= 5 {
            edit_distance_le(&norm, ide_norm, 2).map(|d| 10 + d)
        } else {
            None
        };
        if let Some(score) = score {
            let better = best
                .as_ref()
                .map(|(s, n)| score < *s || (score == *s && ide.as_str() < n.as_str()))
                .unwrap_or(true);
            if better {
                best = Some((score, ide.clone()));
                if score == 0 {
                    break;
                }
            }
        }
    }
    best.map(|(_, name)| name)
}

/// Model names declared by opt-in IDE files (samp/unreferenced) from the
/// latest discovery snapshot that are not imported yet. Read-only parse of
/// those files; returns (name -> file label, check mode, files checked,
/// files unreadable).
fn opt_in_model_names(
    conn: &Connection,
) -> AppResult<(HashMap<String, String>, String, i64, i64)> {
    let Some(discovery) = crate::ide_catalog::latest_discovery(conn)? else {
        return Ok((HashMap::new(), "no-snapshot".to_string(), 0, 0));
    };
    let opt_in: Vec<_> = discovery
        .files
        .iter()
        .filter(|f| {
            (f.category == crate::ide_catalog::CATEGORY_SAMP
                || f.category == crate::ide_catalog::CATEGORY_UNREFERENCED)
                && f.exists
                && !f.imported
        })
        .collect();
    if opt_in.is_empty() {
        return Ok((HashMap::new(), "snapshot-no-optin-files".to_string(), 0, 0));
    }
    let mut names: HashMap<String, String> = HashMap::new();
    let mut checked = 0i64;
    let mut unreadable = 0i64;
    for file in opt_in {
        // Re-check import state against the DB: the snapshot may predate an
        // import of this file.
        let imported_rows: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ide_models m JOIN asset_sources s ON s.id = m.source_id
                 WHERE s.kind = 'ide' AND lower(replace(s.path, '\\', '/')) = ?1",
                params![file.path.replace('\\', "/").to_ascii_lowercase()],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if imported_rows > 0 {
            continue;
        }
        match std::fs::read(&file.path) {
            Ok(bytes) => {
                checked += 1;
                let text = String::from_utf8_lossy(&bytes);
                let parsed = crate::assets::ide::parse_str(&text);
                for model in parsed.models {
                    names
                        .entry(model.model_name.trim().to_ascii_lowercase())
                        .or_insert_with(|| format!("{} ({})", file.relative_path, file.category));
                }
            }
            Err(_) => unreadable += 1,
        }
    }
    Ok((names, "snapshot".to_string(), checked, unreadable))
}

/// Classifies DFF entries (distinct names, bounds-ok) that have no imported
/// IDE definition. Classification only — no Model ID is ever assigned here.
pub fn classify_unresolved_dff(conn: &Connection) -> AppResult<UnresolvedDffClassification> {
    let ide_names: Vec<String> = {
        let mut stmt =
            conn.prepare("SELECT DISTINCT lower(model_name) FROM ide_models ORDER BY 1")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    let ide_set: HashSet<&str> = ide_names.iter().map(|s| s.as_str()).collect();
    let ide_names_norm: Vec<(String, String)> = ide_names
        .iter()
        .map(|n| (n.clone(), normalize_name(n)))
        .collect();

    // Distinct DFF names with the archives holding them.
    let mut dff_archives: BTreeMap<String, (String, Vec<String>)> = BTreeMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT e.name, e.name_lower, s.label FROM img_entries e
             JOIN asset_sources s ON s.id = e.source_id
             WHERE e.extension = 'dff' AND e.bounds_ok = 1
             ORDER BY e.name_lower, lower(s.path)",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?;
        for row in rows {
            let (name, lower, label) = row?;
            let entry = dff_archives.entry(lower).or_insert_with(|| (name, Vec::new()));
            if !entry.1.contains(&label) {
                entry.1.push(label);
            }
        }
    }

    let (opt_in_names, opt_in_check, opt_in_checked, opt_in_unreadable) =
        opt_in_model_names(conn)?;

    let mut items: Vec<UnresolvedDffItem> = Vec::new();
    let mut by_class: BTreeMap<String, i64> = BTreeMap::new();
    for (lower, (name, archives)) in &dff_archives {
        let base = lower.strip_suffix(".dff").unwrap_or(lower);
        if ide_set.contains(base) {
            continue;
        }
        let (classification, detail, similar_to) =
            if let Some(file) = opt_in_names.get(base) {
                (
                    "opt-in-not-imported".to_string(),
                    format!(
                        "definisi ada di {file} (kategori opt-in) tetapi file itu belum diimpor"
                    ),
                    None,
                )
            } else if let Some(similar) = similar_ide_name(base, &ide_names_norm) {
                (
                    "similar-name".to_string(),
                    format!(
                        "tidak ada definisi IDE bernama sama; nama mirip terdekat '{similar}' \
                         (klasifikasi saja, bukan pemberian Model ID)"
                    ),
                    Some(similar),
                )
            } else {
                let note = if opt_in_check == "snapshot" {
                    "tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa"
                } else {
                    "tidak ada definisi IDE terimpor; pemeriksaan opt-in tidak bisa dilakukan \
                     (jalankan discovery IDE dulu)"
                };
                ("no-ide".to_string(), note.to_string(), None)
            };
        *by_class.entry(classification.clone()).or_insert(0) += 1;
        items.push(UnresolvedDffItem {
            entry_name: name.clone(),
            archives: archives.clone(),
            classification,
            detail,
            similar_to,
        });
    }

    let total = items.len() as i64;
    let truncated = items.len() > CLASSIFY_CAP;
    items.truncate(CLASSIFY_CAP);
    Ok(UnresolvedDffClassification {
        total,
        by_class,
        opt_in_check,
        opt_in_files_checked: opt_in_checked,
        opt_in_files_unreadable: opt_in_unreadable,
        items,
        items_truncated: truncated,
    })
}

/// Exact `<base>.col` entry with no index rows, classified header-only
/// or malformed from its recorded entry status (P7-1a) — the sibling
/// claim kept while the index is otherwise populated, now never counted
/// resolved. Returns `None` when no such entry exists or any same-named
/// candidate is indexed (an indexed winner/loser must not be bypassed by
/// an unindexed sibling). Among unindexed duplicates the best honest
/// state wins (header-only before malformed), then resolver order.
pub fn unindexed_sibling_col(conn: &Connection, base: &str) -> AppResult<Option<SiblingEntry>> {
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let name_lower = format!("{}.col", base.to_ascii_lowercase());
    let Some(decision) = crate::resolver::resolve_entry(conn, &ctx, &name_lower)? else {
        return Ok(None);
    };
    let mut candidates = vec![decision.chosen.clone()];
    candidates.extend(decision.losers.iter().cloned());
    let mut siblings: Vec<SiblingEntry> = Vec::new();
    for candidate in &candidates {
        let indexed: i64 = conn.query_row(
            "SELECT COUNT(*) FROM col_models WHERE img_entry_id = ?1",
            params![candidate.entry_id],
            |r| r.get(0),
        )?;
        if indexed > 0 {
            return Ok(None);
        }
        let (status, detail): (Option<String>, Option<String>) = conn
            .query_row(
                "SELECT status, detail FROM col_entry_status WHERE img_entry_id = ?1",
                params![candidate.entry_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap_or((None, None));
        let (state, detail) = classify_sibling(
            candidate.size_bytes,
            status.as_deref(),
            detail.as_deref().unwrap_or(""),
        );
        siblings.push(SiblingEntry {
            entry_id: candidate.entry_id,
            entry_name: candidate.entry_name.clone(),
            archive_label: candidate.archive_label.clone(),
            state,
            detail,
        });
    }
    // Stable sort: best state first, resolver order preserved within it.
    siblings.sort_by_key(|sibling| state_rank(sibling.state));
    Ok(siblings.into_iter().next())
}

// ------------------------------------------------------------------ tests

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assets::{explorer, store};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    fn temp_dir(tag: &str) -> PathBuf {
        static SEQ: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "object-explorer-p62-{}-{tag}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    /// Minimal body-valid COL model (zero counts; COLL needs its 0x48
    /// header plus five zero u32 section counts to tile exactly, COL4
    /// stays an unsupported placeholder).
    fn col_model(magic: &str, name: &str, model_id: u16) -> Vec<u8> {
        let total = match magic {
            "COL2" => 0x6c,
            "COL3" => 0x78,
            "COLL" => 0x5c,
            _ => 0x40,
        };
        let mut out = vec![0u8; total];
        out[0..4].copy_from_slice(magic.as_bytes());
        out[4..8].copy_from_slice(&((total - 8) as u32).to_le_bytes());
        out[8..8 + name.len()].copy_from_slice(name.as_bytes());
        out[0x1e..0x20].copy_from_slice(&model_id.to_le_bytes());
        out
    }

    fn col_archive(models: Vec<Vec<u8>>) -> Vec<u8> {
        models.concat()
    }

    /// IMG with one 2048-byte sector per entry, payload zero-padded.
    fn build_img(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
        let mut buf = vec![0u8; 2048 * (entries.len() + 1)];
        buf[0..4].copy_from_slice(b"VER2");
        buf[4..8].copy_from_slice(&(entries.len() as u32).to_le_bytes());
        for (i, (name, payload)) in entries.iter().enumerate() {
            let base = 8 + i * 32;
            buf[base..base + 4].copy_from_slice(&((i + 1) as u32).to_le_bytes());
            buf[base + 4..base + 8].copy_from_slice(&1u32.to_le_bytes());
            buf[base + 8..base + 8 + name.len()].copy_from_slice(name.as_bytes());
            let at = 2048 * (i + 1);
            buf[at..at + payload.len()].copy_from_slice(payload);
        }
        buf
    }

    fn write(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, bytes).expect("write fixture");
        path
    }

    /// Standard fixture: grouped objs.col with house(100)/tree(101),
    /// legacy.col with a COLL model, plus DFF/TXD entries.
    fn fixture_db(tag: &str) -> (PathBuf, Connection) {
        let dir = temp_dir(tag);
        let img = build_img(&[
            ("house.dff", vec![1u8; 16]),
            ("house.txd", vec![2u8; 16]),
            ("tree.dff", vec![3u8; 16]),
            (
                "objs.col",
                col_archive(vec![
                    col_model("COL3", "house", 100),
                    col_model("COL2", "tree", 101),
                ]),
            ),
            ("legacy.col", col_archive(vec![col_model("COLL", "oldped", 7)])),
        ]);
        let img_path = write(&dir, "gta3.img", &img);
        let mut conn = crate::db::open_in_memory().expect("db");
        let summary =
            store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("scan img");
        assert_eq!(summary.col_models_indexed, 3, "2 grouped + 1 legacy");
        (dir, conn)
    }

    fn import_ide_text(dir: &Path, conn: &mut Connection, name: &str, text: &str) {
        let path = write(dir, name, text.as_bytes());
        store::import_ide(conn, &path, &AtomicBool::new(false)).expect("import ide");
    }

    fn relation(conn: &Connection, model_name: &str, kind: &str) -> (i64, String, String, String) {
        conn.query_row(
            "SELECT a.resolved, a.resolution, a.provenance, a.img_entry_name
             FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
             WHERE m.model_name = ?1 AND a.asset_kind = ?2",
            params![model_name, kind],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .expect("relation row")
    }

    #[test]
    fn header_index_walks_mixed_magics_honestly() {
        let mut payload = col_archive(vec![
            col_model("COL3", "alpha", 10),
            col_model("COLL", "legacy", 7),
            col_model("COL4", "future", 9),
            col_model("COL2", "beta", 11),
        ]);
        payload.extend([0u8; 64]); // sector padding
        let rows = col::header_index(&payload);
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[0].magic, "COL3");
        assert_eq!(rows[0].body_status, "ok", "body divalidasi P7-1a");
        assert_eq!(rows[0].offset_bytes, 0);
        assert_eq!(rows[1].body_status, "ok", "COLL body-valid sejak P6-7+P7-1a");
        assert_eq!(rows[1].model_id, 7);
        assert_eq!(rows[1].offset_bytes, 0x78);
        assert_eq!(rows[2].body_status, "unsupported: COL4");
        assert_eq!(rows[2].model_id, 0, "COL4 header id offset unverified");
        assert_eq!(rows[3].name, "beta");
        assert_eq!(rows[3].body_status, "ok");
        // Truncated tail stops the walk without inventing a model, and
        // the detailed report records why.
        let mut truncated = col_model("COL3", "alpha", 10);
        truncated.extend_from_slice(b"COL3\xff\xff");
        let detailed = col::header_index_detailed(&truncated);
        assert_eq!(detailed.rows.len(), 1);
        assert!(detailed.warnings.iter().any(|w| w.contains("terpotong")), "{:?}", detailed.warnings);
        assert!(col::header_index(&[0u8; 2048]).is_empty());
    }

    #[test]
    fn migration_0007_to_0008_keeps_existing_data() {
        let mut conn = Connection::open_in_memory().expect("db");
        for m in &crate::db::migrations::MIGRATIONS[..7] {
            conn.execute_batch(m.sql).expect("apply old");
            conn.pragma_update(None, "user_version", m.version)
                .expect("set version");
        }
        conn.execute(
            "INSERT INTO asset_sources (id, path, kind, label) VALUES (1, 'C:/gta3.img', 'img', 'gta3.img')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO scan_runs (id, source_id, kind, status) VALUES (1, 1, 'img', 'completed')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO img_entries (id, scan_id, source_id, name, name_lower, extension,
                                      offset_sector, size_sector, offset_bytes, size_bytes, bounds_ok)
             VALUES (1, 1, 1, 'objs.col', 'objs.col', 'col', 1, 1, 2048, 2048, 1)",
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
        conn.execute(
            "INSERT INTO model_assets (ide_model_id, asset_kind, img_entry_id, img_entry_name, resolved)
             VALUES (1, 'col', NULL, 'house.col', 0)",
            [],
        )
        .unwrap();

        let version = crate::db::migrations::apply(&mut conn).expect("upgrade");
        assert_eq!(version, 11);
        assert_eq!(version, crate::db::migrations::LATEST_VERSION);
        // Old rows intact, new columns default empty, index starts empty
        // (backfill is explicit, never a silent migration side effect).
        let (name, resolution): (String, String) = conn
            .query_row(
                "SELECT img_entry_name, resolution FROM model_assets WHERE ide_model_id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(name, "house.col");
        assert_eq!(resolution, "");
        assert_eq!(index_size(&conn).unwrap(), 0);
        let ide_rows: i64 = conn
            .query_row("SELECT COUNT(*) FROM ide_models", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ide_rows, 1);
    }

    #[test]
    fn scan_indexes_grouped_col_and_rescan_replaces() {
        let (dir, mut conn) = fixture_db("scan-index");
        assert_eq!(index_size(&conn).unwrap(), 3);
        let (entry, archive, magic, status): (String, String, String, String) = conn
            .query_row(
                "SELECT col_entry_name, (SELECT label FROM asset_sources WHERE id = source_id),
                        magic, body_status FROM col_models WHERE model_name = 'house'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap();
        assert_eq!(entry, "objs.col");
        assert_eq!(archive, "gta3.img");
        assert_eq!(magic, "COL3");
        assert_eq!(status, "ok", "body-valid setelah validasi P7-1a");

        // Re-scan replaces entries and index rows, never duplicates.
        let img_path = dir.join("gta3.img");
        store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("rescan");
        assert_eq!(index_size(&conn).unwrap(), 3);
        let total: i64 = conn
            .query_row("SELECT COUNT(*) FROM col_models", [], |r| r.get(0))
            .unwrap();
        assert_eq!(total, 3);
    }

    #[test]
    fn backfill_is_idempotent_and_keeps_index_on_read_failure() {
        let (_dir, mut conn) = fixture_db("backfill");
        // Simulate a pre-P6-2 database: entries scanned, index empty.
        conn.execute("DELETE FROM col_models", []).unwrap();
        assert_eq!(index_size(&conn).unwrap(), 0);

        let first = backfill(&mut conn).expect("backfill");
        assert_eq!(first.col_entries_checked, 2);
        assert_eq!(first.col_entries_indexed, 2);
        assert_eq!(first.col_entries_failed, 0);
        assert_eq!(first.models_indexed, 3);
        assert_eq!(first.unsupported_models, 0, "COLL body-valid sejak P6-7+P7-1a");
        assert_eq!(first.body_valid_models, 3);
        assert_eq!(first.header_only_models, 0);
        assert_eq!(first.malformed_models, 0);
        assert_eq!(first.entry_status_counts.get("ok"), Some(&2));
        assert_eq!(first.col_entry_byte_limit, MAX_COL_ENTRY_BYTES);
        assert_eq!(first.by_magic.get("COL3"), Some(&1));
        assert_eq!(index_size(&conn).unwrap(), 3);

        let second = backfill(&mut conn).expect("backfill again");
        assert_eq!(second.models_indexed, 3);
        let total: i64 = conn
            .query_row("SELECT COUNT(*) FROM col_models", [], |r| r.get(0))
            .unwrap();
        assert_eq!(total, 3, "idempotent: no duplicates");

        // Archive file gone: entries fail, previous index rows are kept.
        conn.execute(
            "UPDATE asset_sources SET path = 'Z:/gone/gta3.img' WHERE kind = 'img'",
            [],
        )
        .unwrap();
        let failed = backfill(&mut conn).expect("backfill missing file");
        assert_eq!(failed.col_entries_failed, 2);
        assert_eq!(failed.col_entries_indexed, 0);
        assert_eq!(index_size(&conn).unwrap(), 3, "old index kept on failure");
    }

    #[test]
    fn ide_import_resolves_col_by_name_id_and_reports_conflicts() {
        let (dir, mut conn) = fixture_db("resolve");
        import_ide_text(
            &dir,
            &mut conn,
            "test.ide",
            "objs\n\
             100, house, house, 100, 0\n\
             555, tree, tree, 100, 0\n\
             101, renamed_tree, renamed_tree, 100, 0\n\
             100, tree, tree, 100, 0\n\
             7, oldped, oldped, 100, 0\n\
             999, ghost, ghost, 100, 0\n\
             end\n",
        );

        // name+id same model.
        let (resolved, status, provenance, entry) = relation(&conn, "house", "col");
        assert_eq!((resolved, status.as_str()), (1, "name+id"));
        assert_eq!(entry, "objs.col");
        assert!(provenance.contains("objs.col di gta3.img"), "{provenance}");

        // name only (header ID 101 != IDE 555), mismatch recorded.
        let rows: Vec<(i64, String, String)> = {
            let mut stmt = conn
                .prepare(
                    "SELECT a.resolved, a.resolution, a.provenance FROM model_assets a
                     JOIN ide_models m ON m.id = a.ide_model_id
                     WHERE m.model_name = 'tree' AND a.asset_kind = 'col' ORDER BY m.model_id",
                )
                .unwrap();
            let mapped = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .unwrap();
            mapped.collect::<Result<Vec<_>, _>>().unwrap()
        };
        // model_id 100 'tree': name -> tree(101), id -> house(100).
        // P6-3 name-first: resolved by name, discrepancy recorded, the
        // ID-pointed model named and deliberately not used.
        assert_eq!(rows[0].0, 1);
        assert_eq!(rows[0].1, "name");
        assert!(rows[0].2.contains("nama-dulu"), "{}", rows[0].2);
        assert!(rows[0].2.contains("menunjuk model COL lain"), "{}", rows[0].2);
        assert!(rows[0].2.contains("house"), "{}", rows[0].2);
        // model_id 555 'tree': name only.
        assert_eq!(rows[1].0, 1);
        assert_eq!(rows[1].1, "name");
        assert!(rows[1].2.contains("header ID 101"), "{}", rows[1].2);

        // id only (COL name differs), recorded.
        let (resolved, status, provenance, _) = relation(&conn, "renamed_tree", "col");
        assert_eq!((resolved, status.as_str()), (1, "id"));
        assert!(provenance.contains("nama COL 'tree'"), "{provenance}");

        // COLL v1 (P6-7): body-valid, resolves name+id like COL2/COL3.
        let (resolved, status, _, entry) = relation(&conn, "oldped", "col");
        assert_eq!(resolved, 1);
        assert_eq!(status, "name+id");
        assert_eq!(entry, "legacy.col");

        // not in index.
        let (resolved, status, _, entry) = relation(&conn, "ghost", "col");
        assert_eq!((resolved, status.as_str()), (0, "not-in-index"));
        assert_eq!(entry, "ghost.col");

        // TXD/DFF tiers recorded; TXD frozen relation stays IDE-tier.
        let (resolved, status, provenance, _) = relation(&conn, "house", "txd");
        assert_eq!((resolved, status.as_str()), (1, "ide"));
        assert!(provenance.contains("house.txd di gta3.img"), "{provenance}");
        let (resolved, status, _, _) = relation(&conn, "house", "dff");
        assert_eq!((resolved, status.as_str()), (1, "name"));

        // Report aggregates the same story.
        let rep = report(&conn).expect("report");
        assert_eq!(rep.definitions, 6);
        assert_eq!(rep.col_resolved, 5, "former conflict + COLL resolve by name");
        assert_eq!(rep.conflict_total, 0);
        assert_eq!(rep.header_mismatch_total, 2);
        assert_eq!(rep.id_points_elsewhere_total, 1);
        assert_eq!(rep.unresolved_by_reason.get("conflict"), None);
        assert_eq!(rep.unresolved_by_reason.get("unsupported"), None);
        assert_eq!(rep.unresolved_by_reason.get("not-in-index"), Some(&1));
        assert_eq!(rep.index_models, 3);
        assert_eq!(rep.index_body_valid_models, 3);
        assert_eq!(rep.index_header_only_models, 0);
        assert_eq!(rep.index_malformed_models, 0);
        assert_eq!(rep.col_link_body_valid, 5);
        assert_eq!(rep.col_link_header_only, 0);
        assert_eq!(rep.col_link_malformed, 0);
        assert_eq!(rep.phase6_baseline_col_link, 10_662);
        assert_eq!(rep.col_link_pair_delta_vs_baseline, 5 - 10_662);
        assert_eq!(rep.col_entries_indexed, 2);
    }

    #[test]
    fn relink_after_backfill_without_ide_reimport() {
        let dir = temp_dir("relink");
        let mut conn = crate::db::open_in_memory().expect("db");
        // IDE first (no archives): COL cannot resolve yet.
        import_ide_text(&dir, &mut conn, "a.ide", "objs\n100, house, house, 100, 0\nend\n");
        let (resolved, status, _, _) = relation(&conn, "house", "col");
        assert_eq!((resolved, status.as_str()), (0, "not-in-index"));

        // Scan IMG afterwards (indexes COL), then relink only.
        let img = build_img(&[
            ("house.dff", vec![1u8; 8]),
            ("objs.col", col_archive(vec![col_model("COL3", "house", 100)])),
        ]);
        let img_path = write(&dir, "gta3.img", &img);
        store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("scan");

        let summary = relink(&mut conn).expect("relink");
        assert_eq!(summary.col_resolved_before, 0);
        assert_eq!(summary.col_resolved_after, 1);
        assert_eq!(summary.by_resolution.get("name+id"), Some(&1));
        let (resolved, status, provenance, entry) = relation(&conn, "house", "col");
        assert_eq!((resolved, status.as_str()), (1, "name+id"));
        assert_eq!(entry, "objs.col");
        assert!(provenance.contains("gta3.img"), "{provenance}");
        // DFF frozen flag untouched by relink (still unresolved: IDE was
        // imported before the scan), only audit text filled.
        let (dff_resolved, dff_status, _, _) = relation(&conn, "house", "dff");
        assert_eq!(dff_resolved, 0);
        assert_eq!(dff_status, "name-unresolved");
    }

    #[test]
    fn model_details_index_provenance_conflict_and_txd_tiers() {
        let (dir, mut conn) = fixture_db("details");
        import_ide_text(
            &dir,
            &mut conn,
            "test.ide",
            "objs\n100, house, house, 100, 0\n100, tree, missing_txd, 100, 0\nend\n",
        );

        let details = explorer::model_details(&conn, "house.dff").expect("details");
        assert!(details.col_available);
        assert_eq!(details.col_entry.as_deref(), Some("objs.col"));
        assert_eq!(details.col_resolution.as_deref(), Some("name+id"));
        assert_eq!(details.col_archive_label.as_deref(), Some("gta3.img"));
        assert_eq!(details.col_model_name.as_deref(), Some("house"));
        assert_eq!(details.col_header_model_id, Some(100));
        assert_eq!(details.col_magic.as_deref(), Some("COL3"));
        assert_eq!(details.col_body_status.as_deref(), Some("ok"));
        assert!(details.col_conflict.is_none());
        assert_eq!(details.dff_archive_label.as_deref(), Some("gta3.img"));
        assert_eq!(details.txd_resolution.as_deref(), Some("ide"));
        assert_eq!(details.txd_archive_label.as_deref(), Some("gta3.img"));
        assert_eq!(details.ide_file.as_deref(), Some("test.ide"));
        assert_eq!(details.ide_line_no, Some(2));
        assert_eq!(details.ide_definitions, 1);

        // tree with Model ID 100: name -> tree(101), id -> house(100).
        // P6-3 name-first: COL available by name; discrepancy surfaced.
        let conflict = explorer::model_details(&conn, "tree.dff").expect("conflict details");
        assert!(conflict.col_available, "name-first picks the name match");
        assert_eq!(conflict.col_resolution.as_deref(), Some("name"));
        assert_eq!(conflict.col_model_name.as_deref(), Some("tree"));
        assert_eq!(conflict.col_header_model_id, Some(101));
        assert!(conflict.col_conflict.is_some(), "discrepancy note kept");
        // TXD: IDE names missing_txd (absent), no basename tree.txd, DFF
        // payload is not a real DFF so content tier finds nothing.
        assert_eq!(conflict.txd_resolution.as_deref(), Some("ide-unresolved"));
    }

    #[test]
    fn model_details_falls_back_to_legacy_scan_when_index_empty() {
        let (dir, mut conn) = fixture_db("fallback");
        import_ide_text(&dir, &mut conn, "a.ide", "objs\n100, house, house, 100, 0\nend\n");
        conn.execute("DELETE FROM col_models", []).unwrap();
        conn.execute("DELETE FROM col_entry_status", []).unwrap();
        assert_eq!(index_size(&conn).unwrap(), 0);
        assert!(!index_attempted(&conn).unwrap());

        // Grouped archive found by the legacy scan, body validated.
        let details = explorer::model_details(&conn, "house.dff").expect("details");
        assert!(details.col_available);
        assert_eq!(details.col_entry.as_deref(), Some("objs.col"));
        assert_eq!(details.col_resolution.as_deref(), Some("legacy-scan"));
    }

    #[test]
    fn unresolved_dff_classification_optin_similar_and_no_ide() {
        let dir = temp_dir("classify");
        // Install layout for discovery: data/gta.dat + SAMP/SAMP.ide opt-in.
        std::fs::create_dir_all(dir.join("data")).unwrap();
        std::fs::create_dir_all(dir.join("SAMP")).unwrap();
        write(&dir.join("data"), "gta.dat", b"IDE DATA\\a.IDE\n");
        write(
            &dir.join("data"),
            "a.ide",
            b"objs\n100, house, house, 100, 0\nend\n",
        );
        write(
            &dir.join("SAMP"),
            "SAMP.ide",
            b"objs\n19000, samp_obj, samp_obj, 100, 0\nend\n",
        );

        let img = build_img(&[
            ("house.dff", vec![1u8; 8]),
            ("samp_obj.dff", vec![1u8; 8]),
            ("house2.dff", vec![1u8; 8]),
            ("zz_unknown.dff", vec![1u8; 8]),
        ]);
        let img_path = write(&dir, "gta3.img", &img);
        let mut conn = crate::db::open_in_memory().expect("db");
        store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("scan");
        // Import only the map IDE; samp stays opt-in/not imported.
        store::import_ide(
            &mut conn,
            &dir.join("data/a.ide"),
            &AtomicBool::new(false),
        )
        .expect("import map ide");
        crate::ide_catalog::discover(&conn, &dir.join("data/gta.dat")).expect("discover");

        let class = classify_unresolved_dff(&conn).expect("classify");
        assert_eq!(class.total, 3);
        assert_eq!(class.opt_in_check, "snapshot");
        assert_eq!(class.by_class.get("opt-in-not-imported"), Some(&1));
        assert_eq!(class.by_class.get("similar-name"), Some(&1));
        assert_eq!(class.by_class.get("no-ide"), Some(&1));
        let by_name: HashMap<&str, &UnresolvedDffItem> = class
            .items
            .iter()
            .map(|i| (i.entry_name.as_str(), i))
            .collect();
        assert_eq!(
            by_name["samp_obj.dff"].classification,
            "opt-in-not-imported"
        );
        assert_eq!(by_name["house2.dff"].classification, "similar-name");
        assert_eq!(by_name["house2.dff"].similar_to.as_deref(), Some("house"));
        assert_eq!(by_name["zz_unknown.dff"].classification, "no-ide");
        assert_eq!(by_name["zz_unknown.dff"].archives, vec!["gta3.img".to_string()]);
    }

    #[test]
    fn exact_sibling_entry_states_are_honest_never_resolved() {
        // P7-1a sibling states: a zero-payload sibling is malformed, an
        // unindexed sibling is header-only, an empty sibling is
        // malformed — none counts resolved (Phase 6 counted all three).
        let dir = temp_dir("sibling");
        let img = build_img(&[
            ("tree1.dff", vec![1u8; 8]),
            ("tree1.txd", vec![2u8; 8]),
            ("tree1.col", vec![0u8; 64]),
            ("objs.col", col_archive(vec![col_model("COL3", "house", 100)])),
        ]);
        let img_path = write(&dir, "gta3.img", &img);
        let mut conn = crate::db::open_in_memory().expect("db");
        store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("scan");
        import_ide_text(&dir, &mut conn, "a.ide", "objs\n555, tree1, tree1, 50, 0\nend\n");
        let (resolved, status, provenance, entry) = relation(&conn, "tree1", "col");
        assert_eq!((resolved, status.as_str()), (0, "malformed:sibling-entry"));
        assert_eq!(entry, "tree1.col");
        assert!(provenance.contains("semua nol"), "{provenance}");
        assert!(provenance.contains("tidak dihitung resolved"), "{provenance}");
        // The entry status is recorded even though it produced no models.
        let (entry_status, models): (String, i64) = conn
            .query_row(
                "SELECT status, models_indexed FROM col_entry_status WHERE col_entry_name = 'tree1.col'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!((entry_status.as_str(), models), ("malformed", 0));

        // Simulate a never-indexed sibling (pre-0010 DB): header-only.
        conn.execute("DELETE FROM col_entry_status WHERE col_entry_name = 'tree1.col'", [])
            .unwrap();
        let summary = relink(&mut conn).expect("relink header-only sibling");
        assert_eq!(summary.col_link_header_only, 1);
        assert_eq!(summary.col_link_body_valid, 0);
        let (resolved, status, provenance, _) = relation(&conn, "tree1", "col");
        assert_eq!((resolved, status.as_str()), (0, "header-only:sibling-entry"));
        assert!(provenance.contains("belum pernah diindeks"), "{provenance}");

        // Empty sibling (0 byte): malformed even without a status row.
        conn.execute(
            "UPDATE img_entries SET size_bytes = 0 WHERE name_lower = 'tree1.col'",
            [],
        )
        .unwrap();
        let summary = relink(&mut conn).expect("relink empty sibling");
        assert_eq!(summary.col_link_malformed, 1);
        let (resolved, status, provenance, _) = relation(&conn, "tree1", "col");
        assert_eq!((resolved, status.as_str()), (0, "malformed:sibling-entry"));
        assert!(provenance.contains("kosong (0 byte)"), "{provenance}");
    }

    #[test]
    fn corrupt_models_index_malformed_neighbours_still_resolve() {
        // P7-1a/1d integration: a known-corrupt-style COLL (unknown
        // section non-zero) and a COL3 with a non-finite header inside a
        // grouped archive index as malformed rows; valid neighbours
        // resolve; the report pair explains the counts.
        let dir = temp_dir("corrupt-mixed");
        let mut cop = col_model("COLL", "cop", 7);
        cop[0x4c..0x50].copy_from_slice(&1u32.to_le_bytes()); // unknown section
        let mut broken = col_model("COL3", "broken", 102);
        broken[0x20..0x24].copy_from_slice(&f32::NAN.to_le_bytes());
        let img = build_img(&[(
            "objs.col",
            col_archive(vec![
                col_model("COL3", "house", 100),
                cop,
                broken,
                col_model("COL2", "tree", 101),
            ]),
        )]);
        let img_path = write(&dir, "gta3.img", &img);
        let mut conn = crate::db::open_in_memory().expect("db");
        let scan = store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("scan");
        assert_eq!(scan.col_models_indexed, 4, "corrupt models are indexed, not dropped");
        import_ide_text(
            &dir,
            &mut conn,
            "a.ide",
            "objs\n100, house, house, 100, 0\n7, cop, cop, 100, 0\n102, broken, broken, 100, 0\n101, tree, tree, 100, 0\nend\n",
        );
        assert_eq!(relation(&conn, "house", "col").0, 1);
        assert_eq!(relation(&conn, "tree", "col").0, 1);
        let (resolved, status, provenance, _) = relation(&conn, "cop", "col");
        assert_eq!((resolved, status.as_str()), (0, "malformed:name+id"));
        assert!(provenance.contains("section unknown COLL"), "{provenance}");
        let (resolved, status, provenance, _) = relation(&conn, "broken", "col");
        assert_eq!((resolved, status.as_str()), (0, "malformed:name+id"));
        assert!(provenance.contains("non-finite"), "{provenance}");

        let rep = report(&conn).expect("report");
        assert_eq!(rep.index_models, 4);
        assert_eq!(rep.index_body_valid_models, 2);
        assert_eq!(rep.index_header_only_models, 0);
        assert_eq!(rep.index_malformed_models, 2);
        assert_eq!(
            rep.index_body_valid_models + rep.index_header_only_models + rep.index_malformed_models,
            rep.index_models,
            "state counts sum to the index population"
        );
        assert_eq!(rep.col_link_body_valid, 2);
        assert_eq!(rep.col_link_header_only, 0);
        assert_eq!(rep.col_link_malformed, 2);
        assert_eq!(rep.col_resolved, 2, "stored resolved is body-valid only");
        assert_eq!(rep.unresolved_by_reason.get("malformed"), Some(&2));
        assert_eq!(rep.malformed_sample.len(), 2);
        assert_eq!(rep.col_entry_status_counts.get("partial"), Some(&1));
        assert_eq!(rep.archives[0].body_valid_models, 2);
        assert_eq!(rep.archives[0].malformed_models, 2);

        // Relink reports the same pair against the Phase 6 baseline.
        let summary = relink(&mut conn).expect("relink");
        assert_eq!(summary.col_link_body_valid, 2);
        assert_eq!(summary.col_link_header_only, 0);
        assert_eq!(summary.col_link_malformed, 2);
        assert_eq!(summary.phase6_baseline_col_link, 10_662);
        assert_eq!(summary.col_link_body_valid_delta_vs_baseline, 2 - 10_662);
    }

    #[test]
    fn legacy_header_indexed_rows_are_header_only_until_backfill() {
        // Upgrade path: a Phase 6 database has header-indexed rows and
        // resolved relations. P7-1a counts them header-only (not
        // resolved) until backfill revalidates the bodies, then relink
        // restores the body-valid link — no silent claim either way.
        let (dir, mut conn) = fixture_db("legacy-header-only");
        conn.execute("UPDATE col_models SET body_status = 'header-indexed'", [])
            .unwrap();
        conn.execute("DELETE FROM col_entry_status", []).unwrap();
        import_ide_text(&dir, &mut conn, "a.ide", "objs\n100, house, house, 100, 0\nend\n");
        let (resolved, status, provenance, _) = relation(&conn, "house", "col");
        assert_eq!((resolved, status.as_str()), (0, "header-only:name+id"));
        assert!(provenance.contains("backfill"), "{provenance}");
        let rep = report(&conn).expect("report legacy");
        assert_eq!(rep.index_header_only_models, 3);
        assert_eq!(rep.col_link_body_valid, 0);
        assert_eq!(rep.col_link_header_only, 1);

        let backfill = backfill(&mut conn).expect("backfill revalidates");
        assert_eq!(backfill.body_valid_models, 3);
        assert_eq!(backfill.header_only_models, 0);
        let summary = relink(&mut conn).expect("relink after backfill");
        assert_eq!(summary.col_link_body_valid, 1);
        assert_eq!(summary.col_link_header_only, 0);
        let (resolved, status, _, _) = relation(&conn, "house", "col");
        assert_eq!((resolved, status.as_str()), (1, "name+id"));
    }

    #[test]
    fn backfill_over_limit_entry_fails_and_keeps_old_index() {
        // P7-1d unified limit: an entry over 64 MiB is not read; the
        // previous index rows stay and the failure names the limit.
        let (_dir, mut conn) = fixture_db("backfill-over-limit");
        conn.execute(
            "UPDATE img_entries SET size_bytes = ?1 WHERE name_lower = 'objs.col'",
            params![MAX_COL_ENTRY_BYTES + 1],
        )
        .unwrap();
        let summary = backfill(&mut conn).expect("backfill");
        assert_eq!(summary.col_entries_failed, 1);
        assert_eq!(summary.col_entries_indexed, 1, "legacy.col still processed per entry");
        assert!(
            summary.errors.iter().any(|e| e.contains("melebihi batas COL")),
            "{:?}",
            summary.errors
        );
        assert_eq!(index_size(&conn).unwrap(), 3, "old index kept for the failed entry");
    }

    #[test]
    fn sibling_classification_covers_empty_over_limit_and_unreadable() {
        use col::ColBodyState::*;
        assert_eq!(classify_sibling(0, None, "").0, Malformed);
        assert_eq!(classify_sibling(MAX_COL_ENTRY_BYTES + 1, None, "").0, Malformed);
        assert_eq!(classify_sibling(2048, None, "").0, HeaderOnly);
        assert_eq!(classify_sibling(2048, Some("unreadable"), "gone").0, HeaderOnly);
        assert_eq!(classify_sibling(2048, Some("malformed"), "semua nol").0, Malformed);
    }

    #[test]
    fn duplicate_index_matches_are_recorded_not_hidden() {
        // Same name+id in two archives: P6-3 precedence picks the winner
        // (no gta.dat evidence here, so stable archive path: a.img), both
        // archives named in provenance.
        let dir = temp_dir("dup");
        let mut conn = crate::db::open_in_memory().expect("db");
        for archive in ["a.img", "b.img"] {
            let img = build_img(&[(
                "objs.col",
                col_archive(vec![col_model("COL3", "house", 100)]),
            )]);
            let path = write(&dir, archive, &img);
            store::import_img(&mut conn, &path, &AtomicBool::new(false)).expect("scan");
        }
        import_ide_text(&dir, &mut conn, "a.ide", "objs\n100, house, house, 100, 0\nend\n");
        let (resolved, status, provenance, _) = relation(&conn, "house", "col");
        assert_eq!((resolved, status.as_str()), (1, "name+id"));
        assert!(provenance.contains("a.img"), "{provenance}");
        assert!(provenance.contains("b.img"), "{provenance}");
        assert!(provenance.contains("precedence P6-3"), "{provenance}");
    }
}

#[cfg(test)]
mod p63_name_first_tests {
    use super::*;

    fn cand(
        id: i64,
        name: &str,
        header: i64,
        archive: &str,
        order: i64,
        status: &str,
    ) -> ColCandidate {
        ColCandidate {
            col_model_id: id,
            img_entry_id: id,
            col_entry_name: "objs.col".to_string(),
            archive_path: archive.to_string(),
            archive_label: archive.rsplit('/').next().unwrap_or(archive).to_string(),
            model_name: name.to_string(),
            header_model_id: header,
            magic: if status.starts_with("unsupported") { "COL4" } else { "COL3" }.to_string(),
            body_status: status.to_string(),
            offset_in_entry: 0,
            archive_order: order,
        }
    }

    #[test]
    fn name_first_header_shifted_and_id_elsewhere() {
        // The P6-2 Windows pattern: name exact, header shifted by -40,
        // Model ID points at another model. Resolved by name.
        let name = vec![cand(1, "las_house", 960, "models/gta3.img", 1, "ok")];
        let id = vec![cand(2, "other", 1000, "models/gta3.img", 1, "ok")];
        let res = resolve_candidates("las_house", 1000, name, id);
        assert!(res.resolved);
        assert_eq!(res.status, "name");
        assert_eq!(res.chosen.unwrap().model_name, "las_house");
        assert!(res.header_mismatch);
        assert!(res.id_points_elsewhere);
        assert!(res.provenance.contains("nama-dulu"), "{}", res.provenance);
        assert!(res.provenance.contains("other"), "{}", res.provenance);
    }

    #[test]
    fn header_id_only_when_name_not_found() {
        let id = vec![cand(1, "tree", 101, "models/gta3.img", 1, "ok")];
        let res = resolve_candidates("renamed_tree", 101, vec![], id);
        assert!(res.resolved);
        assert_eq!(res.status, "id");
        assert!(!res.header_mismatch);
        assert!(res.provenance.contains("nama tidak ketemu"), "{}", res.provenance);
        // Neither: not-in-index, nothing invented.
        let res = resolve_candidates("ghost", 999, vec![], vec![]);
        assert_eq!(res.status, "not-in-index");
        assert!(!res.resolved);
    }

    #[test]
    fn name_matching_several_distinct_models_uses_archive_precedence() {
        // Same name, different headers, different archives: gta.dat
        // discovery order decides; all candidates recorded.
        let name = vec![
            cand(1, "house", 100, "models/gta3.img", 1, "ok"),
            cand(2, "house", 555, "models/gta_int.img", 0, "ok"),
        ];
        let res = resolve_candidates("house", 100, name, vec![]);
        assert!(res.resolved);
        assert_eq!(res.chosen.as_ref().unwrap().archive_label, "gta_int.img");
        assert!(res.name_multiple_distinct);
        assert!(res.header_mismatch, "chosen header 555 != IDE 100");
        assert!(res.provenance.contains("gta3.img"), "{}", res.provenance);
        assert!(res.provenance.contains("precedence P6-3"), "{}", res.provenance);
    }

    #[test]
    fn unsupported_name_match_is_not_bypassed_for_supported_id() {
        let name = vec![cand(1, "oldped", 7, "models/gta3.img", 1, "unsupported: COL4")];
        let id = vec![cand(2, "other", 100, "models/gta3.img", 1, "ok")];
        let res = resolve_candidates("oldped", 100, name, id);
        assert!(!res.resolved);
        assert_eq!(res.status, "unsupported:name");
        assert!(res.id_points_elsewhere);
    }

    #[test]
    fn header_only_and_malformed_matches_never_resolve() {
        // Legacy pre-P7-1a row: header readable, body never validated.
        let name = vec![cand(1, "house", 100, "models/gta3.img", 1, "header-indexed")];
        let res = resolve_candidates("house", 100, name, vec![]);
        assert!(!res.resolved);
        assert_eq!(res.status, "header-only:name+id");
        assert!(res.is_header_only());
        assert!(res.provenance.contains("backfill"), "{}", res.provenance);
        // Known-corrupt style malformed row: chosen, named, unresolved.
        let name = vec![cand(
            1,
            "cop",
            7,
            "models/gta3.img",
            1,
            "malformed: array box COLL melewati akhir entry",
        )];
        let id = vec![cand(2, "other", 100, "models/gta3.img", 1, "ok")];
        let res = resolve_candidates("cop", 100, name, id);
        assert!(!res.resolved, "malformed name match is not bypassed for ID");
        assert_eq!(res.status, "malformed:name");
        assert!(res.is_malformed());
        assert!(res.id_points_elsewhere);
        assert!(res.provenance.contains("array box COLL"), "{}", res.provenance);
    }

    #[test]
    fn body_valid_duplicate_beats_header_only_and_malformed() {
        // Same name in three archives: body-valid wins even from the
        // last archive in discovery order; losers stay in provenance.
        let name = vec![
            cand(1, "house", 100, "models/a.img", 0, "malformed: tiling gagal"),
            cand(2, "house", 100, "models/b.img", 1, "header-indexed"),
            cand(3, "house", 100, "models/c.img", 2, "ok"),
        ];
        let res = resolve_candidates("house", 100, name, vec![]);
        assert!(res.resolved);
        assert_eq!(res.status, "name+id");
        assert_eq!(res.chosen.unwrap().archive_label, "c.img");
        assert!(res.provenance.contains("a.img"), "{}", res.provenance);
        assert!(res.provenance.contains("b.img"), "{}", res.provenance);
        // Header-only beats malformed when no body-valid duplicate exists.
        let name = vec![
            cand(1, "house", 100, "models/a.img", 0, "malformed: tiling gagal"),
            cand(2, "house", 100, "models/b.img", 1, "header-indexed"),
        ];
        let res = resolve_candidates("house", 100, name, vec![]);
        assert!(!res.resolved);
        assert_eq!(res.status, "header-only:name+id");
        assert_eq!(res.chosen.unwrap().archive_label, "b.img");
    }

    #[test]
    fn supported_name_match_beats_unsupported_same_name() {
        let name = vec![
            cand(1, "house", 100, "models/gta_int.img", 0, "unsupported: COL4"),
            cand(2, "house", 100, "models/gta3.img", 1, "ok"),
        ];
        let res = resolve_candidates("house", 100, name, vec![]);
        assert!(res.resolved);
        assert_eq!(res.status, "name+id");
        assert_eq!(res.chosen.unwrap().archive_label, "gta3.img");
    }
}
