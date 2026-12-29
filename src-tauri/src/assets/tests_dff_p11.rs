//! P11-1 DFF reader advanced: synthetic fixtures for multi-geometry /
//! multi-material, material-list references, multiple morph targets,
//! skin plugin, 2DFX/extension recording, and malformed hardening.
//! No GTA SA file is opened; all payloads are built in-test.

use crate::assets::dff;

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

fn material_chunk(texture: &str, mask: Option<&str>) -> Vec<u8> {
    let mut ms = Vec::new();
    ms.extend_from_slice(&le32(0));
    ms.extend_from_slice(&[255, 255, 255, 255]);
    ms.extend_from_slice(&le32(0));
    ms.extend_from_slice(&le32(1));
    ms.extend_from_slice(&lef(0.5));
    ms.extend_from_slice(&lef(1.0));
    ms.extend_from_slice(&lef(1.0));
    let mut inner = chunk(0x01, &ms);
    let mut tex_inner = chunk(0x01, &le32(0x1102));
    tex_inner.extend_from_slice(&chunk(0x02, format!("{texture}\0").as_bytes()));
    if let Some(mask) = mask {
        tex_inner.extend_from_slice(&chunk(0x02, format!("{mask}\0").as_bytes()));
    }
    inner.extend_from_slice(&chunk(0x06, &tex_inner));
    chunk(0x07, &inner)
}

/// Geometry: 3 verts, 2 triangles (material 0 and 1), `morphs` morph
/// targets offset by +10 x each, optional geometry extension payload.
fn geometry_chunk(morphs: u32, material_list: Vec<u8>, extension: Option<Vec<u8>>) -> Vec<u8> {
    let mut g = Vec::new();
    g.extend_from_slice(&0x0016u16.to_le_bytes()); // textured|positions|normals
    g.extend_from_slice(&1u16.to_le_bytes());
    g.extend_from_slice(&le32(2)); // triangles
    g.extend_from_slice(&le32(3)); // vertices
    g.extend_from_slice(&le32(morphs));
    for i in 0..3 {
        g.extend_from_slice(&lef(i as f32 * 0.5));
        g.extend_from_slice(&lef(0.0));
    }
    for material in [0u16, 1u16] {
        g.extend_from_slice(&0u16.to_le_bytes());
        g.extend_from_slice(&1u16.to_le_bytes());
        g.extend_from_slice(&material.to_le_bytes());
        g.extend_from_slice(&2u16.to_le_bytes());
    }
    for m in 0..morphs {
        let offset = m as f32 * 10.0;
        for v in [offset, 0.0, 0.0, 2.0] {
            g.extend_from_slice(&lef(v));
        }
        g.extend_from_slice(&le32(1));
        g.extend_from_slice(&le32(1));
        for p in [[offset, 0.0, 0.0], [offset + 1.0, 0.0, 0.0], [offset, 1.0, 0.0]] {
            for v in p {
                g.extend_from_slice(&lef(v));
            }
        }
        for _ in 0..3 {
            for v in [0.0f32, 0.0, 1.0] {
                g.extend_from_slice(&lef(v));
            }
        }
    }
    let mut payload = chunk(0x01, &g);
    payload.extend_from_slice(&material_list);
    if let Some(ext) = extension {
        payload.extend_from_slice(&chunk(0x03, &ext));
    }
    chunk(0x0F, &payload)
}

fn material_list(indices: &[i32], own: Vec<Vec<u8>>) -> Vec<u8> {
    let mut st = le32(indices.len() as u32).to_vec();
    for i in indices {
        st.extend_from_slice(&i.to_le_bytes());
    }
    let mut inner = chunk(0x01, &st);
    for m in own {
        inner.extend_from_slice(&m);
    }
    chunk(0x08, &inner)
}

