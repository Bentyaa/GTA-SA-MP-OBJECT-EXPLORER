//! Phase 11 P11-6/P11-7: per-model resolver diagnostic + corpus
//! validation/performance reporting.
//!
//! Read-only and additive: this module never decides anything itself.
//! Winners come from `resolver` (Bent's P6-3 precedence, COL name-first
//! via `col_index`) exactly as every other path uses them; the
//! diagnostic only assembles winner + losers + reason + missing
//! dependencies + conflicts + unsupported data for one model so the
//! inspector can answer "why this DFF/TXD/COL?" without re-deriving.
//! Duplicates are never deleted and the winner is never changed here.
//!
//! Corpus reporting aggregates from the existing index in bounded
//! batches (definitions are walked in `BATCH` row pages; only counters
//! and capped samples are kept), so a large library is never loaded
//! whole into RAM and no asset bytes are read. Malformed rows classify
//! into counters; they never abort the report.

use std::collections::BTreeMap;
use std::time::Instant;

use rusqlite::Connection;
use serde::Serialize;

use crate::error::AppResult;
use crate::resolver::{DefinitionDecision, EntryDecision, ResolverContext};

const BATCH: i64 = 500;
const SAMPLE_CAP: usize = 50;

// ---------------------------------------------------------- P11-6 model

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ColDiagnostic {
    /// name+id | name | id | header-only:<tier> | malformed:<tier> |
    /// unsupported:<tier> | not-in-index (name-first, P6-3/P7-1a).
    pub status: String,
    pub resolved: bool,
    pub provenance: String,
    pub chosen: Option<String>,
    pub header_mismatch: bool,
    pub id_points_elsewhere: bool,
    pub name_multiple_distinct: bool,
    pub name_matches: usize,
    pub id_matches: usize,
}

/// Everything the inspector needs to explain one model's resolution.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelDiagnostic {
    pub entry_name: String,
    pub model_name: String,
    /// Winning IDE definition + losers + deciding factor (None = the
    /// DFF has no IDE definition; that is unknown, not missing).
    pub ide: Option<DefinitionDecision>,
    /// Winning DFF entry + duplicate losers (None = no readable entry).
    pub dff: Option<EntryDecision>,
    pub txd_name: Option<String>,
    /// ide | basename | content | ide-unresolved — same tiers as
    /// model_details (P11-6 fix: no-IDE models like coach.dff resolve
    /// TXD by basename/content, diagnostic must not report unknown).
    pub txd_resolution: Option<String>,
    pub txd: Option<EntryDecision>,
    pub col: Option<ColDiagnostic>,
    /// Human-readable missing dependencies (empty = none known).
    pub missing: Vec<String>,
    /// Duplicate/conflict notes; losers stay stored and visible.
    pub conflicts: Vec<String>,
    /// Unsupported data encountered (e.g. COL4/unsupported COL body).
    pub unsupported: Vec<String>,
    pub notes: Vec<String>,
}

