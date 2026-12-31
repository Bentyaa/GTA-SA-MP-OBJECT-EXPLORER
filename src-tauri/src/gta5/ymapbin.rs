//! Binary YMAP (CMapData) decoder, RSC7 v2 meta
//! (Phase 18 stage 3). Container layout: see `metabin`.
//!
//! Proven on 30 real YMAP files (bengkel 11 + ls_hills_house 19):
//! 1,686 entity placements decoded (1,685 CEntityDef + 1
//! CMloInstanceDef in bengkel `noyagarage.ymap`, archetype hash
//! matching the bengkel MLO archetype, position
//! (364.09, -1105.72, 28.46), numExitPortals stored as 0 even
//! though the interior has 5 limbo portals — reported as stored,
//! semantics unproven). Every entity transform is finite with a
//! unit quaternion on the corpus. Non-entity arrays are counted
//! and bounds-validated: boxOccluders 28 + occludeModels 10
//! (hei_dt1_occl_05), carGenerators 60 (hei_dt1_rd1_strm_5),
//! LODLightsSOA 1,316/1,320 per array, DistantLODLightsSOA
//! 1,316/1,320, physicsDictionaries hashes, block descriptor
//! strings (`CodeWalker`, export date; owner empty). OccludeModel
//! verts (type-89 byte array), grass/prop instance lists and
//! light-attribute internals are counted, not decoded.
//!
//! Entity archetype names are hashes; most belong to the base
//! game and do not resolve against the supplied library
//! (`cross_check_ymap_hashes` proves the ones that do, e.g.
//! ls_hills entities against its YTYP archetypes / YDR stems).
//! No YMAP XML ground-truth pair exists; field semantics rest on
//! the szio schema names hash-matching the entry tables plus
//! internal consistency (array bounds, enum values, transforms).

