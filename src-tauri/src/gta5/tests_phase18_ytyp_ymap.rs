//! Phase 18 stage 3 tests: binary YTYP/YMAP v2 meta decoders.
//! Synthetic fixtures are built byte-by-byte from the layout
//! proven on the bengkel/ls_hills corpora
//! (`validation/phase18/probe_ytyp_ymap.py`); real-corpus probes
//! are ignored and env-gated.

use super::metabin::{meta_hash, MetaFile};
use super::model::ParsedResource;
use super::rsc7bin::joaat;
use super::ymapbin::{
    cross_check_ymap_hashes, parse_ymap_binary, parse_ymap_binary_detailed,
};
use super::ytypbin::{
    cross_check_ytyp_hashes, parse_ytyp_binary, parse_ytyp_binary_detailed,
    ytyp_to_mlo_archetypes,
};
use super::{Provenance, SupportStatus};

// ------------------------------------------------------------ builder

fn deflate_stored(payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut chunks = payload.chunks(65_535).peekable();
    while let Some(chunk) = chunks.next() {
        out.push(if chunks.peek().is_none() { 1 } else { 0 });
        out.extend_from_slice(&(chunk.len() as u16).to_le_bytes());
        out.extend_from_slice(&(!(chunk.len() as u16)).to_le_bytes());
        out.extend_from_slice(chunk);
    }
    out
}

fn rsc7(version: u32, system: &[u8]) -> Vec<u8> {
    assert_eq!(system.len(), 8192);
    let mut data = Vec::new();
    data.extend_from_slice(b"RSC7");
    data.extend_from_slice(&version.to_le_bytes());
    data.extend_from_slice(&0x0800_0004u32.to_le_bytes()); // system 8192
    data.extend_from_slice(&0xb000_0000u32.to_le_bytes()); // graphics 0
    data.extend_from_slice(&deflate_stored(system));
    data
}

fn put_u32(sys: &mut [u8], off: usize, v: u32) {
    sys[off..off + 4].copy_from_slice(&v.to_le_bytes());
}
fn put_i32(sys: &mut [u8], off: usize, v: i32) {
    put_u32(sys, off, v as u32);
}
fn put_f32(sys: &mut [u8], off: usize, v: f32) {
    put_u32(sys, off, v.to_bits());
}
fn put_ptr(sys: &mut [u8], off: usize, target: usize) {
    put_u32(sys, off, 0x5000_0000 + target as u32);
}
fn put_vec3(sys: &mut [u8], off: usize, v: [f32; 3]) {
    for (i, c) in v.iter().enumerate() {
        put_f32(sys, off + i * 4, *c);
    }
}
/// Meta pointer slot: (offset << 12) | (block + 1).
fn put_meta_ptr(sys: &mut [u8], off: usize, block: usize, offset: usize) {
    put_u32(sys, off, ((offset as u32) << 12) | (block as u32 + 1));
    put_u32(sys, off + 4, 0);
}
fn put_array(sys: &mut [u8], off: usize, block: usize, offset: usize, count: u16) {
    if count == 0 {
        put_u32(sys, off, 0);
        put_u32(sys, off + 4, 0);
    } else {
        put_meta_ptr(sys, off, block, offset);
    }
    put_u32(sys, off + 8, (count as u32) | ((count as u32) << 16));
    put_u32(sys, off + 12, 0);
}

