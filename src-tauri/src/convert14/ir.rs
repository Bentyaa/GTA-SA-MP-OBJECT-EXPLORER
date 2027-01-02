//! Common Intermediate Representation (P14-1). Independent of both
//! the GTA V source formats and the GTA SA target formats: the
//! converter lifts parsed GTA V resources into this shape, and the
//! GTA SA compatibility layer / exporters (later stages) consume it.
//! Every property group carries a [`PropStatus`] so loss is explicit,
//! never silent. Coordinates are GTA world convention (X east,
//! Y north, Z up, metres) — shared by GTA V and GTA SA.

use crate::gta5::{Diagnostic, Provenance};
use serde::Serialize;
use std::collections::BTreeMap;

pub type Vec3 = [f32; 3];

/// Per-property conversion honesty.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PropStatus {
    /// Copied from source unchanged.
    Native,
    /// Transformed losslessly (e.g. axis mapping, BC decode).
    Converted,
    /// Mapped to a close-but-not-identical equivalent.
    Approximated,
    /// Present in source, no IR/target equivalent; metadata kept.
    Unsupported,
    /// Absent from source (or not decoded yet).
    Missing,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct IrBounds {
    pub min: Option<Vec3>,
    pub max: Option<Vec3>,
    pub sphere_center: Option<Vec3>,
    pub sphere_radius: Option<f32>,
}

impl IrBounds {
    pub fn from_positions(positions: &[Vec3]) -> Self {
        let mut min = [f32::INFINITY; 3];
        let mut max = [f32::NEG_INFINITY; 3];
        let mut any = false;
        for p in positions {
            if p.iter().all(|c| c.is_finite()) {
                any = true;
                for i in 0..3 {
                    min[i] = min[i].min(p[i]);
                    max[i] = max[i].max(p[i]);
                }
            }
        }
        if !any {
            return Self::default();
        }
        let center = [
            (min[0] + max[0]) / 2.0,
            (min[1] + max[1]) / 2.0,
            (min[2] + max[2]) / 2.0,
        ];
        let radius = (0..3).map(|i| (max[i] - min[i]) / 2.0).map(|d| d * d).sum::<f32>().sqrt();
        Self { min: Some(min), max: Some(max), sphere_center: Some(center), sphere_radius: Some(radius) }
    }
}

/// One draw group: a source geometry with a single material reference.
#[derive(Debug, Clone, Serialize)]
pub struct IrSubmesh {
    pub material_index: Option<usize>,
    /// Source shader index this submesh referenced, for provenance.
    pub source_shader_index: Option<u32>,
    pub lod: String,
    pub positions: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    /// Empty when the source reader did not extract tangents.
    pub tangents: Vec<[f32; 4]>,
    pub uvs: Vec<[f32; 2]>,
    pub colors: Vec<[u8; 4]>,
    pub indices: Vec<u32>,
    pub bounds: IrBounds,
    pub status: BTreeMap<&'static str, PropStatus>,
    /// _v15 per-triangle export marks (parallel to
    /// `indices.chunks_exact(3)`; empty = no marks). Set by the
    /// interior pipeline per entity before part splitting and
    /// carried through `split_submesh_capped`, so the DFF writer
    /// and the split budget agree:
    /// - `suppress_backface_copy`: antiparallel sheet pair
    ///   (blackboard) whose generated reversed copy would land
    ///   in front of the partner sheet — emit front face only.
    /// - `drop_visual`: glass triangle crossing a portal
    ///   opening with no door entity — emit nothing.
    /// - `drop_derived_collision`: portal-blocking derived
    ///   collision / isolated prop-top component — visual
    ///   stays, derived collision skips the triangle.
    #[serde(skip_serializing)]
    pub suppress_backface_copy: Vec<bool>,
    #[serde(skip_serializing)]
    pub drop_visual: Vec<bool>,
    #[serde(skip_serializing)]
    pub drop_derived_collision: Vec<bool>,
}

impl IrSubmesh {
    /// Mark lookup tolerant of the empty (unmarked) vectors.
    pub fn tri_marked(marks: &[bool], tri_index: usize) -> bool {
        marks.get(tri_index).copied().unwrap_or(false)
    }
    /// Ensure all three mark vectors cover every triangle.
    pub fn ensure_tri_marks(&mut self) {
        let tris = self.indices.len() / 3;
        for marks in [&mut self.suppress_backface_copy,
                      &mut self.drop_visual,
                      &mut self.drop_derived_collision] {
            if marks.len() < tris {
                marks.resize(tris, false);
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct IrMaterial {
    pub name: String,
    pub shader_file: Option<String>,
    /// RGBA 0..1 tint (matMaterialColorScale) when present.
    pub base_color: Option<[f32; 4]>,
    pub diffuse_texture: Option<String>,
    /// All source texture slots by parameter name, preserved.
    pub texture_slots: BTreeMap<String, String>,
    pub alpha: Option<f32>,
    /// "opaque" | "alpha_test" | "alpha_blend" | "unknown".
    pub blend: String,
    pub flags: Vec<String>,
    /// Source properties with no SA equivalent, kept verbatim.
    pub unsupported_props: Vec<String>,
    pub status: BTreeMap<&'static str, PropStatus>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IrTexture {
    pub name: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// Source format label, e.g. D3DFMT_DXT5 / BC7.
    pub source_format: Option<String>,
    pub mip_levels: Option<u32>,
    pub has_alpha: Option<bool>,
    /// Decoded RGBA8 level 0 when pixel data was available.
    #[serde(skip_serializing)]
    pub rgba8: Option<Vec<u8>>,
    pub pixel_status: PropStatus,
    pub provenance: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct IrCollisionPrimitive {
    /// Triangle / Box / Sphere / Capsule / Cylinder / ...
    pub kind: String,
    pub vertex_indices: Vec<u32>,
    pub radius: Option<f32>,
    pub material_index: Option<u32>,
    pub room_id: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IrCollision {
    pub node_type: String,
    pub vertices: Vec<Vec3>,
    pub primitives: Vec<IrCollisionPrimitive>,
    pub bounds: IrBounds,
    pub children: Vec<IrCollision>,
    pub status: PropStatus,
}

/// Phase 15 (MLO) extension metadata: carried, never reconstructed
/// from placement alone.
#[derive(Debug, Clone, Default, Serialize)]
pub struct InteriorExtension {
    pub room_ids: Vec<u32>,
    pub portal_metadata: Vec<String>,
    pub door_metadata: Vec<String>,
    pub interior_bounds: Option<IrBounds>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IrEntity {
    pub entity_type: String,
    pub archetype_name: Option<String>,
    pub position: Option<Vec3>,
    pub rotation_quat: Option<[f32; 4]>,
    pub scale_xy: Option<f32>,
    pub scale_z: Option<f32>,
    pub guid: Option<u64>,
    pub provenance: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct IrAsset {
    pub name: Option<String>,
    pub submeshes: Vec<IrSubmesh>,
    pub materials: Vec<IrMaterial>,
    pub textures: Vec<IrTexture>,
    pub collision: Option<IrCollision>,
    pub entities: Vec<IrEntity>,
    pub interior: InteriorExtension,
    pub bounds: IrBounds,
    pub provenance: Provenance,
    pub diagnostics: Vec<Diagnostic>,
}
