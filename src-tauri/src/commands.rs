use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::State;

use crate::assets::models::{
    AssetOverview, IdeImportSummary, IdeModelPage, IdeModelQuery, ImgEntryPage, ImgEntryQuery,
    ImgImportSummary,
};
use crate::assets::explorer::{
    ExplorerPage, ExplorerQuery, FavoriteRow, GlbCacheInfo, ModelDetails, PawnPresetInput,
    PawnPresetRow, TexturePage,
};
use crate::assets::summary::{
    ColEntrySummary, ColSummary, ConversionRow, DffSummary, GeometrySummary, RasterSummary,
    TxdSummary,
};
use crate::assets::{col, convert, dff, explorer, img, query, store, txd};
use crate::db::{objects, Database};
use crate::error::{AppError, AppResult};
use crate::models::{CategoryCount, DbStatus, ObjectRecord, SearchRequest, SearchResult};

type DbState<'a> = State<'a, Mutex<Database>>;
type CancelState<'a> = State<'a, AtomicBool>;

fn database<'a>(state: &'a DbState<'a>) -> AppResult<std::sync::MutexGuard<'a, Database>> {
    state
        .lock()
        .map_err(|_| AppError::State("state mutex poisoned".to_string()))
}

fn resolve_input_path(raw: &str) -> AppResult<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidInput("path is empty".to_string()));
    }
    let path = PathBuf::from(trimmed);
    if !path.exists() {
        return Err(AppError::InvalidInput(format!(
            "path does not exist: {}",
            path.display()
        )));
    }
    if !path.is_file() {
        return Err(AppError::InvalidInput(format!(
            "path is not a file: {}",
            path.display()
        )));
    }
    Ok(path)
}

// ----------------------------------------------------------------- Phase 1 IPC

#[tauri::command]
pub fn db_status(state: DbState<'_>) -> AppResult<DbStatus> {
    let db = database(&state)?;
    let conn = db.lock()?;
    objects::db_status(&conn, db.path())
}

#[tauri::command]
pub fn search_objects(state: DbState<'_>, request: SearchRequest) -> AppResult<SearchResult> {
    let db = database(&state)?;
    let conn = db.lock()?;
    objects::search(&conn, &request)
}

#[tauri::command]
pub fn get_object(state: DbState<'_>, model_id: i64) -> AppResult<Option<ObjectRecord>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    objects::get_object(&conn, model_id)
}

#[tauri::command]
pub fn list_categories(state: DbState<'_>) -> AppResult<Vec<CategoryCount>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    objects::list_categories(&conn)
}

// ----------------------------------------------------------------- Phase 2 IPC

#[tauri::command]
pub fn scan_img_archive(
    state: DbState<'_>,
    cancel: CancelState<'_>,
    path: String,
) -> AppResult<ImgImportSummary> {
    let resolved = resolve_input_path(&path)?;
    cancel.store(false, Ordering::SeqCst);
    let db = database(&state)?;
    let mut conn = db.lock()?;
    store::import_img(&mut conn, &resolved, &cancel)
}

#[tauri::command]
pub fn import_ide_file(
    state: DbState<'_>,
    cancel: CancelState<'_>,
    path: String,
) -> AppResult<IdeImportSummary> {
    let resolved = resolve_input_path(&path)?;
    cancel.store(false, Ordering::SeqCst);
    let db = database(&state)?;
    let mut conn = db.lock()?;
    store::import_ide(&mut conn, &resolved, &cancel)
}

#[tauri::command]
pub fn cancel_import(cancel: CancelState<'_>) -> bool {
    cancel.store(true, Ordering::SeqCst);
    true
}

#[tauri::command]
pub fn asset_overview(state: DbState<'_>) -> AppResult<AssetOverview> {
    let db = database(&state)?;
    let conn = db.lock()?;
    query::overview(&conn)
}

#[tauri::command]
pub fn list_img_entries(state: DbState<'_>, query: ImgEntryQuery) -> AppResult<ImgEntryPage> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::assets::query::list_img_entries(&conn, &query)
}

#[tauri::command]
pub fn list_ide_models(state: DbState<'_>, query: IdeModelQuery) -> AppResult<IdeModelPage> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::assets::query::list_ide_models(&conn, &query)
}

// ------------------------------------------------- Phase 2 advanced IPC

