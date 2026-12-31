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
    ColEntrySummary, ColSummary, CollisionBoxOut, CollisionFaceGroupOut, CollisionMeshOut,
    CollisionModelOut, CollisionPayload, CollisionShadowOut, CollisionSphereOut, ConversionRow,
    DffSummary, GeometrySummary, RasterSummary, TxdSummary,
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

// async: runs off the main thread so cancel_import can land mid-run;
// synchronous Tauri commands block the main thread (cancel-safety).
#[tauri::command(async)]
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

// async: runs off the main thread so cancel_import can land mid-run;
// synchronous Tauri commands block the main thread (cancel-safety).
#[tauri::command(async)]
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
    // P6-3 resolver winner (baseline: newest scan row won).
    crate::assets::convert::read_at_entry(conn, entry_name)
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

/// Hard cap on faces shipped to the viewer per COL entry (mesh + shadow,
/// summed over every model in the entry). Above this the IPC payload and the
/// non-indexed viewer geometry get unwieldy, so the command fails clearly
/// instead of truncating geometry silently.
pub const MAX_PAYLOAD_FACES: usize = 120_000;

/// Pure payload builder (no DB) so it can be unit-tested directly.
///
/// Decisions, kept consistent for every model:
/// * `body == None` (malformed/unsupported) → empty spheres/boxes/face
///   groups, `mesh`/`shadow` = `None`, `body_status` passed through as-is.
///   No geometry is ever fabricated.
/// * `material_min/max` come from mesh face materials; when a model has no
///   faces they fall back to the sphere/box surface material byte
///   (`surface[0]`, same byte range per COL_FORMAT_RESEARCH.md); when it has
///   neither they are `None`. Shadow face materials are excluded — the
///   shadow mesh is an overlay, not the collision surface.
/// * `total_faces`/`total_vertices` count the collision mesh only (shadow
///   excluded), matching the corpus totals in COL_FORMAT_RESEARCH.md; the
///   face cap above is the one place mesh+shadow are summed.
/// * `unsupported_models` counts every model whose body was not decoded
///   (unsupported *and* malformed); per-model `body_status` says which.
pub fn build_collision_payload(
    entry_name: &str,
    archive: &col::ColArchive,
) -> AppResult<CollisionPayload> {
    let payload_faces: usize = archive
        .models
        .iter()
        .map(|m| m.face_count() + m.shadow_face_count())
        .sum();
    if payload_faces > MAX_PAYLOAD_FACES {
        return Err(AppError::Format(format!(
            "collision payload for '{entry_name}' has {payload_faces} faces (mesh+shadow),              exceeding MAX_PAYLOAD_FACES={MAX_PAYLOAD_FACES}; payload ditolak, geometri tidak dipotong diam-diam"
        )));
    }

    let mut total_vertices = 0i64;
    let mut total_faces = 0i64;
    let mut total_spheres = 0i64;
    let mut total_boxes = 0i64;
    let mut supported_models = 0i64;

    let models: Vec<CollisionModelOut> = archive
        .models
        .iter()
        .map(|m| {
            if m.body_supported {
                supported_models += 1;
            }
            let Some(body) = m.body.as_ref() else {
                return CollisionModelOut {
                    magic: m.magic.clone(),
                    name: m.name.clone(),
                    model_id: m.model_id,
                    flags: m.flags,
                    bbox_min: m.bbox_min,
                    bbox_max: m.bbox_max,
                    bounding_sphere: m.bounding_sphere,
                    body_supported: m.body_supported,
                    body_status: m.body_status.clone(),
                    body_bytes: m.body_bytes as i64,
                    spheres: Vec::new(),
                    boxes: Vec::new(),
                    mesh: None,
                    face_groups: Vec::new(),
                    shadow: None,
                    material_min: None,
                    material_max: None,
                    padding_bytes: 0,
                    trailing_bytes: 0,
                    warnings: Vec::new(),
                };
            };

            total_vertices += body.vertices.len() as i64;
            total_faces += body.faces.len() as i64;
            total_spheres += body.spheres.len() as i64;
            total_boxes += body.boxes.len() as i64;

            let material_range = if !body.faces.is_empty() {
                let mut it = body.faces.iter().map(|f| f.material);
                let first = it.next().unwrap_or(0);
                Some(it.fold((first, first), |(lo, hi), v| (lo.min(v), hi.max(v))))
            } else {
                let mut it = body
                    .spheres
                    .iter()
                    .map(|s| s.surface[0])
                    .chain(body.boxes.iter().map(|b| b.surface[0]));
                it.next().map(|first| {
                    it.fold((first, first), |(lo, hi), v| (lo.min(v), hi.max(v)))
                })
            };

            let mesh = if body.faces.is_empty() {
                None
            } else {
                Some(CollisionMeshOut {
                    positions: body.vertices.iter().flat_map(|v| *v).collect(),
                    indices: body
                        .faces
                        .iter()
                        .flat_map(|f| f.indices.map(|i| i as u32))
                        .collect(),
                    face_materials: body.faces.iter().map(|f| f.material).collect(),
                    face_lights: body.faces.iter().map(|f| f.light).collect(),
                    vertex_count: body.vertices.len() as i64,
                    face_count: body.faces.len() as i64,
                })
            };
            let shadow = body.shadow.as_ref().filter(|sh| !sh.faces.is_empty()).map(|sh| {
                CollisionShadowOut {
                    positions: sh.vertices.iter().flat_map(|v| *v).collect(),
                    indices: sh
                        .faces
                        .iter()
                        .flat_map(|f| f.indices.map(|i| i as u32))
                        .collect(),
                    face_materials: sh.faces.iter().map(|f| f.material).collect(),
                }
            });

            CollisionModelOut {
                magic: m.magic.clone(),
                name: m.name.clone(),
                model_id: m.model_id,
                flags: m.flags,
                bbox_min: m.bbox_min,
                bbox_max: m.bbox_max,
                bounding_sphere: m.bounding_sphere,
                body_supported: m.body_supported,
                body_status: m.body_status.clone(),
                body_bytes: m.body_bytes as i64,
                spheres: body
                    .spheres
                    .iter()
                    .map(|s| CollisionSphereOut {
                        center: s.center,
                        radius: s.radius,
                        surface: s.surface,
                    })
                    .collect(),
                boxes: body
                    .boxes
                    .iter()
                    .map(|b| CollisionBoxOut {
                        min: b.min,
                        max: b.max,
                        surface: b.surface,
                    })
                    .collect(),
                mesh,
                face_groups: body
                    .face_groups
                    .iter()
                    .map(|g| CollisionFaceGroupOut {
                        min: g.min,
                        max: g.max,
                        start_face: g.start_face,
                        end_face: g.end_face,
                    })
                    .collect(),
                shadow,
                material_min: material_range.map(|(lo, _)| lo),
                material_max: material_range.map(|(_, hi)| hi),
                padding_bytes: body.padding_bytes as i64,
                trailing_bytes: body.trailing_bytes as i64,
                warnings: body.warnings.clone(),
            }
        })
        .collect();

    let unsupported_models = models.len() as i64 - supported_models;
    Ok(CollisionPayload {
        entry_name: entry_name.to_string(),
        magic: archive.magic.clone(),
        models,
        warnings: archive.warnings.clone(),
        total_vertices,
        total_faces,
        total_spheres,
        total_boxes,
        supported_models,
        unsupported_models,
    })
}

