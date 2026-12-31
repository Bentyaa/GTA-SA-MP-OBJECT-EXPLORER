//! MLO interior reader + reconstruction (Phase 15 stage 1).
//!
//! Field structure is proven from the CodeWalker XML schema as
//! implemented by szio/Sollumz in Bent's workspace
//! (`szio/gta5/cwxml/ytyp.py`, `ymap.py`): `CMloArchetypeDef` with
//! `rooms` (CMloRoomDef), `portals` (CMloPortalDef roomFrom/roomTo/
//! corners/attachedObjects), `entities`, `entitySets`,
//! `timecycleModifiers`; doors are entities carrying a
//! `CExtensionDefDoor` extension. A real MLO *instance* sample
//! exists (`test_mlo.ymap.xml`, CMloInstanceDef numExitPortals=6);
//! no real MLO *archetype* XML sample exists in the workspace, so
//! archetype parsing is fixture-proven against the schema and
//! marked UNVERIFIED against real archetype exports. Binary
//! YTYP/YMAP stays PARTIAL (name-string provenance only, Phase 13).
//! Nothing here invents rooms/portals from entity positions.

use super::cwxml::{parse_xml, XmlNode};
use super::model::{Quat, Vec3};
use super::{Diagnostic, Provenance, SupportStatus};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct MloRoom {
    pub index: usize,
    pub name: Option<String>,
    pub bb_min: Option<Vec3>,
    pub bb_max: Option<Vec3>,
    pub blend: Option<f32>,
    pub timecycle_name: Option<String>,
    pub secondary_timecycle_name: Option<String>,
    pub flags: Option<i64>,
    pub portal_count: Option<i64>,
    pub floor_id: Option<i64>,
    pub exterior_visibility_depth: Option<i64>,
    /// Entity indices attached to this room (source-declared).
    pub attached_objects: Vec<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MloPortal {
    pub index: usize,
    pub room_from: Option<i64>,
    pub room_to: Option<i64>,
    pub flags: Option<i64>,
    pub mirror_priority: Option<i64>,
    pub opacity: Option<i64>,
    pub audio_occlusion: Option<i64>,
    /// Portal quad corners (4 in valid data).
    pub corners: Vec<Vec3>,
    pub attached_objects: Vec<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DoorExtension {
    pub enable_limit_angle: Option<bool>,
    pub starts_locked: Option<bool>,
    pub can_break: Option<bool>,
    pub limit_angle: Option<f32>,
    pub door_target_ratio: Option<f32>,
    pub audio_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MloEntity {
    pub index: usize,
    pub entity_type: String,
    pub archetype_name: Option<String>,
    /// Binary YTYP archetypeName hash when the name is unproven.
    pub archetype_hash: Option<u32>,
    pub position: Option<Vec3>,
    pub rotation: Option<Quat>,
    pub scale_xy: Option<f32>,
    pub scale_z: Option<f32>,
    pub parent_index: Option<i64>,
    pub guid: Option<u64>,
    pub lod_dist: Option<f32>,
    /// Room resolved ONLY from a room's attachedObjects list.
    pub room_index: Option<usize>,
    /// Portal resolved ONLY from a portal's attachedObjects list.
    pub portal_index: Option<usize>,
    pub door: Option<DoorExtension>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MloEntitySet {
    pub name: Option<String>,
    pub name_hash: Option<u32>,
    pub locations: Vec<i64>,
    pub entity_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct MloTimecycleModifier {
    pub name: Option<String>,
    pub sphere: Option<[f32; 4]>,
    pub percentage: Option<f32>,
    pub range: Option<f32>,
    pub start_hour: Option<i64>,
    pub end_hour: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MloArchetype {
    /// Proven name, or `hash_xxxxxxxx` for binary YTYP archetypes.
    pub name: String,
    pub name_hash: Option<u32>,
    pub texture_dictionary: Option<String>,
    pub texture_dictionary_hash: Option<u32>,
    pub drawable_dictionary: Option<String>,
    pub drawable_dictionary_hash: Option<u32>,
    pub physics_dictionary: Option<String>,
    pub physics_dictionary_hash: Option<u32>,
    pub asset_name: Option<String>,
    pub asset_name_hash: Option<u32>,
    pub bb_min: Option<Vec3>,
    pub bb_max: Option<Vec3>,
    pub bs_centre: Option<Vec3>,
    pub bs_radius: Option<f32>,
    pub mlo_flags: Option<i64>,
    pub rooms: Vec<MloRoom>,
    pub portals: Vec<MloPortal>,
    pub entities: Vec<MloEntity>,
    pub entity_sets: Vec<MloEntitySet>,
    pub timecycle_modifiers: Vec<MloTimecycleModifier>,
    pub provenance: Provenance,
    pub diagnostics: Vec<Diagnostic>,
}

/// CMloInstanceDef from a CMapData (ymap) — proven by the real
/// Sollumz test sample test_mlo.ymap.xml.
#[derive(Debug, Clone, Serialize)]
pub struct MloInstance {
    pub archetype_name: Option<String>,
    pub archetype_hash: Option<u32>,
    pub position: Option<Vec3>,
    pub rotation: Option<Quat>,
    pub scale_xy: Option<f32>,
    pub scale_z: Option<f32>,
    pub guid: Option<u64>,
    pub group_id: Option<i64>,
    pub floor_id: Option<i64>,
    pub default_entity_sets: Vec<String>,
    pub default_entity_set_hashes: Vec<u32>,
    pub num_exit_portals: Option<i64>,
    pub mlo_inst_flags: Option<i64>,
    pub provenance: Provenance,
}

/// Reconstructed hierarchy: Interior > Room > Entities, plus
/// portals and unassigned entities kept explicit (never guessed).
#[derive(Debug, Clone, Serialize)]
pub struct ReconstructedRoom {
    pub room_index: usize,
    pub name: Option<String>,
    pub entity_indices: Vec<usize>,
    pub door_entity_indices: Vec<usize>,
    /// Portal indices touching this room (from or to).
    pub portal_indices: Vec<usize>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReconstructedInterior {
    pub archetype_name: String,
    pub rooms: Vec<ReconstructedRoom>,
    pub portal_count: usize,
    pub door_entity_indices: Vec<usize>,
    pub unassigned_entity_indices: Vec<usize>,
    pub diagnostics: Vec<Diagnostic>,
}

// ---------- small XML helpers (mirrors cwxml conventions) ----------

fn text_of(node: &XmlNode, tag: &str) -> Option<String> {
    node.child_ci(tag).map(|c| c.text_trimmed().to_string()).filter(|s| !s.is_empty())
}
fn value_i64(node: Option<&XmlNode>) -> Option<i64> {
    let n = node?;
    n.attr("value").and_then(|v| v.trim().parse().ok())
        .or_else(|| n.text_trimmed().parse().ok())
}
fn value_f32(node: Option<&XmlNode>) -> Option<f32> {
    let n = node?;
    n.attr("value").and_then(|v| v.trim().parse().ok())
        .or_else(|| n.text_trimmed().parse().ok())
}
fn value_bool(node: Option<&XmlNode>) -> Option<bool> {
    let n = node?;
    let raw = n.attr("value").map(|s| s.trim().to_string())
        .unwrap_or_else(|| n.text_trimmed().to_string());
    match raw.to_ascii_lowercase().as_str() {
        "true" | "1" => Some(true),
        "false" | "0" => Some(false),
        _ => None,
    }
}
fn vec3(node: Option<&XmlNode>) -> Option<Vec3> {
    let n = node?;
    Some([n.attr("x")?.parse().ok()?, n.attr("y")?.parse().ok()?, n.attr("z")?.parse().ok()?])
}
fn quat(node: Option<&XmlNode>) -> Option<Quat> {
    let n = node?;
    Some([n.attr("x")?.parse().ok()?, n.attr("y")?.parse().ok()?,
          n.attr("z")?.parse().ok()?, n.attr("w")?.parse().ok()?])
}
/// Integer buffer: whitespace/comma text or <Item> children.
fn int_buffer(node: Option<&XmlNode>) -> Vec<i64> {
    let Some(n) = node else { return Vec::new() };
    let mut out: Vec<i64> = n.text_trimmed()
        .split(|c: char| c.is_whitespace() || c == ',')
        .filter_map(|t| t.trim().parse().ok()).collect();
    for item in n.children_named("Item") {
        if let Ok(v) = item.text_trimmed().parse::<i64>() { out.push(v); }
        else if let Some(v) = value_i64(Some(item)) { out.push(v); }
    }
    out
}
fn items<'a>(node: &'a XmlNode, tag: &str) -> Vec<&'a XmlNode> {
    node.child_ci(tag)
        .map(|l| l.children_named("Item").collect())
        .unwrap_or_default()
}

fn parse_entity(index: usize, e: &XmlNode) -> MloEntity {
    let door = e.child_ci("extensions")
        .map(|ext| ext.children_named("Item")
            .find(|i| i.attr("type") == Some("CExtensionDefDoor")))
        .flatten()
        .map(|d| DoorExtension {
            enable_limit_angle: value_bool(d.child_ci("enableLimitAngle")),
            starts_locked: value_bool(d.child_ci("startsLocked")),
            can_break: value_bool(d.child_ci("canBreak")),
            limit_angle: value_f32(d.child_ci("limitAngle")),
            door_target_ratio: value_f32(d.child_ci("doorTargetRatio")),
            audio_hash: text_of(d, "audioHash"),
        });
    MloEntity {
        index,
        entity_type: e.attr("type").unwrap_or("").to_string(),
        archetype_name: text_of(e, "archetypeName"),
        archetype_hash: None,
        position: vec3(e.child_ci("position")),
        rotation: quat(e.child_ci("rotation")),
        scale_xy: value_f32(e.child_ci("scaleXY")),
        scale_z: value_f32(e.child_ci("scaleZ")),
        parent_index: value_i64(e.child_ci("parentIndex")),
        guid: e.child_ci("guid").and_then(|n| n.attr("value"))
            .and_then(|v| v.trim().parse().ok()),
        lod_dist: value_f32(e.child_ci("lodDist")),
        room_index: None,
        portal_index: None,
        door,
    }
}

/// Parse every CMloArchetypeDef inside a CMapTypes (.ytyp.xml).
pub fn parse_mlo_archetypes(name: &str, data: &[u8]) -> (SupportStatus, Vec<MloArchetype>, Vec<Diagnostic>) {
    let root = match parse_xml(data) {
        Ok(r) => r,
        Err(d) => return (SupportStatus::Malformed, Vec::new(), vec![d]),
    };
    if root.tag != "CMapTypes" {
        return (SupportStatus::HeaderOnly, Vec::new(), vec![Diagnostic::new(
            "mlo_not_ytyp", format!("root <{}> is not CMapTypes; no MLO archetype read", root.tag))]);
    }
    let mut out = Vec::new();
    let mut diagnostics = Vec::new();
    for item in items(&root, "archetypes") {
        if item.attr("type") != Some("CMloArchetypeDef") { continue; }
        let Some(arch_name) = text_of(item, "name") else {
            diagnostics.push(Diagnostic::new("mlo_archetype_unnamed",
                "CMloArchetypeDef without name skipped"));
            continue;
        };
        let rooms: Vec<MloRoom> = items(item, "rooms").iter().enumerate().map(|(i, r)| MloRoom {
            index: i,
            name: text_of(r, "name"),
            bb_min: vec3(r.child_ci("bbMin")),
            bb_max: vec3(r.child_ci("bbMax")),
            blend: value_f32(r.child_ci("blend")),
            timecycle_name: text_of(r, "timecycleName"),
            secondary_timecycle_name: text_of(r, "secondaryTimecycleName"),
            flags: value_i64(r.child_ci("flags")),
            portal_count: value_i64(r.child_ci("portalCount")),
            floor_id: value_i64(r.child_ci("floorId")),
            // Schema spelling proven in szio: exteriorVisibiltyDepth.
            exterior_visibility_depth: value_i64(r.child_ci("exteriorVisibiltyDepth")
                .or_else(|| r.child_ci("exteriorVisibilityDepth"))),
            attached_objects: int_buffer(r.child_ci("attachedObjects")),
        }).collect();
        let portals: Vec<MloPortal> = items(item, "portals").iter().enumerate().map(|(i, p)| MloPortal {
            index: i,
            room_from: value_i64(p.child_ci("roomFrom")),
            room_to: value_i64(p.child_ci("roomTo")),
            flags: value_i64(p.child_ci("flags")),
            mirror_priority: value_i64(p.child_ci("mirrorPriority")),
            opacity: value_i64(p.child_ci("opacity")),
            audio_occlusion: value_i64(p.child_ci("audioOcclusion")),
            corners: p.child_ci("corners")
                .map(|c| c.children_named("Item").filter_map(|it| {
                    let v: Vec<f32> = it.text_trimmed().split(',')
                        .filter_map(|t| t.trim().parse().ok()).collect();
                    (v.len() >= 3).then(|| [v[0], v[1], v[2]])
                }).collect())
                .unwrap_or_default(),
            attached_objects: int_buffer(p.child_ci("attachedObjects")),
        }).collect();
        let mut entities: Vec<MloEntity> = items(item, "entities").iter()
            .enumerate().map(|(i, e)| parse_entity(i, e)).collect();
        // Membership ONLY from source attachedObjects declarations.
        for room in &rooms {
            for &ei in &room.attached_objects {
                if let Some(e) = entities.get_mut(ei as usize).filter(|_| ei >= 0) {
                    e.room_index = Some(room.index);
                }
            }
        }
        for portal in &portals {
            for &ei in &portal.attached_objects {
                if let Some(e) = entities.get_mut(ei as usize).filter(|_| ei >= 0) {
                    e.portal_index = Some(portal.index);
                }
            }
        }
        let entity_sets = items(item, "entitySets").iter().map(|s| MloEntitySet {
            name: text_of(s, "name"),
            name_hash: None,
            locations: int_buffer(s.child_ci("locations")),
            entity_count: items(s, "entities").len(),
        }).collect();
        let timecycle_modifiers = items(item, "timecycleModifiers").iter().map(|t| MloTimecycleModifier {
            name: text_of(t, "name"),
            sphere: quat(t.child_ci("sphere")),
            percentage: value_f32(t.child_ci("percentage")),
            range: value_f32(t.child_ci("range")),
            start_hour: value_i64(t.child_ci("startHour")),
            end_hour: value_i64(t.child_ci("endHour")),
        }).collect();
        let mut arch = MloArchetype {
            name: arch_name,
            name_hash: None,
            texture_dictionary: text_of(item, "textureDictionary"),
            texture_dictionary_hash: None,
            drawable_dictionary: text_of(item, "drawableDictionary"),
            drawable_dictionary_hash: None,
            physics_dictionary: text_of(item, "physicsDictionary"),
            physics_dictionary_hash: None,
            asset_name: text_of(item, "assetName"),
            asset_name_hash: None,
            bb_min: vec3(item.child_ci("bbMin")),
            bb_max: vec3(item.child_ci("bbMax")),
            bs_centre: vec3(item.child_ci("bsCentre").or_else(|| item.child_ci("bsCenter"))),
            bs_radius: value_f32(item.child_ci("bsRadius")),
            mlo_flags: value_i64(item.child_ci("mloFlags")),
            rooms, portals, entities, entity_sets, timecycle_modifiers,
            provenance: Provenance::file(name, data.len()),
            diagnostics: Vec::new(),
        };
        arch.diagnostics = validate_archetype(&arch);
        out.push(arch);
    }
    if out.is_empty() {
        diagnostics.push(Diagnostic::new("mlo_none_found",
            "CMapTypes contains no CMloArchetypeDef"));
    }
    (SupportStatus::PartiallySupported, out, diagnostics)
}

/// Parse CMloInstanceDef entities from a CMapData (.ymap.xml).
pub fn parse_mlo_instances(name: &str, data: &[u8]) -> (SupportStatus, Vec<MloInstance>, Vec<Diagnostic>) {
    let root = match parse_xml(data) {
        Ok(r) => r,
        Err(d) => return (SupportStatus::Malformed, Vec::new(), vec![d]),
    };
    if root.tag != "CMapData" {
        return (SupportStatus::HeaderOnly, Vec::new(), vec![Diagnostic::new(
            "mlo_not_ymap", format!("root <{}> is not CMapData", root.tag))]);
    }
    let out = items(&root, "entities").iter()
        .filter(|e| e.attr("type") == Some("CMloInstanceDef"))
        .map(|e| MloInstance {
            archetype_name: text_of(e, "archetypeName"),
            archetype_hash: None,
            position: vec3(e.child_ci("position")),
            rotation: quat(e.child_ci("rotation")),
            scale_xy: value_f32(e.child_ci("scaleXY")),
            scale_z: value_f32(e.child_ci("scaleZ")),
            guid: e.child_ci("guid").and_then(|n| n.attr("value"))
                .and_then(|v| v.trim().parse().ok()),
            group_id: value_i64(e.child_ci("groupId")),
            floor_id: value_i64(e.child_ci("floorId")),
            default_entity_set_hashes: Vec::new(),
            default_entity_sets: e.child_ci("defaultEntitySets")
                .map(|l| l.children_named("Item")
                    .map(|i| i.text_trimmed().to_string())
                    .filter(|s| !s.is_empty()).collect())
                .unwrap_or_default(),
            num_exit_portals: value_i64(e.child_ci("numExitPortals")),
            mlo_inst_flags: value_i64(e.child_ci("MLOInstflags")),
            provenance: Provenance::file(name, data.len()),
        }).collect();
    (SupportStatus::PartiallySupported, out, Vec::new())
}

fn finite3(v: Option<Vec3>) -> bool {
    v.map(|a| a.iter().all(|x| x.is_finite())).unwrap_or(true)
}

/// Structural validation; never mutates or drops source data.
pub fn validate_archetype(arch: &MloArchetype) -> Vec<Diagnostic> {
    let mut d = Vec::new();
    let mut room_names: Vec<&str> = Vec::new();
    for room in &arch.rooms {
        if let Some(n) = room.name.as_deref() {
            if room_names.contains(&n) {
                d.push(Diagnostic::new("mlo_room_duplicate_name",
                    format!("room {} duplicates name '{n}'", room.index)));
            } else { room_names.push(n); }
        }
        if let (Some(min), Some(max)) = (room.bb_min, room.bb_max) {
            if (0..3).any(|i| min[i] > max[i]) {
                d.push(Diagnostic::new("mlo_room_bounds_invalid",
                    format!("room {} bbMin exceeds bbMax", room.index)));
            }
        }
        if !finite3(room.bb_min) || !finite3(room.bb_max) {
            d.push(Diagnostic::new("mlo_room_bounds_nonfinite",
                format!("room {} bounds contain NaN/Inf", room.index)));
        }
        for &ei in &room.attached_objects {
            if ei < 0 || ei as usize >= arch.entities.len() {
                d.push(Diagnostic::new("mlo_room_attached_invalid",
                    format!("room {} attachedObject {ei} outside {} entities",
                        room.index, arch.entities.len())));
            }
        }
        if let Some(pc) = room.portal_count {
            let actual = arch.portals.iter()
                .filter(|p| p.room_from == Some(room.index as i64)
                    || p.room_to == Some(room.index as i64)).count() as i64;
            if pc != actual {
                d.push(Diagnostic::new("mlo_room_portal_count_mismatch",
                    format!("room {} portalCount {pc} but {actual} portals reference it",
                        room.index)));
            }
        }
    }
    for portal in &arch.portals {
        for (label, r) in [("roomFrom", portal.room_from), ("roomTo", portal.room_to)] {
            match r {
                None => d.push(Diagnostic::new("mlo_portal_room_missing",
                    format!("portal {} has no {label}", portal.index))),
                Some(v) if v < 0 || v as usize >= arch.rooms.len() => {
                    d.push(Diagnostic::new("mlo_portal_room_invalid",
                        format!("portal {} {label} {v} outside {} rooms",
                            portal.index, arch.rooms.len())));
                }
                _ => {}
            }
        }
        if portal.room_from.is_some() && portal.room_from == portal.room_to {
            d.push(Diagnostic::new("mlo_portal_same_room",
                format!("portal {} connects a room to itself", portal.index)));
        }
        if portal.corners.len() != 4 {
            d.push(Diagnostic::new("mlo_portal_corners",
                format!("portal {} has {} corners, expected 4",
                    portal.index, portal.corners.len())));
        }
        for &ei in &portal.attached_objects {
            if ei < 0 || ei as usize >= arch.entities.len() {
                d.push(Diagnostic::new("mlo_portal_attached_invalid",
                    format!("portal {} attachedObject {ei} outside {} entities",
                        portal.index, arch.entities.len())));
            }
        }
    }
    let mut guids: Vec<u64> = Vec::new();
    for e in &arch.entities {
        if e.archetype_name.is_none() && e.archetype_hash.is_none() {
            d.push(Diagnostic::new("mlo_entity_no_archetype",
                format!("entity {} has no archetypeName", e.index)));
        }
        if !finite3(e.position) {
            d.push(Diagnostic::new("mlo_entity_transform_nonfinite",
                format!("entity {} position contains NaN/Inf", e.index)));
        }
        if let Some(q) = e.rotation {
            let len2: f32 = q.iter().map(|x| x * x).sum();
            if !len2.is_finite() || (len2 - 1.0).abs() > 0.01 {
                d.push(Diagnostic::new("mlo_entity_rotation_invalid",
                    format!("entity {} rotation quaternion not unit (len2 {len2:.4})", e.index)));
            }
        }
        if let Some(g) = e.guid {
            if guids.contains(&g) {
                d.push(Diagnostic::new("mlo_entity_duplicate_guid",
                    format!("entity {} duplicates guid {g}", e.index)));
            } else { guids.push(g); }
        }
        if let Some(p) = e.parent_index {
            if p < -1 || p as usize >= arch.entities.len() && p >= 0 {
                d.push(Diagnostic::new("mlo_entity_parent_invalid",
                    format!("entity {} parentIndex {p} outside entities", e.index)));
            }
        }
    }
    d
}

/// Build Interior > Room > Entities hierarchy from declared data.
pub fn reconstruct(arch: &MloArchetype) -> ReconstructedInterior {
    let rooms = arch.rooms.iter().map(|room| {
        let entity_indices: Vec<usize> = arch.entities.iter()
            .filter(|e| e.room_index == Some(room.index)).map(|e| e.index).collect();
        ReconstructedRoom {
            room_index: room.index,
            name: room.name.clone(),
            door_entity_indices: entity_indices.iter().copied()
                .filter(|&i| arch.entities[i].door.is_some()).collect(),
            entity_indices,
            portal_indices: arch.portals.iter()
                .filter(|p| p.room_from == Some(room.index as i64)
                    || p.room_to == Some(room.index as i64))
                .map(|p| p.index).collect(),
        }
    }).collect();
    ReconstructedInterior {
        archetype_name: arch.name.clone(),
        rooms,
        portal_count: arch.portals.len(),
        door_entity_indices: arch.entities.iter()
            .filter(|e| e.door.is_some()).map(|e| e.index).collect(),
        unassigned_entity_indices: arch.entities.iter()
            .filter(|e| e.room_index.is_none()).map(|e| e.index).collect(),
        diagnostics: arch.diagnostics.clone(),
    }
}

// ---------- P15-6 collision association + P15-9 validation ----------

use super::cwxml::parse_cwxml;
use super::model::{BoundsNode, ParsedResource};

#[derive(Debug, Clone, Serialize)]
pub struct MloCollisionRef {
    /// physics_dictionary | bounds_node | room_bounds
    pub source: String,
    pub name: String,
    pub room_index: Option<usize>,
    pub entity_index: Option<usize>,
    pub node_type: Option<String>,
    pub polygon_count: usize,
    pub primitive_kinds: Vec<String>,
    pub vertex_count: usize,
    pub bb_min: Option<Vec3>,
    pub bb_max: Option<Vec3>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InteriorCollision {
    pub refs: Vec<MloCollisionRef>,
    pub diagnostics: Vec<Diagnostic>,
}

fn walk_bounds(node: &BoundsNode, out: &mut Vec<(Option<u32>, usize, Vec<String>, usize)>) {
    let kinds: Vec<String> = node.polygons.iter().map(|p| p.kind.clone()).collect();
    out.push((node.room_id, node.polygons.len(), kinds, node.vertices.len()));
    for c in &node.children { walk_bounds(c, out); }
}

/// Associate collision ONLY via declared references: the archetype
/// physicsDictionary name, bounds nodes whose room_id is declared in
/// source, and room bbMin/bbMax. No position guessing.
pub fn associate_collision(
    arch: &MloArchetype,
    bounds_nodes: &[(String, BoundsNode)],
) -> InteriorCollision {
    let mut refs = Vec::new();
    let mut diagnostics = Vec::new();
    if let Some(phys) = &arch.physics_dictionary {
        let matched = bounds_nodes.iter().any(|(n, _)| n.eq_ignore_ascii_case(phys));
        refs.push(MloCollisionRef {
            source: "physics_dictionary".into(), name: phys.clone(),
            room_index: None, entity_index: None, node_type: None,
            polygon_count: 0, primitive_kinds: Vec::new(), vertex_count: 0,
            bb_min: arch.bb_min, bb_max: arch.bb_max,
        });
        if !matched {
            diagnostics.push(Diagnostic::new("mlo_collision_physics_unresolved",
                format!("physicsDictionary '{phys}' has no bounds resource in the opened set; collision geometry unverified")));
        }
    } else {
        diagnostics.push(Diagnostic::new("mlo_collision_no_physics_dictionary",
            "archetype declares no physicsDictionary; entity geometry has no declared collision source"));
    }
    let mut seen_names: Vec<String> = Vec::new();
    for (name, node) in bounds_nodes {
        let key = name.to_ascii_lowercase();
        if seen_names.contains(&key) {
            diagnostics.push(Diagnostic::new("mlo_collision_duplicate_bounds",
                format!("duplicate bounds resource '{name}'")));
        } else { seen_names.push(key); }
        let mut flat = Vec::new();
        walk_bounds(node, &mut flat);
        let polygon_count: usize = flat.iter().map(|f| f.1).sum();
        let vertex_count: usize = flat.iter().map(|f| f.3).sum();
        let mut kinds: Vec<String> = flat.iter().flat_map(|f| f.2.clone()).collect();
        kinds.sort(); kinds.dedup();
        // Room association only from declared room_id on any node.
        let room_ids: Vec<u32> = flat.iter().filter_map(|f| f.0).collect();
        let mut room_index = None;
        for rid in &room_ids {
            if (*rid as usize) < arch.rooms.len() {
                room_index = Some(*rid as usize);
            } else {
                diagnostics.push(Diagnostic::new("mlo_collision_room_invalid",
                    format!("bounds '{name}' declares room_id {rid} outside {} rooms", arch.rooms.len())));
            }
        }
        if polygon_count == 0 && node.children.is_empty() {
            diagnostics.push(Diagnostic::new("mlo_collision_empty_bounds",
                format!("bounds '{name}' contains no polygons/children")));
        }
        // Entity association only when bounds name == entity archetype.
        let entity_index = arch.entities.iter()
            .find(|e| e.archetype_name.as_deref()
                .map(|a| a.eq_ignore_ascii_case(name)).unwrap_or(false))
            .map(|e| e.index);
        refs.push(MloCollisionRef {
            source: "bounds_node".into(), name: name.clone(),
            room_index, entity_index,
            node_type: Some(node.node_type.clone()),
            polygon_count, primitive_kinds: kinds, vertex_count,
            bb_min: node.bounds.box_min, bb_max: node.bounds.box_max,
        });
    }
    for room in &arch.rooms {
        if room.bb_min.is_none() || room.bb_max.is_none() {
            diagnostics.push(Diagnostic::new("mlo_room_no_collision_bounds",
                format!("room {} has no bbMin/bbMax bounds", room.index)));
        } else {
            refs.push(MloCollisionRef {
                source: "room_bounds".into(),
                name: room.name.clone().unwrap_or_else(|| format!("room_{}", room.index)),
                room_index: Some(room.index), entity_index: None, node_type: None,
                polygon_count: 0, primitive_kinds: Vec::new(), vertex_count: 0,
                bb_min: room.bb_min, bb_max: room.bb_max,
            });
        }
    }
    for e in &arch.entities {
        let has_bounds = e.archetype_name.as_ref().map(|a| bounds_nodes.iter()
            .any(|(n, _)| n.eq_ignore_ascii_case(a))).unwrap_or(false);
        if !has_bounds && arch.physics_dictionary.is_none() {
            diagnostics.push(Diagnostic::new("mlo_entity_geometry_without_collision",
                format!("entity {} ({}) has no declared collision reference",
                    e.index, e.archetype_name.as_deref().unwrap_or("?"))));
        }
    }
    InteriorCollision { refs, diagnostics }
}

#[derive(Debug, Clone, Serialize)]
pub struct MloValidationIssue {
    /// error | warning | info
    pub severity: String,
    pub code: String,
    pub message: String,
    /// room:N | portal:N | entity:N | interior
    pub target: String,
}

pub fn validation_issues(arch: &MloArchetype, collision: &InteriorCollision) -> Vec<MloValidationIssue> {
    let mut out = Vec::new();
    let mut push = |d: &Diagnostic| {
        let severity = if d.code.contains("invalid") || d.code.contains("missing")
            || d.code.contains("duplicate") || d.code.contains("nonfinite") {
            "error"
        } else if d.code.contains("unresolved") || d.code.contains("without")
            || d.code.contains("no_") || d.code.contains("mismatch")
            || d.code.contains("corners") || d.code.contains("empty") {
            "warning"
        } else { "info" };
        // Target parsed from "room 3 ..."/"portal 1 ..."/"entity 2 ...".
        let mut parts = d.message.split_whitespace();
        let target = match (parts.next(), parts.next()) {
            (Some(k @ ("room" | "portal" | "entity")), Some(n)) if n.parse::<usize>().is_ok() =>
                format!("{k}:{n}"),
            _ => "interior".to_string(),
        };
        out.push(MloValidationIssue {
            severity: severity.into(), code: d.code.to_string(),
            message: d.message.clone(), target,
        });
    };
    for d in &arch.diagnostics { push(d); }
    for d in &collision.diagnostics { push(d); }
    out
}

#[derive(Debug, Clone, Serialize)]
pub struct MloInteriorReport {
    pub archetype: MloArchetype,
    pub reconstructed: ReconstructedInterior,
    pub collision: InteriorCollision,
    pub validation: Vec<MloValidationIssue>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MloLoadResult {
    pub status: SupportStatus,
    pub source_path: String,
    pub interiors: Vec<MloInteriorReport>,
    pub instances: Vec<MloInstance>,
    pub diagnostics: Vec<Diagnostic>,
}

/// Read-only load of a .ytyp/.ymap file or a folder of them, in
/// CodeWalker XML or binary RSC7 v2 meta form (Phase 18), plus
/// .ybn/.ydr bounds (XML or binary YBN) for collision association.
pub fn load_mlo_path(path: &str) -> Result<MloLoadResult, Diagnostic> {
    let root = std::path::Path::new(path);
    let mut files: Vec<std::path::PathBuf> = Vec::new();
    if root.is_file() {
        files.push(root.to_path_buf());
    } else if root.is_dir() {
        let mut stack = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            let entries = std::fs::read_dir(&dir).map_err(|e| Diagnostic::new(
                "mlo_read_dir", format!("cannot read {}: {e}", dir.display())))?;
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() { stack.push(p); }
                else if files.len() < 500 { files.push(p); }
            }
        }
        files.sort();
    } else {
        return Err(Diagnostic::new("mlo_path_missing",
            format!("path does not exist: {path}")));
    }
    let mut archetypes: Vec<MloArchetype> = Vec::new();
    let mut instances: Vec<MloInstance> = Vec::new();
    let mut bounds_nodes: Vec<(String, BoundsNode)> = Vec::new();
    let mut diagnostics = Vec::new();
    let mut worst = SupportStatus::PartiallySupported;
    for file in &files {
        let name = file.file_name().map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let lower = name.to_ascii_lowercase();
        let is_xml = lower.ends_with(".xml");
        let is_binary = [".ytyp", ".ymap", ".ybn"]
            .iter().any(|ext| lower.ends_with(ext));
        if !is_xml && !is_binary { continue; }
        let data = match std::fs::read(file) {
            Ok(d) => d,
            Err(e) => {
                diagnostics.push(Diagnostic::new("mlo_read_file",
                    format!("cannot read {name}: {e}")));
                continue;
            }
        };
        if is_binary && data.len() >= 4 && &data[0..4] == super::resource::RSC7_MAGIC {
            // Binary RSC7 (Phase 18): YTYP/YMAP v2 meta, YBN v43.
            let provenance = Provenance::file(&name, data.len());
            if lower.ends_with(".ytyp") {
                let detailed = super::ytypbin::parse_ytyp_binary_detailed(&name, &data);
                diagnostics.extend(detailed.diagnostics.iter().cloned());
                archetypes.extend(
                    super::ytypbin::ytyp_to_mlo_archetypes(&detailed, &provenance));
            } else if lower.ends_with(".ymap") {
                let detailed = super::ymapbin::parse_ymap_binary_detailed(&name, &data);
                diagnostics.extend(detailed.diagnostics.iter().cloned());
                instances.extend(
                    super::ymapbin::ymap_to_mlo_instances(&detailed, &provenance));
            } else if lower.ends_with(".ybn") {
                let deep = super::ybnbin::parse_ybn_binary(&name, &data);
                let stem = name.split('.').next().unwrap_or(&name).to_string();
                if let ParsedResource::Bounds { root } = deep.resource {
                    bounds_nodes.push((stem, root));
                }
            }
            continue;
        }
        if !is_xml { continue; }
        if lower.contains(".ytyp.") {
            let (status, archs, diags) = parse_mlo_archetypes(&name, &data);
            if status == SupportStatus::Malformed { worst = status; }
            archetypes.extend(archs);
            diagnostics.extend(diags);
        } else if lower.contains(".ymap.") {
            let (_, inst, diags) = parse_mlo_instances(&name, &data);
            instances.extend(inst);
            diagnostics.extend(diags);
        } else if lower.contains(".ybn.") || lower.contains(".ydr.") {
            let deep = parse_cwxml(&name, &data);
            let stem = name.split('.').next().unwrap_or(&name).to_string();
            match deep.resource {
                ParsedResource::Bounds { root } => bounds_nodes.push((stem, root)),
                ParsedResource::Drawable(d) => {
                    if let Some(node) = d.bounds_node {
                        bounds_nodes.push((d.name.unwrap_or(stem), *node));
                    }
                }
                _ => {}
            }
        }
    }
    if archetypes.is_empty() && instances.is_empty() {
        diagnostics.push(Diagnostic::new("mlo_none_found",
            "no CMloArchetypeDef or CMloInstanceDef found in the opened path"));
    }
    let interiors = archetypes.into_iter().map(|arch| {
        let reconstructed = reconstruct(&arch);
        let collision = associate_collision(&arch, &bounds_nodes);
        let validation = validation_issues(&arch, &collision);
        MloInteriorReport { archetype: arch, reconstructed, collision, validation }
    }).collect();
    Ok(MloLoadResult {
        status: worst, source_path: path.to_string(),
        interiors, instances, diagnostics,
    })
}
