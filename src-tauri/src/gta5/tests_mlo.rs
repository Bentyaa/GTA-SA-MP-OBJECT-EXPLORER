//! Phase 15 stage 1 MLO tests. Archetype fixture follows the CW-XML
//! schema proven in szio (no real archetype XML sample in workspace:
//! UNVERIFIED against real exports). Instance fixture mirrors the
//! real Sollumz test_mlo.ymap.xml fields.

use super::mlo::*;
use super::SupportStatus;

const MLO_YTYP: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<CMapTypes>
 <archetypes>
  <Item type="CBaseArchetypeDef"><name>prop_chair</name></Item>
  <Item type="CMloArchetypeDef">
   <lodDist value="100"/><flags value="0"/>
   <bbMin x="-10" y="-10" z="0"/><bbMax x="10" y="10" z="6"/>
   <bsCentre x="0" y="0" z="3"/><bsRadius value="15"/>
   <name>test_interior</name>
   <textureDictionary>test_interior_txd</textureDictionary>
   <drawableDictionary>test_interior</drawableDictionary>
   <physicsDictionary>test_interior</physicsDictionary>
   <assetType>ASSET_TYPE_MLO</assetType><assetName>test_interior</assetName>
   <mloFlags value="0"/>
   <entities>
    <Item type="CEntityDef">
     <archetypeName>test_interior_shell</archetypeName><flags value="0"/>
     <guid value="1001"/><position x="0" y="0" z="0"/>
     <rotation x="0" y="0" z="0" w="1"/>
     <scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/>
     <lodDist value="100"/><extensions/>
    </Item>
    <Item type="CEntityDef">
     <archetypeName>prop_door_01</archetypeName><flags value="0"/>
     <guid value="1002"/><position x="2" y="0" z="1"/>
     <rotation x="0" y="0" z="0.7071068" w="0.7071068"/>
     <scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/>
     <lodDist value="50"/>
     <extensions>
      <Item type="CExtensionDefDoor">
       <enableLimitAngle value="true"/><startsLocked value="false"/>
       <canBreak value="true"/><limitAngle value="1.5"/>
       <doorTargetRatio value="0"/><audioHash>door_wood</audioHash>
      </Item>
     </extensions>
    </Item>
    <Item type="CEntityDef">
     <archetypeName>prop_lamp</archetypeName><flags value="0"/>
     <guid value="1003"/><position x="-3" y="2" z="2"/>
     <rotation x="0" y="0" z="0" w="1"/>
     <scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/>
     <lodDist value="50"/><extensions/>
    </Item>
   </entities>
   <rooms>
    <Item type="CMloRoomDef">
     <name>limbo</name><bbMin x="-10" y="-10" z="0"/><bbMax x="10" y="10" z="6"/>
     <blend value="1"/><timecycleName/><secondaryTimecycleName/>
     <flags value="0"/><portalCount value="1"/><floorId value="0"/>
     <exteriorVisibiltyDepth value="-1"/><attachedObjects>0</attachedObjects>
    </Item>
    <Item type="CMloRoomDef">
     <name>living</name><bbMin x="-5" y="-5" z="0"/><bbMax x="5" y="5" z="3"/>
     <blend value="1"/><timecycleName>INT_LIVING</timecycleName>
     <secondaryTimecycleName/><flags value="0"/><portalCount value="1"/>
     <floorId value="0"/><exteriorVisibiltyDepth value="2"/>
     <attachedObjects>2</attachedObjects>
    </Item>
   </rooms>
   <portals>
    <Item type="CMloPortalDef">
     <roomFrom value="0"/><roomTo value="1"/><flags value="0"/>
     <mirrorPriority value="0"/><opacity value="0"/><audioOcclusion value="0"/>
     <corners>
      <Item>2, -0.5, 0</Item><Item>2, 0.5, 0</Item>
      <Item>2, 0.5, 2.2</Item><Item>2, -0.5, 2.2</Item>
     </corners>
     <attachedObjects>1</attachedObjects>
    </Item>
   </portals>
   <entitySets>
    <Item type="CMloEntitySet"><name>default</name>
     <locations>0</locations><entities/></Item>
   </entitySets>
   <timecycleModifiers>
    <Item type="CMloTimeCycleModifier"><name>mod1</name>
     <sphere x="0" y="0" z="2" w="5"/><percentage value="0.5"/>
     <range value="10"/><startHour value="0"/><endHour value="23"/></Item>
   </timecycleModifiers>
  </Item>
 </archetypes>
 <name>test_interior_types</name>