/// Full collision geometry for one COL entry, for the Three.js overlay.
/// Coordinates stay in GTA Z-up space; the frontend converts (x,z,-y) to
/// match the GLB pipeline.
#[tauri::command]
pub fn collision_payload(state: DbState<'_>, entry_name: String) -> AppResult<CollisionPayload> {
    let db = database(&state)?;
    let conn = db.lock()?;
    let bytes = read_entry_bytes(&conn, &entry_name)?;
    let archive = col::parse(&bytes)?;
    build_collision_payload(&entry_name, &archive)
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

    let ctx = crate::resolver::ResolverContext::load(&conn)?;
    let row = crate::resolver::resolve_entry(&conn, &ctx, &entry_name)?
        .map(|d| d.chosen.archive_path);
    let Some(path) = row else {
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
/// P7-1b: the bytes come from the cache row of the *current* resolver
/// winner (exact identity+hash key, or the unique-identity fallback
/// when the source is unreadable) — never the newest row per name and
/// never a legacy pre-P7-1b row. No filesystem plugin or network
/// access is involved.
#[tauri::command]
pub fn read_glb_bytes(state: DbState<'_>, entry_name: String) -> Result<tauri::ipc::Response, String> {
    let db = database(&state).map_err(|e| e.to_string())?;
    let conn = db.lock().map_err(|_| "database mutex poisoned".to_string())?;
    let bytes = convert::read_winner_glb(&conn, &entry_name)?;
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
pub fn texture_image(
    state: DbState<'_>,
    txd_entry: String,
    raster_name: String,
) -> AppResult<String> {
    let db = database(&state)?;
    let conn = db.lock()?;
    explorer::texture_image(&conn, &txd_entry, &raster_name)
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
    // P6-3 resolver winner (baseline: newest scan row won).
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let path = crate::resolver::resolve_entry(conn, &ctx, entry_name)?
        .map(|d| d.chosen.archive_path);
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

// ------------------------------------------------- Phase 9 P9-6 environment

#[tauri::command]
pub fn scene_bookmarks_save(
    state: DbState<'_>,
    scene_id: i64,
    bookmarks: Vec<crate::scenes::SceneBookmarkRow>,
) -> AppResult<Vec<crate::scenes::SceneBookmarkRow>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::save_bookmarks(&conn, scene_id, &bookmarks)
}

#[tauri::command]
pub fn scene_remove_buildings_save(
    state: DbState<'_>,
    scene_id: i64,
    remove_buildings: Vec<crate::scenes::SceneRemoveBuildingRow>,
) -> AppResult<Vec<crate::scenes::SceneRemoveBuildingRow>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::save_remove_buildings(&conn, scene_id, &remove_buildings)
}

#[tauri::command]
pub fn scene_draft_save(
    state: DbState<'_>,
    scene_id: Option<i64>,
    scene_name: String,
    base_updated_at: String,
    objects: Vec<crate::scenes::SceneObjectRow>,
    remove_buildings: Option<Vec<crate::scenes::SceneRemoveBuildingRow>>,
) -> AppResult<crate::scenes::SceneDraftSummary> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::draft_save(
        &conn,
        scene_id,
        &scene_name,
        &base_updated_at,
        &objects,
        remove_buildings.as_deref().unwrap_or(&[]),
    )
}

#[tauri::command]
pub fn scene_draft_list(
    state: DbState<'_>,
) -> AppResult<Vec<crate::scenes::SceneDraftSummary>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::draft_list(&conn)
}

#[tauri::command]
pub fn scene_draft_load(
    state: DbState<'_>,
    draft_key: String,
) -> AppResult<Option<crate::scenes::SceneDraft>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::draft_load(&conn, &draft_key)
}

#[tauri::command]
pub fn scene_draft_clear(state: DbState<'_>, draft_key: String) -> AppResult<i64> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::draft_clear(&conn, &draft_key)
}

// -------------------------------------- Phase 10 P10-4 export preset/history

/// Saves export-dialog settings as the global fallback always, plus
/// the scene's own preset when `scene_id` is Some (None = never-saved
/// work). Returns the persisted preset.
#[tauri::command]
pub fn scene_export_preset_save(
    state: DbState<'_>,
    scene_id: Option<i64>,
    preset: crate::scenes::ExportPresetRow,
) -> AppResult<crate::scenes::ExportPresetRow> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::save_export_preset_and_global(&conn, scene_id, &preset)
}

/// Loads the global fallback export preset (None before first export).
#[tauri::command]
pub fn export_preset_global_load(
    state: DbState<'_>,
) -> AppResult<Option<crate::scenes::ExportPresetRow>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::load_global_export_preset(&conn)
}

/// Records one completed export in the scene's history (pruned to
/// the 50 newest) and returns the newest 20 rows, newest first.
#[tauri::command]
pub fn scene_export_history_record(
    state: DbState<'_>,
    scene_id: i64,
    target: String,
    object_count: i64,
    file_name: String,
    path: String,
) -> AppResult<Vec<crate::scenes::ExportHistoryRow>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::scenes::record_export_history(&conn, scene_id, &target, object_count, &file_name, &path)
}

// -------------------------------------- Phase 10 P10-11 group templates

/// Lists all group templates (payload = P10-2 clipboard JSON verbatim).
#[tauri::command]
pub fn group_template_list(
    state: DbState<'_>,
) -> AppResult<Vec<crate::templates::GroupTemplateRow>> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::templates::list_templates(&conn)
}

/// Saves the selection payload as a new named template. Duplicate
/// names are rejected; nothing is silently overwritten.
#[tauri::command]
pub fn group_template_save(
    state: DbState<'_>,
    name: String,
    payload_json: String,
) -> AppResult<crate::templates::GroupTemplateRow> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::templates::save_template(&conn, &name, &payload_json)
}

#[tauri::command]
pub fn group_template_rename(
    state: DbState<'_>,
    id: i64,
    name: String,
) -> AppResult<crate::templates::GroupTemplateRow> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::templates::rename_template(&conn, id, &name)
}

/// Deletes only the template row; scenes are never touched.
#[tauri::command]
pub fn group_template_delete(state: DbState<'_>, id: i64) -> AppResult<i64> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::templates::delete_template(&conn, id)
}


