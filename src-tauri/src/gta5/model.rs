//! GTA V parsed-resource data model (P13-2). Deliberately shaped so
//! Phase 14 can lift it into the common intermediate representation:
//! geometry/material/texture/entity structs carry only data actually
//! read from the source, plus provenance and diagnostics.

use super::{Diagnostic, Provenance, SupportStatus};
use serde::Serialize;

pub type Vec3 = [f32; 3];
pub type Quat = [f32; 4];

#[derive(Debug, Clone, Default, Serialize)]
pub struct Bounds {
    pub box_min: Option<Vec3>,
    pub box_max: Option<Vec3>,
    pub sphere_center: Option<Vec3>,
    pub sphere_radius: Option<f32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Geometry {
    pub shader_index: Option<u32>,
    pub layout: String,
    /// Vertex attribute names in buffer order, as declared.
    pub attributes: Vec<String>,
    pub positions: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    /// RGBA bytes per vertex when a Colour0 attribute exists.
    pub colours0: Vec<[u8; 4]>,
    pub texcoords0: Vec<[f32; 2]>,
    pub indices: Vec<u32>,
    pub bounds: Bounds,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShaderParameter {
    pub name: String,
    pub kind: String,
    /// Texture name when `kind == "Texture"`.
    pub texture_name: Option<String>,
    pub vector: Option<[f32; 4]>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Material {
    pub name: String,
    pub shader_file: Option<String>,
    pub render_bucket: Option<u32>,
    pub parameters: Vec<ShaderParameter>,
}

impl Material {
    pub fn texture_names(&self) -> Vec<&str> {
        self.parameters.iter().filter_map(|p| p.texture_name.as_deref()).collect()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct TextureInfo {
    pub name: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub mip_levels: Option<u32>,
    pub format: Option<String>,
    pub file_name: Option<String>,
    pub usage: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DrawableModel {
    /// LOD bucket the model came from: High/Med/Low/Vlow.
    pub lod: String,
    pub has_skin: bool,
    pub bone_index: Option<u32>,
    pub geometries: Vec<Geometry>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Drawable {
    pub name: Option<String>,
    pub bounds: Bounds,
    pub materials: Vec<Material>,
    pub embedded_textures: Vec<TextureInfo>,
    pub models: Vec<DrawableModel>,
    /// Embedded bounds (Drawable > Bounds) when present.
    pub bounds_node: Option<Box<BoundsNode>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MapEntity {
    /// Item type attribute, e.g. CEntityDef / CMloInstanceDef.
    pub entity_type: String,
    pub archetype_name: Option<String>,
    /// Binary YMAP archetypeName hash (Phase 18); the name itself
    /// is only present when proven by joaat equality.
    pub archetype_hash: Option<u32>,
    pub flags: Option<u32>,
    pub position: Option<Vec3>,
    pub rotation: Option<Quat>,
    pub scale_xy: Option<f32>,
    pub scale_z: Option<f32>,
    pub parent_index: Option<i64>,
    pub guid: Option<u64>,
    pub lod_dist: Option<f32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MapData {
    pub name: Option<String>,
    /// Binary YMAP name/parent hashes when names are unproven.
    pub name_hash: Option<u32>,
    pub parent: Option<String>,
    pub parent_hash: Option<u32>,
    pub entities: Vec<MapEntity>,
    pub entities_extents_min: Option<Vec3>,
    pub entities_extents_max: Option<Vec3>,
    pub streaming_extents_min: Option<Vec3>,
    pub streaming_extents_max: Option<Vec3>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Archetype {
    /// Proven name, or `hash_xxxxxxxx` for binary YTYP archetypes
    /// whose name string is not in the file.
    pub name: String,
    pub name_hash: Option<u32>,
    pub archetype_type: Option<String>,
    pub texture_dictionary: Option<String>,
    pub texture_dictionary_hash: Option<u32>,
    pub drawable_dictionary: Option<String>,
    pub drawable_dictionary_hash: Option<u32>,
    pub physics_dictionary: Option<String>,
    pub physics_dictionary_hash: Option<u32>,
    pub asset_name: Option<String>,
    pub asset_name_hash: Option<u32>,
    pub bounds: Bounds,
    /// MLO interior sizes (binary YTYP; 0 for base archetypes).
    pub mlo_rooms: usize,
    pub mlo_portals: usize,
    pub mlo_entities: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct MapTypes {
    pub name: Option<String>,
    pub name_hash: Option<u32>,
    pub archetypes: Vec<Archetype>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BoundsPolygon {
    /// Triangle / Box / Sphere / Capsule / Cylinder / ...
    pub kind: String,
    pub vertex_indices: Vec<u32>,
    pub radius: Option<f32>,
    pub material_index: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BoundsNode {
    /// Composite / Geometry / GeometryBVH / Box / Sphere / ...
    pub node_type: String,
    pub bounds: Bounds,
    pub material_index: Option<u32>,
    pub room_id: Option<u32>,
    pub vertices: Vec<Vec3>,
    pub polygons: Vec<BoundsPolygon>,
    pub children: Vec<BoundsNode>,
}

/// One deeply-parsed GTA V resource. `status` reflects what was
/// actually parsed: XML interchange with geometry/entities is
/// PARTIALLY_SUPPORTED (binary RSC7 inner structure is not yet
/// decoded), never FULLY_SUPPORTED by assumption.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ParsedResource {
    Drawable(Drawable),
    DrawableDictionary { name: Option<String>, drawables: Vec<Drawable> },
    TextureDictionary { textures: Vec<TextureInfo> },
    Bounds { root: BoundsNode },
    MapData(MapData),
    MapTypes(MapTypes),
    /// Recognised container whose inner structure is not decoded.
    Undecoded { label: String },
}

#[derive(Debug, Clone, Serialize)]
pub struct DeepParse {
    pub status: SupportStatus,
    pub resource: ParsedResource,
    pub provenance: Provenance,
    pub diagnostics: Vec<Diagnostic>,
}
