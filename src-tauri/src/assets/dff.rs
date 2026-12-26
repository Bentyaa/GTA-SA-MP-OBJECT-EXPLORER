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
    if let Some(tex) = kids.iter().find(|k| k.kind == CHUNK_TEXTURE) {
        let tkids = read_children(buf, tex, MODE)?;
        for k in tkids {
            if k.kind == CHUNK_STRING || k.kind == CHUNK_EXTENSION {
                if let Some(name) = split_names(k.data(buf)).into_iter().next() {
                    texture_name = Some(name);
                    break;
                }
            }
        }
    }

    Ok(Material {
        flags,
        color,
        textured,
        ambient,
        specular,
        diffuse,
        texture_name,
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

    let bounding_sphere = [cur.f32()?, cur.f32()?, cur.f32()?, cur.f32()?];
    let has_positions = cur.u32()? != 0;
    let has_normals = cur.u32()? != 0;

    let mut positions = Vec::new();
    if has_positions {
        positions.reserve(num_vertices);
        for _ in 0..num_vertices {
            positions.push(cur.vec3()?);
        }
    }
    let mut normals = Vec::new();
    if has_normals {
        normals.reserve(num_vertices);
        for _ in 0..num_vertices {
            normals.push(cur.vec3()?);
        }
    }
    if num_morphs > 1 {
        warnings.push(format!(
            "geometry has {num_morphs} morph targets; only the first is used"
        ));
    }

    let materials = kids
        .iter()
        .find(|k| k.kind == CHUNK_MATERIAL_LIST)
        .map(|ml| {
            read_children(buf, ml, MODE)
                .map(|mk| {
                    mk.iter()
                        .filter(|k| k.kind == CHUNK_MATERIAL)
                        .map(|m| parse_material(buf, m))
                        .collect::<AppResult<Vec<_>>>()
                })
                .unwrap_or_else(|err| Err(err))
        })
        .transpose()?
        .unwrap_or_default();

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
        seen_atomic = true;
        atomics.push(parse_atomic(buf, k)?);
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
