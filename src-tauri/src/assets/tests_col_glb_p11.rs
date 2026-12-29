//! P11-4 collision fixtures + P11-5 GLB validator fixtures (synthetic).
#![cfg(test)]

use crate::assets::col;
use crate::assets::glb::{
    build_glb, validate_glb, validate_glb_model, GlbMaterial, GlbMesh, GlbModel, GlbPrimitive,
    GlbTexture,
};

// ------------------------------------------------------------ COL builder

fn put_u16(buf: &mut [u8], off: usize, v: u16) {
    buf[off..off + 2].copy_from_slice(&v.to_le_bytes());
}
fn put_u32(buf: &mut [u8], off: usize, v: u32) {
    buf[off..off + 4].copy_from_slice(&v.to_le_bytes());
}
fn put_f32(buf: &mut [u8], off: usize, v: f32) {
    put_u32(buf, off, v.to_bits());
}

/// Minimal COL2: 1 sphere, 1 box, 3 vertices (+2 pad), 2 faces
/// (second degenerate), face groups covering only face 0.
fn col2_fixture() -> Vec<u8> {
    let header_end = col::HEADER_COL2_END;
    let mut body: Vec<u8> = Vec::new();
    let rel = |abs: usize| (abs - 4) as u32;
    let off_spheres = rel(header_end + body.len());
    for v in [0.0f32, 0.0, 0.0, 1.5] {
        body.extend(v.to_le_bytes());
    }
    body.extend([3u8, 0, 128, 0]);
    let off_boxes = rel(header_end + body.len());
    for v in [-1.0f32, -2.0, -3.0, 1.0, 2.0, 3.0] {
        body.extend(v.to_le_bytes());
    }
    body.extend([4u8, 9, 0, 0]); // box flag > 1: diagnostic, not reject
    let off_vertices = rel(header_end + body.len());
    for p in [[0i16, 0, 0], [256, 0, 0], [0, 256, 0]] {
        for c in p {
            body.extend(c.to_le_bytes());
        }
    }
    body.extend([0u8, 0]); // odd vertex pad
    // face group block: 1 group + count last
    for v in [-1.0f32, -1.0, -1.0, 3.0, 3.0, 1.0] {
        body.extend(v.to_le_bytes());
    }
    body.extend(0u16.to_le_bytes());
    body.extend(0u16.to_le_bytes());
    body.extend(1u32.to_le_bytes());
    let off_faces = rel(header_end + body.len());
    for (a, b, c, m, l) in [(0u16, 1u16, 2u16, 5u8, 7u8), (0, 0, 2, 6, 0)] {
        body.extend(a.to_le_bytes());
        body.extend(b.to_le_bytes());
        body.extend(c.to_le_bytes());
        body.extend([m, l]);
    }
    let mut out = vec![0u8; header_end];
    out[0..4].copy_from_slice(b"COL2");
    put_u32(&mut out, 4, (header_end - 8 + body.len()) as u32);
    out[8..15].copy_from_slice(b"p11test");
    put_u16(&mut out, 0x1e, 777);
    for k in 0..3 {
        put_f32(&mut out, 0x20 + k * 4, -4.0);
        put_f32(&mut out, 0x2c + k * 4, 4.0);
        put_f32(&mut out, 0x38 + k * 4, 0.0);
    }
    put_f32(&mut out, 0x44, 7.0);
    put_u16(&mut out, 0x48, 1);
    put_u16(&mut out, 0x4a, 1);
    put_u16(&mut out, 0x4c, 2);
    put_u32(&mut out, 0x50, col::FLAG_NOT_EMPTY | col::FLAG_FACE_GROUPS);
    put_u32(&mut out, 0x54, off_spheres);
    put_u32(&mut out, 0x58, off_boxes);
    put_u32(&mut out, 0x60, off_vertices);
    put_u32(&mut out, 0x64, off_faces);
    out.extend(body);
    out
}

#[test]
fn p11_col_valid_with_diagnostics() {
    let archive = col::parse(&col2_fixture()).expect("parse");
    let m = &archive.models[0];
    assert!(m.body_supported, "{}", m.body_status);
    let body = m.body.as_ref().unwrap();
    assert_eq!(body.spheres.len(), 1);
    assert_eq!(body.boxes.len(), 1);
    assert_eq!(body.vertices.len(), 3);
    assert_eq!(body.faces.len(), 2);
    assert_eq!(body.face_groups.len(), 1);
    let w = body.warnings.join(" | ");
    assert!(w.contains("degenerat"), "{w}");
    assert!(w.contains("tidak tercakup face group"), "{w}");
    assert!(w.contains("flag surface"), "{w}");
}

