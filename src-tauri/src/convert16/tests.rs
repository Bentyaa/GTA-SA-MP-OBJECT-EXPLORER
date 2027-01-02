//! Phase 16 stage 1 tests: synthetic multi-room interior (no real
//! MLO archetype sample exists — see Phase 15 inventory).

use super::*;
use crate::convert14::ir::*;
use crate::gta5::mlo::*;
use std::collections::BTreeMap;

fn cube_asset(name: &str, texture: &str, with_pixels: bool) -> IrAsset {
    let positions = vec![
        [-1.0, -1.0, 0.0], [1.0, -1.0, 0.0], [1.0, 1.0, 0.0], [-1.0, 1.0, 0.0],
        [-1.0, -1.0, 2.0], [1.0, -1.0, 2.0], [1.0, 1.0, 2.0], [-1.0, 1.0, 2.0],
    ];
    let indices = vec![0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6,
                       0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2,
                       2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0];
    IrAsset {
        name: Some(name.into()),
        submeshes: vec![IrSubmesh {
            material_index: Some(0), source_shader_index: Some(0),
            lod: "High".into(),
            normals: vec![[0.0, 0.0, 1.0]; 8], tangents: Vec::new(),
            uvs: vec![[0.0, 0.0]; 8], colors: Vec::new(),
            bounds: IrBounds::from_positions(&positions),
            positions, indices, status: BTreeMap::new(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }],
        materials: vec![IrMaterial {
            name: "mat".into(), shader_file: None, base_color: None,
            diffuse_texture: Some(texture.into()),
            texture_slots: BTreeMap::new(), alpha: None,
            blend: "opaque".into(), flags: Vec::new(),
            unsupported_props: Vec::new(), status: BTreeMap::new(),
        }],
        textures: vec![IrTexture {
            name: texture.into(), width: Some(4), height: Some(4),
            source_format: Some("DXT1".into()), mip_levels: Some(1),
            has_alpha: Some(false),
            rgba8: with_pixels.then(|| vec![255u8; 4 * 4 * 4]),
            pixel_status: if with_pixels { PropStatus::Converted } else { PropStatus::Missing },
            provenance: "synthetic".into(),
        }],
        collision: Some(IrCollision {
            node_type: "BoundComposite".into(),
            vertices: vec![[-1.0, -1.0, 0.0], [1.0, -1.0, 0.0], [1.0, 1.0, 0.0], [-1.0, 1.0, 0.0]],
            primitives: vec![
                IrCollisionPrimitive { kind: "Triangle".into(), vertex_indices: vec![0, 1, 2],
                    radius: None, material_index: Some(0), room_id: None },
                IrCollisionPrimitive { kind: "Triangle".into(), vertex_indices: vec![0, 2, 3],
                    radius: None, material_index: Some(0), room_id: None },
            ],
            bounds: IrBounds { min: Some([-1.0, -1.0, 0.0]), max: Some([1.0, 1.0, 2.0]),
                sphere_center: None, sphere_radius: None },
            children: Vec::new(), status: PropStatus::Native,
        }),
        entities: Vec::new(), interior: InteriorExtension::default(),
        bounds: IrBounds::default(),
        provenance: Provenance::file("synthetic", 0),
        diagnostics: Vec::new(),
    }
}

fn entity(index: usize, arch: &str, room: Option<usize>, portal: Option<usize>,
          door: bool, scale_xy: f32, scale_z: f32) -> MloEntity {
    MloEntity {
        index, entity_type: "CEntityDef".into(),
        archetype_hash: None, archetype_name: Some(arch.into()),
        position: Some([index as f32, 0.0, 0.0]),
        rotation: Some([0.0, 0.0, 0.0, 1.0]),
        scale_xy: Some(scale_xy), scale_z: Some(scale_z),
        parent_index: Some(-1), guid: Some(1000 + index as u64),
        lod_dist: Some(50.0), room_index: room, portal_index: portal,
        door: door.then(|| DoorExtension {
            enable_limit_angle: Some(true), starts_locked: Some(true),
            can_break: Some(false), limit_angle: Some(1.5),
            door_target_ratio: Some(0.0), audio_hash: None,
        }),
    }
}

fn interior() -> MloArchetype {
    let room = |index: usize, name: &str, attached: Vec<i64>| MloRoom {
        index, name: Some(name.into()),
        bb_min: Some([-5.0, -5.0, 0.0]), bb_max: Some([5.0, 5.0, 3.0]),
        blend: None, timecycle_name: None, secondary_timecycle_name: None,
        flags: None, portal_count: None, floor_id: Some(0),
        exterior_visibility_depth: None, attached_objects: attached,
    };
    MloArchetype {
        name: "synthetic_interior".into(), name_hash: None,
        texture_dictionary: Some("synthetic_txd".into()), texture_dictionary_hash: None,
        drawable_dictionary: None, drawable_dictionary_hash: None,
        physics_dictionary: Some("synthetic".into()), physics_dictionary_hash: None,
        asset_name: None, asset_name_hash: None,
        bb_min: Some([-5.0, -5.0, 0.0]), bb_max: Some([15.0, 5.0, 3.0]),
        bs_centre: None, bs_radius: None, mlo_flags: None,
        rooms: vec![room(0, "living", vec![0, 1]), room(1, "kitchen", vec![2])],
        portals: vec![MloPortal {
            index: 0, room_from: Some(0), room_to: Some(1),
            flags: None, mirror_priority: None, opacity: None,
            audio_occlusion: None,
            corners: vec![[5.0, -0.5, 0.0], [5.0, 0.5, 0.0], [5.0, 0.5, 2.2], [5.0, -0.5, 2.2]],
            attached_objects: vec![1],
        }],
        entities: vec![
            entity(0, "shell", Some(0), None, false, 1.0, 1.0),
            entity(1, "door01", Some(0), Some(0), true, 1.0, 1.0),
            entity(2, "counter", Some(1), None, false, 2.0, 1.0),
            entity(3, "missing_prop", None, None, false, 1.0, 1.0),
        ],
        entity_sets: Vec::new(), timecycle_modifiers: Vec::new(),
        provenance: Provenance::file("synthetic.ytyp.xml", 0),
        diagnostics: Vec::new(),
    }
}

fn assets() -> BTreeMap<String, IrAsset> {
    BTreeMap::from([
        ("shell".into(), cube_asset("shell", "wall_tex", true)),
        ("door01".into(), cube_asset("door01", "door_tex", false)),
        ("counter".into(), cube_asset("counter", "wall_tex", true)),
    ])
}

#[test]
fn multi_room_conversion_honest_statuses() {
    let arch = interior();
    let rec = reconstruct(&arch);
    let out = convert_interior(&arch, &rec, &assets(), &InteriorOptions::default());
    assert_eq!(out.rooms.len(), 2);
    assert_eq!(out.rooms[0].editor_group, "synthetic_interior / living");
    assert_eq!(out.portals[0].representation, "editor_metadata");
    assert_eq!(out.unassigned_entity_indices, vec![3]);
    // Unresolved entity BLOCKED, never fabricated.
    assert_eq!(out.entities[3].status, CompatStatus::Blocked);
    assert!(out.entities[3].export_asset.is_none());
    assert_eq!(out.overall_status, CompatStatus::Blocked);
    let rooms = out.compatibility.iter().find(|p| p.property == "rooms").unwrap();
    assert_eq!(rooms.status, CompatStatus::ConvertedWithLoss);
    let portals = out.compatibility.iter().find(|p| p.property == "portals").unwrap();
    assert_eq!(portals.status, CompatStatus::Unsupported);
    // Door destination from declared portal only.
    assert_eq!(out.doors.len(), 1);
    assert_eq!(out.doors[0].source_room, Some(0));
    assert_eq!(out.doors[0].destination_room, Some(1));
    assert!(out.doors[0].valid, "{:?}", out.doors[0].problems);
    // Texture dedup: wall_tex shared, door_tex missing pixels.
    assert_eq!(out.budget.unique_textures, 2);
    assert_eq!(out.txd_groups.len(), 1);
    assert_eq!(out.txd_groups[0].missing_pixels, vec!["door_tex".to_string()]);
    assert_eq!(out.budget.object_count, 3);
    assert_eq!(out.budget.per_room_objects, vec![(0, 2), (1, 1)]);
    assert!(out.budget.warnings.iter().any(|w| w.contains("unresolved")));
}

#[test]
fn scale_applied_to_geometry_and_collision() {
    let arch = interior();
    let rec = reconstruct(&arch);
    let opts = InteriorOptions { scale: 2.0, ..Default::default() };
    let out = convert_interior(&arch, &rec, &assets(), &opts);
    // Entity 0: global 2x. Geometry x max 1 -> 2, collision too.
    let e0 = &out.entities[0];
    let asset = e0.export_asset.as_ref().unwrap();
    let max_x = asset.submeshes[0].positions.iter().map(|p| p[0]).fold(f32::MIN, f32::max);
    assert_eq!(max_x, 2.0);
    let col = e0.collision.as_ref().unwrap();
    assert_eq!(col.bounds.max.unwrap()[0], 2.0);
    // Entity 2: scaleXY 2 x global 2 = 4 in XY, 2 in Z.
    let e2 = &out.entities[2];
    assert_eq!(e2.effective_scale, [4.0, 4.0, 2.0]);
    assert_eq!(e2.status, CompatStatus::Approximated); // non-uniform
    let col2 = e2.collision.as_ref().unwrap();
    assert_eq!(col2.bounds.max.unwrap(), [4.0, 4.0, 0.0]);
    // Export through DL-proven writers; embedded COL3 present.
    let (dff, col_bytes) = export_entity(e0).expect("export");
    assert!(dff.windows(4).any(|w| w == b"COL3"), "embedded COL3 missing");
    assert!(col_bytes.unwrap().starts_with(b"COL3"));
    // Unresolved export refused.
    assert!(export_entity(&out.entities[3]).is_err());
}

#[test]
fn geometry_split_by_triangles_lossless() {
    // 30k disjoint triangles = 90k vertices > 65_536.
    let tris = 30_000usize;
    let mut positions = Vec::with_capacity(tris * 3);
    let mut indices = Vec::with_capacity(tris * 3);
    for i in 0..tris {
        let x = i as f32;
        positions.extend([[x, 0.0, 0.0], [x + 0.5, 0.0, 0.0], [x, 0.5, 0.0]]);
        let b = (i * 3) as u32;
        indices.extend([b, b + 1, b + 2]);
    }
    let sub = IrSubmesh {
        material_index: Some(0), source_shader_index: None, lod: "High".into(),
        normals: vec![[0.0, 0.0, 1.0]; positions.len()],
        tangents: Vec::new(), uvs: vec![[0.0, 0.0]; positions.len()],
        colors: Vec::new(), bounds: IrBounds::from_positions(&positions),
        positions, indices, status: BTreeMap::new(),
        suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
        drop_derived_collision: Vec::new(),
    };
    let parts = split_submesh(&sub, DFF_MAX_VERTICES);
    assert!(parts.len() >= 2);
    assert!(parts.iter().all(|p| p.positions.len() <= DFF_MAX_VERTICES));
    assert_eq!(parts.iter().map(|p| p.indices.len()).sum::<usize>(), tris * 3);
    assert_eq!(parts.iter().map(|p| p.positions.len()).sum::<usize>(), tris * 3);
    assert!(parts.iter().all(|p| p.normals.len() == p.positions.len()
        && p.uvs.len() == p.positions.len()));
    // Small submesh untouched.
    let small = cube_asset("s", "t", true).submeshes.into_iter().next().unwrap();
    assert_eq!(split_submesh(&small, DFF_MAX_VERTICES).len(), 1);
}

#[test]
fn budget_warnings_and_txd_grouping() {
    let arch = interior();
    let rec = reconstruct(&arch);
    let opts = InteriorOptions {
        txd_max_textures: 1, budget_max_objects: 2,
        budget_max_txd_groups: 1, ..Default::default()
    };
    let out = convert_interior(&arch, &rec, &assets(), &opts);
    assert_eq!(out.txd_groups.len(), 2);
    assert!(out.budget.warnings.iter().any(|w| w.contains("object count")));
    assert!(out.budget.warnings.iter().any(|w| w.contains("TXD groups")));
}

#[test]
fn door_without_portal_destination_not_guessed() {
    let mut arch = interior();
    arch.entities[1].portal_index = None;
    arch.portals[0].attached_objects.clear();
    let rec = reconstruct(&arch);
    let out = convert_interior(&arch, &rec, &assets(), &InteriorOptions::default());
    assert_eq!(out.doors[0].destination_room, None);
    assert!(!out.doors[0].valid);
}

// ---------------- stage 2 pipeline tests ----------------

use super::pipeline::*;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("gtoe-p16s2-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

const SHELL_XML: &str = r#"<?xml version="1.0"?>
<Drawable><Name>shell</Name>
<BoundingBoxMin x="-1" y="-1" z="0"/><BoundingBoxMax x="1" y="1" z="2"/>
<ShaderGroup><TextureDictionary>
<Item><Name>wall</Name><Width value="4"/><Height value="4"/><MipLevels value="1"/><Format>D3DFMT_DXT1</Format></Item>
</TextureDictionary><Shaders>
<Item><Name>wall_mat</Name><FileName>default.sps</FileName><Parameters>
<Item name="DiffuseSampler" type="Texture"><Name>wall</Name></Item>
</Parameters></Item>
</Shaders></ShaderGroup>
<DrawableModelsHigh><Item><HasSkin value="0"/><Geometries>
<Item><ShaderIndex value="0"/><VertexBuffer><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
<Data>-1 -1 0 0 0 1 255 255 255 255 0 0
1 -1 0 0 0 1 255 255 255 255 1 0
1 1 0 0 0 1 255 255 255 255 1 1
-1 1 0 0 0 1 255 255 255 255 0 1</Data></VertexBuffer>
<IndexBuffer><Data>0 1 2 0 2 3</Data></IndexBuffer></Item>
</Geometries></Item></DrawableModelsHigh>
<Bounds type="Composite"><Children>
<Item type="GeometryBVH"><Vertices>-1, -1, 0
1, -1, 0
1, 1, 0
-1, 1, 0</Vertices><Polygons>
<Triangle v1="0" v2="1" v3="2"/>
<Triangle v1="0" v2="2" v3="3"/>
</Polygons></Item>
</Children></Bounds>
</Drawable>"#;

const YTYP_XML: &str = r#"<?xml version="1.0"?>
<CMapTypes><archetypes><Item type="CMloArchetypeDef">
<bbMin x="-10" y="-10" z="0"/><bbMax x="10" y="10" z="6"/>
<name>test_interior</name><textureDictionary>test_txd</textureDictionary>
<drawableDictionary>test_interior</drawableDictionary>
<physicsDictionary>test_interior</physicsDictionary>
<assetName>test_interior</assetName><mloFlags value="0"/>
<entities>
<Item type="CEntityDef"><archetypeName>shell</archetypeName><guid value="1"/>
<position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/>
<scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/><extensions/></Item>
<Item type="CEntityDef"><archetypeName>shell</archetypeName><guid value="2"/>
<position x="3" y="0" z="0"/><rotation x="0" y="0" z="0.7071" w="0.7071"/>
<scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/><extensions/></Item>
<Item type="CEntityDef"><archetypeName>ghost_prop</archetypeName><guid value="3"/>
<position x="-3" y="2" z="0"/><rotation x="0" y="0" z="0" w="1"/>
<scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/><extensions/></Item>
</entities>
<rooms>
<Item type="CMloRoomDef"><name>living</name>
<bbMin x="-5" y="-5" z="0"/><bbMax x="5" y="5" z="3"/>
<portalCount value="1"/><attachedObjects>0 2</attachedObjects></Item>
<Item type="CMloRoomDef"><name>kitchen</name>
<bbMin x="5" y="-5" z="0"/><bbMax x="10" y="5" z="3"/>
<portalCount value="1"/><attachedObjects>1</attachedObjects></Item>
</rooms>
<portals><Item type="CMloPortalDef">
<roomFrom value="0"/><roomTo value="1"/>
<corners><Item>5, -0.5, 0</Item><Item>5, 0.5, 0</Item>
<Item>5, 0.5, 2.2</Item><Item>5, -0.5, 2.2</Item></corners>
<attachedObjects></attachedObjects></Item></portals>
</Item></archetypes><name>test_types</name></CMapTypes>"#;

fn write_fixture(dir: &PathBuf) {
    std::fs::write(dir.join("test.ytyp.xml"), YTYP_XML).unwrap();
    std::fs::write(dir.join("shell.ydr.xml"), SHELL_XML).unwrap();
    let mut dds = vec![0u8; 128];
    dds[0..4].copy_from_slice(b"DDS ");
    dds[12..16].copy_from_slice(&4u32.to_le_bytes());
    dds[16..20].copy_from_slice(&4u32.to_le_bytes());
    dds[28..32].copy_from_slice(&1u32.to_le_bytes());
    dds[80..84].copy_from_slice(&0x4u32.to_le_bytes());
    dds[84..88].copy_from_slice(b"DXT1");
    dds.extend_from_slice(&[0x00, 0xF8, 0x1F, 0x00, 0, 0, 0, 0]);
    std::fs::write(dir.join("wall.dds"), dds).unwrap();
}

#[test]
fn export_pipeline_manifest_pawn_roundtrip_conflict() {
    let dir = temp_dir("export");
    write_fixture(&dir);
    let out = dir.join("out");
    let cancel = AtomicBool::new(false);
    let r = export_interior(&dir.to_string_lossy(), &out.to_string_lossy(),
        &InteriorExportOptions::default(), &cancel).unwrap();
    // Dedup: two shell entities share one model/newid -2001.
    assert_eq!(r.manifest.len(), 3);
    assert_eq!(r.manifest[0].new_model_id, Some(-2001));
    assert_eq!(r.manifest[1].new_model_id, Some(-2001));
    assert_eq!(r.manifest[2].new_model_id, None, "ghost unresolved, not fabricated");
    assert!(out.join("shell.dff").is_file());
    assert!(out.join("shell.txd").is_file());
    assert!(out.join("shell.col").is_file());
    assert!(out.join("test_interior_manifest.json").is_file());
    assert!(out.join("test_interior_compatibility.md").is_file());
    let pawn = std::fs::read_to_string(out.join("test_interior_interior.pwn")).unwrap();
    assert!(pawn.contains("AddSimpleModel(-1, 19379, -2001, \"shell.dff\", \"shell.txd\")"), "{pawn}");
    assert_eq!(pawn.matches("CreateObject(-2001").count(), 2);
    assert!(pawn.contains("\"/bengkel\""), "{pawn}");
    assert!(!pawn.contains("/p16"), "old /p16 command must be gone: {pawn}");
    assert!(pawn.contains("OnFilterScriptInit"));
    // Embedded COL3 in exported DFF (DL-proven path preserved).
    let dff = std::fs::read(out.join("shell.dff")).unwrap();
    assert!(dff.windows(4).any(|w| w == b"COL3"));
    // Round-trip re-read proof.
    assert!(r.round_trip_ok, "{:?}", r.round_trip.diagnostics);
    // _v12: open shell quad double-sided (front + offset back).
    assert_eq!(r.round_trip.dff_triangles, 4);
    assert!(r.round_trip.col_faces >= 2);
    // Manifest JSON maps source -> output.
    let manifest: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(out.join("test_interior_manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["entries"][0]["dff"], "shell.dff");
    assert_eq!(manifest["entries"][0]["newModelId"], -2001);
    assert_eq!(manifest["entries"][0]["parts"][0]["modelBasename"], "shell");
    assert_eq!(manifest["entries"][0]["parts"].as_array().unwrap().len(), 1);
    // Default model_version None: plain names, modelVersion null.
    assert_eq!(r.model_version, None);
    assert!(manifest["modelVersion"].is_null());
    // Re-export without confirmation: conflicts, bytes untouched.
    let before = std::fs::read(out.join("shell.dff")).unwrap();
    let again = export_interior(&dir.to_string_lossy(), &out.to_string_lossy(),
        &InteriorExportOptions::default(), &cancel).unwrap();
    assert!(again.files.iter().any(|f| f.status == "conflict"));
    assert_eq!(std::fs::read(out.join("shell.dff")).unwrap(), before);
    // Room selection: only kitchen (room 1) -> entity 0 skipped.
    let out2 = dir.join("out2");
    let opts = InteriorExportOptions { selected_rooms: Some(vec![1]),
        include_unassigned: false, ..Default::default() };
    let sel = export_interior(&dir.to_string_lossy(), &out2.to_string_lossy(), &opts, &cancel).unwrap();
    assert_eq!(sel.manifest[0].status, "SkippedRoomNotSelected");
    assert!(sel.manifest[1].new_model_id.is_some());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn batch_isolation_cancel_retry_and_benchmark() {
    let dir = temp_dir("batch");
    write_fixture(&dir);
    let out = dir.join("batch-out");
    let cancel = AtomicBool::new(true);
    let paths = vec![dir.to_string_lossy().to_string(), "/nonexistent-mlo".into()];
    let cancelled = batch_export_interior(&paths, &out.to_string_lossy(),
        &InteriorExportOptions::default(), &cancel).unwrap();
    assert_eq!(cancelled.cancelled, 2);
    cancel.store(false, Ordering::SeqCst);
    let r = batch_export_interior(&paths, &out.to_string_lossy(),
        &InteriorExportOptions::default(), &cancel).unwrap();
    assert_eq!(r.converted, 1);
    assert_eq!(r.failed, 1, "missing path isolated, other item converted");
    // Retry failed only still fails honestly; retry converted conflicts.
    let retry = batch_export_interior(&paths[1..], &out.to_string_lossy(),
        &InteriorExportOptions::default(), &cancel).unwrap();
    assert_eq!(retry.failed, 1);
    let rows = benchmark();
    println!("BENCH16 {}", serde_json::to_string(&rows).unwrap());
    assert_eq!(rows.len(), 4);
    assert_eq!((rows[0].rooms, rows[0].entities), (1, 100));
    assert_eq!((rows[3].rooms, rows[3].entities), (25, 1000));
    assert!(rows.iter().all(|r| r.failures == 0 && r.objects == r.entities));
    // Quat -> Euler: identity and 90-degree yaw.
    assert_eq!(quat_to_euler_deg([0.0, 0.0, 0.0, 1.0]), [0.0, 0.0, 0.0]);
    let yaw = quat_to_euler_deg([0.0, 0.0, 0.7071068, 0.7071068]);
    assert!((yaw[2] - 90.0).abs() < 0.01, "{yaw:?}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// Generate ingame-test-phase16 package from the synthetic fixture.
/// Env: P16_INGAME_OUT (folder). Run manually, not in CI.
#[test]
#[ignore]
fn generate_p16_ingame_package() {
    let out = std::env::var("P16_INGAME_OUT").expect("P16_INGAME_OUT");
    let dir = temp_dir("ingame-src");
    write_fixture(&dir);
    let cancel = AtomicBool::new(false);
    let r = export_interior(&dir.to_string_lossy(), &out,
        &InteriorExportOptions::default(), &cancel).expect("export");
    println!("EXPORT {}", serde_json::to_string_pretty(&r).unwrap());
    assert!(r.round_trip_ok);
    let _ = std::fs::remove_dir_all(&dir);
}


/// DL vertex-cap regression: a model whose merged geometry
/// exceeds the DL part cap (46_644, the largest validator-
/// accepted bengkel model) splits into part DFFs (packed by
/// material groups; a single oversized submesh split by
/// triangles), each part single-geometry/single-atomic with
/// embedded COL3, and the generated Pawn registers + places every
/// part at the same transform with the /bengkel teleport.
#[test]
fn oversized_model_splits_into_single_geometry_parts() {
    use crate::convert14::export::{write_dff, DffOptions};
    let big_submesh = |mat: usize, tris: usize, x0: f32| {
        let mut positions = Vec::with_capacity(tris * 3);
        let mut indices = Vec::with_capacity(tris * 3);
        for i in 0..tris {
            let x = x0 + i as f32 * 0.01;
            positions.extend([[x, 0.0, 0.0], [x + 0.005, 0.0, 0.0], [x, 0.005, 1.0]]);
            let b = (i * 3) as u32;
            indices.extend([b, b + 1, b + 2]);
        }
        IrSubmesh {
            material_index: Some(mat), source_shader_index: Some(mat as u32),
            lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; positions.len()],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; positions.len()],
            colors: Vec::new(), bounds: IrBounds::from_positions(&positions),
            positions, indices, status: BTreeMap::new(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let check_part = |part_asset: &IrAsset| {
        let (dff, report) = write_dff(part_asset, &DffOptions::default()).unwrap();
        let parsed = crate::assets::dff::parse(&dff).unwrap();
        assert_eq!(parsed.geometries.len(), 1, "part must be single-geometry");
        assert_eq!(parsed.atomics.len(), 1);
        assert_eq!(parsed.frames.len(), 2);
        assert!(parsed.geometries[0].positions.len() <= DL_PART_MAX_VERTICES,
            "part vertices {} over DL part cap", parsed.geometries[0].positions.len());
        assert!(dff.windows(4).any(|w| w == b"COL3"), "part embedded COL3 missing");
        assert!(report.diagnostics.iter().any(|d|
                d.code == "collision_derived_geometry" || d.code == "collision_derived_minimal"),
            "no source collision -> derived collision diagnostic: {:?}", report.diagnostics);
        parsed.geometries[0].positions.len()
    };

    // 3 x 30k vertices, materials 0/1/0 -> grouped packing under
    // the DL part cap puts each 30k submesh in its own part.
    let mut asset = cube_asset("big_room", "wall_tex", true);
    asset.collision = None;
    asset.materials.push(asset.materials[0].clone());
    asset.submeshes = vec![
        big_submesh(0, 10_000, 0.0),
        big_submesh(1, 10_000, 200.0),
        big_submesh(0, 10_000, 400.0),
    ];
    let parts = split_asset_into_dff_parts(&asset, "big_room");
    assert!(parts.len() >= 3, "90k vertices must split under the DL part cap: {:?}",
        parts.iter().map(|(b, _)| b).collect::<Vec<_>>());
    assert_eq!(parts[0].0, "big_room_part1");
    // Per-material triangle cap (6_826, largest accepted): no part
    // may recombine same-material pieces past it (room1 _v3
    // Error(44014) regression: one material at 8_206/16_364 tris).
    for (_, part_asset) in &parts {
        check_part(part_asset);
        for mat in [Some(0usize), Some(1usize)] {
            let tris: usize = part_asset.submeshes.iter()
                .filter(|s| s.material_index == mat)
                .map(|s| s.indices.len() / 3).sum();
            assert!(tris <= DL_MATERIAL_MAX_TRIANGLES,
                "part material {mat:?} {tris} tris over cap {DL_MATERIAL_MAX_TRIANGLES}");
        }
    }
    // No triangles lost across parts.
    let total_tris: usize = parts.iter()
        .map(|(_, a)| a.submeshes.iter().map(|s| s.indices.len() / 3).sum::<usize>())
        .sum();
    assert_eq!(total_tris, 30_000);
    // Cache-versioned base: parts are {archetype}_v{version}_part{n}.
    let versioned = split_asset_into_dff_parts(&asset, "big_room_v2");
    assert_eq!(versioned.len(), parts.len());
    assert!(versioned.iter().enumerate().all(|(i, (b, _))|
        *b == format!("big_room_v2_part{}", i + 1)));

    // Single oversized submesh (90k vertices) split by triangles.
    asset.submeshes = vec![big_submesh(0, 30_000, 0.0)];
    let parts = split_asset_into_dff_parts(&asset, "big_room");
    assert!(parts.len() >= 2);
    for (_, part_asset) in &parts {
        check_part(part_asset);
    }

    // Within cap: one part, plain basename, asset unchanged.
    let small = cube_asset("small", "wall_tex", true);
    let parts = split_asset_into_dff_parts(&small, "small");
    assert_eq!(parts.len(), 1);
    assert_eq!(parts[0].0, "small");

    // Pawn: every part registered + placed at the same transform,
    // teleport is /bengkel (not /p16).
    let arch = interior();
    let rec = reconstruct(&arch);
    let conv = convert_interior(&arch, &rec, &assets(), &InteriorOptions::default());
    let part = |i: usize, id: i32| ManifestPart {
        part_index: i, model_basename: format!("big_room_part{}", i + 1),
        new_model_id: id, dff: format!("big_room_part{}.dff", i + 1),
        txd: format!("big_room_part{}.txd", i + 1), col: None, vertices: 60_000,
    };
    let manifest = vec![ManifestEntry {
        entity_index: 0, archetype_name: Some("big_room".into()),
        room_index: Some(0), is_door: false, status: "Exact".into(),
        model_basename: Some("big_room_part1".into()), new_model_id: Some(-2010),
        dff: Some("big_room_part1.dff".into()), txd: Some("big_room_part1.txd".into()),
        col: None, pawn_handle: None,
        parts: vec![part(0, -2010), part(1, -2011)],
        position: Some([1.0, 2.0, 3.0]), rotation_quat: Some([0.0, 0.0, 0.0, 1.0]),
        effective_scale: [1.0, 1.0, 1.0], placed: true,
        source: "interior".into(),
    }];
    let pawn = pawn_source(&conv, &manifest, &InteriorExportOptions::default());
    assert!(pawn.contains("AddSimpleModel(-1, 19379, -2010, \"big_room_part1.dff\", \"big_room_part1.txd\")"), "{pawn}");
    assert!(pawn.contains("AddSimpleModel(-1, 19379, -2011, \"big_room_part2.dff\", \"big_room_part2.txd\")"), "{pawn}");
    assert_eq!(pawn.matches("CreateObject(-2010, 1501.0000, -2591.0000, 16.5000").count(), 1, "{pawn}");
    assert_eq!(pawn.matches("CreateObject(-2011, 1501.0000, -2591.0000, 16.5000").count(), 1,
        "part2 at same transform: {pawn}");
    assert!(pawn.contains("\"/bengkel\""), "{pawn}");
    assert!(!pawn.contains("/p16"), "{pawn}");
}

/// DL model-name cap + diagnostic bisection regression
/// (bengkel _v4, 2027-01-01): all three room1 parts rejected
/// Error(44014) at 29-char basenames/frame names — including
/// small part3 inside every other accepted envelope — while
/// every accepted basename was <= 23 chars. Basenames cap at
/// 24 preserving `_part{n}`; bisection parts are sequential
/// submesh ranges under a small vertex cap with range names.
#[test]
fn dl_model_name_cap_and_bisect_parts() {
    assert_eq!(cap_model_basename("int_noyagarage_room3_v5"), "int_noyagarage_room3_v5");
    let capped = cap_model_basename("int_noyagarage_room1_v5_part1");
    assert_eq!(capped.len(), 24, "{capped}");
    assert!(capped.ends_with("_part1"), "{capped}");
    assert_ne!(cap_model_basename("int_noyagarage_room1_v5_part1"),
               cap_model_basename("int_noyagarage_room1_v5_part2"));
    assert_eq!(cap_model_basename("a_very_long_archetype_name_here_v5").len(), 24);

    let mut asset = cube_asset("int_noyagarage_room1", "wall_tex", true);
    asset.collision = None;
    let sub = |x0: f32| {
        let positions: Vec<[f32; 3]> = (0..300)
            .map(|i| [x0 + i as f32 * 0.01, 0.0, 0.0]).collect();
        IrSubmesh {
            material_index: Some(0), source_shader_index: Some(0),
            lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; 300],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 300],
            colors: Vec::new(), bounds: IrBounds::from_positions(&positions),
            positions, indices: (0..300).collect(), status: BTreeMap::new(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    asset.submeshes = (0..10).map(|i| sub(i as f32 * 10.0)).collect();
    let parts = split_asset_bisect(&asset, "int_noyagarage_room1_v5", 600);
    // _v12: the cap budgets EMITTED vertices — each open opaque
    // submesh writes an offset back-face copy (300 source + 300
    // copy = 600), so one submesh per part.
    assert_eq!(parts.len(), 10);
    assert_eq!(parts[0].0, "i_n_r1_v5_s00_00");
    assert_eq!((parts[9].2, parts[9].3), (9, 9));
    for (name, part, _, _) in &parts {
        assert!(name.len() <= 24, "{name}");
        assert_eq!(part.name.as_deref(), Some(name.as_str()));
        let verts: usize = part.submeshes.iter()
            .map(|s| crate::convert14::export::effective_vertices(part, s)).sum();
        assert!(verts <= 600, "{name} {verts} emitted verts over bisect cap");
    }
}

/// Small-parts mode (bengkel _v6, Bent 2027-01-01): with
/// `part_max_vertices` set, EVERY entity exports as sequential
/// submesh-range parts under the cap with short traceable names
/// (<= 24 chars), dedup/newids unchanged; default None keeps
/// the plain DL-cap packing (covered above).
#[test]
fn small_parts_all_entities_names_and_cap() {
    let dir = temp_dir("small-parts");
    write_fixture(&dir);
    let out = dir.join("out");
    let opts = InteriorExportOptions {
        model_version: Some("6".into()),
        part_max_vertices: Some(6_000),
        ..Default::default()
    };
    let r = export_interior(&dir.to_string_lossy(), &out.to_string_lossy(),
        &opts, &AtomicBool::new(false)).unwrap();
    assert!(r.diagnostics.iter().any(|d| d.code == "interior_small_parts"),
        "{:?}", r.diagnostics);
    assert!(!r.diagnostics.iter().any(|d| d.code == "interior_diagnostic_bisect"));
    for entry in &r.manifest {
        for part in &entry.parts {
            assert!(part.model_basename.len() <= 24, "{}", part.model_basename);
            assert!(part.model_basename.contains("_v6_s"),
                "small part name lacks version+range: {}", part.model_basename);
            assert!(part.vertices <= 6_000,
                "{} {} verts over small-parts cap", part.model_basename, part.vertices);
            assert!(out.join(&part.dff).is_file(), "{}", part.dff);
            assert!(out.join(&part.txd).is_file(), "{}", part.txd);
        }
    }
    // Dedup: both shell entities share the same small parts.
    assert_eq!(r.manifest[0].model_basename, r.manifest[1].model_basename);
    assert_eq!(r.manifest[0].new_model_id, Some(-2001));
    let manifest: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(out.join("test_interior_manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["partMaxVertices"], 6_000);
    let pawn = std::fs::read_to_string(out.join("test_interior_interior.pwn")).unwrap();
    assert!(pawn.contains("_v6_s"), "{pawn}");
    assert!(r.round_trip_ok, "{:?}", r.round_trip.diagnostics);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Cache versioning: model_version "2" suffixes the model base
/// once (`shell_v2.*`), duplicate entities keep sharing that
/// basename/newid (dedup), manifest JSON carries modelVersion,
/// and generated Pawn registers the versioned files. Sanitisation
/// keeps only `[a-z0-9_]`.
#[test]
fn model_version_suffix_dedup_manifest_pawn() {
    let dir = temp_dir("version");
    write_fixture(&dir);
    let out = dir.join("out");
    let opts = InteriorExportOptions {
        model_version: Some("2".into()), ..Default::default()
    };
    let r = export_interior(&dir.to_string_lossy(), &out.to_string_lossy(),
        &opts, &AtomicBool::new(false)).unwrap();
    assert_eq!(r.model_version.as_deref(), Some("2"));
    assert!(out.join("shell_v2.dff").is_file());
    assert!(out.join("shell_v2.txd").is_file());
    assert!(out.join("shell_v2.col").is_file());
    assert!(!out.join("shell.dff").exists(), "unversioned model must not be written");
    // Dedup: both shell entities share basename + newid.
    assert_eq!(r.manifest[0].model_basename.as_deref(), Some("shell_v2"));
    assert_eq!(r.manifest[1].model_basename.as_deref(), Some("shell_v2"));
    assert_eq!(r.manifest[0].new_model_id, Some(-2001));
    assert_eq!(r.manifest[1].new_model_id, Some(-2001));
    assert_eq!(r.manifest[0].dff.as_deref(), Some("shell_v2.dff"));
    assert_eq!(r.manifest[0].parts[0].model_basename, "shell_v2");
    let manifest: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(out.join("test_interior_manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["modelVersion"], "2");
    assert_eq!(manifest["entries"][0]["dff"], "shell_v2.dff");
    assert_eq!(manifest["entries"][1]["modelBasename"], "shell_v2");
    let pawn = std::fs::read_to_string(out.join("test_interior_interior.pwn")).unwrap();
    assert!(pawn.contains(
        "AddSimpleModel(-1, 19379, -2001, \"shell_v2.dff\", \"shell_v2.txd\")"), "{pawn}");
    assert_eq!(pawn.matches("    AddSimpleModel(-1").count(), 1,
        "dedup registers once: {pawn}");
    assert_eq!(pawn.matches("CreateObject(-2001").count(), 2);
    assert!(r.round_trip_ok, "{:?}", r.round_trip.diagnostics);
    // Sanitisation to [a-z0-9_]; empty/invalid = no suffix.
    let sanitised = |v: Option<&str>| InteriorExportOptions {
        model_version: v.map(|s| s.to_string()), ..Default::default()
    }.sanitized_model_version();
    assert_eq!(sanitised(Some("2")).as_deref(), Some("2"));
    assert_eq!(sanitised(Some(" 2 Beta! ")).as_deref(), Some("2_beta"));
    assert_eq!(sanitised(Some("2.0")).as_deref(), Some("2_0"));
    assert_eq!(sanitised(Some("!!")), None);
    assert_eq!(sanitised(Some("")), None);
    assert_eq!(sanitised(None), None);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Clean missing diagnostics: an exterior (non-entity) asset in
/// the same folder, an embedded bump map and an unused material's
/// diffuse must produce no missing-pixel diagnostic and no TXD
/// group entry, while the used diffuse without pixels (no DDS
/// sidecar here) is still reported exactly once.
#[test]
fn missing_diagnostics_only_used_entity_diffuse() {
    let dir = temp_dir("missing-clean");
    std::fs::write(dir.join("test.ytyp.xml"), YTYP_XML).unwrap();
    let shell_xml = SHELL_XML
        .replace(
            "<Item><Name>wall</Name><Width value=\"4\"/><Height value=\"4\"/><MipLevels value=\"1\"/><Format>D3DFMT_DXT1</Format></Item>",
            "<Item><Name>wall</Name><Width value=\"4\"/><Height value=\"4\"/><MipLevels value=\"1\"/><Format>D3DFMT_DXT1</Format></Item>\
             <Item><Name>bump_tex</Name><Width value=\"4\"/><Height value=\"4\"/><MipLevels value=\"1\"/><Format>D3DFMT_DXT1</Format></Item>\
             <Item><Name>unused_tex</Name><Width value=\"4\"/><Height value=\"4\"/><MipLevels value=\"1\"/><Format>D3DFMT_DXT1</Format></Item>")
        .replace(
            "<Item name=\"DiffuseSampler\" type=\"Texture\"><Name>wall</Name></Item>",
            "<Item name=\"DiffuseSampler\" type=\"Texture\"><Name>wall</Name></Item>\
             <Item name=\"BumpSampler\" type=\"Texture\"><Name>bump_tex</Name></Item>")
        .replace(
            "</Parameters></Item>\n</Shaders>",
            "</Parameters></Item>\
             <Item><Name>unused_mat</Name><FileName>default.sps</FileName><Parameters>\
             <Item name=\"DiffuseSampler\" type=\"Texture\"><Name>unused_tex</Name></Item>\
             </Parameters></Item>\n</Shaders>");
    assert!(shell_xml.contains("bump_tex") && shell_xml.contains("unused_mat"),
        "fixture variant must apply");
    std::fs::write(dir.join("shell.ydr.xml"), shell_xml).unwrap();
    // Exterior city asset sharing the stream folder: not an entity.
    let city_xml = SHELL_XML
        .replace("<Name>shell</Name>", "<Name>city_block</Name>")
        .replace(">wall<", ">city_tex<")
        .replace("wall_mat", "city_mat");
    std::fs::write(dir.join("city_block.ydr.xml"), city_xml).unwrap();
    // No wall.dds: used diffuse pixels genuinely missing.
    let loaded = analyze_interior(&dir.to_string_lossy(),
        &InteriorExportOptions::default()).unwrap();
    let conv = &loaded.conversion;
    let missing: Vec<_> = conv.diagnostics.iter()
        .filter(|d| d.code == "interior_texture_pixels_missing").collect();
    assert_eq!(missing.len(), 1, "only used diffuse reported: {missing:?}");
    assert!(missing[0].message.contains("'wall'"), "{}", missing[0].message);
    for noise in ["city_tex", "bump_tex", "unused_tex"] {
        assert!(!conv.diagnostics.iter().any(|d| d.message.contains(noise)),
            "diagnostic noise for {noise}: {:?}", conv.diagnostics);
    }
    assert_eq!(conv.entities[0].texture_names, vec!["wall".to_string()]);
    assert_eq!(conv.budget.unique_textures, 1);
    assert_eq!(conv.txd_groups.len(), 1);
    assert_eq!(conv.txd_groups[0].texture_names, vec!["wall".to_string()]);
    assert_eq!(conv.txd_groups[0].missing_pixels, vec!["wall".to_string()]);
    let _ = std::fs::remove_dir_all(&dir);
}

/// texture_names / TXD groups at conversion level: only diffuse
/// of used (High) submeshes — embedded bump entry, unused
/// material and unselected Med LOD diffuse are excluded, and a
/// diffuse with attached pixels is not listed missing.
#[test]
fn texture_names_only_used_high_diffuse() {
    let mut shell = cube_asset("shell", "wall_tex", true);
    let mut bump = shell.textures[0].clone();
    bump.name = "bump_tex".into();
    bump.rgba8 = None;
    bump.pixel_status = PropStatus::Missing;
    shell.textures.push(bump);
    let mut unused = shell.materials[0].clone();
    unused.name = "unused_mat".into();
    unused.diffuse_texture = Some("unused_tex".into());
    shell.materials.push(unused);
    let mut med_mat = shell.materials[0].clone();
    med_mat.name = "med_mat".into();
    med_mat.diffuse_texture = Some("med_tex".into());
    shell.materials.push(med_mat);
    let mut med_sub = shell.submeshes[0].clone();
    med_sub.lod = "Med".into();
    med_sub.material_index = Some(2);
    shell.submeshes.push(med_sub);
    let mut map = assets();
    map.insert("shell".into(), shell);
    let arch = interior();
    let rec = reconstruct(&arch);
    let out = convert_interior(&arch, &rec, &map, &InteriorOptions::default());
    assert_eq!(out.entities[0].texture_names, vec!["wall_tex".to_string()]);
    let grouped: Vec<&str> = out.txd_groups.iter()
        .flat_map(|g| g.texture_names.iter().map(|s| s.as_str())).collect();
    for noise in ["bump_tex", "unused_tex", "med_tex"] {
        assert!(!grouped.contains(&noise), "{noise} in TXD groups: {grouped:?}");
    }
    // wall_tex has pixels (not missing); door_tex still missing.
    let missing: Vec<&str> = out.txd_groups.iter()
        .flat_map(|g| g.missing_pixels.iter().map(|s| s.as_str())).collect();
    assert_eq!(missing, vec!["door_tex"]);
    assert_eq!(out.budget.unique_textures, 2);
}

/// DL cache checksum: CRC32 IEEE. Known vector + the bengkel
/// _v11 bad-checksum file identification (0x65483856 was the
/// content CRC32 of i_n_r3_v11_s21_25.txd).
#[test]
fn crc32_ieee_known_vectors() {
    assert_eq!(super::pipeline::crc32_ieee(b""), 0);
    assert_eq!(super::pipeline::crc32_ieee(b"123456789"), 0xCBF4_3926);
}

/// _v14 shell localization: asset carrying real source
/// collision (MLO shell) splits at half the small-parts cap
/// (3000), other assets keep the full cap. YBN untouched.
#[test]
fn shell_asset_splits_at_half_cap() {
    let sub = |x0: f32| {
        let positions: Vec<[f32; 3]> = (0..2000)
            .map(|i| [x0 + i as f32 * 0.01, 0.0, 0.0]).collect();
        IrSubmesh {
            material_index: Some(0), source_shader_index: Some(0),
            lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; 2000],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 2000],
            colors: Vec::new(), bounds: IrBounds::from_positions(&positions),
            positions, indices: (0..1998).collect(), status: BTreeMap::new(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let part_verts = |parts: &Vec<(String, IrAsset, usize, usize)>| -> Vec<usize> {
        parts.iter().map(|(_, part, _, _)| part.submeshes.iter()
            .map(|s| crate::convert14::export::effective_vertices(part, s))
            .sum()).collect()
    };
    // Shell: collision present (cube_asset) -> cap 3000.
    let mut shell = cube_asset("noyagarage_shell", "wall_tex", true);
    assert!(shell.collision.is_some());
    shell.submeshes = vec![sub(0.0), sub(100.0)];
    let parts = split_asset_bisect(&shell, "noyagarage_shell_v14", 6_000);
    let verts = part_verts(&parts);
    assert!(verts.iter().all(|v| *v <= 3_000),
        "shell part over half cap: {verts:?}");
    assert!(parts.len() >= 3, "shell must split smaller: {}", parts.len());
    for (name, _, _, _) in &parts {
        assert!(name.len() <= 24, "{name}");
    }
    // Non-shell: same geometry, no collision -> full 6000 cap,
    // one submesh per part (grouping keeps panels whole).
    let mut room = cube_asset("room", "wall_tex", true);
    room.collision = None;
    room.submeshes = vec![sub(0.0), sub(100.0)];
    let parts = split_asset_bisect(&room, "room_v14", 6_000);
    let verts = part_verts(&parts);
    assert_eq!(parts.len(), 2, "room parts: {verts:?}");
    assert!(verts.iter().all(|v| *v > 3_000 && *v <= 6_000), "{verts:?}");
}

/// _v14 spatial split: interleaved far-apart triangles chunk
/// into localized pieces (Morton centroid order), lossless.
#[test]
fn split_submesh_spatially_localized() {
    let mut positions: Vec<[f32; 3]> = Vec::new();
    let mut indices: Vec<u32> = Vec::new();
    // Alternate cluster A (x~0) and cluster B (x~100).
    for i in 0..400 {
        let x = if i % 2 == 0 { 0.0 } else { 100.0 };
        let b = positions.len() as u32;
        positions.extend([[x, 0.0, 0.0], [x + 0.5, 0.0, 0.0], [x, 0.5, 0.0]]);
        indices.extend([b, b + 1, b + 2]);
    }
    let sub = IrSubmesh {
        material_index: Some(0), source_shader_index: None, lod: "High".into(),
        normals: vec![[0.0, 0.0, 1.0]; positions.len()],
        tangents: Vec::new(), uvs: vec![[0.0, 0.0]; positions.len()],
        colors: Vec::new(), bounds: IrBounds::from_positions(&positions),
        positions, indices, status: BTreeMap::new(),
        suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
        drop_derived_collision: Vec::new(),
    };
    let parts = split_submesh(&sub, 300);
    assert!(parts.len() >= 4, "parts: {}", parts.len());
    assert_eq!(parts.iter().map(|p| p.indices.len() / 3).sum::<usize>(), 400,
        "lossless triangle count");
    for p in &parts {
        let b = IrBounds::from_positions(&p.positions);
        let span = b.max.unwrap()[0] - b.min.unwrap()[0];
        assert!(span <= 1.0, "piece not localized: x span {span}");
    }
}

/// _v15 portal guard (A): door-less garage portal — glass
/// panel crossing it loses derived collision AND visual;
/// floor never cut; partition outside the rect keeps
/// collision; door-attached entity keeps its glass visual.
#[test]
fn portal_guard_derived_and_visual() {
    use super::pipeline::{mark_portal_guard, portal_quads};
    let portal = InteriorPortalIr {
        portal_index: 0, room_from: Some(1), room_to: Some(0),
        corners: vec![[-13.0, -1.0, 0.0], [-13.0, -1.0, 4.68],
                      [-6.0, -1.0, 4.68], [-6.0, -1.0, 0.0]],
        attached_entity_indices: vec![],
        representation: "editor_metadata".into(),
    };
    let quads = portal_quads(&[portal], true);
    assert_eq!(quads.len(), 1);
    let glass_mat = IrMaterial {
        name: "glass".into(), shader_file: Some("glass.sps".into()),
        base_color: None, diffuse_texture: Some("diff".into()),
        texture_slots: Default::default(), alpha: None,
        blend: "alpha_blend".into(), flags: vec!["glass".into()],
        unsupported_props: vec![], status: BTreeMap::new(),
    };
    let panel = |x0: f32, x1: f32, y: f32| {
        let positions = vec![[x0, y, 0.0], [x1, y, 0.0],
                             [x1, y, 3.0], [x0, y, 3.0]];
        IrSubmesh {
            material_index: Some(0), source_shader_index: None,
            lod: "High".into(), normals: vec![[0.0, -1.0, 0.0]; 4],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 4],
            colors: Vec::new(), indices: vec![0, 1, 2, 0, 2, 3],
            bounds: IrBounds::from_positions(&positions),
            positions, status: BTreeMap::new(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let asset = |submeshes: Vec<IrSubmesh>| IrAsset {
        name: Some("room".into()), submeshes,
        materials: vec![glass_mat.clone()],
        textures: vec![IrTexture {
            name: "diff".into(), width: Some(2), height: Some(2),
            source_format: None, mip_levels: Some(1),
            has_alpha: Some(true),
            rgba8: Some(vec![200, 200, 200, 80].repeat(4)),
            pixel_status: PropStatus::Converted,
            provenance: "synthetic".into(),
        }],
        collision: None, entities: Vec::new(),
        interior: InteriorExtension::default(),
        bounds: IrBounds::default(),
        provenance: Provenance::file("room.ydr", 0),
        diagnostics: Vec::new(),
    };
    // Glass panel across the garage opening.
    let mut a = asset(vec![panel(-12.0, -8.0, -1.0)]);
    let (cut, dropped, kept) = mark_portal_guard(
        &mut a, [0.0; 3], [0.0, 0.0, 0.0, 1.0], &quads, false);
    assert_eq!((cut, dropped, kept), (2, 2, 0),
        "portal glass: derived cut + visual dropped");
    assert!(a.submeshes[0].drop_derived_collision.iter().all(|m| *m));
    assert!(a.submeshes[0].drop_visual.iter().all(|m| *m));
    // Door-attached entity: visual kept.
    let mut a = asset(vec![panel(-12.0, -8.0, -1.0)]);
    let (_, dropped, _) = mark_portal_guard(
        &mut a, [0.0; 3], [0.0, 0.0, 0.0, 1.0], &quads, true);
    assert_eq!(dropped, 0, "door glass visual kept");
    // Partition glass outside the opening: collision kept.
    let mut a = asset(vec![panel(-20.0, -16.0, -1.0)]);
    let (cut, dropped, kept) = mark_portal_guard(
        &mut a, [0.0; 3], [0.0, 0.0, 0.0, 1.0], &quads, false);
    assert_eq!((cut, dropped, kept), (0, 0, 2),
        "partition glass keeps collision");
}

/// _v15 prop-top filter (E): isolated raised seat component
/// dropped from derived collision only; floor band, wide
/// stair tread, carlift platform and at-band patch stay.
#[test]
fn prop_top_derived_filter() {
    use super::pipeline::mark_prop_top_derived;
    let quad = |x0: f32, y0: f32, x1: f32, y1: f32, z: f32, base: u32| {
        (vec![[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]],
         vec![base, base + 1, base + 2, base, base + 2, base + 3])
    };
    let mut positions = Vec::new();
    let mut indices = Vec::new();
    // Floor band z=4.65 (10x10), seat 0.45x0.45 z=5.10,
    // tread 1.5x0.3 z=5.0, carlift 3x5 z=5.2, patch at band.
    for (x0, y0, x1, y1, z) in [
        (0.0, 0.0, 10.0, 10.0, 4.65),
        (2.0, 2.0, 2.45, 2.45, 5.10),
        (4.0, 2.0, 5.5, 2.3, 5.0),
        (6.0, 4.0, 9.0, 9.0, 5.2),
        (1.0, 8.0, 1.4, 8.4, 4.65),
    ] {
        let (p, idx) = quad(x0, y0, x1, y1, z, positions.len() as u32);
        positions.extend(p);
        indices.extend(idx);
    }
    let mut asset = IrAsset {
        name: Some("room5".into()),
        submeshes: vec![IrSubmesh {
            material_index: Some(0), source_shader_index: None,
            lod: "High".into(),
            normals: vec![[0.0, 0.0, 1.0]; positions.len()],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; positions.len()],
            colors: Vec::new(), indices,
            bounds: IrBounds::from_positions(&positions),
            positions, status: BTreeMap::new(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }],
        materials: vec![IrMaterial {
            name: "mat".into(), shader_file: Some("default.sps".into()),
            base_color: None, diffuse_texture: Some("tex".into()),
            texture_slots: BTreeMap::new(), alpha: None,
            blend: "opaque".into(), flags: Vec::new(),
            unsupported_props: Vec::new(), status: BTreeMap::new(),
        }],
        textures: Vec::new(), collision: None, entities: Vec::new(),
        interior: InteriorExtension::default(),
        bounds: IrBounds::default(),
        provenance: Provenance::file("room5.ydr", 0),
        diagnostics: Vec::new(),
    };
    let (comps, tris, area, examples) = mark_prop_top_derived(&mut asset);
    assert_eq!((comps, tris), (1, 2),
        "only the seat component dropped: {examples:?}");
    assert!(area < 0.6 && area > 0.15, "seat area {area}");
    let marks = &asset.submeshes[0].drop_derived_collision;
    assert_eq!(marks.iter().filter(|m| **m).count(), 2);
    assert!(marks[2] && marks[3], "seat triangles (index 2,3) marked");
    assert!(!marks[0] && !marks[4] && !marks[6] && !marks[8],
        "floor/tread/carlift/patch kept: {marks:?}");
}

/// _v15 COL localization (B): source collision triangles go
/// to the nearest part only; union preserved, total not
/// duplicated per part.
#[test]
fn collision_localized_per_part() {
    use super::pipeline::{collision_triangle_count, split_asset_bisect};
    let quad = |x0: f32| {
        let positions = vec![[x0, 0.0, 0.0], [x0 + 1.0, 0.0, 0.0],
                             [x0 + 1.0, 1.0, 0.0], [x0, 1.0, 0.0]];
        IrSubmesh {
            material_index: Some(0), source_shader_index: None,
            lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; 4],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 4],
            colors: Vec::new(), indices: vec![0, 1, 2, 0, 2, 3],
            bounds: IrBounds::from_positions(&positions),
            positions, status: BTreeMap::new(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let mut asset = cube_asset("shell", "wall_tex", true);
    asset.submeshes = vec![quad(0.0), quad(100.0)];
    asset.collision = Some(IrCollision {
        node_type: "BoundComposite".into(),
        vertices: vec![
            [0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0],
            [100.0, 0.0, 0.0], [101.0, 0.0, 0.0], [100.0, 1.0, 0.0],
        ],
        primitives: vec![
            IrCollisionPrimitive { kind: "Triangle".into(),
                vertex_indices: vec![0, 1, 2], radius: None,
                material_index: Some(0), room_id: None },
            IrCollisionPrimitive { kind: "Triangle".into(),
                vertex_indices: vec![3, 4, 5], radius: None,
                material_index: Some(0), room_id: None },
        ],
        bounds: IrBounds::default(), children: Vec::new(),
        status: PropStatus::Native,
    });
    assert_eq!(collision_triangle_count(&asset), 2);
    let parts = split_asset_bisect(&asset, "shell_v15", 10);
    assert_eq!(parts.len(), 2, "two localized parts");
    let counts: Vec<usize> = parts.iter()
        .map(|(_, a, _, _)| collision_triangle_count(a)).collect();
    assert_eq!(counts, vec![1, 1],
        "each part carries only its nearest collision triangle");
}

/// _v15 marks survive split_submesh_capped (Morton reorder).
#[test]
fn tri_marks_survive_split() {
    let mut positions = Vec::new();
    let mut indices = Vec::new();
    for i in 0..100 {
        let x = i as f32;
        let b = positions.len() as u32;
        positions.extend([[x, 0.0, 0.0], [x + 0.5, 0.0, 0.0], [x, 0.5, 0.0]]);
        indices.extend([b, b + 1, b + 2]);
    }
    let mut sub = IrSubmesh {
        material_index: Some(0), source_shader_index: None,
        lod: "High".into(),
        normals: vec![[0.0, 0.0, 1.0]; positions.len()],
        tangents: Vec::new(), uvs: vec![[0.0, 0.0]; positions.len()],
        colors: Vec::new(), indices,
        bounds: IrBounds::from_positions(&positions),
        positions, status: BTreeMap::new(),
        suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
        drop_derived_collision: Vec::new(),
    };
    sub.ensure_tri_marks();
    sub.suppress_backface_copy[7] = true;
    sub.drop_visual[42] = true;
    sub.drop_derived_collision[99] = true;
    let chunks = split_submesh_capped(&sub, 30, 1000);
    assert!(chunks.len() > 1);
    let count = |f: &dyn Fn(&IrSubmesh) -> &Vec<bool>| -> usize {
        chunks.iter().flat_map(|c| f(c).iter()).filter(|m| **m).count()
    };
    assert_eq!(count(&|c| &c.suppress_backface_copy), 1);
    assert_eq!(count(&|c| &c.drop_visual), 1);
    assert_eq!(count(&|c| &c.drop_derived_collision), 1);
    for c in &chunks {
        assert_eq!(c.suppress_backface_copy.len(), c.indices.len() / 3);
    }
}
