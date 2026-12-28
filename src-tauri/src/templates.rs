//! Group templates/prefabs (Phase 10 P10-11 Stage 7).
//!
//! A template is a named, persistent copy of the ONE P10-2 clipboard
//! payload (`gtoe-object-clipboard` v1): full object properties,
//! deep-copied material slots, relative transforms from the anchor,
//! and nested group paths (P10-10). There is deliberately no second
//! template format; the payload JSON is stored verbatim after shape
//! validation, and the frontend re-validates it with
//! `parseClipboardPayload` before inserting. Corrupt payloads are
//! rejected honestly on save and on load, never guessed or repaired.
//!
//! Templates are global (not tied to a scene), survive scene deletion,
//! and rename/delete only ever touch the template row itself.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::scenes::validate_group_path_pub;

pub const TEMPLATE_FORMAT: &str = "gtoe-object-clipboard";
pub const TEMPLATE_VERSION: i64 = 1;
const MAX_TEMPLATE_NAME: usize = 80;
const MAX_TEMPLATE_ITEMS: usize = 5000;
const MAX_PAYLOAD_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupTemplateRow {
    pub id: i64,
    pub name: String,
    /// The P10-2 clipboard payload JSON, verbatim.
    pub payload_json: String,
    pub object_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

fn clean_template_name(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput(
            "nama template tidak boleh kosong".to_string(),
        ));
    }
    if trimmed.chars().count() > MAX_TEMPLATE_NAME {
        return Err(AppError::InvalidInput(format!(
            "nama template maksimal {MAX_TEMPLATE_NAME} karakter"
        )));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(AppError::InvalidInput(
            "nama template tidak boleh memuat karakter kontrol".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

fn finite_number(value: Option<&serde_json::Value>) -> bool {
    value
        .and_then(|v| v.as_f64())
        .map(|n| n.is_finite())
        .unwrap_or(false)
}

/// Validate a payload JSON string as the P10-2 clipboard shape.
/// Returns the item count. Mirrors `parseClipboardPayload` in
/// src/studio/clipboard.ts (material slot contents are validated
/// again in the frontend; here the array shape is required).
pub fn validate_template_payload(payload_json: &str) -> AppResult<i64> {
    if payload_json.len() > MAX_PAYLOAD_BYTES {
        return Err(AppError::InvalidInput(
            "payload template melebihi 8 MB".to_string(),
        ));
    }
    let value: serde_json::Value = serde_json::from_str(payload_json).map_err(|e| {
        AppError::InvalidInput(format!("payload template bukan JSON valid: {e}"))
    })?;
    let obj = value.as_object().ok_or_else(|| {
        AppError::InvalidInput("payload template harus objek JSON".to_string())
    })?;
    if obj.get("format").and_then(|v| v.as_str()) != Some(TEMPLATE_FORMAT)
        || obj.get("version").and_then(|v| v.as_i64()) != Some(TEMPLATE_VERSION)
    {
        return Err(AppError::InvalidInput(format!(
            "payload template harus format {TEMPLATE_FORMAT} v{TEMPLATE_VERSION} (model clipboard P10-2)"
        )));
    }
    let anchor = obj.get("anchor").and_then(|v| v.as_object()).ok_or_else(|| {
        AppError::InvalidInput("payload template tanpa anchor".to_string())
    })?;
    for key in ["x", "y", "z"] {
        if !finite_number(anchor.get(key)) {
            return Err(AppError::InvalidInput(format!(
                "anchor template {key} tidak valid"
            )));
        }
    }
    let items = obj
        .get("items")
        .and_then(|v| v.as_array())
        .filter(|items| !items.is_empty() && items.len() <= MAX_TEMPLATE_ITEMS)
        .ok_or_else(|| {
            AppError::InvalidInput(format!(
                "template harus memuat 1..={MAX_TEMPLATE_ITEMS} objek"
            ))
        })?;
    for (index, item) in items.iter().enumerate() {
        let item = item.as_object().ok_or_else(|| {
            AppError::InvalidInput(format!("objek template #{index} bukan objek"))
        })?;
        for key in [
            "x", "y", "z", "relX", "relY", "relZ", "rx", "ry", "rz", "sx", "sy", "sz",
        ] {
            if !finite_number(item.get(key)) {
                return Err(AppError::InvalidInput(format!(
                    "objek template #{index} field {key} tidak valid"
                )));
            }
        }
        match item.get("entryName").and_then(|v| v.as_str()) {
            Some(name) if !name.is_empty() => {}
            _ => {
                return Err(AppError::InvalidInput(format!(
                    "objek template #{index} tanpa entryName"
                )))
            }
        }
        if item.get("instanceName").and_then(|v| v.as_str()).is_none() {
            return Err(AppError::InvalidInput(format!(
                "objek template #{index} tanpa instanceName"
            )));
        }
        match item.get("modelId") {
            Some(serde_json::Value::Null) => {}
            other if finite_number(other) => {}
            _ => {
                return Err(AppError::InvalidInput(format!(
                    "objek template #{index} modelId tidak valid"
                )))
            }
        }
        if !item
            .get("materials")
            .map(|v| v.is_array())
            .unwrap_or(false)
        {
            return Err(AppError::InvalidInput(format!(
                "objek template #{index} materials harus array"
            )));
        }
        if let Some(group) = item.get("group") {
            let group = group.as_str().ok_or_else(|| {
                AppError::InvalidInput(format!("objek template #{index} group bukan teks"))
            })?;
            validate_group_path_pub(group).map_err(|e| {
                AppError::InvalidInput(format!("objek template #{index} grup tidak valid: {e}"))
            })?;
        }
    }
    Ok(items.len() as i64)
}

fn row_from(
    row: &rusqlite::Row<'_>,
) -> rusqlite::Result<(i64, String, String, i64, String, String)> {
    Ok((
        row.get(0)?,
        row.get(1)?,
        row.get(2)?,
        row.get(3)?,
        row.get(4)?,
        row.get(5)?,
    ))
}

fn checked_row(
    raw: (i64, String, String, i64, String, String),
) -> AppResult<GroupTemplateRow> {
    let (id, name, payload_json, object_count, created_at, updated_at) = raw;
    // A stored payload that no longer validates is reported, never
    // silently dropped or repaired.
    let counted = validate_template_payload(&payload_json).map_err(|e| {
        AppError::InvalidInput(format!("template \"{name}\" rusak di database: {e}"))
    })?;
    if counted != object_count {
        return Err(AppError::InvalidInput(format!(
            "template \"{name}\" rusak di database: object_count {object_count} != isi {counted}"
        )));
    }
    Ok(GroupTemplateRow {
        id,
        name,
        payload_json,
        object_count,
        created_at,
        updated_at,
    })
}

const SELECT_COLS: &str =
    "SELECT id, name, payload_json, object_count, created_at, updated_at FROM group_templates";

pub fn list_templates(conn: &Connection) -> AppResult<Vec<GroupTemplateRow>> {
    let mut stmt = conn.prepare(&format!("{SELECT_COLS} ORDER BY name COLLATE NOCASE, id"))?;
    let rows = stmt
        .query_map([], row_from)?
        .collect::<Result<Vec<_>, _>>()?;
    rows.into_iter().map(checked_row).collect()
}

fn load_template(conn: &Connection, id: i64) -> AppResult<GroupTemplateRow> {
    let raw = conn
        .query_row(&format!("{SELECT_COLS} WHERE id = ?1"), params![id], row_from)
        .optional()?
        .ok_or_else(|| AppError::InvalidInput(format!("template {id} tidak ditemukan")))?;
    checked_row(raw)
}

fn name_taken(conn: &Connection, name: &str, except_id: Option<i64>) -> AppResult<bool> {
    let found: Option<i64> = conn
        .query_row(
            "SELECT id FROM group_templates WHERE name = ?1 COLLATE NOCASE",
            params![name],
            |row| row.get(0),
        )
        .optional()?;
    Ok(match (found, except_id) {
        (Some(id), Some(except)) => id != except,
        (Some(_), None) => true,
        (None, _) => false,
    })
}

/// Save a new template. Duplicate names (case-insensitive) are
/// rejected; an existing template is never silently overwritten.
pub fn save_template(
    conn: &Connection,
    name: &str,
    payload_json: &str,
) -> AppResult<GroupTemplateRow> {
    let name = clean_template_name(name)?;
    let object_count = validate_template_payload(payload_json)?;
    if name_taken(conn, &name, None)? {
        return Err(AppError::InvalidInput(format!(
            "template bernama \"{name}\" sudah ada — pilih nama lain atau hapus yang lama"
        )));
    }
    conn.execute(
        "INSERT INTO group_templates (name, payload_json, object_count) VALUES (?1, ?2, ?3)",
        params![name, payload_json, object_count],
    )?;
    load_template(conn, conn.last_insert_rowid())
}

pub fn rename_template(
    conn: &Connection,
    id: i64,
    name: &str,
) -> AppResult<GroupTemplateRow> {
    let name = clean_template_name(name)?;
    // Existence first so a missing id is an honest error.
    let _ = load_template(conn, id)?;
    if name_taken(conn, &name, Some(id))? {
        return Err(AppError::InvalidInput(format!(
            "template bernama \"{name}\" sudah ada"
        )));
    }
    conn.execute(
        "UPDATE group_templates
         SET name = ?1, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
         WHERE id = ?2",
        params![name, id],
    )?;
    load_template(conn, id)
}

/// Delete only the template row itself; scenes are never touched.
pub fn delete_template(conn: &Connection, id: i64) -> AppResult<i64> {
    let changed = conn.execute("DELETE FROM group_templates WHERE id = ?1", params![id])?;
    if changed == 0 {
        return Err(AppError::InvalidInput(format!(
            "template {id} tidak ditemukan"
        )));
    }
    Ok(changed as i64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;

    fn conn() -> Connection {
        let mut conn = Connection::open_in_memory().expect("open");
        migrations::apply(&mut conn).expect("migrate");
        conn
    }

    fn payload() -> String {
        serde_json::json!({
            "format": "gtoe-object-clipboard",
            "version": 1,
            "anchor": { "x": 10.0, "y": 20.0, "z": 5.0 },
            "items": [
                {
                    "instanceName": "Gate A", "entryName": "bar_gatebar01.dff",
                    "modelId": 966, "modelName": "bar_gatebar01",
                    "x": 9.0, "y": 20.0, "z": 5.0,
                    "relX": -1.0, "relY": 0.0, "relZ": 0.0,
                    "rx": 0.0, "ry": 0.0, "rz": 90.0,
                    "sx": 1.0, "sy": 1.0, "sz": 1.0,
                    "visible": true,
                    "group": "Rumah\u{1f}Dapur",
                    "materials": []
                },
                {
                    "instanceName": "Gate B", "entryName": "bar_gatebar01.dff",
                    "modelId": null, "modelName": "",
                    "x": 11.0, "y": 20.0, "z": 5.0,
                    "relX": 1.0, "relY": 0.0, "relZ": 0.0,
                    "rx": 0.0, "ry": 0.0, "rz": 270.0,
                    "sx": 1.0, "sy": 1.0, "sz": 1.0,
                    "visible": false, "group": "",
                    "materials": [{ "slot": 0 }]
                }
            ]
        })
        .to_string()
    }

    #[test]
    fn save_list_rename_delete_roundtrip() {
        let conn = conn();
        assert!(list_templates(&conn).expect("empty").is_empty());
        let saved = save_template(&conn, "  Gerbang Rumah  ", &payload()).expect("save");
        assert_eq!(saved.name, "Gerbang Rumah");
        assert_eq!(saved.object_count, 2);
        assert_eq!(saved.payload_json, payload(), "payload stored verbatim");
        let listed = list_templates(&conn).expect("list");
        assert_eq!(listed, vec![saved.clone()]);
        let renamed = rename_template(&conn, saved.id, "Gerbang Baru").expect("rename");
        assert_eq!(renamed.name, "Gerbang Baru");
        assert_eq!(renamed.payload_json, payload());
        assert_eq!(delete_template(&conn, saved.id).expect("delete"), 1);
        assert!(list_templates(&conn).expect("empty again").is_empty());
        assert!(delete_template(&conn, saved.id).is_err(), "second delete honest");
    }

    #[test]
    fn duplicate_name_rejected_case_insensitive_no_overwrite() {
        let conn = conn();
        let first = save_template(&conn, "Gerbang", &payload()).expect("first");
        assert!(save_template(&conn, "gerbang", &payload()).is_err());
        let listed = list_templates(&conn).expect("list");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, first.id);
        // Rename onto another template's name is rejected too.
        let other = save_template(&conn, "Lain", &payload()).expect("other");
        assert!(rename_template(&conn, other.id, "GERBANG").is_err());
        // Renaming to its own name (different case) is allowed.
        assert!(rename_template(&conn, first.id, "GERBANG").is_ok());
    }

    #[test]
    fn corrupt_payloads_rejected_honestly() {
        let conn = conn();
        for bad in [
            "bukan json",
            "{}",
            r#"{"format":"lain","version":1,"anchor":{"x":0,"y":0,"z":0},"items":[{}]}"#,
            r#"{"format":"gtoe-object-clipboard","version":2,"anchor":{"x":0,"y":0,"z":0},"items":[{}]}"#,
            r#"{"format":"gtoe-object-clipboard","version":1,"anchor":{"x":0,"y":0,"z":0},"items":[]}"#,
        ] {
            assert!(save_template(&conn, "Rusak", bad).is_err(), "rejects {bad}");
        }
        // Item-level corruption: missing numeric, empty entryName,
        // invalid nested group path (empty segment).
        let mut value: serde_json::Value = serde_json::from_str(&payload()).unwrap();
        value["items"][0]["x"] = serde_json::json!("bukan angka");
        assert!(save_template(&conn, "Rusak", &value.to_string()).is_err());
        let mut value: serde_json::Value = serde_json::from_str(&payload()).unwrap();
        value["items"][0]["entryName"] = serde_json::json!("");
        assert!(save_template(&conn, "Rusak", &value.to_string()).is_err());
        let mut value: serde_json::Value = serde_json::from_str(&payload()).unwrap();
        value["items"][0]["group"] = serde_json::json!("Rumah\u{1f}\u{1f}Dapur");
        assert!(save_template(&conn, "Rusak", &value.to_string()).is_err());
        assert!(list_templates(&conn).expect("still empty").is_empty());
        // Empty/overlong names rejected.
        assert!(save_template(&conn, "   ", &payload()).is_err());
        assert!(save_template(&conn, &"a".repeat(81), &payload()).is_err());
    }

    #[test]
    fn corrupt_stored_row_reported_on_list() {
        let conn = conn();
        conn.execute(
            "INSERT INTO group_templates (name, payload_json, object_count)
             VALUES ('Rusak', '{}', 1)",
            [],
        )
        .unwrap();
        let err = list_templates(&conn).expect_err("corrupt row must surface");
        assert!(err.to_string().contains("rusak"), "{err}");
    }
}
