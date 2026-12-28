//! Phase 4: Mapping Studio scene persistence (SQLite).
//!
//! A scene is one `scenes` row plus N `scene_objects` rows. Objects reference
//! the source asset (`entry_name`, `model_id`, `model_name`) and store their
//! transform in GTA/SA-MP coordinates (X/Y/Z + rx/ry/rz degrees, ZXY order).
//! No GLB bytes are stored here: the conversion cache owns the geometry.
//!
//! Phase 7 P7-2/P7-3: each object may carry material slots
//! (`scene_object_materials`, migrations 0012/0013) — texture+color
//! slots mirroring SetObjectMaterial and text slots mirroring
//! SetObjectMaterialText. Scenes saved before P7-2 have no material
//! rows and load with an empty slot list; P7-2 rows load as texture.
//!
//! Phase 9 P9-1: each object carries a hierarchy safety `locked` flag
//! (migration 0014, default 0). Scenes saved before P9-1 load
//! unlocked; the flag round-trips through save/load/duplicate.
//!
//! Phase 9 P9-6: camera bookmarks per scene plus one autosave draft
//! per scene (migration 0015). A draft is stored separately from the
//! scene rows and never overwrites the manual save; a manual save
//! deletes that scene's draft in the same transaction.
//!
//! Phase 10 P10-4 Stage 3: export-dialog presets (per scene plus one
//! global fallback row) and per-scene export history (migration
//! 0017). Scenes saved before this have no preset (None) and no
//! history; duplicating a scene copies its preset, never its history.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const MAX_NAME: usize = 120;
const MAX_OBJECTS: usize = 10_000;
/// Material slots per object: materialindex 0-15 (audit §5.1).
const MAX_MATERIAL_SLOTS: usize = 16;
const MATERIAL_NAME_MAX: usize = 256;
const COLOR_ARGB_MAX: i64 = 4_294_967_295;
/// Material-text limits (audit §5.1): text 2048, fontsize 255.
const MATERIAL_TEXT_MAX: usize = 2048;
const MATERIAL_FONT_SIZE_MAX: i64 = 255;
const MATERIAL_FONT_FACE_MAX: usize = 64;
/// OBJECT_MATERIAL_SIZE_* values.
const MATERIAL_SIZES: [i64; 14] = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140];
/// Camera bookmarks per scene (P9-6) and their name/coordinate limits,
/// mirroring src/studio/environment.ts.
const MAX_BOOKMARKS: usize = 100;
const BOOKMARK_NAME_MAX: usize = 80;
const COORD_LIMIT: f64 = 20_000.0;
/// RemoveBuilding entries per scene (import cap mirrors the parser).
const MAX_REMOVE_BUILDINGS: usize = 20_000;
/// Largest finite Pawn Float (32-bit cell), as in src/studio/pawn.ts.
const PAWN_FLOAT_MAX: f64 = 3.4028234663852886e38;
const PAWN_CELL_MAX: i64 = 2_147_483_647;
/// Export preset/history limits (P10-4 Stage 3). Targets mirror
/// `PawnTarget`/`TARGET_LABELS` in src/studio/pawn.ts exactly.
const EXPORT_SCOPES: [&str; 2] = ["all", "selected"];
const EXPORT_TARGETS: [&str; 4] = ["samp", "player", "streamer", "streamer-ex"];
/// History rows kept per scene (pruned on record) / returned on load.
const EXPORT_HISTORY_KEEP: i64 = 50;
const EXPORT_HISTORY_LOAD_LIMIT: i64 = 20;
const EXPORT_FILE_NAME_MAX: usize = 512;
const EXPORT_PATH_MAX: usize = 4096;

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

/// One material slot (P7-2 texture+color, P7-3 text). Mirrors
/// `MaterialSlot` in src/lib/types.ts: `slot` is materialindex 0-15,
/// unique across both kinds. Texture: `model_id` is the texture-source
/// model (0 = alpha, -1 = color only), `color_argb` unsigned ARGB
/// (0 = keep existing color). Text: `text` (<= 2048 chars and UTF-8
/// bytes), `material_size` an OBJECT_MATERIAL_SIZE_* value, `font_face`,
/// `font_size` 0-255, `bold`, `font_color_argb`/`back_color_argb` ARGB,
/// `text_alignment` 0/1/2. Missing fields take the documented defaults,
/// so pre-P7-3 payloads (no kind/text fields) load as texture slots.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialSlotRow {
    pub slot: i64,
    #[serde(default = "texture_kind")]
    pub kind: String,
    #[serde(default)]
    pub model_id: i64,
    #[serde(default)]
    pub txd_name: String,
    #[serde(default)]
    pub texture_name: String,
    #[serde(default, rename = "colorARGB", alias = "colorArgb")]
    pub color_argb: i64,
    #[serde(default)]
    pub text: String,
    #[serde(default = "default_material_size")]
    pub material_size: i64,
    #[serde(default = "default_font_face")]
    pub font_face: String,
    #[serde(default = "default_font_size")]
    pub font_size: i64,
    #[serde(default = "yes")]
    pub bold: bool,
    #[serde(default = "default_font_color", rename = "fontColorARGB", alias = "fontColorArgb")]
    pub font_color_argb: i64,
    #[serde(default, rename = "backColorARGB", alias = "backColorArgb")]
    pub back_color_argb: i64,
    #[serde(default)]
    pub text_alignment: i64,
}

fn texture_kind() -> String {
    "texture".to_string()
}

fn default_material_size() -> i64 {
    90
}

fn default_font_face() -> String {
    "Arial".to_string()
}

fn default_font_size() -> i64 {
    24
}

fn default_font_color() -> i64 {
    COLOR_ARGB_MAX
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
    /// Hierarchy safety lock (P9-1). Defaulted so pre-P9-1 payloads
    /// without the field deserialize as unlocked.
    #[serde(default)]
    pub locked: bool,
    #[serde(default)]
    pub group_name: String,
    /// Material slots (P7-2). Defaulted so pre-P7-2 payloads without the
    /// field still deserialize as "no material".
    #[serde(default)]
    pub materials: Vec<MaterialSlotRow>,
}

fn one() -> f64 {
    1.0
}

fn yes() -> bool {
    true
}

/// One named camera bookmark (P9-6): camera position + orbit target
/// in GTA coordinates. `id` is None until persisted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneBookmarkRow {
    #[serde(default)]
    pub id: Option<i64>,
    pub name: String,
    pub camera: [f64; 3],
    pub target: [f64; 3],
}

/// One RemoveBuildingForPlayer entry stored with the scene. Scene
/// data of its own, not an object: the native is per-player, so
/// export emits it in an OnPlayerConnect section for every target.
/// `id` is None until persisted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneRemoveBuildingRow {
    #[serde(default)]
    pub id: Option<i64>,
    pub model_id: i64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub radius: f64,
}

/// Export-dialog settings (P10-4 Stage 3), persisted as JSON in
/// `scene_export_presets` / `export_global_preset`. Field names and
/// defaults mirror the export dialog state and
/// `DEFAULT_EXPORT_PRESET` in src/studio/export-preset.ts exactly;
/// missing fields deserialize to those defaults so a partial/older
/// stored document still loads. `scope` is "all" | "selected",
/// `target` a PawnTarget ("samp" | "player" | "streamer" |
/// "streamer-ex"); both are validated on save and on load.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPresetRow {
    #[serde(default = "default_export_scope")]
    pub scope: String,
    #[serde(default = "default_export_target")]
    pub target: String,
    #[serde(default = "default_export_precision")]
    pub precision: i64,
    #[serde(default = "yes")]
    pub comments: bool,
    #[serde(default = "yes")]
    pub group_comments: bool,
    #[serde(default)]
    pub player_id: i64,
    #[serde(default)]
    pub draw_distance: f64,
    #[serde(default = "minus_one")]
    pub world_id: i64,
    #[serde(default = "minus_one")]
    pub interior_id: i64,
    #[serde(default = "minus_one")]
    pub streamer_player_id: i64,
    #[serde(default = "default_stream_distance")]
    pub stream_distance: f64,
    #[serde(default)]
    pub streamer_draw_distance: f64,
    #[serde(default = "minus_one")]
    pub area_id: i64,
    #[serde(default)]
    pub priority: i64,
    #[serde(default = "yes")]
    pub skip_invisible: bool,
}

fn default_export_scope() -> String {
    "all".to_string()
}

fn default_export_target() -> String {
    "streamer".to_string()
}

fn default_export_precision() -> i64 {
    3
}

fn minus_one() -> i64 {
    -1
}

fn default_stream_distance() -> f64 {
    300.0
}

/// One completed export of a scene (P10-4 Stage 3), newest first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportHistoryRow {
    pub id: i64,
    pub scene_id: i64,
    pub exported_at: String,
    pub target: String,
    pub object_count: i64,
    pub file_name: String,
    pub path: String,
}

/// Autosave draft metadata (P9-6), without the object payload.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneDraftSummary {
    pub draft_key: String,
    pub scene_id: Option<i64>,
    pub scene_name: String,
    /// Scene `updated_at` the draft was based on ("" = unsaved scene).
    pub base_updated_at: String,
    pub object_count: i64,
    pub updated_at: String,
}

