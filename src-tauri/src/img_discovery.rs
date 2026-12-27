//! Phase 6 P6-1: multi-IMG asset discovery.
//!
//! Discovery only lists files (IMG references in `gta.dat` plus `models/*.img`
//! candidates on disk) and reports their scan status; it never scans an
//! archive by itself and never reads archive contents. Scanning happens only
//! through the explicit batch entry point, which enforces the order the
//! frozen `model_assets.resolved` values require: every selected IMG first,
//! then IDE (re-)import. Any IMG scan outside that order marks coverage as
//! stale instead of letting old numbers pose as current. Since P7-1c
//! (migration 0011) staleness is tracked per IDE category: a category is
//! cleared only when every IDE source holding definitions in it was really
//! re-imported after the archive set changed (run-id watermark), so a
//! subset batch never clears staleness for categories it did not touch.
//! The discovery report counts only the selected categories, and archive
//! entries are reported from the latest *completed* scan only — partial or
//! cancelled entries are counted separately, never shown as completed.
//!
//! Name conflicts between archives are reported with the P6-3 resolver
//! winner and reason (gta.dat archive discovery order, then stable
//! path/index); losing entries stay stored and listed.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use crate::assets::models::{IdeImportSummary, ImgImportSummary};
use crate::assets::store;
use crate::error::{AppError, AppResult};

const LIST_CAP: usize = 500;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImgCandidate {
    pub path: String,
    pub relative_path: String,
    /// "gta.dat", "models-scan", or "gta.dat+models-scan".
    pub declared_by: String,
    pub exists: bool,
    pub size_bytes: i64,
    pub scanned: bool,
    pub last_scan_status: Option<String>,
    pub last_scan_at: Option<String>,
    pub entry_count: i64,
}

/// P7-1c: staleness of one IDE category's frozen coverage relations.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CategoryStale {
    pub category: String,
    pub stale: bool,
    pub reason: String,
}

