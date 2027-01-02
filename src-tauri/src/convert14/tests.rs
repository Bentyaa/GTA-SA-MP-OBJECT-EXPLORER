//! P14 stage 1 tests: synthetic fixtures + CW-XML drawable end-to-end
//! + ignored real-sample probe (binary ls_hills_house: conversion must
//! honestly report undecoded, never invent geometry).

use super::geometry::GeometryOptions;
use super::ir::PropStatus;
use super::{convert_resource, material, texture};
use crate::gta5::cwxml::parse_cwxml;
use crate::gta5::model::{Geometry, Material, ParsedResource, ShaderParameter, TextureInfo};
use crate::gta5::Provenance;

fn prov() -> Provenance {
    Provenance::file("fixture.ydr.xml", 0)
}

const DRAWABLE_XML: &str = r#"<?xml version="1.0"?>
<Drawable><Name>cube</Name>
<BoundingBoxMin x="-1" y="-1" z="0"/><BoundingBoxMax x="1" y="1" z="2"/>
<ShaderGroup>
<TextureDictionary><Item><Name>wall</Name><Width value="64"/><Height value="64"/>
<MipLevels value="4"/><Format>D3DFMT_DXT5</Format><FileName>wall.dds</FileName></Item></TextureDictionary>
<Shaders><Item><Name>default</Name><FileName>default.sps</FileName><RenderBucket value="0"/>
<Parameters>
<Item name="DiffuseSampler" type="Texture"><Name>wall</Name></Item>
<Item name="BumpSampler" type="Texture"><Name>wall_n</Name></Item>
<Item name="matMaterialColorScale" type="Vector" x="1" y="0.5" z="0.25" w="0.8"/>
</Parameters></Item></Shaders></ShaderGroup>
<DrawableModelsHigh><Item><HasSkin value="0"/><Geometries><Item>
<ShaderIndex value="0"/>
<VertexBuffer><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
<Data>
-1 -1 0  0 0 1  255 255 255 255  0 1
 1 -1 0  0 0 2  255 0 0 128     1 1
 1  1 0  0 0 1  0 255 0 255     1 0
-1  1 0  0 0 1  0 0 255 255     0 0
</Data></VertexBuffer>
<IndexBuffer><Data>0 1 2 0 2 3</Data></IndexBuffer>
</Item></Geometries></Item></DrawableModelsHigh>
<Bounds type="Box"><BoxMin x="-1" y="-1" z="0"/><BoxMax x="1" y="1" z="2"/>
<MaterialIndex value="3"/><RoomID value="7"/></Bounds>
</Drawable>"#;

#[test]
fn drawable_xml_to_ir_identity_axes_and_uv() {
    let parsed = parse_cwxml("cube.ydr.xml", DRAWABLE_XML.as_bytes());
    let assets = convert_resource(&parsed.resource, prov(), GeometryOptions::default());
    let a = &assets[0];
    assert_eq!(a.submeshes.len(), 1);
    let s = &a.submeshes[0];
    // Identity axis mapping GTA V -> GTA SA (both X east/Y north/Z up).
    assert_eq!(s.positions[1], [1.0, -1.0, 0.0]);
    assert_eq!(s.indices, vec![0, 1, 2, 0, 2, 3], "winding preserved");
    assert_eq!(s.uvs[0], [0.0, 1.0], "no V flip for SA target");
    assert_eq!(s.normals[1], [0.0, 0.0, 1.0], "renormalised");
    assert_eq!(s.colors[1], [255, 0, 0, 128]);
    assert_eq!(s.material_index, Some(0));
    assert_eq!(s.bounds.max, Some([1.0, 1.0, 0.0]));
    assert_eq!(s.status["positions"], PropStatus::Native);
    assert_eq!(s.status["tangents"], PropStatus::Missing);
    // Material mapping.
    let m = &a.materials[0];
    assert_eq!(m.diffuse_texture.as_deref(), Some("wall"));
    assert_eq!(m.base_color, Some([1.0, 0.5, 0.25, 0.8]));
    assert_eq!(m.alpha, Some(0.8));
    assert_eq!(m.blend, "opaque");
    assert!(m.unsupported_props.iter().any(|p| p.contains("BumpSampler")));
    assert!(a.diagnostics.iter().any(|d| d.code == "material_props_unsupported"));
    // Texture metadata, pixels honestly missing from XML path.
    assert_eq!(a.textures[0].width, Some(64));
    assert_eq!(a.textures[0].has_alpha, Some(true));
    assert_eq!(a.textures[0].pixel_status, PropStatus::Missing);
    // Collision + Phase 15 room id carried.
    assert_eq!(a.collision.as_ref().unwrap().node_type, "Box");
    assert_eq!(a.interior.room_ids, vec![7]);
}

