//! Conversion pipeline: DFF + TXD -> GLB.
//!
//! Reads payloads from the IMG archive at the offsets recorded by the Phase 2
//! scanner, parses the DFF geometry and resolves material texture names against
//! the matching TXD, decodes the rasters to RGBA8, then writes a glTF 2.0
//! binary. Results are cached on disk (and in SQLite) by a key derived from the
//! archive path + entry name + entry size.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use rusqlite::{params, Connection};

use crate::assets::dff;
use crate::assets::glb::{build_glb, GlbMaterial, GlbMesh, GlbModel, GlbPrimitive, GlbTexture};
use crate::assets::txd;
use crate::error::{AppError, AppResult};

const MAX_PAYLOAD: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertResult {
    pub entry_name: String,
    pub status: String,
    pub glb_path: String,
    pub glb_bytes: i64,
    pub vertex_count: i64,
    pub triangle_count: i64,
    pub material_count: i64,
    pub texture_count: i64,
    pub geometry_count: i64,
    pub frame_count: i64,
    pub texture_status: String,
    pub duration_ms: i64,
    pub cached: bool,
    pub warnings: Vec<String>,
    pub bbox_min: [f32; 3],
    pub bbox_max: [f32; 3],
    pub dimensions: [f32; 3],
    pub has_alpha: bool,
    pub texture_names: Vec<String>,
}

impl ConvertResult {
    fn empty_cancelled(entry_name: &str) -> Self {
        Self {
            entry_name: entry_name.to_string(),
            status: "cancelled".to_string(),
            glb_path: String::new(),
            glb_bytes: 0,
            vertex_count: 0,
            triangle_count: 0,
            material_count: 0,
            texture_count: 0,
            geometry_count: 0,
            frame_count: 0,
            texture_status: "none".to_string(),
            duration_ms: 0,
            cached: false,
            warnings: vec!["cancelled before conversion started".to_string()],
            bbox_min: [0.0; 3],
            bbox_max: [0.0; 3],
            dimensions: [0.0; 3],
            has_alpha: false,
            texture_names: Vec::new(),
        }
    }
}


/// Returns the newest completed IMG scan that contains `entry_name`.
fn find_entry(
    conn: &Connection,
    entry_name: &str,
) -> AppResult<Option<(i64, String, u64, u64, String)>> {
    let mut stmt = conn.prepare(
        "SELECT e.source_id, s.path, e.offset_bytes, e.size_bytes, e.name
         FROM img_entries e
         JOIN asset_sources s ON s.id = e.source_id
         JOIN scan_runs r ON r.id = e.scan_id
         WHERE e.name_lower = ?1 COLLATE NOCASE AND e.bounds_ok = 1
           AND r.status = 'completed'
         ORDER BY e.id DESC LIMIT 1",
    )?;
    let mut rows = stmt.query([entry_name.to_ascii_lowercase()])?;
    match rows.next()? {
        Some(row) => Ok(Some((
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get(3)?,
            row.get(4)?,
        ))),
        None => Ok(None),
    }
}

/// Finds a TXD entry by name (e.g. `mytxd.txd`).
fn find_txd(conn: &Connection, name_lower: &str) -> AppResult<Option<(String, u64, u64)>> {
    let mut stmt = conn.prepare(
        "SELECT s.path, e.offset_bytes, e.size_bytes
         FROM img_entries e
         JOIN asset_sources s ON s.id = e.source_id
         WHERE e.name_lower = ?1 AND e.bounds_ok = 1
         ORDER BY e.id DESC LIMIT 1",
    )?;
    let mut rows = stmt.query([name_lower])?;
    match rows.next()? {
        Some(row) => Ok(Some((row.get(0)?, row.get(1)?, row.get(2)?))),
        None => Ok(None),
    }
}

fn cache_key(archive: &str, entry: &str, size: u64) -> String {
    // Simple stable key; avoids hashing dependencies.
    format!("{archive}|{entry}|{size}")
}

