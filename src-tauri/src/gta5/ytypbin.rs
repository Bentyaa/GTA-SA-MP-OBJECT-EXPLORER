//! Binary YTYP (CMapTypes) decoder, RSC7 v2 meta
//! (Phase 18 stage 3). Container layout: see `metabin`.
//!
//! Proven on the two real YTYP files in the workspace:
//! - bengkel `int_noyagarage_main.ytyp` (CodeWalker-generated):
//!   12 archetypes = 1 CMloArchetypeDef (`noyagarage` by hash
//!   cross-check against `noyagarage.ybn`/ymap name) + 11
//!   CBaseArchetypeDef; MLO interior with 6 rooms (embedded name
//!   strings `limbo`, `Room1`..`Room5`), 9 portals, 12 entities,
//!   0 entity sets, 0 timecycle modifiers. Room portalCounts
//!   match the portals referencing each room (5/6/3/2/1/1),
//!   portal roomFrom/roomTo are all in range, and room+portal
//!   attachedObjects cover entities 0..11 exactly once
//!   (membership read from source, never guessed). The 4
//!   portal-attached entities are the door archetypes
//!   (`bg_doormain`/`bg_doorsecond`/`bg_doorthird` by YDR-stem
//!   joaat cross-check) but carry NO CExtensionDefDoor extension
//!   in this file, so no door properties are claimed.
//! - ls_hills_house `ls_hills_house.ytyp` (original-style, with
//!   name-string table): 25 CBaseArchetypeDef, no MLO archetype;
//!   23/25 archetype name hashes resolve to YDR stems, the other
//!   two resolve through the embedded name table
//!   (`apa_mp_h_01_living_fire`, `0x1`).
//!
//! Archetype/dictionary names are hashes in the binary; a name is
//! only reported when proven by joaat equality against the
//! embedded name table or caller-supplied known names
//! (`cross_check_ytyp_hashes`). No YTYP XML ground-truth pair
//! exists, so field semantics rest on the szio schema names
//! hash-matching the entry tables plus the internal consistency
//! checks above.