// ------------------------------------------------- Phase 8 P0-1 export safety

/// Result of a guarded export write. `conflict` means nothing was written:
/// the target already exists and the UI must ask (Timpa / nama baru / Batal).
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFileResult {
    pub status: String,
    pub path: String,
    pub file_name: String,
    pub existing_size: Option<u64>,
    pub existing_modified_ms: Option<i64>,
}

const EXPORT_MAX_BYTES: usize = 8 * 1024 * 1024;

fn sanitize_export_name(file_name: &str, extension: &str, fallback: &str) -> String {
    let raw = file_name.trim().trim_matches(|c| c == '"' || c == '\'');
    let leaf: String = raw.chars().map(|c| match c {
        '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
        c if c.is_control() => '_',
        c => c,
    }).collect();
    let mut name = leaf.trim().trim_matches('.').to_string();
    if name.is_empty() { name = fallback.to_string(); }
    if !name.to_ascii_lowercase().ends_with(extension) { name.push_str(extension); }
    if name.chars().count() > 120 {
        name = name.chars().take(120 - extension.len()).collect::<String>() + extension;
    }
    name
}

fn guard_export_dir(dir: &std::path::Path) -> AppResult<()> {
    // Library guard: never write into a production server tree, even if the
    // Documents folder were redirected inside one, or the user picks such
    // a folder (P10-13). Segments are split on both separators so a
    // Windows path is judged the same on every platform, and trailing
    // dots/spaces are stripped because Windows strips them when opening.
    let text = dir.to_string_lossy();
    for part in text.split(['/', '\\']) {
        let segment = part.trim_end_matches(['.', ' ']);
        if segment.eq_ignore_ascii_case("SERVER_SAMP_CEF") {
            return Err(AppError::InvalidInput(
                "path ekspor ditolak library guard (SERVER_SAMP_CEF)".to_string()));
        }
    }
    Ok(())
}

/// Guard the folder as it will actually be opened: the nearest existing
/// ancestor is canonicalized (resolving symlinks and Windows junctions)
/// and judged too, so a link into a production tree is refused even when
/// its own name looks innocent. Runs before any creation and again at
/// write time, in case a link was swapped after the folder was chosen.
fn guard_export_dir_resolved(dir: &std::path::Path) -> AppResult<()> {
    guard_export_dir(dir)?;
    let mut ancestor = dir;
    loop {
        if ancestor.exists() {
            if let Ok(canonical) = std::fs::canonicalize(ancestor) {
                guard_export_dir(&canonical)?;
            }
            return Ok(());
        }
        match ancestor.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => ancestor = parent,
            _ => return Ok(()),
        }
    }
}

/// Windows canonicalize returns a `\\\\?\\` verbatim path; strip that
/// prefix for storage/display (the plain form opens the same folder).
fn display_path_string(path: &std::path::Path) -> String {
    let text = path.to_string_lossy().to_string();
    if let Some(rest) = text.strip_prefix("\\\\?\\UNC\\") {
        return format!("\\\\{rest}");
    }
    if let Some(rest) = text.strip_prefix("\\\\?\\") {
        return rest.to_string();
    }
    text
}

fn is_absolute_export_path(text: &str, path: &std::path::Path) -> bool {
    if path.is_absolute() {
        return true;
    }
    let bytes = text.as_bytes();
    // Windows drive (D:\\... or D:/...) and UNC (\\\\server\\share).
    (bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/'))
        || text.starts_with("\\\\")
}

/// Validates a user-chosen export folder (P10-13) and returns the
/// canonical folder to store. The folder is created when missing and
/// proven writable with a probe file that is removed again; any failure
/// is an honest error — nothing is silently redirected elsewhere.
fn validate_export_dir_input(raw: &str) -> AppResult<PathBuf> {
    let text = raw.trim().trim_matches(|c| c == '"' || c == '\'').trim();
    if text.is_empty() {
        return Err(AppError::InvalidInput("folder ekspor kosong".to_string()));
    }
    if text.chars().any(|c| c.is_control()) {
        return Err(AppError::InvalidInput(
            "folder ekspor mengandung karakter kontrol".to_string()));
    }
    let path = PathBuf::from(text);
    if !is_absolute_export_path(text, &path) {
        return Err(AppError::InvalidInput(format!(
            "folder ekspor harus path absolut (mis. D:\\Exports): {text}")));
    }
    guard_export_dir_resolved(&path)?;
    if path.exists() && !path.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "folder ekspor bukan folder (file sudah ada di path itu): {text}")));
    }
    std::fs::create_dir_all(&path).map_err(|err| {
        AppError::InvalidInput(format!(
            "folder ekspor tidak bisa dibuat: {text} ({err})"))
    })?;
    let canonical = std::fs::canonicalize(&path).map_err(|err| {
        AppError::InvalidInput(format!(
            "folder ekspor tidak bisa dibuka: {text} ({err})"))
    })?;
    guard_export_dir(&canonical)?;
    if !canonical.is_dir() {
        return Err(AppError::InvalidInput(format!(
            "folder ekspor bukan folder: {text}")));
    }
    // Writability probe: create_new + remove, never touching user files.
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let probe = canonical.join(format!(".gtoe-export-probe-{}-{nanos}", std::process::id()));
    let probe_result = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
        .and_then(|mut file| {
            use std::io::Write;
            file.write_all(b"probe")
        });
    let _ = std::fs::remove_file(&probe);
    probe_result.map_err(|err| {
        AppError::InvalidInput(format!(
            "folder ekspor tidak bisa ditulis: {} ({err})",
            display_path_string(&canonical)))
    })?;
    Ok(PathBuf::from(display_path_string(&canonical)))
}

fn file_fingerprint(path: &std::path::Path) -> (Option<u64>, Option<i64>) {
    match std::fs::metadata(path) {
        Ok(m) => {
            let ms = m.modified().ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64);
            (Some(m.len()), ms)
        }
        Err(_) => (None, None),
    }
}

fn export_conflict(path: &std::path::Path, name: &str) -> ExportFileResult {
    let (size, modified) = file_fingerprint(path);
    ExportFileResult { status: "conflict".to_string(),
        path: path.to_string_lossy().to_string(), file_name: name.to_string(),
        existing_size: size, existing_modified_ms: modified }
}

