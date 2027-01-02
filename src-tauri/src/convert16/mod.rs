//! Phase 16 stage 1 (P16-0..P16-7): interior compatibility layer.
//!
//! Pipeline: `gta5::mlo` reconstruction (Phase 15) -> Common
//! Interior IR (this module) -> per-entity GTA SA conversion reusing
//! the Phase 14 IR/converters/exporters (`crate::convert14`).
//!
//! Honesty rules, enforced in the report types below:
//! - GTA SA / SA-MP has **no MLO room/portal system**. Rooms become
//!   editor-only logical groups, portals become editor metadata,
//!   doors become metadata plus optional transition *data*. No
//!   streaming/visibility behaviour is claimed or faked, and no Pawn
//!   API is invented here (export/UI are later Phase 16 stages).
//! - Every property carries EXACT / APPROXIMATED /
//!   CONVERTED_WITH_LOSS / UNSUPPORTED / BLOCKED.
//! - Scale is applied consistently: the same effective scale
//!   (global option x entity scaleXY/scaleZ) transforms geometry
//!   positions, the IR collision tree (so the DL-proven embedded
//!   COL3 in `convert14::export::write_dff` is scaled too — fixing
//!   the Phase 14 "export scale not applied to collision" gap for
//!   the interior path) and the flat `SaCollision`.
//! - Geometry above the DFF u16 index limit (65_536 vertices) is
//!   split by triangles into multiple submeshes, never truncated.
//!   Collision above COL caps stays BLOCKED (no decimation fake).

use crate::convert14::collision::{convert_collision, CollisionMetrics, CollisionOptions, SaCollision};
use crate::convert14::export::{select_submeshes, write_col, write_dff, ColVersion, DffOptions};
use crate::convert14::ir::{IrAsset, IrBounds, IrCollision, IrSubmesh, PropStatus};
use crate::gta5::mlo::{MloArchetype, ReconstructedInterior};
use crate::gta5::{Diagnostic, Provenance};
use serde::Serialize;
use std::collections::BTreeMap;

pub mod pipeline;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_phase18;

/// DFF triangle indices are u16 (proven Phase 14).
pub const DFF_MAX_VERTICES: usize = 65_536;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CompatStatus {
    Exact,
    Approximated,
    ConvertedWithLoss,
    Unsupported,
    Blocked,
}