use super::metabin::{
    cross_check_hashes, decode_entity, hash_label, meta_hash, validate_entity_transform,
    HashResolution, MetaEntity, MetaExtension, MetaFile, MetaInstance,
};
use super::mlo::{
    validate_archetype, DoorExtension, MloArchetype, MloEntity, MloEntitySet, MloPortal,
    MloRoom, MloTimecycleModifier,
};
use super::model::{Archetype, Bounds, DeepParse, MapTypes, ParsedResource, Quat, Vec3};
use super::{Diagnostic, Provenance, SupportStatus};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct YtypRoom {
    pub index: usize,
    pub name: Option<String>,
    pub bb_min: Vec3,
    pub bb_max: Vec3,
    pub blend: f32,
    pub timecycle_hash: u32,
    pub secondary_timecycle_hash: u32,
    pub flags: u32,
    pub portal_count: u32,
    pub floor_id: i32,
    pub exterior_visibility_depth: i32,
    /// Entity indices declared by the source; never guessed.
    pub attached_objects: Vec<i32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct YtypPortal {
    pub index: usize,
    pub room_from: i32,
    pub room_to: i32,
    pub flags: u32,
    pub mirror_priority: u32,
    pub opacity: u32,
    pub audio_occlusion: u32,
    pub corners: Vec<Vec3>,
    pub attached_objects: Vec<i32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct YtypEntitySet {
    pub name_hash: u32,
    pub locations: Vec<i32>,
    pub entities: Vec<MetaEntity>,
}

#[derive(Debug, Clone, Serialize)]
pub struct YtypTimecycleModifier {
    pub name_hash: u32,
    pub sphere: Quat,
    pub percentage: f32,
    pub range: f32,
    pub start_hour: i32,
    pub end_hour: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct YtypMlo {
    pub mlo_flags: u32,
    pub entities: Vec<MetaEntity>,
    pub rooms: Vec<YtypRoom>,
    pub portals: Vec<YtypPortal>,
    pub entity_sets: Vec<YtypEntitySet>,
    pub timecycle_modifiers: Vec<YtypTimecycleModifier>,
}

#[derive(Debug, Clone, Serialize)]
pub struct YtypArchetype {
    /// CBaseArchetypeDef / CMloArchetypeDef / CTimeArchetypeDef,
    /// proven by the target block key.
    pub archetype_type: String,
    pub name_hash: u32,
    /// Proven name (embedded name table), when available.
    pub name: Option<String>,
    pub lod_dist: f32,
    pub flags: u32,
    pub special_attribute: u32,
    pub bb_min: Vec3,
    pub bb_max: Vec3,
    pub bs_centre: Vec3,
    pub bs_radius: f32,
    pub hd_texture_dist: f32,
    pub texture_dictionary_hash: u32,
    pub clip_dictionary_hash: u32,
    pub drawable_dictionary_hash: u32,
    pub physics_dictionary_hash: u32,
    pub asset_type: i32,
    pub asset_type_name: Option<String>,
    pub asset_name_hash: u32,
    pub time_flags: Option<u32>,
    pub extensions: Vec<MetaExtension>,
    pub mlo: Option<YtypMlo>,
}

#[derive(Debug, Clone, Serialize)]
pub struct YtypBinary {
    pub version: u32,
    pub system_bytes: usize,
    pub graphics_bytes: usize,
    pub name_hash: u32,
    pub name: Option<String>,
    pub archetypes: Vec<YtypArchetype>,
    pub dependency_hashes: Vec<u32>,
    pub composite_entity_types_count: u32,
    pub extensions_count: u32,
    pub structure_count: usize,
    pub enum_count: usize,
    pub block_count: usize,
    pub name_strings: Vec<String>,
    pub diagnostics: Vec<Diagnostic>,
}

impl YtypBinary {
    pub fn mlo_archetypes(&self) -> impl Iterator<Item = &YtypArchetype> {
        self.archetypes.iter().filter(|a| a.mlo.is_some())
    }
    pub fn room_count(&self) -> usize {
        self.mlo_archetypes().filter_map(|a| a.mlo.as_ref()).map(|m| m.rooms.len()).sum()
    }
    pub fn portal_count(&self) -> usize {
        self.mlo_archetypes().filter_map(|a| a.mlo.as_ref()).map(|m| m.portals.len()).sum()
    }
    pub fn entity_count(&self) -> usize {
        self.mlo_archetypes().filter_map(|a| a.mlo.as_ref()).map(|m| m.entities.len()).sum()
    }
}

fn diag(code: &'static str, message: impl Into<String>) -> Diagnostic {
    Diagnostic::new(code, message)
}

macro_rules! read_or {
    ($meta:expr, $inst:expr, $method:ident, $field:literal, $default:expr, $diags:expr) => {
        match $meta.$method($inst, $field) {
            Ok(v) => v,
            Err(d) => {
                $diags.push(d);
                $default
            }
        }
    };
}

fn decode_room(meta: &MetaFile, inst: &MetaInstance, index: usize, diags: &mut Vec<Diagnostic>) -> YtypRoom {
    YtypRoom {
        index,
        name: match meta.read_string(inst, "name") {
            Ok(n) => n,
            Err(d) => {
                diags.push(d);
                None
            }
        },
        bb_min: read_or!(meta, inst, read_vec3, "bbMin", [0.0; 3], diags),
        bb_max: read_or!(meta, inst, read_vec3, "bbMax", [0.0; 3], diags),
        blend: read_or!(meta, inst, read_f32, "blend", 0.0, diags),
        timecycle_hash: read_or!(meta, inst, read_u32, "timecycleName", 0, diags),
        secondary_timecycle_hash: read_or!(meta, inst, read_u32, "secondaryTimecycleName", 0, diags),
        flags: read_or!(meta, inst, read_u32, "flags", 0, diags),
        portal_count: read_or!(meta, inst, read_u32, "portalCount", 0, diags),
        floor_id: read_or!(meta, inst, read_i32, "floorId", 0, diags),
        exterior_visibility_depth: read_or!(meta, inst, read_i32, "exteriorVisibiltyDepth", 0, diags),
        attached_objects: match meta.i32_array_field(inst, "attachedObjects") {
            Ok(v) => v,
            Err(d) => {
                diags.push(d);
                Vec::new()
            }
        },
    }
}

fn decode_portal(meta: &MetaFile, inst: &MetaInstance, index: usize, diags: &mut Vec<Diagnostic>) -> YtypPortal {
    YtypPortal {
        index,
        room_from: read_or!(meta, inst, read_u32, "roomFrom", u32::MAX, diags) as i32,
        room_to: read_or!(meta, inst, read_u32, "roomTo", u32::MAX, diags) as i32,
        flags: read_or!(meta, inst, read_u32, "flags", 0, diags),
        mirror_priority: read_or!(meta, inst, read_u32, "mirrorPriority", 0, diags),
        opacity: read_or!(meta, inst, read_u32, "opacity", 0, diags),
        audio_occlusion: read_or!(meta, inst, read_u32, "audioOcclusion", 0, diags),
        corners: match meta.vec3_array_field(inst, "corners") {
            Ok(v) => v,
            Err(d) => {
                diags.push(d);
                Vec::new()
            }
        },
        attached_objects: match meta.i32_array_field(inst, "attachedObjects") {
            Ok(v) => v,
            Err(d) => {
                diags.push(d);
                Vec::new()
            }
        },
    }
}

fn decode_mlo(meta: &MetaFile, inst: &MetaInstance, diags: &mut Vec<Diagnostic>) -> YtypMlo {
    let entities = match meta.pointer_array_field(inst, "entities") {
        Ok(list) => list
            .iter()
            .enumerate()
            .map(|(i, e)| decode_entity(meta, e, i, diags))
            .collect(),
        Err(d) => {
            diags.push(d);
            Vec::new()
        }
    };
    let rooms = match meta.struct_array_field(inst, "rooms") {
        Ok(list) => list.iter().enumerate().map(|(i, r)| decode_room(meta, r, i, diags)).collect(),
        Err(d) => {
            diags.push(d);
            Vec::new()
        }
    };
    let portals = match meta.struct_array_field(inst, "portals") {
        Ok(list) => list.iter().enumerate().map(|(i, p)| decode_portal(meta, p, i, diags)).collect(),
        Err(d) => {
            diags.push(d);
            Vec::new()
        }
    };
    let entity_sets = match meta.struct_array_field(inst, "entitySets") {
        Ok(list) => list
            .iter()
            .map(|s| YtypEntitySet {
                name_hash: read_or!(meta, s, read_u32, "name", 0, diags),
                locations: match meta.i32_array_field(s, "locations") {
                    Ok(v) => v,
                    Err(d) => {
                        diags.push(d);
                        Vec::new()
                    }
                },
                entities: match meta.pointer_array_field(s, "entities") {
                    Ok(list) => list
                        .iter()
                        .enumerate()
                        .map(|(i, e)| decode_entity(meta, e, i, diags))
                        .collect(),
                    Err(d) => {
                        diags.push(d);
                        Vec::new()
                    }
                },
            })
            .collect(),
        Err(d) => {
            if d.code != "meta_field_missing" {
                diags.push(d);
            }
            Vec::new()
        }
    };
    let timecycle_modifiers = match meta.struct_array_field(inst, "timecycleModifiers") {
        Ok(list) => list
            .iter()
            .map(|t| YtypTimecycleModifier {
                name_hash: read_or!(meta, t, read_u32, "name", 0, diags),
                sphere: read_or!(meta, t, read_vec4, "sphere", [0.0; 4], diags),
                percentage: read_or!(meta, t, read_f32, "percentage", 0.0, diags),
                range: read_or!(meta, t, read_f32, "range", 0.0, diags),
                start_hour: read_or!(meta, t, read_i32, "startHour", 0, diags),
                end_hour: read_or!(meta, t, read_i32, "endHour", 0, diags),
            })
            .collect(),
        Err(d) => {
            // Absent in the bengkel entry table (older struct
            // revision); empty, not an error.
            if d.code != "meta_field_missing" {
                diags.push(d);
            }
            Vec::new()
        }
    };
    YtypMlo {
        mlo_flags: read_or!(meta, inst, read_u32, "mloFlags", 0, diags),
        entities,
        rooms,
        portals,
        entity_sets,
        timecycle_modifiers,
    }
}

fn decode_archetype(meta: &MetaFile, inst: &MetaInstance, diags: &mut Vec<Diagnostic>) -> YtypArchetype {
    let archetype_type = super::metabin::known_meta_name(inst.struct_hash)
        .map(|s| s.to_string())
        .unwrap_or_else(|| hash_label(inst.struct_hash));
    let name_hash = read_or!(meta, inst, read_u32, "name", 0, diags);
    let (asset_type, asset_type_name) = match meta.read_enum(inst, "assetType") {
        Ok(v) => v,
        Err(d) => {
            diags.push(d);
            (0, None)
        }
    };
    let extensions = match meta.pointer_array_field(inst, "extensions") {
        Ok(list) => list.iter().map(|e| super::metabin::decode_extension(meta, e)).collect(),
        Err(d) => {
            diags.push(d);
            Vec::new()
        }
    };
    let mlo = if inst.struct_hash == meta_hash("CMloArchetypeDef") {
        Some(decode_mlo(meta, inst, diags))
    } else {
        None
    };
    YtypArchetype {
        archetype_type,
        name_hash,
        name: meta.resolve_asset_name(name_hash, &[]),
        lod_dist: read_or!(meta, inst, read_f32, "lodDist", 0.0, diags),
        flags: read_or!(meta, inst, read_u32, "flags", 0, diags),
        special_attribute: read_or!(meta, inst, read_u32, "specialAttribute", 0, diags),
        bb_min: read_or!(meta, inst, read_vec3, "bbMin", [0.0; 3], diags),
        bb_max: read_or!(meta, inst, read_vec3, "bbMax", [0.0; 3], diags),
        bs_centre: read_or!(meta, inst, read_vec3, "bsCentre", [0.0; 3], diags),
        bs_radius: read_or!(meta, inst, read_f32, "bsRadius", 0.0, diags),
        hd_texture_dist: read_or!(meta, inst, read_f32, "hdTextureDist", 0.0, diags),
        texture_dictionary_hash: read_or!(meta, inst, read_u32, "textureDictionary", 0, diags),
        clip_dictionary_hash: read_or!(meta, inst, read_u32, "clipDictionary", 0, diags),
        drawable_dictionary_hash: read_or!(meta, inst, read_u32, "drawableDictionary", 0, diags),
        physics_dictionary_hash: read_or!(meta, inst, read_u32, "physicsDictionary", 0, diags),
        asset_type,
        asset_type_name,
        asset_name_hash: read_or!(meta, inst, read_u32, "assetName", 0, diags),
        time_flags: if inst.struct_hash == meta_hash("CTimeArchetypeDef") {
            Some(read_or!(meta, inst, read_u32, "timeFlags", 0, diags))
        } else {
            None
        },
        extensions,
        mlo,
    }
}

/// Internal-consistency validation. Diagnostics only; source data
/// is never mutated or dropped.
fn validate_ytyp(out: &mut YtypBinary) {
    let mut diags = Vec::new();
    let mut seen_hashes: Vec<u32> = Vec::new();
    for arch in &out.archetypes {
        if arch.name_hash == 0 {
            diags.push(diag("ytyp_archetype_name_hash_zero", "archetype name hash is 0"));
        } else if seen_hashes.contains(&arch.name_hash) {
            diags.push(diag(
                "ytyp_archetype_duplicate_hash",
                format!("duplicate archetype name hash 0x{:08x}", arch.name_hash),
            ));
        } else {
            seen_hashes.push(arch.name_hash);
        }
        if !arch.bb_min.iter().chain(arch.bb_max.iter()).all(|v| v.is_finite()) {
            diags.push(diag(
                "ytyp_archetype_bounds_nonfinite",
                format!("archetype 0x{:08x} bounds contain NaN/Inf", arch.name_hash),
            ));
        }
    }
    for arch in &out.archetypes {
        let Some(mlo) = &arch.mlo else { continue };
        let label = arch.name.clone().unwrap_or_else(|| hash_label(arch.name_hash));
        // Portal room references + room portalCount agreement.
        for portal in &mlo.portals {
            for (field, room) in [("roomFrom", portal.room_from), ("roomTo", portal.room_to)] {
                if room < 0 || room as usize >= mlo.rooms.len() {
                    diags.push(diag(
                        "ytyp_portal_room_invalid",
                        format!(
                            "{label} portal {} {field} {room} outside {} rooms",
                            portal.index,
                            mlo.rooms.len()
                        ),
                    ));
                }
            }
            if portal.room_from == portal.room_to {
                diags.push(diag(
                    "ytyp_portal_same_room",
                    format!("{label} portal {} connects room {} to itself", portal.index, portal.room_from),
                ));
            }
            if portal.corners.len() != 4 {
                diags.push(diag(
                    "ytyp_portal_corners",
                    format!("{label} portal {} has {} corners, expected 4", portal.index, portal.corners.len()),
                ));
            }
            if !portal.corners.iter().flatten().all(|v| v.is_finite()) {
                diags.push(diag(
                    "ytyp_portal_corners_nonfinite",
                    format!("{label} portal {} corners contain NaN/Inf", portal.index),
                ));
            }
        }
        for room in &mlo.rooms {
            let actual = mlo
                .portals
                .iter()
                .filter(|p| p.room_from == room.index as i32 || p.room_to == room.index as i32)
                .count() as u32;
            if room.portal_count != actual {
                diags.push(diag(
                    "ytyp_room_portal_count_mismatch",
                    format!(
                        "{label} room {} ({}) portalCount {} but {actual} portals reference it",
                        room.index,
                        room.name.as_deref().unwrap_or("unnamed"),
                        room.portal_count
                    ),
                ));
            }
            if (0..3).any(|i| room.bb_min[i] > room.bb_max[i]) {
                diags.push(diag(
                    "ytyp_room_bounds_invalid",
                    format!("{label} room {} bbMin exceeds bbMax", room.index),
                ));
            }
        }
        // Attached-object membership: range + duplicates across
        // rooms and portals (source-declared only).
        let mut claimed: Vec<(i32, String)> = Vec::new();
        let mut check_attached = |attached: &[i32], owner: String, diags: &mut Vec<Diagnostic>| {
            for &ei in attached {
                if ei < 0 || ei as usize >= mlo.entities.len() {
                    diags.push(diag(
                        "ytyp_attached_object_invalid",
                        format!("{label} {owner} attachedObject {ei} outside {} entities", mlo.entities.len()),
                    ));
                } else if let Some((_, prev)) = claimed.iter().find(|(c, _)| *c == ei) {
                    diags.push(diag(
                        "ytyp_attached_object_duplicate",
                        format!("{label} entity {ei} attached to both {prev} and {owner}"),
                    ));
                } else {
                    claimed.push((ei, owner.clone()));
                }
            }
        };
        for room in &mlo.rooms {
            check_attached(&room.attached_objects, format!("room {}", room.index), &mut diags);
        }
        for portal in &mlo.portals {
            check_attached(&portal.attached_objects, format!("portal {}", portal.index), &mut diags);
        }
        let unattached = mlo.entities.len() - claimed.len().min(mlo.entities.len());
        if unattached > 0 {
            diags.push(diag(
                "ytyp_entities_unattached",
                format!(
                    "{label}: {unattached} of {} entities are in no room/portal attachedObjects list; membership left unassigned, not guessed",
                    mlo.entities.len()
                ),
            ));
        }
        for entity in &mlo.entities {
            validate_entity_transform(entity, &mut diags);
            if entity.archetype_hash != 0 && !seen_hashes.contains(&entity.archetype_hash) {
                diags.push(diag(
                    "ytyp_entity_archetype_external",
                    format!(
                        "{label} entity {} archetype hash 0x{:08x} is not defined in this YTYP (external archetype)",
                        entity.index, entity.archetype_hash
                    ),
                ));
            }
        }
        for set in &mlo.entity_sets {
            for &loc in &set.locations {
                if loc < 0 || loc as usize >= mlo.entities.len() {
                    diags.push(diag(
                        "ytyp_entity_set_location_invalid",
                        format!(
                            "{label} entity set 0x{:08x} location {loc} outside {} entities",
                            set.name_hash,
                            mlo.entities.len()
                        ),
                    ));
                }
            }
        }
    }
    out.diagnostics.extend(diags);
}

/// Parse a binary YTYP payload in detail.
pub fn parse_ytyp_binary_detailed(name: &str, data: &[u8]) -> YtypBinary {
    let meta = MetaFile::parse(name, data, "YTYP");
    let mut out = YtypBinary {
        version: meta.version,
        system_bytes: meta.system.len(),
        graphics_bytes: meta.graphics_bytes,
        name_hash: 0,
        name: None,
        archetypes: Vec::new(),
        dependency_hashes: Vec::new(),
        composite_entity_types_count: 0,
        extensions_count: 0,
        structure_count: meta.structs.len(),
        enum_count: meta.enums.len(),
        block_count: meta.blocks.len(),
        name_strings: meta.name_strings.clone(),
        diagnostics: meta.diagnostics.clone(),
    };
    let root = match meta.root_instance("CMapTypes") {
        Ok(r) => r,
        Err(d) => {
            out.diagnostics.push(d);
            return out;
        }
    };
    out.name_hash = read_or!(meta, &root, read_u32, "name", 0, out.diagnostics);
    out.name = meta.resolve_asset_name(out.name_hash, &[]);
    out.dependency_hashes = match meta.u32_array_field(&root, "dependencies") {
        Ok(v) => v,
        Err(d) => {
            out.diagnostics.push(d);
            Vec::new()
        }
    };
    out.composite_entity_types_count = match meta.array_count_field(&root, "compositeEntityTypes") {
        Ok(v) => v,
        Err(d) => {
            out.diagnostics.push(d);
            0
        }
    };
    out.extensions_count = match meta.array_count_field(&root, "extensions") {
        Ok(v) => v,
        Err(d) => {
            out.diagnostics.push(d);
            0
        }
    };
    match meta.pointer_array_field(&root, "archetypes") {
        Ok(list) => {
            for inst in &list {
                let arch = decode_archetype(&meta, inst, &mut out.diagnostics);
                out.archetypes.push(arch);
            }
        }
        Err(d) => out.diagnostics.push(d),
    }
    validate_ytyp(&mut out);
    out
}

/// Cross-check every archetype/dictionary/entity hash in the file
/// against known asset names (YDR/YTD/YBN stems from the same
/// library). Resolution is by joaat equality only.
pub fn cross_check_ytyp_hashes(detailed: &YtypBinary, known_names: &[&str]) -> Vec<HashResolution> {
    let mut pairs: Vec<(u32, &str)> = Vec::new();
    for arch in &detailed.archetypes {
        pairs.push((arch.name_hash, "archetype"));
        pairs.push((arch.texture_dictionary_hash, "texture_dictionary"));
        pairs.push((arch.clip_dictionary_hash, "clip_dictionary"));
        pairs.push((arch.drawable_dictionary_hash, "drawable_dictionary"));
        pairs.push((arch.physics_dictionary_hash, "physics_dictionary"));
        pairs.push((arch.asset_name_hash, "asset_name"));
        if let Some(mlo) = &arch.mlo {
            for entity in &mlo.entities {
                pairs.push((entity.archetype_hash, "mlo_entity_archetype"));
            }
        }
    }
    // Embedded name-table resolutions count as proven names too.
    let mut known: Vec<&str> = known_names.to_vec();
    known.extend(detailed.name_strings.iter().map(|s| s.as_str()));
    cross_check_hashes(&pairs, &known)
}

fn meta_entity_to_mlo(entity: &MetaEntity, room_index: Option<usize>, portal_index: Option<usize>) -> MloEntity {
    MloEntity {
        index: entity.index,
        entity_type: entity.entity_type.clone(),
        archetype_name: None,
        archetype_hash: Some(entity.archetype_hash),
        position: Some(entity.position),
        rotation: Some(entity.rotation),
        scale_xy: Some(entity.scale_xy),
        scale_z: Some(entity.scale_z),
        parent_index: Some(entity.parent_index as i64),
        // Raw guid 0 is the unset value on the corpus; reporting
        // it as a real guid would fabricate duplicate-guid errors.
        guid: (entity.guid_raw != 0).then_some(entity.guid_raw as u64),
        lod_dist: Some(entity.lod_dist),
        room_index,
        portal_index,
        door: entity.extensions.iter().find_map(|e| {
            e.door.as_ref().map(|d| DoorExtension {
                enable_limit_angle: d.enable_limit_angle,
                starts_locked: d.starts_locked,
                can_break: d.can_break,
                limit_angle: d.limit_angle,
                door_target_ratio: d.door_target_ratio,
                audio_hash: d.audio_hash.map(|h| hash_label(h)),
            })
        }),
    }
}

/// Lift binary MLO archetypes into the Phase 15 model. Membership
/// comes only from room/portal attachedObjects.
pub fn ytyp_to_mlo_archetypes(detailed: &YtypBinary, provenance: &Provenance) -> Vec<MloArchetype> {
    let mut out = Vec::new();
    for arch in detailed.mlo_archetypes() {
        let mlo = arch.mlo.as_ref().expect("filtered");
        let mut room_of: Vec<Option<usize>> = vec![None; mlo.entities.len()];
        let mut portal_of: Vec<Option<usize>> = vec![None; mlo.entities.len()];
        for room in &mlo.rooms {
            for &ei in &room.attached_objects {
                if ei >= 0 && (ei as usize) < room_of.len() {
                    room_of[ei as usize] = Some(room.index);
                }
            }
        }
        for portal in &mlo.portals {
            for &ei in &portal.attached_objects {
                if ei >= 0 && (ei as usize) < portal_of.len() {
                    portal_of[ei as usize] = Some(portal.index);
                }
            }
        }
        let mut converted = MloArchetype {
            name: arch.name.clone().unwrap_or_else(|| hash_label(arch.name_hash)),
            name_hash: Some(arch.name_hash),
            texture_dictionary: None,
            texture_dictionary_hash: (arch.texture_dictionary_hash != 0)
                .then_some(arch.texture_dictionary_hash),
            drawable_dictionary: None,
            drawable_dictionary_hash: (arch.drawable_dictionary_hash != 0)
                .then_some(arch.drawable_dictionary_hash),
            physics_dictionary: None,
            physics_dictionary_hash: (arch.physics_dictionary_hash != 0)
                .then_some(arch.physics_dictionary_hash),
            asset_name: None,
            asset_name_hash: (arch.asset_name_hash != 0).then_some(arch.asset_name_hash),
            bb_min: Some(arch.bb_min),
            bb_max: Some(arch.bb_max),
            bs_centre: Some(arch.bs_centre),
            bs_radius: Some(arch.bs_radius),
            mlo_flags: Some(mlo.mlo_flags as i64),
            rooms: mlo
                .rooms
                .iter()
                .map(|r| MloRoom {
                    index: r.index,
                    name: r.name.clone(),
                    bb_min: Some(r.bb_min),
                    bb_max: Some(r.bb_max),
                    blend: Some(r.blend),
                    timecycle_name: None,
                    secondary_timecycle_name: None,
                    flags: Some(r.flags as i64),
                    portal_count: Some(r.portal_count as i64),
                    floor_id: Some(r.floor_id as i64),
                    exterior_visibility_depth: Some(r.exterior_visibility_depth as i64),
                    attached_objects: r.attached_objects.iter().map(|v| *v as i64).collect(),
                })
                .collect(),
            portals: mlo
                .portals
                .iter()
                .map(|p| MloPortal {
                    index: p.index,
                    room_from: Some(p.room_from as i64),
                    room_to: Some(p.room_to as i64),
                    flags: Some(p.flags as i64),
                    mirror_priority: Some(p.mirror_priority as i64),
                    opacity: Some(p.opacity as i64),
                    audio_occlusion: Some(p.audio_occlusion as i64),
                    corners: p.corners.clone(),
                    attached_objects: p.attached_objects.iter().map(|v| *v as i64).collect(),
                })
                .collect(),
            entities: mlo
                .entities
                .iter()
                .map(|e| meta_entity_to_mlo(e, room_of[e.index], portal_of[e.index]))
                .collect(),
            entity_sets: mlo
                .entity_sets
                .iter()
                .map(|s| MloEntitySet {
                    name: None,
                    name_hash: Some(s.name_hash),
                    locations: s.locations.iter().map(|v| *v as i64).collect(),
                    entity_count: s.entities.len(),
                })
                .collect(),
            timecycle_modifiers: mlo
                .timecycle_modifiers
                .iter()
                .map(|t| MloTimecycleModifier {
                    name: None,
                    sphere: Some(t.sphere),
                    percentage: Some(t.percentage),
                    range: Some(t.range),
                    start_hour: Some(t.start_hour as i64),
                    end_hour: Some(t.end_hour as i64),
                })
                .collect(),
            provenance: provenance.clone(),
            diagnostics: Vec::new(),
        };
        converted.diagnostics = validate_archetype(&converted);
        out.push(converted);
    }
    out
}

/// Deep-parse entry point: binary YTYP into the existing model.
pub fn parse_ytyp_binary(name: &str, data: &[u8]) -> DeepParse {
    let detailed = parse_ytyp_binary_detailed(name, data);
    let provenance = Provenance::file(name, data.len());
    if detailed.archetypes.is_empty() {
        return DeepParse {
            status: SupportStatus::HeaderOnly,
            resource: ParsedResource::Undecoded { label: name.to_string() },
            provenance,
            diagnostics: detailed.diagnostics,
        };
    }
    let mut diagnostics = detailed.diagnostics.clone();
    diagnostics.push(diag(
        "ytyp_binary_decoded",
        format!(
            "binary YTYP v{} meta decoded: {} archetypes ({} MLO, {} rooms, {} portals, {} MLO entities); names are hashes unless proven by the embedded name table",
            detailed.version,
            detailed.archetypes.len(),
            detailed.mlo_archetypes().count(),
            detailed.room_count(),
            detailed.portal_count(),
            detailed.entity_count(),
        ),
    ));
    DeepParse {
        status: SupportStatus::PartiallySupported,
        resource: ParsedResource::MapTypes(MapTypes {
            name: detailed.name.clone(),
            name_hash: Some(detailed.name_hash),
            archetypes: detailed
                .archetypes
                .iter()
                .map(|a| Archetype {
                    name: a.name.clone().unwrap_or_else(|| hash_label(a.name_hash)),
                    name_hash: Some(a.name_hash),
                    archetype_type: Some(a.archetype_type.clone()),
                    texture_dictionary: None,
                    texture_dictionary_hash: (a.texture_dictionary_hash != 0)
                        .then_some(a.texture_dictionary_hash),
                    drawable_dictionary: None,
                    drawable_dictionary_hash: (a.drawable_dictionary_hash != 0)
                        .then_some(a.drawable_dictionary_hash),
                    physics_dictionary: None,
                    physics_dictionary_hash: (a.physics_dictionary_hash != 0)
                        .then_some(a.physics_dictionary_hash),
                    asset_name: None,
                    asset_name_hash: (a.asset_name_hash != 0).then_some(a.asset_name_hash),
                    bounds: Bounds {
                        box_min: Some(a.bb_min),
                        box_max: Some(a.bb_max),
                        sphere_center: Some(a.bs_centre),
                        sphere_radius: Some(a.bs_radius),
                    },
                    mlo_rooms: a.mlo.as_ref().map(|m| m.rooms.len()).unwrap_or(0),
                    mlo_portals: a.mlo.as_ref().map(|m| m.portals.len()).unwrap_or(0),
                    mlo_entities: a.mlo.as_ref().map(|m| m.entities.len()).unwrap_or(0),
                })
                .collect(),
        }),
        provenance,
        diagnostics,
    }
}