#[test]
fn uv_v_flip_option_for_glb_consumers() {
    let parsed = parse_cwxml("cube.ydr.xml", DRAWABLE_XML.as_bytes());
    let opts = GeometryOptions { uv_v_flip: true, scale: 2.0 };
    let assets = convert_resource(&parsed.resource, prov(), opts);
    let s = &assets[0].submeshes[0];
    assert_eq!(s.uvs[0], [0.0, 0.0]);
    assert_eq!(s.positions[1], [2.0, -2.0, 0.0]);
    assert_eq!(s.status["uvs"], PropStatus::Converted);
}

#[test]
fn geometry_diagnostics_drop_bad_triangles() {
    let geo = Geometry {
        shader_index: Some(9),
        layout: "GTAV1".into(),
        attributes: vec!["Position".into(), "Tangent".into(), "TexCoord1".into()],
        positions: vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [f32::NAN, 0.0, 0.0]],
        normals: vec![],
        colours0: vec![],
        texcoords0: vec![],
        indices: vec![0, 1, 2, 0, 0, 1, 0, 1, 99, 0, 1, 3, 7],
        bounds: Default::default(),
    };
    let mut diags = Vec::new();
    let s = super::geometry::convert_geometry(&geo, "High", 1, GeometryOptions::default(), &mut diags);
    assert_eq!(s.indices, vec![0, 1, 2], "only the valid triangle survives");
    assert_eq!(s.material_index, None);
    for code in [
        "geometry_non_finite", "geometry_missing_normals", "geometry_missing_uv",
        "geometry_tangents_not_extracted", "geometry_extra_uv_sets",
        "geometry_invalid_indices", "geometry_degenerate_triangles",
        "geometry_non_finite_triangles", "geometry_index_remainder",
        "geometry_shader_index_out_of_range",
    ] {
        assert!(diags.iter().any(|d| d.code == code), "missing {code}: {diags:?}");
    }
    assert_eq!(s.status["tangents"], PropStatus::Unsupported);
}

fn dds(fourcc: &[u8; 4], w: u32, h: u32, payload: &[u8]) -> Vec<u8> {
    let mut b = vec![0u8; 128];
    b[0..4].copy_from_slice(b"DDS ");
    b[12..16].copy_from_slice(&h.to_le_bytes());
    b[16..20].copy_from_slice(&w.to_le_bytes());
    b[28..32].copy_from_slice(&1u32.to_le_bytes());
    b[80..84].copy_from_slice(&0x4u32.to_le_bytes());
    b[84..88].copy_from_slice(fourcc);
    b.extend_from_slice(payload);
    b
}

#[test]
fn dds_dxt1_decode_and_bc7_unsupported() {
    // One DXT1 block: c0=red 0xF800, c1=blue 0x001F, all indices 0.
    let block = [0x00, 0xF8, 0x1F, 0x00, 0, 0, 0, 0];
    let mut diags = Vec::new();
    let tex = texture::decode_dds("red", &dds(b"DXT1", 4, 4, &block), &mut diags);
    assert_eq!(tex.pixel_status, PropStatus::Converted);
    let rgba = tex.rgba8.unwrap();
    assert_eq!(rgba.len(), 4 * 4 * 4);
    assert_eq!(&rgba[0..4], &[255, 0, 0, 255]);
    // BC7 via DX10 fourCC: unsupported, no invented pixels.
    let tex = texture::decode_dds("bc7", &dds(b"DX10", 4, 4, &[0u8; 16]), &mut diags);
    assert_eq!(tex.pixel_status, PropStatus::Unsupported);
    assert!(tex.rgba8.is_none());
    assert!(diags.iter().any(|d| d.code == "texture_format_unsupported"));
    // Malformed.
    let tex = texture::decode_dds("bad", b"nope", &mut diags);
    assert_eq!(tex.pixel_status, PropStatus::Unsupported);
}

#[test]
fn texture_duplicates_by_name_and_hash() {
    let info = |name: &str| TextureInfo {
        name: name.into(), width: Some(4), height: Some(4), mip_levels: Some(1),
        format: Some("D3DFMT_DXT1".into()), file_name: None, usage: None,
    };
    let mut a = texture::convert_texture_info(&info("Wall"), "x");
    let mut b = texture::convert_texture_info(&info("wall"), "y");
    let mut c = texture::convert_texture_info(&info("other"), "z");
    a.rgba8 = Some(vec![1, 2, 3, 255]);
    b.rgba8 = Some(vec![9, 9, 9, 255]);
    c.rgba8 = Some(vec![1, 2, 3, 255]);
    let groups = texture::find_duplicates(&[a, b, c]);
    assert!(groups.contains(&vec![0, 1]), "name dup: {groups:?}");
    assert!(groups.contains(&vec![0, 2]), "hash dup: {groups:?}");
}