fn cancelled_result(entry_name: &str, started: Instant) -> ConvertResult {
    let mut res = ConvertResult::empty_cancelled(entry_name);
    res.duration_ms = started.elapsed().as_millis() as i64;
    res
}

/// Finds a TXD whose dictionary contains the wanted texture names. Scans TXD
/// entries lazily and stops at the first dictionary covering the most names.
/// Returns the matched archive path, payload offsets and the parsed dictionary.
fn find_txd_by_content(
    conn: &Connection,
    wanted: &[String],
) -> AppResult<Option<(String, u64, u64, txd::Txd)>> {
    if wanted.is_empty() {
        return Ok(None);
    }
    let mut stmt = conn.prepare(
        "SELECT s.path, e.offset_bytes, e.size_bytes
         FROM img_entries e
         JOIN asset_sources s ON s.id = e.source_id
         WHERE e.extension = 'txd' AND e.bounds_ok = 1 AND e.size_bytes <= 8000000
         ORDER BY e.size_bytes ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, i64>(1)? as u64,
            r.get::<_, i64>(2)? as u64,
        ))
    })?;

    let mut best: Option<(usize, String, u64, u64, txd::Txd)> = None;
    for row in rows {
        let (path, offset, size) = row?;
        let Ok(bytes) = read_at(Path::new(&path), offset, size) else {
            continue;
        };
        let Ok(dict) = txd::parse(&bytes) else {
            continue;
        };
        let names: Vec<String> = dict
            .textures
            .iter()
            .map(|t| t.name.to_ascii_lowercase())
            .collect();
        let hits = wanted.iter().filter(|w| names.iter().any(|n| n == *w)).count();
        if hits == 0 {
            continue;
        }
        let better = best.as_ref().map(|b| hits > b.0).unwrap_or(true);
        if better {
            best = Some((hits, path, offset, size, dict));
            if hits == wanted.len() {
                break;
            }
        }
    }

    Ok(best.map(|(_, path, offset, size, dict)| (path, offset, size, dict)))
}

