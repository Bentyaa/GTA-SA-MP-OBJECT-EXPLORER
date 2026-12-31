//! P13-2/P13-4 tests: synthetic CodeWalker XML fixtures shaped from
//! the real Sollumz/szio samples, plus ignored probes over Bent's
//! real XML + binary stream samples (env GTA5_XML_DIR / GTA5_SAMPLE_DIR).

use super::cwxml::parse_cwxml;
use super::graph::build_graph;
use super::model::ParsedResource;
use super::segment::{extract_name_strings, inspect_rsc7_segment};
use super::SupportStatus;

const DRAWABLE_XML: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<Drawable>
  <Name>test_cube</Name>
  <BoundingSphereCenter x="0" y="0" z="1"/>
  <BoundingSphereRadius value="2"/>
  <BoundingBoxMin x="-1" y="-1" z="0"/>
  <BoundingBoxMax x="1" y="1" z="2"/>
  <ShaderGroup>
    <TextureDictionary>
      <Item><Name>embedded_tex</Name><Width value="64"/><Height value="32"/>
      <MipLevels value="1"/><Format>D3DFMT_DXT1</Format><FileName>embedded_tex.dds</FileName></Item>
    </TextureDictionary>
    <Shaders>
      <Item><Name>default</Name><FileName>default.sps</FileName><RenderBucket value="1"/>
        <Parameters>
          <Item name="DiffuseSampler" type="Texture"><Name>embedded_tex</Name></Item>
          <Item name="BumpSampler" type="Texture"><Name>external_bump</Name></Item>
          <Item name="matMaterialColorScale" type="Vector" x="1" y="0" z="0" w="1"/>
        </Parameters>
      </Item>
    </Shaders>
  </ShaderGroup>
  <DrawableModelsHigh>
    <Item><HasSkin value="0"/><BoneIndex value="0"/>
      <Geometries><Item>
        <ShaderIndex value="0"/>
        <BoundingBoxMin x="-1" y="-1" z="0"/><BoundingBoxMax x="1" y="1" z="2"/>
        <VertexBuffer><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
        <Data>
          -1 -1 0   0 0 -1   255 0 0 255   0 1
           1 -1 0   0 0 -1   0 255 0 255   1 1
           1  1 0   0 0 -1   0 0 255 128   1 0
        </Data></VertexBuffer>
        <IndexBuffer><Data>0 1 2</Data></IndexBuffer>
      </Item></Geometries>
    </Item>
  </DrawableModelsHigh>
  <Bounds type="Box">
    <BoxMin x="-1" y="-1" z="0"/><BoxMax x="1" y="1" z="2"/>
    <SphereCenter x="0" y="0" z="1"/><SphereRadius value="2"/>
    <MaterialIndex value="3"/><RoomID value="1"/>
  </Bounds>
</Drawable>"#;

#[test]
fn cwxml_drawable_deep_parse() {
    let parsed = parse_cwxml("test_cube.ydr.xml", DRAWABLE_XML.as_bytes());
    assert_eq!(parsed.status, SupportStatus::PartiallySupported);
    let ParsedResource::Drawable(d) = &parsed.resource else { panic!("not drawable") };
    assert_eq!(d.name.as_deref(), Some("test_cube"));
    assert_eq!(d.bounds.box_max, Some([1.0, 1.0, 2.0]));
    assert_eq!(d.embedded_textures.len(), 1);
    assert_eq!(d.embedded_textures[0].format.as_deref(), Some("D3DFMT_DXT1"));
    assert_eq!(d.materials[0].texture_names(), vec!["embedded_tex", "external_bump"]);
    let geo = &d.models[0].geometries[0];
    assert_eq!(geo.positions.len(), 3);
    assert_eq!(geo.positions[1], [1.0, -1.0, 0.0]);
    assert_eq!(geo.normals[0], [0.0, 0.0, -1.0]);
    assert_eq!(geo.colours0[2], [0, 0, 255, 128]);
    assert_eq!(geo.texcoords0[0], [0.0, 1.0]);
    assert_eq!(geo.indices, vec![0, 1, 2]);
    let bounds = d.bounds_node.as_ref().unwrap();
    assert_eq!(bounds.node_type, "Box");
    assert_eq!(bounds.material_index, Some(3));
    assert_eq!(bounds.room_id, Some(1));
}