#[test]
fn material_blend_heuristics_and_fallback() {
    let mat = |shader: &str, bucket: u32| Material {
        name: "m".into(),
        shader_file: Some(shader.into()),
        render_bucket: Some(bucket),
        parameters: vec![ShaderParameter {
            name: "SpecularSampler".into(), kind: "Texture".into(),
            texture_name: Some("spec".into()), vector: None,
        }],
    };
    let mut diags = Vec::new();
    assert_eq!(material::convert_material(&mat("cutout.sps", 0), &mut diags).blend, "alpha_test");
    assert_eq!(material::convert_material(&mat("decal.sps", 0), &mut diags).blend, "alpha_blend");
    assert_eq!(material::convert_material(&mat("glass.sps", 0), &mut diags).blend, "alpha_blend");
    assert_eq!(material::convert_material(&mat("glass_env.sps", 0), &mut diags).blend, "alpha_blend");
    assert_eq!(material::convert_material(&mat("alpha.sps", 0), &mut diags).blend, "alpha_blend");
    let glass = material::convert_material(&mat("glass.sps", 0), &mut diags);
    assert!(glass.flags.iter().any(|f| f == "glass"));
    assert_eq!(material::convert_material(&mat("default.sps", 2), &mut diags).blend, "alpha_blend");
    let m = material::convert_material(&mat("emissive.sps", 0), &mut diags);
    assert_eq!(m.blend, "opaque");
    assert!(m.flags.iter().any(|f| f.contains("emissive")));
    assert_eq!(m.diffuse_texture, None);
    assert_eq!(m.status["diffuse_texture"], PropStatus::Missing);
}

#[test]
fn material_color_scale_scalar_expands_to_grey_tint_preserved() {
    // Phase 18 in-game: matMaterialColorScale=[1,0,0,1] is a scalar
    // scale, not a red tint — read literally it produced ff0000ff
    // material colours (pink/red surfaces). [s,0,0,a] -> [s,s,s,a];
    // a genuine tint with g, b > 0 is unchanged (also asserted via
    // DRAWABLE_XML above: [1, 0.5, 0.25, 0.8] preserved).
    let mat = |v: [f32; 4]| Material {
        name: "m".into(),
        shader_file: Some("default.sps".into()),
        render_bucket: Some(0),
        parameters: vec![ShaderParameter {
            name: "matMaterialColorScale".into(), kind: "Vector".into(),
            texture_name: None, vector: Some(v),
        }],
    };
    let mut diags = Vec::new();
    assert_eq!(
        material::convert_material(&mat([1.0, 0.0, 0.0, 1.0]), &mut diags).base_color,
        Some([1.0, 1.0, 1.0, 1.0]),
        "scale 1 -> white, not red"
    );
    assert_eq!(
        material::convert_material(&mat([0.5, 0.0, 0.0, 0.8]), &mut diags).base_color,
        Some([0.5, 0.5, 0.5, 0.8]),
        "scale 0.5 -> grey, alpha kept"
    );
    assert_eq!(
        material::convert_material(&mat([1.0, 0.5, 0.25, 0.8]), &mut diags).base_color,
        Some([1.0, 0.5, 0.25, 0.8]),
        "genuine tint unchanged"
    );
    // r == 0 is not the scale pattern: preserved as-is.
    assert_eq!(
        material::convert_material(&mat([0.0, 0.0, 0.0, 1.0]), &mut diags).base_color,
        Some([0.0, 0.0, 0.0, 1.0])
    );
}

#[test]
fn undecoded_resource_converts_to_empty_ir_with_diagnostic() {
    let res = ParsedResource::Undecoded { label: "binary RSC7".into() };
    let assets = convert_resource(&res, prov(), GeometryOptions::default());
    assert!(assets[0].submeshes.is_empty());
    assert!(assets[0].diagnostics.iter().any(|d| d.code == "resource_not_convertible"));
}

/// Real-sample probe: GTA5_SAMPLE_DIR = ls_hills_house stream folder
/// (binary RSC7). Conversion of undecoded resources must stay honest.
#[test]
#[ignore]
fn probe_real_binary_samples_honest() {
    let dir = std::env::var("GTA5_SAMPLE_DIR").expect("set GTA5_SAMPLE_DIR");
    let mut count = 0;
    for entry in std::fs::read_dir(&dir).unwrap().flatten() {
        let path = entry.path();
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        if !(name.ends_with(".ydr") || name.ends_with(".ytd")) { continue; }
        let data = std::fs::read(&path).unwrap();
        let info = crate::gta5::resource::inspect_resource(&name, &data);
        println!("{name} status={:?}", info.status);
        count += 1;
    }
    assert!(count > 0);
}