</CMapTypes>"#;

#[test]
fn mlo_archetype_multi_room_portal_door() {
    let (status, archs, diags) = parse_mlo_archetypes("test.ytyp.xml", MLO_YTYP.as_bytes());
    assert_eq!(status, SupportStatus::PartiallySupported);
    assert!(diags.is_empty(), "{diags:?}");
    assert_eq!(archs.len(), 1);
    let a = &archs[0];
    assert_eq!(a.name, "test_interior");
    assert_eq!(a.rooms.len(), 2);
    assert_eq!(a.portals.len(), 1);
    assert_eq!(a.entities.len(), 3);
    assert_eq!(a.rooms[1].timecycle_name.as_deref(), Some("INT_LIVING"));
    assert_eq!(a.portals[0].room_from, Some(0));
    assert_eq!(a.portals[0].room_to, Some(1));
    assert_eq!(a.portals[0].corners.len(), 4);
    // Membership only from attachedObjects declarations.
    assert_eq!(a.entities[0].room_index, Some(0));
    assert_eq!(a.entities[2].room_index, Some(1));
    assert_eq!(a.entities[1].room_index, None);
    assert_eq!(a.entities[1].portal_index, Some(0));
    let door = a.entities[1].door.as_ref().expect("door extension");
    assert_eq!(door.starts_locked, Some(false));
    assert_eq!(door.audio_hash.as_deref(), Some("door_wood"));
    assert!(a.diagnostics.is_empty(), "{:?}", a.diagnostics);

    let interior = reconstruct(a);
    assert_eq!(interior.rooms[0].entity_indices, vec![0]);
    assert_eq!(interior.rooms[1].entity_indices, vec![2]);
    assert_eq!(interior.rooms[0].portal_indices, vec![0]);
    assert_eq!(interior.door_entity_indices, vec![1]);
    assert_eq!(interior.unassigned_entity_indices, vec![1]);
}

#[test]
fn mlo_instance_real_sample_fields() {
    // Mirrors Sollumz tests/assets/cwxml/ymap/test_mlo.ymap.xml.
    let xml = r#"<CMapData><name>test_mlo</name><entities>
     <Item type="CMloInstanceDef">
      <archetypeName>test_interior</archetypeName><flags value="1572872"/>
      <guid value="3000000002"/><position x="250" y="220" z="105"/>
      <rotation x="0" y="0" z="-0.17364794" w="0.9848078"/>
      <scaleXY value="1"/><scaleZ value="1"/><parentIndex value="0"/>
      <lodDist value="60"/><groupId value="0"/><floorId value="0"/>
      <defaultEntitySets/><numExitPortals value="6"/>
      <MLOInstflags value="0"/>
     </Item></entities></CMapData>"#;
    let (status, inst, _) = parse_mlo_instances("test_mlo.ymap.xml", xml.as_bytes());
    assert_eq!(status, SupportStatus::PartiallySupported);
    assert_eq!(inst.len(), 1);
    assert_eq!(inst[0].archetype_name.as_deref(), Some("test_interior"));
    assert_eq!(inst[0].num_exit_portals, Some(6));
    assert_eq!(inst[0].position, Some([250.0, 220.0, 105.0]));
}

#[test]
fn mlo_validation_and_malformed() {
    let bad = MLO_YTYP
        .replace("<roomTo value=\"1\"/>", "<roomTo value=\"9\"/>")
        .replace("<attachedObjects>2</attachedObjects>", "<attachedObjects>77</attachedObjects>")
        .replace("<name>living</name>", "<name>limbo</name>");
    let (_, archs, _) = parse_mlo_archetypes("bad.ytyp.xml", bad.as_bytes());
    let codes: Vec<&str> = archs[0].diagnostics.iter().map(|d| d.code).collect();
    assert!(codes.contains(&"mlo_portal_room_invalid"), "{codes:?}");
    assert!(codes.contains(&"mlo_room_attached_invalid"), "{codes:?}");
    assert!(codes.contains(&"mlo_room_duplicate_name"), "{codes:?}");

    let (status, archs, diags) = parse_mlo_archetypes("x.xml", b"<CMapTypes><archetypes>");
    assert_eq!(status, SupportStatus::Malformed);
    assert!(archs.is_empty() && !diags.is_empty());

    let (status, archs, diags) = parse_mlo_archetypes("x.xml", b"<Drawable/>");
    assert_eq!(status, SupportStatus::HeaderOnly);
    assert!(archs.is_empty());
    assert_eq!(diags[0].code, "mlo_not_ytyp");
}