pub fn model_diagnostic(conn: &Connection, entry_name: &str) -> AppResult<ModelDiagnostic> {
    let base = entry_name
        .trim()
        .trim_end_matches(".dff")
        .trim_end_matches(".DFF")
        .to_string();
    let ctx = ResolverContext::load(conn)?;
    let ide = crate::resolver::resolve_model_name(conn, &ctx, &base)?;
    let dff = crate::resolver::resolve_entry(conn, &ctx, &format!("{base}.dff"))?;
    // Same TXD tiers as model_details: IDE name, else basename, else
    // dictionary content. Winner entry decision re-resolved so losers
    // and deciding factor travel too.
    let ide_txd = ide.as_ref().map(|d| d.chosen.txd_name.clone());
    let (txd_entry, txd_resolution) =
        match crate::assets::explorer::resolve_txd_inner(conn, entry_name, ide_txd.as_deref())
            .ok()
            .flatten()
        {
            Some((entry, tier)) => (Some(entry), Some(tier)),
            None => (
                None,
                ide_txd
                    .as_deref()
                    .filter(|n| !n.trim().is_empty())
                    .map(|_| "ide-unresolved".to_string()),
            ),
        };
    let txd = match &txd_entry {
        Some(entry) => crate::resolver::resolve_entry(conn, &ctx, entry)?,
        None => None,
    };
    let txd_name = txd_entry
        .as_ref()
        .map(|e| e.trim_end_matches(".txd").trim_end_matches(".TXD").to_string())
        .or_else(|| ide_txd.clone());
    // COL by model name even without IDE (name-first), like details.
    let col = {
        let res = crate::col_index::resolve_for_model_with_context(
            conn,
            &ctx,
            ide.as_ref().map(|d| d.chosen.model_name.as_str()).unwrap_or(&base),
            ide.as_ref().map(|d| d.chosen.model_id),
        )?;
        Some(ColDiagnostic {
                status: res.status.clone(),
                resolved: res.resolved,
                provenance: res.provenance.clone(),
                chosen: res.chosen.as_ref().map(|c| c.describe()),
                header_mismatch: res.header_mismatch,
                id_points_elsewhere: res.id_points_elsewhere,
                name_multiple_distinct: res.name_multiple_distinct,
            name_matches: res.name_matches.len(),
            id_matches: res.id_matches.len(),
        })
    };

    let mut missing = Vec::new();
    let mut conflicts = Vec::new();
    let mut unsupported = Vec::new();
    let mut notes = Vec::new();
    if ide.is_none() {
        notes.push(format!(
            "tidak ada definisi IDE untuk '{base}' — TXD/COL dicari by-name (basename/content), bukan dinyatakan hilang"
        ));
    }
    if dff.is_none() {
        missing.push(format!("DFF '{base}.dff' tidak ada di arsip ter-scan (bounds-ok)"));
    }
    if let Some(name) = &txd_name {
        if txd.is_none() {
            missing.push(format!(
                "TXD '{name}.txd' dari definisi IDE terpilih tidak ada di arsip ter-scan"
            ));
        }
    }
    if let Some(c) = &col {
        if c.status.starts_with("unsupported") {
            unsupported.push(format!(
                "COL {} — format tidak didukung/tidak terverifikasi (COL4 tetap unsupported tanpa sampel nyata)",
                c.status
            ));
        } else if !c.resolved {
            missing.push(format!("COL belum body-valid: {}", c.status));
        }
        if c.header_mismatch {
            conflicts.push(
                "COL terpilih by-name tetapi header Model ID berbeda (name-first, selisih tercatat)"
                    .to_string(),
            );
        }
        if c.id_points_elsewhere {
            conflicts.push(
                "Model ID juga menunjuk model COL lain yang sengaja tidak dipakai (name-first)"
                    .to_string(),
            );
        }
        if c.name_multiple_distinct {
            conflicts.push("nama model cocok dengan beberapa model COL berbeda".to_string());
        }
    }
    if let Some(d) = &ide {
        if !d.losers.is_empty() {
            conflicts.push(format!(
                "{} definisi IDE senama; pemenang faktor '{}', yang kalah tetap tersimpan",
                d.losers.len(),
                d.deciding_factor
            ));
        }
        if d.chosen.relations_stale {
            notes.push(
                "relasi frozen definisi terpilih basi (stale) — kelengkapan belum dihitung ulang sejak scan IMG terakhir"
                    .to_string(),
            );
        }
    }
    for (kind, decision) in [("DFF", &dff), ("TXD", &txd)] {
        if let Some(d) = decision {
            if !d.losers.is_empty() {
                conflicts.push(format!(
                    "{} duplikat entry {kind} '{}'; pemenang faktor '{}' ({}), duplikat tetap tersimpan",
                    d.losers.len(),
                    d.name,
                    d.deciding_factor,
                    d.chosen.archive_label
                ));
            }
        }
    }
    Ok(ModelDiagnostic {
        entry_name: entry_name.to_string(),
        model_name: base,
        ide,
        dff,
        txd_name,
        txd_resolution,
        txd,
        col,
        missing,
        conflicts,
        unsupported,
        notes,
    })
}

