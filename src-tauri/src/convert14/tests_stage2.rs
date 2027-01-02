//! P14 stage 2 tests: collision converter, compatibility report,
//! DFF/TXD/COL exporters proven by re-reading with the SA readers,
//! folder export overwrite safety, CW-XML drawable end-to-end.

use super::collision::{convert_collision, CollisionOptions};
use super::compat::{assess, ConversionStatus};
use super::export::{
    export_asset_to_folder, round_trip, write_col, write_dff, write_txd, ColVersion,
    DffOptions, FolderExportOptions, TxdFormat,
};
use super::geometry::GeometryOptions;
use super::ir::{
    InteriorExtension, IrAsset, IrBounds, IrCollision, IrCollisionPrimitive, IrMaterial,
    IrSubmesh, IrTexture, PropStatus,
};
use super::{convert_resource, texture};
use crate::gta5::cwxml::parse_cwxml;
use crate::gta5::Provenance;

fn prov() -> Provenance {
    Provenance::file("fixture.ydr.xml", 0)
}

fn prim(kind: &str, idx: Vec<u32>, radius: Option<f32>, material: Option<u32>) -> IrCollisionPrimitive {
    IrCollisionPrimitive { kind: kind.into(), vertex_indices: idx, radius, material_index: material, room_id: None }
}

fn bounds_node() -> IrCollision {
    // Composite: mesh child (2 triangles, 1 degenerate, 1 invalid),
    // capsule + sphere + box polygon + unknown; Box leaf child.
    IrCollision {
        node_type: "Composite".into(),
        vertices: vec![],
        primitives: vec![],
        bounds: IrBounds { min: Some([-2.0, -2.0, 0.0]), max: Some([2.0, 2.0, 3.0]), ..Default::default() },
        children: vec![
            IrCollision {
                node_type: "GeometryBVH".into(),
                vertices: vec![
                    [-1.0, -1.0, 0.0], [1.0, -1.0, 0.0], [1.0, 1.0, 0.0], [-1.0, 1.0, 0.0],
                    [0.0, 0.0, 2.0], // capsule end A (index 4)
                    [0.0, 0.0, 3.0], // capsule end B (index 5)
                ],
                primitives: vec![
                    prim("Triangle", vec![0, 1, 2], None, Some(7)),
                    prim("Triangle", vec![0, 2, 3], None, None),
                    prim("Triangle", vec![0, 0, 1], None, None),       // degenerate
                    prim("Triangle", vec![0, 1, 99], None, None),      // invalid
                    prim("Capsule", vec![4, 5], Some(0.25), Some(300)), // material clamped
                    prim("Sphere", vec![4], Some(0.5), None),
                    prim("Box", vec![0, 1, 2, 3], None, None),
                    prim("TaperedCapsule", vec![4, 5], Some(0.2), None), // unsupported
                ],
                bounds: IrBounds::default(),
                children: vec![],
                status: PropStatus::Native,
            },
            IrCollision {
                node_type: "Box".into(),
                vertices: vec![],
                primitives: vec![],
                bounds: IrBounds { min: Some([-0.5, -0.5, 0.0]), max: Some([0.5, 0.5, 1.0]), ..Default::default() },
                children: vec![],
                status: PropStatus::Native,
            },
        ],
        status: PropStatus::Native,
    }
}

#[test]
fn collision_converter_primitives_metrics_and_loss() {
    let (sa, m) = convert_collision(&bounds_node(), CollisionOptions::default());
    assert_eq!(sa.faces.len(), 2);
    assert_eq!(m.dropped_triangles, 2);
    assert_eq!(m.source_triangles, 4);
    assert_eq!(m.source_capsules, 1);
    assert_eq!(m.source_unsupported, 1);
    // Capsule 1 m at r=0.25 -> 5 chain spheres + 1 sphere polygon.
    assert_eq!(sa.spheres.len(), 6);
    // Box polygon AABB + Box leaf.
    assert_eq!(sa.boxes.len(), 2);
    assert_eq!(sa.faces[0].material, 7, "present material index carried");
    assert_eq!(sa.faces[1].material, 0, "absent material stays 0, not fabricated");
    assert!(sa.spheres.iter().any(|s| s.surface[0] == 255), "material 300 clamped to 255");
    assert_eq!(sa.status["primitives"], PropStatus::Approximated);
    assert_eq!(sa.status["surface_material"], PropStatus::Approximated);
    assert!(m.converted_mesh_area > 3.9 && m.converted_mesh_area < 4.1, "2x2 quad area {}", m.converted_mesh_area);
    assert!(m.converted_primitive_volume > 0.0);
    assert_eq!(m.source_bbox_volume, 4.0 * 4.0 * 3.0);
    for code in ["collision_primitive_approximated", "collision_material_clamped",
                 "collision_primitive_unsupported", "collision_triangles_dropped"] {
        assert!(sa.diagnostics.iter().any(|d| d.code == code), "missing {code}: {:?}", sa.diagnostics);
    }
    // Offset/scale transform applies uniformly.
    let (sa2, _) = convert_collision(&bounds_node(), CollisionOptions { offset: [10.0, 0.0, 0.0], scale: 2.0 });
    assert_eq!(sa2.bounds.min.unwrap()[0], -2.0 + 10.0); // box-polygon AABB min -1 scaled x2
}