/// Guarded export write (P0-1). Without `overwrite`, creation is atomic
/// (`create_new`): an existing target yields `conflict` and is untouched, so
/// there is no check-then-write race. With `overwrite` (only after explicit
/// UI confirmation) the existing file must still match the fingerprint the
/// user saw; a changed file yields a fresh `conflict`. The replacement is
/// written to a temp file in the same directory and renamed over the target.
fn write_export_file(dir: &std::path::Path, name: &str, content: &[u8],
    overwrite: bool, expected_size: Option<u64>,
    expected_modified_ms: Option<i64>) -> AppResult<ExportFileResult> {
    use std::io::Write;
    if content.len() > EXPORT_MAX_BYTES {
        return Err(AppError::InvalidInput("konten export melebihi 8 MB".to_string()));
    }
    guard_export_dir_resolved(dir)?;
    std::fs::create_dir_all(dir).map_err(|err| {
        AppError::InvalidInput(format!(
            "folder ekspor tidak bisa dibuat/ditulis: {} ({err})",
            dir.display()))
    })?;
    // Re-judge after creation: a junction/symlink swapped in since the
    // folder was chosen must not smuggle the write into production.
    guard_export_dir_resolved(dir)?;
    let path = dir.join(name);
    if !overwrite {
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                file.write_all(content)?;
                return Ok(ExportFileResult { status: "written".to_string(),
                    path: path.to_string_lossy().to_string(), file_name: name.to_string(),
                    existing_size: None, existing_modified_ms: None });
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
                return Ok(export_conflict(&path, name));
            }
            Err(err) => return Err(err.into()),
        }
    }
    // Overwrite path: the file the user confirmed must be the file present.
    let (size, modified) = file_fingerprint(&path);
    if size.is_none() || size != expected_size || modified != expected_modified_ms {
        return Ok(export_conflict(&path, name));
    }
    let tmp = dir.join(format!(".{name}.tmp-{}", std::process::id()));
    {
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        if let Err(err) = file.write_all(content) {
            let _ = std::fs::remove_file(&tmp);
            return Err(err.into());
        }
    }
    // Re-check immediately before the atomic rename.
    let (size2, modified2) = file_fingerprint(&path);
    if size2 != expected_size || modified2 != expected_modified_ms {
        let _ = std::fs::remove_file(&tmp);
        return Ok(export_conflict(&path, name));
    }
    std::fs::rename(&tmp, &path)?;
    Ok(ExportFileResult { status: "written".to_string(),
        path: path.to_string_lossy().to_string(), file_name: name.to_string(),
        existing_size: None, existing_modified_ms: None })
}

fn exports_dir(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    use tauri::Manager;
    let base = app.path().document_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|err| AppError::AppData(err.to_string()))?;
    Ok(base.join("GTA SA-MP Object Explorer").join("exports"))
}

const EXPORT_FOLDER_KEY: &str = "export_folder";

fn stored_export_folder(conn: &rusqlite::Connection) -> AppResult<Option<String>> {
    use rusqlite::OptionalExtension;
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            [EXPORT_FOLDER_KEY],
            |row| row.get(0),
        )
        .optional()?;
    Ok(value.filter(|v| !v.trim().is_empty()))
}

fn store_export_folder(conn: &rusqlite::Connection, folder: Option<&str>) -> AppResult<()> {
    match folder {
        Some(value) => {
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at)
                 VALUES (?1, ?2, datetime('now'))
                 ON CONFLICT(key) DO UPDATE SET
                     value = excluded.value, updated_at = excluded.updated_at",
                rusqlite::params![EXPORT_FOLDER_KEY, value],
            )?;
        }
        None => {
            conn.execute(
                "DELETE FROM app_settings WHERE key = ?1",
                [EXPORT_FOLDER_KEY],
            )?;
        }
    }
    Ok(())
}

/// The folder exports actually write to: the user's stored choice when
/// set (P10-13), else the default Documents folder. A stored folder that
/// has become invalid is NOT silently replaced by the default — the
/// write fails honestly in `write_export_file`.
fn effective_exports_dir(
    app: &tauri::AppHandle,
    conn: &rusqlite::Connection,
) -> AppResult<PathBuf> {
    match stored_export_folder(conn)? {
        Some(folder) => Ok(PathBuf::from(folder)),
        None => exports_dir(app),
    }
}

/// Export-folder state for the dialog (P10-13).
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFolderInfo {
    pub custom_path: Option<String>,
    pub default_path: String,
    pub effective_path: String,
    pub is_custom: bool,
    /// Honest problem with the stored folder right now (guard/file),
    /// or null. Missing-but-creatable is not a problem.
    pub problem: Option<String>,
}

fn export_folder_info(
    app: &tauri::AppHandle,
    conn: &rusqlite::Connection,
) -> AppResult<ExportFolderInfo> {
    let default = exports_dir(app)?;
    let custom = stored_export_folder(conn)?;
    let (effective, problem) = match &custom {
        Some(folder) => {
            let path = PathBuf::from(folder);
            let problem = if let Err(err) = guard_export_dir_resolved(&path) {
                Some(err.to_string())
            } else if path.exists() && !path.is_dir() {
                Some(format!("path tersimpan bukan folder: {folder}"))
            } else {
                None
            };
            (path, problem)
        }
        None => (default.clone(), None),
    };
    Ok(ExportFolderInfo {
        is_custom: custom.is_some(),
        custom_path: custom,
        default_path: display_path_string(&default),
        effective_path: display_path_string(&effective),
        problem,
    })
}

#[tauri::command]
pub fn export_folder_get(
    app: tauri::AppHandle,
    state: DbState<'_>,
) -> AppResult<ExportFolderInfo> {
    let db = database(&state)?;
    let conn = db.lock()?;
    export_folder_info(&app, &conn)
}

/// Sets (validates, creates, proves writable, persists) the export
/// folder. Rejection leaves the previous setting untouched.
#[tauri::command]
pub fn export_folder_set(
    app: tauri::AppHandle,
    state: DbState<'_>,
    path: String,
) -> AppResult<ExportFolderInfo> {
    let validated = validate_export_dir_input(&path)?;
    let db = database(&state)?;
    let conn = db.lock()?;
    store_export_folder(&conn, Some(&display_path_string(&validated)))?;
    export_folder_info(&app, &conn)
}

/// Back to the default Documents exports folder.
#[tauri::command]
pub fn export_folder_reset(
    app: tauri::AppHandle,
    state: DbState<'_>,
) -> AppResult<ExportFolderInfo> {
    let db = database(&state)?;
    let conn = db.lock()?;
    store_export_folder(&conn, None)?;
    export_folder_info(&app, &conn)
}

