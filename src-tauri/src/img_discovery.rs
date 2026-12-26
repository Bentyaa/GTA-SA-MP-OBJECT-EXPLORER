//! Phase 6 P6-1: multi-IMG asset discovery.
//!
//! Discovery only lists files (IMG references in `gta.dat` plus `models/*.img`
//! candidates on disk) and reports their scan status; it never scans an
//! archive by itself and never reads archive contents. Scanning happens only
//! through the explicit batch entry point, which enforces the order the
//! frozen `model_assets.resolved` values require: every selected IMG first,
//! then IDE (re-)import. Any IMG scan outside that order marks coverage as
//! stale (migration 0007) instead of letting old numbers pose as current.
//!
//! Name conflicts between archives are reported, never resolved here:
//! precedence is a P6-3 decision that belongs to Bent, so existing lookup
//! behaviour is preserved and conflicts are only listed.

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

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImgDiscovery {
    pub install_root: String,
    pub gta_dat: String,
    pub declared_missing: Vec<String>,
    pub archives: Vec<ImgCandidate>,
    pub coverage_stale: bool,
    pub stale_reason: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveReport {
    pub path: String,
    pub label: String,
    pub entries: i64,
    pub by_extension: BTreeMap<String, i64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct AssetRef {
    pub kind: String,
    pub name: String,
    pub ide_file: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MissingAsset {
    pub kind: String,
    pub name: String,
    pub ide_file: String,
    pub model_id: i64,
    pub model_name: String,
    pub classification: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NameConflict {
    pub name: String,
    pub archives: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImgDiscoveryReport {
    pub include_samp: bool,
    pub include_unreferenced: bool,
    pub categories_included: Vec<String>,
    pub coverage_stale: bool,
    pub stale_reason: String,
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

/// (stale, reason) from migration 0007; (false, "") before it exists.
pub fn coverage_stale(conn: &Connection) -> (bool, String) {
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

fn set_stale(conn: &Connection, stale: bool, reason: &str) {
    // Idempotent DDL keeps this safe on a database that predates migration
    // 0007 in a test fixture; the migration itself is the normal path.
    let _ = conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS coverage_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            stale INTEGER NOT NULL DEFAULT 0,
            reason TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );",
    );
    let _ = conn.execute(
        "INSERT INTO coverage_state (id, stale, reason, updated_at)
         VALUES (1, ?1, ?2, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET stale = ?1, reason = ?2, updated_at = datetime('now')",
        params![stale as i64, reason],
    );
}

/// Marks coverage stale after an IMG scan changed the archive set that IDE
/// relations were resolved against. Called by `store::import_img`.
pub fn mark_coverage_stale(conn: &Connection, reason: &str) {
    set_stale(conn, true, reason);
}

/// Scan status for one candidate. Exact normalized-path match first; a
/// basename fallback covers sources recorded under a different install
/// path spelling (observed on Windows: gta3.img scanned but reported
/// unscanned). Exact match always wins when both exist.
fn scan_state(conn: &Connection, normalized: &str) -> AppResult<(bool, Option<String>, Option<String>, i64)> {
    let row: Option<(Option<String>, Option<String>, i64)> = conn
        .query_row(
            "SELECT s.last_scan_at,
                    (SELECT r.status FROM scan_runs r WHERE r.source_id = s.id AND r.kind = 'img' ORDER BY r.id DESC LIMIT 1),
                    (SELECT COUNT(*) FROM img_entries e WHERE e.source_id = s.id)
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
    })
}

fn missing_set(conn: &Connection) -> AppResult<HashSet<AssetRef>> {
    let mut stmt = conn.prepare(
        "SELECT a.asset_kind, a.img_entry_name, m.file_name
         FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
         WHERE a.resolved = 0 AND a.asset_kind IN ('dff', 'txd')",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(AssetRef {
            kind: r.get(0)?,
            name: r.get(1)?,
            ide_file: r.get(2)?,
        })
    })?;
    let mut set = HashSet::new();
    for row in rows {
        set.insert(row?);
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
pub fn report(
    conn: &Connection,
    include_samp: bool,
    include_unreferenced: bool,
    newly_resolved: Vec<AssetRef>,
) -> AppResult<ImgDiscoveryReport> {
    // Per-archive entries by extension (latest completed scan per source;
    // entries are replaced per source on re-scan, so img_entries already
    // holds only the newest directory per archive).
    let mut archives: Vec<ArchiveReport> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT s.id, s.path, s.label FROM asset_sources s
             WHERE s.kind = 'img'
               AND EXISTS (SELECT 1 FROM scan_runs r WHERE r.source_id = s.id AND r.kind = 'img' AND r.status = 'completed')
             ORDER BY lower(s.path)",
        )?;
        let sources: Vec<(i64, String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
        for (source_id, path, label) in sources {
            let mut by_extension: BTreeMap<String, i64> = BTreeMap::new();
            let mut entries = 0i64;
            let mut stmt = conn.prepare(
                "SELECT extension, COUNT(*) FROM img_entries WHERE source_id = ?1 GROUP BY extension",
            )?;
            let rows = stmt.query_map(params![source_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            })?;
            for row in rows {
                let (ext, count) = row?;
                entries += count;
                by_extension.insert(if ext.is_empty() { "(tanpa ekstensi)".to_string() } else { ext }, count);
            }
            archives.push(ArchiveReport { path, label, entries, by_extension });
        }
    }

    let count = |kind: &str, resolved: i64| -> AppResult<i64> {
        Ok(conn.query_row(
            "SELECT COUNT(*) FROM model_assets WHERE asset_kind = ?1 AND resolved = ?2",
            params![kind, resolved],
            |r| r.get(0),
        )?)
    };

    let install_root: Option<PathBuf> = conn
        .query_row(
            "SELECT install_root FROM ide_discoveries ORDER BY id DESC LIMIT 1",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .map(PathBuf::from);

    let missing_total: i64 = conn.query_row(
        "SELECT COUNT(*) FROM model_assets WHERE resolved = 0 AND asset_kind IN ('dff', 'txd')",
        [],
        |r| r.get(0),
    )?;
    let mut missing = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT a.asset_kind, a.img_entry_name, m.file_name, m.model_id, m.model_name
             FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
             WHERE a.resolved = 0 AND a.asset_kind IN ('dff', 'txd')
             ORDER BY m.file_name, a.asset_kind, a.img_entry_name
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![LIST_CAP as i64], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, String>(4)?,
            ))
        })?;
        for row in rows {
            let (kind, name, ide_file, model_id, model_name) = row?;
            let classification = classify_missing(install_root.as_deref(), &name);
            missing.push(MissingAsset { kind, name, ide_file, model_id, model_name, classification });
        }
    }

    // Cross-archive name conflicts: reported only, precedence untouched.
    let mut conflicts: Vec<NameConflict> = Vec::new();
    let mut conflict_total = 0i64;
    {
        let mut stmt = conn.prepare(
            "SELECT e.name_lower, s.path
             FROM img_entries e JOIN asset_sources s ON s.id = e.source_id
             WHERE s.kind = 'img'
             ORDER BY e.name_lower, lower(s.path)",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let mut current: Option<(String, Vec<String>)> = None;
        let flush = |current: &mut Option<(String, Vec<String>)>, conflicts: &mut Vec<NameConflict>, total: &mut i64| {
            if let Some((name, mut archives)) = current.take() {
                archives.sort();
                archives.dedup();
                if archives.len() > 1 {
                    *total += 1;
                    if conflicts.len() < LIST_CAP {
                        conflicts.push(NameConflict { name, archives });
                    }
                }
            }
        };
        for row in rows {
            let (name, path) = row?;
            match &mut current {
                Some((current_name, archives)) if *current_name == name => archives.push(path),
                _ => {
                    flush(&mut current, &mut conflicts, &mut conflict_total);
                    current = Some((name, vec![path]));
                }
            }
        }
        flush(&mut current, &mut conflicts, &mut conflict_total);
    }

    let mut categories = vec!["map".to_string(), "core".to_string(), "gameplay".to_string()];
    if include_samp {
        categories.push("samp".to_string());
    }
    if include_unreferenced {
        categories.push("unreferenced".to_string());
    }
    let (stale, reason) = coverage_stale(conn);
    Ok(ImgDiscoveryReport {
        include_samp,
        include_unreferenced,
        categories_included: categories,
        coverage_stale: stale,
        stale_reason: reason,
        archives,
        dff_resolved: count("dff", 1)?,
        dff_missing: count("dff", 0)?,
        txd_resolved: count("txd", 1)?,
        txd_missing: count("txd", 0)?,
        newly_resolved,
        missing,
        missing_total,
        name_conflicts: conflicts,
        name_conflict_total: conflict_total,
    })
}

