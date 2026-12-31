//! Binary YBN (phBound) decoder, version 43 (Phase 18 stage 2).
//!
//! Layout proven against the szio ground-truth pair
//! (`test_bounds.ybn` + `.ybn.xml`: Composite -> 1 GeometryBVH child,
//! 2 vertices, 1 Capsule polygon radius 0.25, 1 material, composite
//! flags) and the real corpus (bengkel_free2 5 YBN + ls_hills_house
//! `water_col_lshh.ybn`): every file is a Composite root whose
//! children are GeometryBVH nodes; dequantized vertices lie inside
//! the node box and stored triangle areas match the area recomputed
//! from dequantized vertices (median relative error ~0). Primitive
//! bound node types Box (3) / Capsule (1) / Cloth (15) are proven
//! from the YFT ground-truth pairs that embed the same phBound
//! structs; other type values are reported, not guessed.
//!
//! Proven fields (system segment, all bounds-checked):
//!
//! - Base (0x70 bytes): type u32 +0x10, sphere radius f32 +0x14,
//!   box max vec3 +0x20 (w = margin), box min vec3 +0x30,
//!   box center vec3 +0x40, sphere center vec3 +0x50,
//!   inertia vec3 + volume f32 +0x60. The qwords at +0x00/+0x08 are
//!   vtable/aux pointers whose targets are not trusted.
//! - Composite (+0x70..0xB0): children pointer array +0x70,
//!   per-child 4x4 transform array +0x78 (identity on the whole
//!   YBN corpus), flags pair array +0x90 (u32 type flags, u32
//!   include flags per child; the +0x98 array duplicates it on the
//!   corpus), child count/capacity u16 +0xA0. The +0x88 aux array
//!   (per-child boxes) is not decoded; the child node itself
//!   carries its box.
//! - GeometryBVH (0x140 bytes): polygons ptr +0x88, vertex
//!   quantization scale vec3 +0x90, geometry center vec3 +0xA0,
//!   vertices ptr +0xB0 (i16 xyz, stride 6;
//!   `pos = center + q * scale`), vertex count +0xD0, polygon
//!   count +0xD4, per-polygon material index bytes ptr +0x118,
//!   material count +0x120. The BVH trees at +0xF0/+0x130 and the
//!   optional +0xB8 array are not decoded (diagnostic); material
//!   *definitions* are not present in the file, only indices.
//! - Polygon (16 bytes): type in the low 3 bits of the first u32
//!   (0 Triangle, 1 Sphere, 2 Capsule, 3 Box, 4 Cylinder; sphere/
//!   cylinder names are by elimination + radius/index shape, the
//!   rest are ground-truth proven). Triangle: first u32 is the
//!   stored area float (low bits zeroed), u16 v1/v2/v3 +4/+6/+8,
//!   u16 edge neighbours +10/+12/+14 (0xFFFF = none). Box: u16
//!   v1..v4 at +4. Sphere/Capsule/Cylinder: f32 radius +4, u16
//!   first vertex +2, u16 second vertex +8 (capsule/cylinder).
//!   Vertex indices carry a flag in bit 15 (shrunk-vertex marker);
//!   the index is `raw & 0x7FFF`, proven by the area check above.
//!
//! Only version 43 is proven; other versions are reported, not
//! force-parsed. Everything is capped and panic-free.

use super::model::{Bounds, BoundsNode, BoundsPolygon, DeepParse, ParsedResource, Vec3};
use super::resource::decompress_rsc7;
use super::rsc7bin::{Reader, Segment, Segments};
use super::{Diagnostic, Provenance, SupportStatus};
use serde::Serialize;
use std::collections::HashSet;

/// Only YBN version proven against real samples so far.
pub const YBN_PROVEN_VERSION: u32 = 43;
/// Hostile-input caps.
pub const MAX_BOUND_NODES: usize = 4096;
pub const MAX_BOUND_DEPTH: usize = 32;
pub const MAX_COMPOSITE_CHILDREN: u32 = 1024;
pub const MAX_GEOMETRY_VERTICES: u32 = 65_535;
pub const MAX_GEOMETRY_POLYGONS: u32 = 1_000_000;
pub const MAX_MATERIALS: u32 = 256;
pub const MAX_TOTAL_VERTICES: usize = 4_000_000;
pub const MAX_TOTAL_POLYGONS: usize = 4_000_000;