#[test]
fn mlo_collision_association_and_validation_severity() {
    use super::model::{Bounds, BoundsNode, BoundsPolygon};
    let (_, archs, _) = parse_mlo_archetypes("t.ytyp.xml", MLO_YTYP.as_bytes());
    let arch = &archs[0];
    // No bounds resources: physics dict unresolved, room bounds refs.
    let col = associate_collision(arch, &[]);
    assert!(col.refs.iter().any(|r| r.source == "physics_dictionary"));
    assert_eq!(col.refs.iter().filter(|r| r.source == "room_bounds").count(), 2);
    assert!(col.diagnostics.iter()
        .any(|d| d.code == "mlo_collision_physics_unresolved"));
    // Bounds node named like physics dict + declared room_id.
    let node = BoundsNode {
        node_type: "Geometry".into(),
        bounds: Bounds { box_min: Some([-5.0, -5.0, 0.0]),
            box_max: Some([5.0, 5.0, 3.0]), sphere_center: None, sphere_radius: None },
        material_index: None, room_id: Some(1),
        vertices: vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
        polygons: vec![BoundsPolygon { kind: "Triangle".into(),
            vertex_indices: vec![0, 1, 2], radius: None, material_index: None }],
        children: Vec::new(),
    };
    let col = associate_collision(arch, &[("test_interior".into(), node.clone())]);
    let bounds_ref = col.refs.iter().find(|r| r.source == "bounds_node").unwrap();
    assert_eq!(bounds_ref.room_index, Some(1));
    assert_eq!(bounds_ref.polygon_count, 1);
    assert_eq!(bounds_ref.primitive_kinds, vec!["Triangle".to_string()]);
    assert!(!col.diagnostics.iter()
        .any(|d| d.code == "mlo_collision_physics_unresolved"));
    // Invalid room_id + duplicate bounds are diagnosed, not guessed.
    let mut bad = node.clone();
    bad.room_id = Some(9);
    let col = associate_collision(arch,
        &[("test_interior".into(), bad.clone()), ("test_interior".into(), bad)]);
    let codes: Vec<&str> = col.diagnostics.iter().map(|d| d.code).collect();
    assert!(codes.contains(&"mlo_collision_room_invalid"), "{codes:?}");
    assert!(codes.contains(&"mlo_collision_duplicate_bounds"), "{codes:?}");
    let issues = validation_issues(arch, &col);
    assert!(issues.iter().any(|i| i.severity == "error"
        && i.code == "mlo_collision_room_invalid"));
}

#[test]
fn mlo_load_path_folder_roundtrip() {
    let dir = std::env::temp_dir()
        .join(format!("gtoe-p15-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("test.ytyp.xml"), MLO_YTYP).unwrap();
    std::fs::write(dir.join("test_mlo.ymap.xml"),
        "<CMapData><entities><Item type=\"CMloInstanceDef\">\
         <archetypeName>test_interior</archetypeName>\
         <numExitPortals value=\"6\"/></Item></entities></CMapData>").unwrap();
    let result = load_mlo_path(&dir.to_string_lossy()).unwrap();
    assert_eq!(result.interiors.len(), 1);
    assert_eq!(result.instances.len(), 1);
    assert_eq!(result.interiors[0].reconstructed.rooms.len(), 2);
    // JSON serializable (save/load surface for the UI state).
    let json = serde_json::to_string(&result).unwrap();
    assert!(json.contains("test_interior"));
    let _ = std::fs::remove_dir_all(&dir);
    assert!(load_mlo_path("/nonexistent-p15-path").is_err());
}
