//! Transactional persistence for IMG scans and IDE imports.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use rusqlite::{params, Connection, OptionalExtension};

use crate::assets::img;
use crate::assets::ide;
use crate::assets::models::{IdeImportSummary, ImgImportSummary};
use crate::error::AppResult;

const KIND_IMG: &str = "img";
const KIND_IDE: &str = "ide";

fn file_label(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

/// Inserts or reuses an `asset_sources` row for the given path + kind.
pub fn ensure_source(conn: &Connection, path: &Path, kind: &str, label: &str) -> AppResult<i64> {
    let path_text = path.to_string_lossy().to_string();
    conn.execute(
        "INSERT INTO asset_sources (path, kind, label) VALUES (?1, ?2, ?3)
         ON CONFLICT(path) DO UPDATE SET kind = excluded.kind, label = excluded.label",
        params![path_text, kind, label],
    )?;
    let id: i64 = conn.query_row(
        "SELECT id FROM asset_sources WHERE path = ?1",
        params![path_text],
        |row| row.get(0),
    )?;
    Ok(id)
}

fn create_run(conn: &Connection, source_id: i64, kind: &str, status: &str) -> AppResult<i64> {
    conn.execute(
        "INSERT INTO scan_runs (source_id, kind, status) VALUES (?1, ?2, ?3)",
        params![source_id, kind, status],
    )?;
    Ok(conn.last_insert_rowid())
}

fn write_log(conn: &Connection, scan_id: Option<i64>, level: &str, message: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO import_logs (scan_id, level, message) VALUES (?1, ?2, ?3)",
        params![scan_id, level, message],
    )?;
    Ok(())
}

/// Marks scan runs left in `running` state (e.g. the app was closed mid-scan)
/// as `failed`, so the UI never shows a stuck in-progress import.
pub fn fail_stale_runs(conn: &Connection) -> AppResult<usize> {
    let updated = conn.execute(
        "UPDATE scan_runs
         SET status = 'failed',
             finished_at = datetime('now'),
             error = 'interrupted before completion'
         WHERE status = 'running'",
        [],
    )?;
    Ok(updated)
}

fn finish_run(
    conn: &Connection,
    scan_id: i64,
    status: &str,
    seen: i64,
    accepted: i64,
    invalid: i64,
    skipped: i64,
    bytes_total: i64,
    duration_ms: i64,
    error: &str,
) -> AppResult<()> {
    conn.execute(
        "UPDATE scan_runs
         SET status = ?2, finished_at = datetime('now'), progress = 1.0,
             entries_seen = ?3, entries_accepted = ?4, entries_invalid = ?5,
             entries_skipped = ?6, bytes_total = ?7, duration_ms = ?8, error = ?9
         WHERE id = ?1",
        params![
            scan_id,
            status,
            seen,
            accepted,
            invalid,
            skipped,
            bytes_total,
            duration_ms,
            error
        ],
    )?;
    Ok(())
}