/// Entry spec: (field name or "" for pseudo, offset, type, ref_key, ref_hash)
type EntrySpec = (&'static str, u32, u8, u16, u32);
struct StructSpec {
    name: &'static str,
    length: u32,
    entries: Vec<EntrySpec>,
}

const ASSET_ENUM: u32 = 0x76ba_f7c7;
const LOD_ENUM: u32 = 0x4b5a_cc2f;
const PRI_ENUM: u32 = 0x26a6_0207;

fn entity_entries() -> Vec<EntrySpec> {
    vec![
        ("archetypeName", 8, 74, 0, 0),
        ("flags", 12, 21, 0, 0),
        ("guid", 16, 21, 0, 0),
        ("position", 32, 51, 0, 0),
        ("rotation", 48, 52, 0, 0),
        ("scaleXY", 64, 33, 0, 0),
        ("scaleZ", 68, 33, 0, 0),
        ("parentIndex", 72, 20, 0, 0),
        ("lodDist", 76, 33, 0, 0),
        ("childLodDist", 80, 33, 0, 0),
        ("lodLevel", 84, 98, 0, LOD_ENUM),
        ("numChildren", 88, 21, 0, 0),
        ("priorityLevel", 92, 98, 0, PRI_ENUM),
        ("", 0, 7, 0, 0),
        ("extensions", 96, 82, 13, 0),
        ("ambientOcclusionMultiplier", 112, 20, 0, 0),
        ("artificialAmbientOcclusion", 116, 20, 0, 0),
        ("tintValue", 120, 21, 0, 0),
    ]
}

fn archetype_entries() -> Vec<EntrySpec> {
    vec![
        ("lodDist", 8, 33, 0, 0),
        ("flags", 12, 21, 0, 0),
        ("specialAttribute", 16, 21, 0, 0),
        ("bbMin", 32, 51, 0, 0),
        ("bbMax", 48, 51, 0, 0),
        ("bsCentre", 64, 51, 0, 0),
        ("bsRadius", 80, 33, 0, 0),
        ("hdTextureDist", 84, 33, 0, 0),
        ("name", 88, 74, 0, 0),
        ("textureDictionary", 92, 74, 0, 0),
        ("clipDictionary", 96, 74, 0, 0),
        ("drawableDictionary", 100, 74, 0, 0),
        ("physicsDictionary", 104, 74, 0, 0),
        ("assetType", 108, 98, 0, ASSET_ENUM),
        ("assetName", 112, 74, 0, 0),
        ("", 0, 7, 0, 0),
        ("extensions", 120, 82, 15, 0),
    ]
}

fn ytyp_structs() -> Vec<StructSpec> {
    let mut mlo_entries = archetype_entries();
    mlo_entries.extend([
        ("mloFlags", 144, 21, 0, 0),
        ("", 0, 7, 0, 0),
        ("entities", 152, 82, 18, 0),
        ("", 0, 5, 0, meta_hash("CMloRoomDef")),
        ("rooms", 168, 82, 20, 0),
        ("", 0, 5, 0, meta_hash("CMloPortalDef")),
        ("portals", 184, 82, 22, 0),
        ("", 0, 5, 0, meta_hash("CMloEntitySet")),
        ("entitySets", 200, 82, 24, 0),
        ("", 0, 5, 0, meta_hash("CMloTimeCycleModifier")),
        ("timecycleModifiers", 216, 82, 26, 0),
    ]);
    vec![
        StructSpec {
            name: "CMapTypes",
            length: 80,
            entries: vec![
                ("", 0, 7, 0, 0),
                ("extensions", 8, 82, 0, 0),
                ("", 0, 7, 0, 0),
                ("archetypes", 24, 82, 2, 0),
                ("name", 40, 74, 0, 0),
                ("", 0, 74, 0, 0),
                ("dependencies", 48, 82, 5, 0),
                ("", 0, 5, 0, meta_hash("CCompositeEntityType")),
                ("compositeEntityTypes", 64, 82, 7, 0),
            ],
        },
        StructSpec { name: "CEntityDef", length: 128, entries: entity_entries() },
        StructSpec {
            name: "CMloRoomDef",
            length: 112,
            entries: vec![
                ("name", 8, 68, 0, 0),
                ("bbMin", 32, 51, 0, 0),
                ("bbMax", 48, 51, 0, 0),
                ("blend", 64, 33, 0, 0),
                ("timecycleName", 68, 74, 0, 0),
                ("secondaryTimecycleName", 72, 74, 0, 0),
                ("flags", 76, 21, 0, 0),
                ("portalCount", 80, 21, 0, 0),
                ("floorId", 84, 20, 0, 0),
                ("exteriorVisibiltyDepth", 88, 20, 0, 0),
                ("", 0, 20, 0, 0),
                ("attachedObjects", 96, 82, 10, 0),
            ],
        },
        StructSpec {
            name: "CMloPortalDef",
            length: 64,
            entries: vec![
                ("roomFrom", 8, 21, 0, 0),
                ("roomTo", 12, 21, 0, 0),
                ("flags", 16, 21, 0, 0),
                ("mirrorPriority", 20, 21, 0, 0),
                ("opacity", 24, 21, 0, 0),
                ("audioOcclusion", 28, 21, 0, 0),
                ("", 0, 51, 0, 0),
                ("corners", 32, 82, 6, 0),
                ("", 0, 20, 0, 0),
                ("attachedObjects", 48, 82, 8, 0),
            ],
        },
        StructSpec { name: "CBaseArchetypeDef", length: 144, entries: archetype_entries() },
        StructSpec { name: "CMloArchetypeDef", length: 240, entries: mlo_entries },
        StructSpec {
            name: "CMloEntitySet",
            length: 48,
            entries: vec![
                ("name", 8, 74, 0, 0),
                ("", 0, 20, 0, 0),
                ("locations", 16, 82, 1, 0),
                ("", 0, 7, 0, 0),
                ("entities", 32, 82, 3, 0),
            ],
        },
        StructSpec {
            name: "CMloTimeCycleModifier",
            length: 48,
            entries: vec![
                ("name", 8, 74, 0, 0),
                ("sphere", 16, 52, 0, 0),
                ("percentage", 32, 33, 0, 0),
                ("range", 36, 33, 0, 0),
                ("startHour", 40, 21, 0, 0),
                ("endHour", 44, 21, 0, 0),
            ],
        },
        StructSpec {
            name: "CExtensionDefDoor",
            length: 64,
            entries: vec![
                ("name", 8, 74, 0, 0),
                ("offsetPosition", 16, 51, 0, 0),
                ("enableLimitAngle", 32, 17, 0, 0),
                ("startsLocked", 33, 17, 0, 0),
                ("canBreak", 34, 17, 0, 0),
                ("limitAngle", 36, 33, 0, 0),
                ("doorTargetRatio", 40, 33, 0, 0),
                ("audioHash", 44, 74, 0, 0),
            ],
        },
    ]
}

fn ymap_structs() -> Vec<StructSpec> {
    let mut mlo_inst = entity_entries();
    mlo_inst.extend([
        ("groupId", 128, 20, 0, 0),
        ("floorId", 132, 20, 0, 0),
        ("", 0, 74, 0, 0),
        ("defaultEntitySets", 136, 82, 20, 0),
        ("numExitPortals", 152, 20, 0, 0),
        ("MLOInstflags", 156, 20, 0, 0),
    ]);
    let array_entries = |names: &[&'static str], start: u32, elem_type: u8| -> Vec<EntrySpec> {
        let mut out = Vec::new();
        for (i, name) in names.iter().enumerate() {
            out.push(("", 0, elem_type, 0, 0));
            out.push((*name, start + i as u32 * 16, 82, (i * 2) as u16, 0));
        }
        out
    };
    vec![
        StructSpec {
            name: "CMapData",
            length: 512,
            entries: vec![
                ("name", 8, 74, 0, 0),
                ("parent", 12, 74, 0, 0),
                ("flags", 16, 21, 0, 0),
                ("contentFlags", 20, 21, 0, 0),
                ("streamingExtentsMin", 32, 51, 0, 0),
                ("streamingExtentsMax", 48, 51, 0, 0),
                ("entitiesExtentsMin", 64, 51, 0, 0),
                ("entitiesExtentsMax", 80, 51, 0, 0),
                ("", 0, 7, 0, 0),
                ("entities", 96, 82, 8, 0),
                ("", 0, 5, 0, meta_hash("rage__fwContainerLodDef")),
                ("containerLods", 112, 82, 10, 0),
                ("", 0, 5, 0, meta_hash("BoxOccluder")),
                ("boxOccluders", 128, 82, 12, 0),
                ("", 0, 5, 0, meta_hash("OccludeModel")),
                ("occludeModels", 144, 82, 14, 0),
                ("", 0, 74, 0, 0),
                ("physicsDictionaries", 160, 82, 16, 0),
                ("instancedData", 176, 5, 0, 0xF14A_15BE),
                ("", 0, 5, 0, meta_hash("CTimeCycleModifier")),
                ("timeCycleModifiers", 224, 82, 19, 0),
                ("", 0, 5, 0, meta_hash("CCarGen")),
                ("carGenerators", 240, 82, 21, 0),
                ("LODLightsSOA", 256, 5, 0, 0x87AC_4538),
                ("DistantLODLightsSOA", 392, 5, 0, 0x7934_41F4),
                ("block", 440, 5, 0, meta_hash("CBlockDesc")),
            ],
        },
        StructSpec { name: "CEntityDef", length: 128, entries: entity_entries() },
        StructSpec { name: "CMloInstanceDef", length: 160, entries: mlo_inst },
        StructSpec {
            name: "CBlockDesc",
            length: 72,
            entries: vec![
                ("version", 0, 21, 0, 0),
                ("flags", 4, 21, 0, 0),
                ("name", 8, 68, 0, 0),
                ("exportedBy", 24, 68, 0, 0),
                ("owner", 40, 68, 0, 0),
                ("time", 56, 68, 0, 0),
            ],
        },
        // Instanced/LOD structs: hash names unproven in the real
        // files; synthetic names only need consistent hashes.
        StructSpec {
            name: "CInstancedMapData",
            length: 48,
            entries: vec![
                ("ImapLink", 8, 74, 0, 0),
                ("", 0, 5, 0, meta_hash("rage__fwPropInstanceListDef")),
                ("PropInstanceList", 16, 82, 1, 0),
                ("", 0, 5, 0, meta_hash("rage__fwGrassInstanceListDef")),
                ("GrassInstanceList", 32, 82, 3, 0),
            ],
        },
        StructSpec {
            name: "CLODLightsSOA",
            length: 136,
            entries: array_entries(
                &[
                    "direction", "falloff", "falloffExponent", "timeAndStateFlags",
                    "hash", "coneInnerAngle", "coneOuterAngleOrCapExt", "coronaIntensity",
                ],
                8,
                33,
            ),
        },
        StructSpec {
            name: "CDistantLODLightsSOA",
            length: 48,
            entries: vec![
                ("", 0, 5, 0, meta_hash("FloatXYZ")),
                ("position", 8, 82, 0, 0),
                ("", 0, 21, 0, 0),
                ("RGBI", 24, 82, 2, 0),
                ("numStreetLights", 40, 19, 0, 0),
                ("category", 42, 19, 0, 0),
            ],
        },
    ]
}

/// Assemble a meta system segment. Blocks are (key, byte length);
/// returns the segment and each block's base offset. Block data
/// starts zeroed; the caller fills instances afterwards.
fn build_meta(
    structs: &[StructSpec],
    enums: &[(u32, Vec<(&str, i32)>)],
    blocks: &[(u32, usize)],
) -> (Vec<u8>, Vec<usize>) {
    let mut sys = vec![0u8; 8192];
    // Layout: header 0x00, descriptor 0x70, struct infos 0x100,
    // entries, enum infos+values, block table, block data.
    let struct_infos = 0x100usize;
    let mut cursor = struct_infos + structs.len() * 0x20;
    let mut entry_bases = Vec::new();
    for s in structs {
        entry_bases.push(cursor);
        cursor += s.entries.len() * 16;
    }
    let enum_infos = cursor;
    cursor += enums.len() * 0x18;
    let mut enum_value_bases = Vec::new();
    for (_, values) in enums {
        enum_value_bases.push(cursor);
        cursor += values.len() * 8;
    }
    let block_table = cursor;
    cursor += blocks.len() * 16;
    cursor = (cursor + 15) & !15;
    let mut block_bases = Vec::new();
    for (_, len) in blocks {
        block_bases.push(cursor);
        cursor += (len + 15) & !15;
    }
    assert!(cursor <= 8192, "synthetic meta overflows: {cursor}");

    put_u32(&mut sys, 0x00, 0x405B_C808);
    put_u32(&mut sys, 0x04, 1);
    put_ptr(&mut sys, 0x08, 0x70);
    put_u32(&mut sys, 0x10, 0x5052_4430);
    put_u32(&mut sys, 0x14, 0x79);
    put_u32(&mut sys, 0x1C, 1);
    put_ptr(&mut sys, 0x20, struct_infos);
    if enums.is_empty() {
        put_u32(&mut sys, 0x28, 0);
    } else {
        put_ptr(&mut sys, 0x28, enum_infos);
    }
    put_ptr(&mut sys, 0x30, block_table);
    put_u32(&mut sys, 0x48, (structs.len() as u32) | ((enums.len() as u32) << 16));
    put_u32(&mut sys, 0x4C, blocks.len() as u32);
    put_u32(&mut sys, 0x70 + 8, 1); // descriptor word

    for (i, s) in structs.iter().enumerate() {
        let base = struct_infos + i * 0x20;
        put_u32(&mut sys, base, meta_hash(s.name));
        put_u32(&mut sys, base + 8, 0x300);
        put_ptr(&mut sys, base + 0x10, entry_bases[i]);
        put_u32(&mut sys, base + 0x18, s.length);
        put_u32(&mut sys, base + 0x1C, (s.entries.len() as u32) << 16);
        for (j, e) in s.entries.iter().enumerate() {
            let at = entry_bases[i] + j * 16;
            put_u32(&mut sys, at, if e.0.is_empty() { 0x100 } else { meta_hash(e.0) });
            put_u32(&mut sys, at + 4, e.1);
            put_u32(&mut sys, at + 8, (e.2 as u32) | ((e.3 as u32) << 16));
            put_u32(&mut sys, at + 12, e.4);
        }
    }
    for (i, (hash, values)) in enums.iter().enumerate() {
        let base = enum_infos + i * 0x18;
        put_u32(&mut sys, base, *hash);
        put_ptr(&mut sys, base + 8, enum_value_bases[i]);
        put_u32(&mut sys, base + 0x10, values.len() as u32);
        for (j, (name, value)) in values.iter().enumerate() {
            put_u32(&mut sys, enum_value_bases[i] + j * 8, meta_hash(name));
            put_i32(&mut sys, enum_value_bases[i] + j * 8 + 4, *value);
        }
    }
    for (i, (key, len)) in blocks.iter().enumerate() {
        let base = block_table + i * 16;
        put_u32(&mut sys, base, *key);
        put_u32(&mut sys, base + 4, *len as u32);
        put_ptr(&mut sys, base + 8, block_bases[i]);
    }
    (sys, block_bases)
}

fn standard_enums() -> Vec<(u32, Vec<(&'static str, i32)>)> {
    vec![
        (ASSET_ENUM, vec![
            ("ASSET_TYPE_UNINITIALIZED", 0),
            ("ASSET_TYPE_FRAGMENT", 1),
            ("ASSET_TYPE_DRAWABLE", 2),
            ("ASSET_TYPE_DRAWABLEDICTIONARY", 3),
            ("ASSET_TYPE_ASSETLESS", 4),
        ]),
        (LOD_ENUM, vec![
            ("LODTYPES_DEPTH_HD", 0),
            ("LODTYPES_DEPTH_LOD", 1),
            ("LODTYPES_DEPTH_ORPHANHD", 5),
        ]),
        (PRI_ENUM, vec![("PRI_REQUIRED", 0), ("PRI_OPTIONAL_LOW", 3)]),
    ]
}

fn write_entity(sys: &mut [u8], base: usize, archetype: &str, pos: [f32; 3]) {
    put_u32(sys, base + 8, joaat(archetype));
    put_u32(sys, base + 12, 32);
    put_vec3(sys, base + 32, pos);
    put_f32(sys, base + 48 + 12, 1.0); // rotation w
    put_f32(sys, base + 64, 1.0);
    put_f32(sys, base + 68, 1.0);
    put_i32(sys, base + 72, -1);
    put_f32(sys, base + 76, 100.0);
    put_i32(sys, base + 84, 5);
    put_i32(sys, base + 112, 255);
    put_i32(sys, base + 116, 255);
}

/// Synthetic YTYP: 1 MLO archetype (2 rooms, 1 portal, 2 entities,
/// entity 1 is a door with a door extension) + 1 base archetype.
/// Block order: 0 root, 1 pointers, 2 entities, 3 strings,
/// 4 ints, 5 rooms, 6 vec3 corners, 7 portals, 8 MLO arch,
/// 9 base arch, 10 door extension.
fn synthetic_ytyp_system() -> (Vec<u8>, Vec<usize>) {
    let blocks: Vec<(u32, usize)> = vec![
        (meta_hash("CMapTypes"), 80),
        (7, 8 * 8),
        (meta_hash("CEntityDef"), 128 * 2),
        (16, 32),
        (20, 16),
        (meta_hash("CMloRoomDef"), 112 * 2),
        (51, 16 * 4),
        (meta_hash("CMloPortalDef"), 64),
        (meta_hash("CMloArchetypeDef"), 240),
        (meta_hash("CBaseArchetypeDef"), 144),
        (meta_hash("CExtensionDefDoor"), 64),
    ];
    let (mut sys, bases) = build_meta(&ytyp_structs(), &standard_enums(), &blocks);
    // Pointer block: [0..2) archetype ptrs, [2..4) entity ptrs,
    // [4] door extension ptr.
    put_meta_ptr(&mut sys, bases[1], 8, 0);
    put_meta_ptr(&mut sys, bases[1] + 8, 9, 0);
    put_meta_ptr(&mut sys, bases[1] + 16, 2, 0);
    put_meta_ptr(&mut sys, bases[1] + 24, 2, 128);
    put_meta_ptr(&mut sys, bases[1] + 32, 10, 0);
    // Strings: "limbo\0Room1\0" at 0,6.
    sys[bases[3]..bases[3] + 12].copy_from_slice(b"limbo\0Room1\0");
    // Ints: room0 attached [0], room1 attached [], portal [1].
    put_i32(&mut sys, bases[4], 0);
    put_i32(&mut sys, bases[4] + 4, 1);
    // Root CMapTypes.
    put_array(&mut sys, bases[0] + 24, 1, 0, 2);
    put_u32(&mut sys, bases[0] + 40, joaat("test_types"));
    // Entities.
    write_entity(&mut sys, bases[2], "shell_prop", [0.0, 0.0, 0.0]);
    write_entity(&mut sys, bases[2] + 128, "door_prop", [1.0, 2.0, 0.0]);
    put_array(&mut sys, bases[2] + 128 + 96, 1, 32, 1); // door ext
    // Door extension instance.
    sys[bases[10] + 32] = 1; // enableLimitAngle
    sys[bases[10] + 33] = 1; // startsLocked
    put_f32(&mut sys, bases[10] + 36, 1.5);
    // Rooms.
    for (i, (name_off, name_len, portal_count)) in [(0usize, 5u16, 1u32), (6, 5, 1)].iter().enumerate() {
        let base = bases[5] + i * 112;
        put_array(&mut sys, base + 8, 3, *name_off, *name_len);
        put_vec3(&mut sys, base + 32, [-5.0, -5.0, 0.0]);
        put_vec3(&mut sys, base + 48, [5.0, 5.0, 3.0]);
        put_f32(&mut sys, base + 64, 1.0);
        put_u32(&mut sys, base + 80, *portal_count);
        put_i32(&mut sys, base + 88, -1);
    }
    put_array(&mut sys, bases[5] + 96, 4, 0, 1); // room0 attached [0]
    // Portal corners + portal.
    for (i, corner) in [[1.0, 0.0, 0.0], [1.0, 0.0, 2.0], [2.0, 0.0, 2.0], [2.0, 0.0, 0.0]].iter().enumerate() {
        put_vec3(&mut sys, bases[6] + i * 16, *corner);
    }
    put_u32(&mut sys, bases[7] + 8, 1); // roomFrom
    put_u32(&mut sys, bases[7] + 12, 0); // roomTo
    put_array(&mut sys, bases[7] + 32, 6, 0, 4);
    put_array(&mut sys, bases[7] + 48, 4, 4, 1); // attached [1]
    // MLO archetype.
    put_f32(&mut sys, bases[8] + 8, 200.0);
    put_u32(&mut sys, bases[8] + 88, joaat("test_interior"));
    put_u32(&mut sys, bases[8] + 104, joaat("test_interior"));
    put_i32(&mut sys, bases[8] + 108, 4);
    put_u32(&mut sys, bases[8] + 112, joaat("test_interior"));
    put_array(&mut sys, bases[8] + 152, 1, 16, 2);
    put_array(&mut sys, bases[8] + 168, 5, 0, 2);
    put_array(&mut sys, bases[8] + 184, 7, 0, 1);
    // Base archetype.
    put_u32(&mut sys, bases[9] + 88, joaat("shell_prop"));
    put_u32(&mut sys, bases[9] + 92, joaat("test_txd"));
    put_i32(&mut sys, bases[9] + 108, 2);
    put_u32(&mut sys, bases[9] + 112, joaat("shell_prop"));
    (sys, bases)
}

fn synthetic_ytyp() -> Vec<u8> {
    rsc7(2, &synthetic_ytyp_system().0)
}

/// Synthetic YMAP: 1 CEntityDef + 1 CMloInstanceDef.
/// Blocks: 0 root, 1 entities, 2 mlo instance, 3 pointers,
/// 4 strings, 5 hashes (physics dicts + default entity sets).
fn synthetic_ymap() -> Vec<u8> {
    let blocks: Vec<(u32, usize)> = vec![
        (meta_hash("CMapData"), 512),
        (meta_hash("CEntityDef"), 128),
        (meta_hash("CMloInstanceDef"), 160),
        (7, 16),
        (16, 64),
        (74, 16),
    ];
    let (mut sys, bases) = build_meta(&ymap_structs(), &standard_enums(), &blocks);
    put_meta_ptr(&mut sys, bases[3], 1, 0);
    put_meta_ptr(&mut sys, bases[3] + 8, 2, 0);
    let strings: &[u8] = b"test_map\0CodeWalker\01 Jan 2027 00:00\0";
    sys[bases[4]..bases[4] + strings.len()].copy_from_slice(strings);
    put_u32(&mut sys, bases[5], joaat("test_physics"));
    put_u32(&mut sys, bases[5] + 4, joaat("default_set"));
    // Root.
    put_u32(&mut sys, bases[0] + 8, joaat("test_map"));
    put_u32(&mut sys, bases[0] + 20, 9);
    put_vec3(&mut sys, bases[0] + 32, [-100.0, -100.0, 0.0]);
    put_vec3(&mut sys, bases[0] + 48, [100.0, 100.0, 50.0]);
    put_vec3(&mut sys, bases[0] + 64, [-10.0, -10.0, 0.0]);
    put_vec3(&mut sys, bases[0] + 80, [10.0, 10.0, 20.0]);
    put_array(&mut sys, bases[0] + 96, 3, 0, 2);
    put_array(&mut sys, bases[0] + 160, 5, 0, 1);
    // Block descriptor at root+440.
    let bd = bases[0] + 440;
    put_array(&mut sys, bd + 8, 4, 0, 8);
    put_array(&mut sys, bd + 24, 4, 9, 10);
    put_array(&mut sys, bd + 56, 4, 20, 16);
    // Entities.
    write_entity(&mut sys, bases[1], "shell_prop", [1.0, 2.0, 3.0]);
    write_entity(&mut sys, bases[2], "test_interior", [10.0, 20.0, 5.0]);
    put_array(&mut sys, bases[2] + 136, 5, 4, 1);
    put_i32(&mut sys, bases[2] + 152, 2);
    rsc7(2, &sys)
}

// ------------------------------------------------------------ tests

#[test]
fn meta_hash_is_case_sensitive_joaat() {
    assert_eq!(meta_hash("CMloArchetypeDef"), 0x1050_6455);
    assert_eq!(meta_hash("archetypeName"), 0xA023_A02C);
    assert_eq!(meta_hash("flags"), joaat("flags"));
    assert_ne!(meta_hash("archetypeName"), joaat("archetypeName"));
}

#[test]
fn synthetic_ytyp_mlo_decodes_rooms_portals_entities_door() {
    let data = synthetic_ytyp();
    let d = parse_ytyp_binary_detailed("test.ytyp", &data);
    assert_eq!(d.archetypes.len(), 2, "{:?}", d.diagnostics);
    assert_eq!(d.room_count(), 2);
    assert_eq!(d.portal_count(), 1);
    assert_eq!(d.entity_count(), 2);
    let mlo = d.archetypes[0].mlo.as_ref().expect("mlo archetype");
    assert_eq!(mlo.rooms[0].name.as_deref(), Some("limbo"));
    assert_eq!(mlo.rooms[1].name.as_deref(), Some("Room1"));
    assert_eq!(mlo.rooms[0].attached_objects, vec![0]);
    assert_eq!(mlo.portals[0].room_from, 1);
    assert_eq!(mlo.portals[0].room_to, 0);
    assert_eq!(mlo.portals[0].corners.len(), 4);
    assert_eq!(mlo.portals[0].attached_objects, vec![1]);
    assert_eq!(mlo.entities[1].archetype_hash, joaat("door_prop"));
    let door = mlo.entities[1].extensions[0].door.as_ref().expect("door extension");
    assert_eq!(door.starts_locked, Some(true));
    assert_eq!(door.limit_angle, Some(1.5));
    assert!(
        !d.diagnostics.iter().any(|x| x.code.contains("invalid")
            || x.code.contains("mismatch") || x.code.contains("duplicate")),
        "{:?}",
        d.diagnostics
    );
    // Cross-check against known stems resolves by joaat equality.
    let resolved = cross_check_ytyp_hashes(&d, &["test_interior", "shell_prop", "test_txd"]);
    assert!(resolved.iter().all(|r| r.name.is_some() || r.role == "mlo_entity_archetype"),
        "{resolved:?}");
    assert!(resolved.iter().any(|r| r.name.as_deref() == Some("test_txd")));
    // Model + MLO lift.
    let deep = parse_ytyp_binary("test.ytyp", &data);
    assert_eq!(deep.status, SupportStatus::PartiallySupported);
    match &deep.resource {
        ParsedResource::MapTypes(mt) => {
            assert_eq!(mt.archetypes.len(), 2);
            assert_eq!(mt.archetypes[0].mlo_rooms, 2);
            assert_eq!(mt.archetypes[0].name_hash, Some(joaat("test_interior")));
        }
        _ => panic!("expected MapTypes"),
    }
    let interiors = ytyp_to_mlo_archetypes(&d, &Provenance::file("test.ytyp", data.len()));
    assert_eq!(interiors.len(), 1);
    assert_eq!(interiors[0].entities[0].room_index, Some(0));
    assert_eq!(interiors[0].entities[1].portal_index, Some(0));
    assert!(interiors[0].entities[1].door.is_some());
}

#[test]
fn synthetic_ymap_entities_and_mlo_instance_decode() {
    let data = synthetic_ymap();
    let d = parse_ymap_binary_detailed("test.ymap", &data);
    assert_eq!(d.entities.len(), 2, "{:?}", d.diagnostics);
    assert_eq!(d.mlo_instances.len(), 1);
    assert_eq!(d.entities[0].archetype_hash, joaat("shell_prop"));
    assert_eq!(d.entities[0].position, [1.0, 2.0, 3.0]);
    assert_eq!(d.entities[0].lod_level_name.as_deref(), Some("LODTYPES_DEPTH_ORPHANHD"));
    assert_eq!(d.mlo_instances[0].num_exit_portals, 2);
    assert_eq!(d.mlo_instances[0].default_entity_set_hashes, vec![joaat("default_set")]);
    assert_eq!(d.physics_dictionary_hashes, vec![joaat("test_physics")]);
    let block = d.block.as_ref().expect("block desc");
    assert_eq!(block.name.as_deref(), Some("test_map"));
    assert_eq!(block.exported_by.as_deref(), Some("CodeWalker"));
    assert_eq!(block.owner, None);
    let resolved = cross_check_ymap_hashes(&d, &["shell_prop", "test_interior", "test_map"]);
    assert!(resolved.iter().filter(|r| r.name.is_some()).count() >= 3, "{resolved:?}");
    let deep = parse_ymap_binary("test.ymap", &data);
    match &deep.resource {
        ParsedResource::MapData(m) => {
            assert_eq!(m.entities.len(), 2);
            assert_eq!(m.entities[1].entity_type, "CMloInstanceDef");
            assert_eq!(m.name.as_deref(), Some("test_map"));
        }
        _ => panic!("expected MapData"),
    }
}

#[test]
fn malformed_meta_is_diagnostic_not_panic() {
    // Wrong version: reported, not force-parsed.
    let mut data = synthetic_ytyp();
    data[4..8].copy_from_slice(&3u32.to_le_bytes());
    let d = parse_ytyp_binary_detailed("x.ytyp", &data);
    assert!(d.archetypes.is_empty());
    assert!(d.diagnostics.iter().any(|x| x.code == "meta_version_unproven"));

    // Bad header magic.
    let meta = MetaFile::parse("x.ytyp", &rsc7(2, &[0u8; 8192]), "YTYP");
    assert!(meta.diagnostics.iter().any(|x| x.code == "meta_header_magic_mismatch"));

    // Truncated / garbage payloads.
    for junk in [&b""[..], b"RSC7", b"not a resource at all........"] {
        let d = parse_ymap_binary_detailed("x.ymap", junk);
        assert!(d.entities.is_empty());
        assert!(!d.diagnostics.is_empty());
    }

    // Portal room reference out of range, duplicate attachment,
    // and room portalCount mismatch are validation diagnostics.
    let (mut sys, bases) = synthetic_ytyp_system();
    put_u32(&mut sys, bases[7] + 8, 9); // portal roomFrom = 9
    put_i32(&mut sys, bases[4], 1); // room0 attached [1], portal also [1]
    put_u32(&mut sys, bases[5] + 80, 7); // room0 portalCount = 7
    let d = parse_ytyp_binary_detailed("x.ytyp", &rsc7(2, &sys));
    let codes: Vec<&str> = d.diagnostics.iter().map(|x| x.code).collect();
    assert!(codes.contains(&"ytyp_portal_room_invalid"), "{codes:?}");
    assert!(codes.contains(&"ytyp_attached_object_duplicate"), "{codes:?}");
    assert!(codes.contains(&"ytyp_room_portal_count_mismatch"), "{codes:?}");

    // Array count above capacity is rejected, not read past.
    let (mut sys, bases) = synthetic_ytyp_system();
    put_u32(&mut sys, bases[0] + 24 + 8, 99 | (2 << 16));
    let d = parse_ytyp_binary_detailed("x.ytyp", &rsc7(2, &sys));
    assert!(d.archetypes.is_empty());
    assert!(d.diagnostics.iter().any(|x| x.code == "meta_array_count_over_capacity"),
        "{:?}", d.diagnostics);

    // Meta pointer to a nonexistent block is rejected.
    let (mut sys, bases) = synthetic_ytyp_system();
    put_meta_ptr(&mut sys, bases[1], 63, 0);
    let d = parse_ytyp_binary_detailed("x.ytyp", &rsc7(2, &sys));
    assert!(d.diagnostics.iter().any(|x| x.code == "meta_pointer_block_invalid"),
        "{:?}", d.diagnostics);
}

#[test]
fn browser_routes_binary_ytyp_ymap_ybn_ydd() {
    let dir = std::env::temp_dir().join(format!("gta5-meta-browser-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("test.ytyp"), synthetic_ytyp()).unwrap();
    std::fs::write(dir.join("test.ymap"), synthetic_ymap()).unwrap();
    // Malformed binary YBN/YDD still route to their decoders and
    // come back Undecoded/HeaderOnly, never fake geometry.
    std::fs::write(dir.join("bad.ybn"), rsc7(43, &[0u8; 8192])).unwrap();
    std::fs::write(dir.join("bad.ydd"), rsc7(165, &[0u8; 8192])).unwrap();
    let opened = super::browser::open_path(dir.to_str().unwrap()).unwrap();
    let by_kind = |kind: &str| {
        opened.resources.iter().find(|r| r.kind == kind).unwrap_or_else(|| panic!("{kind} missing"))
    };
    assert_eq!(by_kind("ytyp").counts.archetypes, 2);
    assert_eq!(by_kind("ytyp").counts.rooms, 2);
    assert_eq!(by_kind("ytyp").counts.portals, 1);
    assert_eq!(by_kind("ymap").counts.entities, 2);
    // Zeroed YBN/YDD route to their binary decoders (empty
    // bounds/dictionary), never to a fake YDR/YTD parse.
    let ybn = super::browser::inspect_path(&by_kind("ybn").id).unwrap();
    assert!(matches!(ybn.deep.unwrap().resource, ParsedResource::Bounds { .. }));
    let ydd = super::browser::inspect_path(&by_kind("ydd").id).unwrap();
    assert!(matches!(
        ydd.deep.unwrap().resource,
        ParsedResource::DrawableDictionary { .. } | ParsedResource::Undecoded { .. }
    ));
    let detail = super::browser::inspect_path(&by_kind("ytyp").id).unwrap();
    assert!(matches!(detail.deep.unwrap().resource, ParsedResource::MapTypes(_)));
    // Graph: ymap entity hash resolves against the supplied YTYP.
    let shell_edges: Vec<_> = opened
        .graph
        .edges
        .iter()
        .filter(|e| e.to.contains(&format!("hash_{:08x}", joaat("shell_prop"))))
        .collect();
    assert!(!shell_edges.is_empty(), "{:?}", opened.graph.edges);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Real-corpus probe (ignored, env-gated, read-only):
/// PHASE18_BENGKEL_DIR + PHASE18_LSHH_DIR = stream folders.
#[test]
#[ignore]
fn phase18_ytyp_ymap_corpus_probe() {
    for (env, want_ymaps, want_entities, want_arch, want_rooms, want_portals) in [
        ("PHASE18_BENGKEL_DIR", 11usize, 885usize, 12usize, 6usize, 9usize),
        ("PHASE18_LSHH_DIR", 19, 801, 25, 0, 0),
    ] {
        let dir = std::env::var(env).unwrap_or_else(|_| panic!("{env}"));
        let mut names: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .collect();
        names.sort();
        let stems: Vec<String> = names
            .iter()
            .filter_map(|p| {
                let n = p.file_name()?.to_string_lossy().to_string();
                n.rsplit_once('.').map(|(stem, _)| stem.to_string())
            })
            .collect();
        let stem_refs: Vec<&str> = stems.iter().map(|s| s.as_str()).collect();
        let (mut ymaps, mut entities, mut mlo_instances) = (0, 0, 0);
        let (mut arch, mut rooms, mut portals, mut mlo_entities) = (0, 0, 0, 0);
        for path in &names {
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            let data = std::fs::read(path).unwrap();
            if name.ends_with(".ymap") {
                ymaps += 1;
                let d = parse_ymap_binary_detailed(&name, &data);
                entities += d.entities.len();
                mlo_instances += d.mlo_instances.len();
                let bad: Vec<&str> = d
                    .diagnostics
                    .iter()
                    .map(|x| x.code)
                    .filter(|c| c.contains("invalid") || c.contains("mismatch")
                        || c.contains("out_of_bounds") || c.contains("nonfinite"))
                    .collect();
                assert!(bad.is_empty(), "{name}: {bad:?} {:?}", d.diagnostics);
                println!(
                    "{name}: {} entities, {} mlo, box={} occl={} cargen={} lod={:?} dist={}",
                    d.entities.len(), d.mlo_instances.len(), d.box_occluders.len(),
                    d.occlude_models_count, d.car_generators_count,
                    d.lod_lights_counts.first().copied().unwrap_or(0),
                    d.distant_lod_lights_count,
                );
            } else if name.ends_with(".ytyp") {
                let d = parse_ytyp_binary_detailed(&name, &data);
                arch += d.archetypes.len();
                rooms += d.room_count();
                portals += d.portal_count();
                mlo_entities += d.entity_count();
                let bad: Vec<&str> = d
                    .diagnostics
                    .iter()
                    .map(|x| x.code)
                    .filter(|c| c.contains("invalid") || c.contains("mismatch")
                        || c.contains("duplicate") || c.contains("out_of_bounds"))
                    .collect();
                assert!(bad.is_empty(), "{name}: {bad:?} {:?}", d.diagnostics);
                let resolved = cross_check_ytyp_hashes(&d, &stem_refs);
                let arch_resolved = resolved
                    .iter()
                    .filter(|r| r.role == "archetype" && r.name.is_some())
                    .count();
                println!(
                    "{name}: {} archetypes ({arch_resolved} names resolved), {} rooms, {} portals, {} mlo entities",
                    d.archetypes.len(), d.room_count(), d.portal_count(), d.entity_count(),
                );
                for a in d.mlo_archetypes() {
                    let mlo = a.mlo.as_ref().unwrap();
                    println!(
                        "  MLO 0x{:08x}: rooms {:?} portalCounts {:?}",
                        a.name_hash,
                        mlo.rooms.iter().map(|r| r.name.clone()).collect::<Vec<_>>(),
                        mlo.rooms.iter().map(|r| r.portal_count).collect::<Vec<_>>(),
                    );
                }
            }
        }
        assert_eq!((ymaps, entities), (want_ymaps, want_entities), "{env}");
        assert_eq!((arch, rooms, portals), (want_arch, want_rooms, want_portals), "{env}");
        println!("{env}: {ymaps} ymap/{entities} entities/{mlo_instances} mlo instances, {arch} archetypes/{rooms} rooms/{portals} portals/{mlo_entities} mlo entities");
        // Browser + MLO load over the real folder.
        let opened = super::browser::open_path(&dir).unwrap();
        let ytyp = opened.resources.iter().find(|r| r.kind == "ytyp").unwrap();
        assert_eq!(ytyp.counts.rooms, want_rooms, "{env} browser rooms");
        assert_eq!(ytyp.counts.portals, want_portals, "{env} browser portals");
        let load = super::mlo::load_mlo_path(&dir).unwrap();
        println!(
            "{env}: load_mlo interiors={} instances={}",
            load.interiors.len(),
            load.instances.len()
        );
        if want_rooms > 0 {
            assert_eq!(load.interiors.len(), 1);
            assert_eq!(load.instances.len(), 1);
            assert_eq!(load.interiors[0].archetype.rooms.len(), 6);
        }
    }
}