impl CompatStatus {
    fn worst(self, other: Self) -> Self {
        let rank = |s: Self| match s {
            Self::Exact => 0,
            Self::Approximated => 1,
            Self::ConvertedWithLoss => 2,
            Self::Unsupported => 3,
            Self::Blocked => 4,
        };
        if rank(other) > rank(self) { other } else { self }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct PropertyReport {
    /// e.g. "rooms", "portals", "entity:2 geometry".
    pub property: String,
    pub status: CompatStatus,
    /// How the target represents it (editor group, metadata, ...).
    pub strategy: String,
    pub reason: String,
}

#[derive(Debug, Clone)]
pub struct InteriorOptions {
    /// Uniform export scale applied to geometry AND collision.
    pub scale: f32,
    /// TXD grouping plan: max textures per planned TXD group.
    /// Editor planning value, not a claimed engine limit.
    pub txd_max_textures: usize,
    /// Budget warning thresholds (editor budgets, configurable;
    /// not claimed SA-MP engine limits).
    pub budget_max_objects: usize,
    pub budget_max_textures: usize,
    pub budget_max_collision_faces: usize,
    pub budget_max_txd_groups: usize,
}

impl Default for InteriorOptions {
    fn default() -> Self {
        Self {
            scale: 1.0,
            txd_max_textures: 64,
            budget_max_objects: 1_000,
            budget_max_textures: 512,
            budget_max_collision_faces: 65_535,
            budget_max_txd_groups: 64,
        }
    }
}

impl InteriorOptions {
    fn sanitized(&self, diagnostics: &mut Vec<Diagnostic>) -> Self {
        let mut o = self.clone();
        if !o.scale.is_finite() || o.scale <= 0.0 {
            diagnostics.push(Diagnostic::new("interior_bad_scale",
                format!("scale {} not finite/positive; 1.0 used", o.scale)));
            o.scale = 1.0;
        }
        if o.txd_max_textures == 0 { o.txd_max_textures = 1; }
        o
    }
}

// ---------------- Common Interior IR (P16-0) ----------------

#[derive(Debug, Clone, Serialize)]
pub struct InteriorRoomIr {
    pub room_index: usize,
    pub name: Option<String>,
    /// Editor-only logical group name; SA has no room system.
    pub editor_group: String,
    pub entity_indices: Vec<usize>,
    pub door_entity_indices: Vec<usize>,
    pub portal_indices: Vec<usize>,
    pub bounds_min: Option<[f32; 3]>,
    pub bounds_max: Option<[f32; 3]>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InteriorPortalIr {
    pub portal_index: usize,
    pub room_from: Option<i64>,
    pub room_to: Option<i64>,
    pub corners: Vec<[f32; 3]>,
    pub attached_entity_indices: Vec<i64>,
    /// Always "editor_metadata": no SA portal/visibility equivalent.
    pub representation: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DoorTransition {
    pub entity_index: usize,
    pub archetype_name: Option<String>,
    pub position: Option<[f32; 3]>,
    pub rotation_quat: Option<[f32; 4]>,
    /// Room the door entity is declared in (attachedObjects), if any.
    pub source_room: Option<usize>,
    /// Room on the other side, ONLY when a portal declares this
    /// entity in attachedObjects and links two valid rooms.
    pub destination_room: Option<usize>,
    pub portal_index: Option<usize>,
    pub starts_locked: Option<bool>,
    pub can_break: Option<bool>,
    pub limit_angle: Option<f32>,
    /// Metadata only; no Pawn transition code is generated here.
    pub representation: String,
    pub valid: bool,
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EntityConversion {
    pub entity_index: usize,
    pub archetype_name: Option<String>,
    pub room_index: Option<usize>,
    pub portal_index: Option<usize>,
    pub is_door: bool,
    pub position: Option<[f32; 3]>,
    pub rotation_quat: Option<[f32; 4]>,
    /// Effective scale actually applied to geometry+collision.
    pub effective_scale: [f32; 3],
    pub asset_resolved: bool,
    /// Scaled + split IR asset ready for convert14 exporters
    /// (embedded COL3 therefore scaled). None when unresolved.
    #[serde(skip_serializing)]
    pub export_asset: Option<IrAsset>,
    pub submesh_count: usize,
    pub split_submeshes: usize,
    pub vertex_count: usize,
    pub triangle_count: usize,
    pub texture_names: Vec<String>,
    pub collision: Option<SaCollision>,
    pub collision_metrics: Option<CollisionMetrics>,
    pub status: CompatStatus,
}

#[derive(Debug, Clone, Serialize)]
pub struct TxdGroupPlan {
    pub group_name: String,
    pub texture_names: Vec<String>,
    /// Textures referenced but with no pixels in the supplied assets.
    pub missing_pixels: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct BudgetReport {
    pub room_count: usize,
    pub portal_count: usize,
    pub door_count: usize,
    pub entity_count: usize,
    /// Target objects = converted entities with geometry
    /// (one SA object per entity; split submeshes stay one DFF).
    pub object_count: usize,
    pub unresolved_entities: usize,
    pub total_vertices: usize,
    pub total_triangles: usize,
    pub unique_textures: usize,
    pub txd_group_count: usize,
    pub collision_faces: usize,
    pub collision_spheres: usize,
    pub collision_boxes: usize,
    pub per_room_objects: Vec<(usize, usize)>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InteriorConversion {
    pub interior_name: String,
    pub rooms: Vec<InteriorRoomIr>,
    pub portals: Vec<InteriorPortalIr>,
    pub doors: Vec<DoorTransition>,
    pub entities: Vec<EntityConversion>,
    pub unassigned_entity_indices: Vec<usize>,
    pub txd_groups: Vec<TxdGroupPlan>,
    pub budget: BudgetReport,
    pub compatibility: Vec<PropertyReport>,
    pub overall_status: CompatStatus,
    pub provenance: Provenance,
    pub diagnostics: Vec<Diagnostic>,
}

// ---------------- geometry split (P16-2) ----------------

/// Split one submesh into chunks of at most `max_vertices` by whole
/// triangles, remapping vertices and carrying every per-vertex
/// attribute whose length matches the source. Lossless.
pub fn split_submesh(src: &IrSubmesh, max_vertices: usize) -> Vec<IrSubmesh> {
    split_submesh_capped(src, max_vertices, usize::MAX)
}

/// Like [`split_submesh`], additionally capping triangles per chunk.
/// The DL validator rejected room1 parts whose single material held
/// 16_364 / 8_206 triangles even after BinMesh split chunking,
/// while every accepted model stays at or below 6_826 triangles
/// per material (room3, 2027-01-01); 8_206 sits just over 8_192,
/// so a per-material triangle limit near 8_192 is the leading
/// hypothesis and chunks stay at the proven 6_826.
pub fn split_submesh_capped(src: &IrSubmesh, max_vertices: usize, max_triangles: usize) -> Vec<IrSubmesh> {
    let max_vertices = max_vertices.max(3);
    let max_triangles = max_triangles.max(1);
    if src.positions.len() <= max_vertices && src.indices.len() / 3 <= max_triangles {
        return vec![src.clone()];
    }
    // _v14 spatial locality: order triangles by Morton code of
    // their centroid before chunking, so each piece is a
    // contiguous region instead of index-order scatter. Audit:
    // OFFICE facade panel (dt1_25_build submesh2) split across
    // 2 parts and large shell wall parts occasionally not
    // rendering (invisible wall) — localized pieces keep a
    // seam/failure to one area and keep panel triangles
    // together as far as the vertex cap allows. Lossless:
    // same triangles, same attributes, only chunk order.
    let bounds = IrBounds::from_positions(&src.positions);
    let (bmin, bmax) = (bounds.min.unwrap_or([0.0; 3]), bounds.max.unwrap_or([0.0; 3]));
    let morton = |c: [f32; 3]| -> u32 {
        let mut code = 0u32;
        for axis in 0..3 {
            let span = (bmax[axis] - bmin[axis]).max(1e-6);
            let q = (((c[axis] - bmin[axis]) / span).clamp(0.0, 1.0) * 1023.0) as u32;
            for bit in 0..10 {
                code |= ((q >> bit) & 1) << (bit * 3 + axis);
            }
        }
        code
    };
    // _v15: carry the source triangle index so per-triangle
    // export marks (suppress copy / drop visual / drop derived
    // collision) follow their triangle through the Morton
    // reorder into whichever chunk it lands in.
    let mut tris: Vec<(usize, [u32; 3])> = src.indices.chunks_exact(3)
        .enumerate().map(|(i, t)| (i, [t[0], t[1], t[2]])).collect();
    tris.sort_by_key(|(_, tri)| {
        if tri.iter().any(|&i| i as usize >= src.positions.len()) {
            return u32::MAX;
        }
        let mut c = [0.0f32; 3];
        for &i in tri {
            for k in 0..3 { c[k] += src.positions[i as usize][k] / 3.0; }
        }
        morton(c)
    });
    let mut chunks: Vec<IrSubmesh> = Vec::new();
    let mut remap: BTreeMap<u32, u32> = BTreeMap::new();
    let mut cur = empty_like(src);
    let push_vertex = |cur: &mut IrSubmesh, src: &IrSubmesh, old: u32| {
        let i = old as usize;
        cur.positions.push(src.positions[i]);
        if src.normals.len() == src.positions.len() { cur.normals.push(src.normals[i]); }
        if src.tangents.len() == src.positions.len() { cur.tangents.push(src.tangents[i]); }
        if src.uvs.len() == src.positions.len() { cur.uvs.push(src.uvs[i]); }
        if src.colors.len() == src.positions.len() { cur.colors.push(src.colors[i]); }
    };
    for (tri_index, tri) in &tris {
        if tri.iter().any(|&i| i as usize >= src.positions.len()) {
            continue; // invalid index: dropped, counted by caller diag
        }
        let new_verts = tri.iter().filter(|i| !remap.contains_key(i)).count();
        if (cur.positions.len() + new_verts > max_vertices || cur.indices.len() / 3 >= max_triangles) && !cur.indices.is_empty() {
            cur.bounds = IrBounds::from_positions(&cur.positions);
            chunks.push(std::mem::replace(&mut cur, empty_like(src)));
            remap.clear();
        }
        cur.suppress_backface_copy.push(
            IrSubmesh::tri_marked(&src.suppress_backface_copy, *tri_index));
        cur.drop_visual.push(
            IrSubmesh::tri_marked(&src.drop_visual, *tri_index));
        cur.drop_derived_collision.push(
            IrSubmesh::tri_marked(&src.drop_derived_collision, *tri_index));
        for &old in tri {
            let next = cur.positions.len() as u32;
            let mapped = *remap.entry(old).or_insert_with(|| {
                push_vertex(&mut cur, src, old);
                next
            });
            cur.indices.push(mapped);
        }
    }
    if !cur.indices.is_empty() {
        cur.bounds = IrBounds::from_positions(&cur.positions);
        chunks.push(cur);
    }
    if chunks.is_empty() { vec![src.clone()] } else { chunks }
}

fn empty_like(src: &IrSubmesh) -> IrSubmesh {
    IrSubmesh {
        material_index: src.material_index,
        source_shader_index: src.source_shader_index,
        lod: src.lod.clone(),
        positions: Vec::new(), normals: Vec::new(), tangents: Vec::new(),
        uvs: Vec::new(), colors: Vec::new(), indices: Vec::new(),
        bounds: IrBounds::default(), status: src.status.clone(),
        suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
        drop_derived_collision: Vec::new(),
    }
}

// ---------------- scaling (geometry + collision, P16-2/P16-4) ----------------

fn scale3(p: [f32; 3], s: [f32; 3]) -> [f32; 3] { [p[0] * s[0], p[1] * s[1], p[2] * s[2]] }

fn scale_collision_tree(node: &mut IrCollision, s: [f32; 3]) {
    for v in &mut node.vertices { *v = scale3(*v, s); }
    // Primitive radius (sphere/capsule/cylinder): exact only for
    // uniform scale; non-uniform uses max factor (approximated,
    // reported by caller).
    let r_scale = s[0].abs().max(s[1].abs()).max(s[2].abs());
    for p in &mut node.primitives {
        if let Some(r) = p.radius { p.radius = Some(r * r_scale); }
    }
    if let Some(min) = node.bounds.min { node.bounds.min = Some(scale3(min, s)); }
    if let Some(max) = node.bounds.max { node.bounds.max = Some(scale3(max, s)); }
    if let Some(c) = node.bounds.sphere_center { node.bounds.sphere_center = Some(scale3(c, s)); }
    if let Some(r) = node.bounds.sphere_radius { node.bounds.sphere_radius = Some(r * r_scale); }
    for c in &mut node.children { scale_collision_tree(c, s); }
}

/// Clone an IR asset with effective scale applied to geometry and
/// collision alike, then split oversized submeshes. Returns
/// (asset, split_count).
pub(crate) fn scaled_split_asset(src: &IrAsset, s: [f32; 3]) -> (IrAsset, usize) {
    let mut asset = src.clone();
    let non_uniform = (s[0] - s[2]).abs() > f32::EPSILON;
    let mut submeshes = Vec::new();
    let mut splits = 0usize;
    for sub in &mut asset.submeshes {
        for p in &mut sub.positions { *p = scale3(*p, s); }
        if non_uniform && sub.normals.len() == sub.positions.len() {
            for n in &mut sub.normals {
                let v = [n[0] / s[0], n[1] / s[1], n[2] / s[2]];
                let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
                if len > 1e-6 && len.is_finite() {
                    *n = [v[0] / len, v[1] / len, v[2] / len];
                }
            }
        }
        sub.bounds = IrBounds::from_positions(&sub.positions);
        let parts = split_submesh(sub, DFF_MAX_VERTICES);
        if parts.len() > 1 { splits += parts.len() - 1; }
        submeshes.extend(parts);
    }
    asset.submeshes = submeshes;
    if let Some(col) = &mut asset.collision { scale_collision_tree(col, s); }
    if let Some(min) = asset.bounds.min { asset.bounds.min = Some(scale3(min, s)); }
    if let Some(max) = asset.bounds.max { asset.bounds.max = Some(scale3(max, s)); }
    (asset, splits)
}

// ---------------- main conversion (P16-1..P16-7) ----------------

/// Convert a reconstructed MLO interior. `entity_assets` maps an
/// entity archetype name (case-insensitive) to its Phase 14 IR asset
/// (drawable geometry/material/texture/collision). Entities without
/// a supplied asset are reported unresolved — never fabricated.
pub fn convert_interior(
    arch: &MloArchetype,
    reconstructed: &ReconstructedInterior,
    entity_assets: &BTreeMap<String, IrAsset>,
    opts: &InteriorOptions,
) -> InteriorConversion {
    let mut diagnostics: Vec<Diagnostic> = Vec::new();
    let opts = opts.sanitized(&mut diagnostics);
    let mut compatibility: Vec<PropertyReport> = Vec::new();
    let mut overall = CompatStatus::Exact;
    let mut report = |property: String, status: CompatStatus, strategy: &str, reason: String,
                      overall: &mut CompatStatus| {
        *overall = overall.worst(status);
        compatibility.push(PropertyReport {
            property, status, strategy: strategy.to_string(), reason,
        });
    };

    // P16-5 room/portal strategy.
    report("rooms".into(),
        if arch.rooms.is_empty() { CompatStatus::Unsupported } else { CompatStatus::ConvertedWithLoss },
        "editor_only_logical_groups",
        "GTA SA/SA-MP has no MLO room system; rooms survive as Mapping Studio groups + metadata, not engine rooms".into(),
        &mut overall);
    report("portals".into(),
        if arch.portals.is_empty() { CompatStatus::Exact } else { CompatStatus::Unsupported },
        "editor_metadata",
        "no SA portal/visibility equivalent; portal quads and room links kept as editor metadata, no streaming claimed".into(),
        &mut overall);
    if !arch.timecycle_modifiers.is_empty() {
        report("timecycle_modifiers".into(), CompatStatus::Unsupported, "metadata_only",
            format!("{} timecycle modifiers have no SA equivalent", arch.timecycle_modifiers.len()),
            &mut overall);
    }
    if !arch.entity_sets.is_empty() {
        report("entity_sets".into(), CompatStatus::ConvertedWithLoss, "metadata_only",
            format!("{} entity sets kept as metadata; SA has no entity-set toggling", arch.entity_sets.len()),
            &mut overall);
    }

    let rooms: Vec<InteriorRoomIr> = reconstructed.rooms.iter().map(|r| {
        let src = arch.rooms.get(r.room_index);
        InteriorRoomIr {
            room_index: r.room_index,
            name: r.name.clone(),
            editor_group: format!("{} / {}",
                arch.name, r.name.clone().unwrap_or_else(|| format!("room_{}", r.room_index))),
            entity_indices: r.entity_indices.clone(),
            door_entity_indices: r.door_entity_indices.clone(),
            portal_indices: r.portal_indices.clone(),
            bounds_min: src.and_then(|s| s.bb_min).map(|p| scale3(p, [opts.scale; 3])),
            bounds_max: src.and_then(|s| s.bb_max).map(|p| scale3(p, [opts.scale; 3])),
        }
    }).collect();

    let portals: Vec<InteriorPortalIr> = arch.portals.iter().map(|p| InteriorPortalIr {
        portal_index: p.index,
        room_from: p.room_from,
        room_to: p.room_to,
        corners: p.corners.iter().map(|c| scale3(*c, [opts.scale; 3])).collect(),
        attached_entity_indices: p.attached_objects.clone(),
        representation: "editor_metadata".into(),
    }).collect();

    // P16-7 door transitions: destination only from declared portal.
    let mut doors: Vec<DoorTransition> = Vec::new();
    for e in arch.entities.iter().filter(|e| e.door.is_some()) {
        let door = e.door.as_ref().unwrap();
        let mut problems = Vec::new();
        if e.position.is_none() { problems.push("door entity has no position".into()); }
        if e.archetype_name.is_none() { problems.push("door entity has no archetypeName".into()); }
        let mut destination = None;
        if let Some(pi) = e.portal_index {
            if let Some(p) = arch.portals.get(pi) {
                let valid_room = |r: Option<i64>| r.filter(|v| *v >= 0 && (*v as usize) < arch.rooms.len())
                    .map(|v| v as usize);
                let (from, to) = (valid_room(p.room_from), valid_room(p.room_to));
                destination = match (e.room_index, from, to) {
                    (Some(src), Some(f), Some(t)) if src == f => Some(t),
                    (Some(src), Some(f), Some(t)) if src == t => Some(f),
                    (None, Some(f), Some(_)) => Some(f),
                    _ => None,
                };
                if from.is_none() || to.is_none() {
                    problems.push(format!("portal {pi} links an invalid room"));
                }
            }
        }
        if destination.is_none() {
            problems.push("no declared portal destination room; transition target unknown (not guessed)".into());
        }
        doors.push(DoorTransition {
            entity_index: e.index,
            archetype_name: e.archetype_name.clone(),
            position: e.position.map(|p| scale3(p, [opts.scale; 3])),
            rotation_quat: e.rotation,
            source_room: e.room_index,
            destination_room: destination,
            portal_index: e.portal_index,
            starts_locked: door.starts_locked,
            can_break: door.can_break,
            limit_angle: door.limit_angle,
            representation: "metadata_plus_transition_data".into(),
            valid: problems.is_empty(),
            problems,
        });
    }
    if !doors.is_empty() {
        let invalid = doors.iter().filter(|d| !d.valid).count();
        report("doors".into(),
            if invalid > 0 { CompatStatus::ConvertedWithLoss } else { CompatStatus::Approximated },
            "metadata_plus_transition_data",
            format!("{} doors; SA has no MLO door behaviour, metadata + transition data only, no Pawn code generated; {invalid} with problems",
                doors.len()),
            &mut overall);
    }

    // P16-2/3/4 per-entity conversion.
    let mut entities: Vec<EntityConversion> = Vec::new();
    let mut texture_pixels: BTreeMap<String, bool> = BTreeMap::new();
    for e in &arch.entities {
        let sxy = e.scale_xy.filter(|v| v.is_finite() && *v > 0.0).unwrap_or(1.0);
        let sz = e.scale_z.filter(|v| v.is_finite() && *v > 0.0).unwrap_or(1.0);
        let effective = [opts.scale * sxy, opts.scale * sxy, opts.scale * sz];
        let src_asset = e.archetype_name.as_ref().and_then(|name| {
            entity_assets.get(&name.to_ascii_lowercase())
                .or_else(|| entity_assets.get(name))
        });
        let mut status = CompatStatus::Exact;
        let (export_asset, splits, collision, metrics) = match src_asset {
            Some(src) => {
                let (asset, splits) = scaled_split_asset(src, effective);
                if splits > 0 {
                    diagnostics.push(Diagnostic::new("interior_geometry_split",
                        format!("entity {} submesh split into {} extra chunk(s) at {DFF_MAX_VERTICES} vertices",
                            e.index, splits)));
                }
                let (collision, metrics) = match &asset.collision {
                    Some(tree) => {
                        // Tree already scaled: embedded COL3 and flat
                        // COL therefore agree with geometry scale.
                        let (sa, m) = convert_collision(tree, CollisionOptions::default());
                        (Some(sa), Some(m))
                    }
                    None => (None, None),
                };
                (Some(asset), splits, collision, metrics)
            }
            None => {
                status = CompatStatus::Blocked;
                diagnostics.push(Diagnostic::new("interior_entity_unresolved",
                    format!("entity {} archetype {:?} has no supplied IR asset; geometry not fabricated",
                        e.index, e.archetype_name)));
                (None, 0, None, None)
            }
        };
        let mut texture_names: Vec<String> = Vec::new();
        if let Some(asset) = &export_asset {
            // Only diffuse textures of the submeshes the DFF
            // exporter selects (usable High bucket when several
            // LODs exist): embedded bump/spec/normal entries,
            // unused-material diffuse and unselected-LOD diffuse
            // are not SA material textures, so they stay out of
            // texture_names / TXD groups / missing-pixel lists.
            // Pixel presence is read from the asset texture entry
            // of that diffuse name (embedded, DDS sidecar or YTD
            // attachment), so a correctly attached diffuse is
            // never reported missing.
            for sub in select_submeshes(asset, &DffOptions::default()) {
                let Some(tex) = sub.material_index
                    .and_then(|i| asset.materials.get(i))
                    .and_then(|m| m.diffuse_texture.as_ref()) else { continue };
                if !texture_names.iter().any(|n| n.eq_ignore_ascii_case(tex)) {
                    texture_names.push(tex.clone());
                }
                let has_pixels = asset.textures.iter()
                    .filter(|t| t.name.eq_ignore_ascii_case(tex))
                    .any(|t| t.rgba8.is_some()
                        || t.pixel_status == PropStatus::Converted);
                let entry = texture_pixels.entry(tex.to_ascii_lowercase())
                    .or_insert(false);
                *entry = *entry || has_pixels;
            }
            for m in &asset.materials {
                if !m.unsupported_props.is_empty() || m.blend != "opaque" {
                    status = status.worst(CompatStatus::Approximated);
                }
            }
            if asset.submeshes.iter().all(|s| s.positions.is_empty() || s.indices.is_empty()) {
                status = status.worst(CompatStatus::ConvertedWithLoss);
            }
            if asset.collision.is_none() {
                status = status.worst(CompatStatus::ConvertedWithLoss);
            }
        }
        if (effective[0] - effective[2]).abs() > f32::EPSILON {
            status = status.worst(CompatStatus::Approximated);
        }
        if let Some(sa) = &collision {
            if sa.diagnostics.iter().any(|d| d.code == "collision_over_col_limit"
                || d.code == "collision_vertex_out_of_range") {
                status = CompatStatus::Blocked;
            } else if !sa.diagnostics.is_empty() {
                status = status.worst(CompatStatus::Approximated);
            }
        }
        let vertex_count = export_asset.as_ref()
            .map(|a| a.submeshes.iter().map(|s| s.positions.len()).sum()).unwrap_or(0);
        let triangle_count = export_asset.as_ref()
            .map(|a| a.submeshes.iter().map(|s| s.indices.len() / 3).sum()).unwrap_or(0);
        report(format!("entity:{} {}", e.index,
                e.archetype_name.as_deref().unwrap_or("?")),
            status,
            if export_asset.is_some() { "sa_object_geometry_texture_collision" } else { "unresolved" },
            match &export_asset {
                Some(_) => format!("{vertex_count} vertices, {triangle_count} triangles, {} textures, collision {}",
                    texture_names.len(),
                    if collision.is_some() { "embedded COL3 + flat COL, scale applied" } else { "missing" }),
                None => "no IR asset supplied for archetype".into(),
            },
            &mut overall);
        entities.push(EntityConversion {
            entity_index: e.index,
            archetype_name: e.archetype_name.clone(),
            room_index: e.room_index,
            portal_index: e.portal_index,
            is_door: e.door.is_some(),
            position: e.position.map(|p| scale3(p, [opts.scale; 3])),
            rotation_quat: e.rotation,
            effective_scale: effective,
            asset_resolved: export_asset.is_some(),
            submesh_count: export_asset.as_ref().map(|a| a.submeshes.len()).unwrap_or(0),
            split_submeshes: splits,
            vertex_count,
            triangle_count,
            texture_names,
            collision,
            collision_metrics: metrics,
            export_asset,
            status,
        });
    }

    // P16-3 TXD grouping plan (dedup by lowercase name).
    let mut unique: Vec<String> = texture_pixels.keys().cloned().collect();
    unique.sort();
    let txd_groups: Vec<TxdGroupPlan> = unique.chunks(opts.txd_max_textures)
        .enumerate().map(|(i, chunk)| TxdGroupPlan {
            group_name: format!("{}_{}", sanitize(&arch.name), i),
            missing_pixels: chunk.iter()
                .filter(|n| !texture_pixels[*n]).cloned().collect(),
            texture_names: chunk.to_vec(),
        }).collect();
    if !unique.is_empty() {
        let missing = texture_pixels.values().filter(|v| !**v).count();
        report("textures".into(),
            if missing > 0 { CompatStatus::ConvertedWithLoss } else { CompatStatus::Exact },
            "deduplicated_txd_grouping_plan",
            format!("{} unique textures in {} TXD group(s); {missing} without pixels (metadata only, not written as fake TXD entries)",
                unique.len(), txd_groups.len()),
            &mut overall);
    }

    // P16-6 budget.
    let mut budget = BudgetReport {
        room_count: rooms.len(),
        portal_count: portals.len(),
        door_count: doors.len(),
        entity_count: entities.len(),
        object_count: entities.iter().filter(|e| e.triangle_count > 0).count(),
        unresolved_entities: entities.iter().filter(|e| !e.asset_resolved).count(),
        total_vertices: entities.iter().map(|e| e.vertex_count).sum(),
        total_triangles: entities.iter().map(|e| e.triangle_count).sum(),
        unique_textures: unique.len(),
        txd_group_count: txd_groups.len(),
        collision_faces: entities.iter()
            .map(|e| e.collision.as_ref().map(|c| c.faces.len()).unwrap_or(0)).sum(),
        collision_spheres: entities.iter()
            .map(|e| e.collision.as_ref().map(|c| c.spheres.len()).unwrap_or(0)).sum(),
        collision_boxes: entities.iter()
            .map(|e| e.collision.as_ref().map(|c| c.boxes.len()).unwrap_or(0)).sum(),
        per_room_objects: rooms.iter().map(|r| (r.room_index,
            entities.iter().filter(|e| e.room_index == Some(r.room_index)
                && e.triangle_count > 0).count())).collect(),
        warnings: Vec::new(),
    };
    let mut warn = |cond: bool, msg: String, budget: &mut BudgetReport| {
        if cond { budget.warnings.push(msg); }
    };
    warn(budget.object_count > opts.budget_max_objects,
        format!("object count {} exceeds editor budget {}", budget.object_count, opts.budget_max_objects), &mut budget);
    warn(budget.unique_textures > opts.budget_max_textures,
        format!("unique textures {} exceeds editor budget {}", budget.unique_textures, opts.budget_max_textures), &mut budget);
    warn(budget.collision_faces > opts.budget_max_collision_faces,
        format!("collision faces {} exceeds budget {}", budget.collision_faces, opts.budget_max_collision_faces), &mut budget);
    warn(budget.txd_group_count > opts.budget_max_txd_groups,
        format!("TXD groups {} exceeds editor budget {}", budget.txd_group_count, opts.budget_max_txd_groups), &mut budget);
    warn(budget.unresolved_entities > 0,
        format!("{} entities unresolved (no IR asset)", budget.unresolved_entities), &mut budget);

    InteriorConversion {
        interior_name: arch.name.clone(),
        rooms, portals, doors, entities,
        unassigned_entity_indices: reconstructed.unassigned_entity_indices.clone(),
        txd_groups, budget, compatibility,
        overall_status: overall,
        provenance: arch.provenance.clone(),
        diagnostics,
    }
}

pub(crate) fn sanitize(name: &str) -> String {
    let s: String = name.chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' })
        .collect();
    if s.is_empty() { "interior".into() } else { s }
}

/// Export one converted entity through the DL-proven Phase 14
/// writers. The scaled IR asset carries scaled collision, so the
/// embedded COL3 matches geometry scale. Returns (dff, col).
pub fn export_entity(
    entity: &EntityConversion,
) -> Result<(Vec<u8>, Option<Vec<u8>>), Diagnostic> {
    let asset = entity.export_asset.as_ref().ok_or_else(|| Diagnostic::new(
        "interior_export_blocked",
        format!("entity {} unresolved; nothing to export", entity.entity_index)))?;
    let (dff, _) = write_dff(asset, &DffOptions::default())?;
    let col = match &entity.collision {
        Some(sa) => Some(write_col(sa,
            &sanitize(entity.archetype_name.as_deref().unwrap_or("interior_entity")),
            0, ColVersion::Col3)?.0),
        None => None,
    };
    Ok((dff, col))
}