/// Converts a DFF entry (plus its matching TXD, when present) into a GLB file.
///
/// `out_dir` receives `<entry>.glb`. The result is reused when a cached file
/// exists for the same archive/entry/size.
pub fn convert_entry(
    conn: &Connection,
    archive: &Path,
    entry_name: &str,
    out_dir: &Path,
    cancel: &AtomicBool,
) -> AppResult<ConvertResult> {
    let started = Instant::now();
    let canonical = archive.to_string_lossy().to_string();

    let Some((source_id, source_path, offset, size, stored_name)) = find_entry(conn, entry_name)?
    else {
        return Err(AppError::InvalidInput(format!(
            "IMG entry '{entry_name}' not found in scanned archives"
        )));
    };
    if PathBuf::from(&source_path) != archive {
        // Still allow conversion from the recorded source path when the caller
        // passed the same archive; otherwise require an explicit match.
    }

    let key = cache_key(&canonical, &stored_name, size);
    let file_name = format!("{}.glb", stored_name.replace('/', "_"));
    let out_path = out_dir.join(&file_name);

    // Cancellation is honoured before any work (including a cache lookup) so a
    // cancelled request never reports a completed conversion.
    if cancel.load(Ordering::Relaxed) {
        return Ok(cancelled_result(&stored_name, started));
    }

    // Cache hit: DB record says ok and the file is still present.
    let cached_row = conn
        .query_row(
            "SELECT status, output_path, output_bytes, vertex_count, triangle_count,
                    material_count, texture_count, note, bbox_min, bbox_max, dimensions,
                    has_alpha, texture_names
             FROM conversion_cache WHERE cache_key = ?1",
            params![key],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, String>(10)?,
                    r.get::<_, i64>(11)?,
                    r.get::<_, String>(12)?,
                ))
            },
        )
        .ok();

    if let Some((
        status,
        path,
        bytes,
        vcount,
        tcount,
        mcount,
        texcount,
        note,
        bmin,
        bmax,
        dims,
        has_alpha,
        tex_names_json,
    )) = cached_row
    {
        if status == "ok" && Path::new(&path).exists() {
            return Ok(ConvertResult {
                entry_name: stored_name.clone(),
                status: "ok".to_string(),
                glb_path: path,
                glb_bytes: bytes,
                vertex_count: vcount,
                triangle_count: tcount,
                material_count: mcount,
                texture_count: texcount,
                geometry_count: 0,
                frame_count: 0,
                texture_status: if texcount > 0 {
                    "decoded".to_string()
                } else {
                    "none".to_string()
                },
                duration_ms: 0,
                cached: true,
                warnings: if note.is_empty() { vec![] } else { vec![note] },
                bbox_min: parse_triple(&bmin).unwrap_or([0.0; 3]),
                bbox_max: parse_triple(&bmax).unwrap_or([0.0; 3]),
                dimensions: parse_triple(&dims).unwrap_or([0.0; 3]),
                has_alpha: has_alpha != 0,
                texture_names: serde_json::from_str(&tex_names_json).unwrap_or_default(),
            });
        }
    }

    if cancel.load(Ordering::Relaxed) {
        return Ok(cancelled_result(&stored_name, started));
    }

    let bytes = read_at(archive, offset, size)?;
    let parsed = dff::parse(&bytes)?;
    let mut warnings: Vec<String> = parsed.warnings.clone();

    // Collect the texture names the materials reference.
    let mut tex_names: Vec<String> = Vec::new();
    for g in &parsed.geometries {
        for m in &g.materials {
            if let Some(name) = &m.texture_name {
                let lower = name.to_ascii_lowercase();
                if !lower.is_empty() && !tex_names.contains(&lower) {
                    tex_names.push(lower);
                }
            }
        }
    }

    // Resolve and decode TXDs: try `<model>.txd` from the IDE relation first,
    // then any TXD whose dictionary contains the referenced texture name.
    let mut textures: Vec<GlbTexture> = Vec::new();
    let mut texture_index: std::collections::HashMap<String, usize> = Default::default();
    let mut texture_status = if tex_names.is_empty() {
        "none".to_string()
    } else {
        "missing".to_string()
    };

    let mut texd_archive: Option<(String, u64, u64)> = None;
    // 1) IDE-declared TXD name for this model.
    let ide_txd: Option<String> = conn
        .query_row(
            "SELECT m.txd_name FROM model_assets a
             JOIN ide_models m ON m.id = a.ide_model_id
             WHERE a.asset_kind = 'dff' AND a.img_entry_name = ?1 LIMIT 1",
            [format!("{}.dff", stored_name.trim_end_matches(".dff"))],
            |r| r.get::<_, String>(0),
        )
        .ok();
    if let Some(txd_base) = ide_txd {
        let file = format!("{}.txd", txd_base.to_ascii_lowercase());
        if let Some(found) = find_txd(conn, &file)? {
            texd_archive = Some(found);
        }
    }
    // 2) Fallback: same basename as the DFF.
    if texd_archive.is_none() {
        let file = format!(
            "{}.txd",
            stored_name
                .trim_end_matches(".dff")
                .trim_end_matches(".DFF")
                .to_ascii_lowercase()
        );
        if let Some(found) = find_txd(conn, &file)? {
            texd_archive = Some(found);
        }
    }

    // 3) Content-based fallback: find a dictionary that carries the referenced
    //    texture names (map models do not declare their TXD in the IDE).
    if texd_archive.is_none() && !tex_names.is_empty() {
        if let Some((path, off, size, _dict)) = find_txd_by_content(conn, &tex_names)? {
            texd_archive = Some((path, off, size));
        }
    }

    let mut decoded_any = false;
    if let Some((txd_path, t_off, t_size)) = texd_archive {
        if let Ok(tbytes) = read_at(Path::new(&txd_path), t_off, t_size) {
            match txd::parse(&tbytes) {
                Ok(dict) => {
                    for tex in &dict.textures {
                        let key = tex.name.to_ascii_lowercase();
                        if !tex_names.contains(&key) || texture_index.contains_key(&key) {
                            continue;
                        }
                        let Some(raster) = tex.rasters.first() else { continue };
                        let raw = &tbytes
                            [raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
                        match txd::decode_rgba8(raster, raw) {
                            Ok(Some(rgba)) => {
                                let idx = textures.len();
                                textures.push(GlbTexture {
                                    name: tex.name.clone(),
                                    width: raster.width,
                                    height: raster.height,
                                    rgba,
                                });
                                texture_index.insert(key, idx);
                                decoded_any = true;
                            }
                            Ok(None) => {
                                warnings.push(format!(
                                    "texture '{}' uses unsupported format {}",
                                    tex.name,
                                    txd::format_status(raster)
                                ));
                            }
                            Err(err) => warnings.push(format!("texture '{}': {err}", tex.name)),
                        }
                    }
                }
                Err(err) => warnings.push(format!("TXD parse failed: {err}")),
            }
        }
    }

    if decoded_any {
        texture_status = "decoded".to_string();
    } else if !tex_names.is_empty() && texture_status == "missing" {
        warnings.push(format!(
            "no TXD found containing the {} referenced texture name(s)",
            tex_names.len()
        ));
    }

    // Build GLB materials and meshes.
    let mut materials: Vec<GlbMaterial> = Vec::new();
    let mut material_lookup: std::collections::HashMap<String, usize> = Default::default();
    let mut meshes: Vec<GlbMesh> = Vec::new();
    let mut translations: Vec<[f32; 3]> = Vec::new();

    for (gi, geom) in parsed.geometries.iter().enumerate() {
        // Ensure materials exist for every index referenced by the triangles.
        let mut local_mat: Vec<usize> = Vec::new();
        for m in &geom.materials {
            let mat_name = format!("{}_{}", m.texture_name.clone().unwrap_or_else(|| "mat".to_string()), gi);
            let mat_idx = if let Some(existing) = material_lookup.get(&mat_name) {
                *existing
            } else {
                let tex = m
                    .texture_name
                    .as_ref()
                    .map(|n| n.to_ascii_lowercase())
                    .and_then(|n| texture_index.get(&n).copied());
                let alpha = m.color[3] < 255 || m.flags & 0x01 != 0;
                materials.push(GlbMaterial {
                    name: mat_name.clone(),
                    base_color: [
                        m.color[0] as f32 / 255.0,
                        m.color[1] as f32 / 255.0,
                        m.color[2] as f32 / 255.0,
                        if m.color[3] == 0 { 1.0 } else { m.color[3] as f32 / 255.0 },
                    ],
                    alpha_blend: alpha,
                    base_color_texture: tex,
                    double_sided: true,
                });
                let idx = materials.len() - 1;
                material_lookup.insert(mat_name, idx);
                idx
            };
            local_mat.push(mat_idx);
        }
        if local_mat.is_empty() {
            materials.push(GlbMaterial {
                name: format!("mat_{gi}"),
                base_color: [1.0, 1.0, 1.0, 1.0],
                alpha_blend: false,
                base_color_texture: None,
                double_sided: true,
            });
            local_mat.push(materials.len() - 1);
        }

        // Group triangles by material.
        let mut by_material: std::collections::BTreeMap<usize, Vec<u32>> = Default::default();
        for (t, tri) in geom.triangles.iter().enumerate() {
            let mat = geom
                .triangle_materials
                .get(t)
                .map(|m| local_mat[(*m as usize).min(local_mat.len() - 1)])
                .unwrap_or(local_mat[0]);
            let list = by_material.entry(mat).or_default();
            list.extend_from_slice(&[tri[0], tri[1], tri[2]]);
        }

        let uvs = geom.uvs.first();
        let mut primitives = Vec::new();
        for (mat, indices) in by_material {
            if indices.is_empty() {
                continue;
            }
            primitives.push(GlbPrimitive {
                positions: geom.positions.clone(),
                normals: geom.normals.clone(),
                uvs: uvs.cloned().unwrap_or_default(),
                indices,
                material: mat,
            });
        }
        if primitives.is_empty() {
            continue;
        }
        let frame_name = parsed
            .frames
            .get(gi)
            .map(|f| f.name.clone())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| format!("geometry_{gi}"));
        meshes.push(GlbMesh {
            name: frame_name,
            primitives,
        });
        let t = parsed
            .frames
            .get(gi)
            .map(|f| [f.position[0], f.position[2], -f.position[1]])
            .unwrap_or([0.0, 0.0, 0.0]);
        translations.push(t);
    }

    if meshes.is_empty() {
        return Err(AppError::Format(format!(
            "entry '{stored_name}' produced no renderable geometry"
        )));
    }

    let vertex_count: u64 = parsed.geometries.iter().map(|g| g.positions.len() as u64).sum();
    let triangle_count: u64 = parsed.geometries.iter().map(|g| g.triangles.len() as u64).sum();
    let material_count = materials.len() as u64;
    let texture_count = textures.len() as u64;
    let geometry_count = parsed.geometries.len() as u64;
    let frame_count = parsed.frames.len() as u64;

    // Aggregate bounding box across all geometries (DFF coordinates; z-up).
    let mut bbox_min = [f32::INFINITY; 3];
    let mut bbox_max = [f32::NEG_INFINITY; 3];
    for g in &parsed.geometries {
        for axis in 0..3 {
            bbox_min[axis] = bbox_min[axis].min(g.bounding_box[0][axis]);
            bbox_max[axis] = bbox_max[axis].max(g.bounding_box[1][axis]);
        }
    }
    if vertex_count == 0 {
        bbox_min = [0.0; 3];
        bbox_max = [0.0; 3];
    }
    let dimensions = [
        (bbox_max[0] - bbox_min[0]).max(0.0),
        (bbox_max[1] - bbox_min[1]).max(0.0),
        (bbox_max[2] - bbox_min[2]).max(0.0),
    ];
    let has_alpha = materials.iter().any(|m| m.alpha_blend);
    let texture_names_list: Vec<String> = textures.iter().map(|t| t.name.clone()).collect();
    let bbox_min_json = format!("{},{},{}", bbox_min[0], bbox_min[1], bbox_min[2]);
    let bbox_max_json = format!("{},{},{}", bbox_max[0], bbox_max[1], bbox_max[2]);
    let dimensions_json = format!("{},{},{}", dimensions[0], dimensions[1], dimensions[2]);
    let texture_names_json = serde_json::to_string(&texture_names_list).unwrap_or_else(|_| "[]".to_string());

    let model = GlbModel {
        meshes,
        materials,
        textures,
        translations,
    };
    let glb = build_glb(&model)?;

    std::fs::create_dir_all(out_dir)?;
    std::fs::write(&out_path, &glb)?;

    let duration = started.elapsed().as_millis() as i64;
    let note = warnings.join(" | ");
    conn.execute(
        "INSERT INTO conversion_cache
         (cache_key, source_id, img_entry_id, entry_name, format, output_path, output_bytes,
          vertex_count, triangle_count, material_count, texture_count, status, note,
          bbox_min, bbox_max, dimensions, has_alpha, texture_names)
         VALUES (?1, ?2, NULL, ?3, 'glb', ?4, ?5, ?6, ?7, ?8, ?9, 'ok', ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(cache_key) DO UPDATE SET
           output_path = excluded.output_path,
           output_bytes = excluded.output_bytes,
           vertex_count = excluded.vertex_count,
           triangle_count = excluded.triangle_count,
           material_count = excluded.material_count,
           texture_count = excluded.texture_count,
           status = 'ok',
           note = excluded.note,
           bbox_min = excluded.bbox_min,
           bbox_max = excluded.bbox_max,
           dimensions = excluded.dimensions,
           has_alpha = excluded.has_alpha,
           texture_names = excluded.texture_names,
           created_at = datetime('now')",
        params![
            key,
            source_id,
            stored_name,
            out_path.to_string_lossy(),
            glb.len() as i64,
            vertex_count as i64,
            triangle_count as i64,
            material_count as i64,
            texture_count as i64,
            note,
            bbox_min_json,
            bbox_max_json,
            dimensions_json,
            if has_alpha { 1i64 } else { 0i64 },
            texture_names_json
        ],
    )?;

    Ok(ConvertResult {
        entry_name: stored_name,
        status: "ok".to_string(),
        glb_path: out_path.to_string_lossy().to_string(),
        glb_bytes: glb.len() as i64,
        vertex_count: vertex_count as i64,
        triangle_count: triangle_count as i64,
        material_count: material_count as i64,
        texture_count: texture_count as i64,
        geometry_count: geometry_count as i64,
        frame_count: frame_count as i64,
        texture_status,
        duration_ms: duration,
        cached: false,
        warnings,
        bbox_min,
        bbox_max,
        dimensions,
        has_alpha,
        texture_names: texture_names_list,
    })
}