/// Scans an IMG archive and stores its directory in SQLite.
///
/// The archive is opened read-only. Entries from a previous scan of the same
/// archive are replaced inside the same transaction (resume/retry semantics),
/// so re-running an import never duplicates rows. On cancellation the partial
/// result is committed with status `cancelled`.
pub fn import_img(
    conn: &mut Connection,
    path: &Path,
    cancel: &AtomicBool,
) -> AppResult<ImgImportSummary> {
    let started = Instant::now();
    let label = file_label(path);
    let path_text = path.to_string_lossy().to_string();
    let source_id = ensure_source(conn, path, KIND_IMG, &label)?;

    // Validate the header before opening a transaction so a corrupt archive
    // still gets a recorded `failed` run instead of an empty success.
    let header = match img::read_header(path) {
        Ok(header) => header,
        Err(err) => {
            let scan_id = create_run(conn, source_id, KIND_IMG, "running")?;
            let duration = started.elapsed().as_millis() as i64;
            finish_run(conn, scan_id, "failed", 0, 0, 0, 0, 0, duration, &err.to_string())?;
            write_log(conn, Some(scan_id), "error", &err.to_string())?;
            return Err(err);
        }
    };
    // Declared entry count drives live progress; clamp to at least 1 to avoid
    // dividing by zero on a malformed (but still readable) header.
    let declared = header.declared_entries.max(1) as f64;

    let tx = conn.transaction()?;
    let scan_id = create_run(&tx, source_id, KIND_IMG, "running")?;
    write_log(&tx, Some(scan_id), "info", &format!("scan started: {path_text}"))?;

    // Replace semantics: drop rows from earlier scans of this archive.
    tx.execute("DELETE FROM img_entries WHERE source_id = ?1", params![source_id])?;

    let mut insert = tx.prepare(
        "INSERT INTO img_entries
         (scan_id, source_id, index_no, name, name_lower, extension,
          offset_sector, size_sector, offset_bytes, size_bytes, bounds_ok, is_duplicate)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
    )?;

    let mut accepted: i64 = 0;

    let scan_result = img::scan_with(path, cancel, |entry| {
        insert.execute(params![
            scan_id,
            source_id,
            entry.index as i64,
            entry.name,
            entry.name_lower,
            entry.extension,
            entry.offset_sector as i64,
            entry.size_sector as i64,
            entry.offset_bytes as i64,
            entry.size_bytes as i64,
            entry.bounds_ok as i64,
            entry.is_duplicate as i64,
        ])?;
        accepted += 1;
        // Live progress: flushed every 512 entries inside the same transaction
        // so an interrupted scan still reports how far it got.
        if accepted % 512 == 0 {
            let progress = ((entry.index as f64 + 1.0) / declared).min(1.0);
            tx.execute(
                "UPDATE scan_runs SET progress = ?2, entries_seen = ?3, entries_accepted = ?4 WHERE id = ?1",
                params![scan_id, progress, (entry.index as i64) + 1, accepted],
            )?;
        }
        Ok(())
    });
    drop(insert);

    let summary = match scan_result {
        Ok(summary) => summary,
        Err(err) => {
            drop(tx);
            let duration = started.elapsed().as_millis() as i64;
            finish_run(conn, scan_id, "failed", 0, 0, 0, 0, 0, duration, &err.to_string())?;
            write_log(conn, Some(scan_id), "error", &err.to_string())?;
            return Err(err);
        }
    };

    let status = if summary.cancelled {
        "cancelled"
    } else if summary.entries_emitted == 0 && summary.entries_scanned == 0 {
        "failed"
    } else {
        "completed"
    };

    // Phase 6 P6-2: header-index the COL entries of this scan inside the
    // same transaction, so the index can never point at entries that were
    // rolled back. Cancelled/failed scans are not indexed (their entries
    // are partial); backfill covers archives scanned before P6-2.
    let mut warnings = summary.warnings.clone();
    let mut col_models_indexed: i64 = 0;
    if status == "completed" {
        let (indexed, index_warnings) =
            crate::col_index::index_scan_col_entries(&tx, path, source_id, scan_id)?;
        col_models_indexed = indexed;
        for warning in &index_warnings {
            write_log(&tx, Some(scan_id), "warn", warning)?;
        }
        warnings.extend(index_warnings);
        if col_models_indexed > 0 {
            write_log(
                &tx,
                Some(scan_id),
                "info",
                &format!("indeks COL: {col_models_indexed} model terindeks dari entry .col arsip ini"),
            )?;
        }
    }

    for warning in &summary.warnings {
        write_log(&tx, Some(scan_id), "warn", warning)?;
    }
    if summary.duplicates > 0 {
        write_log(
            &tx,
            Some(scan_id),
            "warn",
            &format!("{} duplicate name(s) detected in directory", summary.duplicates),
        )?;
    }
    if summary.out_of_bounds > 0 {
        write_log(
            &tx,
            Some(scan_id),
            "warn",
            &format!("{} entry payload(s) point outside the archive", summary.out_of_bounds),
        )?;
    }

    let duration = started.elapsed().as_millis() as i64;
    finish_run(
        &tx,
        scan_id,
        status,
        summary.entries_scanned as i64,
        accepted,
        summary.out_of_bounds as i64,
        summary.entries_skipped as i64,
        summary.file_bytes as i64,
        duration,
        "",
    )?;
    tx.execute(
        "UPDATE asset_sources SET last_scan_at = datetime('now') WHERE id = ?1",
        params![source_id],
    )?;
    write_log(
        &tx,
        Some(scan_id),
        "info",
        &format!(
            "scan {status}: {} entries, {accepted} stored, {} skipped, {} out of bounds",
            summary.entries_scanned, summary.entries_skipped, summary.out_of_bounds
        ),
    )?;
    tx.commit()?;

    // Phase 6 P6-1: relations were frozen against the previous archive set,
    // so coverage is stale until IDE files are re-imported after this scan
    // (the ordered batch clears the marker).
    crate::img_discovery::mark_coverage_stale(
        conn,
        "arsip IMG di-scan setelah impor IDE terakhir; coverage perlu dihitung ulang",
    );

    Ok(ImgImportSummary {
        scan_id,
        source_id,
        path: path_text,
        status: status.to_string(),
        entries_seen: summary.entries_scanned as i64,
        entries_accepted: accepted,
        entries_skipped: summary.entries_skipped as i64,
        duplicates: summary.duplicates as i64,
        out_of_bounds: summary.out_of_bounds as i64,
        col_models_indexed,
        bytes_total: summary.file_bytes as i64,
        duration_ms: duration,
        warnings,
    })
}