fn clump(geometries: Vec<Vec<u8>>, atomic_extension: Option<Vec<u8>>) -> Vec<u8> {
    let mut fl_struct = le32(1).to_vec();
    for row in [[1.0f32, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] {
        for v in row {
            fl_struct.extend_from_slice(&lef(v));
        }
    }
    for v in [0.0f32, 0.0, 0.0] {
        fl_struct.extend_from_slice(&lef(v));
    }
    fl_struct.extend_from_slice(&le32(0xFFFF_FFFF));
    fl_struct.extend_from_slice(&le32(0));
    let mut fl = chunk(0x01, &fl_struct);
    fl.extend_from_slice(&chunk(0x03, b"root\0"));
    let frame_list = chunk(0x0E, &fl);

    let mut gl = chunk(0x01, &le32(geometries.len() as u32));
    for g in geometries {
        gl.extend_from_slice(&g);
    }
    let geometry_list = chunk(0x1A, &gl);

    let mut atom = Vec::new();
    for v in [0u32, 0, 4, 0] {
        atom.extend_from_slice(&le32(v));
    }
    let mut atomic_inner = chunk(0x01, &atom);
    if let Some(ext) = atomic_extension {
        atomic_inner.extend_from_slice(&chunk(0x03, &ext));
    }
    let atomic = chunk(0x14, &atomic_inner);

    let mut root = chunk(0x01, &le32(0).repeat(3));
    root.extend_from_slice(&frame_list);
    root.extend_from_slice(&geometry_list);
    root.extend_from_slice(&atomic);
    chunk(0x10, &root)
}

fn two_materials() -> Vec<u8> {
    material_list(
        &[-1, -1],
        vec![
            material_chunk("alpha", Some("alpha_mask")),
            material_chunk("beta", None),
        ],
    )
}

#[test]
fn p11_multi_geometry_multi_material_and_mask_name() {
    let bytes = clump(
        vec![
            geometry_chunk(1, two_materials(), None),
            geometry_chunk(1, two_materials(), None),
        ],
        None,
    );
    let parsed = dff::parse(&bytes).expect("multi-geometry parses");
    assert_eq!(parsed.geometries.len(), 2);
    for g in &parsed.geometries {
        assert_eq!(g.materials.len(), 2);
        assert_eq!(g.materials[0].texture_name.as_deref(), Some("alpha"));
        assert_eq!(g.materials[0].texture_mask_name.as_deref(), Some("alpha_mask"));
        assert_eq!(g.materials[0].texture_filtering, 0x1102);
        assert_eq!(g.materials[1].texture_name.as_deref(), Some("beta"));
        assert_eq!(g.triangle_materials, vec![0, 1]);
        assert_eq!(g.morph_targets.len(), 1);
    }
}

#[test]
fn p11_material_list_reference_slot_resolves() {
    // Slot 1 references slot 0: only one material chunk is stored.
    let list = material_list(&[-1, 0], vec![material_chunk("alpha", None)]);
    let bytes = clump(vec![geometry_chunk(1, list, None)], None);
    let parsed = dff::parse(&bytes).expect("reference slot parses");
    let g = &parsed.geometries[0];
    assert_eq!(g.materials.len(), 2);
    assert_eq!(g.materials[1].texture_name.as_deref(), Some("alpha"));
}

#[test]
fn p11_material_list_bad_reference_rejected() {
    let list = material_list(&[-1, 5], vec![material_chunk("alpha", None)]);
    let bytes = clump(vec![geometry_chunk(1, list, None)], None);
    let err = dff::parse(&bytes).expect_err("bad reference must fail");
    assert!(err.to_string().contains("references missing slot"), "{err}");
}

#[test]
fn p11_multiple_morph_targets_preserved() {
    let bytes = clump(vec![geometry_chunk(3, two_materials(), None)], None);
    let parsed = dff::parse(&bytes).expect("multi-morph parses");
    let g = &parsed.geometries[0];
    assert_eq!(g.morph_targets.len(), 3);
    assert_eq!(g.morph_targets[0].positions[0], [0.0, 0.0, 0.0]);
    assert_eq!(g.morph_targets[1].positions[0], [10.0, 0.0, 0.0]);
    assert_eq!(g.morph_targets[2].positions[0], [20.0, 0.0, 0.0]);
    assert_eq!(g.morph_targets[2].bounding_sphere[0], 20.0);
    // Geometry-level fields still mirror target 0.
    assert_eq!(g.positions[0], [0.0, 0.0, 0.0]);
    assert!(
        parsed.warnings.iter().any(|w| w.contains("3 morph targets")),
        "{:?}",
        parsed.warnings
    );
}

#[test]
fn p11_skin_plugin_parsed_and_diagnosed() {
    // 2 bones, 2 used, max 2 weights, 3 vertices.
    let mut skin = Vec::new();
    skin.extend_from_slice(&le32(2));
    skin.extend_from_slice(&le32(2));
    skin.extend_from_slice(&le32(2));
    skin.extend_from_slice(&[0u8, 1, 0, 0]); // used + pad
    for _ in 0..3 {
        skin.extend_from_slice(&[0u8, 1, 0, 0]);
    }
    for _ in 0..3 {
        for w in [0.75f32, 0.25, 0.0, 0.0] {
            skin.extend_from_slice(&lef(w));
        }
    }
    skin.extend_from_slice(&vec![0u8; 2 * 64]); // inverse bind matrices
    let ext = chunk(dff::CHUNK_SKIN, &skin);
    let bytes = clump(vec![geometry_chunk(1, two_materials(), Some(ext))], None);
    let parsed = dff::parse(&bytes).expect("skin parses");
    let info = parsed.geometries[0].skin.as_ref().expect("skin info");
    assert_eq!(info.num_bones, 2);
    assert_eq!(info.used_bone_indices, vec![0, 1]);
    assert_eq!(info.vertex_bone_indices.len(), 3);
    assert_eq!(info.vertex_weights[0], [0.75, 0.25, 0.0, 0.0]);
    assert_eq!(info.bone_matrix_count, 2);
    assert!(parsed.warnings.iter().any(|w| w.contains("skin plugin")));
}

#[test]
fn p11_broken_skin_layout_is_diagnostic_not_fatal() {
    let ext = chunk(dff::CHUNK_SKIN, &le32(9999).repeat(3));
    let bytes = clump(vec![geometry_chunk(1, two_materials(), Some(ext))], None);
    let parsed = dff::parse(&bytes).expect("broken skin must not kill parse");
    assert!(parsed.geometries[0].skin.is_none());
    assert!(
        parsed.warnings.iter().any(|w| w.contains("not validated")),
        "{:?}",
        parsed.warnings
    );
}

#[test]
fn p11_2dfx_extension_recorded_and_skipped() {
    let ext = chunk(dff::CHUNK_2DFX, &[0u8; 24]);
    let bytes = clump(vec![geometry_chunk(1, two_materials(), None)], Some(ext));
    let parsed = dff::parse(&bytes).expect("2DFX clump parses");
    assert_eq!(parsed.extensions.len(), 1);
    assert_eq!(parsed.extensions[0].name, "2DFX effect");
    assert_eq!(parsed.extensions[0].location, "atomic 0");
    assert!(parsed.warnings.iter().any(|w| w.contains("2DFX")));
}

#[test]
fn p11_malformed_hardening() {
    // Truncated inside geometry struct.
    let bytes = clump(vec![geometry_chunk(1, two_materials(), None)], None);
    assert!(dff::parse(&bytes[..bytes.len() - 20]).is_err());

    // Declared morph count beyond cap.
    let mut g = geometry_chunk(1, two_materials(), None);
    // Morph count offset: geometry header 12 + struct header 12 +
    // flags 2 + textures 2 + triangles 4 + vertices 4.
    let pos = 12 + 12 + 2 + 2 + 4 + 4;
    assert_eq!(&g[pos..pos + 4], &le32(1));
    g[pos..pos + 4].copy_from_slice(&le32(100_000));
    let bytes = clump(vec![g], None);
    let err = dff::parse(&bytes).expect_err("morph overflow rejected");
    assert!(err.to_string().contains("morph"), "{err}");

    // Oversized payload cap on parse itself.
    let big = vec![0u8; dff::MAX_DFF_BYTES + 1];
    let err = dff::parse(&big).expect_err("oversized rejected");
    assert!(err.to_string().contains("limit"), "{err}");

    // Deeply nested extension chunks: recorded/skipped, no recursion blowup.
    let mut nested = chunk(0x03, b"x\0");
    for _ in 0..200 {
        nested = chunk(0x03, &nested);
    }
    let bytes = clump(vec![geometry_chunk(1, two_materials(), Some(nested))], None);
    let parsed = dff::parse(&bytes).expect("deep nesting handled");
    assert_eq!(parsed.geometries.len(), 1);
}