// --------------------------------------------------------- P11-7 corpus

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CorpusReport {
    pub definitions: i64,
    pub unique_model_ids: i64,
    pub duplicate_model_ids: i64,
    /// Latest-completed-scan IMG entries by extension (bounds-ok).
    pub entries_by_extension: BTreeMap<String, i64>,
    pub entries_total: i64,
    /// Entries whose recorded bounds are invalid (never resolvable).
    pub entries_invalid_bounds: i64,
    pub entries_duplicate_flagged: i64,
    /// Entry names held by more than one archive (cross-archive conflict).
    pub entry_conflict_names: i64,
    pub col_index_models: i64,
    pub col_body_valid: i64,
    pub col_header_only: i64,
    pub col_malformed: i64,
    pub col_unsupported: i64,
    /// Definitions missing each dependency (stored relations; COL is
    /// body-valid only). Missing = known definition, dependency absent.
    pub missing_dff: i64,
    pub missing_txd: i64,
    pub missing_col: i64,
    pub definitions_complete: i64,
    /// conversion_cache rows by status; failures are conversion
    /// failures. Preview failure is not recorded separately anywhere,
    /// so it stays None instead of being invented.
    pub conversions_by_status: BTreeMap<String, i64>,
    pub conversion_failures: i64,
    pub preview_failures: Option<i64>,
    pub missing_dff_sample: Vec<String>,
    pub missing_txd_sample: Vec<String>,
    pub processing_ms: i64,
    pub batch_size: i64,
    pub note: String,
}

fn scalar(conn: &Connection, sql: &str) -> AppResult<i64> {
    Ok(conn.query_row(sql, [], |r| r.get(0))?)
}