pub const BOUND_TYPE_CAPSULE: u32 = 1;
pub const BOUND_TYPE_BOX: u32 = 3;
pub const BOUND_TYPE_GEOMETRY_BVH: u32 = 8;
pub const BOUND_TYPE_COMPOSITE: u32 = 10;
pub const BOUND_TYPE_CLOTH: u32 = 15;

/// Label for a proven phBound type value; unknown values stay numeric.
pub fn bound_type_label(raw: u32) -> String {
    match raw {
        BOUND_TYPE_CAPSULE => "Capsule".into(),
        BOUND_TYPE_BOX => "Box".into(),
        BOUND_TYPE_GEOMETRY_BVH => "GeometryBVH".into(),
        BOUND_TYPE_COMPOSITE => "Composite".into(),
        BOUND_TYPE_CLOTH => "Cloth".into(),
        other => format!("Unknown({other})"),
    }
}

/// Label for a polygon type (low 3 bits of the first polygon word).
pub fn polygon_type_label(raw: u32) -> String {
    match raw {
        0 => "Triangle".into(),
        1 => "Sphere".into(),
        2 => "Capsule".into(),
        3 => "Box".into(),
        4 => "Cylinder".into(),
        other => format!("Unknown({other})"),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct YbnPolygon {
    /// Triangle / Sphere / Capsule / Box / Cylinder / Unknown(n).
    pub kind: String,
    pub type_raw: u32,
    /// Vertex indices with the bit-15 flag masked off.
    pub vertex_indices: Vec<u32>,
    /// Bit-15 flag per vertex index (shrunk-vertex marker).
    pub vertex_flags: Vec<bool>,
    /// Triangle edge neighbours; `None` where the file stores 0xFFFF.
    pub edge_indices: Vec<Option<u32>>,
    /// Stored triangle area (first word as float), triangles only.
    pub area: Option<f32>,
    /// Sphere/Capsule/Cylinder radius.
    pub radius: Option<f32>,
    /// Index into the geometry material table (definitions are not
    /// stored in the YBN; only the index is proven).
    pub material_index: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct YbnGeometry {
    pub vertices: Vec<Vec3>,
    pub polygons: Vec<YbnPolygon>,
    pub material_count: u32,
    pub quantization_scale: Vec3,
    pub geometry_center: Vec3,
}

#[derive(Debug, Clone, Serialize)]
pub struct YbnChild {
    /// `None` for a null child slot (XML type="None").
    pub node: Option<Box<YbnNode>>,
    pub type_flags: u32,
    pub include_flags: u32,
    /// Per-child transform rows as stored (identity on the corpus).
    pub transform: [[f32; 4]; 4],
}

#[derive(Debug, Clone, Serialize)]
pub struct YbnNode {
    pub node_type: String,
    pub type_raw: u32,
    /// Byte offset of the struct in the system segment.
    pub offset: usize,
    pub bounds: Bounds,
    pub margin: f32,
    pub inertia: Vec3,
    pub volume: f32,
    pub geometry: Option<YbnGeometry>,
    pub children: Vec<YbnChild>,
}

impl YbnNode {
    /// Convert into the existing model struct. Composite flags,
    /// transforms, margin and polygon edges/areas have no model
    /// field and stay in the detailed tree (see diagnostics).
    pub fn to_bounds_node(&self) -> BoundsNode {
        let (vertices, polygons) = match &self.geometry {
            Some(g) => (
                g.vertices.clone(),
                g.polygons
                    .iter()
                    .map(|p| BoundsPolygon {
                        kind: p.kind.clone(),
                        vertex_indices: p.vertex_indices.clone(),
                        radius: p.radius,
                        material_index: p.material_index,
                    })
                    .collect(),
            ),
            None => (Vec::new(), Vec::new()),
        };
        BoundsNode {
            node_type: self.node_type.clone(),
            bounds: self.bounds.clone(),
            // Base material/room fields are zero across the corpus
            // and their offsets are unproven; never invented.
            material_index: None,
            room_id: None,
            vertices,
            polygons,
            children: self
                .children
                .iter()
                .filter_map(|c| c.node.as_ref().map(|n| n.to_bounds_node()))
                .collect(),
        }
    }

    pub fn count_nodes(&self) -> usize {
        1 + self
            .children
            .iter()
            .filter_map(|c| c.node.as_ref())
            .map(|n| n.count_nodes())
            .sum::<usize>()
    }
    pub fn count_vertices(&self) -> usize {
        self.geometry.as_ref().map(|g| g.vertices.len()).unwrap_or(0)
            + self
                .children
                .iter()
                .filter_map(|c| c.node.as_ref())
                .map(|n| n.count_vertices())
                .sum::<usize>()
    }
    pub fn count_polygons(&self) -> usize {
        self.geometry.as_ref().map(|g| g.polygons.len()).unwrap_or(0)
            + self
                .children
                .iter()
                .filter_map(|c| c.node.as_ref())
                .map(|n| n.count_polygons())
                .sum::<usize>()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct YbnBinary {
    pub version: u32,
    pub system_bytes: usize,
    pub graphics_bytes: usize,
    pub root: Option<YbnNode>,
    pub diagnostics: Vec<Diagnostic>,
}

struct Ctx<'a> {
    reader: Reader<'a>,
    diagnostics: Vec<Diagnostic>,
    visited: HashSet<usize>,
    total_vertices: usize,
    total_polygons: usize,
    saw_bvh_tree: bool,
    saw_aux_array: bool,
    saw_non_identity_transform: bool,
}

impl Ctx<'_> {
    fn f32(&self, offset: usize, field: &'static str) -> f32 {
        self.reader.f32(Segment::System, offset, field).unwrap_or(0.0)
    }
    fn u32(&self, offset: usize, field: &'static str) -> u32 {
        self.reader.u32(Segment::System, offset, field).unwrap_or(0)
    }
    fn vec3(&self, offset: usize, field: &'static str) -> Vec3 {
        [
            self.f32(offset, field),
            self.f32(offset + 4, field),
            self.f32(offset + 8, field),
        ]
    }
    fn diag(&mut self, code: &'static str, message: String) {
        // Keep diagnostics bounded on hostile input.
        if self.diagnostics.len() < 64 {
            self.diagnostics.push(Diagnostic::new(code, message));
        }
    }
}

fn parse_polygon(
    ctx: &mut Ctx,
    base: usize,
    material_index: Option<u32>,
    vertex_count: u32,
    bad_indices: &mut usize,
) -> Option<YbnPolygon> {
    let bytes = ctx.reader.bytes(Segment::System, base, 16, "ybn.polygon").ok()?;
    let word0 = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    let type_raw = word0 & 7;
    let u16at = |off: usize| u16::from_le_bytes([bytes[off], bytes[off + 1]]) as u32;
    let mut raw_indices: Vec<u32> = Vec::new();
    let mut edge_indices: Vec<Option<u32>> = Vec::new();
    let mut area = None;
    let mut radius = None;
    match type_raw {
        0 => {
            area = Some(f32::from_bits(word0));
            raw_indices = vec![u16at(4), u16at(6), u16at(8)];
            edge_indices = [10, 12, 14]
                .iter()
                .map(|&off| {
                    let v = u16at(off);
                    if v == 0xFFFF { None } else { Some(v) }
                })
                .collect();
        }
        3 => raw_indices = vec![u16at(4), u16at(6), u16at(8), u16at(10)],
        1 | 2 | 4 => {
            radius = Some(f32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]));
            raw_indices.push(u16at(2));
            if type_raw != 1 {
                raw_indices.push(u16at(8));
            }
        }
        _ => {}
    }
    if let Some(r) = radius {
        if !r.is_finite() || r < 0.0 {
            ctx.diag(
                "ybn_polygon_bad_radius",
                format!("polygon @0x{base:x} radius {r} is not finite/non-negative; kept as stored"),
            );
        }
    }
    let mut vertex_indices = Vec::with_capacity(raw_indices.len());
    let mut vertex_flags = Vec::with_capacity(raw_indices.len());
    for raw in raw_indices {
        vertex_flags.push(raw & 0x8000 != 0);
        let idx = raw & 0x7FFF;
        if idx >= vertex_count {
            *bad_indices += 1;
        }
        vertex_indices.push(idx);
    }
    Some(YbnPolygon {
        kind: polygon_type_label(type_raw),
        type_raw,
        vertex_indices,
        vertex_flags,
        edge_indices,
        area,
        radius,
        material_index,
    })
}

fn parse_geometry(ctx: &mut Ctx, base: usize) -> Option<YbnGeometry> {
    // Struct is 0x140 bytes; require the whole header in bounds.
    if let Err(e) = ctx.reader.bytes(Segment::System, base, 0x140, "ybn.geometry") {
        ctx.diag(e.code, e.message);
        return None;
    }
    let vertex_count = ctx.u32(base + 0xD0, "ybn.geometry.vertex_count");
    let polygon_count = ctx.u32(base + 0xD4, "ybn.geometry.polygon_count");
    let material_count = ctx.u32(base + 0x120, "ybn.geometry.material_count");
    if vertex_count > MAX_GEOMETRY_VERTICES
        || polygon_count > MAX_GEOMETRY_POLYGONS
        || material_count > MAX_MATERIALS
    {
        ctx.diag(
            "ybn_geometry_count_over_cap",
            format!(
                "geometry @0x{base:x} counts verts={vertex_count} polys={polygon_count} mats={material_count} exceed caps; geometry skipped"
            ),
        );
        return None;
    }
    if ctx.total_vertices + vertex_count as usize > MAX_TOTAL_VERTICES
        || ctx.total_polygons + polygon_count as usize > MAX_TOTAL_POLYGONS
    {
        ctx.diag(
            "ybn_total_count_over_cap",
            format!("geometry @0x{base:x} would exceed total vertex/polygon caps; skipped"),
        );
        return None;
    }
    let dup_count = ctx.u32(base + 0x84, "ybn.geometry.vertex_count_dup");
    if dup_count != vertex_count {
        ctx.diag(
            "ybn_vertex_count_mismatch",
            format!("geometry @0x{base:x} vertex count {vertex_count} != duplicate field {dup_count}"),
        );
    }
    if ctx.u32(base + 0xF0, "ybn.geometry.bvh") != 0
        || ctx.u32(base + 0x130, "ybn.geometry.optimized_bvh") != 0
    {
        ctx.saw_bvh_tree = true;
    }
    if ctx.u32(base + 0xB8, "ybn.geometry.aux") != 0 {
        ctx.saw_aux_array = true;
    }
    let scale = ctx.vec3(base + 0x90, "ybn.geometry.quant_scale");
    let center = ctx.vec3(base + 0xA0, "ybn.geometry.center");
    if scale.iter().any(|v| !v.is_finite()) || center.iter().any(|v| !v.is_finite()) {
        ctx.diag(
            "ybn_geometry_bad_quantization",
            format!("geometry @0x{base:x} quantization scale/center not finite; geometry skipped"),
        );
        return None;
    }

    // Vertices: i16 xyz stride 6, pos = center + q * scale.
    let mut vertices = Vec::with_capacity(vertex_count as usize);
    if vertex_count > 0 {
        let ptr = match ctx.reader.ptr(Segment::System, base + 0xB0, Segment::System, "ybn.geometry.vertices") {
            Ok(p) => p,
            Err(e) => {
                ctx.diag(e.code, e.message);
                return None;
            }
        };
        let raw = match ctx.reader.bytes(
            Segment::System,
            ptr.offset,
            vertex_count as usize * 6,
            "ybn.geometry.vertices",
        ) {
            Ok(b) => b,
            Err(e) => {
                ctx.diag(e.code, e.message);
                return None;
            }
        };
        for i in 0..vertex_count as usize {
            let q = |axis: usize| {
                i16::from_le_bytes([raw[i * 6 + axis * 2], raw[i * 6 + axis * 2 + 1]]) as f32
            };
            vertices.push([
                center[0] + q(0) * scale[0],
                center[1] + q(1) * scale[1],
                center[2] + q(2) * scale[2],
            ]);
        }
    }

    // Per-polygon material index bytes.
    let mut material_bytes: Vec<u8> = Vec::new();
    if polygon_count > 0 {
        match ctx.reader.ptr(Segment::System, base + 0x118, Segment::System, "ybn.geometry.materials") {
            Ok(ptr) => match ctx.reader.bytes(
                Segment::System,
                ptr.offset,
                polygon_count as usize,
                "ybn.geometry.materials",
            ) {
                Ok(b) => material_bytes = b.to_vec(),
                Err(e) => ctx.diag(e.code, e.message),
            },
            Err(e) => ctx.diag(e.code, e.message),
        }
    }
    let bad_materials = material_bytes.iter().filter(|&&m| m as u32 >= material_count).count();
    if bad_materials > 0 {
        ctx.diag(
            "ybn_material_index_out_of_range",
            format!(
                "geometry @0x{base:x}: {bad_materials} polygon material indices >= material count {material_count}"
            ),
        );
    }

    let mut polygons = Vec::with_capacity(polygon_count as usize);
    if polygon_count > 0 {
        let ptr = match ctx.reader.ptr(Segment::System, base + 0x88, Segment::System, "ybn.geometry.polygons") {
            Ok(p) => p,
            Err(e) => {
                ctx.diag(e.code, e.message);
                return None;
            }
        };
        if let Err(e) = ctx.reader.bytes(
            Segment::System,
            ptr.offset,
            polygon_count as usize * 16,
            "ybn.geometry.polygons",
        ) {
            ctx.diag(e.code, e.message);
            return None;
        }
        let mut bad_indices = 0usize;
        let mut unknown_types = 0usize;
        for i in 0..polygon_count as usize {
            let mat = material_bytes.get(i).map(|&m| m as u32);
            if let Some(poly) =
                parse_polygon(ctx, ptr.offset + i * 16, mat, vertex_count, &mut bad_indices)
            {
                if poly.type_raw > 4 {
                    unknown_types += 1;
                }
                polygons.push(poly);
            }
        }
        if bad_indices > 0 {
            ctx.diag(
                "ybn_polygon_vertex_out_of_range",
                format!(
                    "geometry @0x{base:x}: {bad_indices} polygon vertex indices >= vertex count {vertex_count} (after masking bit 15)"
                ),
            );
        }
        if unknown_types > 0 {
            ctx.diag(
                "ybn_polygon_type_unknown",
                format!("geometry @0x{base:x}: {unknown_types} polygons with unproven type 5..7; indices not guessed"),
            );
        }
    }
    ctx.total_vertices += vertices.len();
    ctx.total_polygons += polygons.len();
    Some(YbnGeometry {
        vertices,
        polygons,
        material_count,
        quantization_scale: scale,
        geometry_center: center,
    })
}

fn parse_composite_children(ctx: &mut Ctx, base: usize, depth: usize) -> Vec<YbnChild> {
    let mut children = Vec::new();
    if let Err(e) = ctx.reader.bytes(Segment::System, base, 0xB0, "ybn.composite") {
        ctx.diag(e.code, e.message);
        return children;
    }
    let count = ctx.reader.u16(Segment::System, base + 0xA0, "ybn.composite.count").unwrap_or(0) as u32;
    let capacity = ctx.reader.u16(Segment::System, base + 0xA2, "ybn.composite.capacity").unwrap_or(0) as u32;
    if count > capacity || count > MAX_COMPOSITE_CHILDREN {
        ctx.diag(
            "ybn_composite_count_invalid",
            format!("composite @0x{base:x} child count {count} capacity {capacity} invalid/over cap; children skipped"),
        );
        return children;
    }
    if count == 0 {
        return children;
    }
    let arr = match ctx.reader.ptr(Segment::System, base + 0x70, Segment::System, "ybn.composite.children") {
        Ok(p) => p.offset,
        Err(e) => {
            ctx.diag(e.code, e.message);
            return children;
        }
    };
    if let Err(e) = ctx.reader.bytes(Segment::System, arr, count as usize * 8, "ybn.composite.children") {
        ctx.diag(e.code, e.message);
        return children;
    }
    // Optional per-child arrays; absence is a diagnostic, not fatal.
    let transforms = ctx
        .reader
        .ptr(Segment::System, base + 0x78, Segment::System, "ybn.composite.transforms")
        .ok()
        .filter(|p| {
            ctx.reader
                .bytes(Segment::System, p.offset, count as usize * 64, "ybn.composite.transforms")
                .is_ok()
        })
        .map(|p| p.offset);
    let flags = ctx
        .reader
        .ptr(Segment::System, base + 0x90, Segment::System, "ybn.composite.flags")
        .ok()
        .filter(|p| {
            ctx.reader
                .bytes(Segment::System, p.offset, count as usize * 8, "ybn.composite.flags")
                .is_ok()
        })
        .map(|p| p.offset);
    if transforms.is_none() || flags.is_none() {
        ctx.diag(
            "ybn_composite_aux_missing",
            format!(
                "composite @0x{base:x}: transform array {} / flags array {} missing or out of bounds",
                if transforms.is_some() { "ok" } else { "missing" },
                if flags.is_some() { "ok" } else { "missing" }
            ),
        );
    }
    // The +0x98 flags array duplicates +0x90 on the corpus; flag drift.
    if let (Some(fa), Ok(fb)) = (
        flags,
        ctx.reader.ptr(Segment::System, base + 0x98, Segment::System, "ybn.composite.flags2"),
    ) {
        if fb.offset != fa
            && ctx
                .reader
                .bytes(Segment::System, fb.offset, count as usize * 8, "ybn.composite.flags2")
                .is_ok()
        {
            let differ = (0..count as usize * 2)
                .any(|i| ctx.u32(fa + i * 4, "ybn.flags") != ctx.u32(fb.offset + i * 4, "ybn.flags2"));
            if differ {
                ctx.diag(
                    "ybn_composite_flags_arrays_differ",
                    format!("composite @0x{base:x}: +0x90 and +0x98 flag arrays differ; +0x90 used"),
                );
            }
        }
    }

    for i in 0..count as usize {
        let (type_flags, include_flags) = match flags {
            Some(f) => (ctx.u32(f + i * 8, "ybn.flags"), ctx.u32(f + i * 8 + 4, "ybn.flags")),
            None => (0, 0),
        };
        let mut transform = [[0.0f32; 4]; 4];
        if let Some(t) = transforms {
            for r in 0..4 {
                for c in 0..4 {
                    transform[r][c] = ctx.f32(t + i * 64 + r * 16 + c * 4, "ybn.transform");
                }
            }
            // Identity check on the 3x3 rotation + translation row;
            // the w column carries garbage on real files.
            let identity = (0..3).all(|r| {
                (0..3).all(|c| (transform[r][c] - if r == c { 1.0 } else { 0.0 }).abs() < 1e-6)
            }) && transform[3][..3].iter().all(|v| v.abs() < 1e-6);
            if !identity {
                ctx.saw_non_identity_transform = true;
            }
        }
        let raw = ctx.u32(arr + i * 8, "ybn.composite.child");
        let node = if raw == 0 {
            None
        } else {
            match ctx.reader.ptr(Segment::System, arr + i * 8, Segment::System, "ybn.composite.child") {
                Ok(p) => parse_node(ctx, p.offset, depth + 1).map(Box::new),
                Err(e) => {
                    ctx.diag(e.code, e.message);
                    None
                }
            }
        };
        children.push(YbnChild { node, type_flags, include_flags, transform });
    }
    children
}

fn parse_node(ctx: &mut Ctx, base: usize, depth: usize) -> Option<YbnNode> {
    if depth > MAX_BOUND_DEPTH {
        ctx.diag("ybn_tree_too_deep", format!("bound node @0x{base:x} beyond depth cap {MAX_BOUND_DEPTH}; skipped"));
        return None;
    }
    if ctx.visited.len() >= MAX_BOUND_NODES {
        ctx.diag("ybn_too_many_nodes", format!("bound node cap {MAX_BOUND_NODES} reached; rest skipped"));
        return None;
    }
    if !ctx.visited.insert(base) {
        ctx.diag("ybn_node_cycle", format!("bound node @0x{base:x} visited twice (cycle/shared); skipped"));
        return None;
    }
    if let Err(e) = ctx.reader.bytes(Segment::System, base, 0x70, "ybn.node") {
        ctx.diag(e.code, e.message);
        return None;
    }
    let type_raw = ctx.u32(base + 0x10, "ybn.node.type");
    let mut node = YbnNode {
        node_type: bound_type_label(type_raw),
        type_raw,
        offset: base,
        bounds: Bounds {
            box_min: Some(ctx.vec3(base + 0x30, "ybn.node.box_min")),
            box_max: Some(ctx.vec3(base + 0x20, "ybn.node.box_max")),
            sphere_center: Some(ctx.vec3(base + 0x50, "ybn.node.sphere_center")),
            sphere_radius: Some(ctx.f32(base + 0x14, "ybn.node.sphere_radius")),
        },
        margin: ctx.f32(base + 0x2C, "ybn.node.margin"),
        inertia: ctx.vec3(base + 0x60, "ybn.node.inertia"),
        volume: ctx.f32(base + 0x6C, "ybn.node.volume"),
        geometry: None,
        children: Vec::new(),
    };
    match type_raw {
        BOUND_TYPE_COMPOSITE => {
            node.children = parse_composite_children(ctx, base, depth);
        }
        BOUND_TYPE_GEOMETRY_BVH => {
            node.geometry = parse_geometry(ctx, base);
        }
        BOUND_TYPE_CAPSULE | BOUND_TYPE_BOX | BOUND_TYPE_CLOTH => {
            // Primitive node: base fields only are proven.
        }
        other => {
            ctx.diag(
                "ybn_bound_type_unproven",
                format!("bound node @0x{base:x} type {other} is not proven; base fields only, inner structure not guessed"),
            );
        }
    }
    Some(node)
}

/// Parse a binary YBN payload into the detailed bound tree.
/// Structural failures are diagnostics, never panics or invented data.
pub fn parse_ybn_binary_detailed(name: &str, data: &[u8]) -> YbnBinary {
    let fail = |diagnostics: Vec<Diagnostic>, version: u32| YbnBinary {
        version,
        system_bytes: 0,
        graphics_bytes: 0,
        root: None,
        diagnostics,
    };
    let (header, payload) = match decompress_rsc7(data) {
        Ok(v) => v,
        Err(d) => return fail(vec![d], 0),
    };
    if header.version != YBN_PROVEN_VERSION {
        return fail(
            vec![Diagnostic::new(
                "ybn_version_unproven",
                format!(
                    "{name}: YBN version {} is not proven (only v{YBN_PROVEN_VERSION} decoded); not force-parsed",
                    header.version
                ),
            )],
            header.version,
        );
    }
    let segments = match Segments::split(&header, &payload) {
        Ok(s) => s,
        Err(e) => return fail(vec![e.to_diagnostic()], header.version),
    };
    let mut ctx = Ctx {
        reader: Reader::new(segments),
        diagnostics: Vec::new(),
        visited: HashSet::new(),
        total_vertices: 0,
        total_polygons: 0,
        saw_bvh_tree: false,
        saw_aux_array: false,
        saw_non_identity_transform: false,
    };
    if !segments.graphics.is_empty() {
        ctx.diag(
            "ybn_graphics_segment_nonempty",
            format!(
                "graphics segment is {} bytes; corpus YBN files have none, contents not decoded",
                segments.graphics.len()
            ),
        );
    }
    let root = parse_node(&mut ctx, 0, 0);
    if ctx.saw_bvh_tree {
        ctx.diag(
            "ybn_bvh_tree_undecoded",
            "GeometryBVH acceleration trees (+0xF0/+0x130) are present but not decoded; vertices/polygons/material indices are".into(),
        );
    }
    if ctx.saw_aux_array {
        ctx.diag(
            "ybn_geometry_aux_undecoded",
            "geometry +0xB8 auxiliary array present on some nodes; not decoded".into(),
        );
    }
    if ctx.saw_non_identity_transform {
        ctx.diag(
            "ybn_composite_transform_non_identity",
            "some composite child transforms are not identity; they are kept in the detailed tree but not applied in the model conversion".into(),
        );
    }
    YbnBinary {
        version: header.version,
        system_bytes: segments.system.len(),
        graphics_bytes: segments.graphics.len(),
        root,
        diagnostics: ctx.diagnostics,
    }
}

/// Deep-parse entry point: binary YBN into the existing model.
/// PARTIALLY_SUPPORTED when a bound tree was proven (BVH trees,
/// material definitions and composite aux arrays remain undecoded).
pub fn parse_ybn_binary(name: &str, data: &[u8]) -> DeepParse {
    let detailed = parse_ybn_binary_detailed(name, data);
    let provenance = Provenance::file(name, data.len());
    let Some(root) = &detailed.root else {
        return DeepParse {
            status: SupportStatus::HeaderOnly,
            resource: ParsedResource::Undecoded { label: name.to_string() },
            provenance,
            diagnostics: detailed.diagnostics,
        };
    };
    let mut diagnostics = detailed.diagnostics.clone();
    diagnostics.push(Diagnostic::new(
        "ybn_binary_decoded",
        format!(
            "binary YBN v{} decoded: {} bound nodes, {} vertices, {} polygons; BVH trees/material definitions/composite aux undecoded",
            detailed.version,
            root.count_nodes(),
            root.count_vertices(),
            root.count_polygons()
        ),
    ));
    DeepParse {
        status: SupportStatus::PartiallySupported,
        resource: ParsedResource::Bounds { root: root.to_bounds_node() },
        provenance,
        diagnostics,
    }
}