#[test]
fn p11_col_malformed_variants() {
    // Truncated entry (declared stride past buffer).
    let mut bytes = col2_fixture();
    bytes.truncate(bytes.len() - 4);
    let archive = col::parse(&bytes).expect("archive");
    assert!(!archive.models[0].body_supported);
    assert!(archive.models[0].body_status.contains("terpotong"), "{}", archive.models[0].body_status);

    // Invalid count: sphere count far beyond section.
    let mut bytes = col2_fixture();
    put_u16(&mut bytes, 0x48, 60_000);
    let archive = col::parse(&bytes).expect("archive");
    assert!(!archive.models[0].body_supported);

    // Invalid face index.
    let mut bytes = col2_fixture();
    let n = bytes.len();
    bytes[n - 16..n - 14].copy_from_slice(&99u16.to_le_bytes());
    let archive = col::parse(&bytes).expect("archive");
    assert!(archive.models[0].body_status.contains("mereferensikan vertex"), "{}", archive.models[0].body_status);

    // Overflow declared size.
    let mut bytes = col2_fixture();
    put_u32(&mut bytes, 4, u32::MAX);
    let archive = col::parse(&bytes).expect("archive");
    assert!(!archive.models[0].body_supported);
    assert!(archive.models[0].body_status.contains("melebihi batas"), "{}", archive.models[0].body_status);

    // Corrupt triangle section: face offset into header.
    let mut bytes = col2_fixture();
    put_u32(&mut bytes, 0x64, 4);
    let archive = col::parse(&bytes).expect("archive");
    assert!(!archive.models[0].body_supported);

    // Unsupported version COL4 stays explicit, no geometry invented.
    let mut bytes = vec![0u8; 0x40];
    bytes[0..4].copy_from_slice(b"COL4");
    put_u32(&mut bytes, 4, 0x38);
    bytes[8..14].copy_from_slice(b"future");
    let archive = col::parse(&bytes).expect("archive");
    assert_eq!(archive.models[0].body_status, "unsupported: COL4");
    assert!(archive.models[0].body.is_none());

    // Unknown magic is an archive error.
    assert!(col::parse(b"XXXX12345678").is_err());
}

// ------------------------------------------------------------ GLB fixtures

fn material(name: &str, tex: Option<usize>, geo: Option<usize>, slots: Vec<usize>) -> GlbMaterial {
    GlbMaterial {
        name: name.into(),
        base_color: [1.0, 1.0, 1.0, 1.0],
        alpha_blend: false,
        base_color_texture: tex,
        double_sided: true,
        dff_geometry: geo,
        dff_material_indices: slots,
        dff_texture_name: None,
    }
}

fn prim(material: usize, colors: bool) -> GlbPrimitive {
    GlbPrimitive {
        positions: vec![[0.0, 0.0, 0.0], [2.0, 0.0, 0.0], [0.0, 3.0, 1.0]],
        normals: vec![[0.0, 0.0, 1.0]; 3],
        uvs: vec![[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]],
        colors: if colors { vec![[1.0, 0.0, 0.0, 1.0]; 3] } else { vec![] },
        indices: vec![0, 1, 2],
        material,
    }
}