/// Writes Pawn export text into the effective export folder: the
/// user-chosen folder when set (P10-13), else
/// `Documents/GTA SA-MP Object Explorer/exports`. No filesystem plugin
/// is involved; the path is resolved on the Rust side and returned to
/// the UI so the status bar can show where the file landed. Content is
/// written byte-for-byte as given; only the destination folder varies.
#[tauri::command]
pub fn export_pawn_file(
    app: tauri::AppHandle,
    state: DbState<'_>,
    file_name: String,
    content: String,
    overwrite: Option<bool>,
    expected_size: Option<u64>,
    expected_modified_ms: Option<i64>,
) -> AppResult<ExportFileResult> {
    let name = sanitize_export_name(&file_name, ".pwn", "mapping");
    let dir = {
        let db = database(&state)?;
        let conn = db.lock()?;
        effective_exports_dir(&app, &conn)?
    };
    write_export_file(&dir, &name, content.as_bytes(),
        overwrite.unwrap_or(false), expected_size, expected_modified_ms)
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

// ------------------------------------------- Phase 6 IPC (IMG discovery)

/// Lists IMG archives declared by gta.dat plus models/*.img candidates with
/// scan status. Read-only: no archive is scanned or opened.
#[tauri::command]
pub fn img_discover(
    state: DbState<'_>,
    path: String,
) -> AppResult<crate::img_discovery::ImgDiscovery> {
    let resolved = resolve_input_path(&path)?;
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::img_discovery::discover(&conn, &resolved)
}

/// Ordered batch: scan selected IMG archives first, then (re-)import IDE
/// files. A scan failure stops before IDE import. P7-1c: a stale category
/// clears only when all its IDE files were really re-imported; a subset
/// batch leaves the other categories stale.
// async: runs off the main thread so cancel_import can land mid-run;
// synchronous Tauri commands block the main thread (cancel-safety).
#[tauri::command(async)]
pub fn img_scan_batch(
    state: DbState<'_>,
    cancel: CancelState<'_>,
    img_paths: Vec<String>,
    ide_paths: Vec<String>,
    include_samp: bool,
    include_unreferenced: bool,
) -> AppResult<crate::img_discovery::ImgScanBatchResult> {
    let img_resolved = img_paths
        .iter()
        .map(|p| resolve_input_path(p))
        .collect::<AppResult<Vec<_>>>()?;
    let ide_resolved = ide_paths
        .iter()
        .map(|p| resolve_input_path(p))
        .collect::<AppResult<Vec<_>>>()?;
    cancel.store(false, Ordering::SeqCst);
    let db = database(&state)?;
    let mut conn = db.lock()?;
    crate::img_discovery::scan_batch(
        &mut conn,
        &img_resolved,
        &ide_resolved,
        include_samp,
        include_unreferenced,
        &cancel,
    )
}

/// Discovery report from current DB state (per-archive status/extensions,
/// missing DFF/TXD with IDE origin, cross-archive name conflicts, and
/// per-category stale markers; counts cover the selected categories only).
#[tauri::command]
pub fn img_discovery_report(
    state: DbState<'_>,
    include_samp: bool,
    include_unreferenced: bool,
) -> AppResult<crate::img_discovery::ImgDiscoveryReport> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::img_discovery::report(&conn, include_samp, include_unreferenced, Vec::new())
}

/// Coverage of imported IDE definitions against the scanned IMG archives:
/// unique Model IDs, duplicate IDs, missing DFF/TXD/COL and unresolved DFFs.
#[tauri::command]
pub fn ide_coverage(state: DbState<'_>) -> AppResult<crate::ide_catalog::IdeCoverage> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::ide_catalog::coverage(&conn)
}

// -------------------------------------- Phase 6/7 IPC (COL index, P6-2/P7-1a)

/// Fills/refreshes the validated COL index for archives scanned before
/// P6-2/P7-1a, reading each `.col` entry at its recorded offset/size,
/// one payload at a time. Idempotent; no IMG rescan and no IDE re-import.
#[tauri::command]
pub fn backfill_col_index(
    state: DbState<'_>,
) -> AppResult<crate::col_index::ColBackfillSummary> {
    let db = database(&state)?;
    let mut conn = db.lock()?;
    crate::col_index::backfill(&mut conn)
}

/// Recomputes COL relations from the current index without re-importing
/// IDE files. Only body-valid matches resolve; header-only/malformed/
/// unsupported are recorded separately, never silently resolved.
#[tauri::command]
pub fn relink_col_relations(
    state: DbState<'_>,
) -> AppResult<crate::col_index::ColRelinkSummary> {
    let db = database(&state)?;
    let mut conn = db.lock()?;
    crate::col_index::relink(&mut conn)
}

/// COL index population, link counts with unresolved reasons, and the
/// unresolved-DFF classification. Read-only.
#[tauri::command]
pub fn col_link_report(state: DbState<'_>) -> AppResult<crate::col_index::ColLinkReport> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::col_index::report(&conn)
}


// -------------------------------------- Phase 6 IPC (resolver, P6-3)

/// Paginated duplicate Model ID decisions (winner + losers + reason)
/// plus cross-archive entry conflicts. Read-only; losers stay stored.
#[tauri::command]
pub fn resolver_decisions(
    state: DbState<'_>,
    limit: Option<i64>,
    offset: Option<i64>,
) -> AppResult<crate::resolver::ResolverPage> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::resolver::decisions_page(&conn, limit, offset)
}

/// Full resolver report (all duplicate decisions, entry conflicts, live
/// COL name-first summary, coverage numbers). Read-only.
#[tauri::command]
pub fn resolver_report(state: DbState<'_>) -> AppResult<crate::resolver::ResolverReport> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::resolver::report(&conn)
}

/// Writes the full resolver report as JSON into the effective export
/// folder (same safe location as Pawn exports) and returns the path, so all
/// duplicate decisions can be audited outside the paginated UI.
#[tauri::command]
pub fn export_resolver_report(
    app: tauri::AppHandle,
    state: DbState<'_>,
    file_name: Option<String>,
    overwrite: Option<bool>,
    expected_size: Option<u64>,
    expected_modified_ms: Option<i64>,
) -> AppResult<ExportFileResult> {
    let report = {
        let db = database(&state)?;
        let conn = db.lock()?;
        crate::resolver::report(&conn)?
    };
    let json = serde_json::to_string_pretty(&report)
        .map_err(|err| AppError::State(format!("resolver report json: {err}")))?;
    let name = sanitize_export_name(
        file_name.as_deref().unwrap_or("resolver-report.json"), ".json", "resolver-report");
    // Same effective folder as Pawn exports (P10-13), same guards.
    let dir = {
        let db = database(&state)?;
        let conn = db.lock()?;
        effective_exports_dir(&app, &conn)?
    };
    write_export_file(&dir, &name, json.as_bytes(),
        overwrite.unwrap_or(false), expected_size, expected_modified_ms)
}


// -------------------------------------- Phase 11 IPC (P11-6/P11-7)

/// Per-model resolver diagnostic: winner + losers + reason for IDE/
/// DFF/TXD/COL, missing dependencies, conflicts, unsupported data.
/// Read-only; decides nothing itself (resolver precedence unchanged).
#[tauri::command]
pub fn model_diagnostic(
    state: DbState<'_>,
    entry_name: String,
) -> AppResult<crate::diagnostic::ModelDiagnostic> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::diagnostic::model_diagnostic(&conn, &entry_name)
}