/// _v12 floor-complete verdict (Bent _v11 fall-through audit):
/// upward alpha/glass/small triangles are floor/tread and must
/// collide; vertical glass/alpha and emissive lamp tops must
/// not. Regression for room4 25.12% / alpha-floor holes.
#[test]
fn collision_verdict_v12_floor_complete() {
    use super::export::{collision_triangle_verdict, CollisionTriVerdict};
    use super::ir::{InteriorExtension, IrAsset, IrBounds, IrMaterial, IrSubmesh};
    let mat = |flags: Vec<&str>, blend: &str| IrMaterial {
        name: "m".into(), shader_file: Some("default.sps".into()),
        base_color: None, diffuse_texture: Some("tex".into()),
        texture_slots: Default::default(), alpha: None,
        blend: blend.into(),
        flags: flags.iter().map(|f| f.to_string()).collect(),
        unsupported_props: vec![], status: Default::default(),
    };
    let sub = |positions: Vec<[f32; 3]>, material_index: usize| IrSubmesh {
        material_index: Some(material_index), source_shader_index: None,
        lod: "High".into(), positions, normals: vec![], tangents: vec![],
        uvs: vec![], colors: vec![], indices: vec![0, 1, 2],
        bounds: IrBounds::default(), status: Default::default(),
        suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
        drop_derived_collision: Vec::new(),
    };
    // Materials: 0 alpha-blend, 1 glass, 2 emissive, 3 opaque.
    let asset = IrAsset {
        name: Some("fixture".into()), submeshes: vec![],
        materials: vec![
            mat(vec![], "alpha_blend"), mat(vec!["glass"], "alpha_blend"),
            mat(vec!["emissive"], "opaque"), mat(vec![], "opaque"),
        ],
        textures: vec![], collision: None, entities: vec![],
        interior: InteriorExtension::default(), bounds: IrBounds::default(),
        provenance: prov(), diagnostics: vec![],
    };
    let floor = vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]];
    let small_floor = vec![[0.0, 0.0, 0.0], [0.1, 0.0, 0.0], [0.0, 0.1, 0.0]];
    let wall = vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]];
    let verdict = |positions: Vec<[f32; 3]>, m: usize| {
        collision_triangle_verdict(&asset, &sub(positions, m), [0, 1, 2])
    };
    assert_eq!(verdict(floor.clone(), 0), CollisionTriVerdict::KeptStructural,
        "alpha-class floor collides (_v11 hole)");
    assert_eq!(verdict(floor.clone(), 1), CollisionTriVerdict::KeptStructural,
        "horizontal glass floor collides");
    assert_eq!(verdict(small_floor, 3), CollisionTriVerdict::KeptStructural,
        "small stair tread (0.005 m2) collides (_v11 room4 hole)");
    assert_eq!(verdict(floor, 2), CollisionTriVerdict::DroppedEmissive,
        "emissive lamp top stays non-colliding");
    assert_eq!(verdict(wall.clone(), 1), CollisionTriVerdict::KeptGlassPanel,
        "_v14: 1x1 m vertical glass pane is a partition panel and collides; small/door glass covered in collision_verdict_v14_glass_panel");
    assert_eq!(verdict(wall, 3), CollisionTriVerdict::DroppedVertical,
        "vertical opaque: no derived wall collision");
}

/// _v14 terrain height-map exclusion (Bent gambar2: purple
/// "glass" floor = nxg_im_concrete31_h height map picked by
/// the _v13 blend-layer fallback). Height layers are never
/// diffuse; with no colour layer the material is flagged
/// terrain_no_colour_layer (untextured opaque floor colour
/// in the DFF writer); a real colour layer still wins.
#[test]
fn terrain_height_layer_never_diffuse() {
    let mat = |params: Vec<(&str, &str)>| Material {
        name: "terrain".into(),
        shader_file: Some("terrain_cb_w_4lyr.sps".into()),
        render_bucket: Some(0),
        parameters: params.into_iter().map(|(name, tex)| ShaderParameter {
            name: name.into(), kind: "Texture".into(),
            texture_name: Some(tex.into()), vector: None,
        }).collect(),
    };
    let mut diags = Vec::new();
    // Height + bump only (bengkel dt1_25_build_ns submesh5):
    // no diffuse, flagged, diagnosed.
    let m = material::convert_material(&mat(vec![
        ("HeightSampler", "nxg_im_concrete31_h"),
        ("BumpSampler", "nxg_im_concrete31_n"),
    ]), &mut diags);
    assert_eq!(m.diffuse_texture, None,
        "height map must not become diffuse: {:?}", m.diffuse_texture);
    assert!(m.flags.iter().any(|f| f == "terrain_no_colour_layer"),
        "flags: {:?}", m.flags);
    assert!(diags.iter().any(|d| d.code == "material_terrain_no_colour_layer"
        && d.message.contains("nxg_im_concrete31_h")), "{diags:?}");
    // `_h` suffix alone (innocent slot name) is also excluded.
    let m = material::convert_material(&mat(vec![
        ("LayerSampler", "nxg_im_concrete31_h"),
    ]), &mut diags);
    assert_eq!(m.diffuse_texture, None);
    // Real colour layer present: it wins over the height map.
    let m = material::convert_material(&mat(vec![
        ("HeightSampler", "nxg_im_concrete31_h"),
        ("LayerSampler", "im_concrete31"),
    ]), &mut diags);
    assert_eq!(m.diffuse_texture.as_deref(), Some("im_concrete31"));
    assert!(!m.flags.iter().any(|f| f == "terrain_no_colour_layer"));
}

