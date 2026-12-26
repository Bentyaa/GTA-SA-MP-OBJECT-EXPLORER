//! Read-only queries for the Asset Engine UI.

use rusqlite::types::Value;
use rusqlite::{params, params_from_iter, Connection};

use crate::assets::models::{
    AssetOverview, AssetSource, IdeModelPage, IdeModelQuery, IdeModelRow, ImgEntryPage,
    ImgEntryQuery, ImgEntryRow, ImportLogRow, ScanRun,
};
use crate::error::AppResult;

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 500;

fn escape_like(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

pub fn overview(conn: &Connection) -> AppResult<AssetOverview> {
    let img_sources: i64 = conn.query_row(
        "SELECT COUNT(*) FROM asset_sources WHERE kind = 'img'",
        [],
        |row| row.get(0),
    )?;
    let ide_sources: i64 = conn.query_row(
        "SELECT COUNT(*) FROM asset_sources WHERE kind = 'ide'",
        [],
        |row| row.get(0),
    )?;
    let img_entries: i64 = conn.query_row("SELECT COUNT(*) FROM img_entries", [], |row| row.get(0))?;
    let img_entries_out_of_bounds: i64 = conn.query_row(
        "SELECT COUNT(*) FROM img_entries WHERE bounds_ok = 0",
        [],
        |row| row.get(0),
    )?;
    let img_duplicates: i64 = conn.query_row(
        "SELECT COUNT(*) FROM img_entries WHERE is_duplicate = 1",
        [],
        |row| row.get(0),
    )?;
    let ide_models: i64 = conn.query_row("SELECT COUNT(*) FROM ide_models", [], |row| row.get(0))?;
    let ide_duplicates: i64 = conn.query_row(
        "SELECT COUNT(*) FROM ide_models WHERE is_duplicate = 1",
        [],
        |row| row.get(0),
    )?;

    let asset_counts = |kind: &str| -> AppResult<(i64, i64)> {
        let total: i64 = conn.query_row(
            "SELECT COUNT(*) FROM model_assets WHERE asset_kind = ?1",
            params![kind],
            |row| row.get(0),
        )?;
        let resolved: i64 = conn.query_row(
            "SELECT COUNT(*) FROM model_assets WHERE asset_kind = ?1 AND resolved = 1",
            params![kind],
            |row| row.get(0),
        )?;
        Ok((total, resolved))
    };
    let (dff_total, dff_resolved) = asset_counts("dff")?;
    let (txd_total, txd_resolved) = asset_counts("txd")?;
    let (col_total, col_resolved) = asset_counts("col")?;

    let mut source_stmt = conn.prepare(
        "SELECT id, path, kind, label, first_seen_at, last_scan_at
         FROM asset_sources ORDER BY id DESC",
    )?;
    let sources = source_stmt
        .query_map([], |row| {
            Ok(AssetSource {
                id: row.get(0)?,
                path: row.get(1)?,
                kind: row.get(2)?,
                label: row.get(3)?,
                first_seen_at: row.get(4)?,
                last_scan_at: row.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut scan_stmt = conn.prepare(
        "SELECT r.id, r.source_id, s.path, r.kind, r.status, r.started_at, r.finished_at,
                r.progress, r.entries_seen, r.entries_accepted, r.entries_invalid,
                r.entries_skipped, r.bytes_total, r.duration_ms, r.error
         FROM scan_runs r
         JOIN asset_sources s ON s.id = r.source_id
         ORDER BY r.id DESC LIMIT 40",
    )?;
    let scans = scan_stmt
        .query_map([], |row| {
            Ok(ScanRun {
                id: row.get(0)?,
                source_id: row.get(1)?,
                source_path: row.get(2)?,
                kind: row.get(3)?,
                status: row.get(4)?,
                started_at: row.get(5)?,
                finished_at: row.get(6)?,
                progress: row.get(7)?,
                entries_seen: row.get(8)?,
                entries_accepted: row.get(9)?,
                entries_invalid: row.get(10)?,
                entries_skipped: row.get(11)?,
                bytes_total: row.get(12)?,
                duration_ms: row.get(13)?,
                error: row.get(14)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut log_stmt = conn.prepare(
        "SELECT id, scan_id, level, message, created_at
         FROM import_logs ORDER BY id DESC LIMIT 80",
    )?;
    let logs = log_stmt
        .query_map([], |row| {
            Ok(ImportLogRow {
                id: row.get(0)?,
                scan_id: row.get(1)?,
                level: row.get(2)?,
                message: row.get(3)?,
                created_at: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(AssetOverview {
        img_sources,
        ide_sources,
        img_entries,
        img_entries_out_of_bounds,
        img_duplicates,
        ide_models,
        ide_duplicates,
        dff_total,
        dff_resolved,
        txd_total,
        txd_resolved,
        col_total,
        col_resolved,
        sources,
        scans,
        logs,
    })
}

pub fn list_img_entries(conn: &Connection, query: &ImgEntryQuery) -> AppResult<ImgEntryPage> {
    let limit = query.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let offset = query.offset.unwrap_or(0).max(0);
    let text = query.query.trim().to_string();

    let mut filters: Vec<String> = Vec::new();
    let mut filter_params: Vec<Value> = Vec::new();

    if let Some(source_id) = query.source_id {
        filters.push("source_id = ?".to_string());
        filter_params.push(Value::Integer(source_id));
    }
    if !text.is_empty() {
        filters.push("name_lower LIKE ? ESCAPE '\\'".to_string());
        filter_params.push(Value::Text(format!("%{}%", escape_like(&text.to_ascii_lowercase()))));
    }
    let where_clause = if filters.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", filters.join(" AND "))
    };

    let total: i64 = conn.query_row(
        &format!("SELECT COUNT(*) FROM img_entries{where_clause}"),
        params_from_iter(filter_params.iter()),
        |row| row.get(0),
    )?;

    let mut data_params = filter_params;
    data_params.push(Value::Integer(limit));
    data_params.push(Value::Integer(offset));

    let sql = format!(
        "SELECT id, scan_id, source_id, index_no, name, extension, offset_sector,
                size_sector, offset_bytes, size_bytes, bounds_ok, is_duplicate
         FROM img_entries{where_clause}
         ORDER BY name_lower ASC, id ASC
         LIMIT ? OFFSET ?"
    );
    let mut stmt = conn.prepare(&sql)?;
    let items = stmt
        .query_map(params_from_iter(data_params.iter()), |row| {
            Ok(ImgEntryRow {
                id: row.get(0)?,
                scan_id: row.get(1)?,
                source_id: row.get(2)?,
                index_no: row.get(3)?,
                name: row.get(4)?,
                extension: row.get(5)?,
                offset_sector: row.get(6)?,
                size_sector: row.get(7)?,
                offset_bytes: row.get(8)?,
                size_bytes: row.get(9)?,
                bounds_ok: row.get::<_, i64>(10)? != 0,
                is_duplicate: row.get::<_, i64>(11)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(ImgEntryPage {
        total,
        limit,
        offset,
        query: text,
        items,
    })
}

pub fn list_ide_models(conn: &Connection, query: &IdeModelQuery) -> AppResult<IdeModelPage> {
    let limit = query.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let offset = query.offset.unwrap_or(0).max(0);
    let text = query.query.trim().to_string();

    let mut filters: Vec<String> = Vec::new();
    let mut filter_params: Vec<Value> = Vec::new();

    if let Some(source_id) = query.source_id {
        filters.push("source_id = ?".to_string());
        filter_params.push(Value::Integer(source_id));
    }
    if !text.is_empty() {
        if let Ok(id) = text.parse::<i64>() {
            filters.push("(model_id = ? OR model_name LIKE ? ESCAPE '\\' COLLATE NOCASE)".to_string());
            filter_params.push(Value::Integer(id));
            filter_params.push(Value::Text(format!("%{}%", escape_like(&text))));
        } else {
            filters.push("model_name LIKE ? ESCAPE '\\' COLLATE NOCASE".to_string());
            filter_params.push(Value::Text(format!("%{}%", escape_like(&text))));
        }
    }
    let where_clause = if filters.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", filters.join(" AND "))
    };

    let total: i64 = conn.query_row(
        &format!("SELECT COUNT(*) FROM ide_models{where_clause}"),
        params_from_iter(filter_params.iter()),
        |row| row.get(0),
    )?;

    let mut data_params = filter_params;
    data_params.push(Value::Integer(limit));
    data_params.push(Value::Integer(offset));

    let sql = format!(
        "SELECT m.id, m.scan_id, m.source_id, m.file_name, m.section, m.line_no,
                m.model_id, m.model_name, m.txd_name, m.draw_distance, m.flags, m.extra,
                m.is_duplicate,
                COALESCE(MAX(CASE WHEN a.asset_kind = 'dff' AND a.resolved = 1 THEN 1 ELSE 0 END), 0),
                COALESCE(MAX(CASE WHEN a.asset_kind = 'txd' AND a.resolved = 1 THEN 1 ELSE 0 END), 0),
                COALESCE(MAX(CASE WHEN a.asset_kind = 'col' AND a.resolved = 1 THEN 1 ELSE 0 END), 0)
         FROM ide_models m
         LEFT JOIN model_assets a ON a.ide_model_id = m.id
         {where_clause}
         GROUP BY m.id
         ORDER BY m.model_id ASC, m.id ASC
         LIMIT ? OFFSET ?"
    );
    let mut stmt = conn.prepare(&sql)?;
    let items = stmt
        .query_map(params_from_iter(data_params.iter()), |row| {
            Ok(IdeModelRow {
                id: row.get(0)?,
                scan_id: row.get(1)?,
                source_id: row.get(2)?,
                file_name: row.get(3)?,
                section: row.get(4)?,
                line_no: row.get(5)?,
                model_id: row.get(6)?,
                model_name: row.get(7)?,
                txd_name: row.get(8)?,
                draw_distance: row.get(9)?,
                flags: row.get(10)?,
                extra: row.get(11)?,
                is_duplicate: row.get::<_, i64>(12)? != 0,
                dff_resolved: row.get::<_, i64>(13)? != 0,
                txd_resolved: row.get::<_, i64>(14)? != 0,
                col_resolved: row.get::<_, i64>(15)? != 0,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(IdeModelPage {
        total,
        limit,
        offset,
        query: text,
        items,
    })
}