use super::metabin::{
    cross_check_hashes, decode_entity, meta_hash, validate_entity_transform, HashResolution,
    MetaEntity, MetaFile, MetaInstance,
};
use super::mlo::MloInstance;
use super::model::{DeepParse, MapData, MapEntity, ParsedResource, Vec3};
use super::{Diagnostic, Provenance, SupportStatus};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct YmapMloInstance {
    pub entity: MetaEntity,
    pub group_id: i32,
    pub floor_id: i32,
    pub default_entity_set_hashes: Vec<u32>,
    pub num_exit_portals: i32,
    pub mlo_inst_flags: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct YmapBlockDesc {
    pub version: u32,
    pub flags: u32,
    pub name: Option<String>,
    pub exported_by: Option<String>,
    pub owner: Option<String>,
    pub time: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct YmapBinary {
    pub version: u32,
    pub system_bytes: usize,
    pub graphics_bytes: usize,
    pub name_hash: u32,
    pub name: Option<String>,
    pub parent_hash: u32,
    pub flags: u32,
    pub content_flags: u32,
    pub streaming_extents_min: Vec3,
    pub streaming_extents_max: Vec3,
    pub entities_extents_min: Vec3,
    pub entities_extents_max: Vec3,
    pub entities: Vec<MetaEntity>,
    pub mlo_instances: Vec<YmapMloInstance>,
    pub container_lods_count: u32,
    /// BoxOccluder i16 fields as stored:
    /// [iCenterX, iCenterY, iCenterZ, iCosZ, iLength, iWidth,
    ///  iHeight, iSinZ]. Quantisation scale is unproven.
    pub box_occluders: Vec<[i16; 8]>,
    pub occlude_models_count: u32,
    pub physics_dictionary_hashes: Vec<u32>,
    pub prop_instance_lists_count: u32,
    pub grass_instance_lists_count: u32,
    pub time_cycle_modifiers_count: u32,
    pub car_generators_count: u32,
    /// Per-array counts of LODLightsSOA (8 arrays).
    pub lod_lights_counts: Vec<u32>,
    pub distant_lod_lights_count: u32,
    pub distant_num_street_lights: i32,
    pub distant_category: i32,
    pub block: Option<YmapBlockDesc>,
    pub structure_count: usize,
    pub enum_count: usize,
    pub block_count: usize,
    pub diagnostics: Vec<Diagnostic>,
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

fn count_or(meta: &MetaFile, inst: &MetaInstance, field: &str, diags: &mut Vec<Diagnostic>) -> u32 {
    match meta.array_count_field(inst, field) {
        Ok(v) => v,
        Err(d) => {
            diags.push(d);
            0
        }
    }
}

fn decode_box_occluders(
    meta: &MetaFile,
    root: &MetaInstance,
    diags: &mut Vec<Diagnostic>,
) -> Vec<[i16; 8]> {
    let list = match meta.struct_array_field(root, "boxOccluders") {
        Ok(v) => v,
        Err(d) => {
            // An absent BoxOccluder structure info with count 0 is
            // the normal case on entity-only maps; the array
            // header itself was still validated by array_count.
            if count_or(meta, root, "boxOccluders", &mut Vec::new()) > 0 {
                diags.push(d);
            }
            return Vec::new();
        }
    };
    let fields = [
        "iCenterX", "iCenterY", "iCenterZ", "iCosZ",
        "iLength", "iWidth", "iHeight", "iSinZ",
    ];
    let mut out = Vec::with_capacity(list.len());
    for inst in &list {
        let mut values = [0i16; 8];
        if let Some(info) = meta.struct_info(inst.struct_hash) {
            for (i, field) in fields.iter().enumerate() {
                if let Some(entry) = info.field(field) {
                    let at = inst.base + entry.offset as usize;
                    if entry.type_code == 18 && at + 2 <= meta.system.len() {
                        values[i] = i16::from_le_bytes([meta.system[at], meta.system[at + 1]]);
                    }
                }
            }
        }
        out.push(values);
    }
    out
}

/// Parse a binary YMAP payload in detail.
pub fn parse_ymap_binary_detailed(name: &str, data: &[u8]) -> YmapBinary {
    let meta = MetaFile::parse(name, data, "YMAP");
    let mut out = YmapBinary {
        version: meta.version,
        system_bytes: meta.system.len(),
        graphics_bytes: meta.graphics_bytes,
        name_hash: 0,
        name: None,
        parent_hash: 0,
        flags: 0,
        content_flags: 0,
        streaming_extents_min: [0.0; 3],
        streaming_extents_max: [0.0; 3],
        entities_extents_min: [0.0; 3],
        entities_extents_max: [0.0; 3],
        entities: Vec::new(),
        mlo_instances: Vec::new(),
        container_lods_count: 0,
        box_occluders: Vec::new(),
        occlude_models_count: 0,
        physics_dictionary_hashes: Vec::new(),
        prop_instance_lists_count: 0,
        grass_instance_lists_count: 0,
        time_cycle_modifiers_count: 0,
        car_generators_count: 0,
        lod_lights_counts: Vec::new(),
        distant_lod_lights_count: 0,
        distant_num_street_lights: 0,
        distant_category: 0,
        block: None,
        structure_count: meta.structs.len(),
        enum_count: meta.enums.len(),
        block_count: meta.blocks.len(),
        diagnostics: meta.diagnostics.clone(),
    };
    let root = match meta.root_instance("CMapData") {
        Ok(r) => r,
        Err(d) => {
            out.diagnostics.push(d);
            return out;
        }
    };
    out.name_hash = read_or!(meta, &root, read_u32, "name", 0, out.diagnostics);
    out.name = meta.resolve_asset_name(out.name_hash, &[]);
    out.parent_hash = read_or!(meta, &root, read_u32, "parent", 0, out.diagnostics);
    out.flags = read_or!(meta, &root, read_u32, "flags", 0, out.diagnostics);
    out.content_flags = read_or!(meta, &root, read_u32, "contentFlags", 0, out.diagnostics);
    out.streaming_extents_min = read_or!(meta, &root, read_vec3, "streamingExtentsMin", [0.0; 3], out.diagnostics);
    out.streaming_extents_max = read_or!(meta, &root, read_vec3, "streamingExtentsMax", [0.0; 3], out.diagnostics);
    out.entities_extents_min = read_or!(meta, &root, read_vec3, "entitiesExtentsMin", [0.0; 3], out.diagnostics);
    out.entities_extents_max = read_or!(meta, &root, read_vec3, "entitiesExtentsMax", [0.0; 3], out.diagnostics);

    // Entities (pointer array; type proven by target block key).
    match meta.pointer_array_field(&root, "entities") {
        Ok(list) => {
            for (i, inst) in list.iter().enumerate() {
                let entity = decode_entity(&meta, inst, i, &mut out.diagnostics);
                if inst.struct_hash == meta_hash("CMloInstanceDef") {
                    out.mlo_instances.push(YmapMloInstance {
                        group_id: read_or!(meta, inst, read_i32, "groupId", 0, out.diagnostics),
                        floor_id: read_or!(meta, inst, read_i32, "floorId", 0, out.diagnostics),
                        default_entity_set_hashes: match meta.u32_array_field(inst, "defaultEntitySets") {
                            Ok(v) => v,
                            Err(d) => {
                                out.diagnostics.push(d);
                                Vec::new()
                            }
                        },
                        num_exit_portals: read_or!(meta, inst, read_i32, "numExitPortals", 0, out.diagnostics),
                        mlo_inst_flags: read_or!(meta, inst, read_i32, "MLOInstflags", 0, out.diagnostics),
                        entity: entity.clone(),
                    });
                }
                out.entities.push(entity);
            }
        }
        Err(d) => out.diagnostics.push(d),
    }

    out.container_lods_count = count_or(&meta, &root, "containerLods", &mut out.diagnostics);
    out.box_occluders = decode_box_occluders(&meta, &root, &mut out.diagnostics);
    out.occlude_models_count = count_or(&meta, &root, "occludeModels", &mut out.diagnostics);
    out.physics_dictionary_hashes = match meta.u32_array_field(&root, "physicsDictionaries") {
        Ok(v) => v,
        Err(d) => {
            out.diagnostics.push(d);
            Vec::new()
        }
    };
    out.time_cycle_modifiers_count = count_or(&meta, &root, "timeCycleModifiers", &mut out.diagnostics);
    out.car_generators_count = count_or(&meta, &root, "carGenerators", &mut out.diagnostics);

    // Instanced data (grass/prop lists counted, not decoded).
    match meta.struct_field(&root, "instancedData") {
        Ok(inst) => {
            out.prop_instance_lists_count = count_or(&meta, &inst, "PropInstanceList", &mut out.diagnostics);
            out.grass_instance_lists_count = count_or(&meta, &inst, "GrassInstanceList", &mut out.diagnostics);
        }
        Err(d) => out.diagnostics.push(d),
    }
    // LOD lights SOA arrays: counts must agree across arrays.
    match meta.struct_field(&root, "LODLightsSOA") {
        Ok(inst) => {
            for field in [
                "direction", "falloff", "falloffExponent", "timeAndStateFlags",
                "hash", "coneInnerAngle", "coneOuterAngleOrCapExt", "coronaIntensity",
            ] {
                out.lod_lights_counts.push(count_or(&meta, &inst, field, &mut out.diagnostics));
            }
            if out.lod_lights_counts.iter().any(|c| *c != out.lod_lights_counts[0]) {
                out.diagnostics.push(diag(
                    "ymap_lod_lights_count_mismatch",
                    format!("LODLightsSOA array counts disagree: {:?}", out.lod_lights_counts),
                ));
            }
        }
        Err(d) => out.diagnostics.push(d),
    }
    match meta.struct_field(&root, "DistantLODLightsSOA") {
        Ok(inst) => {
            let positions = count_or(&meta, &inst, "position", &mut out.diagnostics);
            let rgbi = count_or(&meta, &inst, "RGBI", &mut out.diagnostics);
            if positions != rgbi {
                out.diagnostics.push(diag(
                    "ymap_distant_lod_lights_count_mismatch",
                    format!("DistantLODLightsSOA position count {positions} != RGBI count {rgbi}"),
                ));
            }
            out.distant_lod_lights_count = positions;
            // numStreetLights/category are u16 (type 19) in the
            // entry table; read them at their proven offsets.
            if let Some(info) = meta.struct_info(inst.struct_hash) {
                for (field, slot) in [
                    ("numStreetLights", &mut out.distant_num_street_lights),
                    ("category", &mut out.distant_category),
                ] {
                    if let Some(entry) = info.field(field) {
                        let at = inst.base + entry.offset as usize;
                        if entry.type_code == 19 && at + 2 <= meta.system.len() {
                            *slot = u16::from_le_bytes([meta.system[at], meta.system[at + 1]]) as i32;
                        }
                    }
                }
            }
        }
        Err(d) => out.diagnostics.push(d),
    }
    // Block descriptor strings.
    match meta.struct_field(&root, "block") {
        Ok(inst) => {
            let read_string = |field: &str, diags: &mut Vec<Diagnostic>| match meta.read_string(&inst, field) {
                Ok(v) => v,
                Err(d) => {
                    diags.push(d);
                    None
                }
            };
            out.block = Some(YmapBlockDesc {
                version: read_or!(meta, &inst, read_u32, "version", 0, out.diagnostics),
                flags: read_or!(meta, &inst, read_u32, "flags", 0, out.diagnostics),
                name: read_string("name", &mut out.diagnostics),
                exported_by: read_string("exportedBy", &mut out.diagnostics),
                owner: read_string("owner", &mut out.diagnostics),
                time: read_string("time", &mut out.diagnostics),
            });
        }
        Err(d) => out.diagnostics.push(d),
    }

    validate_ymap(&mut out);
    out
}

/// Internal-consistency validation. Diagnostics only.
fn validate_ymap(out: &mut YmapBinary) {
    let mut diags = Vec::new();
    let mut seen_guids: Vec<u32> = Vec::new();
    let mut duplicate_guids = 0usize;
    let mut external_parents = 0usize;
    for entity in &out.entities {
        validate_entity_transform(entity, &mut diags);
        // parentIndex is NOT a local entity index: real files
        // carry values beyond the local entity count
        // (hei_dt1_rd1_critical_1: up to 600 with 276 entities)
        // and self-references (hei_dt1_25_strm_0 entities 3, 4).
        // It presumably indexes the parent map's entities; that
        // target is unproven here, so only parentIndex < -1 is
        // invalid and external references are aggregated.
        if entity.parent_index < -1 {
            diags.push(diag(
                "ymap_entity_parent_invalid",
                format!("entity {} parentIndex {}", entity.index, entity.parent_index),
            ));
        } else if entity.parent_index >= out.entities.len() as i32 {
            external_parents += 1;
        }
        if entity.guid_raw != 0 {
            if seen_guids.contains(&entity.guid_raw) {
                // Duplicate nonzero GUIDs occur in real files
                // (hei_dt1_25_strm_0); aggregate, do not spam.
                duplicate_guids += 1;
            } else {
                seen_guids.push(entity.guid_raw);
            }
        }
        if entity.lod_level_name.is_none() && !out.entities.is_empty() {
            // Only meaningful when the file carries the enum table;
            // decode_entity already left the name empty then.
            diags.push(diag(
                "ymap_entity_lod_level_unknown",
                format!("entity {} lodLevel {} has no proven enum name", entity.index, entity.lod_level),
            ));
        }
    }
    if external_parents > 0 {
        diags.push(diag(
            "ymap_entity_parent_external",
            format!("{external_parents} entities have parentIndex beyond the local entity count (parent-map reference, target unproven; stored as-is)"),
        ));
    }
    if duplicate_guids > 0 {
        diags.push(diag(
            "ymap_entity_duplicate_guid",
            format!("{duplicate_guids} entities duplicate an earlier nonzero guid (observed in real files; stored as-is)"),
        ));
    }
    for inst in &out.mlo_instances {
        if inst.num_exit_portals < 0 {
            diags.push(diag(
                "ymap_mlo_num_exit_portals_negative",
                format!("MLO instance entity {} numExitPortals {}", inst.entity.index, inst.num_exit_portals),
            ));
        }
    }
    // Aggregate the lod-level diagnostic: one per file is enough
    // signal when the enum table is absent.
    let mut lod_unknown = 0usize;
    diags.retain(|d| {
        if d.code == "ymap_entity_lod_level_unknown" {
            lod_unknown += 1;
            lod_unknown == 1
        } else {
            true
        }
    });
    if lod_unknown > 1 {
        diags.push(diag(
            "ymap_entity_lod_level_unknown",
            format!("{lod_unknown} entities have a lodLevel without a proven enum name in this file"),
        ));
    }
    out.diagnostics.extend(diags);
}

/// Cross-check entity/parent/physics hashes against known asset
/// names (YTYP archetype names, YDR/YTD/YBN stems).
pub fn cross_check_ymap_hashes(detailed: &YmapBinary, known_names: &[&str]) -> Vec<HashResolution> {
    let mut pairs: Vec<(u32, &str)> = vec![
        (detailed.name_hash, "map_name"),
        (detailed.parent_hash, "parent"),
    ];
    for entity in &detailed.entities {
        pairs.push((entity.archetype_hash, "entity_archetype"));
    }
    for hash in &detailed.physics_dictionary_hashes {
        pairs.push((*hash, "physics_dictionary"));
    }
    cross_check_hashes(&pairs, known_names)
}

/// Lift MLO instances into the Phase 15 model.
pub fn ymap_to_mlo_instances(detailed: &YmapBinary, provenance: &Provenance) -> Vec<MloInstance> {
    detailed
        .mlo_instances
        .iter()
        .map(|inst| MloInstance {
            archetype_name: None,
            archetype_hash: Some(inst.entity.archetype_hash),
            position: Some(inst.entity.position),
            rotation: Some(inst.entity.rotation),
            scale_xy: Some(inst.entity.scale_xy),
            scale_z: Some(inst.entity.scale_z),
            guid: (inst.entity.guid_raw != 0).then_some(inst.entity.guid_raw as u64),
            group_id: Some(inst.group_id as i64),
            floor_id: Some(inst.floor_id as i64),
            default_entity_sets: Vec::new(),
            default_entity_set_hashes: inst.default_entity_set_hashes.clone(),
            num_exit_portals: Some(inst.num_exit_portals as i64),
            mlo_inst_flags: Some(inst.mlo_inst_flags as i64),
            provenance: provenance.clone(),
        })
        .collect()
}

/// Deep-parse entry point: binary YMAP into the existing model.
pub fn parse_ymap_binary(name: &str, data: &[u8]) -> DeepParse {
    let detailed = parse_ymap_binary_detailed(name, data);
    let provenance = Provenance::file(name, data.len());
    if detailed.name_hash == 0 && detailed.entities.is_empty() && detailed.block.is_none() {
        return DeepParse {
            status: SupportStatus::HeaderOnly,
            resource: ParsedResource::Undecoded { label: name.to_string() },
            provenance,
            diagnostics: detailed.diagnostics,
        };
    }
    let mut diagnostics = detailed.diagnostics.clone();
    diagnostics.push(diag(
        "ymap_binary_decoded",
        format!(
            "binary YMAP v{} meta decoded: {} entities ({} MLO instances), {} box occluders, {} occlude models, {} car generators, LOD lights {:?}, distant LOD lights {}; archetype names are hashes",
            detailed.version,
            detailed.entities.len(),
            detailed.mlo_instances.len(),
            detailed.box_occluders.len(),
            detailed.occlude_models_count,
            detailed.car_generators_count,
            detailed.lod_lights_counts.first().copied().unwrap_or(0),
            detailed.distant_lod_lights_count,
        ),
    ));
    DeepParse {
        status: SupportStatus::PartiallySupported,
        resource: ParsedResource::MapData(MapData {
            name: detailed.name.clone().or_else(|| {
                detailed.block.as_ref().and_then(|b| b.name.clone())
            }),
            name_hash: Some(detailed.name_hash),
            parent: None,
            parent_hash: (detailed.parent_hash != 0).then_some(detailed.parent_hash),
            entities: detailed
                .entities
                .iter()
                .map(|e| MapEntity {
                    entity_type: e.entity_type.clone(),
                    archetype_name: None,
                    archetype_hash: Some(e.archetype_hash),
                    flags: Some(e.flags),
                    position: Some(e.position),
                    rotation: Some(e.rotation),
                    scale_xy: Some(e.scale_xy),
                    scale_z: Some(e.scale_z),
                    parent_index: Some(e.parent_index as i64),
                    guid: (e.guid_raw != 0).then_some(e.guid_raw as u64),
                    lod_dist: Some(e.lod_dist),
                })
                .collect(),
            entities_extents_min: Some(detailed.entities_extents_min),
            entities_extents_max: Some(detailed.entities_extents_max),
            streaming_extents_min: Some(detailed.streaming_extents_min),
            streaming_extents_max: Some(detailed.streaming_extents_max),
        }),
        provenance,
        diagnostics,
    }
}
