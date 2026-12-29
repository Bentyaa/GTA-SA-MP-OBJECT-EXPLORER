//! RenderWare 3.6 DFF (Clump) parser for GTA San Andreas.
//!
//! Layout verified against real `gta3.img` payloads (see `probe_*` tests):
//! - chunk `size` is payload-only (header excluded)
//! - geometry struct: header 16B, UV sets (nv*8 each), triangles (nt*8,
//!   fields `v1, v2, materialIndex, v3`), morph header 24B (sphere + flags),
//!   positions (nv*12), normals (nv*12). No bounding box is stored.

use crate::assets::chunk::{read_children, Chunk, ChunkMode, Cursor};
use crate::error::{AppError, AppResult};

pub const MODE: ChunkMode = ChunkMode::PayloadOnly;

const CHUNK_STRUCT: u32 = 0x01;
const CHUNK_STRING: u32 = 0x02;
const CHUNK_EXTENSION: u32 = 0x03;
const CHUNK_TEXTURE: u32 = 0x06;
const CHUNK_MATERIAL: u32 = 0x07;
const CHUNK_MATERIAL_LIST: u32 = 0x08;
const CHUNK_FRAME_LIST: u32 = 0x0E;
const CHUNK_GEOMETRY: u32 = 0x0F;
const CHUNK_CLUMP: u32 = 0x10;
const CHUNK_ATOMIC: u32 = 0x14;
const CHUNK_GEOMETRY_LIST: u32 = 0x1A;

const MAX_VERTICES: usize = 2_000_000;
const MAX_TRIANGLES: usize = 2_000_000;
const MAX_FRAMES: usize = 100_000;
const MAX_GEOMETRIES: usize = 4_096;
const MAX_MATERIALS: usize = 4_096;
const MAX_ATOMICS: usize = 100_000;
const MAX_MORPH_TARGETS: usize = 256;
const MAX_BONES: usize = 1_024;
/// Hard input cap for `parse` itself (P11-1): a malformed IMG size field
/// can never make the parser walk an unbounded payload. Real SA DFFs are
/// orders of magnitude smaller; 64 MiB matches the COL entry cap.
pub const MAX_DFF_BYTES: usize = 64 * 1024 * 1024;

/// Rockstar 2DFX effect extension chunk (lights, particles, ...).
pub const CHUNK_2DFX: u32 = 0x0253_F2F3;
/// RenderWare skin plugin chunk inside a geometry extension.
pub const CHUNK_SKIN: u32 = 0x0116;
/// RenderWare HAnim plugin chunk inside a frame extension.
pub const CHUNK_HANIM: u32 = 0x011E;

#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    pub name: String,
    pub parent: i32,
    pub rotation: [[f32; 3]; 3],
    pub position: [f32; 3],
}

