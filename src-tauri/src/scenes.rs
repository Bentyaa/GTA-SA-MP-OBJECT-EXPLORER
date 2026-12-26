//! Phase 4: Mapping Studio scene persistence (SQLite).
//!
//! A scene is one `scenes` row plus N `scene_objects` rows. Objects reference
//! the source asset (`entry_name`, `model_id`, `model_name`) and store their
//! transform in GTA/SA-MP coordinates (X/Y/Z + rx/ry/rz degrees, ZXY order).
//! No GLB bytes are stored here: the conversion cache owns the geometry.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const MAX_NAME: usize = 120;
const MAX_OBJECTS: usize = 10_000;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneSummary {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub object_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

/// One placed object. Field names mirror `SceneItem` in the frontend.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneObjectRow {
    pub instance_id: String,
    #[serde(default)]
    pub instance_name: String,
    pub entry_name: String,
    #[serde(default)]
    pub model_id: Option<i64>,
    #[serde(default)]
    pub model_name: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub z: f64,
    #[serde(default)]
    pub rx: f64,
    #[serde(default)]
    pub ry: f64,
    #[serde(default)]
    pub rz: f64,
    #[serde(default = "one")]
    pub sx: f64,
    #[serde(default = "one")]
    pub sy: f64,
    #[serde(default = "one")]
    pub sz: f64,
    #[serde(default = "yes")]
    pub visible: bool,
    #[serde(default)]
    pub group_name: String,
}

fn one() -> f64 {
    1.0
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneDetail {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub object_count: i64,
    pub created_at: String,
    pub updated_at: String,
    pub objects: Vec<SceneObjectRow>,
}

fn clean_name(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("nama scene tidak boleh kosong".to_string()));
    }
    if trimmed.chars().count() > MAX_NAME {
        return Err(AppError::InvalidInput(format!(
            "nama scene maksimal {MAX_NAME} karakter"
        )));
    }
    Ok(trimmed.to_string())
}