/// One lookup hit: the P6-3 resolver-winning entry plus its recorded
/// decision (losers named in provenance, never hidden).
struct LookupHit {
    entry_id: i64,
    entry_name: String,
    archive_path: String,
    archive_label: String,
    decision_reason: Option<String>,
}

impl LookupHit {
    fn provenance(&self) -> String {
        match &self.decision_reason {
            Some(reason) => format!(
                "{} di {} ({}); bentrok nama antar-arsip diputuskan resolver P6-3: {}",
                self.entry_name, self.archive_label, self.archive_path, reason
            ),
            None => format!(
                "{} di {} ({})",
                self.entry_name, self.archive_label, self.archive_path
            ),
        }
    }
}

/// Builds a name_lower -> winning entry lookup with the one P6-3
/// resolver precedence (gta.dat archive discovery order, then stable
/// archive path + entry index). Baseline: first row returned won
/// (`or_insert` without ORDER BY), so the winner was non-deterministic
/// and could differ from the runtime read path.
fn img_name_lookup(
    conn: &Connection,
    ctx: &crate::resolver::ResolverContext,
) -> AppResult<HashMap<String, LookupHit>> {
    let decisions = crate::resolver::entry_decisions_by_name(conn, ctx)?;
    let mut map = HashMap::new();
    for (name, decision) in decisions {
        map.insert(
            name,
            LookupHit {
                entry_id: decision.chosen.entry_id,
                entry_name: decision.chosen.entry_name.clone(),
                archive_path: decision.chosen.archive_path.clone(),
                archive_label: decision.chosen.archive_label.clone(),
                decision_reason: if decision.losers.is_empty() {
                    None
                } else {
                    Some(decision.reason.clone())
                },
            },
        );
    }
    Ok(map)
}