#[test]
fn col_export_round_trip_col2_and_col3() {
    let (sa, _) = convert_collision(&bounds_node(), CollisionOptions::default());
    for version in [ColVersion::Col2, ColVersion::Col3] {
        let (bytes, report) = write_col(&sa, "testhouse", 1234, version).unwrap();
        assert_eq!(report.bytes, bytes.len());
        let parsed = crate::assets::col::parse(&bytes).unwrap();
        assert_eq!(parsed.models.len(), 1);
        let model = &parsed.models[0];
        assert_eq!(model.body_status, "ok", "{version:?}: {:?}", model.body.as_ref().map(|b| &b.warnings));
        assert_eq!(model.name, "testhouse");
        assert_eq!(model.model_id, 1234);
        assert_eq!(model.vertex_count(), sa.vertices.len());
        assert_eq!(model.face_count(), sa.faces.len());
        let body = model.body.as_ref().unwrap();
        assert_eq!(body.spheres.len(), sa.spheres.len());
        assert_eq!(body.boxes.len(), sa.boxes.len());
        assert_eq!(body.faces[0].material, 7);
        assert_eq!(body.face_groups.len(), 1);
        assert_eq!(body.trailing_bytes, 0);
        // Quantised vertices within 1/256 m of source.
        for (a, b) in body.vertices.iter().zip(sa.vertices.iter()) {
            for i in 0..3 {
                assert!((a[i] - b[i]).abs() <= 1.0 / 256.0 + 1e-6, "{a:?} vs {b:?}");
            }
        }
    }
    // Empty / out-of-range blocked, no fake file.
    assert!(write_col(&Default::default(), "x", 0, ColVersion::Col2).is_err());
    let mut far = sa.clone();
    far.vertices.push([300.0, 0.0, 0.0]);
    assert!(write_col(&far, "x", 0, ColVersion::Col2).is_err());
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
 1 -1 0  0 0 1  255 0 0 128     1 1
 1  1 0  0 0 1  0 255 0 255     1 0
-1  1 0  0 0 1  0 0 255 255     0 0
</Data></VertexBuffer>
<IndexBuffer><Data>0 1 2 0 2 3</Data></IndexBuffer>
</Item></Geometries></Item></DrawableModelsHigh>
<Bounds type="Box"><BoxMin x="-1" y="-1" z="0"/><BoxMax x="1" y="1" z="2"/>
<MaterialIndex value="3"/><RoomID value="7"/></Bounds>
</Drawable>"#;

fn dds_rgba_texture(name: &str, w: u32, h: u32, rgba: [u8; 4]) -> IrTexture {
    // Build a DDS with uncompressed BGRA payload via decode_dds path:
    // simpler to construct IrTexture directly with decoded pixels.
    IrTexture {
        name: name.into(),
        width: Some(w),
        height: Some(h),
        source_format: Some("D3DFMT_A8R8G8B8".into()),
        mip_levels: Some(1),
        has_alpha: Some(true),
        rgba8: Some(rgba.repeat((w * h) as usize)),
        pixel_status: PropStatus::Converted,
        provenance: "fixture".into(),
    }
}

#[test]
fn xml_drawable_end_to_end_dff_txd_col_round_trip() {
    let parsed = parse_cwxml("cube.ydr.xml", DRAWABLE_XML.as_bytes());
    let mut assets = convert_resource(&parsed.resource, prov(), GeometryOptions::default());
    let asset = &mut assets[0];
    // Supply decoded pixels for the diffuse texture (DDS sidecar role).
    asset.textures = vec![dds_rgba_texture("wall", 8, 8, [200, 30, 30, 255])];

    let (dff, _) = write_dff(asset, &DffOptions::default()).unwrap();
    let (txd, _) = write_txd(&asset.textures, TxdFormat::Auto).unwrap();
    let (sa, _) = convert_collision(asset.collision.as_ref().unwrap(), CollisionOptions::default());
    let (col, _) = write_col(&sa, "cube", 42, ColVersion::Col3).unwrap();

    let proof = round_trip(Some(&dff), Some(&txd), Some(&col));
    assert_eq!(proof.dff_geometries, 1);
    // _v12: open opaque quad double-sided (offset back copy).
    assert_eq!(proof.dff_vertices, 10); // _v13 per-face copy verts
    assert_eq!(proof.dff_triangles, 4);
    assert_eq!(proof.dff_materials, 1);
    assert_eq!(proof.dff_texture_names, vec!["wall".to_string()]);
    assert_eq!(proof.txd_textures, 1);
    assert_eq!(proof.txd_decoded, 1);
    assert_eq!(proof.col_models, 1);
    assert_eq!(proof.col_body_status, vec!["ok".to_string()]);
    assert_eq!(proof.col_boxes, 1);

    // DFF content exactness through the SA reader.
    let parsed_dff = crate::assets::dff::parse(&dff).unwrap();
    let g = &parsed_dff.geometries[0];
    assert_eq!(g.positions[1], [1.0, -1.0, 0.0]);
    // Front tris plus offset reversed back copies (_v12).
    assert_eq!(g.triangles.len(), 4);
    assert_eq!(g.uvs[0][0], [0.0, 1.0]);
    assert_eq!(g.prelit[1], [104, 104, 104, 255], "_v10: saturated tint neutralised to grey");
    assert_eq!(g.normals[0], [0.0, 0.0, 1.0]);
    // Tint RGB approximated to bytes; alpha forced 255 (_v12:
    // explicit alpha on an opaque shader is not opacity).
    assert_eq!(g.materials[0].color, [255, 128, 64, 255], "tint bytes, opaque alpha");
    assert_eq!(parsed_dff.frames.len(), 2);
    assert_eq!(parsed_dff.atomics.len(), 1);

    // Compatibility: bump unsupported + tint approximated + texture
    // pixels supplied => with-loss, never exact.
    let report = assess(asset);
    assert_eq!(report.status, ConversionStatus::ConvertedWithLoss, "{:?}", report.reasons);
    assert!(report.collision_metrics.is_some());
}

#[test]
fn txd_dxt1_and_uncompressed_round_trip() {
    // Opaque gradient 8x8 -> Auto picks DXT1; decode error bounded.
    let mut tex = dds_rgba_texture("grad", 8, 8, [0, 0, 0, 255]);
    let rgba = tex.rgba8.as_mut().unwrap();
    for y in 0..8 {
        for x in 0..8 {
            let i = (y * 8 + x) * 4;
            rgba[i] = (x * 32) as u8;
            rgba[i + 1] = (y * 32) as u8;
            rgba[i + 2] = 128;
        }
    }
    let (txd, report) = write_txd(std::slice::from_ref(&tex), TxdFormat::Auto).unwrap();
    assert!(report.diagnostics.iter().any(|d| d.code == "export_txd_dxt1_lossy"));
    let parsed = crate::assets::txd::parse(&txd).unwrap();
    let raster = &parsed.textures[0].rasters[0];
    assert_eq!(raster.d3d_format, crate::assets::txd::D3DFMT_DXT1);
    let raw = &txd[raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
    let decoded = crate::assets::txd::decode_rgba8(raster, raw).unwrap().unwrap();
    let orig = tex.rgba8.as_ref().unwrap();
    let max_err = decoded.iter().zip(orig.iter()).map(|(a, b)| (*a as i32 - *b as i32).abs()).max().unwrap();
    assert!(max_err <= 64, "DXT1 gradient max channel error {max_err}");

    // Alpha used -> Auto picks uncompressed, pixel-exact.
    let alpha = dds_rgba_texture("alpha", 4, 4, [10, 20, 30, 40]);
    let (txd, _) = write_txd(std::slice::from_ref(&alpha), TxdFormat::Auto).unwrap();
    let parsed = crate::assets::txd::parse(&txd).unwrap();
    let raster = &parsed.textures[0].rasters[0];
    assert_eq!(raster.d3d_format, crate::assets::txd::D3DFMT_A8R8G8B8);
    let raw = &txd[raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
    let decoded = crate::assets::txd::decode_rgba8(raster, raw).unwrap().unwrap();
    assert!(decoded.chunks_exact(4).all(|p| p == [10, 20, 30, 64]), "_v13 alpha boosted x1.6: {decoded:?}");

    // Metadata-only texture -> BLOCKED, no fake TXD.
    let mut diags = Vec::new();
    let meta = texture::decode_dds("x", b"nope", &mut diags);
    assert!(write_txd(&[meta], TxdFormat::Auto).is_err());
}

#[test]
fn compat_statuses_blocked_partial_unsupported() {
    // Unsupported: undecoded resource.
    let assets = convert_resource(
        &crate::gta5::model::ParsedResource::Undecoded { label: "rsc7".into() },
        prov(),
        GeometryOptions::default(),
    );
    assert_eq!(assess(&assets[0]).status, ConversionStatus::Unsupported);

    // Blocked: submesh over u16 vertex limit.
    let parsed = parse_cwxml("cube.ydr.xml", DRAWABLE_XML.as_bytes());
    let mut assets = convert_resource(&parsed.resource, prov(), GeometryOptions::default());
    assets[0].submeshes[0].positions = vec![[0.0, 0.0, 0.0]; 70_000];
    let report = assess(&assets[0]);
    assert_eq!(report.status, ConversionStatus::Blocked, "{:?}", report.reasons);
    assert!(write_dff(&assets[0], &DffOptions::default()).is_err());

    // Partial: texture metadata-only (pixels missing) + geometry ok.
    let mut assets = convert_resource(&parsed.resource, prov(), GeometryOptions::default());
    assets[0].materials[0].unsupported_props.clear();
    assets[0].materials[0].base_color = None;
    assets[0].materials[0].alpha = None;
    let report = assess(&assets[0]);
    assert_eq!(report.status, ConversionStatus::PartiallyConverted, "{:?}", report.reasons);
}

#[test]
fn folder_export_conflict_overwrite_and_guards() {
    let parsed = parse_cwxml("cube.ydr.xml", DRAWABLE_XML.as_bytes());
    let mut assets = convert_resource(&parsed.resource, prov(), GeometryOptions::default());
    assets[0].textures = vec![dds_rgba_texture("wall", 8, 8, [200, 30, 30, 255])];
    let asset: &IrAsset = &assets[0];

    let dir = std::env::temp_dir().join(format!("convert14-export-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let opts = FolderExportOptions { model_id: 42, ..Default::default() };
    let (results, proof) = export_asset_to_folder(asset, &dir, "cube", &opts).unwrap();
    assert!(results.iter().all(|r| r.status == "written"), "{results:?}");
    assert_eq!(proof.col_body_status, vec!["ok".to_string()]);
    for ext in ["dff", "txd", "col"] {
        assert!(dir.join(format!("cube.{ext}")).exists());
    }

    // Second run without overwrite: conflicts, files untouched.
    let before = std::fs::read(dir.join("cube.dff")).unwrap();
    let (results, _) = export_asset_to_folder(asset, &dir, "cube", &opts).unwrap();
    assert!(results.iter().all(|r| r.status == "conflict"), "{results:?}");
    assert_eq!(std::fs::read(dir.join("cube.dff")).unwrap(), before);

    // Overwrite with stale fingerprint: still conflict.
    let mut opts2 = opts.clone();
    opts2.overwrite = results
        .iter()
        .map(|r| (r.file_name.clone(), Some(1), r.existing_modified_ms))
        .collect();
    let (results2, _) = export_asset_to_folder(asset, &dir, "cube", &opts2).unwrap();
    assert!(results2.iter().all(|r| r.status == "conflict"), "{results2:?}");

    // Overwrite with the fingerprint the user saw: written.
    let mut opts3 = opts.clone();
    opts3.overwrite = results
        .iter()
        .map(|r| (r.file_name.clone(), r.existing_size, r.existing_modified_ms))
        .collect();
    let (results3, _) = export_asset_to_folder(asset, &dir, "cube", &opts3).unwrap();
    assert!(results3.iter().all(|r| r.status == "written"), "{results3:?}");

    // Traversal basename sanitised into the folder; production refused.
    let (results4, _) = export_asset_to_folder(asset, &dir, "../evil", &opts).unwrap();
    assert!(results4.iter().all(|r| r.path.as_deref().map(|p| p.contains("evil")).unwrap_or(true)));
    assert!(!dir.parent().unwrap().join("evil.dff").exists());
    let prod = dir.join("SERVER_SAMP_CEF");
    assert!(export_asset_to_folder(asset, &prod, "cube", &opts).is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

/// Structural invariants diffed from wallzzz.dff (official 0.3.DL
/// server package) after the DL client rejected our DFF
/// (Error 44007:0x6, Bent screenshot 2026-12-30): texture chunk has
/// mask string + extension, geometry extension carries BinMesh PLG,
/// frame extensions carry Node Name chunks, atomic flags = 5.
#[test]
fn dff_structure_matches_known_good_dl_reference() {
    let parsed = parse_cwxml("cube.ydr.xml", DRAWABLE_XML.as_bytes());
    let assets = convert_resource(&parsed.resource, prov(), GeometryOptions::default());
    let (bytes, _) = write_dff(&assets[0], &DffOptions::default()).expect("dff");
    let has_chunk = |typ: u32| {
        bytes.windows(4).any(|w| u32::from_le_bytes(w.try_into().unwrap()) == typ)
    };
    assert!(has_chunk(0x050E), "BinMesh PLG present");
    assert!(has_chunk(0x253F_2FE), "Node Name chunk present");
    assert!(has_chunk(0x253F_2FD), "geometry ext 0x253F2FD present");
    // Texture chunk: filtering word from wallzzz + padded name + mask.
    assert!(bytes.windows(4).any(|w| w == 0x0001_0106u32.to_le_bytes()), "filtering word");
    let rt = round_trip(Some(&bytes), None, None);
    assert!(
        rt.diagnostics.iter().all(|d| d.message.contains("embedded collision")),
        "{:?}", rt.diagnostics
    );
    assert_eq!(rt.dff_texture_names.len(), 1);
}


/// DL single-geometry regression: multiple submeshes (mixed
/// materials, mixed attribute presence, no source collision) must
/// merge into ONE geometry / ONE atomic / TWO frames with a
/// deduplicated material list, BinMesh split per material,
/// in-range per-triangle material indices, filled attribute
/// defaults, and an embedded derived-AABB COL3.
#[test]
fn multi_submesh_merges_into_single_dl_geometry_with_derived_col3() {
    let material = |name: &str, tex: &str| IrMaterial {
        name: name.into(), shader_file: None, base_color: None,
        diffuse_texture: Some(tex.into()), texture_slots: Default::default(),
        alpha: None, blend: "opaque".into(), flags: Vec::new(),
        unsupported_props: Vec::new(), status: Default::default(),
    };
    let quad = |mat: usize, x: f32, uv: bool, normals: bool, colors: bool| {
        let positions = vec![[x, 0.0, 0.0], [x + 1.0, 0.0, 0.0], [x + 1.0, 1.0, 2.0], [x, 1.0, 2.0]];
        IrSubmesh {
            material_index: Some(mat), source_shader_index: Some(mat as u32),
            lod: "High".into(),
            normals: if normals { vec![[0.0, 1.0, 0.0]; 4] } else { Vec::new() },
            tangents: Vec::new(),
            uvs: if uv { vec![[0.25, 0.75]; 4] } else { Vec::new() },
            colors: if colors { vec![[10, 20, 30, 255]; 4] } else { Vec::new() },
            bounds: IrBounds::from_positions(&positions),
            positions, indices: vec![0, 1, 2, 0, 2, 3], status: Default::default(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let asset = IrAsset {
        name: Some("merged".into()),
        // Material 0 repeats (dedup), attribute presence differs.
        submeshes: vec![
            quad(0, 0.0, true, true, true),
            quad(1, 2.0, true, false, false),
            quad(0, 4.0, false, true, true),
        ],
        materials: vec![material("a", "tex_a"), material("b", "tex_b")],
        textures: Vec::new(),
        collision: None, // -> derived AABB COL3, honestly reported
        entities: Vec::new(), interior: InteriorExtension::default(),
        bounds: IrBounds::default(), provenance: prov(), diagnostics: Vec::new(),
    };
    let (bytes, report) = write_dff(&asset, &DffOptions::default()).unwrap();
    for code in ["export_dff_merged_single_geometry", "collision_derived_minimal",
                 "export_dff_attribute_filled"] {
        assert!(report.diagnostics.iter().any(|d| d.code == code),
            "missing {code}: {:?}", report.diagnostics);
    }
    let parsed = crate::assets::dff::parse(&bytes).unwrap();
    assert_eq!(parsed.geometries.len(), 1, "DL single-geometry");
    assert_eq!(parsed.atomics.len(), 1);
    assert_eq!(parsed.frames.len(), 2);
    let g = &parsed.geometries[0];
    assert_eq!(g.flags, 0x3E, "positions|textured|prelit|normals|light");
    // _v12: 3 open opaque quads double-sided: 12 source + 12
    // offset copy vertices, 6 front + 6 back triangles.
    assert_eq!(g.positions.len(), 30); // _v13 per-face copies
    assert_eq!(g.triangles.len(), 12);
    assert_eq!(g.materials.len(), 2, "material list deduplicated by identity");
    assert_eq!(g.materials[0].texture_name.as_deref(), Some("tex_a"));
    assert_eq!(g.materials[1].texture_name.as_deref(), Some("tex_b"));
    assert_eq!(g.triangle_materials, vec![0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0]);
    assert!(g.triangle_materials.iter().all(|m| (*m as usize) < g.materials.len()));
    // Vertex offsets applied; filled defaults for missing attributes.
    assert_eq!(g.triangles[4], [10, 11, 12]); // _v13 per-face copy verts
    assert_eq!(g.triangles[8], [20, 21, 22]);
    assert_eq!(g.prelit.len(), 30);
    assert_eq!(g.prelit[10], [104, 104, 104, 255], "submesh 1 colours filled neutral 104");
    assert_eq!(g.normals[10], [0.0, 0.0, 1.0], "submesh 1 normals filled +Z");
    assert_eq!(g.uvs[0][20], [0.0, 0.0], "submesh 2 UVs filled 0,0");
    // BinMesh PLG: one split per material, indices grouped.
    let binmesh_at = bytes.windows(4)
        .position(|w| u32::from_le_bytes(w.try_into().unwrap()) == 0x050E)
        .expect("BinMesh PLG chunk");
    let rd = |off: usize| u32::from_le_bytes(bytes[off..off + 4].try_into().unwrap());
    let payload = binmesh_at + 12; // type + size + version
    assert_eq!(rd(payload), 0, "BinMesh triangle-list flags");
    assert_eq!(rd(payload + 4), 2, "BinMesh splits = materials");
    assert_eq!(rd(payload + 8), 36, "BinMesh total indices (double-sided)");
    assert_eq!(rd(payload + 12), 24, "split 0 index count (two mat-0 quads, double-sided)");
    assert_eq!(rd(payload + 16), 0, "split 0 material");
    let split1 = payload + 20 + 24 * 4;
    assert_eq!(rd(split1), 12, "split 1 index count (double-sided)");
    assert_eq!(rd(split1 + 4), 1, "split 1 material");
    // Embedded COL3 present, derived from the part geometry.
    assert!(bytes.windows(4).any(|w| w == 0x253F_2FFu32.to_le_bytes()),
        "embedded collision chunk 0x253F2FF");
    let col_at = bytes.windows(4).position(|w| w == b"COL3").expect("embedded COL3");
    let col = crate::assets::col::parse(&bytes[col_at..]).unwrap();
    let body = col.models[0].body.as_ref().expect("COL3 body");
    // _v10 floor-only: these quads are vertical, so derived
    // collision is the minimal base box, never wall faces.
    assert_eq!(body.boxes.len(), 1, "minimal base box");
    assert_eq!(body.faces.len(), 0, "no vertical derived collision");
}

/// Phase 18 in-game regression (bengkel, 2027-01-01): room1
/// part1/part2 TXDs carried the full 61-raster entity texture set
/// (normal/spec/bump included) and were the two models the DL
/// client deleted on download, while room3 (47 rasters, more
/// vertices/materials) was accepted. Folder export must write
/// only diffuse-referenced textures, matching the truncated-to-31
/// case-insensitive name the DFF emits, and diagnose referenced
/// textures that are missing. No diffuse refs at all keeps the
/// previous write-everything behaviour.
#[test]
fn folder_export_prunes_txd_to_diffuse_references() {
    let material = |name: &str, tex: Option<&str>| IrMaterial {
        name: name.into(), shader_file: None, base_color: None,
        diffuse_texture: tex.map(|t| t.into()), texture_slots: Default::default(),
        alpha: None, blend: "opaque".into(), flags: Vec::new(),
        unsupported_props: Vec::new(), status: Default::default(),
    };
    let quad = |mat: usize, x: f32| {
        let positions = vec![[x, 0.0, 0.0], [x + 1.0, 0.0, 0.0], [x + 1.0, 1.0, 2.0], [x, 1.0, 2.0]];
        IrSubmesh {
            material_index: Some(mat), source_shader_index: Some(mat as u32),
            lod: "High".into(), normals: Vec::new(), tangents: Vec::new(),
            uvs: vec![[0.0, 0.0]; 4], colors: Vec::new(),
            bounds: IrBounds::from_positions(&positions),
            positions, indices: vec![0, 1, 2, 0, 2, 3], status: Default::default(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    // >31 chars: DFF and TXD both truncate; matching must too.
    let long = "wall_diffuse_name_exceeding_31_chars";
    assert!(long.len() > 31);
    let mut asset = IrAsset {
        name: Some("prune".into()),
        submeshes: vec![quad(0, 0.0), quad(1, 2.0)],
        materials: vec![material("a", Some(long)), material("b", Some("missing_tex"))],
        textures: vec![
            // Case differs from the material reference on purpose.
            dds_rgba_texture(&long.to_ascii_uppercase(), 4, 4, [200, 30, 30, 255]),
            dds_rgba_texture("wall_n", 4, 4, [128, 128, 255, 255]),
            dds_rgba_texture("wall_s", 4, 4, [10, 10, 10, 255]),
        ],
        collision: None, entities: Vec::new(),
        interior: InteriorExtension::default(),
        bounds: IrBounds::default(), provenance: prov(), diagnostics: Vec::new(),
    };
    let dir = std::env::temp_dir().join(format!("convert14-prune-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let opts = FolderExportOptions::default();
    let (results, proof) = export_asset_to_folder(&asset, &dir, "prune", &opts).unwrap();
    let txd = results.iter().find(|r| r.file_name == "prune.txd").unwrap();
    assert_eq!(txd.status, "written", "{results:?}");
    for code in ["export_txd_pruned_unreferenced", "export_txd_referenced_texture_missing"] {
        assert!(txd.diagnostics.iter().any(|d| d.code == code),
            "missing {code}: {:?}", txd.diagnostics);
    }
    assert_eq!(proof.txd_textures, 1, "only the referenced diffuse raster");
    let parsed = crate::assets::txd::parse(&std::fs::read(dir.join("prune.txd")).unwrap()).unwrap();
    assert_eq!(parsed.textures.len(), 1);
    assert_eq!(parsed.textures[0].rasters[0].name.to_ascii_lowercase(), &long[..31],
        "raster name is the truncated diffuse name the DFF references");
    assert!(proof.dff_texture_names.iter().any(|n| n == &long[..31]),
        "DFF references truncated name: {:?}", proof.dff_texture_names);

    // No diffuse references: previous behaviour, everything written.
    for m in &mut asset.materials {
        m.diffuse_texture = None;
    }
    let (results, proof) = export_asset_to_folder(&asset, &dir, "all", &opts).unwrap();
    assert!(results.iter().all(|r| r.status == "written"), "{results:?}");
    assert_eq!(proof.txd_textures, 3, "no refs -> no pruning");
    let _ = std::fs::remove_dir_all(&dir);
}

/// Phase 18 in-game regression: GTA V packed Colour0 (dominant
/// 003300ff-style values) written raw as SA prelit multiplied the
/// texture to solid green; dropping it (_v2.._v6) flattened the
/// interior. _v7: a packed majority becomes grayscale prelit via
/// 104*sqrt(G/51) floored 40 capped 168 (neutral 51 -> 104,
/// alpha forced 255; _v9 calibration after _v7/_v8 washed out);
/// plausible RGB colours and a minority packed mix stay verbatim.
/// _v9: saturated blend-mask majority (exterior terrain/city
/// layer weights) becomes neutral prelit 104, never neon.
#[test]
fn packed_vertex_colours_curve_plausible_rgb_kept() {
    let asset_with = |colors: Vec<[u8; 4]>| {
        let positions = vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 2.0], [0.0, 1.0, 2.0]];
        IrAsset {
            name: Some("vc".into()),
            submeshes: vec![IrSubmesh {
                material_index: None, source_shader_index: None, lod: "High".into(),
                normals: Vec::new(), tangents: Vec::new(), uvs: Vec::new(),
                colors, bounds: IrBounds::from_positions(&positions),
                positions, indices: vec![0, 1, 2, 0, 2, 3], status: Default::default(),
                suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
                drop_derived_collision: Vec::new(),
            }],
            materials: Vec::new(), textures: Vec::new(), collision: None,
            entities: Vec::new(), interior: InteriorExtension::default(),
            bounds: IrBounds::default(), provenance: prov(), diagnostics: Vec::new(),
        }
    };

    // Packed on every vertex (incl. alpha 0 and bengkel room1's
    // dominant (35,98,0,0)): curve, never green, alpha 255.
    let packed = asset_with(vec![[0, 51, 0, 0], [0, 0x33, 0, 255], [35, 98, 0, 0], [0, 8, 0, 255]]);
    let (bytes, report) = write_dff(&packed, &DffOptions::default()).unwrap();
    assert!(report.diagnostics.iter()
        .any(|d| d.code == "export_dff_vertex_colours_packed_curve"),
        "{:?}", report.diagnostics);
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    assert_ne!(g.flags & 0x08, 0, "prelit written for packed curve");
    assert_eq!(g.prelit[0], [104, 104, 104, 255], "neutral G=51 -> 104");
    assert_eq!(g.prelit[1], [104, 104, 104, 255]);
    assert_eq!(g.prelit[2], [144, 144, 144, 255], "G=98 -> 104*sqrt(98/51)");
    assert_eq!(g.prelit[3], [41, 41, 41, 255], "G=8 -> 104*sqrt(8/51)");
    assert!(g.prelit.iter().all(|c| c[0] == c[1] && c[1] == c[2] && c[3] == 255),
        "grayscale, opaque: {:?}", g.prelit);

    // _v10: no verbatim tint survives (Bent _v9: green hoist,
    // blue, red road, white pillars). White/mild scale by
    // luminance (255 -> 140 cap, never clip), saturated
    // red/blue become neutral 104, alpha forced 255.
    let rgb = vec![[255, 255, 255, 255], [200, 200, 210, 255], [255, 0, 0, 128], [0, 0, 255, 255]];
    let (bytes, report) = write_dff(&asset_with(rgb.clone()), &DffOptions::default()).unwrap();
    assert!(!report.diagnostics.iter()
        .any(|d| d.code == "export_dff_vertex_colours_packed_curve"));
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    assert_ne!(g.flags & 0x08, 0, "prelit flag kept");
    // First 4 are the source vertices; the thin quad is
    // double-sided (_v12 offset copies follow, same colours).
    assert_eq!(g.prelit[..4], [[140, 140, 140, 255], [132, 132, 132, 255],
        [104, 104, 104, 255], [104, 104, 104, 255]]);

    // _v10 bengkel leak patterns: green-only AO, neutral
    // channel among masks, dark-red mask, near-white posts.
    let leaks = vec![[0, 235, 0, 255], [50, 0, 0, 255], [255, 50, 0, 255], [216, 216, 255, 255]];
    let (bytes, _) = write_dff(&asset_with(leaks), &DffOptions::default()).unwrap();
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    assert!(g.prelit.iter().all(|c| c[0] == c[1] && c[1] == c[2] && c[0] <= 168),
        "all grayscale capped: {:?}", g.prelit);
    assert_eq!(g.prelit[1], [103, 103, 103, 255], "(50,0,0) neutral channel curve");
    assert_eq!(g.prelit[2], [103, 103, 103, 255], "(255,50,0) neutral channel curve");

    // Exactly 50% packed is not a submesh majority, but the
    // per-vertex guard still curves packed vertices (never green
    // tint); dark non-green (10,20,30) and white stay verbatim.
    let half = vec![[35, 98, 0, 0], [0, 51, 0, 255], [10, 20, 30, 255], [255, 255, 255, 255]];
    let (bytes, _) = write_dff(&asset_with(half), &DffOptions::default()).unwrap();
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    assert_eq!(g.prelit[..4], [[144, 144, 144, 255], [104, 104, 104, 255],
        [36, 36, 36, 255], [140, 140, 140, 255]]);

    // Majority packed mixed with genuine colours (bengkel
    // room1_part1 74.7%): curve applies to every vertex.
    let majority = vec![[35, 98, 0, 0], [0, 51, 0, 255], [0, 88, 0, 255], [255, 255, 255, 255]];
    let (bytes, report) = write_dff(&asset_with(majority), &DffOptions::default()).unwrap();
    assert!(report.diagnostics.iter()
        .any(|d| d.code == "export_dff_vertex_colours_packed_curve"));
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    assert_eq!(g.prelit[3], [140, 140, 140, 255], "_v10 white scales to 140, never clip");
}

/// _v9 exterior regression (Bent _v8 video: neon orange/pink/
/// yellow planes): saturated Colour0 blend-mask majority
/// (road mean (249,134,2), 98% saturated) must become neutral
/// prelit 104; a missing-diffuse material with white
/// matMaterialColorScale must be grey 128 with modulate flag,
/// not white. Per-submesh: packed interior submesh in the same
/// DFF still takes the AO curve.
#[test]
fn blend_mask_neutral_and_missing_diffuse_grey_modulate() {
    let quad = |mat: usize, x: f32, colors: Vec<[u8; 4]>| {
        let positions = vec![[x, 0.0, 0.0], [x + 1.0, 0.0, 0.0], [x + 1.0, 1.0, 2.0], [x, 1.0, 2.0]];
        IrSubmesh {
            material_index: Some(mat), source_shader_index: Some(mat as u32),
            lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; 4],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 4],
            colors, bounds: IrBounds::from_positions(&positions),
            positions, indices: vec![0, 1, 2, 0, 2, 3], status: Default::default(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let material = |tex: &str| IrMaterial {
        name: tex.into(), shader_file: Some("hash_1e23223d".into()),
        base_color: Some([1.0, 1.0, 1.0, 1.0]),
        diffuse_texture: Some(tex.into()), texture_slots: Default::default(),
        alpha: Some(1.0), blend: "opaque".into(), flags: Vec::new(),
        unsupported_props: Vec::new(), status: Default::default(),
    };
    let asset = IrAsset {
        name: Some("ext".into()),
        submeshes: vec![
            quad(0, 0.0, vec![[255, 128, 0, 255], [255, 0, 128, 255], [128, 255, 0, 0], [255, 200, 0, 255]]),
            quad(1, 2.0, vec![[0, 51, 0, 0]; 4]),
        ],
        materials: vec![material("im_road_007"), material("wall_white_Albedo")],
        textures: vec![dds_rgba_texture("wall_white_Albedo", 4, 4, [194, 194, 195, 255])],
        collision: None, entities: Vec::new(),
        interior: InteriorExtension::default(),
        bounds: IrBounds::default(), provenance: prov(), diagnostics: Vec::new(),
    };
    let (bytes, report) = write_dff(&asset, &DffOptions::default()).unwrap();
    assert!(report.diagnostics.iter()
        .any(|d| d.code == "export_dff_vertex_colours_blend_mask_neutral"),
        "{:?}", report.diagnostics);
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    assert_ne!(g.flags & 0x40, 0, "modulate so SA applies the grey");
    assert!(g.prelit[..4].iter().all(|c| *c == [104, 104, 104, 255]),
        "blend mask neutral, not neon: {:?}", &g.prelit[..4]);
    assert!(g.prelit[4..].iter().all(|c| *c == [104, 104, 104, 255]),
        "packed neutral curve: {:?}", &g.prelit[4..]);
    assert_eq!(g.materials[0].texture_name, None, "absent diffuse untextured");
    assert_eq!(g.materials[0].color, [84, 84, 88, 255],
        "_v11 road-name asphalt colour despite white base_color");
    assert_eq!(g.materials[1].color, [255, 255, 255, 255], "textured white untouched");
}

/// _v7 SA material classes: glass/decal/alpha (alpha_blend) and
/// cutout (alpha_test) get material alpha 254 + geometry modulate
/// flag; emissive is ambient-only with prelit 200; opaque stays
/// alpha 255 / diffuse 1; a diffuse texture without pixels and a
/// textureless material are written untextured grey, never a
/// dangling raster reference or blown-out white.
#[test]
fn sa_material_classes_alpha_emissive_missing_texture() {
    let material = |name: &str, tex: Option<&str>, blend: &str, flags: Vec<&str>| IrMaterial {
        name: name.into(), shader_file: None, base_color: None,
        diffuse_texture: tex.map(|t| t.into()), texture_slots: Default::default(),
        alpha: None, blend: blend.into(),
        flags: flags.iter().map(|f| f.to_string()).collect(),
        unsupported_props: Vec::new(), status: Default::default(),
    };
    let quad = |mat: usize, x: f32| {
        let positions = vec![[x, 0.0, 0.0], [x + 1.0, 0.0, 0.0], [x + 1.0, 1.0, 2.0], [x, 1.0, 2.0]];
        IrSubmesh {
            material_index: Some(mat), source_shader_index: Some(mat as u32),
            lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; 4],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 4],
            colors: vec![[0, 51, 0, 0]; 4],
            bounds: IrBounds::from_positions(&positions),
            positions, indices: vec![0, 1, 2, 0, 2, 3], status: Default::default(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let asset = IrAsset {
        name: Some("classes".into()),
        submeshes: vec![quad(0, 0.0), quad(1, 2.0), quad(2, 4.0), quad(3, 6.0), quad(4, 8.0), quad(5, 10.0)],
        materials: vec![
            material("glass", Some("diff"), "alpha_blend", vec!["glass"]),
            material("decal", Some("diff"), "alpha_blend", vec!["decal"]),
            material("cutout", Some("diff"), "alpha_test", vec!["cutout"]),
            material("lamp", Some("diff"), "opaque", vec!["emissive"]),
            material("wall", Some("diff"), "opaque", vec![]),
            material("branches", Some("nxg_im_branches_44b"), "alpha_test", vec!["cutout"]),
        ],
        textures: vec![dds_rgba_texture("diff", 4, 4, [50, 58, 54, 80])],
        collision: None, entities: Vec::new(),
        interior: InteriorExtension::default(),
        bounds: IrBounds::default(), provenance: prov(), diagnostics: Vec::new(),
    };
    let (bytes, report) = write_dff(&asset, &DffOptions::default()).unwrap();
    assert!(report.diagnostics.iter()
        .any(|d| d.code == "export_dff_texture_missing_untextured"),
        "{:?}", report.diagnostics);
    let parsed = crate::assets::dff::parse(&bytes).unwrap();
    let g = &parsed.geometries[0];
    assert_ne!(g.flags & 0x40, 0, "modulate material colour flag");
    assert_ne!(g.flags & 0x08, 0, "prelit flag");
    let m = &g.materials;
    assert_eq!(m.len(), 6);
    for i in [1, 2] {
        assert_eq!(m[i].color[3], 254, "alpha class material {i} alpha 254");
    }
    assert_eq!(m[0].color, [210, 220, 225, 224],
        "_v10 glass neutral transparent, not opaque pink");
    assert_eq!(m[3].color[3], 255, "emissive opaque alpha");
    assert_eq!(m[4].color, [255, 255, 255, 255], "opaque untouched");
    assert_eq!(m[3].ambient, 1.0);
    assert_eq!(m[3].diffuse, 0.0, "emissive ambient-only");
    assert_eq!(m[4].diffuse, 1.0, "opaque diffuse unchanged");
    assert_eq!(m[5].texture_name, None, "missing-pixel texture not referenced");
    assert_eq!(m[5].color, [128, 128, 128, 255], "_v11 missing-pixel opaque grey alpha 255");
    // Prelit: emissive quad 200, others neutral curve 104.
    // (Vertex order includes _v12 offset copies, so search.)
    assert!(g.prelit.contains(&[200, 200, 200, 255]), "emissive prelit 200");
    assert_eq!(g.prelit[0], [104, 104, 104, 255], "packed neutral curve");
    // Derived collision _v10 floor-only + _v14 glass panel:
    // every quad here is vertical; only the large glass quad
    // (1 m wide, 2 m tall, non-door asset) keeps its 2 panel
    // faces — decal/cutout/emissive/opaque vertical stays
    // collision-free (invisible-wall fix).
    let col_at = bytes.windows(4).position(|w| w == b"COL3").expect("embedded COL3");
    let col = crate::assets::col::parse(&bytes[col_at..]).unwrap();
    let body = col.models[0].body.as_ref().expect("COL3 body");
    assert_eq!(body.faces.len(), 2, "only glass panel faces collide");
    assert_eq!(body.boxes.len(), 0, "no minimal base box when panel faces exist");
}

/// DL validator regression (bengkel _v2, 2027-01-01): room1
/// part1/part2 were the only rejected models and the only ones
/// with a BinMesh material split above 8_192 triangles /
/// 16_384 unique vertices. A single-material soup above both
/// caps must chunk into multiple splits repeating the material,
/// each below both caps, losing no indices.
#[test]
fn binmesh_splits_chunked_below_dl_validator_caps() {
    use super::export::{BINMESH_SPLIT_MAX_TRIANGLES, BINMESH_SPLIT_MAX_UNIQUE_VERTICES};
    // 9_000 disjoint triangles = 27_000 unique vertices, 1 material.
    let tris = 9_000usize;
    let mut positions = Vec::with_capacity(tris * 3);
    let mut indices = Vec::with_capacity(tris * 3);
    for i in 0..tris {
        let x = i as f32 * 0.01;
        positions.extend([[x, 0.0, 0.0], [x + 0.005, 0.0, 0.0], [x, 0.005, 1.0]]);
        let b = (i * 3) as u32;
        indices.extend([b, b + 1, b + 2]);
    }
    let asset = IrAsset {
        name: Some("soup".into()),
        submeshes: vec![IrSubmesh {
            material_index: Some(0), source_shader_index: Some(0),
            lod: "High".into(),
            normals: vec![[0.0, 0.0, 1.0]; positions.len()],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; positions.len()],
            colors: Vec::new(), bounds: IrBounds::from_positions(&positions),
            positions, indices, status: Default::default(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }],
        materials: vec![IrMaterial {
            name: "m".into(), shader_file: None, base_color: None,
            diffuse_texture: Some("tex".into()), texture_slots: Default::default(),
            alpha: None, blend: "opaque".into(), flags: Vec::new(),
            unsupported_props: Vec::new(), status: Default::default(),
        }],
        textures: Vec::new(), collision: None, entities: Vec::new(),
        interior: InteriorExtension::default(), bounds: IrBounds::default(),
        provenance: prov(), diagnostics: Vec::new(),
    };
    let (bytes, report) = write_dff(&asset, &DffOptions::default()).unwrap();
    assert!(report.diagnostics.iter()
        .any(|d| d.code == "export_dff_binmesh_split_chunked"),
        "{:?}", report.diagnostics);
    // Locate BinMesh by walking the chunk tree (a raw byte search
    // false-positives on vertex/index data at this size).
    fn find_binmesh(bytes: &[u8], start: usize, end: usize) -> Option<usize> {
        let mut off = start;
        while off + 12 <= end {
            let typ = u32::from_le_bytes(bytes[off..off + 4].try_into().unwrap());
            let size = u32::from_le_bytes(bytes[off + 4..off + 8].try_into().unwrap()) as usize;
            if typ == 0x050E {
                return Some(off);
            }
            if matches!(typ, 0x10 | 0x1A | 0x0F | 0x03) {
                if let Some(found) = find_binmesh(bytes, off + 12, off + 12 + size) {
                    return Some(found);
                }
            }
            off += 12 + size;
        }
        None
    }
    let at = find_binmesh(&bytes, 0, bytes.len()).expect("BinMesh PLG chunk");
    let rd = |off: usize| u32::from_le_bytes(bytes[off..off + 4].try_into().unwrap()) as usize;
    let payload = at + 12;
    let split_count = rd(payload + 4);
    assert!(split_count >= 2, "oversized material group must chunk, got {split_count}");
    assert_eq!(rd(payload + 8), tris * 6, "_v11 thin soup double-sided, no indices lost");
    let mut off = payload + 12;
    let mut total = 0usize;
    for _ in 0..split_count {
        let count = rd(off);
        assert_eq!(rd(off + 4), 0, "chunked splits repeat the material index");
        assert!(count / 3 <= BINMESH_SPLIT_MAX_TRIANGLES,
            "split {count} indices over triangle cap");
        let unique: std::collections::HashSet<u32> = (0..count)
            .map(|i| rd(off + 8 + i * 4) as u32).collect();
        assert!(unique.len() <= BINMESH_SPLIT_MAX_UNIQUE_VERTICES,
            "split {} unique vertices over cap", unique.len());
        total += count;
        off += 8 + count * 4;
    }
    assert_eq!(total, tris * 6);
}


/// _v11: alpha evidence gating — near-opaque alpha_blend becomes
/// opaque 255, opaque hash-shader alpha-mask becomes alpha 254,
/// glass_env opaque diffuse (blank TV) opaque, real glass kept,
/// absent road diffuse asphalt colour, thin/alpha double-sided.
#[test]
fn v11_alpha_evidence_and_double_sided() {
    let material = |name: &str, tex: &str, blend: &str, flags: Vec<&str>| IrMaterial {
        name: name.into(), shader_file: Some("hash_30290bce".into()), base_color: None,
        diffuse_texture: Some(tex.into()), texture_slots: Default::default(),
        alpha: None, blend: blend.into(),
        flags: flags.iter().map(|f| f.to_string()).collect(),
        unsupported_props: Vec::new(), status: Default::default(),
    };
    let quad = |mat: usize, x: f32| {
        let positions = vec![[x, 0.0, 0.0], [x + 1.0, 0.0, 0.0], [x + 1.0, 0.0, 2.0], [x, 0.0, 2.0]];
        IrSubmesh {
            material_index: Some(mat), source_shader_index: Some(mat as u32),
            lod: "High".into(), normals: vec![[0.0, 1.0, 0.0]; 4],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 4],
            colors: vec![[0, 51, 0, 0]; 4],
            bounds: IrBounds::from_positions(&positions),
            positions, indices: vec![0, 1, 2, 0, 2, 3], status: Default::default(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let asset = IrAsset {
        name: Some("v11".into()),
        submeshes: vec![quad(0,0.0),quad(1,2.0),quad(2,4.0),quad(3,6.0),quad(4,8.0)],
        materials: vec![
            material("locker","locker_d","alpha_blend",vec!["decal"]),
            material("plant","plant_d","opaque",vec![]),
            material("tv","tv_d","alpha_blend",vec!["glass"]),
            material("door_glass","diff","alpha_blend",vec!["glass"]),
            material("road","im_road_007","opaque",vec![]),
        ],
        textures: vec![
            dds_rgba_texture("locker_d",4,4,[90,40,40,252]),
            // Real alpha mask: half the texels fully transparent
            // (bengkel plant 32% near-zero), not uniform alpha.
            {
                let mut t = dds_rgba_texture("plant_d",4,4,[40,90,40,255]);
                if let Some(px) = &mut t.rgba8 {
                    for p in px.chunks_exact_mut(4).take(8) { p[3] = 0; }
                }
                t
            },
            dds_rgba_texture("tv_d",4,4,[40,40,41,255]),
            dds_rgba_texture("diff",4,4,[50,58,54,80]),
        ],
        collision: None, entities: Vec::new(),
        interior: InteriorExtension::default(),
        bounds: IrBounds::default(), provenance: prov(), diagnostics: Vec::new(),
    };
    let (bytes, _) = write_dff(&asset, &DffOptions { lod: None, untextured_missing_diffuse: true }).unwrap();
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    assert_eq!(g.materials[0].color[3], 255, "near-opaque decal opaque");
    assert_eq!(g.materials[1].color[3], 254, "alpha-mask plant alpha class");
    assert_eq!(g.materials[2].color[3], 255, "blank TV opaque not glass");
    assert_eq!(g.materials[3].color, [210,220,225,224], "door glass kept transparent");
    assert_eq!(g.materials[4].color, [84,84,88,255], "absent road asphalt");
    assert_eq!(g.materials[4].texture_name, None);
    // Open quads double-sided (4 quads x4 tris), decal single (2).
    assert_eq!(g.triangles.len(), 18, "open sheets double-sided, decal single");
}

/// _v12 anti-flicker (Bent _v11 "nge bling nge bling"): reversed
/// double-sided copies offset behind the front face (never
/// coplanar on the same vertices), decals lifted off the surface
/// behind them, closed alpha solids single-sided, exact
/// duplicate triangles dropped. Invariant: no two emitted
/// triangles share a vertex set or an identical position set.
#[test]
fn v12_anti_flicker_offset_copies_and_decal_lift() {
    let material = |name: &str, tex: &str, blend: &str, flags: Vec<&str>| IrMaterial {
        name: name.into(), shader_file: Some("hash_x".into()), base_color: None,
        diffuse_texture: Some(tex.into()), texture_slots: Default::default(),
        alpha: None, blend: blend.into(),
        flags: flags.iter().map(|f| f.to_string()).collect(),
        unsupported_props: Vec::new(), status: Default::default(),
    };
    // Vertical quad in the y=const plane, winding normal -y.
    let quad = |mat: usize, x: f32, indices: Vec<u32>| {
        let positions = vec![[x, 0.0, 0.0], [x + 1.0, 0.0, 0.0], [x + 1.0, 0.0, 2.0], [x, 0.0, 2.0]];
        IrSubmesh {
            material_index: Some(mat), source_shader_index: Some(mat as u32),
            lod: "High".into(), normals: vec![[0.0, -1.0, 0.0]; 4],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 4],
            colors: vec![[0, 51, 0, 0]; 4],
            bounds: IrBounds::from_positions(&positions),
            positions, indices, status: Default::default(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    // Closed alpha cube (every edge shared by 2 triangles).
    let cube = {
        let positions = vec![
            [10.0, 0.0, 0.0], [11.0, 0.0, 0.0], [11.0, 1.0, 0.0], [10.0, 1.0, 0.0],
            [10.0, 0.0, 1.0], [11.0, 0.0, 1.0], [11.0, 1.0, 1.0], [10.0, 1.0, 1.0],
        ];
        let indices = vec![
            0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4,
            2,3,7, 2,7,6, 1,2,6, 1,6,5, 3,0,4, 3,4,7,
        ];
        IrSubmesh {
            material_index: Some(2), source_shader_index: Some(2),
            lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; 8],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 8],
            colors: vec![[0, 51, 0, 0]; 8],
            bounds: IrBounds::from_positions(&positions),
            positions, indices, status: Default::default(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let asset = IrAsset {
        name: Some("v12".into()),
        submeshes: vec![
            quad(0, 0.0, vec![0, 1, 2, 0, 2, 3]),          // alpha sheet: double
            quad(1, 2.0, vec![0, 1, 2, 0, 2, 3]),          // decal: lifted, single
            cube,                                            // closed alpha: single
            // opaque thin, with an exact duplicate and a source
            // reversed face of the first triangle:
            quad(3, 20.0, vec![0, 1, 2, 0, 1, 2, 0, 2, 1, 0, 2, 3]),
            // opaque floor (single-sided) carrying a source
            // reversed pair: back face kept but offset.
            IrSubmesh {
                material_index: Some(3), source_shader_index: Some(3),
                lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; 4],
                tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 4],
                colors: vec![[0, 51, 0, 0]; 4],
                bounds: IrBounds::default(),
                positions: vec![[30.0, 0.0, 0.0], [31.0, 0.0, 0.0], [31.0, 1.0, 0.0], [30.0, 1.0, 0.0]],
                indices: vec![0, 1, 2, 0, 2, 1], status: Default::default(),
            
                suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
                drop_derived_collision: Vec::new(),
            },
        ],
        materials: vec![
            material("plant", "plant_d", "opaque", vec![]),
            material("poster", "poster_d", "alpha_blend", vec!["decal"]),
            material("bottle", "bottle_d", "alpha_blend", vec![]),
            material("wall", "wall_d", "opaque", vec![]),
        ],
        textures: vec![
            dds_rgba_texture("plant_d", 4, 4, [40, 90, 40, 80]),
            dds_rgba_texture("poster_d", 4, 4, [200, 200, 200, 100]),
            dds_rgba_texture("bottle_d", 4, 4, [40, 90, 40, 80]),
            dds_rgba_texture("wall_d", 4, 4, [120, 120, 120, 255]),
        ],
        collision: None, entities: Vec::new(),
        interior: InteriorExtension::default(),
        bounds: IrBounds::default(), provenance: prov(), diagnostics: Vec::new(),
    };
    let (bytes, report) = write_dff(&asset, &DffOptions { lod: None, untextured_missing_diffuse: true }).unwrap();
    assert!(report.diagnostics.iter().any(|d| d.code == "export_dff_anti_flicker"),
        "{:?}", report.diagnostics);
    let g = &crate::assets::dff::parse(&bytes).unwrap().geometries[0];
    // alpha sheet 4 + decal 2 + closed cube 12 + opaque thin
    // (2 front + 2 generated back, duplicate dropped, source
    // reversed already covered by the generated copy)
    // + opaque floor source reversed pair 2 = 24.
    assert_eq!(g.triangles.len(), 24, "double only open sheets");
    // Invariant: no shared vertex-index set, no identical
    // position set (exact coplanar pair) anywhere.
    let mut index_sets = std::collections::HashSet::new();
    let mut position_sets = std::collections::HashSet::new();
    for tri in &g.triangles {
        let mut key = *tri;
        key.sort();
        assert!(index_sets.insert(key), "shared vertex set {tri:?}");
        let mut pkey: Vec<(u32, u32, u32)> = tri.iter()
            .map(|&vi| { let p = g.positions[vi as usize];
                (p[0].to_bits(), p[1].to_bits(), p[2].to_bits()) })
            .collect();
        pkey.sort();
        assert!(position_sets.insert(pkey), "coplanar identical triangle {tri:?}");
    }
    // Decal quad lifted 30 mm (_v14: was 12 mm; OFFICE facade
    // overlay sat 4 mm from its panel) along its -y face
    // normal; alpha sheet front stays at y=0, its back copy
    // sits at y=+12 mm (behind the -y-facing front).
    let ys: Vec<f32> = g.positions.iter().map(|p| p[1]).collect();
    assert!(ys.iter().any(|&y| (y + 0.030).abs() < 1e-6), "decal lift: {ys:?}");
    assert!(ys.iter().any(|&y| (y - 0.012).abs() < 1e-6), "back-face offset: {ys:?}");
}

/// _v12 transparency audit (Bent: "tekstur/model masih ada yang
/// tembus"): opaque-shader diffuse alpha is a specular mask
/// (water cooler mean 211 / light table uniform 149, ~0%
/// near-zero texels) and must write material alpha 255, not
/// 254; a near-opaque decal (locker mean 252) is opaque; a real
/// alpha mask (>10% fully transparent texels: plant) and
/// glass-named translucent diffuse (streetlight glass) stay
/// alpha 254; pixel-less glass is opaque grey, not alpha 128;
/// explicit base alpha on an opaque shader is forced 255 while
/// explicit alpha on an alpha shader is kept; an opaque-only
/// raster (BG_cable holes) is written with alpha forced 255;
/// a raster shared by opaque+alpha materials is duplicated
/// (`_opq`, forced) so the transparent use keeps its alpha;
/// an open opaque floor sheet gets the offset back-face copy.
#[test]
fn v12_transparency_classes_opaque_raster_and_open_sheet() {
    let material = |name: &str, tex: Option<&str>, blend: &str,
                    flags: Vec<&str>, base_a: Option<f32>| IrMaterial {
        name: name.into(), shader_file: Some("hash_x".into()),
        base_color: base_a.map(|a| [1.0, 1.0, 1.0, a]),
        diffuse_texture: tex.map(|t| t.into()), texture_slots: Default::default(),
        alpha: base_a, blend: blend.into(),
        flags: flags.iter().map(|f| f.to_string()).collect(),
        unsupported_props: Vec::new(), status: Default::default(),
    };
    // Horizontal floor quad (not thin-vertical): open sheet.
    let quad = |mat: usize, x: f32| {
        let positions = vec![[x, 0.0, 0.0], [x + 1.0, 0.0, 0.0], [x + 1.0, 1.0, 0.0], [x, 1.0, 0.0]];
        IrSubmesh {
            material_index: Some(mat), source_shader_index: Some(mat as u32),
            lod: "High".into(), normals: vec![[0.0, 0.0, 1.0]; 4],
            tangents: Vec::new(), uvs: vec![[0.0, 0.0]; 4],
            colors: vec![[0, 51, 0, 0]; 4],
            bounds: IrBounds::from_positions(&positions),
            positions, indices: vec![0, 1, 2, 0, 2, 3], status: Default::default(),
        
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }
    };
    let mut plant = dds_rgba_texture("plant_d", 4, 4, [40, 90, 40, 255]);
    if let Some(px) = &mut plant.rgba8 {
        for p in px.chunks_exact_mut(4).take(8) { p[3] = 0; } // 50% mask holes
    }
    let mut cable = dds_rgba_texture("BG_cable", 4, 4, [30, 30, 30, 255]);
    if let Some(px) = &mut cable.rgba8 { px[3] = 0; } // one hole texel
    let asset = IrAsset {
        name: Some("v12tembus".into()),
        submeshes: (0..10).map(|i| quad(i, i as f32 * 2.0)).collect(),
        materials: vec![
            material("cooler", Some("cooler_d"), "opaque", vec![], None),
            material("locker_decal", Some("locker_d"), "alpha_blend", vec!["decal"], None),
            material("plant", Some("plant_d"), "opaque", vec![], None),
            material("lamp_glass", Some("prop_streetlight_glass"), "opaque", vec![], None),
            material("cable", Some("BG_cable"), "opaque", vec![], None),
            material("glass_missing", Some("no_such_diff"), "alpha_blend", vec!["glass"], None),
            material("explicit_opaque", Some("wall_d"), "opaque", vec![], Some(0.5)),
            material("explicit_alpha", Some("wall_d"), "alpha_blend", vec![], Some(0.5)),
            material("shared_opaque", Some("shared_d"), "opaque", vec![], None),
            material("shared_alpha", Some("shared_d"), "alpha_blend", vec![], None),
        ],
        textures: vec![
            dds_rgba_texture("cooler_d", 4, 4, [180, 200, 210, 211]),
            dds_rgba_texture("locker_d", 4, 4, [90, 40, 40, 252]),
            plant,
            dds_rgba_texture("prop_streetlight_glass", 4, 4, [220, 220, 200, 149]),
            cable,
            dds_rgba_texture("wall_d", 4, 4, [120, 120, 120, 255]),
            dds_rgba_texture("shared_d", 4, 4, [100, 100, 100, 100]),
        ],
        collision: None, entities: Vec::new(),
        interior: InteriorExtension::default(),
        bounds: IrBounds::default(), provenance: prov(), diagnostics: Vec::new(),
    };
    let dir = std::env::temp_dir().join(format!("convert14-v12tembus-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let opts = FolderExportOptions {
        dff: DffOptions { lod: None, untextured_missing_diffuse: true },
        ..Default::default()
    };
    let (results, proof) = export_asset_to_folder(&asset, &dir, "v12tembus", &opts).unwrap();
    assert!(results.iter().all(|r| r.status == "written"), "{results:?}");
    let txd_result = results.iter().find(|r| r.file_name == "v12tembus.txd").unwrap();
    for code in ["export_txd_opaque_alpha_forced", "export_txd_opaque_raster_duplicated"] {
        assert!(txd_result.diagnostics.iter().any(|d| d.code == code),
            "missing {code}: {:?}", txd_result.diagnostics);
    }
    let dff = std::fs::read(dir.join("v12tembus.dff")).unwrap();
    let g = &crate::assets::dff::parse(&dff).unwrap().geometries[0];
    let alpha: Vec<u8> = g.materials.iter().map(|m| m.color[3]).collect();
    assert_eq!(alpha, vec![255, 255, 254, 254, 255, 255, 255, 128, 255, 254],
        "spec-mask/near-opaque-decal/pixel-less-glass/explicit-opaque = 255; \
         mask/glass-named/shared-alpha = 254; explicit alpha kept 128");
    assert_eq!(g.materials[5].texture_name, None, "pixel-less glass untextured");
    assert_eq!(g.materials[8].texture_name.as_deref(), Some("shared_d_opq"),
        "opaque use repointed at duplicated raster");
    assert_eq!(g.materials[9].texture_name.as_deref(), Some("shared_d"),
        "transparent use keeps original raster");
    // Every quad is an open opaque/alpha sheet (decal single):
    // 9 double-sided quads x4 tris + 1 decal quad x2 = 38, and
    // back copies sit 8 mm below the z=0 floors (no coplanar).
    assert_eq!(g.triangles.len(), 38, "open sheets double-sided, decal single");
    assert!(g.positions.iter().any(|p| (p[2] + 0.012).abs() < 1e-6),
        "back-face offset below floor");
    // TXD rasters: opaque-only alpha forced 255 (DXT1 at 4x4),
    // alpha/shared originals keep their alpha.
    let txd = std::fs::read(dir.join("v12tembus.txd")).unwrap();
    let parsed = crate::assets::txd::parse(&txd).unwrap();
    let raster_alpha = |name: &str| -> Vec<u8> {
        let raster = parsed.textures.iter().flat_map(|t| &t.rasters)
            .find(|r| r.name.eq_ignore_ascii_case(name))
            .unwrap_or_else(|| panic!("raster {name} missing"));
        let raw = &txd[raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
        let rgba = crate::assets::txd::decode_rgba8(raster, raw).unwrap()
            .unwrap_or_else(|| panic!("raster {name} not decodable"));
        rgba.chunks_exact(4).map(|p| p[3]).collect()
    };
    for name in ["cooler_d", "locker_d", "BG_cable", "shared_d_opq"] {
        assert!(raster_alpha(name).iter().all(|&a| a == 255),
            "{name} raster alpha forced opaque");
    }
    assert!(raster_alpha("shared_d").iter().all(|&a| a == 160),
        "shared original raster alpha kept for transparent use");
    assert!(raster_alpha("prop_streetlight_glass").iter().all(|&a| a == 238),
        "alpha-class raster alpha kept");
    assert!(proof.dff_texture_names.iter().any(|n| n == "shared_d_opq"));
    let _ = std::fs::remove_dir_all(&dir);
}
