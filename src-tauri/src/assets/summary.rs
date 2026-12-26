//! IPC payload types for Phase 2 advanced decode/convert commands.

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeometrySummary {
    pub flags: u16,
    pub num_textures: u16,
    pub vertices: i64,
    pub triangles: i64,
    pub normals: i64,
    pub has_normals: bool,
    pub prelit: i64,
    pub materials: i64,
    pub uv_sets: i64,
    pub bounding_sphere: [f32; 4],
    pub bbox_min: [f32; 3],
    pub bbox_max: [f32; 3],
    pub texture_names: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DffSummary {
    pub entry_name: String,
    pub version: u32,
    pub frames: i64,
    pub frame_names: Vec<String>,
    pub geometries: i64,
    pub atomics: i64,
    pub vertices: i64,
    pub triangles: i64,
    pub materials: i64,
    pub geometry: Vec<GeometrySummary>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RasterSummary {
    pub name: String,
    pub mask_name: String,
    pub width: u32,
    pub height: u32,
    pub depth: u8,
    pub levels: u8,
    pub d3d_format: String,
    pub raster_format: String,
    pub compression: u8,
    pub data_size: u32,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TxdSummary {
    pub entry_name: String,
    pub version: u32,
    pub textures: i64,
    pub rasters: i64,
    pub decoded_rasters: i64,
    pub unsupported_rasters: i64,
    pub items: Vec<RasterSummary>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColEntrySummary {
    pub magic: String,
    pub name: String,
    pub model_id: u16,
    pub flags: u32,
    pub bbox_min: [f32; 3],
    pub bbox_max: [f32; 3],
    pub bounding_sphere: [f32; 4],
    pub body_bytes: i64,
    pub body_supported: bool,
    pub body_status: String,
    pub vertex_count: i64,
    pub face_count: i64,
    pub face_group_count: i64,
    pub shadow_face_count: i64,
    pub collision_spheres: i64,
    pub collision_boxes: i64,
    pub padding_bytes: i64,
    pub trailing_bytes: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColSummary {
    pub entry_name: String,
    pub magic: String,
    pub models: i64,
    pub entries: Vec<ColEntrySummary>,
    pub warnings: Vec<String>,
}

// ------------------------------------------------ Phase 5: collision payload

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionSphereOut {
    pub center: [f32; 3],
    pub radius: f32,
    /// 4 raw TSurface bytes (material, flag, brightness, light).
    pub surface: [u8; 4],
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionBoxOut {
    pub min: [f32; 3],
    pub max: [f32; 3],
    pub surface: [u8; 4],
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionFaceGroupOut {
    pub min: [f32; 3],
    pub max: [f32; 3],
    pub start_face: u16,
    pub end_face: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionMeshOut {
    /// Flat xyz triplets (GTA Z-up coordinates, COL is authored Z-up).
    pub positions: Vec<f32>,
    /// Triangle indices (3 per face) into the vertex list.
    pub indices: Vec<u32>,
    pub face_materials: Vec<u8>,
    pub face_lights: Vec<u8>,
    pub vertex_count: i64,
    pub face_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionShadowOut {
    pub positions: Vec<f32>,
    pub indices: Vec<u32>,
    pub face_materials: Vec<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionModelOut {
    pub magic: String,
    pub name: String,
    pub model_id: u16,
    pub flags: u32,
    pub bbox_min: [f32; 3],
    pub bbox_max: [f32; 3],
    pub bounding_sphere: [f32; 4],
    pub body_supported: bool,
    pub body_status: String,
    pub body_bytes: i64,
    pub spheres: Vec<CollisionSphereOut>,
    pub boxes: Vec<CollisionBoxOut>,
    pub mesh: Option<CollisionMeshOut>,
    pub face_groups: Vec<CollisionFaceGroupOut>,
    pub shadow: Option<CollisionShadowOut>,
    pub material_min: Option<u8>,
    pub material_max: Option<u8>,
    pub padding_bytes: i64,
    pub trailing_bytes: i64,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollisionPayload {
    pub entry_name: String,
    pub magic: String,
    pub models: Vec<CollisionModelOut>,
    pub warnings: Vec<String>,
    pub total_vertices: i64,
    pub total_faces: i64,
    pub total_spheres: i64,
    pub total_boxes: i64,
    pub supported_models: i64,
    pub unsupported_models: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionRow {
    pub id: i64,
    pub entry_name: String,
    pub output_path: String,
    pub output_bytes: i64,
    pub vertex_count: i64,
    pub triangle_count: i64,
    pub material_count: i64,
    pub texture_count: i64,
    pub status: String,
    pub note: String,
    pub created_at: String,
}