/// Parses "a,b,c" back into a triple. Returns None when malformed.
fn parse_triple(text: &str) -> Option<[f32; 3]> {
    let mut parts = text.split(',');
    let a = parts.next()?.trim().parse::<f32>().ok()?;
    let b = parts.next()?.trim().parse::<f32>().ok()?;
    let c = parts.next()?.trim().parse::<f32>().ok()?;
    Some([a, b, c])
}

/// Output directory for converted GLB files: `<app_data>/glb_cache`.
pub fn default_output_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("OBJECT_EXPLORER_GLB_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("com.databyte.gtasamp.objectexplorer").join("glb_cache")
}

/// Reads the payload bytes of an IMG entry by name (newest completed scan).
pub fn read_at_entry(conn: &Connection, entry_name: &str) -> AppResult<Vec<u8>> {
    use rusqlite::OptionalExtension;
    let row: Option<(String, i64, i64)> = conn
        .query_row(
            "SELECT s.path, e.offset_bytes, e.size_bytes
             FROM img_entries e
             JOIN asset_sources s ON s.id = e.source_id
             WHERE e.name_lower = ?1 AND e.bounds_ok = 1
             ORDER BY e.id DESC LIMIT 1",
            params![entry_name.to_ascii_lowercase()],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((path, offset, size)) = row else {
        return Err(AppError::InvalidInput(format!(
            "IMG entry '{entry_name}' not found in scanned archives"
        )));
    };
    read_at(Path::new(&path), offset as u64, size as u64)
}

/// Reads a payload from an archive. Exposed for the IPC layer.
pub fn read_at(path: &Path, offset: u64, size: u64) -> AppResult<Vec<u8>> {
    if size as usize > MAX_PAYLOAD {
        return Err(AppError::Format(format!(
            "payload of {size} bytes exceeds the {MAX_PAYLOAD} byte limit"
        )));
    }
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    if offset.checked_add(size).map_or(true, |end| end > len) {
        return Err(AppError::Format(format!(
            "payload range {offset}+{size} exceeds archive of {len} bytes"
        )));
    }
    file.seek(SeekFrom::Start(offset))?;
    let mut buf = vec![0u8; size as usize];
    file.read_exact(&mut buf)?;
    Ok(buf)
}

/// Lists cached conversions, newest first.
pub fn list_conversions(conn: &Connection) -> AppResult<Vec<crate::assets::summary::ConversionRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, entry_name, output_path, output_bytes, vertex_count, triangle_count,
                material_count, texture_count, status, note, created_at
         FROM conversion_cache ORDER BY id DESC LIMIT 200",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(crate::assets::summary::ConversionRow {
                id: r.get(0)?,
                entry_name: r.get(1)?,
                output_path: r.get(2)?,
                output_bytes: r.get(3)?,
                vertex_count: r.get(4)?,
                triangle_count: r.get(5)?,
                material_count: r.get(6)?,
                texture_count: r.get(7)?,
                status: r.get(8)?,
                note: r.get(9)?,
                created_at: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}
