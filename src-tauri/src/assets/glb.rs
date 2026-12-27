//! glTF 2.0 binary (.glb) writer for decoded DFF/TXD assets.
//!
//! Layout follows the glTF 2.0 spec exactly:
//! - 12-byte header: magic `glTF`, version 2, total length
//! - JSON chunk (type `JSON`), 4-byte aligned with spaces
//! - BIN chunk (type `BIN\0`), 4-byte aligned with zeros
//!
//! Vertex data is stored as 32-bit floats and indices as u32, so no extension
//! (`KHR_mesh_quantization`) is required. Y-up conversion is applied (see
//! `dff`/`col` notes: GTA is Z-up, glTF is Y-up).
//!
//! The writer is deliberately dependency-free: the JSON is assembled with
//! `serde_json` (already used by Tauri) and buffer views are packed by hand.

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq)]
pub struct GlbMaterial {
    pub name: String,
    pub base_color: [f32; 4],
    pub alpha_blend: bool,
    pub base_color_texture: Option<usize>,
    pub double_sided: bool,
    /// P7-4 provenance: DFF geometry index this material came from.
    /// `None` for synthetic/test materials without a DFF source.
    pub dff_geometry: Option<usize>,
    /// P7-4 provenance: DFF material-list indices (within `dff_geometry`)
    /// collapsed into this GLB material by the converter's texture-name
    /// dedup. Empty when the geometry had no material list at all (the
    /// synthetic fallback material), so no SA-MP materialindex maps to it.
    pub dff_material_indices: Vec<usize>,
    /// P7-4 provenance: DFF texture name of the source material(s).
    pub dff_texture_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GlbTexture {
    pub name: String,
    pub width: u32,
    pub height: u32,
    /// RGBA8, row-major, `width * height * 4` bytes.
    pub rgba: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GlbPrimitive {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub uvs: Vec<[f32; 2]>,
    pub indices: Vec<u32>,
    pub material: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GlbMesh {
    pub name: String,
    pub primitives: Vec<GlbPrimitive>,
    /// P7-4 provenance: DFF geometry index this mesh was built from.
    pub dff_geometry: Option<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GlbModel {
    pub meshes: Vec<GlbMesh>,
    pub materials: Vec<GlbMaterial>,
    pub textures: Vec<GlbTexture>,
    /// Per-mesh translation (frame positions).
    pub translations: Vec<[f32; 3]>,
}

fn align4(out: &mut Vec<u8>, pad: u8) {
    while out.len() % 4 != 0 {
        out.push(pad);
    }
}

fn f32_bytes(values: &[f32]) -> &[u8] {
    // Safe: f32 has no padding and alignment 4.
    unsafe {
        std::slice::from_raw_parts(values.as_ptr() as *const u8, values.len() * 4)
    }
}

fn u32_bytes(values: &[u32]) -> &[u8] {
    unsafe {
        std::slice::from_raw_parts(values.as_ptr() as *const u8, values.len() * 4)
    }
}

/// Encodes RGBA8 pixels to a PNG (stored deflate blocks; no external crates).
/// Also used by the texture thumbnail IPC, so it is public.
pub fn encode_png_rgba(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    png_rgba(width, height, rgba)
}

fn png_rgba(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]); // 8-bit RGBA
    write_chunk(&mut out, b"IHDR", &ihdr);

    // Deflate (zlib) the raw scanlines. Use a tiny uncompressed zlib stream so
    // no external dependency is needed (stored blocks).
    let mut raw = Vec::with_capacity((width as usize * 4 + 1) * height as usize);
    for y in 0..height as usize {
        raw.push(0u8); // filter: none
        let start = y * width as usize * 4;
        raw.extend_from_slice(&rgba[start..start + width as usize * 4]);
    }
    write_chunk(&mut out, b"IDAT", &zlib_store(&raw));
    write_chunk(&mut out, b"IEND", &[]);
    out
}

fn write_chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    out.extend_from_slice(&crc32(kind, data).to_be_bytes());
}

fn crc32(a: &[u8], b: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for byte in a.iter().chain(b.iter()) {
        crc ^= *byte as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xedb8_8320 & mask);
        }
    }
    !crc
}

/// Builds a valid zlib stream using stored (uncompressed) deflate blocks.
fn zlib_store(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + 6 + data.len() / 65535 * 5);
    out.push(0x78); // CMF: deflate, 32K window
    out.push(0x01); // FLG: check bits (0x7801 % 31 == 0)
    let mut pos = 0usize;
    while pos < data.len() || (data.is_empty() && pos == 0) {
        let chunk = (data.len() - pos).min(65535);
        let last = pos + chunk >= data.len();
        out.push(if last { 0x01 } else { 0x00 });
        out.extend_from_slice(&(chunk as u16).to_le_bytes());
        out.extend_from_slice(&(!(chunk as u16)).to_le_bytes());
        out.extend_from_slice(&data[pos..pos + chunk]);
        pos += chunk;
        if chunk == 0 {
            break;
        }
    }
    // Adler-32
    let (mut a, mut b) = (1u32, 0u32);
    for byte in data {
        a = (a + *byte as u32) % 65521;
        b = (b + a) % 65521;
    }
    out.extend_from_slice(&((b << 16) | a).to_be_bytes());
    out
}

