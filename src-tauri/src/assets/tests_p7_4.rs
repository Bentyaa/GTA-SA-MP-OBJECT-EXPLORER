//! P7-4 regression tests: GLB material provenance extras (explicit DFF
//! slot mapping for the Studio preview), the GLB format cache segment,
//! and the exact-match full-resolution texture image read.
//!
//! Fixture: one synthetic IMG holding `multi.dff` (1 geometry, 3 DFF
//! materials [alphatex, betatex, alphatex] — the duplicate texture name
//! is the dedup case that makes GLB order != DFF slot order) and
//! `multi.txd` (both rasters). No GTA SA file is opened.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use crate::assets::{convert, explorer, store};
use crate::db::open_in_memory;

fn temp_dir(tag: &str) -> PathBuf {
    static SEQ: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "object-explorer-p7-4-{}-{tag}-{}",
        std::process::id(),
        SEQ.fetch_add(1, Ordering::SeqCst)
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn chunk(kind: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + payload.len());
    out.extend_from_slice(&kind.to_le_bytes());
    out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    out.extend_from_slice(&0x1803_FFFFu32.to_le_bytes());
    out.extend_from_slice(payload);
    out
}

fn le32(v: u32) -> [u8; 4] {
    v.to_le_bytes()
}

fn lef(v: f32) -> [u8; 4] {
    v.to_le_bytes()
}

fn material_chunk(texture_name: &str) -> Vec<u8> {
    let mut mat_struct = Vec::new();
    mat_struct.extend_from_slice(&le32(0));
    mat_struct.extend_from_slice(&[255, 255, 255, 255]);
    mat_struct.extend_from_slice(&le32(0));
    mat_struct.extend_from_slice(&le32(1));
    mat_struct.extend_from_slice(&lef(0.5));
    mat_struct.extend_from_slice(&lef(1.0));
    mat_struct.extend_from_slice(&lef(1.0));
    let mut inner = chunk(0x01, &mat_struct);
    let tex_name = format!("{texture_name}\0");
    let tex = chunk(0x02, tex_name.as_bytes());
    let texture = chunk(
        0x06,
        &chunk(0x01, &[1, 0, 0, 0])
            .into_iter()
            .chain(tex)
            .collect::<Vec<_>>(),
    );
    inner.extend_from_slice(&texture);
    chunk(0x07, &inner)
}

/// One geometry chunk: 3 vertices, one triangle per material
/// (triangle i uses material i), materials in list order.
fn build_geometry(texture_names: &[&str], x_offset: f32) -> Vec<u8> {
    let triangles = texture_names.len() as u32;
    let mut g = Vec::new();
    g.extend_from_slice(&0x0037u16.to_le_bytes());
    g.extend_from_slice(&1u16.to_le_bytes());
    g.extend_from_slice(&le32(triangles));
    g.extend_from_slice(&le32(3));
    g.extend_from_slice(&le32(1));
    for i in 0..3 {
        g.extend_from_slice(&lef(i as f32 * 0.5));
        g.extend_from_slice(&lef(1.0 - i as f32 * 0.5));
    }
    for i in 0..triangles {
        g.extend_from_slice(&0u16.to_le_bytes());
        g.extend_from_slice(&1u16.to_le_bytes());
        g.extend_from_slice(&(i as u16).to_le_bytes());
        g.extend_from_slice(&2u16.to_le_bytes());
    }
    for v in [0.0f32, 0.0, 0.0, 1.0] {
        g.extend_from_slice(&lef(v));
    }
    g.extend_from_slice(&le32(1));
    g.extend_from_slice(&le32(1));
    for p in [[x_offset, 0.0, 0.0], [x_offset + 1.0, 0.0, 0.0], [x_offset, 1.0, 0.0]] {
        for v in p {
            g.extend_from_slice(&lef(v));
        }
    }
    for _ in 0..3 {
        for v in [0.0f32, 0.0, 1.0] {
            g.extend_from_slice(&lef(v));
        }
    }
    let mut material_list_payload = Vec::new();
    for name in texture_names {
        material_list_payload.extend_from_slice(&material_chunk(name));
    }
    let mut geom_payload = chunk(0x01, &g);
    geom_payload.extend_from_slice(&chunk(0x08, &material_list_payload));
    chunk(0x0F, &geom_payload)
}