#[test]
fn p11_glb_multi_geometry_variations_validate() {
    // Multi-geometry, multi-material, textured + textureless material,
    // vertex colors on one primitive, no-material-list geometry.
    let model = GlbModel {
        meshes: vec![
            GlbMesh {
                name: "geo0".into(),
                primitives: vec![prim(0, true), prim(1, false)],
                dff_geometry: Some(0),
            },
            GlbMesh {
                name: "geo1".into(),
                primitives: vec![prim(2, false)],
                dff_geometry: Some(1),
            },
        ],
        materials: vec![
            material("tex", Some(0), Some(0), vec![0]),
            material("plain", None, Some(0), vec![1]),
            material("synthetic", None, Some(1), vec![]),
        ],
        textures: vec![GlbTexture { name: "t".into(), width: 2, height: 2, rgba: vec![255; 16] }],
        translations: vec![[0.0, 0.0, 0.0], [5.0, 1.0, -2.0]],
    };
    assert!(validate_glb_model(&model).is_empty());
    let bytes = build_glb(&model).expect("build");
    let v = validate_glb(&bytes);
    assert!(v.valid, "{:?}", v.errors);
    assert_eq!(v.meshes, 2);
    assert_eq!(v.primitives, 3);
    assert_eq!(v.materials, 3);
    assert_eq!(v.textures, 1);
    assert_eq!(v.vertices, 9);
    assert_eq!(v.triangles, 3);
    assert_eq!(v.color_primitives, 1);
    assert_eq!(v.provenance_primitives, 3);
    // Y-up bounds: GTA (x,y,z)->(x,z,-y); max y comes from z=1.
    assert_eq!(v.bounds_max.unwrap(), [2.0, 1.0, 0.0]);
    assert_eq!(v.bounds_min.unwrap(), [0.0, 0.0, -3.0]);
}

#[test]
fn p11_glb_rejects_silent_loss_cases() {
    let base = || GlbModel {
        meshes: vec![GlbMesh { name: "m".into(), primitives: vec![prim(0, false)], dff_geometry: Some(0) }],
        materials: vec![material("a", None, Some(0), vec![0])],
        textures: vec![],
        translations: vec![[0.0; 3]],
    };
    // Empty primitive / mesh: error, not skipped.
    let mut m = base();
    m.meshes[0].primitives[0].indices.clear();
    assert!(build_glb(&m).is_err());
    let mut m = base();
    m.meshes.push(GlbMesh { name: "empty".into(), primitives: vec![], dff_geometry: Some(1) });
    m.translations.push([0.0; 3]);
    assert!(validate_glb_model(&m).iter().any(|e| e.contains("tanpa primitive")));
    // Material / texture / index out of range.
    let mut m = base();
    m.meshes[0].primitives[0].material = 9;
    assert!(build_glb(&m).is_err());
    let mut m = base();
    m.materials[0].base_color_texture = Some(3);
    assert!(build_glb(&m).is_err());
    let mut m = base();
    m.meshes[0].primitives[0].indices = vec![0, 1, 42];
    assert!(build_glb(&m).is_err());
    // Partial attribute arrays (previously accessor count lied).
    let mut m = base();
    m.meshes[0].primitives[0].normals = vec![[0.0, 0.0, 1.0]; 5];
    assert!(validate_glb_model(&m).iter().any(|e| e.contains("normals 5")));
    let mut m = base();
    m.meshes[0].primitives[0].colors = vec![[1.0; 4]; 2];
    assert!(build_glb(&m).is_err());
    // Translation count mismatch (node shift).
    let mut m = base();
    m.translations.push([1.0; 3]);
    assert!(build_glb(&m).is_err());
    // Non-finite + bad texture payload (previously panic in PNG writer).
    let mut m = base();
    m.meshes[0].primitives[0].positions[0][0] = f32::NAN;
    assert!(build_glb(&m).is_err());
    let mut m = base();
    m.textures.push(GlbTexture { name: "bad".into(), width: 4, height: 4, rgba: vec![0; 3] });
    assert!(build_glb(&m).is_err());
}

#[test]
fn p11_glb_validator_catches_corrupt_bytes() {
    let model = GlbModel {
        meshes: vec![GlbMesh { name: "m".into(), primitives: vec![prim(0, false)], dff_geometry: Some(0) }],
        materials: vec![material("a", None, Some(0), vec![0])],
        textures: vec![],
        translations: vec![],
    };
    let bytes = build_glb(&model).expect("build");
    assert!(validate_glb(&bytes).valid);
    // Truncated.
    assert!(!validate_glb(&bytes[..bytes.len() - 8]).valid);
    // Bad magic.
    let mut bad = bytes.clone();
    bad[0] = b'X';
    assert!(!validate_glb(&bad).valid);
    // Corrupt an index in BIN to out-of-range: last u32 of file is an index.
    let mut bad = bytes.clone();
    let n = bad.len();
    bad[n - 4..].copy_from_slice(&999u32.to_le_bytes());
    let v = validate_glb(&bad);
    assert!(!v.valid, "{:?}", v.errors);
}