/// _v14 glass partition collision (Bent: tembus kaca partisi
/// x=-13.83; YBN berlubang di sana): large glass panel in a
/// non-door asset keeps vertical collision; door-asset glass
/// and small glass stay dropped so doorways remain passable.
#[test]
fn collision_verdict_v14_glass_panel() {
    use super::export::{collision_triangle_verdict, CollisionTriVerdict};
    use super::ir::{InteriorExtension, IrAsset, IrBounds, IrMaterial, IrSubmesh};
    let glass_mat = IrMaterial {
        name: "glass".into(), shader_file: Some("glass.sps".into()),
        base_color: None, diffuse_texture: Some("diff".into()),
        texture_slots: Default::default(), alpha: None,
        blend: "alpha_blend".into(), flags: vec!["glass".into()],
        unsupported_props: vec![], status: Default::default(),
    };
    // Partition pane: 2 m wide, 2.2 m tall, in the x=-13.83 plane.
    let panel_positions = vec![
        [-13.83, 0.0, 0.0], [-13.83, 2.0, 0.0],
        [-13.83, 2.0, 2.2], [-13.83, 0.0, 2.2],
    ];
    let panel = IrSubmesh {
        material_index: Some(0), source_shader_index: None,
        lod: "High".into(), normals: vec![], tangents: vec![],
        uvs: vec![], colors: vec![], indices: vec![0, 1, 2, 0, 2, 3],
        bounds: IrBounds::from_positions(&panel_positions),
        positions: panel_positions, status: Default::default(),
        suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
        drop_derived_collision: Vec::new(),
    };
    let asset = |name: &str, source: &str| IrAsset {
        name: Some(name.into()), submeshes: vec![],
        materials: vec![glass_mat.clone()], textures: vec![],
        collision: None, entities: vec![],
        interior: InteriorExtension::default(), bounds: IrBounds::default(),
        provenance: Provenance::file(source, 0), diagnostics: vec![],
    };
    assert_eq!(
        collision_triangle_verdict(&asset("noyagarage_shell", "noyagarage_shell.ydr"),
            &panel, [0, 1, 2]),
        CollisionTriVerdict::KeptGlassPanel,
        "glass partition panel must collide (no pass-through)");
    assert_eq!(
        collision_triangle_verdict(&asset("bg_doormain", "bg_doormain.ydr"),
            &panel, [0, 1, 2]),
        CollisionTriVerdict::DroppedGlass,
        "door glass stays passable");
    // Part asset (name overwritten with part basename) still
    // recognised as door via provenance source.
    assert_eq!(
        collision_triangle_verdict(&asset("b_d_v14_s00_01", "bg_doorsecond.ydr"),
            &panel, [0, 1, 2]),
        CollisionTriVerdict::DroppedGlass,
        "door part glass stays passable via provenance");
    // Small glass (bottle/streetlight scale) stays dropped.
    let small_positions = vec![[0.0, 0.0, 0.0], [0.3, 0.0, 0.0], [0.0, 0.0, 0.4]];
    let small = IrSubmesh {
        bounds: IrBounds::from_positions(&small_positions),
        positions: small_positions, indices: vec![0, 1, 2],
        ..panel.clone()
    };
    assert_eq!(
        collision_triangle_verdict(&asset("room", "room.ydr"), &small, [0, 1, 2]),
        CollisionTriVerdict::DroppedGlass,
        "small glass prop: no invisible wall");
}