/// One autosave draft with its objects (P9-6). Separate from the
/// scene rows: recovering it is an explicit user choice.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneDraft {
    pub draft_key: String,
    pub scene_id: Option<i64>,
    pub scene_name: String,
    pub base_updated_at: String,
    pub object_count: i64,
    pub updated_at: String,
    pub objects: Vec<SceneObjectRow>,
    /// RemoveBuilding entries; empty for pre-feature drafts.
    pub remove_buildings: Vec<SceneRemoveBuildingRow>,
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
    /// Camera bookmarks (P9-6); empty for pre-P9-6 scenes.
    pub bookmarks: Vec<SceneBookmarkRow>,
    /// RemoveBuilding entries; empty for pre-feature scenes.
    pub remove_buildings: Vec<SceneRemoveBuildingRow>,
    /// Last export-dialog settings for this scene (P10-4 Stage 3);
    /// None for scenes never exported / pre-feature scenes.
    pub export_preset: Option<ExportPresetRow>,
    /// Newest export-history rows (max 20); empty if never exported.
    pub export_history: Vec<ExportHistoryRow>,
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
        "SELECT id, instance_id, instance_name, entry_name, model_id, model_name,
                x, y, z, rx, ry, rz, sx, sy, sz, visible, group_name, locked
         FROM scene_objects
         WHERE scene_id = ?1
         ORDER BY sort_order ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            SceneObjectRow {
                instance_id: r.get(1)?,
                instance_name: r.get(2)?,
                entry_name: r.get(3)?,
                model_id: r.get(4)?,
                model_name: r.get(5)?,
                x: r.get(6)?,
                y: r.get(7)?,
                z: r.get(8)?,
                rx: r.get(9)?,
                ry: r.get(10)?,
                rz: r.get(11)?,
                sx: r.get(12)?,
                sy: r.get(13)?,
                sz: r.get(14)?,
                visible: r.get::<_, i64>(15)? != 0,
                group_name: r.get(16)?,
                locked: r.get::<_, i64>(17)? != 0,
                materials: Vec::new(),
            },
        ))
    })?;
    let mut object_ids: Vec<i64> = Vec::new();
    let mut objects = Vec::new();
    for row in rows {
        let (object_id, object) = row?;
        object_ids.push(object_id);
        objects.push(object);
    }
    drop(stmt);

    // Attach material slots (P7-2), ordered by slot. Scenes saved before
    // P7-2 have no rows here and keep the empty list.
    let mut stmt = conn.prepare(
        "SELECT m.scene_object_id, m.slot, m.kind, m.model_id, m.txd_name, m.texture_name,
                m.color_argb, m.text, m.material_size, m.font_face, m.font_size, m.bold,
                m.font_color_argb, m.back_color_argb, m.text_alignment
         FROM scene_object_materials m
         JOIN scene_objects o ON o.id = m.scene_object_id
         WHERE o.scene_id = ?1
         ORDER BY m.scene_object_id ASC, m.slot ASC",
    )?;
    let rows = stmt.query_map(params![id], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            MaterialSlotRow {
                slot: r.get(1)?,
                kind: r.get(2)?,
                model_id: r.get(3)?,
                txd_name: r.get(4)?,
                texture_name: r.get(5)?,
                color_argb: r.get(6)?,
                text: r.get(7)?,
                material_size: r.get(8)?,
                font_face: r.get(9)?,
                font_size: r.get(10)?,
                bold: r.get::<_, i64>(11)? != 0,
                font_color_argb: r.get(12)?,
                back_color_argb: r.get(13)?,
                text_alignment: r.get(14)?,
            },
        ))
    })?;
    let index_by_id: std::collections::HashMap<i64, usize> = object_ids
        .iter()
        .enumerate()
        .map(|(index, object_id)| (*object_id, index))
        .collect();
    for row in rows {
        let (object_id, material) = row?;
        if let Some(&index) = index_by_id.get(&object_id) {
            objects[index].materials.push(material);
        }
    }
    drop(stmt);
    let bookmarks = load_bookmarks(conn, id)?;
    let remove_buildings = load_remove_buildings(conn, id)?;
    let export_preset = load_export_preset(conn, id)?;
    let export_history = load_export_history(conn, id)?;
    Ok(SceneDetail {
        id: summary.id,
        name: summary.name,
        description: summary.description,
        object_count: summary.object_count,
        created_at: summary.created_at,
        updated_at: summary.updated_at,
        objects,
        bookmarks,
        remove_buildings,
        export_preset,
        export_history,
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
    validate_group_path(&o.group_name).map_err(|reason| {
        AppError::InvalidInput(format!("objek '{}': {reason}", o.instance_name))
    })?;
    validate_materials(o)?;
    Ok(())
}

/// Nested group path validation (P10-10), mirroring src/studio/groups.ts:
/// "" = ungrouped; otherwise segments joined by U+001F, each non-empty
/// after trimming, depth <= 8, no other control characters. A flat
/// pre-P10-10 name is a valid one-segment path unchanged.
pub const GROUP_PATH_SEPARATOR: char = '\u{1f}';
pub const GROUP_MAX_DEPTH: usize = 8;

/// Public wrapper for templates.rs (P10-11): same validation, one rule.
pub fn validate_group_path_pub(path: &str) -> Result<(), String> {
    validate_group_path(path)
}

fn validate_group_path(path: &str) -> Result<(), String> {
    if path.is_empty() {
        return Ok(());
    }
    let segments: Vec<&str> = path.split(GROUP_PATH_SEPARATOR).collect();
    if segments.len() > GROUP_MAX_DEPTH {
        return Err(format!("grup bersarang maksimal {GROUP_MAX_DEPTH} tingkat"));
    }
    for segment in segments {
        if segment.trim().is_empty() {
            return Err("nama grup tidak boleh kosong".to_string());
        }
        if segment.chars().any(|c| c.is_control()) {
            return Err("nama grup mengandung karakter kontrol".to_string());
        }
    }
    Ok(())
}

/// Rebuilds the materialized group tree (migration 0018) for a scene
/// from its objects' group paths, ancestors included, inside the
/// caller's transaction.
fn rebuild_scene_groups(
    tx: &rusqlite::Transaction,
    scene_id: i64,
    objects: &[SceneObjectRow],
) -> AppResult<()> {
    tx.execute("DELETE FROM scene_groups WHERE scene_id = ?1", params![scene_id])?;
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut stmt = tx.prepare(
        "INSERT INTO scene_groups (scene_id, path, name, parent_path, depth)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?;
    for o in objects {
        if o.group_name.is_empty() {
            continue;
        }
        let segments: Vec<&str> = o.group_name.split(GROUP_PATH_SEPARATOR).collect();
        for i in 1..=segments.len() {
            let path = segments[..i].join(&GROUP_PATH_SEPARATOR.to_string());
            if !seen.insert(path.clone()) {
                continue;
            }
            let parent = if i == 1 {
                String::new()
            } else {
                segments[..i - 1].join(&GROUP_PATH_SEPARATOR.to_string())
            };
            stmt.execute(params![scene_id, path, segments[i - 1], parent, i as i64])?;
        }
    }
    Ok(())
}

/// Material slot validation (P7-2/P7-3), mirroring src/studio/material.ts:
/// slot 0-15 unique across kinds; texture slots as P7-2; text slots with
/// text <= 2048 chars and UTF-8 bytes, materialSize an
/// OBJECT_MATERIAL_SIZE_* value, fontSize 0-255, ARGB colors, alignment
/// 0-2. Over-limit values are rejected, never truncated silently.
fn validate_materials(o: &SceneObjectRow) -> AppResult<()> {
    if o.materials.len() > MAX_MATERIAL_SLOTS {
        return Err(AppError::InvalidInput(format!(
            "objek '{}' punya {} slot material (maksimal {MAX_MATERIAL_SLOTS})",
            o.instance_name,
            o.materials.len()
        )));
    }
    let mut seen: std::collections::HashSet<i64> = std::collections::HashSet::new();
    for m in &o.materials {
        let fail = |reason: String| {
            AppError::InvalidInput(format!(
                "objek '{}' slot material {}: {reason}",
                o.instance_name, m.slot
            ))
        };
        if !(0..=15).contains(&m.slot) {
            return Err(fail("slot harus 0-15".to_string()));
        }
        if !seen.insert(m.slot) {
            return Err(fail("slot duplikat".to_string()));
        }
        match m.kind.as_str() {
            "texture" => validate_texture_slot(m, &fail)?,
            "text" => validate_text_slot(m, &fail)?,
            other => {
                return Err(fail(format!("kind material tidak dikenal ({other})")));
            }
        }
    }
    Ok(())
}

fn validate_texture_slot(
    m: &MaterialSlotRow,
    fail: &dyn Fn(String) -> AppError,
) -> AppResult<()> {
    if m.model_id < -1 {
        return Err(fail(
            "modelId sumber tekstur harus >= -1 (0 = alpha, -1 = warna saja)".to_string(),
        ));
    }
    for (label, name) in [("txdName", &m.txd_name), ("textureName", &m.texture_name)] {
        if name.chars().count() > MATERIAL_NAME_MAX {
            return Err(fail(format!(
                "{label} melebihi {MATERIAL_NAME_MAX} karakter"
            )));
        }
        if name.chars().any(|c| c.is_control()) {
            return Err(fail(format!("{label} mengandung karakter kontrol")));
        }
        if m.model_id > 0 && name.trim().is_empty() {
            return Err(fail(format!(
                "{label} kosong untuk modelId sumber {}",
                m.model_id
            )));
        }
    }
    if !(0..=COLOR_ARGB_MAX).contains(&m.color_argb) {
        return Err(fail("colorARGB harus 0..0xFFFFFFFF (ARGB)".to_string()));
    }
    Ok(())
}

fn validate_text_slot(m: &MaterialSlotRow, fail: &dyn Fn(String) -> AppError) -> AppResult<()> {
    let chars = m.text.chars().count();
    let bytes = m.text.len();
    if chars > MATERIAL_TEXT_MAX || bytes > MATERIAL_TEXT_MAX {
        return Err(fail(format!(
            "teks {chars} karakter / {bytes} byte UTF-8 melebihi batas {MATERIAL_TEXT_MAX} \
             — ditolak, tidak dipotong diam-diam"
        )));
    }
    if m.text
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return Err(fail(
            "teks mengandung karakter kontrol (selain baris baru/tab)".to_string(),
        ));
    }
    if !MATERIAL_SIZES.contains(&m.material_size) {
        return Err(fail(
            "materialSize harus salah satu OBJECT_MATERIAL_SIZE_*".to_string(),
        ));
    }
    if m.font_face.trim().is_empty() {
        return Err(fail("fontFace kosong".to_string()));
    }
    if m.font_face.chars().count() > MATERIAL_FONT_FACE_MAX {
        return Err(fail(format!(
            "fontFace melebihi {MATERIAL_FONT_FACE_MAX} karakter"
        )));
    }
    if m.font_face.chars().any(|c| c.is_control()) {
        return Err(fail("fontFace mengandung karakter kontrol".to_string()));
    }
    if !(0..=MATERIAL_FONT_SIZE_MAX).contains(&m.font_size) {
        return Err(fail(format!(
            "fontSize harus 0-{MATERIAL_FONT_SIZE_MAX} — ditolak, tidak dipotong diam-diam"
        )));
    }
    for (label, color) in [
        ("fontColorARGB", m.font_color_argb),
        ("backColorARGB", m.back_color_argb),
    ] {
        if !(0..=COLOR_ARGB_MAX).contains(&color) {
            return Err(fail(format!("{label} harus 0..0xFFFFFFFF (ARGB)")));
        }
    }
    if !(0..=2).contains(&m.text_alignment) {
        return Err(fail(
            "textAlignment harus 0 (kiri), 1 (tengah), atau 2 (kanan)".to_string(),
        ));
    }
    Ok(())
}

/// Shared object-list validation for manual save and autosave draft:
/// the draft is held to exactly the same standard, so a recovered
/// draft can always be saved manually afterwards.
fn validate_objects(objects: &[SceneObjectRow]) -> AppResult<()> {
    if objects.len() > MAX_OBJECTS {
        return Err(AppError::InvalidInput(format!(
            "scene melebihi batas {MAX_OBJECTS} objek"
        )));
    }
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
    Ok(())
}

/// Replaces the scene's objects inside one transaction and bumps `updated_at`.
/// A manual save also deletes the scene's autosave draft in the same
/// transaction (P9-6): the saved state is now the newest truth, so a
/// stale draft must never be offered over it.
pub fn save(conn: &Connection, id: i64, objects: &[SceneObjectRow]) -> AppResult<SceneSummary> {
    validate_objects(objects)?;
    summary_for(conn, id)?;

    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM scene_objects WHERE scene_id = ?1", params![id])?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO scene_objects
                (scene_id, instance_id, instance_name, entry_name, model_id, model_name,
                 x, y, z, rx, ry, rz, sx, sy, sz, visible, group_name, sort_order, locked)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
        )?;
        let mut material_stmt = tx.prepare(
            "INSERT INTO scene_object_materials
                (scene_object_id, slot, kind, model_id, txd_name, texture_name, color_argb,
                 text, material_size, font_face, font_size, bold,
                 font_color_argb, back_color_argb, text_alignment)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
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
                i as i64,
                if o.locked { 1 } else { 0 }
            ])?;
            let object_id = tx.last_insert_rowid();
            for m in &o.materials {
                // Texture names/font face are trimmed; material text is
                // stored verbatim (leading/trailing spaces are content).
                material_stmt.execute(params![
                    object_id,
                    m.slot,
                    m.kind,
                    m.model_id,
                    m.txd_name.trim(),
                    m.texture_name.trim(),
                    m.color_argb,
                    m.text,
                    m.material_size,
                    m.font_face.trim(),
                    m.font_size,
                    if m.bold { 1 } else { 0 },
                    m.font_color_argb,
                    m.back_color_argb,
                    m.text_alignment
                ])?;
            }
        }
    }
    rebuild_scene_groups(&tx, id, objects)?;
    tx.execute(
        "UPDATE scenes SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?1",
        params![id],
    )?;
    tx.execute(
        "DELETE FROM scene_drafts WHERE draft_key = ?1",
        params![draft_key_for(Some(id))],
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
             x, y, z, rx, ry, rz, sx, sy, sz, visible, group_name, sort_order, locked)
         SELECT ?1, instance_id, instance_name, entry_name, model_id, model_name,
                x, y, z, rx, ry, rz, sx, sy, sz, visible, group_name, sort_order, locked
         FROM scene_objects WHERE scene_id = ?2 ORDER BY sort_order ASC, id ASC",
        params![new_id, id],
    )?;
    // Materials follow their object (matched by instance_id, unique per scene).
    tx.execute(
        "INSERT INTO scene_object_materials
            (scene_object_id, slot, kind, model_id, txd_name, texture_name, color_argb,
             text, material_size, font_face, font_size, bold,
             font_color_argb, back_color_argb, text_alignment)
         SELECT dst.id, m.slot, m.kind, m.model_id, m.txd_name, m.texture_name, m.color_argb,
                m.text, m.material_size, m.font_face, m.font_size, m.bold,
                m.font_color_argb, m.back_color_argb, m.text_alignment
         FROM scene_object_materials m
         JOIN scene_objects src ON src.id = m.scene_object_id AND src.scene_id = ?2
         JOIN scene_objects dst ON dst.scene_id = ?1 AND dst.instance_id = src.instance_id",
        params![new_id, id],
    )?;
    // Camera bookmarks follow the scene copy (P9-6); drafts do not —
    // a draft belongs to the editing session of its own scene.
    tx.execute(
        "INSERT INTO scene_bookmarks
            (scene_id, name, cam_x, cam_y, cam_z, target_x, target_y, target_z, sort_order)
         SELECT ?1, name, cam_x, cam_y, cam_z, target_x, target_y, target_z, sort_order
         FROM scene_bookmarks WHERE scene_id = ?2 ORDER BY sort_order ASC, id ASC",
        params![new_id, id],
    )?;
    // RemoveBuilding entries follow the scene copy too.
    tx.execute(
        "INSERT INTO scene_remove_buildings
            (scene_id, model_id, x, y, z, radius, sort_order)
         SELECT ?1, model_id, x, y, z, radius, sort_order
         FROM scene_remove_buildings WHERE scene_id = ?2 ORDER BY sort_order ASC, id ASC",
        params![new_id, id],
    )?;
    // The nested group tree follows the copy (P10-10).
    tx.execute(
        "INSERT INTO scene_groups (scene_id, path, name, parent_path, depth)
         SELECT ?1, path, name, parent_path, depth
         FROM scene_groups WHERE scene_id = ?2",
        params![new_id, id],
    )?;
    // The export preset follows the copy (P10-4 Stage 3); export
    // history deliberately does not — the copy was never exported.
    tx.execute(
        "INSERT INTO scene_export_presets (scene_id, settings_json, updated_at)
         SELECT ?1, settings_json, updated_at
         FROM scene_export_presets WHERE scene_id = ?2",
        params![new_id, id],
    )?;
    tx.execute(
        "UPDATE scenes SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?1",
        params![new_id],
    )?;
    tx.commit()?;
    summary_for(conn, new_id)
}