/// Corpus validation aggregate over the existing index (batched,
/// counters + capped samples, no asset bytes read). Read-only.
#[tauri::command]
pub fn corpus_report(state: DbState<'_>) -> AppResult<crate::diagnostic::CorpusReport> {
    let db = database(&state)?;
    let conn = db.lock()?;
    crate::diagnostic::corpus_report(&conn)
}

/// Synthetic resolver-decision benchmark (100/500/1000 assets).
#[tauri::command]
pub fn corpus_benchmark() -> Vec<crate::diagnostic::BenchmarkRow> {
    crate::diagnostic::synthetic_benchmark(&[100, 500, 1000])
}

// ----------------------------------------------------------------- Phase 13 GTA V browser

/// Open a user-chosen GTA V file/folder/RPF (read-only listing +
/// dependency graph). Encrypted RPFs report UNSUPPORTED honestly.
#[tauri::command]
pub fn gta5_open_path(path: String) -> AppResult<crate::gta5::browser::Gta5OpenResult> {
    crate::gta5::browser::open_path(&path)
        .map_err(|d| AppError::InvalidInput(format!("[{}] {}", d.code, d.message)))
}

/// Inspect one GTA V resource (`path` or `archive.rpf#entry`):
/// deep CW-XML parse for preview, binary YDR/YTD deep decode (Phase 18), or RSC7 metadata for other formats.
#[tauri::command]
pub fn gta5_inspect_path(path: String) -> AppResult<crate::gta5::browser::Gta5InspectResult> {
    crate::gta5::browser::inspect_path(&path)
        .map_err(|d| AppError::InvalidInput(format!("[{}] {}", d.code, d.message)))
}


// ----------------------------------------------------------------- Phase 14 conversion

use crate::convert14::pipeline::{self, ConvertOptions};
static CONVERT_CANCEL: AtomicBool = AtomicBool::new(false);

fn conv_err(d: crate::gta5::Diagnostic) -> AppError {
    AppError::InvalidInput(format!("[{}] {}", d.code, d.message))
}

/// P14-7 inspect: compat report + diagnostics + metrics + IR preview.
#[tauri::command]
pub fn gta5_convert_inspect(
    path: String,
    options: ConvertOptions,
) -> AppResult<pipeline::ConvertInspectResult> {
    pipeline::convert_inspect(&path, &options).map_err(conv_err)
}

/// P14-7 export DFF/TXD/COL (selected formats) to a user folder with
/// Phase 8 overwrite semantics.
#[tauri::command]
pub fn gta5_convert_export(
    path: String,
    folder: String,
    basename: Option<String>,
    options: ConvertOptions,
) -> AppResult<pipeline::ConvertExportResult> {
    pipeline::convert_export(&path, &folder, basename.as_deref(), &options).map_err(conv_err)
}

/// P14-8 batch convert; per-item output isolation, cancel via
/// `gta5_convert_cancel` checked before each item.
#[tauri::command]
pub fn gta5_convert_batch(
    paths: Vec<String>,
    folder: String,
    options: ConvertOptions,
) -> AppResult<pipeline::BatchResult> {
    CONVERT_CANCEL.store(false, Ordering::SeqCst);
    pipeline::batch_convert(&paths, &folder, &options, &CONVERT_CANCEL, &mut |_, _, _| {})
        .map_err(conv_err)
}

#[tauri::command]
pub fn gta5_convert_cancel() {
    CONVERT_CANCEL.store(true, Ordering::SeqCst);
}

/// P15 MLO load: parse + reconstruct + collision + validation
/// for a .ytyp.xml/.ymap.xml file or folder (read-only).
#[tauri::command]
pub fn gta5_mlo_load(path: String) -> AppResult<crate::gta5::mlo::MloLoadResult> {
    crate::gta5::mlo::load_mlo_path(&path).map_err(conv_err)
}


// ----------------------------------------------------------------- Phase 16 interior conversion

static INTERIOR_CANCEL: AtomicBool = AtomicBool::new(false);

/// P16-8 analyze: compatibility + budget + doors, nothing written.
#[tauri::command]
pub fn convert16_analyze(
    path: String,
    options: crate::convert16::pipeline::InteriorExportOptions,
) -> AppResult<crate::convert16::InteriorConversion> {
    crate::convert16::pipeline::analyze_interior(&path, &options)
        .map(|l| l.conversion).map_err(conv_err)
}

/// P16-9 export DFF/TXD/COL per model + manifest + compatibility +
/// separate generated Pawn filterscript to a user folder.
#[tauri::command]
pub fn convert16_export(
    path: String,
    folder: String,
    options: crate::convert16::pipeline::InteriorExportOptions,
) -> AppResult<crate::convert16::pipeline::InteriorExportResult> {
    INTERIOR_CANCEL.store(false, Ordering::SeqCst);
    crate::convert16::pipeline::export_interior(&path, &folder, &options, &INTERIOR_CANCEL)
        .map_err(conv_err)
}

/// P16-10 batch interior export, isolated subfolder per interior.
#[tauri::command]
pub fn convert16_batch(
    paths: Vec<String>,
    folder: String,
    options: crate::convert16::pipeline::InteriorExportOptions,
) -> AppResult<crate::convert16::pipeline::InteriorBatchResult> {
    INTERIOR_CANCEL.store(false, Ordering::SeqCst);
    crate::convert16::pipeline::batch_export_interior(&paths, &folder, &options, &INTERIOR_CANCEL)
        .map_err(conv_err)
}

#[tauri::command]
pub fn convert16_cancel() {
    INTERIOR_CANCEL.store(true, Ordering::SeqCst);
}

/// P16-12 synthetic benchmark 1/5/10/25 rooms, 100/500/1000 entities.
#[tauri::command]
pub fn convert16_benchmark() -> Vec<crate::convert16::pipeline::InteriorBenchmarkRow> {
    crate::convert16::pipeline::benchmark()
}

/// P14-10 synthetic benchmark 1/100/500/1000 resources.
#[tauri::command]
pub fn gta5_convert_benchmark() -> Vec<pipeline::BenchmarkRow> {
    pipeline::benchmark(&[1, 100, 500, 1000])
}