/// Every category coverage staleness is tracked for, in report order.
pub const COVERAGE_CATEGORIES: [&str; 6] = [
    "map",
    "core",
    "gameplay",
    "samp",
    "unreferenced",
    "unknown",
];

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImgDiscovery {
    pub install_root: String,
    pub gta_dat: String,
    pub declared_missing: Vec<String>,
    pub archives: Vec<ImgCandidate>,
    pub coverage_stale: bool,
    pub stale_reason: String,
    pub stale_categories: Vec<CategoryStale>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveReport {
    pub path: String,
    pub label: String,
    /// Status of the newest IMG scan run for this archive
    /// (completed/cancelled/failed/running). A cancelled or partial
    /// rescan is reported as itself, never as completed.
    pub status: String,
    /// Entries of the latest *completed* scan only.
    pub entries: i64,
    pub by_extension: BTreeMap<String, i64>,
    /// Stored entries belonging to non-completed runs (legacy partial /
    /// cancelled rows). Counted separately, never merged into `entries`.
    pub partial_entries: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct AssetRef {
    pub kind: String,
    pub name: String,
    pub ide_file: String,
    pub category: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MissingAsset {
    pub kind: String,
    pub name: String,
    pub ide_file: String,
    pub category: String,
    pub model_id: i64,
    pub model_name: String,
    pub classification: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NameConflict {
    pub name: String,
    pub archives: Vec<String>,
    /// P6-3 resolver winner archive + recorded reason.
    pub winner_archive: String,
    pub deciding_factor: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImgDiscoveryReport {
    pub include_samp: bool,
    pub include_unreferenced: bool,
    pub categories_included: Vec<String>,
    pub coverage_stale: bool,
    pub stale_reason: String,
    pub stale_categories: Vec<CategoryStale>,
    /// Definitions counted in the numbers below (selected categories).
    pub definitions_included: i64,
    /// Definitions left out because their category was not selected
    /// (including "unknown", which no flag selects).
    pub definitions_excluded: i64,
    pub archives: Vec<ArchiveReport>,
    pub dff_resolved: i64,
    pub dff_missing: i64,
    pub txd_resolved: i64,
    pub txd_missing: i64,
    pub newly_resolved: Vec<AssetRef>,
    pub missing: Vec<MissingAsset>,
    pub missing_total: i64,
    pub name_conflicts: Vec<NameConflict>,
    pub name_conflict_total: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchScanEntry {
    pub path: String,
    pub ok: bool,
    pub error: Option<String>,
    pub summary: Option<ImgImportSummary>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchIdeEntry {
    pub path: String,
    pub ok: bool,
    pub error: Option<String>,
    pub summary: Option<IdeImportSummary>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImgScanBatchResult {
    pub scans: Vec<BatchScanEntry>,
    pub ide_imports: Vec<BatchIdeEntry>,
    pub stopped_before_ide: bool,
    pub coverage_stale: bool,
    pub stale_categories: Vec<CategoryStale>,
    pub report: ImgDiscoveryReport,
}

/// Extracts `IMG <path>` entries from a gta.dat text (comments start with #).
pub fn parse_gta_dat_img_refs(text: &str) -> Vec<String> {
    let mut refs = Vec::new();
    for raw in text.lines() {
        let line = raw.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.splitn(2, char::is_whitespace);
        let command = parts.next().unwrap_or("");
        if !command.eq_ignore_ascii_case("IMG") {
            continue;
        }
        let rest = parts.next().unwrap_or("").trim().trim_matches('"');
        if !rest.is_empty() {
            refs.push(rest.to_string());
        }
    }
    refs
}

fn normalize_key(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/").to_ascii_lowercase()
}

/// Resolves a gta.dat reference against the install root, tolerating Windows
/// separators and case differences (same approach as IDE discovery).
fn resolve_ref(root: &Path, reference: &str) -> PathBuf {
    let cleaned = reference.replace('\\', "/");
    let candidate = PathBuf::from(&cleaned);
    let was_absolute = candidate.is_absolute();
    let joined = if was_absolute {
        candidate
    } else {
        root.join(&cleaned)
    };
    if joined.exists() {
        return joined;
    }
    let mut current = if was_absolute {
        PathBuf::from("/")
    } else {
        root.to_path_buf()
    };
    for component in Path::new(&cleaned).components() {
        let name = component.as_os_str().to_string_lossy().to_string();
        if name == "/" || name.is_empty() {
            continue;
        }
        let exact = current.join(&name);
        if exact.exists() {
            current = exact;
            continue;
        }
        let matched = std::fs::read_dir(&current).ok().and_then(|entries| {
            entries.flatten().map(|e| e.path()).find(|path| {
                path.file_name()
                    .map(|n| n.to_string_lossy().eq_ignore_ascii_case(&name))
                    .unwrap_or(false)
            })
        });
        match matched {
            Some(path) => current = path,
            None => return joined,
        }
    }
    current
}

fn install_root_of(gta_dat: &Path) -> AppResult<(PathBuf, PathBuf)> {
    if !gta_dat.is_file() {
        return Err(AppError::InvalidInput(format!(
            "gta.dat tidak ditemukan: {}",
            gta_dat.display()
        )));
    }
    let file_name = gta_dat
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if file_name != "gta.dat" {
        return Err(AppError::InvalidInput(format!(
            "file harus bernama gta.dat (diterima: '{file_name}')"
        )));
    }
    let gta_abs = if gta_dat.is_absolute() {
        gta_dat.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|err| AppError::InvalidInput(format!("current dir: {err}")))?
            .join(gta_dat)
    };
    let root = gta_abs
        .parent()
        .and_then(|data| data.parent())
        .ok_or_else(|| AppError::InvalidInput("struktur install tidak dikenali".to_string()))?
        .to_path_buf();
    Ok((root, gta_abs))
}

fn category_table_exists(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'coverage_stale_categories'",
        [],
        |r| r.get::<_, i64>(0),
    )
    .optional()
    .ok()
    .flatten()
    .is_some()
}

fn legacy_global_stale(conn: &Connection) -> (bool, String) {
    let row: Option<(i64, String)> = conn
        .query_row(
            "SELECT stale, reason FROM coverage_state WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()
        .flatten();
    match row {
        Some((stale, reason)) => (stale != 0, reason),
        None => (false, String::new()),
    }
}

/// Per-category staleness (P7-1c), every known category in report order.
/// Read-only. On a database that predates migration 0011 the legacy global
/// marker is reported conservatively as every category stale, because the
/// affected categories were never recorded.
pub fn stale_by_category(conn: &Connection) -> Vec<CategoryStale> {
    if !category_table_exists(conn) {
        let (stale, reason) = legacy_global_stale(conn);
        return COVERAGE_CATEGORIES
            .iter()
            .map(|category| CategoryStale {
                category: category.to_string(),
                stale,
                reason: if stale {
                    format!("stale global pra-P7-1c (kategori terdampak tidak tercatat): {reason}")
                } else {
                    String::new()
                },
            })
            .collect();
    }
    let mut rows: HashMap<String, (bool, String)> = HashMap::new();
    if let Ok(mut stmt) =
        conn.prepare("SELECT category, stale, reason FROM coverage_stale_categories")
    {
        if let Ok(mapped) = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)? != 0,
                r.get::<_, String>(2)?,
            ))
        }) {
            for row in mapped.flatten() {
                rows.insert(row.0, (row.1, row.2));
            }
        }
    }
    COVERAGE_CATEGORIES
        .iter()
        .map(|category| {
            let (stale, reason) = rows
                .get(*category)
                .cloned()
                .unwrap_or((false, String::new()));
            CategoryStale {
                category: category.to_string(),
                stale,
                reason: if stale { reason } else { String::new() },
            }
        })
        .collect()
}

/// Names of the categories whose frozen relations are currently stale.
pub fn stale_category_names(conn: &Connection) -> HashSet<String> {
    stale_by_category(conn)
        .into_iter()
        .filter(|c| c.stale)
        .map(|c| c.category)
        .collect()
}

/// (any category stale, combined reason). The global marker is derived
/// from the per-category rows since P7-1c; `coverage_state` is kept in
/// sync for downgrade compatibility but is no longer authoritative.
pub fn coverage_stale(conn: &Connection) -> (bool, String) {
    let stale: Vec<CategoryStale> = stale_by_category(conn)
        .into_iter()
        .filter(|c| c.stale)
        .collect();
    if stale.is_empty() {
        return (false, String::new());
    }
    let reason = stale
        .iter()
        .map(|c| {
            if c.reason.is_empty() {
                c.category.clone()
            } else {
                format!("{}: {}", c.category, c.reason)
            }
        })
        .collect::<Vec<_>>()
        .join("; ");
    (true, format!("kategori basi — {reason}"))
}

/// Idempotent DDL keeps the write paths safe on a database that predates
/// migrations 0007/0011 in a test fixture; the migrations are the normal
/// path. Seeding mirrors migration 0011 (legacy global stale seeds every
/// category, conservatively).
fn ensure_coverage_tables(conn: &Connection) {
    let _ = conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS coverage_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            stale INTEGER NOT NULL DEFAULT 0,
            reason TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS coverage_stale_categories (
            category TEXT PRIMARY KEY,
            stale INTEGER NOT NULL DEFAULT 0,
            reason TEXT NOT NULL DEFAULT '',
            stale_after_run_id INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );",
    );
    for category in COVERAGE_CATEGORIES {
        let _ = conn.execute(
            "INSERT OR IGNORE INTO coverage_stale_categories
                 (category, stale, reason, stale_after_run_id)
             SELECT ?1,
                    COALESCE((SELECT stale FROM coverage_state WHERE id = 1), 0),
                    CASE WHEN COALESCE((SELECT stale FROM coverage_state WHERE id = 1), 0) != 0
                         THEN 'stale global pra-P7-1c (kategori terdampak tidak tercatat): '
                              || COALESCE((SELECT reason FROM coverage_state WHERE id = 1), '')
                         ELSE '' END,
                    COALESCE((SELECT MAX(id) FROM scan_runs), 0)",
            params![category],
        );
    }
}

/// Writes the derived global marker so a downgraded Phase 6 build still
/// sees honest staleness.
fn sync_global_stale(conn: &Connection) {
    ensure_coverage_tables(conn);
    let (stale, reason) = coverage_stale(conn);
    let _ = conn.execute(
        "INSERT INTO coverage_state (id, stale, reason, updated_at)
         VALUES (1, ?1, ?2, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET stale = ?1, reason = ?2, updated_at = datetime('now')",
        params![stale as i64, reason],
    );
}

fn set_category_stale(
    conn: &Connection,
    category: &str,
    stale: bool,
    reason: &str,
    watermark: Option<i64>,
) {
    ensure_coverage_tables(conn);
    match watermark {
        Some(watermark) => {
            let _ = conn.execute(
                "INSERT INTO coverage_stale_categories
                     (category, stale, reason, stale_after_run_id, updated_at)
                 VALUES (?1, ?2, ?3, ?4, datetime('now'))
                 ON CONFLICT(category) DO UPDATE SET
                     stale = ?2, reason = ?3, stale_after_run_id = ?4,
                     updated_at = datetime('now')",
                params![category, stale as i64, reason, watermark],
            );
        }
        None => {
            let _ = conn.execute(
                "INSERT INTO coverage_stale_categories (category, stale, reason, updated_at)
                 VALUES (?1, ?2, ?3, datetime('now'))
                 ON CONFLICT(category) DO UPDATE SET
                     stale = ?2, reason = ?3, updated_at = datetime('now')",
                params![category, stale as i64, reason],
            );
        }
    }
}

fn run_watermark(conn: &Connection) -> i64 {
    conn.query_row("SELECT COALESCE(MAX(id), 0) FROM scan_runs", [], |r| {
        r.get(0)
    })
    .unwrap_or(0)
}

/// ide_model_id -> resolver category for every imported definition.
/// Category evidence is the resolver's (snapshot, import record, path
/// heuristic, else "unknown"), so report filtering and staleness use
/// exactly the category the resolver decides with.
fn definition_categories(conn: &Connection) -> AppResult<HashMap<i64, String>> {
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let mut stmt = conn.prepare(
        "SELECT m.id, s.path, m.category
         FROM ide_models m JOIN asset_sources s ON s.id = m.source_id",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })?;
    let mut out = HashMap::new();
    for row in rows {
        let (id, path, stored) = row?;
        let (category, _source, _order) = ctx.ide_evidence(&path, &stored, None);
        out.insert(id, category);
    }
    Ok(out)
}

/// Path identity for source equivalence: Windows installs have recorded
/// the same IDE file under different spellings (observed on Bent's DB:
/// `D:\GTA\...\data\default.ide` and the double-separator
/// `D:\\GTA\\...\\data\\default.ide`, each holding 86 definitions).
/// Case, separator direction, and repeated separators do not make a
/// different file, so staleness clearing compares normalized paths.
fn normalize_source_path(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    let mut prev_sep = false;
    for c in path.chars() {
        if c == '\\' || c == '/' {
            if !prev_sep {
                out.push('/');
            }
            prev_sep = true;
        } else {
            out.extend(c.to_lowercase());
            prev_sep = false;
        }
    }
    out
}

/// category -> (IDE source id, normalized path) pairs that currently
/// hold definitions in it.
fn ide_sources_by_category(
    conn: &Connection,
) -> AppResult<BTreeMap<String, Vec<(i64, String)>>> {
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let mut stmt = conn.prepare(
        "SELECT DISTINCT m.source_id, s.path, m.category
         FROM ide_models m JOIN asset_sources s ON s.id = m.source_id",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })?;
    let mut out: BTreeMap<String, Vec<(i64, String)>> = BTreeMap::new();
    for row in rows {
        let (source_id, path, stored) = row?;
        let (category, _source, _order) = ctx.ide_evidence(&path, &stored, None);
        let sources = out.entry(category).or_default();
        if !sources.iter().any(|(id, _)| *id == source_id) {
            sources.push((source_id, normalize_source_path(&path)));
        }
    }
    Ok(out)
}

/// Clears staleness for exactly the categories that provably recovered:
/// the category holds no definitions anymore, or every IDE source holding
/// definitions in it has a completed IDE import run newer than the
/// watermark recorded when it was marked stale (really re-imported after
/// the archive set changed). A completed run on an equivalent source row
/// (same normalized path, different recorded spelling) counts: the file
/// really was re-imported, and requiring the duplicate row itself to be
/// re-imported would leave the category stale forever, because imports
/// resolve to one spelling. A subset batch therefore clears only the
/// categories it fully re-imported; every other category stays stale.
/// Returns the resulting per-category state.
pub fn refresh_stale_clearing(conn: &Connection) -> Vec<CategoryStale> {
    ensure_coverage_tables(conn);
    // Fail closed: if the affected sources cannot be determined, nothing
    // is cleared.
    let sources_by_category = match ide_sources_by_category(conn) {
        Ok(map) => map,
        Err(_) => return stale_by_category(conn),
    };
    let stale_rows: Vec<(String, i64)> = conn
        .prepare(
            "SELECT category, stale_after_run_id FROM coverage_stale_categories
             WHERE stale != 0",
        )
        .and_then(|mut stmt| {
            stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .map(|rows| rows.flatten().collect())
        })
        .unwrap_or_default();
    for (category, watermark) in stale_rows {
        let sources = sources_by_category
            .get(&category)
            .cloned()
            .unwrap_or_default();
        // Normalized paths with a completed IDE import after the
        // watermark, across every source row spelling of the file.
        let reimported: HashSet<String> = conn
            .prepare(
                "SELECT DISTINCT s.path FROM scan_runs r
                 JOIN asset_sources s ON s.id = r.source_id
                 WHERE r.kind = 'ide' AND r.status = 'completed' AND r.id > ?1",
            )
            .and_then(|mut stmt| {
                stmt.query_map(params![watermark], |r| r.get::<_, String>(0))
                    .map(|rows| {
                        rows.flatten()
                            .map(|p| normalize_source_path(&p))
                            .collect()
                    })
            })
            .unwrap_or_default();
        let recovered = sources
            .iter()
            .all(|(_, normalized)| reimported.contains(normalized));
        if recovered {
            set_category_stale(conn, &category, false, "", None);
        }
    }
    sync_global_stale(conn);
    stale_by_category(conn)
}

/// Marks coverage stale after an IMG scan changed the archive set that IDE
/// relations were resolved against. Called by `store::import_img` after a
/// completed scan only. Only categories that actually hold frozen
/// relations are marked; with no IDE definitions imported there is
/// nothing frozen to go stale. Seeded/empty categories are then cleared
/// by the same refresh rule as a batch.
pub fn mark_coverage_stale(conn: &Connection, reason: &str) {
    ensure_coverage_tables(conn);
    let watermark = run_watermark(conn);
    if let Ok(sources_by_category) = ide_sources_by_category(conn) {
        for category in sources_by_category.keys() {
            set_category_stale(conn, category, true, reason, Some(watermark));
        }
    }
    refresh_stale_clearing(conn);
}

/// Updates the reason of already-stale categories (e.g. a batch stopped
/// before IDE re-import) without touching their watermark, so the
/// clearing rule still requires a real re-import after the marking.
fn restate_stale_reason(conn: &Connection, categories: &HashSet<String>, reason: &str) {
    for entry in stale_by_category(conn) {
        if entry.stale && categories.contains(&entry.category) {
            set_category_stale(conn, &entry.category, true, reason, None);
        }
    }
    sync_global_stale(conn);
}

/// Categories a report/batch selection includes. "unknown" is never
/// selected by a flag; its definitions are reported as excluded.
fn selected_categories(include_samp: bool, include_unreferenced: bool) -> Vec<String> {
    let mut categories = vec!["map".to_string(), "core".to_string(), "gameplay".to_string()];
    if include_samp {
        categories.push("samp".to_string());
    }
    if include_unreferenced {
        categories.push("unreferenced".to_string());
    }
    categories
}

/// Scan status for one candidate: newest run status, and the entry count
/// of the latest *completed* scan only (partial/cancelled entries never
/// inflate it). Exact normalized-path match first; a
/// basename fallback covers sources recorded under a different install
/// path spelling (observed on Windows: gta3.img scanned but reported
/// unscanned). Exact match always wins when both exist.
fn scan_state(conn: &Connection, normalized: &str) -> AppResult<(bool, Option<String>, Option<String>, i64)> {
    let row: Option<(Option<String>, Option<String>, i64)> = conn
        .query_row(
            "SELECT s.last_scan_at,
                    (SELECT r.status FROM scan_runs r WHERE r.source_id = s.id AND r.kind = 'img' ORDER BY r.id DESC LIMIT 1),
                    (SELECT COUNT(*) FROM img_entries e
                      WHERE e.source_id = s.id
                        AND e.scan_id = (SELECT r2.id FROM scan_runs r2
                                          WHERE r2.source_id = s.id AND r2.kind = 'img'
                                            AND r2.status = 'completed'
                                          ORDER BY r2.id DESC LIMIT 1))
             FROM asset_sources s
             WHERE s.kind = 'img' AND (
                 lower(replace(s.path, '\\', '/')) = ?1
                 OR lower(replace(s.path, '\\', '/')) LIKE '%/' || ?2
             )
             ORDER BY (lower(replace(s.path, '\\', '/')) = ?1) DESC, s.id DESC LIMIT 1",
            params![
                normalized,
                normalized.rsplit('/').next().unwrap_or(normalized)
            ],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    Ok(match row {
        Some((last_at, status, entries)) => (
            status.as_deref() == Some("completed"),
            status,
            last_at,
            entries,
        ),
        None => (false, None, None, 0),
    })
}

/// Lists IMG archives declared by gta.dat plus `models/*.img` candidates.
/// Read-only: lists files and DB scan status, reads no archive contents.
pub fn discover(conn: &Connection, gta_dat: &Path) -> AppResult<ImgDiscovery> {
    let (root, gta_abs) = install_root_of(gta_dat)?;
    let text = std::fs::read_to_string(&gta_abs)
        .map_err(|err| AppError::InvalidInput(format!("gagal membaca gta.dat: {err}")))?;
    let refs = parse_gta_dat_img_refs(&text);

    // key -> (path, relative label, declared_by)
    let mut found: Vec<(String, PathBuf, String, String)> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut declared_missing: Vec<String> = Vec::new();

    for reference in &refs {
        let resolved = resolve_ref(&root, reference);
        let key = normalize_key(&resolved);
        if index.contains_key(&key) {
            continue;
        }
        if !resolved.is_file() {
            declared_missing.push(reference.clone());
        }
        index.insert(key.clone(), found.len());
        found.push((key, resolved, reference.clone(), "gta.dat".to_string()));
    }

    let models_dir = resolve_ref(&root, "models");
    if let Ok(entries) = std::fs::read_dir(&models_dir) {
        let mut paths: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("img"))
                        .unwrap_or(false)
            })
            .collect();
        paths.sort();
        for path in paths {
            let key = normalize_key(&path);
            let relative = path
                .strip_prefix(&root)
                .map(|rel| rel.to_string_lossy().replace('/', "\\"))
                .unwrap_or_else(|_| path.to_string_lossy().to_string());
            match index.get(&key) {
                Some(&i) => {
                    found[i].3 = "gta.dat+models-scan".to_string();
                }
                None => {
                    index.insert(key.clone(), found.len());
                    found.push((key, path, relative, "models-scan".to_string()));
                }
            }
        }
    }

    let mut archives = Vec::new();
    for (key, path, relative, declared_by) in found {
        let exists = path.is_file();
        let size_bytes = if exists {
            std::fs::metadata(&path).map(|m| m.len() as i64).unwrap_or(0)
        } else {
            0
        };
        let (scanned, status, last_at, entries) = scan_state(conn, &key)?;
        archives.push(ImgCandidate {
            path: path.to_string_lossy().to_string(),
            relative_path: relative,
            declared_by,
            exists,
            size_bytes,
            scanned,
            last_scan_status: status,
            last_scan_at: last_at,
            entry_count: entries,
        });
    }
    archives.sort_by(|a, b| a.relative_path.to_ascii_lowercase().cmp(&b.relative_path.to_ascii_lowercase()));

    let (stale, reason) = coverage_stale(conn);
    Ok(ImgDiscovery {
        install_root: root.to_string_lossy().to_string(),
        gta_dat: gta_abs.to_string_lossy().to_string(),
        declared_missing,
        archives,
        coverage_stale: stale,
        stale_reason: reason,
        stale_categories: stale_by_category(conn),
    })
}

/// Missing DFF/TXD relations in the selected categories only (P7-1c:
/// the report counts what its category label claims).
fn missing_set(
    conn: &Connection,
    categories: &HashSet<String>,
) -> AppResult<HashSet<AssetRef>> {
    let def_categories = definition_categories(conn)?;
    let mut stmt = conn.prepare(
        "SELECT a.asset_kind, a.img_entry_name, m.file_name, m.id
         FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
         WHERE a.resolved = 0 AND a.asset_kind IN ('dff', 'txd')",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
        ))
    })?;
    let mut set = HashSet::new();
    for row in rows {
        let (kind, name, ide_file, ide_model_id) = row?;
        let category = def_categories
            .get(&ide_model_id)
            .cloned()
            .unwrap_or_else(|| "unknown".to_string());
        if categories.contains(&category) {
            set.insert(AssetRef {
                kind,
                name,
                ide_file,
                category,
            });
        }
    }
    Ok(set)
}