impl Frame {
    /// `true` when the rotation is (close to) the identity matrix.
    pub fn is_identity_rotation(&self) -> bool {
        let id = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
        for (a, b) in self.rotation.iter().flatten().zip(id.iter().flatten()) {
            if (a - b).abs() > 1e-4 {
                return false;
            }
        }
        self.position.iter().all(|v| v.abs() < 1e-4)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Material {
    pub flags: u32,
    pub color: [u8; 4],
    pub textured: bool,
    pub ambient: f32,
    pub specular: f32,
    pub diffuse: f32,
    pub texture_name: Option<String>,
    /// Second string of the texture chunk (mask name), when present.
    pub texture_mask_name: Option<String>,
    /// Texture struct word: filtering/addressing modes as stored.
    pub texture_filtering: u32,
}

/// One morph target of a geometry. Target 0 is mirrored into the
/// geometry-level position/normal fields for compatibility; every
/// target is preserved here (P11-1, previously only the first was read).
#[derive(Debug, Clone, PartialEq)]
pub struct MorphTarget {
    pub bounding_sphere: [f32; 4],
    pub has_positions: bool,
    pub has_normals: bool,
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
}

/// Parsed skin plugin data (diagnostic-grade: preserved exactly as
/// stored, never fabricated). Preview does not skin yet.
#[derive(Debug, Clone, PartialEq)]
pub struct SkinInfo {
    pub num_bones: u32,
    pub num_used_bones: u32,
    pub max_weights_per_vertex: u32,
    pub used_bone_indices: Vec<u8>,
    /// Per-vertex bone indices (4 per vertex) when the layout validated.
    pub vertex_bone_indices: Vec<[u8; 4]>,
    /// Per-vertex weights (4 per vertex) when the layout validated.
    pub vertex_weights: Vec<[f32; 4]>,
    /// Inverse bind matrices present in the chunk (count only).
    pub bone_matrix_count: usize,
}

/// An extension/plugin chunk that was recorded and skipped safely.
#[derive(Debug, Clone, PartialEq)]
pub struct ExtensionInfo {
    pub kind: u32,
    pub size: usize,
    /// Where it was found: "clump", "geometry N", "atomic N", "frame list".
    pub location: String,
    pub name: &'static str,
}

pub fn extension_name(kind: u32) -> &'static str {
    match kind {
        CHUNK_2DFX => "2DFX effect",
        CHUNK_SKIN => "skin plugin",
        CHUNK_HANIM => "HAnim plugin",
        0x0253_F2FE => "node name",
        0x0253_F2F6 => "extra vertex colours",
        0x0253_F2F8 => "collision plugin",
        0x0253_F2F9 => "reflection material",
        0x0253_F2FA => "specular material",
        0x0253_F2FD => "geometry extension (SA)",
        0x0253_F2FF => "embedded collision (COL)",
        0x0000_050E => "BinMesh PLG",
        _ => "unknown extension",
    }
}

fn collect_extensions(buf: &[u8], parent: &Chunk, location: &str, out: &mut Vec<ExtensionInfo>) {
    if let Ok(kids) = read_children(buf, parent, MODE) {
        for k in kids.iter().filter(|k| k.kind == CHUNK_EXTENSION) {
            if let Ok(inner) = read_children(buf, k, MODE) {
                for e in inner {
                    out.push(ExtensionInfo {
                        kind: e.kind,
                        size: e.data_len(),
                        location: location.to_string(),
                        name: extension_name(e.kind),
                    });
                }
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Geometry {
    pub flags: u16,
    pub num_textures: u16,
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    /// Per-vertex prelit colours (RGBA) when the geometry carries them.
    pub prelit: Vec<[u8; 4]>,
    /// One UV array per texture coordinate set.
    pub uvs: Vec<Vec<[f32; 2]>>,
    pub triangles: Vec<[u32; 3]>,
    pub triangle_materials: Vec<u16>,
    pub bounding_sphere: [f32; 4],
    pub bounding_box: [[f32; 3]; 2],
    pub materials: Vec<Material>,
    pub has_positions: bool,
    pub has_normals: bool,
    /// All morph targets as stored (target 0 mirrors the fields above).
    pub morph_targets: Vec<MorphTarget>,
    /// Skin plugin data when the geometry extension carries it.
    pub skin: Option<SkinInfo>,
    /// Extension chunks recorded on this geometry (2DFX, skin, ...).
    pub extensions: Vec<ExtensionInfo>,
}

/// Geometry flag bits observed in San Andreas DFFs.
pub const GEOM_PRELIT: u16 = 0x08;
pub const GEOM_NORMALS: u16 = 0x10;

#[derive(Debug, Clone, PartialEq)]
pub struct Atomic {
    pub frame_index: u32,
    pub geometry_index: u32,
    pub flags: u32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Dff {
    pub version: u32,
    pub frames: Vec<Frame>,
    pub geometries: Vec<Geometry>,
    pub atomics: Vec<Atomic>,
    pub warnings: Vec<String>,
    /// Extension chunks recorded at clump/atomic level and skipped safely.
    pub extensions: Vec<ExtensionInfo>,
}

/// Splits a NUL-separated string chunk into individual names.
fn split_names(data: &[u8]) -> Vec<String> {
    data.split(|b| *b == 0)
        .map(|s| s.iter().map(|b| *b as char).collect::<String>())
        .filter(|s| !s.is_empty())
        .collect()
}

fn struct_of<'a>(buf: &'a [u8], parent: &Chunk, what: &str) -> AppResult<&'a [u8]> {
    let kids = read_children(buf, parent, MODE)?;
    let chunk = kids
        .iter()
        .find(|k| k.kind == CHUNK_STRUCT)
        .ok_or_else(|| AppError::Format(format!("{what} has no struct chunk")))?;
    Ok(chunk.data(buf))
}

fn parse_frame_list(buf: &[u8], chunk: &Chunk) -> AppResult<Vec<Frame>> {
    let d = struct_of(buf, chunk, "frame list")?;
    let kids = read_children(buf, chunk, MODE)?;
    let mut cur = Cursor::new(d);
    let num_frames = cur.u32()? as usize;
    if num_frames > MAX_FRAMES {
        return Err(AppError::Format(format!(
            "frame list declares {num_frames} frames"
        )));
    }
    let expected = 4 + num_frames * 56;
    if d.len() < expected {
        return Err(AppError::Format(format!(
            "frame list struct is {} bytes, expected at least {expected} for {num_frames} frames",
            d.len()
        )));
    }

    let names: Vec<String> = kids
        .iter()
        .filter(|k| k.kind == CHUNK_EXTENSION || k.kind == CHUNK_STRING)
        .flat_map(|k| split_names(k.data(buf)))
        .collect();

    let mut frames = Vec::with_capacity(num_frames);
    for i in 0..num_frames {
        let mut rotation = [[0.0f32; 3]; 3];
        for row in &mut rotation {
            for cell in row.iter_mut() {
                *cell = cur.f32()?;
            }
        }
        let position = cur.vec3()?;
        let parent = cur.i32()?;
        let _flags = cur.u32()?;
        frames.push(Frame {
            name: names.get(i).cloned().unwrap_or_default(),
            parent,
            rotation,
            position,
        });
    }
    Ok(frames)
}

fn parse_material(buf: &[u8], chunk: &Chunk) -> AppResult<Material> {
    let kids = read_children(buf, chunk, MODE)?;
    let d = kids
        .iter()
        .find(|k| k.kind == CHUNK_STRUCT)
        .ok_or_else(|| AppError::Format("material has no struct chunk".to_string()))?
        .data(buf);
    if d.len() < 28 {
        return Err(AppError::Format(format!(
            "material struct is {} bytes, expected 28",
            d.len()
        )));
    }
    let mut cur = Cursor::new(d);
    let flags = cur.u32()?;
    let c = cur.take(4)?;
    let color = [c[0], c[1], c[2], c[3]];
    // RW material: flags, colour, unused, isTextured, ambient, specular, diffuse.
    let _unused = cur.u32()?;
    let textured = cur.u32()? != 0;
    let ambient = cur.f32()?;
    let specular = cur.f32()?;
    let diffuse = cur.f32()?;

    let mut texture_name = None;
    let mut texture_mask_name = None;
    let mut texture_filtering = 0u32;
    if let Some(tex) = kids.iter().find(|k| k.kind == CHUNK_TEXTURE) {
        let tkids = read_children(buf, tex, MODE)?;
        let mut names: Vec<String> = Vec::new();
        for k in &tkids {
            if k.kind == CHUNK_STRUCT {
                let d = k.data(buf);
                if d.len() >= 4 {
                    texture_filtering =
                        u32::from_le_bytes([d[0], d[1], d[2], d[3]]);
                }
            } else if k.kind == CHUNK_STRING || k.kind == CHUNK_EXTENSION {
                names.extend(split_names(k.data(buf)));
            }
        }
        texture_name = names.first().cloned();
        texture_mask_name = names.get(1).cloned();
    }

    Ok(Material {
        flags,
        color,
        textured,
        ambient,
        specular,
        diffuse,
        texture_name,
        texture_mask_name,
        texture_filtering,
    })
}

fn parse_geometry(buf: &[u8], chunk: &Chunk, warnings: &mut Vec<String>) -> AppResult<Geometry> {
    let kids = read_children(buf, chunk, MODE)?;
    let d = kids
        .iter()
        .find(|k| k.kind == CHUNK_STRUCT)
        .ok_or_else(|| AppError::Format("geometry has no struct chunk".to_string()))?
        .data(buf);

    if d.len() < 16 {
        return Err(AppError::Format(format!(
            "geometry struct is {} bytes, expected at least 16",
            d.len()
        )));
    }
    let mut cur = Cursor::new(d);
    let flags = cur.u16()?;
    let num_textures = cur.u16()?;
    let num_triangles = cur.u32()? as usize;
    let num_vertices = cur.u32()? as usize;
    let num_morphs = cur.u32()? as usize;

    if num_vertices > MAX_VERTICES || num_triangles > MAX_TRIANGLES {
        return Err(AppError::Format(format!(
            "geometry declares {num_vertices} vertices / {num_triangles} triangles"
        )));
    }
    if num_morphs == 0 {
        return Err(AppError::Format("geometry declares zero morph targets".to_string()));
    }
    if num_morphs > MAX_MORPH_TARGETS {
        return Err(AppError::Format(format!(
            "geometry declares {num_morphs} morph targets"
        )));
    }
    if num_textures > 8 {
        return Err(AppError::Format(format!(
            "geometry declares {num_textures} texture coordinate sets"
        )));
    }

    // Prelit vertex colours: nv * 4 bytes, present only when flag 0x04 is set.
    let mut prelit = Vec::new();
    if flags & GEOM_PRELIT != 0 {
        prelit.reserve(num_vertices);
        for _ in 0..num_vertices {
            let c = cur.take(4)?;
            prelit.push([c[0], c[1], c[2], c[3]]);
        }
    }

    let mut uvs: Vec<Vec<[f32; 2]>> = Vec::with_capacity(num_textures as usize);
    for _ in 0..num_textures {
        let mut set = Vec::with_capacity(num_vertices);
        for _ in 0..num_vertices {
            set.push(cur.vec2()?);
        }
        uvs.push(set);
    }

    let tri_bytes = num_triangles
        .checked_mul(8)
        .ok_or_else(|| AppError::Format("triangle block size overflows".to_string()))?;
    let raw = cur.take(tri_bytes)?;
    let mut triangles = Vec::with_capacity(num_triangles);
    let mut triangle_materials = Vec::with_capacity(num_triangles);
    for i in 0..num_triangles {
        let b = i * 8;
        let v1 = u16::from_le_bytes([raw[b], raw[b + 1]]) as u32;
        let v2 = u16::from_le_bytes([raw[b + 2], raw[b + 3]]) as u32;
        let material = u16::from_le_bytes([raw[b + 4], raw[b + 5]]);
        let v3 = u16::from_le_bytes([raw[b + 6], raw[b + 7]]) as u32;
        if v1 as usize >= num_vertices || v2 as usize >= num_vertices || v3 as usize >= num_vertices {
            return Err(AppError::Format(format!(
                "triangle {i} references vertex out of range (nv={num_vertices})"
            )));
        }
        triangles.push([v1, v2, v3]);
        triangle_materials.push(material);
    }

    // Every morph target is read and preserved (P11-1); target 0 mirrors
    // into the geometry-level fields below for existing consumers.
    let mut morph_targets: Vec<MorphTarget> = Vec::with_capacity(num_morphs);
    for _ in 0..num_morphs {
        let sphere = [cur.f32()?, cur.f32()?, cur.f32()?, cur.f32()?];
        let m_has_positions = cur.u32()? != 0;
        let m_has_normals = cur.u32()? != 0;
        let mut m_positions = Vec::new();
        if m_has_positions {
            m_positions.reserve(num_vertices);
            for _ in 0..num_vertices {
                m_positions.push(cur.vec3()?);
            }
        }
        let mut m_normals = Vec::new();
        if m_has_normals {
            m_normals.reserve(num_vertices);
            for _ in 0..num_vertices {
                m_normals.push(cur.vec3()?);
            }
        }
        morph_targets.push(MorphTarget {
            bounding_sphere: sphere,
            has_positions: m_has_positions,
            has_normals: m_has_normals,
            positions: m_positions,
            normals: m_normals,
        });
    }
    if num_morphs > 1 {
        warnings.push(format!(
            "geometry has {num_morphs} morph targets; all preserved, preview uses target 0"
        ));
    }
    if cur.remaining() > 0 {
        warnings.push(format!(
            "geometry struct has {} trailing bytes after morph targets (unknown data, skipped)",
            cur.remaining()
        ));
    }
    let first = &morph_targets[0];
    let bounding_sphere = first.bounding_sphere;
    let has_positions = first.has_positions;
    let has_normals = first.has_normals;
    let positions = first.positions.clone();
    let normals = first.normals.clone();
    let non_finite = positions
        .iter()
        .chain(normals.iter())
        .flatten()
        .filter(|v| !v.is_finite())
        .count();
    if non_finite > 0 {
        warnings.push(format!(
            "geometry has {non_finite} non-finite position/normal components"
        ));
    }

    // Material list struct: u32 count + i32 index per slot. A negative
    // index takes the next material chunk; a non-negative index references
    // an earlier slot (RenderWare material instancing). Resolving this
    // keeps triangle material indices aligned with `materials` (P11-1).
    let materials = match kids.iter().find(|k| k.kind == CHUNK_MATERIAL_LIST) {
        Some(ml) => {
            let mk = read_children(buf, ml, MODE)?;
            let mut declared: Vec<i32> = Vec::new();
            if let Some(st) = mk.iter().find(|k| k.kind == CHUNK_STRUCT) {
                let mut sc = Cursor::new(st.data(buf));
                let count = sc.u32()? as usize;
                if count > MAX_MATERIALS {
                    return Err(AppError::Format(format!(
                        "material list declares {count} materials"
                    )));
                }
                for _ in 0..count {
                    declared.push(sc.i32()?);
                }
            }
            let own: Vec<Material> = mk
                .iter()
                .filter(|k| k.kind == CHUNK_MATERIAL)
                .map(|m| parse_material(buf, m))
                .collect::<AppResult<Vec<_>>>()?;
            if declared.is_empty() {
                own
            } else {
                let mut slots: Vec<Material> = Vec::with_capacity(declared.len());
                let mut next_own = 0usize;
                for (slot, index) in declared.iter().enumerate() {
                    if *index < 0 {
                        let material = own.get(next_own).ok_or_else(|| {
                            AppError::Format(format!(
                                "material list slot {slot} has no material chunk"
                            ))
                        })?;
                        next_own += 1;
                        slots.push(material.clone());
                    } else {
                        let material = slots.get(*index as usize).ok_or_else(|| {
                            AppError::Format(format!(
                                "material list slot {slot} references missing slot {index}"
                            ))
                        })?;
                        slots.push(material.clone());
                    }
                }
                slots
            }
        }
        None => Vec::new(),
    };
    let bad_material_refs = triangle_materials
        .iter()
        .filter(|m| **m as usize >= materials.len())
        .count();
    if bad_material_refs > 0 {
        warnings.push(format!(
            "{bad_material_refs} triangles reference a material slot beyond the {} parsed",
            materials.len()
        ));
    }

    // Extensions on this geometry: recorded, skin parsed, rest skipped.
    let mut extensions = Vec::new();
    collect_extensions(buf, chunk, "geometry", &mut extensions);
    let mut skin = None;
    for ext in kids.iter().filter(|k| k.kind == CHUNK_EXTENSION) {
        if let Ok(inner) = read_children(buf, ext, MODE) {
            for e in inner.iter().filter(|e| e.kind == CHUNK_SKIN) {
                match parse_skin(e.data(buf), num_vertices) {
                    Ok(info) => {
                        warnings.push(format!(
                            "skin plugin: {} bones ({} used), max {} weights/vertex; preserved, preview not skinned",
                            info.num_bones, info.num_used_bones, info.max_weights_per_vertex
                        ));
                        skin = Some(info);
                    }
                    Err(err) => warnings.push(format!(
                        "skin plugin present but layout not validated ({err}); recorded and skipped"
                    )),
                }
            }
        }
    }

    let mut min = [f32::MAX; 3];
    let mut max = [f32::MIN; 3];
    for p in &positions {
        for axis in 0..3 {
            if p[axis] < min[axis] {
                min[axis] = p[axis];
            }
            if p[axis] > max[axis] {
                max[axis] = p[axis];
            }
        }
    }
    if positions.is_empty() {
        min = [0.0; 3];
        max = [0.0; 3];
    }

    Ok(Geometry {
        flags,
        num_textures,
        positions,
        normals,
        prelit,
        uvs,
        triangles,
        triangle_materials,
        bounding_sphere,
        bounding_box: [min, max],
        materials,
        has_positions,
        has_normals,
        morph_targets,
        skin,
        extensions,
    })
}

/// Parses the SA skin plugin payload defensively. Layout: u32 numBones,
/// u32 numUsedBones, u32 maxWeightsPerVertex, u8 usedBones[numUsed]
/// (padded to 4), u8 boneIndices[4 * numVertices],
/// f32 weights[4 * numVertices], then 16 f32 inverse bind matrices.
/// Any size mismatch is an error so the caller records a diagnostic
/// instead of inventing bone data.
fn parse_skin(data: &[u8], num_vertices: usize) -> AppResult<SkinInfo> {
    let mut cur = Cursor::new(data);
    let num_bones = cur.u32()?;
    let num_used_bones = cur.u32()?;
    let max_weights_per_vertex = cur.u32()?;
    if num_bones as usize > MAX_BONES || num_used_bones > num_bones {
        return Err(AppError::Format(format!(
            "skin declares {num_bones} bones / {num_used_bones} used"
        )));
    }
    if max_weights_per_vertex > 4 {
        return Err(AppError::Format(format!(
            "skin declares {max_weights_per_vertex} weights per vertex"
        )));
    }
    let used_raw = cur.take(num_used_bones as usize)?;
    let used_bone_indices = used_raw.to_vec();
    let pad = (4 - (num_used_bones as usize % 4)) % 4;
    cur.skip(pad)?;
    let index_bytes = num_vertices
        .checked_mul(4)
        .ok_or_else(|| AppError::Format("skin index block overflows".to_string()))?;
    let raw_indices = cur.take(index_bytes)?;
    let mut vertex_bone_indices = Vec::with_capacity(num_vertices);
    for i in 0..num_vertices {
        let b = i * 4;
        vertex_bone_indices.push([
            raw_indices[b],
            raw_indices[b + 1],
            raw_indices[b + 2],
            raw_indices[b + 3],
        ]);
    }
    let mut vertex_weights = Vec::with_capacity(num_vertices);
    for _ in 0..num_vertices {
        vertex_weights.push([cur.f32()?, cur.f32()?, cur.f32()?, cur.f32()?]);
    }
    let matrix_bytes = (num_bones as usize)
        .checked_mul(64)
        .ok_or_else(|| AppError::Format("skin matrix block overflows".to_string()))?;
    let bone_matrix_count = if cur.remaining() >= matrix_bytes {
        cur.skip(matrix_bytes)?;
        num_bones as usize
    } else {
        0
    };
    Ok(SkinInfo {
        num_bones,
        num_used_bones,
        max_weights_per_vertex,
        used_bone_indices,
        vertex_bone_indices,
        vertex_weights,
        bone_matrix_count,
    })
}

fn parse_atomic(buf: &[u8], chunk: &Chunk) -> AppResult<Atomic> {
    let kids = read_children(buf, chunk, MODE)?;
    let d = kids
        .iter()
        .find(|k| k.kind == CHUNK_STRUCT)
        .ok_or_else(|| AppError::Format("atomic has no struct chunk".to_string()))?
        .data(buf);
    let mut cur = Cursor::new(d);
    let frame_index = cur.u32()?;
    let geometry_index = cur.u32()?;
    let flags = cur.u32()?;
    let _unused = cur.u32()?;
    Ok(Atomic {
        frame_index,
        geometry_index,
        flags,
    })
}

/// Parses a complete DFF from an in-memory payload (as extracted from an IMG
/// entry). The payload must start at the Clump chunk.
pub fn parse(buf: &[u8]) -> AppResult<Dff> {
    if buf.len() > MAX_DFF_BYTES {
        return Err(AppError::Format(format!(
            "DFF payload is {} bytes, above the {MAX_DFF_BYTES} byte limit",
            buf.len()
        )));
    }
    let root = crate::assets::chunk::read_chunk(buf, 0, MODE)?;
    if root.kind != CHUNK_CLUMP {
        return Err(AppError::Format(format!(
            "DFF root chunk is 0x{:02X}, expected 0x10 (Clump)",
            root.kind
        )));
    }
    let kids = read_children(buf, &root, MODE)?;
    let mut warnings = Vec::new();

    let frames = kids
        .iter()
        .find(|k| k.kind == CHUNK_FRAME_LIST)
        .map(|fl| parse_frame_list(buf, fl))
        .transpose()?
        .unwrap_or_default();

    let mut geometries = Vec::new();
    if let Some(gl) = kids.iter().find(|k| k.kind == CHUNK_GEOMETRY_LIST) {
        let gl_kids = read_children(buf, gl, MODE)?;
        let struct_chunk = gl_kids
            .iter()
            .find(|k| k.kind == CHUNK_STRUCT)
            .ok_or_else(|| AppError::Format("geometry list has no struct chunk".to_string()))?;
        let sd = struct_chunk.data(buf);
        let mut cur = Cursor::new(sd);
        let declared = cur.u32()? as usize;
        if declared > MAX_GEOMETRIES {
            return Err(AppError::Format(format!(
                "geometry list declares {declared} geometries"
            )));
        }
        for geom in gl_kids.iter().filter(|k| k.kind == CHUNK_GEOMETRY) {
            geometries.push(parse_geometry(buf, geom, &mut warnings)?);
        }
        if geometries.len() != declared {
            warnings.push(format!(
                "geometry list declares {declared} geometries but {} were parsed",
                geometries.len()
            ));
        }
    }

    let mut atomics = Vec::new();
    let mut seen_atomic = false;
    for k in kids.iter().filter(|k| k.kind == CHUNK_ATOMIC) {
        if atomics.len() >= MAX_ATOMICS {
            return Err(AppError::Format(format!(
                "clump declares more than {MAX_ATOMICS} atomics"
            )));
        }
        seen_atomic = true;
        atomics.push(parse_atomic(buf, k)?);
    }

    // Extensions at clump/atomic level (2DFX lives on atomics in SA):
    // recorded with location, skipped safely, never fatal.
    let mut extensions = Vec::new();
    collect_extensions(buf, &root, "clump", &mut extensions);
    for (i, k) in kids
        .iter()
        .filter(|k| k.kind == CHUNK_ATOMIC)
        .enumerate()
    {
        collect_extensions(buf, k, &format!("atomic {i}"), &mut extensions);
    }
    for ext in &extensions {
        warnings.push(format!(
            "{} extension (0x{:X}, {} bytes) on {} recorded and skipped",
            ext.name, ext.kind, ext.size, ext.location
        ));
    }
    for (i, frame) in frames.iter().enumerate() {
        if frame.parent >= frames.len() as i32 || frame.parent == i as i32 {
            warnings.push(format!(
                "frame {i} has invalid parent index {}",
                frame.parent
            ));
        }
    }
    for (i, atomic) in atomics.iter().enumerate() {
        if atomic.frame_index as usize >= frames.len() && !frames.is_empty() {
            warnings.push(format!(
                "atomic {i} references missing frame {}",
                atomic.frame_index
            ));
        }
        if atomic.geometry_index as usize >= geometries.len() && !geometries.is_empty() {
            warnings.push(format!(
                "atomic {i} references missing geometry {}",
                atomic.geometry_index
            ));
        }
    }

    if geometries.is_empty() && atomics.is_empty() && frames.is_empty() {
        return Err(AppError::Format(
            "DFF contains neither frames, geometries nor atomics".to_string(),
        ));
    }
    if !seen_atomic && !geometries.is_empty() {
        warnings.push("geometry present without atomic binding; using geometry 0 for every frame".to_string());
    }

    Ok(Dff {
        version: root.version,
        frames,
        geometries,
        atomics,
        warnings,
        extensions,
    })
}

/// Parses a DFF payload with a hard cap on how many bytes may be read, so a
/// malformed external size field can never trigger a huge allocation.
pub fn parse_with_limit(buf: &[u8], max_bytes: usize) -> AppResult<Dff> {
    if buf.len() > max_bytes {
        return Err(AppError::Format(format!(
            "DFF payload is {} bytes, above the {max_bytes} byte limit",
            buf.len()
        )));
    }
    parse(buf)
}