/// Corpus validation aggregate over the existing index. Definitions
/// are walked in bounded pages; only counters + capped samples live
/// in memory. No asset bytes are read, nothing is written.
pub fn corpus_report(conn: &Connection) -> AppResult<CorpusReport> {
    let started = Instant::now();
    let latest = crate::resolver::LATEST_IMG_SCAN;
    let mut entries_by_extension: BTreeMap<String, i64> = BTreeMap::new();
    {
        let sql = format!(
            "SELECT e.extension, COUNT(*) FROM img_entries e \
             JOIN scan_runs r ON r.id = e.scan_id \
             WHERE e.bounds_ok = 1 AND {latest} GROUP BY e.extension"
        );
        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (ext, n) = row?;
            entries_by_extension.insert(ext, n);
        }
    }
    let entries_total: i64 = entries_by_extension.values().sum();
    let entries_invalid_bounds = scalar(
        conn,
        &format!(
            "SELECT COUNT(*) FROM img_entries e JOIN scan_runs r ON r.id = e.scan_id \
             WHERE e.bounds_ok = 0 AND {latest}"
        ),
    )?;
    let entries_duplicate_flagged = scalar(
        conn,
        &format!(
            "SELECT COUNT(*) FROM img_entries e JOIN scan_runs r ON r.id = e.scan_id \
             WHERE e.bounds_ok = 1 AND e.is_duplicate = 1 AND {latest}"
        ),
    )?;
    let entry_conflict_names = scalar(
        conn,
        &format!(
            "SELECT COUNT(*) FROM (SELECT e.name_lower FROM img_entries e \
             JOIN scan_runs r ON r.id = e.scan_id \
             WHERE e.bounds_ok = 1 AND {latest} \
             GROUP BY e.name_lower HAVING COUNT(DISTINCT e.source_id) > 1)"
        ),
    )?;
    // COL index classes from recorded body_status (P7-1a taxonomy).
    let col_class = |pred: &str| -> AppResult<i64> {
        scalar(conn, &format!("SELECT COUNT(*) FROM col_models WHERE {pred}"))
    };
    let col_index_models = scalar(conn, "SELECT COUNT(*) FROM col_models")?;
    let col_body_valid = col_class("body_status = 'ok'")?;
    let col_malformed = col_class("body_status LIKE 'malformed%'")?;
    let col_unsupported = col_class("body_status LIKE 'unsupported%'")?;
    let col_header_only =
        col_index_models - col_body_valid - col_malformed - col_unsupported;

    // Definitions in bounded pages: missing-dependency classification
    // from stored relations, samples capped.
    let definitions = scalar(conn, "SELECT COUNT(*) FROM ide_models")?;
    let (mut missing_dff, mut missing_txd, mut missing_col, mut complete) = (0, 0, 0, 0);
    let mut missing_dff_sample = Vec::new();
    let mut missing_txd_sample = Vec::new();
    let mut offset = 0i64;
    loop {
        let mut stmt = conn.prepare(
            "SELECT m.model_name, \
               COALESCE((SELECT a.resolved FROM model_assets a WHERE a.ide_model_id = m.id AND a.asset_kind = 'dff'), 0), \
               COALESCE((SELECT a.resolved FROM model_assets a WHERE a.ide_model_id = m.id AND a.asset_kind = 'txd'), 0), \
               COALESCE((SELECT a.resolved FROM model_assets a WHERE a.ide_model_id = m.id AND a.asset_kind = 'col'), 0) \
             FROM ide_models m ORDER BY m.id LIMIT ?1 OFFSET ?2",
        )?;
        let rows = stmt.query_map(rusqlite::params![BATCH, offset], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)? != 0,
                r.get::<_, i64>(2)? != 0,
                r.get::<_, i64>(3)? != 0,
            ))
        })?;
        let mut page = 0i64;
        for row in rows {
            let (name, dff, txd, col) = row?;
            page += 1;
            if !dff {
                missing_dff += 1;
                if missing_dff_sample.len() < SAMPLE_CAP {
                    missing_dff_sample.push(name.clone());
                }
            }
            if !txd {
                missing_txd += 1;
                if missing_txd_sample.len() < SAMPLE_CAP {
                    missing_txd_sample.push(name.clone());
                }
            }
            if !col {
                missing_col += 1;
            }
            if dff && txd && col {
                complete += 1;
            }
        }
        if page < BATCH {
            break;
        }
        offset += BATCH;
    }

    let mut conversions_by_status: BTreeMap<String, i64> = BTreeMap::new();
    {
        let mut stmt =
            conn.prepare("SELECT status, COUNT(*) FROM conversion_cache GROUP BY status")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (status, n) = row?;
            conversions_by_status.insert(status, n);
        }
    }
    let conversion_failures: i64 = conversions_by_status
        .iter()
        .filter(|(s, _)| s.as_str() != "ok")
        .map(|(_, n)| *n)
        .sum();

    Ok(CorpusReport {
        definitions,
        unique_model_ids: scalar(conn, "SELECT COUNT(DISTINCT model_id) FROM ide_models")?,
        duplicate_model_ids: scalar(
            conn,
            "SELECT COUNT(*) FROM (SELECT model_id FROM ide_models GROUP BY model_id HAVING COUNT(*) > 1)",
        )?,
        entries_by_extension,
        entries_total,
        entries_invalid_bounds,
        entries_duplicate_flagged,
        entry_conflict_names,
        col_index_models,
        col_body_valid,
        col_header_only,
        col_malformed,
        col_unsupported,
        missing_dff,
        missing_txd,
        missing_col,
        definitions_complete: complete,
        conversions_by_status,
        conversion_failures,
        preview_failures: None,
        missing_dff_sample,
        missing_txd_sample,
        processing_ms: started.elapsed().as_millis() as i64,
        batch_size: BATCH,
        note: "agregat dari index yang ada, definisi dibaca per batch 500 baris, \
               tanpa membaca byte aset dan tanpa memuat library utuh ke RAM; \
               kegagalan preview tidak dicatat terpisah di mana pun (null, bukan karangan); \
               relasi frozen bisa basi untuk kategori stale (lihat resolver evidence)"
            .to_string(),
    })
}

// ------------------------------------------------------ benchmark (synthetic)

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkRow {
    pub assets: i64,
    /// Synthetic resolver decisions (definition + entry) wall time.
    pub decision_ms: f64,
    pub decisions_per_second: f64,
}