/// DFF with one geometry (and frame/atomic) per entry, each holding
/// the given material texture names in DFF material-list order.
fn build_dff_geometries(geometries: &[&[&str]]) -> Vec<u8> {
    let count = geometries.len() as u32;
    let mut gl = chunk(0x01, &le32(count));
    for (gi, names) in geometries.iter().enumerate() {
        gl.extend_from_slice(&build_geometry(names, gi as f32 * 2.0));
    }
    let geometry_list = chunk(0x1A, &gl);

    let mut fl_struct = Vec::new();
    fl_struct.extend_from_slice(&le32(count));
    for gi in 0..geometries.len() {
        for row in [[1.0f32, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] {
            for v in row {
                fl_struct.extend_from_slice(&lef(v));
            }
        }
        for v in [gi as f32 * 2.0, 0.0, 0.0] {
            fl_struct.extend_from_slice(&lef(v));
        }
        fl_struct.extend_from_slice(&le32(0xFFFF_FFFF));
        fl_struct.extend_from_slice(&le32(0));
    }
    let mut fl = chunk(0x01, &fl_struct);
    for gi in 0..geometries.len() {
        fl.extend_from_slice(&chunk(0x03, format!("geom{gi}\0").as_bytes()));
    }
    let frame_list = chunk(0x0E, &fl);

    let mut root = Vec::new();
    root.extend_from_slice(&chunk(0x01, &le32(0).repeat(3)));
    root.extend_from_slice(&frame_list);
    root.extend_from_slice(&geometry_list);
    for gi in 0..geometries.len() {
        let mut atom_struct = Vec::new();
        atom_struct.extend_from_slice(&le32(gi as u32));
        atom_struct.extend_from_slice(&le32(gi as u32));
        atom_struct.extend_from_slice(&le32(4));
        atom_struct.extend_from_slice(&le32(0));
        root.extend_from_slice(&chunk(0x14, &chunk(0x01, &atom_struct)));
    }
    chunk(0x10, &root)
}

fn build_dff_multi(texture_names: &[&str]) -> Vec<u8> {
    build_dff_geometries(&[texture_names])
}

/// TXD with one 2x2 32-bit BGRA raster per (name, colour) pair.
fn build_txd_multi(rasters: &[(&str, [u8; 4])]) -> Vec<u8> {
    let mut root = chunk(0x01, &[rasters.len() as u8, 0, 0, 0]);
    for (raster_name, bgra) in rasters {
        let mut raster_struct = Vec::new();
        raster_struct.extend_from_slice(&le32(9));
        raster_struct.extend_from_slice(&le32(0x1101));
        let mut name = [0u8; 32];
        name[..raster_name.len()].copy_from_slice(raster_name.as_bytes());
        raster_struct.extend_from_slice(&name);
        raster_struct.extend_from_slice(&[0u8; 32]);
        raster_struct.extend_from_slice(&le32(0x600));
        raster_struct.extend_from_slice(&le32(0x15));
        raster_struct.extend_from_slice(&2u16.to_le_bytes());
        raster_struct.extend_from_slice(&2u16.to_le_bytes());
        raster_struct.push(32);
        raster_struct.push(1);
        raster_struct.push(4);
        raster_struct.push(0);
        let pixels: Vec<u8> = bgra.repeat(4);
        raster_struct.extend_from_slice(&(pixels.len() as u32).to_le_bytes());
        raster_struct.extend_from_slice(&pixels);

        let mut inner = Vec::new();
        inner.extend_from_slice(&chunk(0x01, &[1, 0, 0, 0]));
        let tex_name = format!("{raster_name}\0");
        inner.extend_from_slice(&chunk(0x02, tex_name.as_bytes()));
        inner.extend_from_slice(&chunk(0x01, &raster_struct));
        root.extend_from_slice(&chunk(0x15, &inner));
    }
    chunk(0x16, &root)
}

fn write_img(path: &Path, entries: &[(&str, Vec<u8>)]) {
    let mut buf = vec![0u8; 2048 * (entries.len() + 1)];
    buf[0..4].copy_from_slice(b"VER2");
    buf[4..8].copy_from_slice(&(entries.len() as u32).to_le_bytes());
    for (i, (name, payload)) in entries.iter().enumerate() {
        assert!(payload.len() <= 2048, "{name} payload fits one sector");
        let base = 8 + i * 32;
        buf[base..base + 4].copy_from_slice(&((i + 1) as u32).to_le_bytes());
        buf[base + 4..base + 8].copy_from_slice(&1u32.to_le_bytes());
        buf[base + 8..base + 8 + name.len()].copy_from_slice(name.as_bytes());
        let at = 2048 * (i + 1);
        buf[at..at + payload.len()].copy_from_slice(payload);
    }
    std::fs::write(path, buf).expect("write img");
}

struct Fixture {
    img: PathBuf,
    out_dir: PathBuf,
    conn: rusqlite::Connection,
}

fn fixture(tag: &str) -> Fixture {
    let root = temp_dir(tag);
    std::fs::create_dir_all(root.join("data")).unwrap();
    std::fs::create_dir_all(root.join("models")).unwrap();
    std::fs::write(root.join("data/gta.dat"), "IMG MODELS\\MULTI.IMG\n").unwrap();
    let img = root.join("models/multi.img");
    write_img(
        &img,
        &[
            ("multi.dff", build_dff_multi(&["alphatex", "betatex", "alphatex"])),
            (
                "multi.txd",
                build_txd_multi(&[("alphatex", [10, 20, 30, 255]), ("betatex", [40, 50, 60, 255])]),
            ),
        ],
    );
    let mut conn = open_in_memory().expect("db");
    store::import_img(&mut conn, &img, &AtomicBool::new(false)).expect("import img");
    crate::ide_catalog::discover(&conn, &root.join("data/gta.dat")).expect("discover");
    Fixture {
        img,
        out_dir: root.join("glb_cache"),
        conn,
    }
}

fn glb_json(bytes: &[u8]) -> serde_json::Value {
    assert_eq!(&bytes[0..4], b"glTF");
    let json_len = u32::from_le_bytes([bytes[12], bytes[13], bytes[14], bytes[15]]) as usize;
    serde_json::from_slice(&bytes[20..20 + json_len]).expect("glb json")
}

#[test]
fn glb_materials_carry_dff_slot_provenance_including_dedup() {
    let fx = fixture("provenance");
    let result = convert::convert_entry(
        &fx.conn,
        &fx.img,
        "multi.dff",
        &fx.out_dir,
        &AtomicBool::new(false),
    )
    .expect("convert multi");
    assert_eq!(result.status, "ok");
    // 3 DFF materials dedup to 2 GLB materials (alphatex twice).
    assert_eq!(result.material_count, 2);

    let bytes = convert::read_winner_glb(&fx.conn, "multi.dff").expect("read glb");
    let json = glb_json(&bytes);
    let materials = json["materials"].as_array().expect("materials");
    assert_eq!(materials.len(), 2);
    let alpha = &materials[0]["extras"]["gtoe"];
    assert_eq!(alpha["dffGeometry"], 0);
    assert_eq!(alpha["dffMaterialIndices"], serde_json::json!([0, 2]));
    assert_eq!(alpha["dffTextureName"], "alphatex");
    let beta = &materials[1]["extras"]["gtoe"];
    assert_eq!(beta["dffGeometry"], 0);
    assert_eq!(beta["dffMaterialIndices"], serde_json::json!([1]));
    assert_eq!(beta["dffTextureName"], "betatex");
    assert_eq!(json["meshes"][0]["extras"]["gtoe"]["dffGeometry"], 0);

    // Cache key carries the P7-4 GLB format segment.
    let key: String = fx
        .conn
        .query_row(
            "SELECT cache_key FROM conversion_cache WHERE entry_name = 'multi.dff'",
            [],
            |r| r.get(0),
        )
        .expect("cache row");
    assert!(key.ends_with("|glb:p7-4-v1"), "cache key: {key}");
}

#[test]
fn pre_p7_4_cache_row_reconverts_instead_of_serving_old_glb() {
    let fx = fixture("cache-segment");
    let first = convert::convert_entry(
        &fx.conn,
        &fx.img,
        "multi.dff",
        &fx.out_dir,
        &AtomicBool::new(false),
    )
    .expect("first convert");
    assert!(!first.cached);
    let again = convert::convert_entry(
        &fx.conn,
        &fx.img,
        "multi.dff",
        &fx.out_dir,
        &AtomicBool::new(false),
    )
    .expect("cached convert");
    assert!(again.cached, "exact key hit serves cache");

    // Simulate a pre-P7-4 row: same identity, no format segment.
    fx.conn
        .execute(
            "UPDATE conversion_cache SET cache_key = REPLACE(cache_key, '|glb:p7-4-v1', '')",
            [],
        )
        .expect("strip segment");
    let reconverted = convert::convert_entry(
        &fx.conn,
        &fx.img,
        "multi.dff",
        &fx.out_dir,
        &AtomicBool::new(false),
    )
    .expect("reconvert");
    assert!(
        !reconverted.cached,
        "pre-P7-4 GLB (no provenance extras) must not be served as current"
    );
}

#[test]
fn texture_image_matches_exact_raster_name_only() {
    let fx = fixture("texture-image");
    let exact = explorer::texture_image(&fx.conn, "multi.txd", "AlphaTex").expect("exact");
    assert!(
        exact.starts_with("data:image/png;base64,"),
        "exact case-insensitive match returns PNG data URI"
    );
    // Substring must NOT match (the thumbnail's fuzzy fallback would).
    let substring = explorer::texture_image(&fx.conn, "multi.txd", "alpha").expect("substring");
    assert_eq!(substring, "", "substring is not an exact raster");
    let missing = explorer::texture_image(&fx.conn, "multi.txd", "nope").expect("missing");
    assert_eq!(missing, "");
    assert!(
        explorer::texture_image(&fx.conn, "absent.txd", "alphatex").is_err(),
        "unknown TXD entry is an error, not an empty image"
    );
}

#[test]
fn multi_geometry_provenance_is_exact_per_geometry_and_index() {
    // P2-2 fixture: geometry 0 = [alphatex, betatex],
    // geometry 1 = [gamatex, alphatex, gamatex]. The same texture
    // name in two geometries must stay two GLB materials (name
    // carries the geometry), and the duplicate inside geometry 1
    // dedups with both indices recorded. Flattened slot order is
    // therefore 0:alpha/g0, 1:beta/g0, 2:gama/g1, 3:alpha/g1,
    // 4:gama/g1 again — the mapping material-preview.ts locks.
    let root = temp_dir("multi-geometry");
    std::fs::create_dir_all(root.join("data")).unwrap();
    std::fs::create_dir_all(root.join("models")).unwrap();
    std::fs::write(root.join("data/gta.dat"), "IMG MODELS\\MULTI.IMG\n").unwrap();
    let img = root.join("models/multi.img");
    write_img(
        &img,
        &[
            (
                "multi.dff",
                build_dff_geometries(&[
                    &["alphatex", "betatex"],
                    &["gamatex", "alphatex", "gamatex"],
                ]),
            ),
            (
                "multi.txd",
                build_txd_multi(&[
                    ("alphatex", [10, 20, 30, 255]),
                    ("betatex", [40, 50, 60, 255]),
                    ("gamatex", [70, 80, 90, 255]),
                ]),
            ),
        ],
    );
    let mut conn = open_in_memory().expect("db");
    store::import_img(&mut conn, &img, &AtomicBool::new(false)).expect("import img");
    crate::ide_catalog::discover(&conn, &root.join("data/gta.dat")).expect("discover");
    let result = convert::convert_entry(
        &conn,
        &img,
        "multi.dff",
        &root.join("glb_cache"),
        &AtomicBool::new(false),
    )
    .expect("convert multi-geometry");
    assert_eq!(result.status, "ok");
    assert_eq!(result.geometry_count, 2);
    assert_eq!(result.material_count, 4);

    let bytes = convert::read_winner_glb(&conn, "multi.dff").expect("read glb");
    let json = glb_json(&bytes);
    let materials = json["materials"].as_array().expect("materials");
    let provenance: Vec<(serde_json::Value, serde_json::Value, serde_json::Value)> = materials
        .iter()
        .map(|m| {
            let e = &m["extras"]["gtoe"];
            (
                e["dffGeometry"].clone(),
                e["dffMaterialIndices"].clone(),
                e["dffTextureName"].clone(),
            )
        })
        .collect();
    assert_eq!(
        provenance,
        vec![
            (serde_json::json!(0), serde_json::json!([0]), serde_json::json!("alphatex")),
            (serde_json::json!(0), serde_json::json!([1]), serde_json::json!("betatex")),
            (serde_json::json!(1), serde_json::json!([0, 2]), serde_json::json!("gamatex")),
            (serde_json::json!(1), serde_json::json!([1]), serde_json::json!("alphatex")),
        ]
    );
    let meshes = json["meshes"].as_array().expect("meshes");
    assert_eq!(meshes.len(), 2);
    assert_eq!(meshes[0]["extras"]["gtoe"]["dffGeometry"], 0);
    assert_eq!(meshes[1]["extras"]["gtoe"]["dffGeometry"], 1);
}