fn summary_for(conn: &Connection, id: i64) -> AppResult<SceneSummary> {
    conn.query_row(
        "SELECT s.id, s.name, s.description,
                (SELECT COUNT(*) FROM scene_objects o WHERE o.scene_id = s.id),
                s.created_at, s.updated_at
         FROM scenes s WHERE s.id = ?1",
        params![id],
        |r| {
            Ok(SceneSummary {
                id: r.get(0)?,
                name: r.get(1)?,
                description: r.get(2)?,
                object_count: r.get(3)?,
                created_at: r.get(4)?,
                updated_at: r.get(5)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| AppError::InvalidInput(format!("scene #{id} tidak ditemukan")))
}

/// All scenes, newest change first.
pub fn list(conn: &Connection) -> AppResult<Vec<SceneSummary>> {
    let mut stmt = conn.prepare(
        "SELECT s.id, s.name, s.description,
                (SELECT COUNT(*) FROM scene_objects o WHERE o.scene_id = s.id),
                s.created_at, s.updated_at
         FROM scenes s
         ORDER BY s.updated_at DESC, s.id DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(SceneSummary {
            id: r.get(0)?,
            name: r.get(1)?,
            description: r.get(2)?,
            object_count: r.get(3)?,
            created_at: r.get(4)?,
            updated_at: r.get(5)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

/// Creates an empty scene.
pub fn create(conn: &Connection, name: &str, description: &str) -> AppResult<SceneSummary> {
    let name = clean_name(name)?;
    conn.execute(
        "INSERT INTO scenes (name, description) VALUES (?1, ?2)",
        params![name, description.trim()],
    )?;
    summary_for(conn, conn.last_insert_rowid())
}

/// Loads a scene with every object ordered as saved.
pub fn load(conn: &Connection, id: i64) -> AppResult<SceneDetail> {
    let summary = summary_for(conn, id)?;
    let mut stmt = conn.prepare(
        "SELECT instance_id, instance_name, entry_name, model_id, model_name,
                x, y, z, rx, ry, rz, sx, sy, sz, visible, group_name
         FROM scene_objects
         WHERE scene_id = ?1
         ORDER BY sort_order ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![id], |r| {
        Ok(SceneObjectRow {
            instance_id: r.get(0)?,
            instance_name: r.get(1)?,
            entry_name: r.get(2)?,
            model_id: r.get(3)?,
            model_name: r.get(4)?,
            x: r.get(5)?,
            y: r.get(6)?,
            z: r.get(7)?,
            rx: r.get(8)?,
            ry: r.get(9)?,
            rz: r.get(10)?,
            sx: r.get(11)?,
            sy: r.get(12)?,
            sz: r.get(13)?,
            visible: r.get::<_, i64>(14)? != 0,
            group_name: r.get(15)?,
        })
    })?;
    let mut objects = Vec::new();
    for row in rows {
        objects.push(row?);
    }
    Ok(SceneDetail {
        id: summary.id,
        name: summary.name,
        description: summary.description,
        object_count: summary.object_count,
        created_at: summary.created_at,
        updated_at: summary.updated_at,
        objects,
    })
}

fn validate_object(o: &SceneObjectRow) -> AppResult<()> {
    if o.instance_id.trim().is_empty() {
        return Err(AppError::InvalidInput(
            "instanceId objek tidak boleh kosong".to_string(),
        ));
    }
    if o.entry_name.trim().is_empty() {
        return Err(AppError::InvalidInput(format!(
            "objek '{}' tidak punya entry_name",
            o.instance_id
        )));
    }
    let finite = [
        o.x, o.y, o.z, o.rx, o.ry, o.rz, o.sx, o.sy, o.sz,
    ]
    .iter()
    .all(|v| v.is_finite());
    if !finite {
        return Err(AppError::InvalidInput(format!(
            "objek '{}' punya nilai transform non-finite",
            o.instance_name
        )));
    }
    if o.sx == 0.0 || o.sy == 0.0 || o.sz == 0.0 {
        return Err(AppError::InvalidInput(format!(
            "objek '{}' punya skala 0",
            o.instance_name
        )));
    }
    if let Some(id) = o.model_id {
        if id < 0 {
            return Err(AppError::InvalidInput(format!(
                "objek '{}' punya Model ID negatif",
                o.instance_name
            )));
        }
    }
    Ok(())
}

/// Replaces the scene's objects inside one transaction and bumps `updated_at`.
pub fn save(conn: &Connection, id: i64, objects: &[SceneObjectRow]) -> AppResult<SceneSummary> {
    if objects.len() > MAX_OBJECTS {
        return Err(AppError::InvalidInput(format!(
            "scene melebihi batas {MAX_OBJECTS} objek"
        )));
    }
    summary_for(conn, id)?;

    let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    for o in objects {
        validate_object(o)?;
        if !seen.insert(o.instance_id.as_str()) {
            return Err(AppError::InvalidInput(format!(
                "instanceId duplikat '{}'",
                o.instance_id
            )));
        }
    }

    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM scene_objects WHERE scene_id = ?1", params![id])?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO scene_objects
                (scene_id, instance_id, instance_name, entry_name, model_id, model_name,
                 x, y, z, rx, ry, rz, sx, sy, sz, visible, group_name, sort_order)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
        )?;
        for (i, o) in objects.iter().enumerate() {
            stmt.execute(params![
                id,
                o.instance_id,
                o.instance_name,
                o.entry_name,
                o.model_id,
                o.model_name,
                o.x,
                o.y,
                o.z,
                o.rx,
                o.ry,
                o.rz,
                o.sx,
                o.sy,
                o.sz,
                if o.visible { 1 } else { 0 },
                o.group_name,
                i as i64
            ])?;
        }
    }
    tx.execute(
        "UPDATE scenes SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?1",
        params![id],
    )?;
    tx.commit()?;
    summary_for(conn, id)
}

/// Renames a scene.
pub fn rename(conn: &Connection, id: i64, name: &str) -> AppResult<SceneSummary> {
    let name = clean_name(name)?;
    summary_for(conn, id)?;
    conn.execute(
        "UPDATE scenes
         SET name = ?2, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
         WHERE id = ?1",
        params![id, name],
    )?;
    summary_for(conn, id)
}

/// Duplicates a scene (name + metadata + every object) into a new row.
pub fn duplicate(conn: &Connection, id: i64) -> AppResult<SceneSummary> {
    let source = summary_for(conn, id)?;
    let base = format!("{} (copy)", source.name);
    let tx = conn.unchecked_transaction()?;
    let mut candidate = base.clone();
    let mut n = 2;
    loop {
        let exists: Option<i64> = tx
            .query_row(
                "SELECT id FROM scenes WHERE name = ?1 LIMIT 1",
                params![candidate],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            break;
        }
        candidate = format!("{base} {n}");
        n += 1;
    }
    tx.execute(
        "INSERT INTO scenes (name, description) VALUES (?1, ?2)",
        params![candidate, source.description],
    )?;
    let new_id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO scene_objects
            (scene_id, instance_id, instance_name, entry_name, model_id, model_name,
             x, y, z, rx, ry, rz, sx, sy, sz, visible, group_name, sort_order)
         SELECT ?1, instance_id, instance_name, entry_name, model_id, model_name,
                x, y, z, rx, ry, rz, sx, sy, sz, visible, group_name, sort_order
         FROM scene_objects WHERE scene_id = ?2 ORDER BY sort_order ASC, id ASC",
        params![new_id, id],
    )?;
    tx.execute(
        "UPDATE scenes SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?1",
        params![new_id],
    )?;
    tx.commit()?;
    summary_for(conn, new_id)
}

/// Deletes a scene and its objects (ON DELETE CASCADE). Returns rows removed.
pub fn delete(conn: &Connection, id: i64) -> AppResult<i64> {
    let changed = conn.execute("DELETE FROM scenes WHERE id = ?1", params![id])?;
    Ok(changed as i64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(n: usize) -> SceneObjectRow {
        SceneObjectRow {
            instance_id: format!("inst-{n}"),
            instance_name: format!("Object {n}"),
            entry_name: if n % 2 == 0 {
                "bistrobar.dff".to_string()
            } else {
                "flowera.dff".to_string()
            },
            model_id: if n % 2 == 1 { Some(325) } else { None },
            model_name: if n % 2 == 1 {
                "flowera".to_string()
            } else {
                String::new()
            },
            x: n as f64 * 1.5,
            y: -(n as f64) * 2.25,
            z: 10.5 + n as f64,
            rx: 1.0,
            ry: 2.0,
            rz: 90.0 + n as f64,
            sx: 1.0,
            sy: 1.0,
            sz: 1.0,
            visible: n % 3 != 0,
            group_name: if n < 3 { "gate".to_string() } else { String::new() },
        }
    }

    #[test]
    fn scene_roundtrip_preserves_every_field() {
        let conn = crate::db::open_in_memory().expect("db");
        let created = create(&conn, "  Dermaga  ", "test scene").expect("create");
        assert_eq!(created.name, "Dermaga");
        assert_eq!(created.object_count, 0);

        let items = vec![item(0), item(1), item(2)];
        let saved = save(&conn, created.id, &items).expect("save");
        assert_eq!(saved.object_count, 3);

        let loaded = load(&conn, created.id).expect("load");
        assert_eq!(loaded.objects, items, "transform + metadata must round-trip");
        assert_eq!(loaded.description, "test scene");
        assert_eq!(loaded.objects[1].model_id, Some(325));
        assert_eq!(loaded.objects[0].model_id, None);
    }

    #[test]
    fn save_replaces_previous_objects_and_bumps_timestamp() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Uji", "").expect("create");
        save(&conn, scene.id, &[item(0), item(1)]).expect("save 1");
        let second = save(&conn, scene.id, &[item(2)]).expect("save 2");
        assert_eq!(second.object_count, 1);
        let loaded = load(&conn, scene.id).expect("load");
        assert_eq!(loaded.objects.len(), 1);
        assert_eq!(loaded.objects[0].instance_id, "inst-2");
        assert!(second.updated_at >= scene.updated_at);
    }

    #[test]
    fn save_rejects_duplicate_ids_and_non_finite_values() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Validasi", "").expect("create");

        let dup = save(&conn, scene.id, &[item(0), item(0)]);
        assert!(dup.is_err(), "duplicate instance ids must be rejected");

        let mut bad = item(0);
        bad.x = f64::NAN;
        assert!(save(&conn, scene.id, &[bad]).is_err());

        let mut zero = item(0);
        zero.sz = 0.0;
        assert!(save(&conn, scene.id, &[zero]).is_err());

        let mut negative = item(0);
        negative.model_id = Some(-3);
        assert!(save(&conn, scene.id, &[negative]).is_err());

        assert!(create(&conn, "   ", "").is_err());
        assert!(load(&conn, 9_999).is_err());
    }

    #[test]
    fn rename_duplicate_and_delete_cascade() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Base", "desc").expect("create");
        save(&conn, scene.id, &[item(0), item(1)]).expect("save");

        let renamed = rename(&conn, scene.id, "Baru").expect("rename");
        assert_eq!(renamed.name, "Baru");

        let copy = duplicate(&conn, scene.id).expect("duplicate");
        assert_ne!(copy.id, scene.id);
        assert_eq!(copy.name, "Baru (copy)");
        assert_eq!(copy.object_count, 2);
        let copy_detail = load(&conn, copy.id).expect("load copy");
        assert_eq!(copy_detail.objects, load(&conn, scene.id).expect("load").objects);

        let copy2 = duplicate(&conn, scene.id).expect("duplicate again");
        assert_eq!(copy2.name, "Baru (copy) 2");

        let listed = list(&conn).expect("list");
        assert_eq!(listed.len(), 3);

        let removed = delete(&conn, scene.id).expect("delete");
        assert_eq!(removed, 1);
        assert_eq!(list(&conn).expect("list").len(), 2);

        let orphans: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM scene_objects WHERE scene_id = ?1",
                params![scene.id],
                |r| r.get(0),
            )
            .expect("orphan count");
        assert_eq!(orphans, 0, "ON DELETE CASCADE must remove scene objects");
    }

    #[test]
    fn five_hundred_objects_roundtrip() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Skala", "").expect("create");
        let items: Vec<SceneObjectRow> = (0..500).map(item).collect();

        let started = std::time::Instant::now();
        let saved = save(&conn, scene.id, &items).expect("save 500");
        let save_ms = started.elapsed().as_millis();
        assert_eq!(saved.object_count, 500);

        let started = std::time::Instant::now();
        let loaded = load(&conn, scene.id).expect("load 500");
        let load_ms = started.elapsed().as_millis();
        assert_eq!(loaded.objects.len(), 500);
        assert_eq!(loaded.objects[499].instance_id, "inst-499");
        assert_eq!(loaded.objects[499].rz, 90.0 + 499.0);
        // In-memory SQLite should stay far below a second for 500 rows.
        assert!(save_ms < 2000, "save took {save_ms} ms");
        assert!(load_ms < 2000, "load took {load_ms} ms");
    }
}