// ------------------------------------------------- P9-6 bookmarks/drafts

fn load_bookmarks(conn: &Connection, scene_id: i64) -> AppResult<Vec<SceneBookmarkRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, cam_x, cam_y, cam_z, target_x, target_y, target_z
         FROM scene_bookmarks WHERE scene_id = ?1
         ORDER BY sort_order ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![scene_id], |r| {
        Ok(SceneBookmarkRow {
            id: Some(r.get(0)?),
            name: r.get(1)?,
            camera: [r.get(2)?, r.get(3)?, r.get(4)?],
            target: [r.get(5)?, r.get(6)?, r.get(7)?],
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

fn validate_bookmarks(bookmarks: &[SceneBookmarkRow]) -> AppResult<Vec<SceneBookmarkRow>> {
    if bookmarks.len() > MAX_BOOKMARKS {
        return Err(AppError::InvalidInput(format!(
            "bookmark melebihi batas {MAX_BOOKMARKS} per scene"
        )));
    }
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut cleaned = Vec::with_capacity(bookmarks.len());
    for b in bookmarks {
        let name = b.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::InvalidInput(
                "nama bookmark tidak boleh kosong".to_string(),
            ));
        }
        if name.chars().count() > BOOKMARK_NAME_MAX {
            return Err(AppError::InvalidInput(format!(
                "nama bookmark maksimal {BOOKMARK_NAME_MAX} karakter"
            )));
        }
        if !seen.insert(name.to_lowercase()) {
            return Err(AppError::InvalidInput(format!(
                "nama bookmark duplikat '{name}'"
            )));
        }
        for (label, v) in [("kamera", &b.camera), ("target", &b.target)] {
            if v.iter().any(|n| !n.is_finite() || n.abs() > COORD_LIMIT) {
                return Err(AppError::InvalidInput(format!(
                    "bookmark '{name}' punya koordinat {label} tidak valid"
                )));
            }
        }
        cleaned.push(SceneBookmarkRow { name, ..b.clone() });
    }
    Ok(cleaned)
}

/// Replaces a scene's camera bookmarks inside one transaction.
/// Returns the persisted list (with database ids).
pub fn save_bookmarks(
    conn: &Connection,
    scene_id: i64,
    bookmarks: &[SceneBookmarkRow],
) -> AppResult<Vec<SceneBookmarkRow>> {
    let cleaned = validate_bookmarks(bookmarks)?;
    summary_for(conn, scene_id)?;
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM scene_bookmarks WHERE scene_id = ?1",
        params![scene_id],
    )?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO scene_bookmarks
                (scene_id, name, cam_x, cam_y, cam_z, target_x, target_y, target_z, sort_order)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )?;
        for (i, b) in cleaned.iter().enumerate() {
            stmt.execute(params![
                scene_id,
                b.name,
                b.camera[0],
                b.camera[1],
                b.camera[2],
                b.target[0],
                b.target[1],
                b.target[2],
                i as i64
            ])?;
        }
    }
    tx.commit()?;
    load_bookmarks(conn, scene_id)
}

