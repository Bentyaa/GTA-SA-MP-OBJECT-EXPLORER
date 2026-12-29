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
    /// Per-vertex colours (prelit) as RGBA floats; empty = none.
    pub colors: Vec<[f32; 4]>,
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
    let problems = validate_glb_model(model);
    if !problems.is_empty() {
        return Err(AppError::Format(format!(
            "GLB ditolak ({} masalah, tidak ada geometri dibuang diam-diam): {}",
            problems.len(),
            problems.join("; ")
        )));
    }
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
                prim.positions.len(),
                "VEC3",
                None,
                None,
            );

            let uv_view = push_view(&mut bin, &mut buffer_views, f32_bytes(&uv_flat), Some(34962))?;
            let uv_acc = push_accessor(
                &mut accessors,
                uv_view,
                5126,
                prim.positions.len(),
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

            let mut attributes = serde_json::json!({
                "POSITION": pos_acc,
                "NORMAL": norm_acc,
                "TEXCOORD_0": uv_acc,
            });
            if prim.colors.len() == prim.positions.len() && !prim.colors.is_empty() {
                let color_flat: Vec<f32> = prim.colors.iter().flat_map(|c| *c).collect();
                let color_view = push_view(&mut bin, &mut buffer_views, f32_bytes(&color_flat), Some(34962))?;
                let color_acc = push_accessor(&mut accessors, color_view, 5126, prim.colors.len(), "VEC4", None, None);
                attributes["COLOR_0"] = serde_json::json!(color_acc);
            }
            prims.push(serde_json::json!({
                "attributes": attributes,
                "indices": idx_acc,
                "material": prim.material,
                "mode": 4,
            }));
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

    // One node per mesh (P11-5): translations may be empty (= zero) or
    // exactly mesh-count (validated above); node mesh indices can never
    // shift because no mesh is skipped anymore.
    let nodes: Vec<serde_json::Value> = model
        .meshes
        .iter()
        .enumerate()
        .map(|(i, mesh)| {
            let t = model.translations.get(i).copied().unwrap_or([0.0; 3]);
            serde_json::json!({
                "mesh": i,
                "translation": t,
                "name": mesh.name,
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

    let total = 12usize
        .checked_add(8 + json_bytes.len() + 8 + buffer_len)
        .filter(|t| *t <= u32::MAX as usize)
        .ok_or_else(|| AppError::Format("GLB melebihi batas u32".to_string()))?;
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

// ------------------------------------------------------------ P11-5 validator

/// Validates a `GlbModel` before writing. Returns every problem found;
/// empty = writable. Nothing is silently dropped or remapped: empty
/// primitives/meshes, out-of-range material/texture/index references,
/// partial attribute arrays and non-finite values are all errors.
/// Empty normals/uvs/colors are legal (writer fills defaults / omits
/// COLOR_0); a non-empty array must match the position count exactly.
pub fn validate_glb_model(model: &GlbModel) -> Vec<String> {
    let mut problems = Vec::new();
    if model.meshes.is_empty() {
        problems.push("tidak ada mesh".to_string());
    }
    if !model.translations.is_empty() && model.translations.len() != model.meshes.len() {
        problems.push(format!(
            "translations {} != meshes {} (transform tidak boleh bergeser)",
            model.translations.len(),
            model.meshes.len()
        ));
    }
    for (i, t) in model.translations.iter().enumerate() {
        if !t.iter().all(|v| v.is_finite()) {
            problems.push(format!("translation mesh {i} non-finite"));
        }
    }
    for (i, tex) in model.textures.iter().enumerate() {
        let expected = (tex.width as usize)
            .checked_mul(tex.height as usize)
            .and_then(|n| n.checked_mul(4));
        if tex.width == 0 || tex.height == 0 || expected != Some(tex.rgba.len()) {
            problems.push(format!(
                "tekstur {i} '{}' {}x{} rgba {} byte tidak konsisten",
                tex.name,
                tex.width,
                tex.height,
                tex.rgba.len()
            ));
        }
    }
    for (i, m) in model.materials.iter().enumerate() {
        if !m.base_color.iter().all(|v| v.is_finite()) {
            problems.push(format!("material {i} base_color non-finite"));
        }
        if let Some(t) = m.base_color_texture {
            if t >= model.textures.len() {
                problems.push(format!(
                    "material {i} mereferensikan tekstur {t} di luar {} tekstur",
                    model.textures.len()
                ));
            }
        }
    }
    for (mi, mesh) in model.meshes.iter().enumerate() {
        if mesh.primitives.is_empty() {
            problems.push(format!("mesh {mi} '{}' tanpa primitive", mesh.name));
        }
        for (pi, prim) in mesh.primitives.iter().enumerate() {
            let at = format!("mesh {mi} primitive {pi}");
            if prim.positions.is_empty() {
                problems.push(format!("{at}: positions kosong"));
            }
            if prim.indices.is_empty() || prim.indices.len() % 3 != 0 {
                problems.push(format!(
                    "{at}: indices {} bukan kelipatan 3 positif",
                    prim.indices.len()
                ));
            }
            if prim.material >= model.materials.len() {
                problems.push(format!(
                    "{at}: material {} di luar {} material",
                    prim.material,
                    model.materials.len()
                ));
            }
            for (label, len) in [
                ("normals", prim.normals.len()),
                ("uvs", prim.uvs.len()),
                ("colors", prim.colors.len()),
            ] {
                if len != 0 && len != prim.positions.len() {
                    problems.push(format!(
                        "{at}: {label} {len} != positions {}",
                        prim.positions.len()
                    ));
                }
            }
            if prim.positions.iter().flatten().any(|v| !v.is_finite())
                || prim.normals.iter().flatten().any(|v| !v.is_finite())
                || prim.uvs.iter().flatten().any(|v| !v.is_finite())
                || prim.colors.iter().flatten().any(|v| !v.is_finite())
            {
                problems.push(format!("{at}: atribut non-finite"));
            }
            if let Some(bad) = prim
                .indices
                .iter()
                .find(|idx| **idx as usize >= prim.positions.len())
            {
                problems.push(format!(
                    "{at}: index {bad} di luar {} vertex",
                    prim.positions.len()
                ));
            }
        }
    }
    problems
}

/// Diagnostic summary of a written `.glb` byte buffer (P11-5).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct GlbValidation {
    pub valid: bool,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    pub meshes: usize,
    pub primitives: usize,
    pub materials: usize,
    pub textures: usize,
    pub images: usize,
    pub accessors: usize,
    pub vertices: usize,
    pub triangles: usize,
    pub color_primitives: usize,
    pub provenance_primitives: usize,
    /// Y-up bounds across all POSITION accessors, when readable.
    pub bounds_min: Option<[f32; 3]>,
    pub bounds_max: Option<[f32; 3]>,
}

fn json_usize(v: &serde_json::Value, key: &str) -> Option<usize> {
    v.get(key).and_then(|x| x.as_u64()).map(|x| x as usize)
}

/// Parses and cross-checks a GLB buffer: header/chunk layout, JSON
/// references (node→mesh, primitive→material/accessor,
/// material→texture→image, accessor→bufferView→BIN range), attribute
/// count agreement, index range, and POSITION min/max vs actual data.
pub fn validate_glb(bytes: &[u8]) -> GlbValidation {
    let mut out = GlbValidation::default();
    let err = |out: &mut GlbValidation, msg: String| out.errors.push(msg);
    if bytes.len() < 20 || &bytes[0..4] != b"glTF" {
        err(&mut out, "magic glTF tidak ada / buffer terlalu kecil".into());
        return out;
    }
    let u32_at = |off: usize| -> usize {
        u32::from_le_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]]) as usize
    };
    if u32_at(4) != 2 {
        err(&mut out, format!("versi GLB {} != 2", u32_at(4)));
    }
    if u32_at(8) != bytes.len() {
        err(&mut out, format!("panjang deklarasi {} != {}", u32_at(8), bytes.len()));
    }
    let json_len = u32_at(12);
    if bytes.len() < 20 + json_len || &bytes[16..20] != b"JSON" {
        err(&mut out, "chunk JSON terpotong / tipe salah".into());
        return out;
    }
    let json: serde_json::Value = match serde_json::from_slice(&bytes[20..20 + json_len]) {
        Ok(v) => v,
        Err(e) => {
            err(&mut out, format!("JSON tidak valid: {e}"));
            return out;
        }
    };
    let bin_off = 20 + json_len;
    let (bin_len, bin_start) = if bytes.len() >= bin_off + 8 && &bytes[bin_off + 4..bin_off + 8] == b"BIN\0" {
        (u32_at(bin_off), bin_off + 8)
    } else {
        err(&mut out, "chunk BIN tidak ada".into());
        (0, bytes.len())
    };
    if bin_start + bin_len > bytes.len() {
        err(&mut out, "chunk BIN melebihi buffer".into());
    }
    let bin = &bytes[bin_start.min(bytes.len())..(bin_start + bin_len).min(bytes.len())];

    let arr = |key: &str| -> Vec<serde_json::Value> {
        json.get(key).and_then(|v| v.as_array()).cloned().unwrap_or_default()
    };
    let (meshes, materials, textures, images, accessors, views, nodes) = (
        arr("meshes"), arr("materials"), arr("textures"), arr("images"),
        arr("accessors"), arr("bufferViews"), arr("nodes"),
    );
    out.meshes = meshes.len();
    out.materials = materials.len();
    out.textures = textures.len();
    out.images = images.len();
    out.accessors = accessors.len();
    if json.pointer("/buffers/0/byteLength").and_then(|v| v.as_u64()) != Some(bin_len as u64) {
        err(&mut out, "buffers[0].byteLength != panjang chunk BIN".into());
    }
    for (i, view) in views.iter().enumerate() {
        let (off, len) = (json_usize(view, "byteOffset").unwrap_or(0), json_usize(view, "byteLength").unwrap_or(0));
        if off.checked_add(len).map(|end| end > bin.len()).unwrap_or(true) {
            err(&mut out, format!("bufferView {i} [{off}..{}) di luar BIN {}", off + len, bin.len()));
        }
    }
    // Accessor byte ranges.
    let comp_size = |ct: usize| match ct { 5120 | 5121 => 1, 5122 | 5123 => 2, 5125 | 5126 => 4, _ => 0 };
    let type_comps = |t: &str| match t { "SCALAR" => 1, "VEC2" => 2, "VEC3" => 3, "VEC4" => 4, _ => 0 };
    let accessor_range = |idx: usize| -> Option<(usize, usize, usize)> {
        let acc = accessors.get(idx)?;
        let view = views.get(json_usize(acc, "bufferView")?)?;
        let count = json_usize(acc, "count")?;
        let elem = comp_size(json_usize(acc, "componentType")?)
            * type_comps(acc.get("type")?.as_str()?);
        if elem == 0 { return None; }
        let start = json_usize(view, "byteOffset").unwrap_or(0)
            + json_usize(acc, "byteOffset").unwrap_or(0);
        Some((start, count, elem))
    };
    for (i, node) in nodes.iter().enumerate() {
        if let Some(m) = json_usize(node, "mesh") {
            if m >= meshes.len() {
                err(&mut out, format!("node {i} mesh {m} di luar {} mesh", meshes.len()));
            }
        }
    }
    for (i, tex) in textures.iter().enumerate() {
        match json_usize(tex, "source") {
            Some(s) if s < images.len() => {}
            _ => err(&mut out, format!("texture {i} source di luar {} image", images.len())),
        }
    }
    for (i, mat) in materials.iter().enumerate() {
        if let Some(t) = mat.pointer("/pbrMetallicRoughness/baseColorTexture/index").and_then(|v| v.as_u64()) {
            if t as usize >= textures.len() {
                err(&mut out, format!("material {i} tekstur {t} di luar {} tekstur", textures.len()));
            }
        }
    }
    let mut bmin = [f32::INFINITY; 3];
    let mut bmax = [f32::NEG_INFINITY; 3];
    for (mi, mesh) in meshes.iter().enumerate() {
        let prims = mesh.get("primitives").and_then(|v| v.as_array()).cloned().unwrap_or_default();
        if prims.is_empty() {
            err(&mut out, format!("mesh {mi} tanpa primitive"));
        }
        let has_provenance = mesh.pointer("/extras/gtoe/dffGeometry").is_some();
        for (pi, prim) in prims.iter().enumerate() {
            out.primitives += 1;
            if has_provenance { out.provenance_primitives += 1; }
            let at = format!("mesh {mi} primitive {pi}");
            if let Some(m) = json_usize(prim, "material") {
                if m >= materials.len() {
                    err(&mut out, format!("{at}: material {m} di luar {}", materials.len()));
                }
            }
            let attrs = prim.get("attributes").cloned().unwrap_or_default();
            let pos_idx = attrs.get("POSITION").and_then(|v| v.as_u64()).map(|v| v as usize);
            let Some(pos_idx) = pos_idx else {
                err(&mut out, format!("{at}: POSITION tidak ada"));
                continue;
            };
            let Some((pstart, pcount, pelem)) = accessor_range(pos_idx) else {
                err(&mut out, format!("{at}: accessor POSITION {pos_idx} tidak valid"));
                continue;
            };
            if pelem != 12 || pstart + pcount * 12 > bin.len() {
                err(&mut out, format!("{at}: data POSITION di luar BIN"));
                continue;
            }
            out.vertices += pcount;
            let mut amin = [f32::INFINITY; 3];
            let mut amax = [f32::NEG_INFINITY; 3];
            for v in 0..pcount {
                for axis in 0..3 {
                    let o = pstart + v * 12 + axis * 4;
                    let val = f32::from_le_bytes([bin[o], bin[o + 1], bin[o + 2], bin[o + 3]]);
                    if !val.is_finite() {
                        err(&mut out, format!("{at}: POSITION non-finite"));
                    }
                    amin[axis] = amin[axis].min(val);
                    amax[axis] = amax[axis].max(val);
                }
            }
            for axis in 0..3 {
                bmin[axis] = bmin[axis].min(amin[axis]);
                bmax[axis] = bmax[axis].max(amax[axis]);
            }
            if let Some(acc) = accessors.get(pos_idx) {
                for (key, actual) in [("min", amin), ("max", amax)] {
                    if let Some(declared) = acc.get(key).and_then(|v| v.as_array()) {
                        for axis in 0..3 {
                            let d = declared.get(axis).and_then(|v| v.as_f64()).unwrap_or(f64::NAN) as f32;
                            if (d - actual[axis]).abs() > 1e-5 {
                                err(&mut out, format!("{at}: POSITION {key}[{axis}] {d} != data {}", actual[axis]));
                            }
                        }
                    } else {
                        out.warnings.push(format!("{at}: POSITION tanpa min/max"));
                    }
                }
            }
            for name in ["NORMAL", "TEXCOORD_0", "COLOR_0"] {
                if let Some(ai) = attrs.get(name).and_then(|v| v.as_u64()).map(|v| v as usize) {
                    if name == "COLOR_0" { out.color_primitives += 1; }
                    match accessor_range(ai) {
                        Some((start, count, elem)) => {
                            if count != pcount {
                                err(&mut out, format!("{at}: {name} count {count} != POSITION {pcount}"));
                            }
                            if start + count * elem > bin.len() {
                                err(&mut out, format!("{at}: {name} di luar BIN"));
                            }
                        }
                        None => err(&mut out, format!("{at}: accessor {name} {ai} tidak valid")),
                    }
                }
            }
            match prim.get("indices").and_then(|v| v.as_u64()).map(|v| v as usize) {
                Some(ii) => match accessor_range(ii) {
                    Some((start, count, elem)) => {
                        if count % 3 != 0 {
                            err(&mut out, format!("{at}: indices {count} bukan kelipatan 3"));
                        }
                        out.triangles += count / 3;
                        if elem == 4 && start + count * 4 <= bin.len() {
                            for k in 0..count {
                                let o = start + k * 4;
                                let idx = u32::from_le_bytes([bin[o], bin[o + 1], bin[o + 2], bin[o + 3]]) as usize;
                                if idx >= pcount {
                                    err(&mut out, format!("{at}: index {idx} di luar {pcount} vertex"));
                                    break;
                                }
                            }
                        } else if start + count * elem > bin.len() {
                            err(&mut out, format!("{at}: indices di luar BIN"));
                        }
                    }
                    None => err(&mut out, format!("{at}: accessor indices {ii} tidak valid")),
                },
                None => out.warnings.push(format!("{at}: tanpa indices (non-indexed)")),
            }
        }
    }
    if out.vertices > 0 {
        out.bounds_min = Some(bmin);
        out.bounds_max = Some(bmax);
    }
    out.valid = out.errors.is_empty();
    out
}