/// Headless synthetic benchmark: N assets × (one definition decision
/// with a duplicate loser + one entry decision with a duplicate
/// loser) through the real precedence functions. No DB, no files.
pub fn synthetic_benchmark(sizes: &[i64]) -> Vec<BenchmarkRow> {
    use crate::resolver::{decide_definitions, decide_entry, EntryCandidate, IdeDefinition};
    sizes
        .iter()
        .map(|&n| {
            let started = Instant::now();
            let mut sink = 0i64;
            for i in 0..n {
                let mk = |row: i64, category: &str, completeness: i64| IdeDefinition {
                    ide_model_id: row,
                    model_id: 1000 + i,
                    model_name: format!("model{i}"),
                    txd_name: format!("model{i}"),
                    section: "objs".to_string(),
                    file_name: "a.ide".to_string(),
                    source_path: "data/maps/a.ide".to_string(),
                    line_no: i,
                    category: category.to_string(),
                    category_source: "snapshot".to_string(),
                    discovery_order: Some(i % 50),
                    dff_resolved: completeness > 0,
                    txd_resolved: completeness > 1,
                    col_resolved: completeness > 2,
                    completeness,
                    relations_stale: false,
                };
                let d = decide_definitions(
                    1000 + i,
                    "m",
                    vec![mk(i * 2 + 1, "samp", 3), mk(i * 2, "map", 2)],
                )
                .unwrap();
                sink += d.chosen.ide_model_id;
                let entry = |id: i64, order: i64| EntryCandidate {
                    entry_id: id,
                    entry_name: format!("model{i}.dff"),
                    archive_path: "models/gta3.img".to_string(),
                    archive_label: "gta3.img".to_string(),
                    index_no: i,
                    size_bytes: 2048,
                    offset_bytes: 2048,
                    discovery_order: Some(order),
                    is_duplicate: false,
                };
                let e = decide_entry("m.dff", vec![entry(i * 2 + 1, 1), entry(i * 2, 0)]).unwrap();
                sink += e.chosen.entry_id;
            }
            std::hint::black_box(sink);
            let ms = started.elapsed().as_secs_f64() * 1000.0;
            BenchmarkRow {
                assets: n,
                decision_ms: ms,
                decisions_per_second: if ms > 0.0 {
                    (n as f64 * 2.0) / (ms / 1000.0)
                } else {
                    0.0
                },
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        crate::db::migrations::apply(&mut conn).unwrap();
        conn
    }

    #[test]
    fn diagnostic_unknown_model_is_honest_not_missing() {
        let conn = empty_db();
        let d = model_diagnostic(&conn, "ghost.dff").unwrap();
        assert!(d.ide.is_none() && d.dff.is_none() && d.txd.is_none());
        assert_eq!(d.col.as_ref().map(|c| c.resolved), Some(false));
        assert!(d.notes.iter().any(|n| n.contains("by-name")), "{:?}", d.notes);
        assert!(d.missing.iter().any(|m| m.contains("ghost.dff")), "{:?}", d.missing);
    }

    #[test]
    fn diagnostic_no_ide_resolves_txd_basename_like_details() {
        // coach.dff pattern (Windows 2026-12-29): no IDE definition,
        // same-name TXD in archive. Diagnostic winner must equal
        // model_details instead of reporting TXD unknown.
        let conn = empty_db();
        conn.execute_batch(
            "INSERT INTO asset_sources (id, path, kind, label) VALUES
               (2,'C:/models/gta3.img','img','gta3.img');
             INSERT INTO scan_runs (id, source_id, kind, status) VALUES
               (2,2,'img','completed');
             INSERT INTO img_entries (id, scan_id, source_id, index_no, name, name_lower, extension, offset_sector, size_sector, offset_bytes, size_bytes, bounds_ok, is_duplicate) VALUES
               (1,2,2,0,'coach.dff','coach.dff','dff',1,1,2048,2048,1,0),
               (2,2,2,1,'coach.txd','coach.txd','txd',2,1,4096,2048,1,0);",
        )
        .unwrap();
        let d = model_diagnostic(&conn, "coach.dff").unwrap();
        assert!(d.ide.is_none());
        assert_eq!(d.txd_resolution.as_deref(), Some("basename"));
        assert_eq!(d.txd.as_ref().unwrap().chosen.archive_label, "gta3.img");
        let details = crate::assets::explorer::model_details(&conn, "coach.dff").unwrap();
        assert_eq!(details.txd_archive_label.as_deref(), Some("gta3.img"));
        assert_eq!(details.txd_resolution.as_deref(), Some("basename"));
    }

    #[test]
    fn corpus_empty_db_all_zero_and_preview_null() {
        let conn = empty_db();
        let r = corpus_report(&conn).unwrap();
        assert_eq!(r.definitions, 0);
        assert_eq!(r.entries_total, 0);
        assert_eq!(r.col_index_models, 0);
        assert_eq!(r.preview_failures, None, "tidak dikarang");
        assert_eq!(r.batch_size, 500);
    }

    #[test]
    fn corpus_classifies_missing_and_col_states() {
        let conn = empty_db();
        conn.execute_batch(
            "INSERT INTO asset_sources (id, path, kind, label) VALUES
               (1,'C:/data/maps/a.ide','ide','a.ide'),(2,'C:/models/gta3.img','img','gta3.img');
             INSERT INTO scan_runs (id, source_id, kind, status) VALUES
               (1,1,'ide','completed'),(2,2,'img','completed');
             INSERT INTO ide_models (id, scan_id, source_id, file_name, section, line_no, model_id, model_name, txd_name) VALUES
               (1,1,1,'a.ide','objs',3,100,'house','house'),
               (2,1,1,'a.ide','objs',4,101,'gone','gone');
             INSERT INTO img_entries (id, scan_id, source_id, index_no, name, name_lower, extension, offset_sector, size_sector, offset_bytes, size_bytes, bounds_ok, is_duplicate) VALUES
               (1,2,2,0,'house.dff','house.dff','dff',1,1,2048,2048,1,0),
               (2,2,2,1,'bad.dff','bad.dff','dff',2,1,4096,2048,0,0);
             INSERT INTO model_assets (ide_model_id, asset_kind, resolved) VALUES
               (1,'dff',1),(1,'txd',0),(1,'col',1),(2,'dff',0),(2,'txd',0),(2,'col',0);
             INSERT INTO col_models (img_entry_id, source_id, col_entry_name, col_entry_name_lower, model_name, model_name_lower, header_model_id, magic, body_status, offset_in_entry, size_bytes) VALUES
               (1,2,'objs.col','objs.col','house','house',100,'COL3','ok',0,100),
               (1,2,'objs.col','objs.col','weird','weird',102,'COL4','unsupported:COL4',100,100),
               (1,2,'objs.col','objs.col','broken','broken',103,'COL3','malformed:truncated',200,100);
             INSERT INTO conversion_cache (cache_key, source_id, entry_name, status) VALUES
               ('k1',2,'house.dff','ok'),('k2',2,'gone.dff','error');",
        )
        .unwrap();
        let r = corpus_report(&conn).unwrap();
        assert_eq!(r.definitions, 2);
        assert_eq!(r.entries_total, 1, "bounds invalid tidak dihitung valid");
        assert_eq!(r.entries_invalid_bounds, 1);
        assert_eq!(r.col_body_valid, 1);
        assert_eq!(r.col_unsupported, 1);
        assert_eq!(r.col_malformed, 1);
        assert_eq!(r.col_header_only, 0);
        assert_eq!(r.missing_dff, 1);
        assert_eq!(r.missing_txd, 2);
        assert_eq!(r.missing_col, 1);
        assert_eq!(r.definitions_complete, 0);
        assert_eq!(r.conversion_failures, 1);
        assert_eq!(r.missing_dff_sample, vec!["gone".to_string()]);
        // Diagnostic for house: DFF winner present, TXD missing named.
        let d = model_diagnostic(&conn, "house.dff").unwrap();
        assert!(d.dff.is_some());
        assert!(d.missing.iter().any(|m| m.contains("house.txd")), "{:?}", d.missing);
        assert_eq!(d.col.as_ref().unwrap().status, "name+id");
        assert!(d.col.as_ref().unwrap().resolved);
    }

    #[test]
    fn synthetic_benchmark_100_500_1000() {
        let rows = synthetic_benchmark(&[100, 500, 1000]);
        assert_eq!(rows.len(), 3);
        for row in &rows {
            assert!(row.decision_ms >= 0.0);
            assert!(row.decisions_per_second > 0.0, "{row:?}");
        }
        println!("benchmark sintetis: {rows:?}");
    }
}