/// _v14/_v15 blueprint sheet: front-mirrored UV (u toward
/// viewer left) is flipped and the sheet is Decal mode
/// (single-sided, no mirror copy, lifted DECAL_OFFSET toward
/// the viewer off the board behind); a poster with identical
/// geometry is unchanged (double-sided, UV untouched).
#[test]
fn blueprint_sheet_flip_and_single_sided_poster_unchanged() {
    use super::export::{write_dff, DffOptions};
    use super::ir::{InteriorExtension, IrAsset, IrBounds, IrMaterial, IrSubmesh};
    let sheet = |tex: &str| {
        // Quad facing -Y (viewer south looking north, viewer
        // right = +X); u decreases with +X = mirrored front.
        let positions = vec![
            [0.0, 0.0, 0.0], [2.0, 0.0, 0.0],
            [2.0, 0.0, 2.0], [0.0, 0.0, 2.0],
        ];
        IrAsset {
            name: Some("sheet".into()),
            submeshes: vec![IrSubmesh {
                material_index: Some(0), source_shader_index: None,
                lod: "High".into(), normals: vec![[0.0, -1.0, 0.0]; 4],
                tangents: vec![],
                uvs: vec![[1.0, 1.0], [0.0, 1.0], [0.0, 0.0], [1.0, 0.0]],
                colors: vec![], indices: vec![0, 1, 2, 0, 2, 3],
                bounds: IrBounds::from_positions(&positions),
                positions, status: Default::default(),
                suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
                drop_derived_collision: Vec::new(),
            }],
            materials: vec![IrMaterial {
                name: "mat".into(), shader_file: Some("default.sps".into()),
                base_color: None, diffuse_texture: Some(tex.into()),
                texture_slots: Default::default(), alpha: None,
                blend: "opaque".into(), flags: vec![],
                unsupported_props: vec![], status: Default::default(),
            }],
            textures: vec![], collision: None, entities: vec![],
            interior: InteriorExtension::default(),
            bounds: IrBounds::default(), provenance: prov(),
            diagnostics: vec![],
        }
    };
    let (bytes, report) = write_dff(&sheet("BG_blueprint"), &DffOptions::default()).unwrap();
    assert!(report.diagnostics.iter().any(|d| d.code == "export_dff_blueprint_uv_flip"),
        "{:?}", report.diagnostics);
    let dff = crate::assets::dff::parse(&bytes).unwrap();
    let g = &dff.geometries[0];
    assert_eq!(g.triangles.len(), 2, "blueprint single-sided, no mirror copy");
    // _v15 Decal lift: every vertex 30 mm toward the viewer
    // (-Y) off the source plane.
    for p in &g.positions {
        assert!((p[1] + 0.030).abs() < 1e-6,
            "blueprint decal lift 30mm: pos {p:?}");
    }
    // Vertex at x=0 now u=0, vertex at x=2 now u=1 (reads
    // correctly for the south viewer).
    for (p, uv) in g.positions.iter().zip(&g.uvs[0]) {
        assert!((uv[0] - p[0] / 2.0).abs() < 1e-6,
            "blueprint u flipped: pos {p:?} uv {uv:?}");
    }
    let (bytes, report) = write_dff(&sheet("BG_poster1"), &DffOptions::default()).unwrap();
    assert!(!report.diagnostics.iter().any(|d| d.code == "export_dff_blueprint_uv_flip"));
    let dff = crate::assets::dff::parse(&bytes).unwrap();
    let g = &dff.geometries[0];
    assert_eq!(g.triangles.len(), 4, "poster keeps double-sided copy");
    assert!(g.uvs[0].iter().any(|uv| uv[0] == 1.0)
        && g.uvs[0].iter().any(|uv| uv[0] == 0.0),
        "poster UV unchanged: {:?}", g.uvs[0]);
}