/// Parses an IDE file and stores model metadata plus DFF/TXD/COL relations.
///
/// Relations are only created for the names the IDE declares; a DFF with no
/// matching IDE model is never given a Model ID.
pub fn import_ide(
    conn: &mut Connection,
    path: &Path,
    cancel: &AtomicBool,
) -> AppResult<IdeImportSummary> {
    let started = Instant::now();
    let label = file_label(path);
    let path_text = path.to_string_lossy().to_string();
    let source_id = ensure_source(conn, path, KIND_IDE, &label)?;

    let parsed = match ide::parse_file(path) {
        Ok(parsed) => parsed,
        Err(err) => {
            let scan_id = create_run(conn, source_id, KIND_IDE, "running")?;
            let duration = started.elapsed().as_millis() as i64;
            finish_run(conn, scan_id, "failed", 0, 0, 0, 0, 0, duration, &err.to_string())?;
            write_log(conn, Some(scan_id), "error", &err.to_string())?;
            return Err(err);
        }
    };

    if cancel.load(Ordering::Relaxed) {
        let scan_id = create_run(conn, source_id, KIND_IDE, "running")?;
        let duration = started.elapsed().as_millis() as i64;
        finish_run(conn, scan_id, "cancelled", 0, 0, 0, 0, 0, duration, "")?;
        write_log(conn, Some(scan_id), "warn", "import cancelled before parsing")?;
        return Ok(IdeImportSummary {
            scan_id,
            source_id,
            path: path_text,
            status: "cancelled".to_string(),
            lines_total: 0,
            models_imported: 0,
            invalid_lines: 0,
            duplicate_model_ids: 0,
            dff_linked: 0,
            txd_linked: 0,
            col_linked: 0,
            col_conflicts: 0,
            col_unsupported: 0,
            col_not_in_index: 0,
            duration_ms: duration,
            warnings: vec![],
        });
    }

    let tx = conn.transaction()?;
    let scan_id = create_run(&tx, source_id, KIND_IDE, "running")?;
    write_log(&tx, Some(scan_id), "info", &format!("import started: {path_text}"))?;

    // Replace semantics; model_assets rows cascade with ide_models.
    tx.execute("DELETE FROM ide_models WHERE source_id = ?1", params![source_id])?;

    // P6-3: one resolver context for entry precedence, COL archive
    // precedence and the category/discovery evidence recorded per row.
    let resolver_ctx = crate::resolver::ResolverContext::load(&tx)?;
    let lookup = img_name_lookup(&tx, &resolver_ctx)?;
    // Phase 6 P6-2: COL relations resolve from the persisted header index
    // name-first (P6-3), not from a `<model>.col` entry-name guess.
    let col_lookup = crate::col_index::ColIndexLookup::load_with_context(&tx, &resolver_ctx)?;
    let (import_category, _category_source, import_order) =
        resolver_ctx.ide_evidence(&path_text, "", None);
    let import_category = if import_category == crate::resolver::CATEGORY_UNKNOWN {
        String::new()
    } else {
        import_category
    };
    let mut models_imported: i64 = 0;
    let mut dff_linked: i64 = 0;
    let mut txd_linked: i64 = 0;
    let mut col_linked: i64 = 0;
    let mut col_conflicts: i64 = 0;
    let mut col_unsupported: i64 = 0;
    let mut col_not_in_index: i64 = 0;
    let mut cancelled = false;

    {
        let mut insert_model = tx.prepare(
            "INSERT INTO ide_models
             (scan_id, source_id, file_name, section, line_no, model_id, model_name,
              txd_name, draw_distance, flags, extra, is_duplicate, category, discovery_order)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        )?;
        let mut insert_asset = tx.prepare(
            "INSERT INTO model_assets
                 (ide_model_id, asset_kind, img_entry_id, img_entry_name, resolved,
                  resolution, provenance, col_model_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        )?;

        for model in &parsed.models {
            if cancel.load(Ordering::Relaxed) {
                cancelled = true;
                break;
            }
            insert_model.execute(params![
                scan_id,
                source_id,
                label,
                model.section,
                model.line_no as i64,
                model.model_id,
                model.model_name,
                model.txd_name,
                model.draw_distance,
                model.flags,
                model.extra,
                model.is_duplicate as i64,
                import_category,
                import_order,
            ])?;
            let row_id = tx.last_insert_rowid();
            models_imported += 1;

            let dff_key = format!("{}.dff", model.model_name.to_ascii_lowercase());
            let txd_key = format!("{}.txd", model.txd_name.to_ascii_lowercase());
            let col_key = format!("{}.col", model.model_name.to_ascii_lowercase());

            // DFF: by entry name, as before; provenance now recorded.
            let dff = lookup.get(&dff_key);
            if dff.is_some() {
                dff_linked += 1;
            }
            insert_asset.execute(params![
                row_id,
                "dff",
                dff.map(|h| h.entry_id),
                dff_key,
                dff.is_some() as i64,
                if dff.is_some() { "name" } else { "name-unresolved" },
                match dff {
                    Some(hit) => hit.provenance(),
                    None => "tidak ada entry DFF senama model di arsip ter-scan".to_string(),
                },
                Option::<i64>::None,
            ])?;

            // TXD: frozen relation keeps the Phase 5 IDE-name tier only, so
            // txd_linked does not change silently. The basename/content
            // tiers are resolved and recorded at runtime in ModelDetails;
            // when a same-basename TXD exists it is noted here for audit.
            let txd = lookup.get(&txd_key);
            if txd.is_some() {
                txd_linked += 1;
            }
            let basename_key = format!("{}.txd", model.model_name.to_ascii_lowercase());
            let txd_provenance = match txd {
                Some(hit) => format!("tingkat ide: {}", hit.provenance()),
                None => match lookup.get(&basename_key) {
                    Some(hit) if basename_key != txd_key => format!(
                        "tingkat ide tidak ketemu ({}); entry basename {} ada di {} \
                         (tingkat basename hanya dicatat, tidak dihitung resolved di relasi)",
                        txd_key, hit.entry_name, hit.archive_label
                    ),
                    _ => format!(
                        "tingkat ide tidak ketemu ({txd_key}) di arsip ter-scan"
                    ),
                },
            };
            insert_asset.execute(params![
                row_id,
                "txd",
                txd.map(|h| h.entry_id),
                txd_key,
                txd.is_some() as i64,
                if txd.is_some() { "ide" } else { "ide-unresolved" },
                txd_provenance,
                Option::<i64>::None,
            ])?;

            // COL: from the header index, name-first (P6-3). Header
            // discrepancies are counted and recorded, not unresolved.
            let col_res = col_lookup.resolve(&model.model_name, model.model_id);
            if col_res.has_discrepancy() {
                col_conflicts += 1;
            }
            match col_res.status.as_str() {
                "not-in-index" => col_not_in_index += 1,
                s if s.starts_with("unsupported") => col_unsupported += 1,
                _ => {}
            }
            if col_res.resolved {
                col_linked += 1;
            }
            let (col_entry_id, col_entry_name, col_model_id) =
                match (&col_res.chosen, &col_res.sibling_entry) {
                    (Some(c), _) => (
                        Some(c.img_entry_id),
                        c.col_entry_name.clone(),
                        Some(c.col_model_id),
                    ),
                    (None, Some((entry_id, entry_name, _label))) => {
                        (Some(*entry_id), entry_name.clone(), None)
                    }
                    (None, None) => (None, col_key, None),
                };
            insert_asset.execute(params![
                row_id,
                "col",
                col_entry_id,
                col_entry_name,
                col_res.resolved as i64,
                col_res.status,
                col_res.provenance,
                col_model_id,
            ])?;
        }
    }

    for error in &parsed.errors {
        write_log(
            &tx,
            Some(scan_id),
            "warn",
            &format!(
                "line {} (section '{}'): {} — {}",
                error.line_no, error.section, error.reason, error.raw
            ),
        )?;
    }
    for warning in &parsed.warnings {
        write_log(&tx, Some(scan_id), "warn", warning)?;
    }
    if parsed.duplicate_model_ids > 0 {
        write_log(
            &tx,
            Some(scan_id),
            "warn",
            &format!("{} duplicate Model ID(s) in file", parsed.duplicate_model_ids),
        )?;
    }

    let status = if cancelled { "cancelled" } else { "completed" };
    let duration = started.elapsed().as_millis() as i64;
    finish_run(
        &tx,
        scan_id,
        status,
        parsed.lines_total as i64,
        models_imported,
        parsed.errors.len() as i64,
        parsed.lines_skipped as i64,
        0,
        duration,
        "",
    )?;
    tx.execute(
        "UPDATE asset_sources SET last_scan_at = datetime('now') WHERE id = ?1",
        params![source_id],
    )?;
    write_log(
        &tx,
        Some(scan_id),
        "info",
        &format!(
            "import {status}: {models_imported} models, {} invalid lines, dff={dff_linked} txd={txd_linked} col={col_linked} col_conflict={col_conflicts} col_unsupported={col_unsupported} col_not_in_index={col_not_in_index}",
            parsed.errors.len()
        ),
    )?;
    tx.commit()?;

    Ok(IdeImportSummary {
        scan_id,
        source_id,
        path: path_text,
        status: status.to_string(),
        lines_total: parsed.lines_total as i64,
        models_imported,
        invalid_lines: parsed.errors.len() as i64,
        duplicate_model_ids: parsed.duplicate_model_ids as i64,
        dff_linked,
        txd_linked,
        col_linked,
        col_conflicts,
        col_unsupported,
        col_not_in_index,
        duration_ms: duration,
        warnings: parsed
            .warnings
            .into_iter()
            .chain(parsed.errors.iter().map(|e| format!("line {}: {}", e.line_no, e.reason)))
            .collect(),
    })
}

/// Returns the newest IMG scan id for a source, if any (used by tests / UI).
pub fn latest_scan_id(conn: &Connection, source_id: i64) -> AppResult<Option<i64>> {
    let id: Option<i64> = conn
        .query_row(
            "SELECT id FROM scan_runs WHERE source_id = ?1 ORDER BY id DESC LIMIT 1",
            params![source_id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(id)
}

