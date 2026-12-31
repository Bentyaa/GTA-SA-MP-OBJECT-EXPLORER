//! Phase 14 conversion engine — a top-level module deliberately
//! separate from both the GTA V reader (`crate::gta5`, Reader) and
//! the GTA SA engine/exporters (`crate::assets`, Exporter):
//! **Reader ≠ Converter ≠ Exporter**. It consumes Phase 13 parsed
//! resources and produces the common IR (`ir`); GTA SA compatibility
//! and DFF/TXD/COL export are later stages consuming the same IR.
//! Nothing here writes files or touches GTA SA/Pawn pipelines.

pub mod collision;
pub mod compat;
pub mod export;
pub mod geometry;
pub mod ir;
pub mod material;
pub mod pipeline;
pub mod texture;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_stage2;
#[cfg(test)]
mod tests_stage3;
#[cfg(test)]
mod tests_ingame;
#[cfg(test)]
mod tests_mipmap;

use crate::gta5::model::{BoundsNode, Drawable, MapData, ParsedResource};
use crate::gta5::{Diagnostic, Provenance};
use geometry::{convert_drawable_geometry, GeometryOptions};
use ir::{InteriorExtension, IrAsset, IrBounds, IrCollision, IrCollisionPrimitive, IrEntity, PropStatus};

fn convert_bounds_node(node: &BoundsNode, interior: &mut InteriorExtension) -> IrCollision {
    if let Some(room) = node.room_id {
        if !interior.room_ids.contains(&room) {
            interior.room_ids.push(room);
        }
    }
    IrCollision {
        node_type: node.node_type.clone(),
        vertices: node.vertices.clone(),
        primitives: node
            .polygons
            .iter()
            .map(|p| IrCollisionPrimitive {
                kind: p.kind.clone(),
                vertex_indices: p.vertex_indices.clone(),
                radius: p.radius,
                material_index: p.material_index,
                room_id: node.room_id,
            })
            .collect(),
        bounds: IrBounds {
            min: node.bounds.box_min,
            max: node.bounds.box_max,
            sphere_center: node.bounds.sphere_center,
            sphere_radius: node.bounds.sphere_radius,
        },
        children: node.children.iter().map(|c| convert_bounds_node(c, interior)).collect(),
        status: PropStatus::Native,
    }
}

/// Drawable (YDR / one YDD entry) -> IR asset: geometry + materials +
/// embedded texture metadata + embedded collision.
pub fn convert_drawable(drawable: &Drawable, provenance: Provenance, opts: GeometryOptions) -> IrAsset {
    let mut diagnostics = Vec::new();
    let submeshes = convert_drawable_geometry(drawable, opts, &mut diagnostics);
    let materials = drawable.materials.iter().map(|m| material::convert_material(m, &mut diagnostics)).collect();
    let textures = drawable
        .embedded_textures
        .iter()
        .map(|t| texture::convert_texture_info(t, &provenance.source))
        .collect();
    let mut interior = InteriorExtension::default();
    let collision = drawable.bounds_node.as_ref().map(|b| convert_bounds_node(b, &mut interior));
    let mut bounds = IrBounds {
        min: drawable.bounds.box_min,
        max: drawable.bounds.box_max,
        sphere_center: drawable.bounds.sphere_center,
        sphere_radius: drawable.bounds.sphere_radius,
    };
    if bounds.min.is_none() {
        // Recompute from converted geometry rather than inventing.
        let all: Vec<[f32; 3]> = submeshes.iter().flat_map(|s| s.positions.iter().copied()).collect();
        bounds = IrBounds::from_positions(&all);
        if bounds.min.is_some() {
            diagnostics.push(Diagnostic::new("bounds_recomputed", "drawable bounds absent; recomputed from geometry"));
        }
    }
    IrAsset {
        name: drawable.name.clone(),
        submeshes,
        materials,
        textures,
        collision,
        entities: Vec::new(),
        interior,
        bounds,
        provenance,
        diagnostics,
    }
}