/// Ordered batch: scan every selected IMG first; only when all scans succeed
/// are IDE files (re-)imported, so frozen relation values reflect the
/// complete archive set. A scan failure stops before IDE import and leaves
/// coverage marked stale. Stale is cleared only after a full batch with at
/// least one IDE import.
pub fn scan_batch(
    conn: &mut Connection,
    img_paths: &[PathBuf],
    ide_paths: &[PathBuf],
    include_samp: bool,
    include_unreferenced: bool,
    cancel: &AtomicBool,
) -> AppResult<ImgScanBatchResult> {
    let before = missing_set(conn)?;
    let mut scans = Vec::new();
    let mut scan_failed = false;
    for path in img_paths {
        match store::import_img(conn, path, cancel) {
            Ok(summary) => {
                let ok = summary.status == "completed";
                if !ok {
                    scan_failed = true;
                }
                scans.push(BatchScanEntry {
                    path: path.to_string_lossy().to_string(),
                    ok,
                    error: if ok { None } else { Some(format!("scan status {}", summary.status)) },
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
    let mut ide_failed = false;
    if !scan_failed {
        for path in ide_paths {
            match store::import_ide(conn, path, cancel) {
                Ok(summary) => {
                    let ok = summary.status == "completed";
                    if !ok {
                        ide_failed = true;
                    }
                    ide_imports.push(BatchIdeEntry {
                        path: path.to_string_lossy().to_string(),
                        ok,
                        error: if ok { None } else { Some(format!("import status {}", summary.status)) },
                        summary: Some(summary),
                    });
                }
                Err(err) => {
                    ide_failed = true;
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

    if !scan_failed && !ide_failed && !ide_paths.is_empty() {
        set_stale(conn, false, "");
    } else if scan_failed {
        mark_coverage_stale(conn, "scan batch IMG gagal sebelum re-impor IDE; coverage perlu dihitung ulang");
    } else if ide_failed {
        mark_coverage_stale(conn, "re-impor IDE dalam batch tidak lengkap; coverage perlu dihitung ulang");
    }

    let after = missing_set(conn)?;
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
        std::fs::write(
            root.join("data/test.ide"),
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
        // Baseline like Phase 5: only gta3.img scanned, then IDE imported.
        store::import_img(&mut conn, &root.join("models/gta3.img"), &cancel).unwrap();
        store::import_ide(&mut conn, &root.join("data/test.ide"), &cancel).unwrap();
        let baseline = report(&conn, false, false, vec![]).unwrap();
        assert_eq!(baseline.dff_missing, 2, "interior + ghost");
        assert_eq!(baseline.txd_missing, 2);
        assert!(!baseline.include_samp && !baseline.include_unreferenced);
        assert_eq!(baseline.categories_included, vec!["map", "core", "gameplay"]);

        // A lone IMG scan marks coverage stale.
        store::import_img(&mut conn, &root.join("models/extra.img"), &cancel).unwrap();
        let (stale, reason) = coverage_stale(&conn);
        assert!(stale && !reason.is_empty());

        let result = scan_batch(
            &mut conn,
            &[root.join("models/gta_int.img")],
            &[root.join("data/test.ide")],
            false,
            false,
            &cancel,
        )
        .unwrap();
        assert!(!result.stopped_before_ide);
        assert!(!result.coverage_stale, "full batch clears stale");
        assert_eq!(result.report.dff_missing, 1, "only ghost remains");
        assert_eq!(result.report.txd_missing, 1);
        let newly: Vec<&str> = result.report.newly_resolved.iter().map(|a| a.name.as_str()).collect();
        assert!(newly.contains(&"interior.dff") && newly.contains(&"interior.txd"), "{newly:?}");
        // Missing stays listed with its IDE origin and classification.
        assert_eq!(result.report.missing_total, 2);
        assert!(result.report.missing.iter().all(|m| m.ide_file.contains("test.ide")));
        assert!(result.report.missing.iter().all(|m| m.classification.contains("tidak ada")));
        // shared.dff exists in two archives: reported, not resolved away.
        assert_eq!(result.report.name_conflict_total, 1);
        assert_eq!(result.report.name_conflicts[0].name, "shared.dff");
        assert_eq!(result.report.name_conflicts[0].archives.len(), 2);
        // Per-archive extension counts.
        let int_archive = result.report.archives.iter().find(|a| a.path.contains("gta_int")).unwrap();
        assert_eq!(int_archive.by_extension.get("dff"), Some(&2));
        assert_eq!(int_archive.by_extension.get("txd"), Some(&1));
    }

    #[test]
    fn batch_scan_failure_stops_before_ide_and_marks_stale() {
        let root = write_install("fail");
        let mut conn = open_in_memory().unwrap();
        let cancel = AtomicBool::new(false);
        let result = scan_batch(
            &mut conn,
            &[root.join("models/tidak-ada.img")],
            &[root.join("data/test.ide")],
            true,
            true,
            &cancel,
        )
        .unwrap();
        assert!(result.stopped_before_ide);
        assert!(result.ide_imports.is_empty());
        assert!(result.coverage_stale);
        assert!(result.report.include_samp && result.report.include_unreferenced);
        let ide_rows: i64 = conn.query_row("SELECT COUNT(*) FROM ide_models", [], |r| r.get(0)).unwrap();
        assert_eq!(ide_rows, 0, "IDE must not be imported after a failed scan");
    }
}