#[test]
fn cwxml_texture_dictionary_and_bounds() {
    let ytd = parse_cwxml("txd.ytd.xml", br#"<TextureDictionary>
      <Item><Name>test_image</Name><Width value="64"/><Height value="64"/>
      <MipLevels value="1"/><Format>D3DFMT_DXT5</Format><FileName>test_image.dds</FileName></Item>
    </TextureDictionary>"#);
    let ParsedResource::TextureDictionary { textures } = &ytd.resource else { panic!() };
    assert_eq!(textures[0].width, Some(64));
    assert_eq!(textures[0].format.as_deref(), Some("D3DFMT_DXT5"));

    let ybn = parse_cwxml("test_bounds.ybn.xml", br#"<BoundsFile>
      <Bounds type="Composite"><BoxMin x="-1" y="-1" z="-1"/><BoxMax x="1" y="1" z="1"/>
      <Children><Item type="GeometryBVH">
        <BoxMin x="-1" y="-1" z="-1"/><BoxMax x="1" y="1" z="1"/>
        <Vertices>0, 0, 0.5
        0, 0, -0.5
        1, 0, 0</Vertices>
        <Polygons><Capsule m="0" v1="0" v2="1" radius="0.25"/><Triangle m="1" v1="0" v2="1" v3="2"/></Polygons>
      </Item></Children></Bounds></BoundsFile>"#);
    let ParsedResource::Bounds { root } = &ybn.resource else { panic!() };
    assert_eq!(root.node_type, "Composite");
    let child = &root.children[0];
    assert_eq!(child.vertices.len(), 3);
    assert_eq!(child.polygons[0].kind, "Capsule");
    assert_eq!(child.polygons[0].radius, Some(0.25));
    assert_eq!(child.polygons[1].vertex_indices, vec![0, 1, 2]);
}

const YMAP_XML: &str = r#"<CMapData>
  <name>test_mlo</name><parent>test_mlo_parent</parent>
  <entitiesExtentsMin x="230" y="200" z="95"/><entitiesExtentsMax x="270" y="240" z="115"/>
  <entities>
    <Item type="CMloInstanceDef"><archetypeName>test_interior</archetypeName>
      <position x="250" y="220" z="105"/>
      <rotation x="0" y="0" z="-0.17364794" w="0.9848078"/>
      <scaleXY value="1"/><scaleZ value="1"/><parentIndex value="0"/>
      <guid value="3000000002"/><lodDist value="60"/></Item>
    <Item type="CEntityDef"><archetypeName>missing_arch</archetypeName>
      <position x="1" y="2" z="3"/><rotation x="0" y="0" z="0" w="1"/></Item>
  </entities></CMapData>"#;

const YTYP_XML: &str = r#"<CMapTypes><name>test_types</name><archetypes>
  <Item type="CBaseArchetypeDef"><name>test_interior</name>
    <textureDictionary>test_txd</textureDictionary>
    <drawableDictionary>test_ydd</drawableDictionary>
    <physicsDictionary>test_physics</physicsDictionary>
    <bbMin x="-1" y="-1" z="0"/><bbMax x="1" y="1" z="2"/>
    <bsCentre x="0" y="0" z="1"/><bsRadius value="2"/></Item>
</archetypes></CMapTypes>"#;

#[test]
fn cwxml_map_and_archetypes() {
    let ymap = parse_cwxml("test_mlo.ymap.xml", YMAP_XML.as_bytes());
    let ParsedResource::MapData(map) = &ymap.resource else { panic!() };
    assert_eq!(map.parent.as_deref(), Some("test_mlo_parent"));
    assert_eq!(map.entities.len(), 2);
    assert_eq!(map.entities[0].position, Some([250.0, 220.0, 105.0]));
    assert_eq!(map.entities[0].guid, Some(3_000_000_002));
    let ytyp = parse_cwxml("test.ytyp.xml", YTYP_XML.as_bytes());
    let ParsedResource::MapTypes(mt) = &ytyp.resource else { panic!() };
    assert_eq!(mt.archetypes[0].texture_dictionary.as_deref(), Some("test_txd"));
    assert_eq!(mt.archetypes[0].bounds.sphere_radius, Some(2.0));
}

#[test]
fn dependency_graph_resolution_and_diagnostics() {
    let resources = vec![
        parse_cwxml("test_mlo.ymap.xml", YMAP_XML.as_bytes()),
        parse_cwxml("test.ytyp.xml", YTYP_XML.as_bytes()),
        parse_cwxml("test_cube.ydr.xml", DRAWABLE_XML.as_bytes()),
    ];
    let known = vec!["test_txd.ytd".to_string(), "test_mlo_parent.ymap".to_string()];
    let graph = build_graph(&resources, &known);
    let edge = |rel: &str, to_suffix: &str| graph.edges.iter()
        .find(|e| e.relation == rel && e.to.ends_with(to_suffix)).unwrap();
    assert!(edge("entity_archetype", "test_interior").resolved);
    assert!(!edge("entity_archetype", "missing_arch").resolved);
    assert!(edge("map_parent", "test_mlo_parent").resolved);
    assert!(edge("archetype_texture_dictionary", "test_txd").resolved);
    assert!(!edge("archetype_drawable_dictionary", "test_ydd").resolved);
    assert!(edge("drawable_texture", "embedded_tex").resolved);
    assert!(!edge("drawable_texture", "external_bump").resolved);
    assert!(graph.diagnostics.iter().any(|d| d.code == "dependency_missing"));
    assert!(graph.diagnostics.iter().any(|d| d.code == "dependency_unresolved"));
    assert!(!graph.diagnostics.iter().any(|d| d.code == "dependency_circular"));
}

#[test]
fn dependency_graph_circular_parent() {
    let a = parse_cwxml("a.ymap.xml",
        b"<CMapData><name>map_a</name><parent>map_b</parent><entities/></CMapData>");
    let b = parse_cwxml("b.ymap.xml",
        b"<CMapData><name>map_b</name><parent>map_a</parent><entities/></CMapData>");
    let graph = build_graph(&[a, b], &["map_a.ymap".into(), "map_b.ymap".into()]);
    assert!(graph.diagnostics.iter().any(|d| d.code == "dependency_circular"),
        "{:?}", graph.diagnostics);
}

#[test]
fn cwxml_malformed_and_unknown_layout() {
    let bad = parse_cwxml("x.ydr.xml", b"<Drawable><Name>x</Drawable>");
    assert_eq!(bad.status, SupportStatus::Malformed);
    let unknown = parse_cwxml("x.ydr.xml", br#"<Drawable><DrawableModelsHigh><Item>
      <Geometries><Item><VertexBuffer>
      <Layout type="GTAV1"><Position/><MysteryAttr/></Layout>
      <Data>0 0 0 1</Data></VertexBuffer></Item></Geometries>
      </Item></DrawableModelsHigh></Drawable>"#);
    assert!(unknown.diagnostics.iter().any(|d| d.code == "vertex_layout_unknown"));
    let ParsedResource::Drawable(d) = &unknown.resource else { panic!() };
    assert!(d.models[0].geometries[0].positions.is_empty());
}

#[test]
fn segment_name_strings_filtered() {
    let payload = b"\x00\x01room1_lshh\x00@33cA\x00apa_mp_h_01_int_txd\x00short\x00DXT1\x00vw_int2_pattern\x00";
    let extracted = extract_name_strings(payload);
    let names: Vec<&str> = extracted.iter().map(|n| n.text.as_str()).collect();
    assert_eq!(names, vec!["room1_lshh", "apa_mp_h_01_int_txd", "vw_int2_pattern"]);
    // Stored-block RSC7 with name payload.
    let inner = b"test_interior\x00padding!";
    let mut stream = vec![1u8];
    stream.extend_from_slice(&(inner.len() as u16).to_le_bytes());
    stream.extend_from_slice(&(!(inner.len() as u16)).to_le_bytes());
    stream.extend_from_slice(inner);
    let mut data = Vec::new();
    data.extend_from_slice(b"RSC7");
    data.extend_from_slice(&2u32.to_le_bytes());
    data.extend_from_slice(&0x20000u32.to_le_bytes());
    data.extend_from_slice(&0x2000_0000u32.to_le_bytes());
    data.extend_from_slice(&stream);
    let info = inspect_rsc7_segment("x.ytyp", &data);
    assert_eq!(info.status, SupportStatus::PartiallySupported);
    assert_eq!(info.name_strings[0].text, "test_interior");
    assert!(info.diagnostics.iter().any(|d| d.code == "segment_split_proven_inner_unproven"));
}

/// Real-sample probe: GTA5_XML_DIR = folder tree with CodeWalker XML
/// (Sollumz/szio test assets). Every XML must deep-parse or carry an
/// honest diagnostic; drawable geometry counts are printed.
#[test]
#[ignore]
fn probe_real_cwxml_samples() {
    let dir = std::env::var("GTA5_XML_DIR").expect("set GTA5_XML_DIR");
    let mut stack = vec![std::path::PathBuf::from(dir)];
    let mut count = 0;
    while let Some(d) = stack.pop() {
        for entry in std::fs::read_dir(&d).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() { stack.push(path); continue; }
            if !path.to_string_lossy().ends_with(".xml") { continue; }
            let data = std::fs::read(&path).unwrap();
            let parsed = parse_cwxml(&path.file_name().unwrap().to_string_lossy(), &data);
            assert_ne!(parsed.status, SupportStatus::Malformed,
                "{} malformed: {:?}", path.display(), parsed.diagnostics);
            count += 1;
            println!("{} -> {:?} diags={}", path.display(), parsed.status, parsed.diagnostics.len());
        }
    }
    assert!(count > 0);
    println!("deep-parsed {count} real XML files");
}

/// Real-sample probe: GTA5_SAMPLE_DIR = ls_hills_house stream folder.
/// Binary RSC7 files must inflate and expose name strings where the
/// format stores them (YTYP/YMAP/YTD proven); no geometry claimed.
#[test]
#[ignore]
fn probe_real_rsc7_segments() {
    let dir = std::env::var("GTA5_SAMPLE_DIR").expect("set GTA5_SAMPLE_DIR");
    let mut count = 0;
    for entry in std::fs::read_dir(&dir).unwrap().flatten() {
        let path = entry.path();
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        if name.ends_with(".ymf") { continue; }
        let data = std::fs::read(&path).unwrap();
        let info = inspect_rsc7_segment(&name, &data);
        assert_eq!(info.status, SupportStatus::PartiallySupported, "{name}: {:?}", info.diagnostics);
        println!("{name} inflated={:?} names={} first={:?}",
            info.inflated_bytes, info.name_strings.len(),
            info.name_strings.first().map(|n| n.text.as_str()));
        count += 1;
    }
    assert!(count > 0);
}
