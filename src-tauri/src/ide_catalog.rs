//! Phase 5: complete IDE catalogue — discovery from `gta.dat`, batch import
//! support (via the tested `store::import_ide` path) and coverage reporting.
//!
//! Nothing here invents Model IDs: every definition comes from an IDE file the
//! user points at, and coverage reports what resolved against the scanned IMG
//! archives and what did not.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::assets::ide;
use crate::error::{AppError, AppResult};

pub const CATEGORY_MAP: &str = "map";
pub const CATEGORY_CORE: &str = "core";
pub const CATEGORY_GAMEPLAY: &str = "gameplay";
pub const CATEGORY_SAMP: &str = "samp";
pub const CATEGORY_UNREFERENCED: &str = "unreferenced";

/// `data/` IDEs that the game also relies on but that gta.dat may not list.
const WELL_KNOWN_IDES: &[(&str, &str)] = &[
    ("data/default.ide", CATEGORY_CORE),
    ("data/txdcut.ide", CATEGORY_CORE),
    ("data/vehicles.ide", CATEGORY_GAMEPLAY),
    ("data/peds.ide", CATEGORY_GAMEPLAY),
    ("SAMP/SAMP.ide", CATEGORY_SAMP),
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IdeCandidateFile {
    /// Absolute path to hand back to `import_ide_file`.
    pub path: String,
    /// Path as declared by gta.dat (or relative to the install root).
    pub relative_path: String,
    pub category: String,
    pub declared_by: String,
    pub exists: bool,
    pub size_bytes: i64,
    pub model_defs: i64,
    pub line_errors: i64,
    pub duplicate_rows: i64,
    pub sections: Vec<String>,
    pub imported: bool,
    pub imported_rows: i64,
    pub last_imported_at: Option<String>,
    pub last_scan_status: Option<String>,
    pub parse_error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverySummary {
    pub declared_missing: Vec<String>,
    pub files_total: i64,
    pub files_existing: i64,
    pub defs_by_category: BTreeMap<String, i64>,
    pub files_by_category: BTreeMap<String, i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IdeDiscovery {
    pub id: i64,
    pub created_at: String,
    pub install_root: String,
    pub gta_dat: String,
    pub total_refs: i64,
    pub found_refs: i64,
    pub missing_refs: i64,
    pub summary: DiscoverySummary,
    pub files: Vec<IdeCandidateFile>,
}

/// Extracts `IDE <path>` entries from a gta.dat text (comments start with #).
pub fn parse_gta_dat_refs(text: &str) -> Vec<String> {
    let mut refs = Vec::new();
    for raw in text.lines() {
        let line = raw.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.splitn(2, char::is_whitespace);
        let command = parts.next().unwrap_or("");
        if !command.eq_ignore_ascii_case("IDE") {
            continue;
        }
        let rest = parts.next().unwrap_or("").trim().trim_matches('"');
        if !rest.is_empty() {
            refs.push(rest.to_string());
        }
    }
    refs
}

fn resolve_ref(root: &Path, reference: &str) -> PathBuf {
    // gta.dat uses Windows separators and arbitrary case (DATA\\MAPS\\a.IDE).
    // Normalise separators (Windows accepts `/` too) and fall back to a
    // case-insensitive component walk so discovery also works on
    // case-sensitive filesystems.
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
            entries
                .flatten()
                .map(|e| e.path())
                .find(|path| {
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

fn normalize_key(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/").to_ascii_lowercase()
}

fn relative_label(root: &Path, path: &Path) -> String {
    match path.strip_prefix(root) {
        Ok(rel) => rel.to_string_lossy().to_string(),
        Err(_) => path.to_string_lossy().to_string(),
    }
}

fn collect_ide_files(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth == 0 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut children: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    children.sort();
    for child in children {
        if child.is_dir() {
            collect_ide_files(&child, depth - 1, out);
        } else if child
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("ide"))
            .unwrap_or(false)
        {
            out.push(child);
        }
    }
}

struct ImportState {
    imported: bool,
    rows: i64,
    last_at: Option<String>,
    last_status: Option<String>,
}

fn import_state(conn: &Connection, normalized: &str) -> AppResult<ImportState> {
    let row: Option<(i64, Option<String>, i64, Option<String>)> = conn
        .query_row(
            "SELECT s.id, s.last_scan_at,
                    (SELECT COUNT(*) FROM ide_models m WHERE m.source_id = s.id),
                    (SELECT r.status FROM scan_runs r WHERE r.source_id = s.id ORDER BY r.id DESC LIMIT 1)
             FROM asset_sources s
             WHERE s.kind = 'ide' AND lower(replace(s.path, '\\', '/')) = ?1
             ORDER BY s.id DESC LIMIT 1",
            params![normalized],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    Ok(match row {
        Some((_id, last_at, rows, last_status)) => ImportState {
            imported: rows > 0 || last_at.is_some(),
            rows,
            last_at,
            last_status,
        },
        None => ImportState {
            imported: false,
            rows: 0,
            last_at: None,
            last_status: None,
        },
    })
}

/// Reads one candidate file (read-only) and collects what the import would see.
fn inspect_file(
    conn: &Connection,
    root: &Path,
    path: &Path,
    relative: &str,
    category: &str,
    declared_by: &str,
) -> AppResult<IdeCandidateFile> {
    let exists = path.is_file();
    let mut size_bytes = 0i64;
    let mut model_defs = 0i64;
    let mut line_errors = 0i64;
    let mut duplicate_rows = 0i64;
    let mut sections: Vec<String> = Vec::new();
    let mut parse_error = String::new();
    if exists {
        match std::fs::metadata(path) {
            Ok(meta) => size_bytes = meta.len() as i64,
            Err(err) => parse_error = format!("metadata: {err}"),
        }
        match std::fs::read(path) {
            Ok(bytes) => {
                let text = String::from_utf8_lossy(&bytes);
                let parsed = ide::parse_str(&text);
                model_defs = parsed.models.len() as i64;
                line_errors = parsed.errors.len() as i64;
                duplicate_rows = parsed.models.iter().filter(|m| m.is_duplicate).count() as i64;
                sections = parsed.sections_seen;
            }
            Err(err) => parse_error = format!("read: {err}"),
        }
    }
    let state = import_state(conn, &normalize_key(path))?;
    let _ = root;
    Ok(IdeCandidateFile {
        path: path.to_string_lossy().to_string(),
        relative_path: relative.to_string(),
        category: category.to_string(),
        declared_by: declared_by.to_string(),
        exists,
        size_bytes,
        model_defs,
        line_errors,
        duplicate_rows,
        sections,
        imported: state.imported,
        imported_rows: state.rows,
        last_imported_at: state.last_at,
        last_scan_status: state.last_status,
        parse_error,
    })
}

/// Discovers IDE files from a gta.dat, its install root and the SA-MP folder.
/// Stores a snapshot in `ide_discoveries` and returns it.
pub fn discover(conn: &Connection, gta_dat: &Path) -> AppResult<IdeDiscovery> {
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
    // Absolute but not canonicalised: avoids the `\\?\` verbatim prefix so the
    // paths match what the importer stores in `asset_sources.path`.
    let gta_abs = if gta_dat.is_absolute() {
        gta_dat.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|err| AppError::InvalidInput(format!("current dir: {err}")))?
            .join(gta_dat)
    };
    let data_dir = gta_abs
        .parent()
        .ok_or_else(|| AppError::InvalidInput("gta.dat tidak punya folder induk".to_string()))?;
    let root = data_dir
        .parent()
        .ok_or_else(|| AppError::InvalidInput("struktur install tidak dikenali".to_string()))?;

    let text = std::fs::read_to_string(&gta_abs)
        .map_err(|err| AppError::InvalidInput(format!("gagal membaca gta.dat: {err}")))?;
    let refs = parse_gta_dat_refs(&text);

    let mut files: Vec<IdeCandidateFile> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut declared_missing: Vec<String> = Vec::new();
    let mut found_refs = 0i64;

    for reference in &refs {
        let resolved = resolve_ref(root, reference);
        let key = normalize_key(&resolved);
        if !seen.insert(key) {
            continue;
        }
        if resolved.is_file() {
            found_refs += 1;
        } else {
            declared_missing.push(reference.clone());
        }
        files.push(inspect_file(conn, root, &resolved, reference, CATEGORY_MAP, "gta.dat")?);
    }

    for (relative, category) in WELL_KNOWN_IDES {
        let resolved = resolve_ref(root, relative);
        if !resolved.is_file() {
            continue;
        }
        if !seen.insert(normalize_key(&resolved)) {
            continue;
        }
        let declared_by = if *category == CATEGORY_SAMP { "SAMP folder" } else { "well-known" };
        files.push(inspect_file(
            conn,
            root,
            &resolved,
            &relative.replace('/', "\\"),
            category,
            declared_by,
        )?);
    }

    // Unreferenced IDE files under data/ are still real definitions but get
    // their own category instead of being silently mixed into "map".
    let mut scanned: Vec<PathBuf> = Vec::new();
    collect_ide_files(data_dir, 8, &mut scanned);
    for path in scanned {
        if !seen.insert(normalize_key(&path)) {
            continue;
        }
        let relative = relative_label(root, &path);
        files.push(inspect_file(conn, root, &path, &relative, CATEGORY_UNREFERENCED, "scan")?);
    }

    let mut defs_by_category: BTreeMap<String, i64> = BTreeMap::new();
    let mut files_by_category: BTreeMap<String, i64> = BTreeMap::new();
    let mut files_existing = 0i64;
    for file in &files {
        *defs_by_category.entry(file.category.clone()).or_insert(0) += file.model_defs;
        *files_by_category.entry(file.category.clone()).or_insert(0) += 1;
        if file.exists {
            files_existing += 1;
        }
    }
    let summary = DiscoverySummary {
        declared_missing: declared_missing.clone(),
        files_total: files.len() as i64,
        files_existing,
        defs_by_category,
        files_by_category,
    };
    let total_refs = refs.len() as i64;
    let missing_refs = declared_missing.len() as i64;
    let files_json = serde_json::to_string(&files).unwrap_or_else(|_| "[]".to_string());
    let summary_json = serde_json::to_string(&summary).unwrap_or_else(|_| "{}".to_string());

    conn.execute(
        "INSERT INTO ide_discoveries
            (install_root, gta_dat, total_refs, found_refs, missing_refs, files_json, summary_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            root.to_string_lossy().to_string(),
            gta_abs.to_string_lossy().to_string(),
            total_refs,
            found_refs,
            missing_refs,
            files_json,
            summary_json
        ],
    )?;
    let id = conn.last_insert_rowid();
    let created_at: String = conn.query_row(
        "SELECT created_at FROM ide_discoveries WHERE id = ?1",
        params![id],
        |r| r.get(0),
    )?;

    Ok(IdeDiscovery {
        id,
        created_at,
        install_root: root.to_string_lossy().to_string(),
        gta_dat: gta_abs.to_string_lossy().to_string(),
        total_refs,
        found_refs,
        missing_refs,
        summary,
        files,
    })
}

/// Latest stored discovery snapshot, if any.
pub fn latest_discovery(conn: &Connection) -> AppResult<Option<IdeDiscovery>> {
    let row: Option<(i64, String, String, String, i64, i64, i64, String, String)> = conn
        .query_row(
            "SELECT id, created_at, install_root, gta_dat, total_refs, found_refs, missing_refs,
                    files_json, summary_json
             FROM ide_discoveries ORDER BY id DESC LIMIT 1",
            [],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                ))
            },
        )
        .optional()?;
    Ok(match row {
        Some((
            id,
            created_at,
            install_root,
            gta_dat,
            total_refs,
            found_refs,
            missing_refs,
            files_json,
            summary_json,
        )) => {
            let files: Vec<IdeCandidateFile> =
                serde_json::from_str(&files_json).unwrap_or_default();
            let summary: DiscoverySummary =
                serde_json::from_str(&summary_json).unwrap_or_default();
            Some(IdeDiscovery {
                id,
                created_at,
                install_root,
                gta_dat,
                total_refs,
                found_refs,
                missing_refs,
                summary,
                files,
            })
        }
        None => None,
    })
}

// ------------------------------------------------------------------ coverage

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeSourceCoverage {
    pub path: String,
    pub label: String,
    pub model_rows: i64,
    pub dff_resolved: i64,
    pub txd_resolved: i64,
    pub col_resolved: i64,
    pub last_scan_at: Option<String>,
    pub last_status: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateModelEntry {
    pub file: String,
    pub section: String,
    pub model_id: i64,
    pub model_name: String,
    pub txd_name: String,
    // P6-3 resolver audit fields (additive).
    pub line_no: i64,
    pub category: String,
    pub completeness: i64,
    /// P7-1c: completeness comes from frozen relations of a stale
    /// category; shown as stale, never as current.
    pub relations_stale: bool,
    pub chosen: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateModelId {
    pub model_id: i64,
    pub entries: Vec<DuplicateModelEntry>,
    /// P6-3 deciding factor + recorded reason (winner first in entries).
    pub deciding_factor: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingReference {
    pub model_id: i64,
    pub model_name: String,
    pub txd_name: String,
    pub file: String,
    pub section: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingBySource {
    pub file: String,
    pub missing_dff: i64,
    pub missing_txd: i64,
    pub missing_col: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeCoverage {
    pub sources: Vec<IdeSourceCoverage>,
    pub definitions: i64,
    pub unique_model_ids: i64,
    pub id_min: Option<i64>,
    pub id_max: Option<i64>,
    pub duplicate_rows: i64,
    pub duplicate_ids_total: i64,
    pub duplicate_ids: Vec<DuplicateModelId>,
    pub dff_resolved: i64,
    pub txd_resolved: i64,
    pub col_resolved: i64,
    pub missing_dff_count: i64,
    pub missing_txd_count: i64,
    pub missing_col_count: i64,
    pub missing_dff_sample: Vec<MissingReference>,
    pub missing_txd_sample: Vec<MissingReference>,
    pub missing_col_sample: Vec<MissingReference>,
    pub missing_by_source: Vec<MissingBySource>,
    pub dff_total: i64,
    pub dff_with_ide: i64,
    pub unresolved_dff_count: i64,
    pub unresolved_dff_sample: Vec<String>,
    pub coverage_pct: f64,
}

const SAMPLE_LIMIT: i64 = 100;
const DUP_LIMIT: i64 = 200;

/// Coverage of the IDE catalogue against the scanned IMG entries.
pub fn coverage(conn: &Connection) -> AppResult<IdeCoverage> {
    let mut stmt = conn.prepare(
        "SELECT s.path, s.label,
                (SELECT COUNT(*) FROM ide_models m WHERE m.source_id = s.id),
                (SELECT COUNT(*) FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
                  WHERE m.source_id = s.id AND a.asset_kind = 'dff' AND a.resolved = 1),
                (SELECT COUNT(*) FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
                  WHERE m.source_id = s.id AND a.asset_kind = 'txd' AND a.resolved = 1),
                (SELECT COUNT(*) FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
                  WHERE m.source_id = s.id AND a.asset_kind = 'col' AND a.resolved = 1),
                s.last_scan_at,
                (SELECT r.status FROM scan_runs r WHERE r.source_id = s.id ORDER BY r.id DESC LIMIT 1)
         FROM asset_sources s WHERE s.kind = 'ide' ORDER BY lower(s.path)",
    )?;
    let sources: Vec<IdeSourceCoverage> = stmt
        .query_map([], |r| {
            Ok(IdeSourceCoverage {
                path: r.get(0)?,
                label: r.get(1)?,
                model_rows: r.get(2)?,
                dff_resolved: r.get(3)?,
                txd_resolved: r.get(4)?,
                col_resolved: r.get(5)?,
                last_scan_at: r.get(6)?,
                last_status: r.get(7)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let scalar = |sql: &str| -> AppResult<i64> { Ok(conn.query_row(sql, [], |r| r.get(0))?) };
    let definitions = scalar("SELECT COUNT(*) FROM ide_models")?;
    let unique_model_ids = scalar("SELECT COUNT(DISTINCT model_id) FROM ide_models")?;
    let (id_min, id_max): (Option<i64>, Option<i64>) =
        conn.query_row("SELECT MIN(model_id), MAX(model_id) FROM ide_models", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?;
    let duplicate_ids_total: i64 = scalar(
        "SELECT COUNT(*) FROM (SELECT model_id FROM ide_models GROUP BY model_id HAVING COUNT(*) > 1)",
    )?;
    let duplicate_rows: i64 = scalar(
        "SELECT COALESCE(SUM(c), 0) FROM (SELECT COUNT(*) c FROM ide_models
         GROUP BY model_id HAVING COUNT(*) > 1)",
    )?;

    // P6-3: duplicate decisions from the one resolver (winner first,
    // losers kept). Coverage sample stays capped; the IDE view paginates
    // the full set via resolver_decisions and export writes it all.
    let resolver_ctx = crate::resolver::ResolverContext::load(conn)?;
    let decisions = crate::resolver::duplicate_decisions(conn, &resolver_ctx)?;
    let mut duplicate_ids = Vec::new();
    for decision in decisions.into_iter().take(DUP_LIMIT as usize) {
        let mut entries = vec![DuplicateModelEntry {
            file: decision.chosen.file_name.clone(),
            section: decision.chosen.section.clone(),
            model_id: decision.chosen.model_id,
            model_name: decision.chosen.model_name.clone(),
            txd_name: decision.chosen.txd_name.clone(),
            line_no: decision.chosen.line_no,
            category: decision.chosen.category.clone(),
            completeness: decision.chosen.completeness,
            relations_stale: decision.chosen.relations_stale,
            chosen: true,
        }];
        for loser in &decision.losers {
            entries.push(DuplicateModelEntry {
                file: loser.file_name.clone(),
                section: loser.section.clone(),
                model_id: loser.model_id,
                model_name: loser.model_name.clone(),
                txd_name: loser.txd_name.clone(),
                line_no: loser.line_no,
                category: loser.category.clone(),
                completeness: loser.completeness,
                relations_stale: loser.relations_stale,
                chosen: false,
            });
        }
        duplicate_ids.push(DuplicateModelId {
            model_id: decision.model_id,
            entries,
            deciding_factor: decision.deciding_factor.clone(),
            reason: decision.reason.clone(),
        });
    }

    let missing_expr = |kind: &str| -> String {
        format!(
            "NOT EXISTS (SELECT 1 FROM model_assets a WHERE a.ide_model_id = m.id \
             AND a.asset_kind = '{kind}' AND a.resolved = 1)"
        )
    };
    let resolved_count = |kind: &str| -> AppResult<i64> {
        Ok(conn.query_row(
            "SELECT COUNT(*) FROM model_assets a JOIN ide_models m ON m.id = a.ide_model_id
             WHERE a.asset_kind = ?1 AND a.resolved = 1",
            params![kind],
            |r| r.get(0),
        )?)
    };
    let missing_count = |kind: &str| -> AppResult<i64> {
        let sql = format!("SELECT COUNT(*) FROM ide_models m WHERE {}", missing_expr(kind));
        Ok(conn.query_row(&sql, [], |r| r.get(0))?)
    };
    let missing_sample = |kind: &str| -> AppResult<Vec<MissingReference>> {
        let sql = format!(
            "SELECT m.model_id, m.model_name, m.txd_name, m.file_name, m.section
             FROM ide_models m WHERE {}
             ORDER BY m.model_id, lower(m.file_name) LIMIT ?1",
            missing_expr(kind)
        );
        let mut s = conn.prepare(&sql)?;
        let rows = s.query_map(params![SAMPLE_LIMIT], |r| {
            Ok(MissingReference {
                model_id: r.get(0)?,
                model_name: r.get(1)?,
                txd_name: r.get(2)?,
                file: r.get(3)?,
                section: r.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    };

    let dff_resolved = resolved_count("dff")?;
    let txd_resolved = resolved_count("txd")?;
    let col_resolved = resolved_count("col")?;
    let missing_dff_count = missing_count("dff")?;
    let missing_txd_count = missing_count("txd")?;
    let missing_col_count = missing_count("col")?;
    let missing_dff_sample = missing_sample("dff")?;
    let missing_txd_sample = missing_sample("txd")?;
    let missing_col_sample = missing_sample("col")?;

    // Missing counts per IDE file.
    let mut by_file: BTreeMap<String, [i64; 3]> = BTreeMap::new();
    for (idx, kind) in ["dff", "txd", "col"].iter().enumerate() {
        let sql = format!(
            "SELECT m.file_name, COUNT(*) FROM ide_models m WHERE {} GROUP BY m.file_name",
            missing_expr(kind)
        );
        let mut s = conn.prepare(&sql)?;
        let rows = s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (file, count) = row?;
            by_file.entry(file).or_insert([0, 0, 0])[idx] = count;
        }
    }
    let missing_by_source: Vec<MissingBySource> = by_file
        .into_iter()
        .map(|(file, [dff, txd, col])| MissingBySource {
            file,
            missing_dff: dff,
            missing_txd: txd,
            missing_col: col,
        })
        .collect();

    // DFF entries in the scanned IMG archives that have no IDE definition.
    // P7-1c: latest completed scan per archive only — partial/cancelled
    // entry rows never count as scanned DFFs.
    let mut ide_dff_names: HashSet<String> = HashSet::new();
    {
        let mut s = conn.prepare("SELECT lower(model_name) FROM ide_models")?;
        let rows = s.query_map([], |r| r.get::<_, String>(0))?;
        for name in rows {
            ide_dff_names.insert(format!("{}.dff", name?.trim()));
        }
    }
    let mut dff_entries: Vec<(String, String)> = Vec::new();
    {
        let mut s = conn.prepare(&format!(
            "SELECT DISTINCT e.name, e.name_lower FROM img_entries e
             JOIN scan_runs r ON r.id = e.scan_id
             WHERE e.extension = 'dff' AND e.bounds_ok = 1 AND {}
             ORDER BY e.name_lower",
            crate::resolver::LATEST_IMG_SCAN
        ))?;
        let rows = s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        for row in rows {
            dff_entries.push(row?);
        }
    }
    let dff_total = dff_entries.len() as i64;
    let unresolved: Vec<String> = dff_entries
        .iter()
        .filter(|(_, lower)| !ide_dff_names.contains(lower))
        .map(|(name, _)| name.clone())
        .collect();
    let unresolved_dff_count = unresolved.len() as i64;
    let unresolved_dff_sample: Vec<String> =
        unresolved.iter().take(SAMPLE_LIMIT as usize).cloned().collect();
    let dff_with_ide = dff_total - unresolved_dff_count;
    let coverage_pct = if dff_total > 0 {
        (dff_with_ide as f64) * 100.0 / (dff_total as f64)
    } else {
        0.0
    };

    Ok(IdeCoverage {
        sources,
        definitions,
        unique_model_ids,
        id_min,
        id_max,
        duplicate_rows,
        duplicate_ids_total,
        duplicate_ids,
        dff_resolved,
        txd_resolved,
        col_resolved,
        missing_dff_count,
        missing_txd_count,
        missing_col_count,
        missing_dff_sample,
        missing_txd_sample,
        missing_col_sample,
        missing_by_source,
        dff_total,
        dff_with_ide,
        unresolved_dff_count,
        unresolved_dff_sample,
        coverage_pct,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assets::store;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    fn temp_install(tag: &str) -> PathBuf {
        static SEQ: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "gtoe-ide-{}-{}-{}",
            std::process::id(),
            tag,
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        std::fs::create_dir_all(dir.join("data/maps/a")).unwrap();
        std::fs::create_dir_all(dir.join("data/maps/b")).unwrap();
        std::fs::create_dir_all(dir.join("SAMP")).unwrap();
        std::fs::write(
            dir.join("data/gta.dat"),
            "# comment\r\nIMG DATA\\MODELS\\GTA3.IMG\r\nIDE DATA\\MAPS\\a\\one.IDE\r\n\
             IDE DATA\\MAPS\\missing.IDE\r\nIPL DATA\\MAPS\\a\\one.IPL\r\nIDE DATA\\MAPS\\a\\one.IDE\r\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("data/maps/a/one.ide"),
            "objs\n700, model_a, model_a, 100, 0\n701, model_b, generic_a, 100, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("data/default.ide"),
            "weap\n325, flowera, flowera, null, 1, 30, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("data/maps/b/extra.ide"),
            "objs\n800, model_c, model_c, 100, 0\nend\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("SAMP/SAMP.ide"),
            "objs\n19000, samp_a, samp_a, 100, 0\n19001, samp_b, samp_b, 100, 0\nend\n",
        )
        .unwrap();
        dir
    }

    #[test]
    fn gta_dat_refs_only_from_ide_lines() {
        let refs = parse_gta_dat_refs(
            "# c\nIMG a.img\nIDE DATA\\MAPS\\a.IDE \n ide  data/x.ide\nSPLASH s\nIPL p.ipl\n",
        );
        assert_eq!(refs, vec!["DATA\\MAPS\\a.IDE".to_string(), "data/x.ide".to_string()]);
    }

    #[test]
    fn discover_classifies_and_persists_snapshot() {
        let dir = temp_install("discover");
        let mut conn = crate::db::open_in_memory().unwrap();
        let gta = dir.join("data/gta.dat");
        let d = discover(&conn, &gta).unwrap();
        assert_eq!(d.total_refs, 3, "duplicate IDE line counted per line; files deduped");
        assert_eq!(d.found_refs, 1, "discovery: {d:#?}");
        assert_eq!(d.missing_refs, 1);
        assert_eq!(d.summary.declared_missing, vec!["DATA\\MAPS\\missing.IDE".to_string()]);
        let map = d.files.iter().find(|f| f.category == "map" && f.exists).unwrap();
        assert_eq!(map.model_defs, 2);
        assert!(!map.imported);
        let missing = d.files.iter().find(|f| f.category == "map" && !f.exists).unwrap();
        assert_eq!(missing.model_defs, 0);
        let core = d.files.iter().find(|f| f.category == "core").unwrap();
        assert_eq!(core.model_defs, 1);
        let samp = d.files.iter().find(|f| f.category == "samp").unwrap();
        assert_eq!(samp.model_defs, 2);
        assert_eq!(samp.declared_by, "SAMP folder");
        let unref = d.files.iter().find(|f| f.category == "unreferenced").unwrap();
        assert_eq!(unref.model_defs, 1);
        assert_eq!(unref.declared_by, "scan");
        assert_eq!(d.summary.defs_by_category.get("map"), Some(&2));
        assert_eq!(d.summary.files_by_category.get("map"), Some(&2));

        let latest = latest_discovery(&conn).unwrap().expect("snapshot stored");
        assert_eq!(latest.id, d.id);
        assert_eq!(latest.files.len(), d.files.len());
        assert_eq!(latest.summary, d.summary);

        assert!(discover(&conn, &dir.join("data/default.ide")).is_err(), "only gta.dat accepted");
        assert!(discover(&conn, &dir.join("data/nope/gta.dat")).is_err());

        // After importing one source the discovery marks exactly that file.
        store::import_ide(&mut conn, &dir.join("data/maps/a/one.ide"), &AtomicBool::new(false)).unwrap();
        let again = discover(&conn, &gta).unwrap();
        let imported = again.files.iter().find(|f| f.relative_path.ends_with("one.IDE")).unwrap();
        assert!(imported.imported);
        assert_eq!(imported.imported_rows, 2);
        assert_eq!(imported.last_scan_status.as_deref(), Some("completed"));
        let core = again.files.iter().find(|f| f.category == "core").unwrap();
        assert!(!core.imported);
    }

    #[test]
    fn coverage_reports_resolution_duplicates_and_unresolved() {
        let dir = temp_install("coverage");
        let mut conn = crate::db::open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO asset_sources (path, kind, label) VALUES ('D:/x/gta3.img', 'img', 'gta3')",
            [],
        )
        .unwrap();
        let img_source = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO scan_runs (source_id, kind, status) VALUES (?1, 'img', 'completed')",
            params![img_source],
        )
        .unwrap();
        let scan = conn.last_insert_rowid();
        for (i, (name, lower, ext)) in [
            ("model_a.dff", "model_a.dff", "dff"),
            ("model_a.txd", "model_a.txd", "txd"),
            ("other.dff", "other.dff", "dff"),
        ]
        .iter()
        .enumerate()
        {
            conn.execute(
                "INSERT INTO img_entries (scan_id, source_id, index_no, name, name_lower, extension,
                    offset_sector, size_sector, offset_bytes, size_bytes, bounds_ok)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, 0, 0, 100, 1)",
                params![scan, img_source, i as i64, name, lower, ext],
            )
            .unwrap();
        }

        store::import_ide(&mut conn, &dir.join("data/maps/a/one.ide"), &AtomicBool::new(false)).unwrap();
        let cov = coverage(&conn).unwrap();
        assert_eq!(cov.definitions, 2);
        assert_eq!(cov.unique_model_ids, 2);
        assert_eq!((cov.id_min, cov.id_max), (Some(700), Some(701)));
        assert_eq!(cov.dff_resolved, 1);
        assert_eq!(cov.txd_resolved, 1);
        assert_eq!(cov.col_resolved, 0);
        assert_eq!(cov.missing_dff_count, 1);
        assert_eq!(cov.missing_txd_count, 1);
        assert_eq!(cov.missing_col_count, 2);
        assert_eq!(cov.missing_dff_sample[0].model_name, "model_b");
        assert_eq!(cov.dff_total, 2);
        assert_eq!(cov.dff_with_ide, 1);
        assert_eq!(cov.unresolved_dff_count, 1);
        assert_eq!(cov.unresolved_dff_sample, vec!["other.dff".to_string()]);
        assert!((cov.coverage_pct - 50.0).abs() < 1e-9);
        assert_eq!(cov.duplicate_ids_total, 0);
        assert_eq!(cov.sources.len(), 1);

        // A second source defining 701 again → duplicate Model ID across files.
        let dup = dir.join("data/maps/b/dup.ide");
        std::fs::write(&dup, "objs\n701, model_b_alt, model_b, 100, 0\nend\n").unwrap();
        store::import_ide(&mut conn, &dup, &AtomicBool::new(false)).unwrap();
        let cov = coverage(&conn).unwrap();
        assert_eq!(cov.definitions, 3);
        assert_eq!(cov.unique_model_ids, 2);
        assert_eq!(cov.duplicate_ids_total, 1);
        assert_eq!(cov.duplicate_rows, 2);
        assert_eq!(cov.duplicate_ids[0].model_id, 701);
        assert_eq!(cov.duplicate_ids[0].entries.len(), 2);

        // Re-import of the first source replaces only its own rows.
        store::import_ide(&mut conn, &dir.join("data/maps/a/one.ide"), &AtomicBool::new(false)).unwrap();
        let cov = coverage(&conn).unwrap();
        assert_eq!(cov.definitions, 3, "replace is per source");
        assert_eq!(cov.sources.len(), 2);
    }
}