fn read_entry_bytes(conn: &rusqlite::Connection, entry_name: &str) -> AppResult<Vec<u8>> {
    let row: Option<(String, i64, i64)> = conn
        .query_row(
            "SELECT s.path, e.offset_bytes, e.size_bytes
             FROM img_entries e
             JOIN asset_sources s ON s.id = e.source_id
             WHERE e.name_lower = ?1 AND e.bounds_ok = 1
             ORDER BY e.id DESC LIMIT 1",
            [entry_name.to_ascii_lowercase()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok();
    let Some((path, offset, size)) = row else {
        return Err(AppError::InvalidInput(format!(
            "IMG entry '{entry_name}' not found in scanned archives"
        )));
    };
    crate::assets::convert::read_at(
        std::path::Path::new(&path),
        offset as u64,
        size as u64,
    )
}

#[tauri::command]
pub fn decode_dff_entry(state: DbState<'_>, entry_name: String) -> AppResult<DffSummary> {
    let db = database(&state)?;
    let conn = db.lock()?;
    let bytes = read_entry_bytes(&conn, &entry_name)?;
    let dff = dff::parse(&bytes)?;

    let geometries: Vec<GeometrySummary> = dff
        .geometries
        .iter()
        .map(|g| GeometrySummary {
            flags: g.flags,
            num_textures: g.num_textures,
            vertices: g.positions.len() as i64,
            triangles: g.triangles.len() as i64,
            normals: g.normals.len() as i64,
            has_normals: g.has_normals,
            prelit: g.prelit.len() as i64,
            materials: g.materials.len() as i64,
            uv_sets: g.uvs.len() as i64,
            bounding_sphere: g.bounding_sphere,
            bbox_min: g.bounding_box[0],
            bbox_max: g.bounding_box[1],
            texture_names: g
                .materials
                .iter()
                .filter_map(|m| m.texture_name.clone())
                .collect(),
        })
        .collect();

    let material_count: i64 = dff.geometries.iter().map(|g| g.materials.len() as i64).sum();
    let vertex_count: i64 = dff.geometries.iter().map(|g| g.positions.len() as i64).sum();
    let triangle_count: i64 = dff.geometries.iter().map(|g| g.triangles.len() as i64).sum();

    Ok(DffSummary {
        entry_name,
        version: dff.version,
        frames: dff.frames.len() as i64,
        frame_names: dff.frames.iter().map(|f| f.name.clone()).collect(),
        geometries: geometries.len() as i64,
        atomics: dff.atomics.len() as i64,
        vertices: vertex_count,
        triangles: triangle_count,
        materials: material_count,
        geometry: geometries,
        warnings: dff.warnings,
    })
}

#[tauri::command]
pub fn decode_txd_entry(state: DbState<'_>, entry_name: String) -> AppResult<TxdSummary> {
    let db = database(&state)?;
    let conn = db.lock()?;
    let bytes = read_entry_bytes(&conn, &entry_name)?;
    let txd = txd::parse(&bytes)?;

    let mut textures = Vec::new();
    let mut decoded = 0i64;
    let mut unsupported = 0i64;

    for tex in &txd.textures {
        for raster in &tex.rasters {
            let format = txd::format_status(raster).to_string();
            let raw = &bytes[raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
            let status = match txd::decode_rgba8(raster, raw) {
                Ok(Some(pixels)) => {
                    decoded += 1;
                    let _ = pixels.len();
                    format!("decoded:{format}")
                }
                Ok(None) => {
                    unsupported += 1;
                    "unsupported".to_string()
                }
                Err(err) => {
                    unsupported += 1;
                    format!("error:{err}")
                }
            };
            textures.push(RasterSummary {
                name: tex.name.clone(),
                mask_name: tex.mask_name.clone(),
                width: raster.width,
                height: raster.height,
                depth: raster.depth,
                levels: raster.levels,
                d3d_format: format!("0x{:X}", raster.d3d_format),
                raster_format: format!("0x{:X}", raster.raster_format),
                compression: raster.compression,
                data_size: raster.data_size,
                status,
            });
        }
    }

    Ok(TxdSummary {
        entry_name,
        version: txd.version,
        textures: txd.textures.len() as i64,
        rasters: textures.len() as i64,
        decoded_rasters: decoded,
        unsupported_rasters: unsupported,
        items: textures,
        warnings: txd.warnings,
    })
}

#[tauri::command]
pub fn decode_col_entry(state: DbState<'_>, entry_name: String) -> AppResult<ColSummary> {
    let db = database(&state)?;
    let conn = db.lock()?;
    let bytes = read_entry_bytes(&conn, &entry_name)?;
    let archive = col::parse(&bytes)?;

    let entries: Vec<ColEntrySummary> = archive
        .models
        .iter()
        .map(|m| {
            let body = m.body.as_ref();
            ColEntrySummary {
                magic: m.magic.clone(),
                name: m.name.clone(),
                model_id: m.model_id,
                flags: m.flags,
                bbox_min: m.bbox_min,
                bbox_max: m.bbox_max,
                bounding_sphere: m.bounding_sphere,
                body_bytes: m.body_bytes as i64,
                body_supported: m.body_supported,
                body_status: m.body_status.clone(),
                vertex_count: m.vertex_count() as i64,
                face_count: m.face_count() as i64,
                face_group_count: m.face_group_count() as i64,
                shadow_face_count: m.shadow_face_count() as i64,
                collision_spheres: body.map(|b| b.spheres.len()).unwrap_or(0) as i64,
                collision_boxes: body.map(|b| b.boxes.len()).unwrap_or(0) as i64,
                padding_bytes: body.map(|b| b.padding_bytes).unwrap_or(0) as i64,
                trailing_bytes: body.map(|b| b.trailing_bytes).unwrap_or(0) as i64,
            }
        })
        .collect();

    Ok(ColSummary {
        entry_name,
        magic: archive.magic,
        models: entries.len() as i64,
        entries,
        warnings: archive.warnings,
    })
}

#[tauri::command]
pub fn convert_entry_to_glb(
    state: DbState<'_>,
    cancel: CancelState<'_>,
    entry_name: String,
    out_dir: Option<String>,
) -> AppResult<convert::ConvertResult> {
    let db = database(&state)?;
    let conn = db.lock()?;

    let row: Option<(String, i64, i64)> = conn
        .query_row(
            "SELECT s.path, e.offset_bytes, e.size_bytes
             FROM img_entries e
             JOIN asset_sources s ON s.id = e.source_id
             WHERE e.name_lower = ?1 AND e.bounds_ok = 1
             ORDER BY e.id DESC LIMIT 1",
            [entry_name.to_ascii_lowercase()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok();
    let Some((path, _offset, _size)) = row else {
        return Err(AppError::InvalidInput(format!(
            "IMG entry '{entry_name}' not found in scanned archives"
        )));
    };

    let target_dir = match out_dir {
        Some(dir) if !dir.trim().is_empty() => std::path::PathBuf::from(dir),
        _ => convert::default_output_dir(),
    };

    convert::convert_entry(
        &conn,
        std::path::Path::new(&path),
        &entry_name,
        &target_dir,
        &cancel,
    )
}

#[tauri::command]
pub fn list_conversions(state: DbState<'_>) -> AppResult<Vec<ConversionRow>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    convert::list_conversions(&conn)
}

/// Header probe for a single IMG entry payload: identifies RenderWare chunk
/// type or COL magic. Not a geometry/texture parser.
#[tauri::command]
pub fn probe_img_entry(
    state: DbState<'_>,
    source_id: i64,
    offset_bytes: i64,
) -> AppResult<img::RwProbe> {
    let db = database(&state)?;
    let conn = db.lock()?;
    let path: String = conn.query_row(
        "SELECT path FROM asset_sources WHERE id = ?1 AND kind = 'img'",
        [source_id],
        |row| row.get(0),
    )?;
    img::probe_rw(&PathBuf::from(path), offset_bytes.max(0) as u64)
}

// ------------------------------------------------------ Phase 3 IPC (viewer)

#[tauri::command]
pub fn explorer_models(state: DbState<'_>, request: ExplorerQuery) -> AppResult<ExplorerPage> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::explorer_models(&conn, &request)
}

#[tauri::command]
pub fn model_details(state: DbState<'_>, entry_name: String) -> AppResult<ModelDetails> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::model_details(&conn, &entry_name)
}

#[tauri::command]
pub fn ensure_glb(
    state: DbState<'_>,
    cancel: CancelState<'_>,
    entry_name: String,
) -> AppResult<convert::ConvertResult> {
    let db = database(&state)?;
    let conn = db.lock()?;
    let archive = archive_for_entry(&conn, &entry_name)?;
    cancel.store(false, Ordering::SeqCst);
    let out_dir = convert::default_output_dir();
    convert::convert_entry(&conn, &archive, &entry_name, &out_dir, &cancel)
}

/// Returns the raw GLB bytes for the WebView (Tauri 2 raw IPC response).
/// The bytes are read from the conversion cache file; no filesystem plugin or
/// network access is involved.
#[tauri::command]
pub fn read_glb_bytes(state: DbState<'_>, entry_name: String) -> Result<tauri::ipc::Response, String> {
    let db = database(&state).map_err(|e| e.to_string())?;
    let conn = db.lock().map_err(|_| "database mutex poisoned".to_string())?;

    let path: Option<String> = conn
        .query_row(
            "SELECT output_path FROM conversion_cache
             WHERE entry_name = ?1 COLLATE NOCASE AND status = 'ok'
             ORDER BY id DESC LIMIT 1",
            rusqlite::params![entry_name],
            |r| r.get(0),
        )
        .ok()
        .flatten()
        .filter(|p: &String| !p.is_empty());
    let Some(path) = path else {
        return Err(format!(
            "GLB untuk '{entry_name}' belum ada; jalankan konversi terlebih dahulu"
        ));
    };
    let bytes = std::fs::read(&path)
        .map_err(|e| format!("gagal membaca GLB cache '{path}': {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn glb_texture_info(
    state: DbState<'_>,
    entry_name: String,
    query: String,
    limit: Option<i64>,
    offset: Option<i64>,
) -> AppResult<TexturePage> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::glb_texture_info(&conn, &entry_name, &query, limit, offset)
}

#[tauri::command]
pub fn texture_thumbnail(
    state: DbState<'_>,
    txd_entry: String,
    raster_name: String,
) -> AppResult<String> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::texture_thumbnail(&conn, &txd_entry, &raster_name)
}

#[tauri::command]
pub fn texture_browser(
    state: DbState<'_>,
    txd_entry: String,
    query: String,
    limit: Option<i64>,
    offset: Option<i64>,
) -> AppResult<TexturePage> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::glb_texture_info(&conn, &txd_entry, &query, limit, offset)
}

#[tauri::command]
pub fn glb_cache_info(state: DbState<'_>) -> AppResult<GlbCacheInfo> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::glb_cache_info(&conn)
}

#[tauri::command]
pub fn clear_glb_cache(state: DbState<'_>, entry_name: Option<String>) -> AppResult<i64> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::clear_glb_cache(&conn, entry_name.as_deref())
}

#[tauri::command]
pub fn favorites_list(state: DbState<'_>) -> AppResult<Vec<FavoriteRow>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::favorites_list(&conn)
}

#[tauri::command]
pub fn favorites_toggle(
    state: DbState<'_>,
    model_id: Option<i64>,
    entry_name: String,
    label: String,
) -> AppResult<bool> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::favorites_toggle(&conn, model_id, &entry_name, &label)
}

#[tauri::command]
pub fn pawn_preset_save(state: DbState<'_>, input: PawnPresetInput) -> AppResult<PawnPresetRow> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::pawn_preset_save(&conn, &input)
}

#[tauri::command]
pub fn pawn_preset_list(state: DbState<'_>) -> AppResult<Vec<PawnPresetRow>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::pawn_preset_list(&conn)
}

#[tauri::command]
pub fn pawn_preset_delete(state: DbState<'_>, id: i64) -> AppResult<i64> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::pawn_preset_delete(&conn, id)
}

fn archive_for_entry(
    conn: &rusqlite::Connection,
    entry_name: &str,
) -> AppResult<std::path::PathBuf> {
    let path: Option<String> = conn
        .query_row(
            "SELECT s.path FROM img_entries e
             JOIN asset_sources s ON s.id = e.source_id
             WHERE e.name_lower = ?1 AND e.bounds_ok = 1
             ORDER BY e.id DESC LIMIT 1",
            rusqlite::params![entry_name.to_ascii_lowercase()],
            |r| r.get(0),
        )
        .ok();
    match path {
        Some(p) => Ok(PathBuf::from(p)),
        None => Err(AppError::InvalidInput(format!(
            "IMG entry '{entry_name}' not found in scanned archives"
        ))),
    }
}

// ------------------------------------------------------ Phase 4 IPC (scenes)

#[tauri::command]
pub fn scene_list(state: DbState<'_>) -> AppResult<Vec<crate::scenes::SceneSummary>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::list(&conn)
}

#[tauri::command]
pub fn scene_create(
    state: DbState<'_>,
    name: String,
    description: Option<String>,
) -> AppResult<crate::scenes::SceneSummary> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::create(&conn, &name, description.as_deref().unwrap_or(""))
}

#[tauri::command]
pub fn scene_load(state: DbState<'_>, scene_id: i64) -> AppResult<crate::scenes::SceneDetail> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::load(&conn, scene_id)
}

#[tauri::command]
pub fn scene_save(
    state: DbState<'_>,
    scene_id: i64,
    objects: Vec<crate::scenes::SceneObjectRow>,
) -> AppResult<crate::scenes::SceneSummary> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::save(&conn, scene_id, &objects)
}

#[tauri::command]
pub fn scene_rename(
    state: DbState<'_>,
    scene_id: i64,
    name: String,
) -> AppResult<crate::scenes::SceneSummary> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::rename(&conn, scene_id, &name)
}

