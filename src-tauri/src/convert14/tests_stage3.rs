//! P14 stage 3 tests (P14-7 pipeline, P14-8 batch, P14-9 round-trip
//! fixtures, P14-10 benchmark): synthetic CW-XML/DDS fixtures in temp
//! dirs created and removed by the tests themselves.

use super::export::{round_trip, write_col, write_dff, write_txd, ColVersion, DffOptions, TxdFormat};
use super::ir::{IrAsset, IrBounds, IrCollision, IrCollisionPrimitive, IrMaterial, IrSubmesh, IrTexture, PropStatus};
use super::pipeline::{batch_convert, benchmark, convert_export, convert_inspect, ConvertOptions};
use crate::gta5::Provenance;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("gtoe-p14s3-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

const HOUSE_XML: &str = r#"<?xml version="1.0"?>
<Drawable><Name>house</Name>
<BoundingBoxMin x="-1" y="-1" z="0"/><BoundingBoxMax x="1" y="1" z="2"/>
<ShaderGroup><TextureDictionary>
<Item><Name>wall</Name><Width value="4"/><Height value="4"/><MipLevels value="1"/><Format>D3DFMT_DXT1</Format></Item>
<Item><Name>glass</Name><Width value="4"/><Height value="4"/><MipLevels value="1"/><Format>D3DFMT_DXT5</Format></Item>
</TextureDictionary><Shaders>
<Item><Name>wall_mat</Name><FileName>default.sps</FileName><Parameters>
<Item name="DiffuseSampler" type="Texture"><Name>wall</Name></Item>
<Item name="BumpSampler" type="Texture"><Name>wall_n</Name></Item>
</Parameters></Item>
<Item><Name>glass_mat</Name><FileName>default.sps</FileName><Parameters>
<Item name="DiffuseSampler" type="Texture"><Name>glass</Name></Item>
<Item name="matMaterialColorScale" type="Vector" x="1" y="1" z="1" w="0.5"/>
</Parameters></Item>
</Shaders></ShaderGroup>
<DrawableModelsHigh><Item><HasSkin value="0"/><Geometries>
<Item><ShaderIndex value="0"/><VertexBuffer><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
<Data>-1 -1 0 0 0 1 255 255 255 255 0 0
1 -1 0 0 0 1 255 255 255 255 1 0
1 1 0 0 0 1 255 255 255 255 1 1
-1 1 0 0 0 1 255 255 255 255 0 1</Data></VertexBuffer>
<IndexBuffer><Data>0 1 2 0 2 3</Data></IndexBuffer></Item>
<Item><ShaderIndex value="1"/><VertexBuffer><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
<Data>-1 1 0 0 -1 0 255 255 255 128 0 0
1 1 0 0 -1 0 255 255 255 128 1 0
1 1 2 0 -1 0 255 255 255 128 1 1
-1 1 2 0 -1 0 255 255 255 128 0 1</Data></VertexBuffer>
<IndexBuffer><Data>0 1 2 0 2 3</Data></IndexBuffer></Item>
</Geometries></Item></DrawableModelsHigh>
<Bounds type="Composite"><Children>
<Item type="GeometryBVH"><Vertices>-1, -1, 0
1, -1, 0
1, 1, 0
-1, 1, 0</Vertices><Polygons>
<Triangle m="7" v1="0" v2="1" v3="2"/>
<Triangle v1="0" v2="2" v3="3"/>
<Sphere v1="0" radius="0.5"/>
</Polygons></Item>
</Children></Bounds>
</Drawable>"#;

fn dds_dxt1_red() -> Vec<u8> {
    let mut b = vec![0u8; 128];
    b[0..4].copy_from_slice(b"DDS ");
    b[12..16].copy_from_slice(&4u32.to_le_bytes());
    b[16..20].copy_from_slice(&4u32.to_le_bytes());
    b[28..32].copy_from_slice(&1u32.to_le_bytes());
    b[80..84].copy_from_slice(&0x4u32.to_le_bytes());
    b[84..88].copy_from_slice(b"DXT1");
    b.extend_from_slice(&[0x00, 0xF8, 0x1F, 0x00, 0, 0, 0, 0]);
    b
}

fn write_house(dir: &PathBuf) -> PathBuf {
    let xml = dir.join("house.ydr.xml");
    std::fs::write(&xml, HOUSE_XML).unwrap();
    std::fs::write(dir.join("wall.dds"), dds_dxt1_red()).unwrap();
    // glass.dds intentionally absent: missing sidecar diagnostic.
    xml
}

#[test]
fn pipeline_inspect_metrics_compat_and_missing_dependency() {
    let dir = temp_dir("inspect");
    let xml = write_house(&dir);
    let result = convert_inspect(&xml.to_string_lossy(), &ConvertOptions::default()).unwrap();
    assert_eq!(result.assets.len(), 1);
    let a = &result.assets[0];
    assert_eq!(a.metrics.submeshes, 2, "multi-geometry preserved");
    assert_eq!(a.metrics.vertices, 8);
    assert_eq!(a.metrics.triangles, 4);
    assert_eq!(a.metrics.materials, 2, "multi-material preserved");
    assert_eq!(a.metrics.textures, 2);
    assert_eq!(a.metrics.textures_with_pixels, 1, "wall.dds sidecar decoded, glass missing");
    assert!(a.metrics.collision_primitives >= 3);
    assert_eq!(a.preview.len(), 2);
    assert!(!a.preview_truncated);
    assert!(
        a.diagnostics.iter().any(|d| d.code == "texture_sidecar_missing"),
        "{:?}", a.diagnostics
    );
    assert!(
        a.diagnostics.iter().any(|d| d.code == "material_props_unsupported"),
        "bump sampler unsupported property reported"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn pipeline_export_round_trip_conflict_and_format_selection() {
    let dir = temp_dir("export");
    let xml = write_house(&dir);
    let out = dir.join("out");
    let opts = ConvertOptions::default();
    let result = convert_export(&xml.to_string_lossy(), &out.to_string_lossy(), None, &opts).unwrap();
    let a = &result.assets[0];
    let written: Vec<&str> = a.files.iter().filter(|f| f.status == "written").map(|f| f.file_name.as_str()).collect();
    assert!(written.contains(&"house.dff"), "{written:?}");
    assert!(written.contains(&"house.col"), "{written:?}");
    // TXD: wall has pixels, glass does not -> written with loss or blocked honestly.
    let txd = a.files.iter().find(|f| f.file_name == "house.txd").unwrap();
    assert!(txd.status == "written" || txd.status == "blocked", "{}", txd.status);
    // Round-trip proof over produced bytes.
    // DL single-geometry: 2 submeshes merge into 1 geometry,
    // both materials preserved in its material list.
    assert_eq!(a.round_trip.dff_geometries, 1);
    assert_eq!(a.round_trip.dff_materials, 2);
    // 8 source + 8 shared offset-copy vertices: glass quad and
    // open opaque wall quad both double-sided (_v12).
    assert_eq!(a.round_trip.dff_vertices, 20); // _v13 per-face copies
    assert_eq!(a.round_trip.dff_triangles, 8, "_v12 open sheets double-sided");
    assert_eq!(a.round_trip.col_models, 1);
    assert!(a.round_trip.col_faces >= 2);
    assert!(a.round_trip.dff_texture_names.iter().any(|n| n == "wall"));
    // Second export without overwrite: conflicts, files untouched.
    let before = std::fs::read(out.join("house.dff")).unwrap();
    let again = convert_export(&xml.to_string_lossy(), &out.to_string_lossy(), None, &opts).unwrap();
    assert!(again.assets[0].files.iter().any(|f| f.status == "conflict"));
    assert_eq!(std::fs::read(out.join("house.dff")).unwrap(), before);
    // Format selection: DFF only into a fresh folder.
    let out2 = dir.join("out2");
    let only_dff = ConvertOptions { export_txd: false, export_col: false, ..Default::default() };
    let r = convert_export(&xml.to_string_lossy(), &out2.to_string_lossy(), None, &only_dff).unwrap();
    assert!(out2.join("house.dff").is_file());
    assert!(!out2.join("house.txd").exists(), "unselected format never written");
    assert!(!out2.join("house.col").exists());
    assert!(r.assets[0].files.iter().filter(|f| f.status == "blocked").count() >= 2);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn batch_cancel_retry_and_isolation() {
    let dir = temp_dir("batch");
    let xml = write_house(&dir);
    let missing = dir.join("nope.ydr.xml");
    let out = dir.join("batch-out");
    let paths = vec![xml.to_string_lossy().into_owned(), missing.to_string_lossy().into_owned()];
    let cancel = AtomicBool::new(false);
    let mut progress = Vec::new();
    let result = batch_convert(&paths, &out.to_string_lossy(), &ConvertOptions::default(), &cancel, &mut |done, total, _| {
        progress.push((done, total));
    })
    .unwrap();
    assert_eq!(result.converted, 1);
    assert_eq!(result.failed, 1, "missing item fails alone");
    assert_eq!(progress.len(), 2);
    assert!(out.join("house").join("house.dff").is_file(), "per-item isolation folder");
    // Retry only the failed item after creating it.
    std::fs::write(&missing, HOUSE_XML).unwrap();
    let retry = batch_convert(
        &[missing.to_string_lossy().into_owned()],
        &out.to_string_lossy(),
        &ConvertOptions::default(),
        &AtomicBool::new(false),
        &mut |_, _, _| {},
    )
    .unwrap();
    assert_eq!(retry.converted, 1);
    // Pre-cancelled batch writes nothing.
    let out2 = dir.join("cancelled-out");
    let cancelled = batch_convert(
        &paths,
        &out2.to_string_lossy(),
        &ConvertOptions::default(),
        &AtomicBool::new(true),
        &mut |_, _, _| {},
    )
    .unwrap();
    assert_eq!(cancelled.cancelled, 2);
    assert!(!out2.join("house").exists(), "cancelled before start: no partial output");
    let _ = std::fs::remove_dir_all(&dir);
}

fn ir_asset(textured: bool, alpha: bool, collision: bool) -> IrAsset {
    let rgba: Vec<u8> = (0..16).flat_map(|_| [200u8, 30, 30, if alpha { 128 } else { 255 }]).collect();
    IrAsset {
        name: Some("fixture".into()),
        submeshes: vec![IrSubmesh {
            material_index: Some(0),
            source_shader_index: Some(0),
            lod: "High".into(),
            positions: vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0], [0.0, 1.0, 0.0]],
            normals: vec![[0.0, 0.0, 1.0]; 4],
            tangents: vec![],
            uvs: vec![[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
            colors: vec![[255; 4]; 4],
            indices: vec![0, 1, 2, 0, 2, 3],
            bounds: IrBounds::default(),
            status: BTreeMap::new(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }],
        materials: vec![IrMaterial {
            name: "mat".into(),
            shader_file: None,
            base_color: Some([1.0, 1.0, 1.0, if alpha { 0.5 } else { 1.0 }]),
            diffuse_texture: textured.then(|| "tex".to_string()),
            texture_slots: BTreeMap::new(),
            alpha: alpha.then_some(0.5),
            blend: if alpha { "alpha_blend".into() } else { "opaque".into() },
            flags: vec![],
            unsupported_props: vec![],
            status: BTreeMap::new(),
        }],
        textures: if textured {
            vec![IrTexture {
                name: "tex".into(),
                width: Some(4),
                height: Some(4),
                source_format: Some("D3DFMT_DXT5".into()),
                mip_levels: Some(1),
                has_alpha: Some(alpha),
                rgba8: Some(rgba),
                pixel_status: PropStatus::Converted,
                provenance: "fixture".into(),
            }]
        } else {
            vec![]
        },
        collision: collision.then(|| IrCollision {
            node_type: "GeometryBVH".into(),
            vertices: vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0], [0.0, 1.0, 0.0]],
            primitives: vec![
                IrCollisionPrimitive { kind: "Triangle".into(), vertex_indices: vec![0, 1, 2], radius: None, material_index: Some(3), room_id: None },
                IrCollisionPrimitive { kind: "Sphere".into(), vertex_indices: vec![0], radius: Some(0.5), material_index: None, room_id: None },
            ],
            bounds: IrBounds { min: Some([0.0, 0.0, 0.0]), max: Some([1.0, 1.0, 0.0]), ..Default::default() },
            children: vec![],
            status: PropStatus::Native,
        }),
        entities: vec![],
        interior: Default::default(),
        bounds: IrBounds::default(),
        provenance: Provenance::file("fixture", 0),
        diagnostics: vec![],
    }
}

#[test]
fn round_trip_fixture_matrix() {
    // single geometry, untextured, no collision
    let a = ir_asset(false, false, false);
    let (dff, _) = write_dff(&a, &DffOptions::default()).unwrap();
    let proof = round_trip(Some(&dff), None, None);
    // _v12: open quad double-sided (offset back copy).
    assert_eq!((proof.dff_geometries, proof.dff_vertices, proof.dff_triangles), (1, 10, 4));
    // textured + alpha + collision mesh/primitive
    let a = ir_asset(true, true, true);
    let (dff, _) = write_dff(&a, &DffOptions::default()).unwrap();
    let (txd, _) = write_txd(&a.textures, TxdFormat::Auto).unwrap();
    let (sa, _) = super::collision::convert_collision(a.collision.as_ref().unwrap(), Default::default());
    let (col, _) = write_col(&sa, "fixture", 7, ColVersion::Col3).unwrap();
    let proof = round_trip(Some(&dff), Some(&txd), Some(&col));
    assert_eq!(proof.txd_textures, 1);
    assert_eq!(proof.txd_decoded, 1, "alpha texture decodable after round-trip");
    assert_eq!(proof.col_faces, 1);
    assert_eq!(proof.col_spheres, 1);
    assert!(proof.dff_texture_names.iter().any(|n| n == "tex"));
    // malformed bytes are diagnosed, never panics
    let proof = round_trip(Some(b"junk"), Some(b"junk"), Some(b"junk"));
    assert!(proof.diagnostics.len() >= 3, "{:?}", proof.diagnostics);
}

#[test]
fn benchmark_synthetic_counts() {
    let rows = benchmark(&[1, 100, 500, 1000]);
    for r in &rows {
        eprintln!(
            "BENCH resources={} parse_ms={:.2} convert_ms={:.2} export_ms={:.2} total_ms={:.2} rps={:.0} vertices={} triangles={} output_bytes={} approx_ir_bytes={} failures={}",
            r.resources, r.parse_ms, r.convert_ms, r.export_ms, r.total_ms,
            r.resources_per_second, r.vertices, r.triangles, r.output_bytes,
            r.approx_ir_bytes, r.failures
        );
    }
    assert_eq!(rows.len(), 4);
    assert_eq!(rows[0].vertices, 81);
    assert_eq!(rows[0].triangles, 128);
    assert_eq!(rows[1].vertices, 8100);
    assert!(rows.iter().all(|r| r.failures == 0));
    assert!(rows[1].output_bytes > 0);
    assert!(rows[1].approx_ir_bytes > 0);
    assert!(rows[1].total_ms >= 0.0);
    let _ = Ordering::SeqCst; // cancel flag type used above
}