fn load_remove_buildings(
    conn: &Connection,
    scene_id: i64,
) -> AppResult<Vec<SceneRemoveBuildingRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, model_id, x, y, z, radius
         FROM scene_remove_buildings WHERE scene_id = ?1
         ORDER BY sort_order ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![scene_id], |r| {
        Ok(SceneRemoveBuildingRow {
            id: Some(r.get(0)?),
            model_id: r.get(1)?,
            x: r.get(2)?,
            y: r.get(3)?,
            z: r.get(4)?,
            radius: r.get(5)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

fn validate_remove_buildings(entries: &[SceneRemoveBuildingRow]) -> AppResult<()> {
    if entries.len() > MAX_REMOVE_BUILDINGS {
        return Err(AppError::InvalidInput(format!(
            "remove building melebihi batas {MAX_REMOVE_BUILDINGS} per scene"
        )));
    }
    for e in entries {
        if e.model_id <= 0 || e.model_id > PAWN_CELL_MAX {
            return Err(AppError::InvalidInput(format!(
                "remove building modelid {} tidak valid (harus 1..={PAWN_CELL_MAX})",
                e.model_id
            )));
        }
        for (label, v) in [("x", e.x), ("y", e.y), ("z", e.z), ("radius", e.radius)] {
            if !v.is_finite() || v.abs() > PAWN_FLOAT_MAX {
                return Err(AppError::InvalidInput(format!(
                    "remove building model {} punya {label} bukan Float Pawn finite",
                    e.model_id
                )));
            }
        }
        if e.radius < 0.0 {
            return Err(AppError::InvalidInput(format!(
                "remove building model {} punya radius negatif",
                e.model_id
            )));
        }
    }
    Ok(())
}

/// Replaces a scene's RemoveBuilding entries inside one transaction.
/// Returns the persisted list (with database ids).
pub fn save_remove_buildings(
    conn: &Connection,
    scene_id: i64,
    entries: &[SceneRemoveBuildingRow],
) -> AppResult<Vec<SceneRemoveBuildingRow>> {
    validate_remove_buildings(entries)?;
    summary_for(conn, scene_id)?;
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM scene_remove_buildings WHERE scene_id = ?1",
        params![scene_id],
    )?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO scene_remove_buildings
                (scene_id, model_id, x, y, z, radius, sort_order)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?;
        for (i, e) in entries.iter().enumerate() {
            stmt.execute(params![scene_id, e.model_id, e.x, e.y, e.z, e.radius, i as i64])?;
        }
    }
    tx.commit()?;
    load_remove_buildings(conn, scene_id)
}

// ------------------------------------------- P10-4 export preset/history

fn validate_export_target(target: &str) -> AppResult<()> {
    if EXPORT_TARGETS.contains(&target) {
        Ok(())
    } else {
        Err(AppError::InvalidInput(format!(
            "target ekspor '{target}' tidak valid (harus salah satu: {})",
            EXPORT_TARGETS.join(", ")
        )))
    }
}

/// Validates a preset to the export dialog's own bounds: enum scope/
/// target, precision 0..=6, integer fields inside the signed 32-bit
/// Pawn cell, distance fields finite Pawn Floats. Nothing is clamped
/// silently — an out-of-range preset is rejected whole.
fn validate_export_preset(preset: &ExportPresetRow) -> AppResult<()> {
    if !EXPORT_SCOPES.contains(&preset.scope.as_str()) {
        return Err(AppError::InvalidInput(format!(
            "scope ekspor '{}' tidak valid (harus salah satu: {})",
            preset.scope,
            EXPORT_SCOPES.join(", ")
        )));
    }
    validate_export_target(&preset.target)?;
    if !(0..=6).contains(&preset.precision) {
        return Err(AppError::InvalidInput(format!(
            "precision ekspor {} tidak valid (harus 0..=6)",
            preset.precision
        )));
    }
    for (label, v) in [
        ("playerId", preset.player_id),
        ("worldId", preset.world_id),
        ("interiorId", preset.interior_id),
        ("streamerPlayerId", preset.streamer_player_id),
        ("areaId", preset.area_id),
        ("priority", preset.priority),
    ] {
        if v < i64::from(i32::MIN) || v > i64::from(i32::MAX) {
            return Err(AppError::InvalidInput(format!(
                "{label} ekspor {v} di luar rentang integer 32-bit"
            )));
        }
    }
    for (label, v) in [
        ("drawDistance", preset.draw_distance),
        ("streamDistance", preset.stream_distance),
        ("streamerDrawDistance", preset.streamer_draw_distance),
    ] {
        if !v.is_finite() || v.abs() > PAWN_FLOAT_MAX {
            return Err(AppError::InvalidInput(format!(
                "{label} ekspor bukan Float Pawn finite"
            )));
        }
    }
    Ok(())
}

fn parse_export_preset(settings_json: &str) -> AppResult<ExportPresetRow> {
    let preset: ExportPresetRow = serde_json::from_str(settings_json).map_err(|e| {
        AppError::InvalidInput(format!("preset ekspor tersimpan rusak: {e}"))
    })?;
    validate_export_preset(&preset)?;
    Ok(preset)
}

fn export_preset_json(preset: &ExportPresetRow) -> AppResult<String> {
    validate_export_preset(preset)?;
    serde_json::to_string(preset)
        .map_err(|e| AppError::InvalidInput(format!("preset ekspor tidak bisa disimpan: {e}")))
}

/// Loads a scene's export preset; None when the scene was never
/// exported (including every pre-feature scene).
pub fn load_export_preset(
    conn: &Connection,
    scene_id: i64,
) -> AppResult<Option<ExportPresetRow>> {
    let json: Option<String> = conn
        .query_row(
            "SELECT settings_json FROM scene_export_presets WHERE scene_id = ?1",
            params![scene_id],
            |r| r.get(0),
        )
        .optional()?;
    json.as_deref().map(parse_export_preset).transpose()
}

/// Upserts a scene's export preset. Returns the persisted preset.
pub fn save_export_preset(
    conn: &Connection,
    scene_id: i64,
    preset: &ExportPresetRow,
) -> AppResult<ExportPresetRow> {
    let json = export_preset_json(preset)?;
    summary_for(conn, scene_id)?;
    conn.execute(
        "INSERT INTO scene_export_presets (scene_id, settings_json, updated_at)
         VALUES (?1, ?2, strftime('%Y-%m-%d %H:%M:%f', 'now'))
         ON CONFLICT(scene_id) DO UPDATE SET
            settings_json = excluded.settings_json,
            updated_at = excluded.updated_at",
        params![scene_id, json],
    )?;
    Ok(preset.clone())
}

/// Loads the global fallback preset; None before the first export.
pub fn load_global_export_preset(conn: &Connection) -> AppResult<Option<ExportPresetRow>> {
    let json: Option<String> = conn
        .query_row(
            "SELECT settings_json FROM export_global_preset WHERE id = 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    json.as_deref().map(parse_export_preset).transpose()
}

/// Upserts the global fallback preset (singleton row id = 1).
pub fn save_global_export_preset(
    conn: &Connection,
    preset: &ExportPresetRow,
) -> AppResult<ExportPresetRow> {
    let json = export_preset_json(preset)?;
    conn.execute(
        "INSERT INTO export_global_preset (id, settings_json, updated_at)
         VALUES (1, ?1, strftime('%Y-%m-%d %H:%M:%f', 'now'))
         ON CONFLICT(id) DO UPDATE SET
            settings_json = excluded.settings_json,
            updated_at = excluded.updated_at",
        params![json],
    )?;
    Ok(preset.clone())
}

/// Saves a preset as the global fallback always, and as the scene's
/// own preset when `scene_id` is Some (None = never-saved work, only
/// the global row moves). One transaction: an invalid preset or an
/// unknown scene persists nothing, not even the global row.
pub fn save_export_preset_and_global(
    conn: &Connection,
    scene_id: Option<i64>,
    preset: &ExportPresetRow,
) -> AppResult<ExportPresetRow> {
    let json = export_preset_json(preset)?;
    let tx = conn.unchecked_transaction()?;
    if let Some(id) = scene_id {
        summary_for(&tx, id)?;
        tx.execute(
            "INSERT INTO scene_export_presets (scene_id, settings_json, updated_at)
             VALUES (?1, ?2, strftime('%Y-%m-%d %H:%M:%f', 'now'))
             ON CONFLICT(scene_id) DO UPDATE SET
                settings_json = excluded.settings_json,
                updated_at = excluded.updated_at",
            params![id, json],
        )?;
    }
    tx.execute(
        "INSERT INTO export_global_preset (id, settings_json, updated_at)
         VALUES (1, ?1, strftime('%Y-%m-%d %H:%M:%f', 'now'))
         ON CONFLICT(id) DO UPDATE SET
            settings_json = excluded.settings_json,
            updated_at = excluded.updated_at",
        params![json],
    )?;
    tx.commit()?;
    Ok(preset.clone())
}

/// Newest export-history rows for a scene (max 20, newest first).
pub fn load_export_history(
    conn: &Connection,
    scene_id: i64,
) -> AppResult<Vec<ExportHistoryRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, scene_id, exported_at, target, object_count, file_name, path
         FROM scene_export_history WHERE scene_id = ?1
         ORDER BY id DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![scene_id, EXPORT_HISTORY_LOAD_LIMIT], |r| {
        Ok(ExportHistoryRow {
            id: r.get(0)?,
            scene_id: r.get(1)?,
            exported_at: r.get(2)?,
            target: r.get(3)?,
            object_count: r.get(4)?,
            file_name: r.get(5)?,
            path: r.get(6)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

/// Records one completed export, prunes the scene's history to the
/// 50 newest rows, and returns the newest 20 (same shape as load).
pub fn record_export_history(
    conn: &Connection,
    scene_id: i64,
    target: &str,
    object_count: i64,
    file_name: &str,
    path: &str,
) -> AppResult<Vec<ExportHistoryRow>> {
    validate_export_target(target)?;
    if object_count < 0 || object_count > i64::from(i32::MAX) {
        return Err(AppError::InvalidInput(format!(
            "objectCount riwayat ekspor {object_count} tidak valid (harus 0..={})",
            i32::MAX
        )));
    }
    let file_name = file_name.trim();
    if file_name.is_empty() || file_name.chars().count() > EXPORT_FILE_NAME_MAX {
        return Err(AppError::InvalidInput(format!(
            "fileName riwayat ekspor tidak boleh kosong dan maksimal {EXPORT_FILE_NAME_MAX} karakter"
        )));
    }
    let path = path.trim();
    if path.is_empty() || path.chars().count() > EXPORT_PATH_MAX {
        return Err(AppError::InvalidInput(format!(
            "path riwayat ekspor tidak boleh kosong dan maksimal {EXPORT_PATH_MAX} karakter"
        )));
    }
    summary_for(conn, scene_id)?;
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO scene_export_history (scene_id, target, object_count, file_name, path)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![scene_id, target, object_count, file_name, path],
    )?;
    tx.execute(
        "DELETE FROM scene_export_history
         WHERE scene_id = ?1 AND id NOT IN (
            SELECT id FROM scene_export_history
            WHERE scene_id = ?1 ORDER BY id DESC LIMIT ?2
         )",
        params![scene_id, EXPORT_HISTORY_KEEP],
    )?;
    tx.commit()?;
    load_export_history(conn, scene_id)
}

/// Draft storage key: one draft per saved scene, one for unsaved work.
pub fn draft_key_for(scene_id: Option<i64>) -> String {
    match scene_id {
        Some(id) => format!("scene:{id}"),
        None => "unsaved".to_string(),
    }
}

/// Writes (or replaces) the autosave draft for a scene / unsaved work.
/// The scene rows themselves are never touched. Objects are validated
/// to the manual-save standard before anything is stored.
pub fn draft_save(
    conn: &Connection,
    scene_id: Option<i64>,
    scene_name: &str,
    base_updated_at: &str,
    objects: &[SceneObjectRow],
    remove_buildings: &[SceneRemoveBuildingRow],
) -> AppResult<SceneDraftSummary> {
    validate_objects(objects)?;
    validate_remove_buildings(remove_buildings)?;
    if let Some(id) = scene_id {
        summary_for(conn, id)?;
    }
    let key = draft_key_for(scene_id);
    let objects_json = serde_json::to_string(objects)
        .map_err(|e| AppError::InvalidInput(format!("draft tidak bisa diserialisasi: {e}")))?;
    let remove_buildings_json = serde_json::to_string(remove_buildings)
        .map_err(|e| AppError::InvalidInput(format!("draft tidak bisa diserialisasi: {e}")))?;
    conn.execute(
        "INSERT INTO scene_drafts
            (draft_key, scene_id, scene_name, base_updated_at, objects_json, object_count,
             remove_buildings_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, strftime('%Y-%m-%d %H:%M:%f', 'now'))
         ON CONFLICT(draft_key) DO UPDATE SET
            scene_id = excluded.scene_id,
            scene_name = excluded.scene_name,
            base_updated_at = excluded.base_updated_at,
            objects_json = excluded.objects_json,
            object_count = excluded.object_count,
            remove_buildings_json = excluded.remove_buildings_json,
            updated_at = excluded.updated_at",
        params![
            key,
            scene_id,
            scene_name.trim(),
            base_updated_at,
            objects_json,
            objects.len() as i64,
            remove_buildings_json
        ],
    )?;
    draft_summary(conn, &key)?
        .ok_or_else(|| AppError::InvalidInput("draft gagal tersimpan".to_string()))
}

fn draft_summary(conn: &Connection, key: &str) -> AppResult<Option<SceneDraftSummary>> {
    let row = conn
        .query_row(
            "SELECT draft_key, scene_id, scene_name, base_updated_at, object_count, updated_at
             FROM scene_drafts WHERE draft_key = ?1",
            params![key],
            |r| {
                Ok(SceneDraftSummary {
                    draft_key: r.get(0)?,
                    scene_id: r.get(1)?,
                    scene_name: r.get(2)?,
                    base_updated_at: r.get(3)?,
                    object_count: r.get(4)?,
                    updated_at: r.get(5)?,
                })
            },
        )
        .optional()?;
    Ok(row)
}

/// All autosave drafts, newest first (metadata only).
pub fn draft_list(conn: &Connection) -> AppResult<Vec<SceneDraftSummary>> {
    let mut stmt = conn.prepare(
        "SELECT draft_key, scene_id, scene_name, base_updated_at, object_count, updated_at
         FROM scene_drafts ORDER BY updated_at DESC, draft_key ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(SceneDraftSummary {
            draft_key: r.get(0)?,
            scene_id: r.get(1)?,
            scene_name: r.get(2)?,
            base_updated_at: r.get(3)?,
            object_count: r.get(4)?,
            updated_at: r.get(5)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

/// Loads one draft with its objects. A corrupt payload is an honest
/// error, never a silently emptied scene.
pub fn draft_load(conn: &Connection, key: &str) -> AppResult<Option<SceneDraft>> {
    let row = conn
        .query_row(
            "SELECT draft_key, scene_id, scene_name, base_updated_at, objects_json,
                    object_count, updated_at, remove_buildings_json
             FROM scene_drafts WHERE draft_key = ?1",
            params![key],
            |r| {
                Ok((
                    SceneDraftSummary {
                        draft_key: r.get(0)?,
                        scene_id: r.get(1)?,
                        scene_name: r.get(2)?,
                        base_updated_at: r.get(3)?,
                        object_count: r.get(5)?,
                        updated_at: r.get(6)?,
                    },
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(7)?,
                ))
            },
        )
        .optional()?;
    let Some((summary, objects_json, remove_buildings_json)) = row else {
        return Ok(None);
    };
    let objects: Vec<SceneObjectRow> = serde_json::from_str(&objects_json).map_err(|e| {
        AppError::InvalidInput(format!("draft '{}' rusak dan tidak bisa dipulihkan: {e}", summary.draft_key))
    })?;
    validate_objects(&objects)?;
    let remove_buildings: Vec<SceneRemoveBuildingRow> =
        serde_json::from_str(&remove_buildings_json).map_err(|e| {
            AppError::InvalidInput(format!(
                "draft '{}' rusak dan tidak bisa dipulihkan: {e}",
                summary.draft_key
            ))
        })?;
    validate_remove_buildings(&remove_buildings)?;
    Ok(Some(SceneDraft {
        draft_key: summary.draft_key,
        scene_id: summary.scene_id,
        scene_name: summary.scene_name,
        base_updated_at: summary.base_updated_at,
        object_count: summary.object_count,
        updated_at: summary.updated_at,
        objects,
        remove_buildings,
    }))
}

/// Deletes one draft. Returns rows removed.
pub fn draft_clear(conn: &Connection, key: &str) -> AppResult<i64> {
    let changed = conn.execute(
        "DELETE FROM scene_drafts WHERE draft_key = ?1",
        params![key],
    )?;
    Ok(changed as i64)
}

/// Deletes a scene and its objects (ON DELETE CASCADE; the
/// connection enables `PRAGMA foreign_keys = ON`, see db::configure).
/// The export preset/history rows are also deleted explicitly first,
/// so they never outlive their scene even on a connection where the
/// pragma is off. Returns scene rows removed.
pub fn delete(conn: &Connection, id: i64) -> AppResult<i64> {
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM scene_export_presets WHERE scene_id = ?1",
        params![id],
    )?;
    tx.execute(
        "DELETE FROM scene_export_history WHERE scene_id = ?1",
        params![id],
    )?;
    let changed = tx.execute("DELETE FROM scenes WHERE id = ?1", params![id])?;
    tx.commit()?;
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
            locked: n % 2 == 0,
            group_name: if n < 3 { "gate".to_string() } else { String::new() },
            materials: Vec::new(),
        }
    }

    fn material(slot: i64, model_id: i64, txd: &str, texture: &str, color: i64) -> MaterialSlotRow {
        MaterialSlotRow {
            slot,
            kind: "texture".to_string(),
            model_id,
            txd_name: txd.to_string(),
            texture_name: texture.to_string(),
            color_argb: color,
            text: String::new(),
            material_size: 90,
            font_face: "Arial".to_string(),
            font_size: 24,
            bold: true,
            font_color_argb: COLOR_ARGB_MAX,
            back_color_argb: 0,
            text_alignment: 0,
        }
    }

    fn text_material(slot: i64, text: &str) -> MaterialSlotRow {
        MaterialSlotRow {
            kind: "text".to_string(),
            text: text.to_string(),
            ..material(slot, -1, "", "", 0)
        }
    }

    #[test]
    fn nested_groups_roundtrip_duplicate_and_invalid_rejected() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Bersarang", "").expect("create");
        let sep = GROUP_PATH_SEPARATOR;
        let mut a = item(0);
        a.group_name = format!("Rumah{sep}Lantai 1{sep}Dapur");
        let mut b = item(1);
        b.group_name = format!("Rumah{sep}Lantai 1");
        let mut c = item(2);
        c.group_name = "Gate".to_string();
        save(&conn, scene.id, &[a.clone(), b.clone(), c.clone()]).expect("save nested");
        let loaded = load(&conn, scene.id).expect("load");
        assert_eq!(loaded.objects, vec![a, b, c], "group paths round-trip verbatim");

        let group_rows = |scene_id: i64| -> Vec<(String, String, String, i64)> {
            let mut stmt = conn
                .prepare(
                    "SELECT path, name, parent_path, depth FROM scene_groups
                     WHERE scene_id = ?1 ORDER BY depth, path",
                )
                .unwrap();
            stmt.query_map(params![scene_id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
        };
        let rows = group_rows(scene.id);
        assert_eq!(rows.len(), 4, "ancestors materialized: {rows:?}");
        assert!(rows.contains(&("Gate".into(), "Gate".into(), String::new(), 1)));
        assert!(rows.contains(&(
            format!("Rumah{sep}Lantai 1{sep}Dapur"),
            "Dapur".into(),
            format!("Rumah{sep}Lantai 1"),
            3
        )));

        // Duplicate carries the tree; deleting the copy cascades it.
        let copy = duplicate(&conn, scene.id).expect("duplicate");
        assert_eq!(group_rows(copy.id), rows);
        delete(&conn, copy.id).expect("delete copy");
        assert!(group_rows(copy.id).is_empty(), "cascade on scene delete");

        // Invalid paths are rejected, never stored.
        for bad in [
            format!("Rumah{sep}{sep}Dapur"),
            format!("Rumah{sep}  "),
            (0..9).map(|i| format!("G{i}")).collect::<Vec<_>>().join(&sep.to_string()),
        ] {
            let mut bad_item = item(9);
            bad_item.group_name = bad;
            assert!(save(&conn, scene.id, &[bad_item]).is_err(), "invalid path rejected");
        }
        // Failed saves changed nothing.
        assert_eq!(group_rows(scene.id), rows);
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

    #[test]
    fn materials_roundtrip_duplicate_and_cascade() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Material", "").expect("create");
        let mut with_materials = item(1);
        with_materials.materials = vec![
            material(0, -1, "", "", 0x80FF_0000),
            material(1, 0, "", "", 0),
            material(15, 19379, "mattextures", "wallbrick", 0xFF11_2233),
        ];
        save(&conn, scene.id, &[item(0), with_materials.clone()]).expect("save");

        let loaded = load(&conn, scene.id).expect("load");
        assert_eq!(loaded.objects[0].materials, Vec::new(), "no-material object stays empty");
        assert_eq!(loaded.objects[1].materials, with_materials.materials);

        // Scene duplicate carries materials; deleting the original cascades.
        let copy = duplicate(&conn, scene.id).expect("duplicate");
        let copy_detail = load(&conn, copy.id).expect("load copy");
        assert_eq!(copy_detail.objects, loaded.objects);
        delete(&conn, scene.id).expect("delete original");
        let orphans: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM scene_object_materials m
                 LEFT JOIN scene_objects o ON o.id = m.scene_object_id WHERE o.id IS NULL",
                [],
                |r| r.get(0),
            )
            .expect("orphan count");
        assert_eq!(orphans, 0, "material rows must cascade with their object");
        assert_eq!(
            load(&conn, copy.id).expect("load copy after delete").objects[1].materials,
            with_materials.materials,
            "copy keeps its own material rows"
        );

        // Re-saving without materials clears the old slots (replace semantics).
        save(&conn, copy.id, &[item(1)]).expect("resave plain");
        assert_eq!(load(&conn, copy.id).expect("load").objects[0].materials, Vec::new());
    }

    #[test]
    fn save_rejects_invalid_materials() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Material invalid", "").expect("create");
        let cases: Vec<Vec<MaterialSlotRow>> = vec![
            vec![material(0, 100, "a", "b", 0), material(0, 101, "a", "c", 0)],
            vec![material(16, 100, "a", "b", 0)],
            vec![material(-1, 100, "a", "b", 0)],
            vec![material(0, -2, "", "", 0)],
            vec![material(0, 100, "", "b", 0)],
            vec![material(0, 100, "a", "  ", 0)],
            vec![material(0, -1, "", "", 4_294_967_296)],
            vec![material(0, -1, "", "", -1)],
            (0..17).map(|slot| material(slot % 16, -1, "", "", 0)).collect(),
        ];
        for materials in cases {
            let mut bad = item(1);
            bad.materials = materials;
            assert!(save(&conn, scene.id, &[bad]).is_err());
        }
        // Nothing was persisted by the rejected saves.
        assert_eq!(load(&conn, scene.id).expect("load").objects.len(), 0);
    }

    #[test]
    fn material_text_roundtrip_duplicate_and_mixed_kinds() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Material teks", "").expect("create");
        let mut obj = item(1);
        let mut text_slot = text_material(3, "  Selamat datang\n\"EVOSTATE\" 100% \\");
        text_slot.material_size = 140;
        text_slot.font_face = "Verdana".to_string();
        text_slot.font_size = 255;
        text_slot.bold = false;
        text_slot.font_color_argb = 0xFF11_2233;
        text_slot.back_color_argb = 0x8000_0000;
        text_slot.text_alignment = 1;
        // Mixed kinds on one object, slots unique across kinds; the text
        // is stored verbatim (spaces/newline/quote/percent/backslash).
        obj.materials = vec![
            material(0, 19379, "mattextures", "wallbrick", 0),
            text_slot,
            text_material(15, &"a".repeat(2048)),
        ];
        save(&conn, scene.id, &[obj.clone()]).expect("save mixed");
        let loaded = load(&conn, scene.id).expect("load");
        assert_eq!(loaded.objects[0].materials, obj.materials);

        let copy = duplicate(&conn, scene.id).expect("duplicate");
        assert_eq!(
            load(&conn, copy.id).expect("load copy").objects,
            loaded.objects,
            "scene duplicate carries text slots verbatim"
        );
    }

    #[test]
    fn save_rejects_invalid_material_text() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Teks invalid", "").expect("create");
        let mut cases: Vec<Vec<MaterialSlotRow>> = vec![
            // 2049 chars: rejected, never truncated.
            vec![text_material(0, &"a".repeat(2049))],
            // 1025 two-byte chars = 2050 UTF-8 bytes > 2048.
            vec![text_material(0, &"\u{e9}".repeat(1025))],
            vec![text_material(0, "kontrol\u{1}di teks")],
            // Duplicate slot across kinds.
            vec![material(0, -1, "", "", 0), text_material(0, "teks")],
            vec![MaterialSlotRow { kind: "hologram".to_string(), ..text_material(0, "teks") }],
        ];
        for patch in [
            |m: &mut MaterialSlotRow| m.material_size = 91,
            |m: &mut MaterialSlotRow| m.font_size = 256,
            |m: &mut MaterialSlotRow| m.font_size = -1,
            |m: &mut MaterialSlotRow| m.font_face = "  ".to_string(),
            |m: &mut MaterialSlotRow| m.font_face = "A".repeat(65),
            |m: &mut MaterialSlotRow| m.font_color_argb = 4_294_967_296,
            |m: &mut MaterialSlotRow| m.back_color_argb = -1,
            |m: &mut MaterialSlotRow| m.text_alignment = 3,
        ] {
            let mut bad = text_material(0, "teks");
            patch(&mut bad);
            cases.push(vec![bad]);
        }
        for materials in cases {
            let mut bad = item(1);
            bad.materials = materials;
            assert!(save(&conn, scene.id, &[bad]).is_err());
        }
        assert_eq!(load(&conn, scene.id).expect("load").objects.len(), 0);
        // Boundary values pass: 2048 bytes of two-byte chars, fontSize 0/255.
        let mut ok = item(1);
        let mut edge = text_material(0, &"\u{e9}".repeat(1024));
        edge.font_size = 0;
        ok.materials = vec![edge];
        save(&conn, scene.id, &[ok]).expect("boundary text saves");
    }

    #[test]
    fn old_payload_texture_slot_without_kind_deserializes() {
        // Pre-P7-3 frontend payload: texture slot without kind/text fields.
        let row: SceneObjectRow = serde_json::from_str(
            r#"{"instanceId":"a","entryName":"flowera.dff","modelId":325,
                "materials":[{"slot":1,"modelId":-1,"txdName":"","textureName":"","colorARGB":7}]}"#,
        )
        .expect("old payload");
        assert_eq!(row.materials.len(), 1);
        assert_eq!(row.materials[0].kind, "texture");
        assert_eq!(row.materials[0].color_argb, 7);
        assert_eq!(row.materials[0].material_size, 90);
        assert_eq!(row.materials[0].font_face, "Arial");
        assert_eq!(row.materials[0].font_size, 24);
        assert!(row.materials[0].bold);
        assert_eq!(row.materials[0].font_color_argb, COLOR_ARGB_MAX);
        // Serialized names must match the frontend exactly (colorARGB,
        // not serde's camelCase colorArgb), or colors reset across IPC.
        let json = serde_json::to_string(&row.materials[0]).expect("serialize");
        assert!(json.contains("\"colorARGB\":7"), "{json}");
        assert!(json.contains("\"fontColorARGB\":"), "{json}");
        assert!(json.contains("\"backColorARGB\":0"), "{json}");
        assert!(!json.contains("colorArgb"), "{json}");
    }

    fn bookmark(name: &str, camera: [f64; 3], target: [f64; 3]) -> SceneBookmarkRow {
        SceneBookmarkRow { id: None, name: name.to_string(), camera, target }
    }

    #[test]
    fn bookmarks_roundtrip_duplicate_and_cascade() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Area", "").expect("create");
        assert_eq!(load(&conn, scene.id).expect("load").bookmarks, Vec::new(),
            "pre-P9-6 scene loads with no bookmarks");

        let saved = save_bookmarks(&conn, scene.id, &[
            bookmark("  Dermaga  ", [1500.5, -2600.25, 40.0], [1500.0, -2593.0, 13.5]),
            bookmark("Bukit", [-100.0, 200.0, 90.0], [0.0, 0.0, 0.0]),
        ]).expect("save bookmarks");
        assert_eq!(saved.len(), 2);
        assert!(saved.iter().all(|b| b.id.is_some()), "persisted bookmarks carry ids");
        assert_eq!(saved[0].name, "Dermaga", "name is trimmed");
        assert_eq!(saved[0].camera, [1500.5, -2600.25, 40.0]);
        assert_eq!(load(&conn, scene.id).expect("load").bookmarks, saved);

        // Replace-all semantics: saving one bookmark drops the other.
        let one = save_bookmarks(&conn, scene.id, &[bookmark("Satu", [1.0, 2.0, 3.0], [0.0, 0.0, 0.0])])
            .expect("resave");
        assert_eq!(load(&conn, scene.id).expect("load").bookmarks, one);

        // Scene duplicate carries bookmarks; deleting the original cascades.
        let copy = duplicate(&conn, scene.id).expect("duplicate");
        let copy_bookmarks = load(&conn, copy.id).expect("load copy").bookmarks;
        assert_eq!(copy_bookmarks.len(), 1);
        assert_eq!(copy_bookmarks[0].name, "Satu");
        assert_ne!(copy_bookmarks[0].id, one[0].id);
        delete(&conn, scene.id).expect("delete original");
        let orphans: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM scene_bookmarks WHERE scene_id = ?1",
                params![scene.id],
                |r| r.get(0),
            )
            .expect("orphan count");
        assert_eq!(orphans, 0, "bookmarks cascade with their scene");
        assert_eq!(load(&conn, copy.id).expect("load copy").bookmarks.len(), 1);
    }

    #[test]
    fn save_bookmarks_rejects_invalid() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Bookmark invalid", "").expect("create");
        let cases: Vec<Vec<SceneBookmarkRow>> = vec![
            vec![bookmark("   ", [0.0; 3], [0.0; 3])],
            vec![bookmark(&"a".repeat(81), [0.0; 3], [0.0; 3])],
            vec![bookmark("Area", [0.0; 3], [0.0; 3]), bookmark("area", [1.0; 3], [0.0; 3])],
            vec![bookmark("Area", [f64::NAN, 0.0, 0.0], [0.0; 3])],
            vec![bookmark("Area", [0.0; 3], [20_001.0, 0.0, 0.0])],
            (0..101).map(|i| bookmark(&format!("Area {i}"), [0.0; 3], [0.0; 3])).collect(),
        ];
        for bookmarks in cases {
            assert!(save_bookmarks(&conn, scene.id, &bookmarks).is_err());
        }
        assert!(save_bookmarks(&conn, 9_999, &[]).is_err(), "unknown scene rejected");
        assert_eq!(load(&conn, scene.id).expect("load").bookmarks, Vec::new(),
            "rejected saves persist nothing");
    }

    #[test]
    fn draft_roundtrip_never_touches_scene_and_manual_save_clears_it() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Draft", "").expect("create");
        save(&conn, scene.id, &[item(0)]).expect("manual save");
        let base = load(&conn, scene.id).expect("load").updated_at;

        // Autosave a changed document: scene rows stay at the manual save.
        let summary = draft_save(&conn, Some(scene.id), "Draft", &base, &[item(0), item(1)], &[])
            .expect("draft save");
        assert_eq!(summary.draft_key, format!("scene:{}", scene.id));
        assert_eq!(summary.object_count, 2);
        assert_eq!(load(&conn, scene.id).expect("load").objects.len(), 1,
            "autosave must not overwrite the manual save");
        let listed = draft_list(&conn).expect("list drafts");
        assert_eq!(listed.len(), 1);
        let draft = draft_load(&conn, &summary.draft_key).expect("load draft").expect("draft exists");
        assert_eq!(draft.objects, vec![item(0), item(1)]);
        assert_eq!(draft.base_updated_at, base);

        // Replacing the draft keeps one row per scene.
        draft_save(&conn, Some(scene.id), "Draft", &base, &[item(2)], &[]).expect("draft replace");
        assert_eq!(draft_list(&conn).expect("list").len(), 1);
        assert_eq!(
            draft_load(&conn, &summary.draft_key).expect("load").expect("exists").objects,
            vec![item(2)]
        );

        // Manual save clears the draft atomically.
        save(&conn, scene.id, &[item(2)]).expect("manual save 2");
        assert_eq!(draft_list(&conn).expect("list").len(), 0,
            "manual save deletes the scene draft");
        assert!(draft_load(&conn, &summary.draft_key).expect("load").is_none());
    }

    #[test]
    fn unsaved_draft_and_validation_and_clear() {
        let conn = crate::db::open_in_memory().expect("db");
        let summary = draft_save(&conn, None, "Untitled Scene", "", &[item(3)], &[])
            .expect("unsaved draft");
        assert_eq!(summary.draft_key, "unsaved");
        assert_eq!(summary.scene_id, None);
        assert_eq!(
            draft_load(&conn, "unsaved").expect("load").expect("exists").objects,
            vec![item(3)]
        );

        // Draft objects are held to the manual-save standard.
        let mut bad = item(0);
        bad.x = f64::INFINITY;
        assert!(draft_save(&conn, None, "X", "", &[bad], &[]).is_err());
        assert!(draft_save(&conn, Some(9_999), "X", "", &[item(0)], &[]).is_err(),
            "draft for unknown scene rejected");
        // The good unsaved draft survived the rejected writes.
        assert_eq!(draft_list(&conn).expect("list").len(), 1);

        assert_eq!(draft_clear(&conn, "unsaved").expect("clear"), 1);
        assert_eq!(draft_clear(&conn, "unsaved").expect("clear again"), 0);
        assert!(draft_load(&conn, "unsaved").expect("load").is_none());

        // Deleting a scene cascades its draft.
        let scene = create(&conn, "Hapus", "").expect("create");
        draft_save(&conn, Some(scene.id), "Hapus", "", &[item(0)], &[]).expect("draft");
        delete(&conn, scene.id).expect("delete scene");
        assert_eq!(draft_list(&conn).expect("list").len(), 0);
    }

    fn removal(model_id: i64) -> SceneRemoveBuildingRow {
        SceneRemoveBuildingRow {
            id: None,
            model_id,
            x: 485.078,
            y: -172.141,
            z: 32.07,
            radius: 0.25,
        }
    }

    #[test]
    fn remove_buildings_roundtrip_duplicate_draft_and_cascade() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "House", "").expect("create");
        assert_eq!(load(&conn, scene.id).expect("load").remove_buildings, Vec::new(),
            "pre-feature scene loads with no remove buildings");

        let saved = save_remove_buildings(&conn, scene.id, &[removal(706), removal(1234)])
            .expect("save removals");
        assert_eq!(saved.len(), 2);
        assert!(saved.iter().all(|e| e.id.is_some()));
        assert_eq!(saved[0].model_id, 706);
        assert_eq!(saved[0].radius, 0.25);
        assert_eq!(load(&conn, scene.id).expect("load").remove_buildings, saved);

        // Draft carries removals without touching the manual save.
        draft_save(&conn, Some(scene.id), "House", "", &[item(0)], &[removal(999)])
            .expect("draft save");
        let draft = draft_load(&conn, &draft_key_for(Some(scene.id)))
            .expect("load draft").expect("draft exists");
        assert_eq!(draft.remove_buildings.len(), 1);
        assert_eq!(draft.remove_buildings[0].model_id, 999);
        assert_eq!(load(&conn, scene.id).expect("load").remove_buildings.len(), 2,
            "autosave must not overwrite manual removals");

        // Duplicate carries removals; deleting the original cascades.
        let copy = duplicate(&conn, scene.id).expect("duplicate");
        assert_eq!(load(&conn, copy.id).expect("load copy").remove_buildings.len(), 2);
        delete(&conn, scene.id).expect("delete original");
        let orphans: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM scene_remove_buildings WHERE scene_id = ?1",
                params![scene.id],
                |r| r.get(0),
            )
            .expect("orphan count");
        assert_eq!(orphans, 0, "remove buildings cascade with their scene");
        assert_eq!(load(&conn, copy.id).expect("load copy").remove_buildings.len(), 2);
    }

    #[test]
    fn save_remove_buildings_rejects_invalid() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Removal invalid", "").expect("create");
        let mut nan = removal(706);
        nan.x = f64::NAN;
        let mut neg_radius = removal(706);
        neg_radius.radius = -1.0;
        let cases: Vec<Vec<SceneRemoveBuildingRow>> = vec![
            vec![removal(0)],
            vec![removal(-5)],
            vec![removal(PAWN_CELL_MAX + 1)],
            vec![nan],
            vec![neg_radius],
        ];
        for entries in cases {
            assert!(save_remove_buildings(&conn, scene.id, &entries).is_err());
        }
        assert!(save_remove_buildings(&conn, 9_999, &[]).is_err(), "unknown scene rejected");
        assert_eq!(load(&conn, scene.id).expect("load").remove_buildings, Vec::new(),
            "rejected saves persist nothing");
    }

    fn export_preset() -> ExportPresetRow {
        ExportPresetRow {
            scope: "selected".to_string(),
            target: "streamer-ex".to_string(),
            precision: 4,
            comments: false,
            group_comments: true,
            player_id: 7,
            draw_distance: 250.5,
            world_id: 2,
            interior_id: 3,
            streamer_player_id: -1,
            stream_distance: 450.0,
            streamer_draw_distance: 0.0,
            area_id: -1,
            priority: 5,
            skip_invisible: false,
        }
    }

    #[test]
    fn export_preset_scene_and_global_roundtrip() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Ekspor", "").expect("create");
        // Pre-feature / never-exported scene: no preset, no history.
        let detail = load(&conn, scene.id).expect("load");
        assert_eq!(detail.export_preset, None);
        assert_eq!(detail.export_history, Vec::new());
        assert_eq!(load_global_export_preset(&conn).expect("global"), None);

        let preset = export_preset();
        let saved = save_export_preset_and_global(&conn, Some(scene.id), &preset)
            .expect("save scene+global");
        assert_eq!(saved, preset);
        assert_eq!(load_export_preset(&conn, scene.id).expect("load scene"), Some(preset.clone()));
        assert_eq!(load_global_export_preset(&conn).expect("load global"), Some(preset.clone()));
        assert_eq!(load(&conn, scene.id).expect("detail").export_preset, Some(preset.clone()));

        // Scene-only and global-only saves move only their own row.
        let mut scene_only = preset.clone();
        scene_only.target = "samp".to_string();
        save_export_preset(&conn, scene.id, &scene_only).expect("scene only");
        assert_eq!(load_global_export_preset(&conn).expect("global").unwrap().target, "streamer-ex");
        let mut global_only = preset.clone();
        global_only.scope = "all".to_string();
        save_global_export_preset(&conn, &global_only).expect("global only");
        assert_eq!(load_export_preset(&conn, scene.id).expect("scene").unwrap().scope, "selected");

        // scene_id None (never-saved work) updates only the global row.
        let mut unsaved = preset.clone();
        unsaved.precision = 6;
        save_export_preset_and_global(&conn, None, &unsaved).expect("unsaved");
        assert_eq!(load_global_export_preset(&conn).expect("global").unwrap().precision, 6);
        assert_eq!(load_export_preset(&conn, scene.id).expect("scene").unwrap().precision, 4);

        // Partial stored JSON takes the documented dialog defaults.
        conn.execute(
            "UPDATE export_global_preset SET settings_json = '{\"target\":\"player\"}' WHERE id = 1",
            [],
        )
        .unwrap();
        let partial = load_global_export_preset(&conn).expect("partial").unwrap();
        assert_eq!(partial.target, "player");
        assert_eq!(partial.scope, "all");
        assert_eq!(partial.precision, 3);
        assert!(partial.comments && partial.group_comments && partial.skip_invisible);
        assert_eq!(partial.stream_distance, 300.0);
        assert_eq!((partial.world_id, partial.area_id), (-1, -1));
    }

    #[test]
    fn export_preset_rejects_invalid_and_persists_nothing() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Ekspor invalid", "").expect("create");
        let base = export_preset();
        let mut cases: Vec<ExportPresetRow> = Vec::new();
        let mut bad = base.clone();
        bad.scope = "semua".to_string();
        cases.push(bad);
        let mut bad = base.clone();
        bad.target = "dynamic".to_string();
        cases.push(bad);
        for precision in [-1, 7] {
            let mut bad = base.clone();
            bad.precision = precision;
            cases.push(bad);
        }
        let mut bad = base.clone();
        bad.player_id = i64::from(i32::MAX) + 1;
        cases.push(bad);
        let mut bad = base.clone();
        bad.priority = i64::from(i32::MIN) - 1;
        cases.push(bad);
        for draw in [f64::NAN, f64::INFINITY, PAWN_FLOAT_MAX * 2.0] {
            let mut bad = base.clone();
            bad.draw_distance = draw;
            cases.push(bad);
        }
        let mut bad = base.clone();
        bad.stream_distance = f64::NEG_INFINITY;
        cases.push(bad);
        for preset in &cases {
            assert!(save_export_preset(&conn, scene.id, preset).is_err(), "{preset:?}");
            assert!(save_global_export_preset(&conn, preset).is_err(), "{preset:?}");
            assert!(save_export_preset_and_global(&conn, Some(scene.id), preset).is_err());
        }
        // Unknown scene: the combined save must not move the global row.
        assert!(save_export_preset_and_global(&conn, Some(9_999), &base).is_err());
        assert!(save_export_preset(&conn, 9_999, &base).is_err());
        assert_eq!(load_export_preset(&conn, scene.id).expect("scene"), None,
            "rejected saves persist nothing");
        assert_eq!(load_global_export_preset(&conn).expect("global"), None);
        // Corrupt stored JSON is an error, never a silent default.
        conn.execute(
            "INSERT INTO scene_export_presets (scene_id, settings_json) VALUES (?1, 'bukan json')",
            params![scene.id],
        )
        .unwrap();
        assert!(load_export_preset(&conn, scene.id).is_err());
    }

    #[test]
    fn export_history_record_prune_duplicate_and_cascade() {
        let conn = crate::db::open_in_memory().expect("db");
        let scene = create(&conn, "Riwayat", "").expect("create");
        save_export_preset(&conn, scene.id, &export_preset()).expect("preset");

        let history = record_export_history(
            &conn, scene.id, "streamer", 351, "house.pwn", "C:/exports/house.pwn",
        )
        .expect("record");
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].scene_id, scene.id);
        assert_eq!(history[0].target, "streamer");
        assert_eq!(history[0].object_count, 351);
        assert_eq!(history[0].file_name, "house.pwn");
        assert_eq!(history[0].path, "C:/exports/house.pwn");
        assert!(!history[0].exported_at.is_empty(), "exported_at defaults to now");
        assert_eq!(load(&conn, scene.id).expect("detail").export_history, history);

        // Invalid records are rejected and persist nothing.
        for (target, count, file, path) in [
            ("dynamic", 1, "a.pwn", "C:/a.pwn"),
            ("samp", -1, "a.pwn", "C:/a.pwn"),
            ("samp", 1, "   ", "C:/a.pwn"),
            ("samp", 1, "a.pwn", ""),
        ] {
            assert!(record_export_history(&conn, scene.id, target, count, file, path).is_err());
        }
        assert!(record_export_history(&conn, 9_999, "samp", 1, "a.pwn", "C:/a.pwn").is_err());
        assert_eq!(load_export_history(&conn, scene.id).expect("history").len(), 1);

        // 55 more records: stored pruned to 50, load returns newest 20.
        for n in 0..55 {
            record_export_history(
                &conn, scene.id, "player", n, &format!("f{n}.pwn"), &format!("C:/e/f{n}.pwn"),
            )
            .expect("record many");
        }
        let stored: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM scene_export_history WHERE scene_id = ?1",
                params![scene.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stored, EXPORT_HISTORY_KEEP, "pruned to the 50 newest");
        let newest = load_export_history(&conn, scene.id).expect("newest");
        assert_eq!(newest.len(), 20);
        assert_eq!(newest[0].file_name, "f54.pwn", "newest first");
        assert_eq!(newest[19].file_name, "f35.pwn");

        // Duplicate copies the preset only, never the history.
        let copy = duplicate(&conn, scene.id).expect("duplicate");
        let copy_detail = load(&conn, copy.id).expect("load copy");
        assert_eq!(copy_detail.export_preset, Some(export_preset()));
        assert_eq!(copy_detail.export_history, Vec::new(),
            "history must not follow the copy");

        // Delete cascades preset + history of the original only.
        delete(&conn, scene.id).expect("delete original");
        for table in ["scene_export_presets", "scene_export_history"] {
            let orphans: i64 = conn
                .query_row(
                    &format!("SELECT COUNT(*) FROM {table} WHERE scene_id = ?1"),
                    params![scene.id],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(orphans, 0, "{table} cascades with its scene");
        }
        assert_eq!(load(&conn, copy.id).expect("copy survives").export_preset,
            Some(export_preset()));
    }

    #[test]
    fn old_payload_without_materials_field_deserializes() {
        // Pre-P7-2 frontend payload: no `materials` key at all.
        let row: SceneObjectRow = serde_json::from_str(
            r#"{"instanceId":"a","entryName":"flowera.dff","modelId":325}"#,
        )
        .expect("old payload");
        assert_eq!(row.materials, Vec::new());
        assert!(row.visible);
        // Pre-P9-1 payload: no `locked` key loads unlocked.
        assert!(!row.locked);
        assert_eq!(row.sx, 1.0);
    }
}