/// Bounds file (YBN) -> IR asset carrying collision only.
pub fn convert_bounds(root: &BoundsNode, provenance: Provenance) -> IrAsset {
    let mut interior = InteriorExtension::default();
    let collision = convert_bounds_node(root, &mut interior);
    interior.interior_bounds = Some(collision.bounds.clone());
    IrAsset {
        name: None,
        submeshes: Vec::new(),
        materials: Vec::new(),
        textures: Vec::new(),
        bounds: collision.bounds.clone(),
        collision: Some(collision),
        entities: Vec::new(),
        interior,
        provenance,
        diagnostics: Vec::new(),
    }
}

/// Map data (YMAP) -> IR entities; MLO instance types are flagged in
/// the interior extension, never reconstructed into rooms here.
pub fn convert_map(map: &MapData, provenance: Provenance) -> IrAsset {
    let mut diagnostics = Vec::new();
    let mut interior = InteriorExtension::default();
    let entities: Vec<IrEntity> = map
        .entities
        .iter()
        .map(|e| {
            if e.entity_type.contains("Mlo") {
                interior.portal_metadata.push(format!(
                    "mlo_instance archetype={:?} guid={:?} (rooms/portals are Phase 15)",
                    e.archetype_name, e.guid
                ));
            }
            IrEntity {
                entity_type: e.entity_type.clone(),
                archetype_name: e.archetype_name.clone(),
                position: e.position,
                rotation_quat: e.rotation,
                scale_xy: e.scale_xy,
                scale_z: e.scale_z,
                guid: e.guid,
                provenance: provenance.source.clone(),
            }
        })
        .collect();
    if entities.iter().any(|e| e.position.is_none()) {
        diagnostics.push(Diagnostic::new("entity_missing_position", "some entities have no position in source"));
    }
    IrAsset {
        name: map.name.clone(),
        submeshes: Vec::new(),
        materials: Vec::new(),
        textures: Vec::new(),
        collision: None,
        entities,
        interior,
        bounds: IrBounds { min: map.entities_extents_min, max: map.entities_extents_max, ..Default::default() },
        provenance,
        diagnostics,
    }
}

/// Dispatch on a Phase 13 parsed resource. Undecoded resources yield
/// an empty IR asset with an explicit diagnostic — never fake data.
pub fn convert_resource(resource: &ParsedResource, provenance: Provenance, opts: GeometryOptions) -> Vec<IrAsset> {
    match resource {
        ParsedResource::Drawable(d) => vec![convert_drawable(d, provenance, opts)],
        ParsedResource::DrawableDictionary { drawables, .. } => {
            drawables.iter().map(|d| convert_drawable(d, provenance.clone(), opts)).collect()
        }
        ParsedResource::Bounds { root } => vec![convert_bounds(root, provenance)],
        ParsedResource::MapData(map) => vec![convert_map(map, provenance)],
        ParsedResource::TextureDictionary { textures } => vec![IrAsset {
            name: None,
            submeshes: Vec::new(),
            materials: Vec::new(),
            textures: textures.iter().map(|t| texture::convert_texture_info(t, &provenance.source)).collect(),
            collision: None,
            entities: Vec::new(),
            interior: InteriorExtension::default(),
            bounds: IrBounds::default(),
            provenance,
            diagnostics: vec![Diagnostic::new(
                "texture_pixels_missing",
                "texture dictionary IR carries metadata; pixels require .dds sidecars (XML) or binary level-0 decode (YTD, convert14::texture::decode_ytd_level0)",
            )],
        }],
        ParsedResource::MapTypes(_) | ParsedResource::Undecoded { .. } => vec![IrAsset {
            name: None,
            submeshes: Vec::new(),
            materials: Vec::new(),
            textures: Vec::new(),
            collision: None,
            entities: Vec::new(),
            interior: InteriorExtension::default(),
            bounds: IrBounds::default(),
            provenance,
            diagnostics: vec![Diagnostic::new(
                "resource_not_convertible",
                "resource has no decoded geometry/material/collision to convert",
            )],
        }],
    }
}