fn classify_missing(install_root: Option<&Path>, entry_name: &str) -> String {
    if let Some(root) = install_root {
        for candidate in [
            root.join("models").join(entry_name),
            root.join(entry_name),
        ] {
            if candidate.is_file() {
                return "ada sebagai file lepas di instalasi (belum di-scan)".to_string();
            }
        }
    }
    "tidak ada di arsip ter-scan maupun file lepas yang diperiksa".to_string()
}

/// Current discovery report from DB state. `newly_resolved` is only filled
/// by the batch path, which can compare before/after; a standalone report
/// honestly leaves it empty.
///
/// P7-1c: DFF/TXD resolved/missing counts, the missing list/total and
/// newly-resolved cover only definitions whose resolver category is
/// selected (map/core/gameplay, plus samp/unreferenced on opt-in);
/// excluded definitions are counted separately. Archive entries come
/// from each archive's latest completed scan, with the newest run status
/// and any partial/cancelled entry rows reported as themselves.
pub fn report(
    conn: &Connection,
    include_samp: bool,
    include_unreferenced: bool,
    newly_resolved: Vec<AssetRef>,
) -> AppResult<ImgDiscoveryReport> {
    let categories = selected_categories(include_samp, include_unreferenced);
    let category_set: HashSet<String> = categories.iter().cloned().collect();
    let def_categories = definition_categories(conn)?;
    let definitions_included = def_categories
        .values()
        .filter(|c| category_set.contains(*c))
        .count() as i64;
    let definitions_excluded = def_categories.len() as i64 - definitions_included;

    // Per-archive entries by extension, from the latest completed scan
    // per source. An archive whose newest run is cancelled/failed keeps
    // that status in the report; its completed entries (kept intact by
    // cancel-safety) are still the completed set, and rows belonging to
    // non-completed runs are counted as partial, never as completed.
    let mut archives: Vec<ArchiveReport> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT s.id, s.path, s.label,
                    (SELECT r.status FROM scan_runs r
                      WHERE r.source_id = s.id AND r.kind = 'img'
                      ORDER BY r.id DESC LIMIT 1),
                    (SELECT r.id FROM scan_runs r
                      WHERE r.source_id = s.id AND r.kind = 'img'
                        AND r.status = 'completed'
                      ORDER BY r.id DESC LIMIT 1)
             FROM asset_sources s
             WHERE s.kind = 'img'
               AND EXISTS (SELECT 1 FROM scan_runs r
                            WHERE r.source_id = s.id AND r.kind = 'img')
             ORDER BY lower(s.path)",
        )?;
        let sources: Vec<(i64, String, String, Option<String>, Option<i64>)> = stmt
            .query_map([], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
            })?
            .collect::<Result<_, _>>()?;
        for (source_id, path, label, status, completed_scan) in sources {
            let mut by_extension: BTreeMap<String, i64> = BTreeMap::new();
            let mut entries = 0i64;
            if let Some(scan_id) = completed_scan {
                let mut stmt = conn.prepare(
                    "SELECT extension, COUNT(*) FROM img_entries
                     WHERE source_id = ?1 AND scan_id = ?2 GROUP BY extension",
                )?;
                let rows = stmt.query_map(params![source_id, scan_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                })?;
                for row in rows {
                    let (ext, count) = row?;
                    entries += count;
                    by_extension.insert(
                        if ext.is_empty() {
                            "(tanpa ekstensi)".to_string()
                        } else {
                            ext
                        },
                        count,
                    );
                }
            }
            let partial_entries: i64 = conn.query_row(
                "SELECT COUNT(*) FROM img_entries e
                 JOIN scan_runs r ON r.id = e.scan_id
                 WHERE e.source_id = ?1 AND r.status != 'completed'",
                params![source_id],
                |r| r.get(0),
            )?;
            archives.push(ArchiveReport {
                path,
                label,
                status: status.unwrap_or_else(|| "belum di-scan".to_string()),
                entries,
                by_extension,
                partial_entries,
            });
        }
    }

    // Resolved/missing per kind, selected categories only.
    let (mut dff_resolved, mut dff_missing, mut txd_resolved, mut txd_missing) =
        (0i64, 0i64, 0i64, 0i64);
    {
        let mut stmt = conn.prepare(
            "SELECT asset_kind, resolved, ide_model_id FROM model_assets
             WHERE asset_kind IN ('dff', 'txd')",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (kind, resolved, ide_model_id) = row?;
            let category = def_categories
                .get(&ide_model_id)
                .map(String::as_str)
                .unwrap_or("unknown");
            if !category_set.contains(category) {
                continue;
            }
            match (kind.as_str(), resolved != 0) {
                ("dff", true) => dff_resolved += 1,
                ("dff", false) => dff_missing += 1,
                ("txd", true) => txd_resolved += 1,
                _ => txd_missing += 1,
            }
        }
    }

    let install_root: Option<PathBuf> = conn
        .query_row(
            "SELECT install_root FROM ide_discoveries ORDER BY id DESC LIMIT 1",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .map(PathBuf::from);

    let mut missing = Vec::new();
    let mut missing_total = 0i64;
    {
        let mut stmt = conn.prepare(
            "SELECT a.asset_kind, a.img_entry_name, m.file_name, m.model_id, m.model_name, m.id
             FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
             WHERE a.resolved = 0 AND a.asset_kind IN ('dff', 'txd')
             ORDER BY m.file_name, a.asset_kind, a.img_entry_name",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, i64>(5)?,
            ))
        })?;
        for row in rows {
            let (kind, name, ide_file, model_id, model_name, ide_model_id) = row?;
            let category = def_categories
                .get(&ide_model_id)
                .cloned()
                .unwrap_or_else(|| "unknown".to_string());
            if !category_set.contains(&category) {
                continue;
            }
            missing_total += 1;
            if missing.len() < LIST_CAP {
                let classification = classify_missing(install_root.as_deref(), &name);
                missing.push(MissingAsset {
                    kind,
                    name,
                    ide_file,
                    category,
                    model_id,
                    model_name,
                    classification,
                });
            }
        }
    }

    // Cross-archive name conflicts with P6-3 resolver decisions. These are
    // archive-level, not IDE-category counts, so the category selection
    // does not filter them.
    let resolver_ctx = crate::resolver::ResolverContext::load(conn)?;
    let decisions = crate::resolver::entry_conflicts(conn, &resolver_ctx)?;
    let conflict_total = decisions.len() as i64;
    let conflicts: Vec<NameConflict> = decisions
        .into_iter()
        .take(LIST_CAP)
        .map(|d| {
            let mut archives: Vec<String> = vec![d.chosen.archive_path.clone()];
            for loser in &d.losers {
                if !archives.contains(&loser.archive_path) {
                    archives.push(loser.archive_path.clone());
                }
            }
            NameConflict {
                name: d.name.clone(),
                archives,
                winner_archive: d.chosen.archive_path.clone(),
                deciding_factor: d.deciding_factor.clone(),
                reason: d.reason.clone(),
            }
        })
        .collect();

    let (stale, reason) = coverage_stale(conn);
    Ok(ImgDiscoveryReport {
        include_samp,
        include_unreferenced,
        categories_included: categories,
        coverage_stale: stale,
        stale_reason: reason,
        stale_categories: stale_by_category(conn),
        definitions_included,
        definitions_excluded,
        archives,
        dff_resolved,
        dff_missing,
        txd_resolved,
        txd_missing,
        newly_resolved: newly_resolved
            .into_iter()
            .filter(|a| category_set.contains(&a.category))
            .collect(),
        missing,
        missing_total,
        name_conflicts: conflicts,
        name_conflict_total: conflict_total,
    })
}