/// _v14 post-emission dedup: back-face offset copy of one
/// sheet landing exactly on a parallel sheet 12 mm behind
/// must not emit a coplanar duplicate triangle.
#[test]
fn offset_copy_landing_on_parallel_sheet_deduped() {
    use super::export::{write_dff, DffOptions};
    use super::ir::{InteriorExtension, IrAsset, IrBounds, IrMaterial, IrSubmesh};
    let sheet = |z: f32| {
        let positions = vec![[0.0, 0.0, z], [1.0, 0.0, z], [0.0, 1.0, z]];
        IrSubmesh {
            material_index: Some(0), source_shader_index: None,
            lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; 3],
            tangents: vec![], uvs: vec![[0.0, 0.0]; 3], colors: vec![],
            indices: vec![0, 1, 2],
            bounds: IrBounds::from_positions(&positions),
            positions, status: Default::default(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let asset = IrAsset {
        name: Some("sheets".into()),
        submeshes: vec![sheet(0.0), sheet(-0.012)],
        materials: vec![IrMaterial {
            name: "mat".into(), shader_file: Some("default.sps".into()),
            base_color: None, diffuse_texture: Some("wall".into()),
            texture_slots: Default::default(), alpha: None,
            blend: "opaque".into(), flags: vec![],
            unsupported_props: vec![], status: Default::default(),
        }],
        textures: vec![], collision: None, entities: vec![],
        interior: InteriorExtension::default(), bounds: IrBounds::default(),
        provenance: prov(), diagnostics: vec![],
    };
    let (bytes, _) = write_dff(&asset, &DffOptions::default()).unwrap();
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    // A front + A copy/B front (one of the coincident pair) +
    // B copy = 3, not 4 with a coplanar duplicate.
    assert_eq!(g.triangles.len(), 3, "coincident emitted duplicate dropped");
    let mut seen = std::collections::HashSet::new();
    for tri in &g.triangles {
        let mut key: Vec<[u32; 3]> = tri.iter().map(|&vi| {
            let p = g.positions[vi as usize];
            [p[0].to_bits(), p[1].to_bits(), p[2].to_bits()]
        }).collect();
        key.sort();
        assert!(seen.insert(key), "duplicate position set {tri:?}");
    }
}

/// _v15 blackboard antiparallel sheet pair: writing sheet
/// facing the room (-Y), blank back sheet 11.7 mm behind
/// facing +Y, different submeshes. Without suppression the
/// back sheet's offset copy (12 mm) lands in front of the
/// writing sheet; marking must suppress both copies, front
/// faces only, and the split budget must agree.
#[test]
fn antiparallel_sheet_pair_copy_suppressed() {
    use super::export::{
        effective_vertices, emitted_triangles, mark_antiparallel_sheet_pairs,
        write_dff, DffOptions,
    };
    use super::ir::{InteriorExtension, IrAsset, IrBounds, IrMaterial, IrSubmesh};
    let sheet = |y: f32, w: f32, h: f32, mat: usize, flip: bool| {
        let positions = vec![
            [0.0, y, 0.0], [w, y, 0.0], [w, y, h], [0.0, y, h],
        ];
        IrSubmesh {
            material_index: Some(mat), source_shader_index: None,
            lod: "High".into(),
            normals: vec![[0.0, if flip { 1.0 } else { -1.0 }, 0.0]; 4],
            tangents: vec![], uvs: vec![[0.0, 0.0]; 4], colors: vec![],
            indices: if flip { vec![0, 2, 1, 0, 3, 2] } else { vec![0, 1, 2, 0, 2, 3] },
            bounds: IrBounds::from_positions(&positions),
            positions, status: Default::default(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let mat = |tex: &str| IrMaterial {
        name: tex.into(), shader_file: Some("default.sps".into()),
        base_color: None, diffuse_texture: Some(tex.into()),
        texture_slots: Default::default(), alpha: None,
        blend: "opaque".into(), flags: vec![],
        unsupported_props: vec![], status: Default::default(),
    };
    let mut asset = IrAsset {
        name: Some("room".into()),
        submeshes: vec![
            sheet(0.0, 2.80, 1.86, 0, false),        // writing, -Y
            sheet(0.0117, 2.86, 1.93, 1, true),      // blank back, +Y
            sheet(5.0, 2.80, 1.86, 0, false),        // far sheet, no pair
        ],
        materials: vec![mat("BG_blackboard"), mat("prop_chrome_dirty_02")],
        textures: vec![], collision: None, entities: vec![],
        interior: InteriorExtension::default(), bounds: IrBounds::default(),
        provenance: prov(), diagnostics: vec![],
    };
    let (pairs, marked) = mark_antiparallel_sheet_pairs(&mut asset);
    assert!(pairs >= 2, "board pair triangles must qualify: {pairs}");
    assert_eq!(marked, 4, "both sheets' triangles marked");
    assert!(asset.submeshes[2].suppress_backface_copy.iter().all(|m| !*m),
        "far sheet unmarked");
    // Budget: marked submesh emits front only (2 tris,
    // positions + 0 copy vertices).
    assert_eq!(emitted_triangles(&asset, &asset.submeshes[0]), 2);
    assert_eq!(effective_vertices(&asset, &asset.submeshes[0]), 4);
    assert_eq!(emitted_triangles(&asset, &asset.submeshes[2]), 4);
    let (bytes, report) = write_dff(&asset, &DffOptions::default()).unwrap();
    assert!(report.diagnostics.iter()
        .any(|d| d.code == "export_dff_v15_tri_marks"), "{:?}", report.diagnostics);
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    // Board fronts 2+2 + far sheet front+copy 4 = 8; no copy
    // vertex in front of the writing sheet (y < -0.001 with
    // board x/z range) from the back sheet.
    assert_eq!(g.triangles.len(), 8, "suppressed copies not emitted");
    for tri in &g.triangles {
        let pts: Vec<_> = tri.iter().map(|&vi| g.positions[vi as usize]).collect();
        let in_board = pts.iter().all(|p| p[0] <= 2.9 && p[2] <= 2.0);
        if in_board {
            assert!(pts.iter().all(|p| p[1] >= -0.001),
                "copy landed in front of writing sheet: {pts:?}");
        }
    }
}

/// _v15 blackboard as actually exported: writing sheet is a
/// closed solid (Single — no generated copy), blank back
/// sheet open Double 11.7 mm behind. The back sheet's copy
/// must still be suppressed; requiring both Double missed
/// the real board (audit: chrome copy 0.28 mm in front).
#[test]
fn antiparallel_single_partner_copy_suppressed() {
    use super::export::{mark_antiparallel_sheet_pairs, write_dff, DffOptions};
    use super::ir::{InteriorExtension, IrAsset, IrBounds, IrMaterial, IrSubmesh};
    let (w, h, d) = (2.80f32, 1.86f32, 0.005f32);
    let box_pos = vec![
        [0.0, 0.0, 0.0], [w, 0.0, 0.0], [w, 0.0, h], [0.0, 0.0, h],
        [0.0, d, 0.0], [w, d, 0.0], [w, d, h], [0.0, d, h],
    ];
    let sheet_pos = vec![
        [0.0, 0.0117, 0.0], [2.86, 0.0117, 0.0],
        [2.86, 0.0117, 1.93], [0.0, 0.0117, 1.93],
    ];
    let mat = |tex: &str| IrMaterial {
        name: tex.into(), shader_file: Some("default.sps".into()),
        base_color: None, diffuse_texture: Some(tex.into()),
        texture_slots: Default::default(), alpha: None,
        blend: "opaque".into(), flags: vec![],
        unsupported_props: vec![], status: Default::default(),
    };
    let mut asset = IrAsset {
        name: Some("room".into()),
        submeshes: vec![
            IrSubmesh {
                material_index: Some(0), source_shader_index: None,
                lod: "High".into(), normals: vec![[0.0, -1.0, 0.0]; 8],
                tangents: vec![], uvs: vec![[0.0, 0.0]; 8], colors: vec![],
                indices: vec![
                    0, 1, 2, 0, 2, 3,   // front -Y
                    4, 6, 5, 4, 7, 6,   // back +Y
                    0, 4, 5, 0, 5, 1,   // bottom
                    3, 2, 6, 3, 6, 7,   // top
                    0, 3, 7, 0, 7, 4,   // left
                    1, 5, 6, 1, 6, 2,   // right
                ],
                bounds: IrBounds::from_positions(&box_pos),
                positions: box_pos, status: Default::default(),
                suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
                drop_derived_collision: Vec::new(),
            },
            IrSubmesh {
                material_index: Some(1), source_shader_index: None,
                lod: "High".into(), normals: vec![[0.0, 1.0, 0.0]; 4],
                tangents: vec![], uvs: vec![[0.0, 0.0]; 4], colors: vec![],
                indices: vec![0, 2, 1, 0, 3, 2],
                bounds: IrBounds::from_positions(&sheet_pos),
                positions: sheet_pos, status: Default::default(),
                suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
                drop_derived_collision: Vec::new(),
            },
        ],
        materials: vec![mat("BG_blackboard"), mat("prop_chrome_dirty_02")],
        textures: vec![], collision: None, entities: vec![],
        interior: InteriorExtension::default(), bounds: IrBounds::default(),
        provenance: prov(), diagnostics: vec![],
    };
    let (pairs, marked) = mark_antiparallel_sheet_pairs(&mut asset);
    assert!(pairs >= 2, "closed-solid partner must qualify: {pairs}");
    assert_eq!(marked, 2, "only the Double back sheet is marked");
    let (bytes, _) = write_dff(&asset, &DffOptions::default()).unwrap();
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    // Box 12 + back sheet front 2, copy suppressed.
    assert_eq!(g.triangles.len(), 14);
    for tri in &g.triangles {
        for &vi in tri {
            assert!(g.positions[vi as usize][1] >= -0.001,
                "copy in front of writing sheet");
        }
    }
}

/// _v15 blueprint flip per component: large sheet correct,
/// small sheet front-mirrored, same submesh. Only the small
/// component flips; both decal-lifted, single-sided.
#[test]
fn blueprint_flip_per_component() {
    use super::export::{write_dff, DffOptions};
    use super::ir::{InteriorExtension, IrAsset, IrBounds, IrMaterial, IrSubmesh};
    // Large sheet x 0..2 (u increases with +X = correct for
    // south viewer), small sheet x 3..4 (u decreases = mirror).
    let positions = vec![
        [0.0, 0.0, 0.0], [2.0, 0.0, 0.0], [2.0, 0.0, 2.0], [0.0, 0.0, 2.0],
        [3.0, 0.0, 0.0], [4.0, 0.0, 0.0], [4.0, 0.0, 1.0], [3.0, 0.0, 1.0],
    ];
    let asset = IrAsset {
        name: Some("room".into()),
        submeshes: vec![IrSubmesh {
            material_index: Some(0), source_shader_index: None,
            lod: "High".into(), normals: vec![[0.0, -1.0, 0.0]; 8],
            tangents: vec![],
            uvs: vec![
                [0.0, 1.0], [1.0, 1.0], [1.0, 0.0], [0.0, 0.0],
                [1.0, 1.0], [0.0, 1.0], [0.0, 0.0], [1.0, 0.0],
            ],
            colors: vec![],
            indices: vec![0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7],
            bounds: IrBounds::from_positions(&positions),
            positions, status: Default::default(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }],
        materials: vec![IrMaterial {
            name: "mat".into(), shader_file: Some("default.sps".into()),
            base_color: None, diffuse_texture: Some("BG_blueprint".into()),
            texture_slots: Default::default(), alpha: None,
            blend: "opaque".into(), flags: vec![],
            unsupported_props: vec![], status: Default::default(),
        }],
        textures: vec![], collision: None, entities: vec![],
        interior: InteriorExtension::default(), bounds: IrBounds::default(),
        provenance: prov(), diagnostics: vec![],
    };
    let (bytes, _) = write_dff(&asset, &DffOptions::default()).unwrap();
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    assert_eq!(g.triangles.len(), 4, "decal single-sided, no mirror copy");
    for (p, uv) in g.positions.iter().zip(&g.uvs[0]) {
        assert!((p[1] + 0.030).abs() < 1e-6, "decal lift: {p:?}");
        if p[0] <= 2.0 {
            // Large sheet untouched: u = x/2.
            assert!((uv[0] - p[0] / 2.0).abs() < 1e-6,
                "large sheet must not flip: pos {p:?} uv {uv:?}");
        } else {
            // Small sheet flipped: u = x-3.
            assert!((uv[0] - (p[0] - 3.0)).abs() < 1e-6,
                "small sheet must flip: pos {p:?} uv {uv:?}");
        }
    }
}