#[cfg(test)]
mod export_overwrite_tests {
    use super::*;
    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gtoe-p01-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
    #[test]
    fn ten_spec_cases() {
        let dir = temp_dir("cases");
        // 1 first export, no conflict
        let r = write_export_file(&dir, "a.pwn", b"one", false, None, None).unwrap();
        assert_eq!(r.status, "written");
        // 2 second same name: conflict, untouched
        let r = write_export_file(&dir, "a.pwn", b"two", false, None, None).unwrap();
        assert_eq!(r.status, "conflict");
        assert_eq!(std::fs::read(dir.join("a.pwn")).unwrap(), b"one");
        let (size, modified) = (r.existing_size, r.existing_modified_ms);
        // stale fingerprint overwrite refused
        let r = write_export_file(&dir, "a.pwn", b"two", true, Some(999), modified).unwrap();
        assert_eq!(r.status, "conflict");
        assert_eq!(std::fs::read(dir.join("a.pwn")).unwrap(), b"one");
        // 3 Timpa with matching fingerprint
        let r = write_export_file(&dir, "a.pwn", b"two", true, size, modified).unwrap();
        assert_eq!(r.status, "written");
        assert_eq!(std::fs::read(dir.join("a.pwn")).unwrap(), b"two");
        // 4 save with new name; 5 cancel = no call, nothing changes (asserted by 2)
        let r = write_export_file(&dir, "b.pwn", b"bee", false, None, None).unwrap();
        assert_eq!(r.status, "written");
        // 6 new name also exists: conflict again
        let r = write_export_file(&dir, "b.pwn", b"x", false, None, None).unwrap();
        assert_eq!(r.status, "conflict");
        assert_eq!(std::fs::read(dir.join("b.pwn")).unwrap(), b"bee");
        // 7 invalid name sanitized, no traversal
        assert_eq!(sanitize_export_name("../evil", ".pwn", "mapping"), "_evil.pwn");
        assert_eq!(sanitize_export_name("a/b\\c:d", ".pwn", "mapping"), "a_b_c_d.pwn");
        assert_eq!(sanitize_export_name("", ".json", "resolver-report"), "resolver-report.json");
        // 8 guard rejects production segment
        let bad = dir.join("SERVER_SAMP_CEF").join("exports");
        assert!(write_export_file(&bad, "a.pwn", b"x", false, None, None).is_err());
        assert!(!bad.exists());
        // 9 over 8 MB rejected, nothing written
        let big = vec![b'x'; EXPORT_MAX_BYTES + 1];
        assert!(write_export_file(&dir, "big.pwn", &big, false, None, None).is_err());
        assert!(!dir.join("big.pwn").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_folder_validation_and_guard() {
        let dir = temp_dir("folder");
        // Relative / empty / control rejected honestly.
        assert!(validate_export_dir_input("").is_err());
        assert!(validate_export_dir_input("relatif/exports").is_err());
        assert!(validate_export_dir_input("D:relatif").is_err());
        // Production segment rejected in every spelling, nothing created.
        for bad in [
            dir.join("SERVER_SAMP_CEF").join("exports"),
            dir.join("server_samp_cef").join("exports"),
            dir.join("SERVER_SAMP_CEF.").join("exports"),
            dir.join("SERVER_SAMP_CEF ").join("exports"),
        ] {
            assert!(validate_export_dir_input(&bad.to_string_lossy()).is_err(), "{bad:?}");
            assert!(!bad.exists(), "guard must not create {bad:?}");
        }
        // Windows-spelled production path judged by segments too.
        assert!(guard_export_dir(std::path::Path::new(r"D:\SERVER_SAMP_CEF\exports")).is_err());
        assert!(guard_export_dir(std::path::Path::new(r"\\srv\share\SERVER_SAMP_CEF")).is_err());
        assert!(guard_export_dir(std::path::Path::new(r"D:\Exports\SERVER_SAMP_CEF-backup")).is_ok());
        // A fresh nested folder is created, canonicalized, probe removed.
        let chosen = dir.join("pilihan").join("dalam");
        let validated = validate_export_dir_input(&chosen.to_string_lossy()).unwrap();
        assert!(validated.is_dir());
        assert_eq!(std::fs::read_dir(&validated).unwrap().count(), 0,
            "probe file must not remain");
        // Existing file as folder, and folder under a file: honest errors.
        let file = dir.join("bukan-folder");
        std::fs::write(&file, b"x").unwrap();
        assert!(validate_export_dir_input(&file.to_string_lossy()).is_err());
        assert!(validate_export_dir_input(
            &file.join("anak").to_string_lossy()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn export_folder_symlink_into_production_rejected() {
        let dir = temp_dir("link");
        let production = dir.join("SERVER_SAMP_CEF");
        std::fs::create_dir_all(&production).unwrap();
        let link = dir.join("tautan-polos");
        std::os::unix::fs::symlink(&production, &link).unwrap();
        // Innocent link name, production target: set and write both refuse,
        // and nothing lands in the target. (Windows junctions resolve the
        // same way through canonicalize.)
        assert!(validate_export_dir_input(&link.to_string_lossy()).is_err());
        assert!(validate_export_dir_input(
            &link.join("exports").to_string_lossy()).is_err());
        assert!(write_export_file(&link, "a.pwn", b"x", false, None, None).is_err());
        assert_eq!(std::fs::read_dir(&production).unwrap().count(), 0);
        // A link to an ordinary folder resolves to its target.
        let real = dir.join("asli");
        std::fs::create_dir_all(&real).unwrap();
        let ok_link = dir.join("tautan-ok");
        std::os::unix::fs::symlink(&real, &ok_link).unwrap();
        let validated = validate_export_dir_input(&ok_link.to_string_lossy()).unwrap();
        assert_eq!(validated, std::fs::canonicalize(&real).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_bytes_identical_across_folders_and_setting_roundtrip() {
        let dir = temp_dir("bytes");
        let a = dir.join("a");
        let b = dir.join("b");
        // Same content, two folders: byte-identical files, verbatim input
        // (CRLF + non-ASCII preserved; only the destination varies).
        let content = "// ekspor\r\nCreateObject(325, 1.000); // \u{2014} \u{00e9}\r\n";
        let ra = write_export_file(&a, "sama.pwn", content.as_bytes(), false, None, None).unwrap();
        let rb = write_export_file(&b, "sama.pwn", content.as_bytes(), false, None, None).unwrap();
        assert_eq!(ra.status, "written");
        assert_eq!(rb.status, "written");
        assert_eq!(std::fs::read(&ra.path).unwrap(), content.as_bytes());
        assert_eq!(std::fs::read(&ra.path).unwrap(), std::fs::read(&rb.path).unwrap());
        // Setting persists in app_settings (migration 0020) and resets.
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrations::apply(&mut conn).unwrap();
        assert_eq!(stored_export_folder(&conn).unwrap(), None);
        store_export_folder(&conn, Some(&a.to_string_lossy())).unwrap();
        assert_eq!(stored_export_folder(&conn).unwrap(),
            Some(a.to_string_lossy().to_string()));
        store_export_folder(&conn, Some(&b.to_string_lossy())).unwrap();
        assert_eq!(stored_export_folder(&conn).unwrap(),
            Some(b.to_string_lossy().to_string()));
        store_export_folder(&conn, None).unwrap();
        assert_eq!(stored_export_folder(&conn).unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod collision_payload_tests {
    use super::*;
    use crate::assets::col::{
        ColArchive, ColBody, ColBox, ColFace, ColFaceGroup, ColModel, ColShadowMesh, ColSphere,
    };

    fn model(name: &str, magic: &str, status: &str, body: Option<ColBody>) -> ColModel {
        ColModel {
            magic: magic.to_string(),
            name: name.to_string(),
            model_id: 1234,
            flags: 26,
            bbox_min: [-1.0, -2.0, -3.0],
            bbox_max: [1.0, 2.0, 3.0],
            bounding_sphere: [0.0, 0.0, 0.0, 2.5],
            num_spheres: 0,
            num_boxes: 0,
            num_faces: 0,
            body_supported: body.is_some(),
            body_status: status.to_string(),
            body_bytes: 999,
            body,
        }
    }

    fn full_body() -> ColBody {
        ColBody {
            flags: 26,
            spheres: vec![ColSphere {
                center: [0.0, 1.0, 2.0],
                radius: 0.5,
                surface: [40, 0, 0, 0],
            }],
            boxes: vec![ColBox {
                min: [-1.0; 3],
                max: [1.0; 3],
                surface: [41, 0, 0, 0],
            }],
            vertices: vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
            faces: vec![
                ColFace { indices: [0, 1, 2], material: 5, light: 10 },
                ColFace { indices: [0, 1, 3], material: 9, light: 20 },
            ],
            face_groups: vec![ColFaceGroup {
                min: [-1.0; 3],
                max: [1.0; 3],
                start_face: 0,
                end_face: 1,
            }],
            shadow: Some(ColShadowMesh {
                vertices: vec![[0.0; 3], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
                faces: vec![ColFace { indices: [0, 1, 2], material: 77, light: 0 }],
            }),
            padding_bytes: 2,
            trailing_bytes: 0,
            vertices_outside_bbox: 0,
            warnings: vec!["contoh warning".to_string()],
        }
    }

    #[test]
    fn payload_carries_real_geometry_and_totals() {
        let archive = ColArchive {
            magic: "COL3".to_string(),
            models: vec![model("house", "COL3", "ok", Some(full_body()))],
            warnings: vec!["arsip".to_string()],
        };
        let payload = build_collision_payload("house.col", &archive).expect("payload");
        assert_eq!(payload.entry_name, "house.col");
        assert_eq!(payload.total_vertices, 4);
        assert_eq!(payload.total_faces, 2, "shadow faces excluded from total");
        assert_eq!(payload.total_spheres, 1);
        assert_eq!(payload.total_boxes, 1);
        assert_eq!(payload.supported_models, 1);
        assert_eq!(payload.unsupported_models, 0);
        let m = &payload.models[0];
        assert_eq!(m.body_status, "ok");
        // Face materials win over sphere/box surface bytes (40/41) and the
        // shadow material (77) is excluded.
        assert_eq!(m.material_min, Some(5));
        assert_eq!(m.material_max, Some(9));
        let mesh = m.mesh.as_ref().expect("mesh");
        assert_eq!(mesh.positions.len(), 12);
        assert_eq!(mesh.indices, vec![0, 1, 2, 0, 1, 3]);
        assert_eq!(mesh.face_materials, vec![5, 9]);
        assert_eq!(mesh.face_lights, vec![10, 20]);
        assert_eq!(mesh.vertex_count, 4);
        assert_eq!(mesh.face_count, 2);
        assert_eq!(m.face_groups.len(), 1);
        assert_eq!(m.shadow.as_ref().expect("shadow").face_materials, vec![77]);
        assert_eq!(m.padding_bytes, 2);
        assert_eq!(m.warnings, vec!["contoh warning".to_string()]);
    }

    #[test]
    fn material_range_falls_back_to_surface_bytes_without_faces() {
        let mut body = full_body();
        body.faces.clear();
        body.vertices.clear();
        body.shadow = None;
        let archive = ColArchive {
            magic: "COL2".to_string(),
            models: vec![model("prims", "COL2", "ok", Some(body))],
            warnings: Vec::new(),
        };
        let payload = build_collision_payload("prims.col", &archive).expect("payload");
        let m = &payload.models[0];
        assert!(m.mesh.is_none());
        assert_eq!(m.material_min, Some(40));
        assert_eq!(m.material_max, Some(41));
    }

    #[test]
    fn malformed_and_unsupported_models_ship_no_geometry() {
        let archive = ColArchive {
            magic: "COL3".to_string(),
            models: vec![
                model("broken", "COL3", "malformed: face #0 rusak", None),
                model("legacy", "COL4", "unsupported: COL4", None),
                model("empty", "COL2", "ok", Some(ColBody::default())),
            ],
            warnings: Vec::new(),
        };
        let payload = build_collision_payload("mix.col", &archive).expect("payload");
        assert_eq!(payload.supported_models, 1);
        assert_eq!(payload.unsupported_models, 2);
        for m in &payload.models[..2] {
            assert!(!m.body_supported);
            assert!(m.spheres.is_empty() && m.boxes.is_empty() && m.face_groups.is_empty());
            assert!(m.mesh.is_none() && m.shadow.is_none());
            assert_eq!(m.material_min, None);
            assert_eq!(m.material_max, None);
        }
        assert_eq!(payload.models[0].body_status, "malformed: face #0 rusak");
        assert_eq!(payload.models[1].body_status, "unsupported: COL4");
        // Supported but empty body: also no mesh, no material range.
        assert!(payload.models[2].mesh.is_none());
        assert_eq!(payload.models[2].material_min, None);
    }

    #[test]
    fn payload_face_cap_counts_mesh_plus_shadow() {
        let mut body = full_body();
        body.faces = vec![ColFace { indices: [0, 1, 2], material: 1, light: 0 }; MAX_PAYLOAD_FACES];
        // Mesh alone is exactly at the cap; one shadow face pushes it over.
        let archive = ColArchive {
            magic: "COL3".to_string(),
            models: vec![model("huge", "COL3", "ok", Some(body.clone()))],
            warnings: Vec::new(),
        };
        let err = build_collision_payload("huge.col", &archive).expect_err("over cap");
        assert!(err.to_string().contains("MAX_PAYLOAD_FACES"), "{err}");

        body.shadow = None;
        let archive = ColArchive {
            magic: "COL3".to_string(),
            models: vec![model("huge", "COL3", "ok", Some(body))],
            warnings: Vec::new(),
        };
        let payload = build_collision_payload("huge.col", &archive).expect("at cap is allowed");
        assert_eq!(payload.total_faces, MAX_PAYLOAD_FACES as i64);
    }
}