use std::collections::BTreeMap;

/// Builds a `.glb` buffer. All attribute accessors are float/uint32 so no
/// extension is needed.
pub fn build_glb(model: &GlbModel) -> AppResult<Vec<u8>> {
    let mut bin: Vec<u8> = Vec::new();
    let mut buffer_views: Vec<serde_json::Value> = Vec::new();
    let mut accessors: Vec<serde_json::Value> = Vec::new();

    let push_view = |bin: &mut Vec<u8>,
                     buffer_views: &mut Vec<serde_json::Value>,
                     bytes: &[u8],
                     target: Option<u32>|
     -> Result<usize, AppError> {
        align4(bin, 0);
        let offset = bin.len();
        bin.extend_from_slice(bytes);
        let mut view = serde_json::json!({
            "buffer": 0,
            "byteOffset": offset,
            "byteLength": bytes.len(),
        });
        if let Some(t) = target {
            view["target"] = serde_json::json!(t);
        }
        buffer_views.push(view);
        Ok(buffer_views.len() - 1)
    };

    let push_accessor = |accessors: &mut Vec<serde_json::Value>,
                         view: usize,
                         component_type: u32,
                         count: usize,
                         kind: &str,
                         min: Option<[f32; 3]>,
                         max: Option<[f32; 3]>|
     -> usize {
        let mut acc = serde_json::json!({
            "bufferView": view,
            "componentType": component_type,
            "count": count,
            "type": kind,
        });
        if let (Some(min), Some(max)) = (min, max) {
            acc["min"] = serde_json::json!(min);
            acc["max"] = serde_json::json!(max);
        }
        accessors.push(acc);
        accessors.len() - 1
    };

    // Images (PNG) and textures.
    let mut images: Vec<serde_json::Value> = Vec::new();
    for (i, tex) in model.textures.iter().enumerate() {
        let png = png_rgba(tex.width, tex.height, &tex.rgba);
        let view = push_view(&mut bin, &mut buffer_views, &png, None)?;
        images.push(serde_json::json!({
            "bufferView": view,
            "mimeType": "image/png",
            "name": format!("{}_{i}", tex.name),
        }));
    }
    let textures: Vec<serde_json::Value> = (0..model.textures.len())
        .map(|i| serde_json::json!({ "source": i }))
        .collect();

    // Materials.
    let gltf_materials: Vec<serde_json::Value> = model
        .materials
        .iter()
        .map(|m| {
            let mut pbr = serde_json::json!({
                "baseColorFactor": m.base_color,
                "metallicFactor": 0.0,
                "roughnessFactor": 0.9,
            });
            if let Some(tex) = m.base_color_texture {
                pbr["baseColorTexture"] = serde_json::json!({ "index": tex });
            }
            let mut mat = serde_json::json!({
                "name": m.name,
                "pbrMetallicRoughness": pbr,
                "doubleSided": m.double_sided,
            });
            if m.alpha_blend {
                mat["alphaMode"] = serde_json::json!("BLEND");
            } else {
                mat["alphaMode"] = serde_json::json!("MASK");
                mat["alphaCutoff"] = serde_json::json!(0.5);
            }
            // P7-4: explicit DFF slot provenance for the Studio material
            // preview. Without this the frontend would have to guess the
            // materialindex -> mesh mapping from names/order (the
            // converter dedups same-texture materials within a geometry,
            // so GLB order alone is NOT the DFF slot order).
            if let Some(geometry) = m.dff_geometry {
                mat["extras"] = serde_json::json!({
                    "gtoe": {
                        "dffGeometry": geometry,
                        "dffMaterialIndices": m.dff_material_indices,
                        "dffTextureName": m.dff_texture_name,
                    }
                });
            }
            mat
        })
        .collect();

    // Meshes.
    let mut gltf_meshes: Vec<serde_json::Value> = Vec::new();
    for mesh in &model.meshes {
        let mut prims = Vec::new();
        for prim in &mesh.primitives {
            if prim.positions.is_empty() || prim.indices.is_empty() {
                continue;
            }

            let mut pos_flat = Vec::with_capacity(prim.positions.len() * 3);
            let mut min = [f32::INFINITY; 3];
            let mut max = [f32::NEG_INFINITY; 3];
            let mut norm_flat = Vec::with_capacity(prim.normals.len() * 3);
            let mut uv_flat = Vec::with_capacity(prim.uvs.len() * 2);

            for (i, p) in prim.positions.iter().enumerate() {
                // GTA is Z-up; glTF is Y-up: (x, y, z) -> (x, z, -y).
                let out = [p[0], p[2], -p[1]];
                pos_flat.extend_from_slice(&out);
                for axis in 0..3 {
                    min[axis] = min[axis].min(out[axis]);
                    max[axis] = max[axis].max(out[axis]);
                }
                if let Some(n) = prim.normals.get(i) {
                    norm_flat.extend_from_slice(&[n[0], n[2], -n[1]]);
                } else {
                    norm_flat.extend_from_slice(&[0.0, 1.0, 0.0]);
                }
                if let Some(uv) = prim.uvs.get(i) {
                    // GTA V is top-down; glTF expects bottom-up.
                    uv_flat.extend_from_slice(&[uv[0], 1.0 - uv[1]]);
                } else {
                    uv_flat.extend_from_slice(&[0.0, 0.0]);
                }
            }

            let pos_view = push_view(&mut bin, &mut buffer_views, f32_bytes(&pos_flat), Some(34962))?;
            let pos_acc = push_accessor(
                &mut accessors,
                pos_view,
                5126,
                prim.positions.len(),
                "VEC3",
                Some(min),
                Some(max),
            );

            let norm_view = push_view(&mut bin, &mut buffer_views, f32_bytes(&norm_flat), Some(34962))?;
            let norm_acc = push_accessor(
                &mut accessors,
                norm_view,
                5126,
                prim.normals.len().max(prim.positions.len()),
                "VEC3",
                None,
                None,
            );

            let uv_view = push_view(&mut bin, &mut buffer_views, f32_bytes(&uv_flat), Some(34962))?;
            let uv_acc = push_accessor(
                &mut accessors,
                uv_view,
                5126,
                prim.uvs.len().max(prim.positions.len()),
                "VEC2",
                None,
                None,
            );

            let idx_view = push_view(&mut bin, &mut buffer_views, u32_bytes(&prim.indices), Some(34963))?;
            let idx_acc = push_accessor(
                &mut accessors,
                idx_view,
                5125,
                prim.indices.len(),
                "SCALAR",
                None,
                None,
            );

            prims.push(serde_json::json!({
                "attributes": {
                    "POSITION": pos_acc,
                    "NORMAL": norm_acc,
                    "TEXCOORD_0": uv_acc,
                },
                "indices": idx_acc,
                "material": prim.material,
                "mode": 4,
            }));
        }

        if prims.is_empty() {
            continue;
        }
        let mut gltf_mesh = serde_json::json!({
            "name": mesh.name,
            "primitives": prims,
        });
        if let Some(geometry) = mesh.dff_geometry {
            gltf_mesh["extras"] = serde_json::json!({ "gtoe": { "dffGeometry": geometry } });
        }
        gltf_meshes.push(gltf_mesh);
    }

    if gltf_meshes.is_empty() {
        return Err(AppError::Format(
            "cannot write GLB: no non-empty mesh primitives".to_string(),
        ));
    }

    let nodes: Vec<serde_json::Value> = model
        .translations
        .iter()
        .enumerate()
        .map(|(i, t)| {
            serde_json::json!({
                "mesh": i,
                "translation": t,
                "name": model.meshes.get(i).map(|m| m.name.clone()).unwrap_or_default(),
            })
        })
        .collect();

    align4(&mut bin, 0);
    let buffer_len = bin.len();

    let mut root = BTreeMap::new();
    root.insert("asset", serde_json::json!({ "version": "2.0", "generator": "GTA SA-MP Object Explorer" }));
    for (k, v) in [
        ("scene", serde_json::json!(0)),
        ("scenes", serde_json::json!([{ "nodes": (0..nodes.len()).collect::<Vec<_>>() }])),
        ("nodes", serde_json::json!(nodes)),
        ("meshes", serde_json::json!(gltf_meshes)),
        ("materials", serde_json::json!(gltf_materials)),
        ("textures", serde_json::json!(textures)),
        ("images", serde_json::json!(images)),
        ("accessors", serde_json::json!(accessors)),
        ("bufferViews", serde_json::json!(buffer_views)),
        ("buffers", serde_json::json!([{ "byteLength": buffer_len }])),
    ] {
        root.insert(k, v);
    }

    let json = serde_json::to_string(&root)
        .map_err(|e| AppError::Format(format!("GLB JSON serialization failed: {e}")))?;
    let mut json_bytes = json.into_bytes();
    align4(&mut json_bytes, b' ');

    let total = 12 + 8 + json_bytes.len() + 8 + buffer_len;
    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(b"glTF");
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&(total as u32).to_le_bytes());
    out.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(b"JSON");
    out.extend_from_slice(&json_bytes);
    out.extend_from_slice(&(buffer_len as u32).to_le_bytes());
    out.extend_from_slice(b"BIN\0");
    out.extend_from_slice(&bin);
    Ok(out)
}