/// Ordered batch: scan every selected IMG first; only when all scans succeed
/// are IDE files (re-)imported, so frozen relation values reflect the
/// complete archive set.
///
/// P7-1c clearing rule: after the batch, a stale category is cleared only
/// if every IDE source holding definitions in it was really re-imported
/// after the archive set changed (see `refresh_stale_clearing`). A subset
/// batch — some categories excluded, an IDE import cancelled/failed, or a
/// scan failure stopping before IDE import — leaves the untouched
/// categories stale instead of clearing the old global marker. A failed
/// or cancelled scan changes no archive rows, so by itself it marks
/// nothing new stale; earlier completed scans in the batch already did.
pub fn scan_batch(
    conn: &mut Connection,
    img_paths: &[PathBuf],
    ide_paths: &[PathBuf],
    include_samp: bool,
    include_unreferenced: bool,
    cancel: &AtomicBool,
) -> AppResult<ImgScanBatchResult> {
    let categories = selected_categories(include_samp, include_unreferenced);
    let category_set: HashSet<String> = categories.iter().cloned().collect();
    let before = missing_set(conn, &category_set)?;
    let mut scans = Vec::new();
    let mut scan_failed = false;
    let mut scans_completed = 0usize;
    for path in img_paths {
        match store::import_img(conn, path, cancel) {
            Ok(summary) => {
                let ok = summary.status == "completed";
                if ok {
                    scans_completed += 1;
                } else {
                    scan_failed = true;
                }
                scans.push(BatchScanEntry {
                    path: path.to_string_lossy().to_string(),
                    ok,
                    error: if ok {
                        None
                    } else {
                        Some(format!("scan status {}", summary.status))
                    },
                    summary: Some(summary),
                });
            }
            Err(err) => {
                scan_failed = true;
                scans.push(BatchScanEntry {
                    path: path.to_string_lossy().to_string(),
                    ok: false,
                    error: Some(err.to_string()),
                    summary: None,
                });
            }
        }
        if scan_failed {
            break;
        }
    }

    let mut ide_imports = Vec::new();
    let mut ide_failed_paths: Vec<PathBuf> = Vec::new();
    if !scan_failed {
        for path in ide_paths {
            match store::import_ide(conn, path, cancel) {
                Ok(summary) => {
                    let ok = summary.status == "completed";
                    if !ok {
                        ide_failed_paths.push(path.clone());
                    }
                    ide_imports.push(BatchIdeEntry {
                        path: path.to_string_lossy().to_string(),
                        ok,
                        error: if ok {
                            None
                        } else {
                            Some(format!("import status {}", summary.status))
                        },
                        summary: Some(summary),
                    });
                }
                Err(err) => {
                    ide_failed_paths.push(path.clone());
                    ide_imports.push(BatchIdeEntry {
                        path: path.to_string_lossy().to_string(),
                        ok: false,
                        error: Some(err.to_string()),
                        summary: None,
                    });
                }
            }
        }
    }

    if scan_failed && scans_completed > 0 {
        // Completed scans already marked the affected categories stale;
        // name the real blocker. Watermarks stay, so only a later full
        // re-import of each category clears it.
        let stale_names = stale_category_names(conn);
        restate_stale_reason(
            conn,
            &stale_names,
            "scan batch IMG berhenti sebelum re-impor IDE; coverage kategori ini perlu dihitung ulang",
        );
    }
    if !ide_failed_paths.is_empty() {
        // Name the categories whose re-import was incomplete; they stay
        // stale because the failed source has no completed import newer
        // than the watermark.
        let ctx = crate::resolver::ResolverContext::load(conn)?;
        let failed_categories: HashSet<String> = ide_failed_paths
            .iter()
            .map(|path| {
                ctx.ide_evidence(&path.to_string_lossy(), "", None).0
            })
            .collect();
        restate_stale_reason(
            conn,
            &failed_categories,
            "re-impor IDE kategori ini dalam batch tidak lengkap (gagal/dibatalkan); coverage perlu dihitung ulang",
        );
    }

    // The one clearing rule, per category (also clears seeded categories
    // that hold no definitions). Categories the batch did not fully
    // re-import remain stale.
    let stale_categories = refresh_stale_clearing(conn);

    let after = missing_set(conn, &category_set)?;
    let mut newly: Vec<AssetRef> = before.difference(&after).cloned().collect();
    newly.sort_by(|a, b| (&a.kind, &a.name, &a.ide_file).cmp(&(&b.kind, &b.name, &b.ide_file)));
    newly.truncate(LIST_CAP);

    let report = report(conn, include_samp, include_unreferenced, newly)?;
    let (stale, _) = coverage_stale(conn);
    Ok(ImgScanBatchResult {
        scans,
        ide_imports,
        stopped_before_ide: scan_failed,
        coverage_stale: stale,
        stale_categories,
        report,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::open_in_memory;
    use std::sync::atomic::AtomicBool;

    fn temp_install(tag: &str) -> PathBuf {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static SEQ: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "object-explorer-p6-{}-{tag}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        std::fs::create_dir_all(root.join("data")).unwrap();
        std::fs::create_dir_all(root.join("models")).unwrap();
        root
    }

    /// Minimal VER2 IMG with the given entry names (one sector each).
    fn write_img(path: &Path, names: &[&str]) {
        let mut buf = vec![0u8; 2048 * (names.len() + 2)];
        buf[0..4].copy_from_slice(b"VER2");
        buf[4..8].copy_from_slice(&(names.len() as u32).to_le_bytes());
        for (i, name) in names.iter().enumerate() {
            let base = 8 + i * 32;
            buf[base..base + 4].copy_from_slice(&((i + 1) as u32).to_le_bytes());
            buf[base + 4..base + 8].copy_from_slice(&1u32.to_le_bytes());
            buf[base + 8..base + 8 + name.len()].copy_from_slice(name.as_bytes());
        }
        std::fs::write(path, buf).unwrap();
    }

    fn write_install(tag: &str) -> PathBuf {
        let root = temp_install(tag);
        std::fs::write(
            root.join("data/gta.dat"),
            "# komentar\nIMG MODELS\\GTA3.IMG\nIMG models\\gta_int.img\nIDE DATA\\MAPS\\test.IDE\nIMG models\\hilang.img\n",
        )
        .unwrap();
        write_img(&root.join("models/gta3.img"), &["alpha.dff", "alpha.txd", "shared.dff"]);
        write_img(&root.join("models/gta_int.img"), &["interior.dff", "interior.txd", "shared.dff"]);
        write_img(&root.join("models/extra.img"), &["extra.dff"]);
        std::fs::create_dir_all(root.join("data/maps")).unwrap();
        std::fs::write(
            root.join("data/maps/test.ide"),
            "objs\n100, alpha, alpha, 100, 0\n101, interior, interior, 100, 0\n102, ghost, ghost, 100, 0\nend\n",
        )
        .unwrap();
        root
    }

    #[test]
    fn parse_img_refs_ignores_other_commands_and_comments() {
        let refs = parse_gta_dat_img_refs("IMG models\\a.img # x\nIDE data\\b.ide\nimg \"models\\c.img\"\n#IMG models\\d.img\n");
        assert_eq!(refs, vec!["models\\a.img".to_string(), "models\\c.img".to_string()]);
    }

    #[test]
    fn discovery_lists_declared_and_scanned_candidates_without_scanning() {
        let root = write_install("discover");
        let conn = open_in_memory().unwrap();
        let found = discover(&conn, &root.join("data/gta.dat")).unwrap();
        assert_eq!(found.declared_missing, vec!["models\\hilang.img".to_string()]);
        let names: Vec<&str> = found.archives.iter().map(|a| a.relative_path.as_str()).collect();
        assert_eq!(found.archives.len(), 4, "{names:?}");
        let gta3 = found.archives.iter().find(|a| a.relative_path.to_ascii_lowercase().contains("gta3")).unwrap();
        assert_eq!(gta3.declared_by, "gta.dat+models-scan");
        assert!(gta3.exists && !gta3.scanned && gta3.entry_count == 0);
        let extra = found.archives.iter().find(|a| a.relative_path.contains("extra")).unwrap();
        assert_eq!(extra.declared_by, "models-scan");
        // Discovery alone must not create scan state.
        let runs: i64 = conn.query_row("SELECT COUNT(*) FROM scan_runs", [], |r| r.get(0)).unwrap();
        assert_eq!(runs, 0);
    }

    #[test]
    fn batch_scans_img_before_ide_and_reports_newly_resolved_and_conflicts() {
        let root = write_install("batch");
        let mut conn = open_in_memory().unwrap();
        let cancel = AtomicBool::new(false);
        // IDE discovery snapshot: test.ide is a gta.dat map file, so its
        // definitions carry category "map" (P7-1c report filtering).
        crate::ide_catalog::discover(&conn, &root.join("data/gta.dat")).unwrap();
        // Baseline like Phase 5: only gta3.img scanned, then IDE imported.
        store::import_img(&mut conn, &root.join("models/gta3.img"), &cancel).unwrap();
        store::import_ide(&mut conn, &root.join("data/maps/test.ide"), &cancel).unwrap();
        let baseline = report(&conn, false, false, vec![]).unwrap();
        assert_eq!(baseline.dff_missing, 2, "interior + ghost");
        assert_eq!(baseline.txd_missing, 2);
        assert!(!baseline.include_samp && !baseline.include_unreferenced);
        assert_eq!(baseline.categories_included, vec!["map", "core", "gameplay"]);
        assert_eq!(baseline.definitions_included, 3);
        assert_eq!(baseline.definitions_excluded, 0);
        assert!(!baseline.coverage_stale);

        // A lone IMG scan marks the category holding definitions stale —
        // and only that category (P7-1c).
        store::import_img(&mut conn, &root.join("models/extra.img"), &cancel).unwrap();
        let (stale, reason) = coverage_stale(&conn);
        assert!(stale && reason.contains("map"), "{reason}");
        let stale_names: Vec<String> = stale_by_category(&conn)
            .into_iter()
            .filter(|c| c.stale)
            .map(|c| c.category)
            .collect();
        assert_eq!(stale_names, vec!["map".to_string()]);

        let result = scan_batch(
            &mut conn,
            &[root.join("models/gta_int.img")],
            &[root.join("data/maps/test.ide")],
            false,
            false,
            &cancel,
        )
        .unwrap();
        assert!(!result.stopped_before_ide);
        assert!(!result.coverage_stale, "full batch clears stale");
        assert!(result.stale_categories.iter().all(|c| !c.stale));
        assert_eq!(result.report.dff_missing, 1, "only ghost remains");
        assert_eq!(result.report.txd_missing, 1);
        let newly: Vec<&str> = result.report.newly_resolved.iter().map(|a| a.name.as_str()).collect();
        assert!(newly.contains(&"interior.dff") && newly.contains(&"interior.txd"), "{newly:?}");
        // Missing stays listed with its IDE origin and classification.
        assert_eq!(result.report.missing_total, 2);
        assert!(result.report.missing.iter().all(|m| m.ide_file.contains("test.ide")));
        assert!(result.report.missing.iter().all(|m| m.category == "map"));
        assert!(result.report.missing.iter().all(|m| m.classification.contains("tidak ada")));
        // shared.dff exists in two archives: reported, not resolved away.
        assert_eq!(result.report.name_conflict_total, 1);
        assert_eq!(result.report.name_conflicts[0].name, "shared.dff");
        assert_eq!(result.report.name_conflicts[0].archives.len(), 2);
        // Per-archive extension counts.
        let int_archive = result.report.archives.iter().find(|a| a.path.contains("gta_int")).unwrap();
        assert_eq!(int_archive.by_extension.get("dff"), Some(&2));
        assert_eq!(int_archive.by_extension.get("txd"), Some(&1));
        assert_eq!(int_archive.status, "completed");
        assert_eq!(int_archive.partial_entries, 0);
    }

    #[test]
    fn batch_scan_failure_stops_before_ide_and_marks_nothing_new_stale() {
        let root = write_install("fail");
        let mut conn = open_in_memory().unwrap();
        let cancel = AtomicBool::new(false);
        let result = scan_batch(
            &mut conn,
            &[root.join("models/tidak-ada.img")],
            &[root.join("data/maps/test.ide")],
            true,
            true,
            &cancel,
        )
        .unwrap();
        assert!(result.stopped_before_ide);
        assert!(result.ide_imports.is_empty());
        // P7-1c: a failed scan changed no archive rows and no IDE
        // definitions exist yet, so there are no frozen relations to go
        // stale. (Pre-existing staleness would persist; see the subset
        // and cancelled tests below.)
        assert!(!result.coverage_stale);
        assert!(result.stale_categories.iter().all(|c| !c.stale));
        assert!(result.report.include_samp && result.report.include_unreferenced);
        let ide_rows: i64 = conn.query_row("SELECT COUNT(*) FROM ide_models", [], |r| r.get(0)).unwrap();
        assert_eq!(ide_rows, 0, "IDE must not be imported after a failed scan");
    }

    /// Multi-category fixture (P7-1c): map x2 files, core, samp,
    /// unreferenced, plus a manually imported unknown-category IDE.
    fn write_multi_install(tag: &str) -> PathBuf {
        let root = temp_install(tag);
        std::fs::create_dir_all(root.join("data/maps")).unwrap();
        std::fs::create_dir_all(root.join("SAMP")).unwrap();
        std::fs::create_dir_all(root.join("other")).unwrap();
        std::fs::write(
            root.join("data/gta.dat"),
            "IMG models\\gta3.img\nIMG models\\gta_int.img\nIDE DATA\\MAPS\\map1.IDE\nIDE DATA\\MAPS\\map2.IDE\n",
        )
        .unwrap();
        write_img(
            &root.join("models/gta3.img"),
            &[
                "alpha.dff", "alpha.txd", "core1.dff", "core1.txd", "samp1.dff",
                "unref1.dff", "unref1.txd", "unk1.dff", "unk1.txd",
            ],
        );
        write_img(
            &root.join("models/gta_int.img"),
            &["interior.dff", "interior.txd", "beta.dff", "beta.txd"],
        );
        std::fs::write(
            root.join("data/maps/map1.ide"),
            "objs\n100, alpha, alpha, 100, 0\n101, interior, interior, 100, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            root.join("data/maps/map2.ide"),
            "objs\n102, beta, beta, 100, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            root.join("data/default.ide"),
            "objs\n200, core1, core1, 100, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            root.join("SAMP/SAMP.ide"),
            "objs\n300, samp1, samp1, 100, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            root.join("data/extra.ide"),
            "objs\n400, unref1, unref1, 100, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            root.join("other/unknown.ide"),
            "objs\n500, unk1, unk1, 100, 0\nend\n",
        )
        .unwrap();
        root
    }

    fn stale_names(conn: &Connection) -> Vec<String> {
        stale_by_category(conn)
            .into_iter()
            .filter(|c| c.stale)
            .map(|c| c.category)
            .collect()
    }

    fn import_all_multi(conn: &mut Connection, root: &Path, cancel: &AtomicBool) {
        crate::ide_catalog::discover(conn, &root.join("data/gta.dat")).unwrap();
        store::import_img(conn, &root.join("models/gta3.img"), cancel).unwrap();
        for ide in [
            "data/maps/map1.ide",
            "data/maps/map2.ide",
            "data/default.ide",
            "SAMP/SAMP.ide",
            "data/extra.ide",
            "other/unknown.ide",
        ] {
            let summary = store::import_ide(conn, &root.join(ide), cancel).unwrap();
            assert_eq!(summary.status, "completed", "{ide}");
        }
    }

    #[test]
    fn report_counts_only_selected_categories() {
        let root = write_multi_install("filter");
        let mut conn = open_in_memory().unwrap();
        let cancel = AtomicBool::new(false);
        import_all_multi(&mut conn, &root, &cancel);

        // Default selection map/core/gameplay: samp, unreferenced and
        // unknown definitions are excluded from every count and named
        // only in definitions_excluded.
        let report = report(&conn, false, false, vec![]).unwrap();
        assert_eq!(report.definitions_included, 4, "map 3 + core 1");
        assert_eq!(report.definitions_excluded, 3, "samp + unreferenced + unknown");
        assert_eq!(report.dff_resolved, 2, "alpha + core1");
        assert_eq!(report.dff_missing, 2, "interior + beta");
        assert_eq!(report.txd_resolved, 2);
        assert_eq!(report.txd_missing, 2);
        assert_eq!(report.missing_total, 4);
        assert!(report
            .missing
            .iter()
            .all(|m| m.category == "map" || m.category == "core"));

        // Opting samp + unreferenced in adds exactly their definitions;
        // unknown stays excluded (no flag selects it).
        let report = super::report(&conn, true, true, vec![]).unwrap();
        assert_eq!(report.definitions_included, 6);
        assert_eq!(report.definitions_excluded, 1, "unknown only");
        assert_eq!(report.dff_resolved, 4, "alpha + core1 + samp1 + unref1");
        assert_eq!(report.dff_missing, 2);
        assert_eq!(report.txd_resolved, 3);
        assert_eq!(report.txd_missing, 3, "interior + beta + samp1 txd");
        assert_eq!(report.missing_total, 5);
        assert!(report.missing.iter().any(|m| m.category == "samp"));
        assert!(report.missing.iter().all(|m| m.category != "unknown"));
    }

    #[test]
    fn subset_batch_clears_only_fully_reimported_categories() {
        let root = write_multi_install("subset");
        let mut conn = open_in_memory().unwrap();
        let cancel = AtomicBool::new(false);
        import_all_multi(&mut conn, &root, &cancel);
        assert!(stale_names(&conn).is_empty());

        // Lone IMG scan: every category holding frozen relations goes
        // stale; gameplay holds none and stays clean.
        store::import_img(&mut conn, &root.join("models/gta_int.img"), &cancel).unwrap();
        assert_eq!(
            stale_names(&conn),
            vec!["map", "core", "samp", "unreferenced", "unknown"]
        );
        // Resolver completeness is flagged stale, not used silently.
        let ctx = crate::resolver::ResolverContext::load(&conn).unwrap();
        let defs = crate::resolver::all_definitions(&conn, &ctx).unwrap();
        assert!(defs.iter().all(|d| d.relations_stale), "{defs:?}");
        let evidence = ctx.evidence(BTreeMap::new(), BTreeMap::new());
        assert!(evidence.stale_categories.contains(&"map".to_string()));

        // Subset batch: rescan + only map1 of the two map files. Map is
        // not fully re-imported, so nothing clears.
        let result = scan_batch(
            &mut conn,
            &[root.join("models/gta_int.img")],
            &[root.join("data/maps/map1.ide")],
            false,
            false,
            &cancel,
        )
        .unwrap();
        assert!(result.coverage_stale);
        assert_eq!(
            stale_names(&conn),
            vec!["map", "core", "samp", "unreferenced", "unknown"],
            "subset batch must not clear any category"
        );
        let newly: Vec<&str> = result
            .report
            .newly_resolved
            .iter()
            .map(|a| a.name.as_str())
            .collect();
        assert!(newly.contains(&"interior.dff"), "{newly:?}");
        assert_eq!(result.report.dff_missing, 1, "beta still frozen missing");

        // Re-importing the remaining map file completes the category:
        // map clears, every other category stays stale.
        let result = scan_batch(
            &mut conn,
            &[],
            &[root.join("data/maps/map2.ide")],
            false,
            false,
            &cancel,
        )
        .unwrap();
        assert!(result.coverage_stale, "other categories still stale");
        assert_eq!(
            stale_names(&conn),
            vec!["core", "samp", "unreferenced", "unknown"]
        );
        assert_eq!(result.report.dff_missing, 0);
        let ctx = crate::resolver::ResolverContext::load(&conn).unwrap();
        let defs = crate::resolver::all_definitions(&conn, &ctx).unwrap();
        assert!(defs
            .iter()
            .filter(|d| d.category == "map")
            .all(|d| !d.relations_stale));
        assert!(defs
            .iter()
            .filter(|d| d.category == "core")
            .all(|d| d.relations_stale));

        // A lone manual re-import completing core clears core only.
        store::import_ide(&mut conn, &root.join("data/default.ide"), &cancel).unwrap();
        assert_eq!(stale_names(&conn), vec!["samp", "unreferenced", "unknown"]);

        // Samp opt-in batch clears samp; unreferenced/unknown remain and
        // the global reason names exactly them.
        let result = scan_batch(
            &mut conn,
            &[],
            &[root.join("SAMP/SAMP.ide")],
            true,
            false,
            &cancel,
        )
        .unwrap();
        assert_eq!(stale_names(&conn), vec!["unreferenced", "unknown"]);
        assert!(result.coverage_stale);
        let (_, reason) = coverage_stale(&conn);
        assert!(reason.contains("unreferenced") && reason.contains("unknown"), "{reason}");
        assert!(!reason.contains("map:"), "{reason}");
    }

    #[test]
    fn duplicate_source_spelling_does_not_block_stale_clearing() {
        // Bent's Windows DB (P7-1 validation fcad307): default.ide exists
        // twice, `D:\GTA\...\data\default.ide` and the double-separator
        // spelling, each holding definitions. Imports resolve to one
        // spelling, so requiring the duplicate row itself to be
        // re-imported left core stale forever.
        let conn = open_in_memory().unwrap();
        let seed = |source: i64, path: &str, run: i64, model: i64| {
            conn.execute(
                "INSERT INTO asset_sources (id, path, kind, label) VALUES (?1, ?2, 'ide', 'default.ide')",
                params![source, path],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO scan_runs (id, source_id, kind, status) VALUES (?1, ?2, 'ide', 'completed')",
                params![run, source],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO ide_models (scan_id, source_id, section, line_no, model_id, model_name, category)
                 VALUES (?1, ?2, 'objs', 1, ?3, 'core1', 'core')",
                params![run, source, model],
            )
            .unwrap();
        };
        seed(1, "D:\\GTA\\data\\default.ide", 1, 200);
        seed(2, "D:\\\\GTA\\\\data\\\\default.ide", 2, 200);

        // Archive set changed after run 2: core goes stale.
        mark_coverage_stale(&conn, "uji");
        assert_eq!(stale_names(&conn), vec!["core"]);

        // Re-import through the normal spelling only (run 3 on source 1):
        // the duplicate row never gets a new run, yet core must clear.
        conn.execute(
            "INSERT INTO scan_runs (id, source_id, kind, status) VALUES (3, 1, 'ide', 'completed')",
            [],
        )
        .unwrap();
        refresh_stale_clearing(&conn);
        assert!(stale_names(&conn).is_empty(), "core clears via equivalent source");
    }

    #[test]
    fn cancelled_scan_and_cancelled_ide_import_keep_stale() {
        let root = write_multi_install("cancelled");
        let mut conn = open_in_memory().unwrap();
        let cancel = AtomicBool::new(false);
        import_all_multi(&mut conn, &root, &cancel);
        store::import_img(&mut conn, &root.join("models/gta_int.img"), &cancel).unwrap();
        assert_eq!(stale_names(&conn).len(), 5);

        // Cancelled batch scan stops before IDE and clears nothing; the
        // archive reports cancelled with zero completed entries.
        let cancelled = AtomicBool::new(true);
        let result = scan_batch(
            &mut conn,
            &[root.join("models/gta_int.img")],
            &[root.join("data/maps/map1.ide"), root.join("data/maps/map2.ide")],
            false,
            false,
            &cancelled,
        )
        .unwrap();
        assert!(result.stopped_before_ide);
        assert!(result.ide_imports.is_empty());
        assert_eq!(stale_names(&conn).len(), 5, "cancelled batch clears nothing");
        let archive = result
            .report
            .archives
            .iter()
            .find(|a| a.path.contains("gta_int"))
            .unwrap();
        assert_eq!(archive.status, "cancelled", "never shown completed");
        // Completed entries from the earlier scan stay the completed set.
        assert_eq!(archive.entries, 4);
        assert_eq!(archive.partial_entries, 0);

        // Cancelled IDE re-imports do not count as re-imported.
        let summary =
            store::import_ide(&mut conn, &root.join("data/maps/map1.ide"), &cancelled).unwrap();
        assert_eq!(summary.status, "cancelled");
        assert_eq!(stale_names(&conn).len(), 5);

        // Failed IDE import inside a batch keeps its category stale and
        // the reason says the re-import was incomplete.
        std::fs::remove_file(root.join("data/maps/map2.ide")).unwrap();
        let result = scan_batch(
            &mut conn,
            &[],
            &[
                root.join("data/maps/map1.ide"),
                root.join("data/maps/map2.ide"),
            ],
            false,
            false,
            &cancel,
        )
        .unwrap();
        assert!(result.ide_imports.iter().any(|i| !i.ok));
        assert!(stale_names(&conn).contains(&"map".to_string()));
        let map = stale_by_category(&conn)
            .into_iter()
            .find(|c| c.category == "map")
            .unwrap();
        assert!(map.reason.contains("tidak lengkap"), "{}", map.reason);
    }

    #[test]
    fn partial_and_cancelled_entries_never_report_completed() {
        // Legacy rows: entries stored under cancelled/failed runs.
        let conn = open_in_memory().unwrap();
        let seed = |conn: &Connection,
                    source: i64,
                    path: &str,
                    run: i64,
                    status: &str,
                    entry: &str| {
            conn.execute(
                "INSERT OR IGNORE INTO asset_sources (id, path, kind, label)
                 VALUES (?1, ?2, 'img', ?2)",
                params![source, path],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO scan_runs (id, source_id, kind, status) VALUES (?1, ?2, 'img', ?3)",
                params![run, source, status],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO img_entries
                     (scan_id, source_id, index_no, name, name_lower, extension,
                      offset_sector, size_sector, offset_bytes, size_bytes, bounds_ok, is_duplicate)
                 VALUES (?1, ?2, 0, ?3, lower(?3), 'dff', 1, 1, 2048, 2048, 1, 0)",
                params![run, source, entry],
            )
            .unwrap();
        };
        // Never completed: only a cancelled partial scan.
        seed(&conn, 1, "C:/partial.img", 1, "cancelled", "partial.dff");
        // Completed, then a cancelled rescan left legacy partial rows.
        seed(&conn, 2, "C:/mixed.img", 2, "completed", "done.dff");
        seed(&conn, 2, "C:/mixed.img", 3, "cancelled", "sneaky.dff");
        seed(&conn, 2, "C:/mixed.img", 4, "failed", "failed.dff");

        let report = report(&conn, false, false, vec![]).unwrap();
        let partial = report.archives.iter().find(|a| a.path.contains("partial")).unwrap();
        assert_eq!(partial.status, "cancelled");
        assert_eq!(partial.entries, 0, "partial entries are not completed entries");
        assert_eq!(partial.partial_entries, 1);
        assert!(partial.by_extension.is_empty());
        let mixed = report.archives.iter().find(|a| a.path.contains("mixed")).unwrap();
        assert_eq!(mixed.status, "failed", "newest run status, not completed");
        assert_eq!(mixed.entries, 1, "only the completed scan's entry");
        assert_eq!(mixed.partial_entries, 2);

        // Resolver/import lookup likewise ignores non-completed entries.
        let ctx = crate::resolver::ResolverContext::load(&conn).unwrap();
        assert!(crate::resolver::entry_candidates(&conn, &ctx, "partial.dff")
            .unwrap()
            .is_empty());
        assert!(crate::resolver::entry_candidates(&conn, &ctx, "sneaky.dff")
            .unwrap()
            .is_empty());
        assert_eq!(
            crate::resolver::entry_candidates(&conn, &ctx, "done.dff")
                .unwrap()
                .len(),
            1
        );
        assert!(!crate::resolver::entry_exists(&conn, "partial.dff").unwrap());
        assert!(crate::resolver::entry_exists(&conn, "done.dff").unwrap());
    }
}