#[tauri::command]
pub fn scene_duplicate(
    state: DbState<'_>,
    scene_id: i64,
) -> AppResult<crate::scenes::SceneSummary> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::duplicate(&conn, scene_id)
}

#[tauri::command]
pub fn scene_delete(state: DbState<'_>, scene_id: i64) -> AppResult<i64> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::delete(&conn, scene_id)
}

/// Writes Pawn export text into `Documents/GTA SA-MP Object Explorer/exports`.
/// No filesystem plugin is involved; the path is resolved on the Rust side and
/// returned to the UI so the status bar can show where the file landed.
#[tauri::command]
pub fn export_pawn_file(
    app: tauri::AppHandle,
    file_name: String,
    content: String,
) -> AppResult<String> {
    use tauri::Manager;

    if content.len() > 8 * 1024 * 1024 {
        return Err(AppError::InvalidInput(
            "konten export melebihi 8 MB".to_string(),
        ));
    }

    // Keep only a safe leaf name: no path separators, no parent traversal.
    let raw = file_name.trim().trim_matches(|c| c == '"' || c == '\'');
    let leaf: String = raw
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let mut name = leaf.trim().trim_matches('.').to_string();
    if name.is_empty() {
        name = "mapping".to_string();
    }
    if !name.to_ascii_lowercase().ends_with(".pwn") {
        name.push_str(".pwn");
    }
    if name.chars().count() > 120 {
        name = name.chars().take(116).collect::<String>() + ".pwn";
    }

    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|err| AppError::AppData(err.to_string()))?;
    let dir = base
        .join("GTA SA-MP Object Explorer")
        .join("exports");
    std::fs::create_dir_all(&dir)?;
    let path = dir.join(&name);
    std::fs::write(&path, content.as_bytes())?;
    Ok(path.to_string_lossy().to_string())
}

// ------------------------------------------------- Phase 5 IPC (IDE catalogue)

/// Discovers IDE files from a `gta.dat` (references + install root + SA-MP
/// folder) and stores a snapshot. Read-only on the game files.
#[tauri::command]
pub fn ide_discover(
    state: DbState<'_>,
    path: String,
) -> AppResult<crate::ide_catalog::IdeDiscovery> {
    let resolved = resolve_input_path(&path)?;
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::ide_catalog::discover(&conn, &resolved)
}

#[tauri::command]
pub fn ide_latest_discovery(
    state: DbState<'_>,
) -> AppResult<Option<crate::ide_catalog::IdeDiscovery>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::ide_catalog::latest_discovery(&conn)
}

/// Coverage of imported IDE definitions against the scanned IMG archives:
/// unique Model IDs, duplicate IDs, missing DFF/TXD/COL and unresolved DFFs.
#[tauri::command]
pub fn ide_coverage(state: DbState<'_>) -> AppResult<crate::ide_catalog::IdeCoverage> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::ide_catalog::coverage(&conn)
}

