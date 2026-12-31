//! Phase 2 advanced automated tests: DFF, TXD, COL, GLB, malformed payloads.
//!
//! All fixtures here are synthetic byte buffers built inside the test; no GTA
//! SA file is opened for writing.

use crate::assets::{col, dff, glb, txd};

fn chunk(kind: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + payload.len());
    out.extend_from_slice(&kind.to_le_bytes());
    out.extend_from_slice(&(payload.len() as u32).to_le_bytes()); // payload-only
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

/// Builds a minimal valid DFF: clump > frame list + geometry list (1 geom) +
/// atomic. Geometry: 3 vertices, 1 triangle, material with texture name.
fn build_minimal_dff() -> Vec<u8> {
    // --- geometry struct ---
    let mut g = Vec::new();
    g.extend_from_slice(&0x0037u16.to_le_bytes()); // flags: prelit? no (0x01|0x02|0x04|0x10|0x20)
    g.extend_from_slice(&1u16.to_le_bytes()); // num textures
    g.extend_from_slice(&le32(1)); // num triangles
    g.extend_from_slice(&le32(3)); // num vertices
    g.extend_from_slice(&le32(1)); // num morphs
    // UVs (3 * 8 bytes)
    for i in 0..3 {
        g.extend_from_slice(&lef(i as f32 * 0.5));
        g.extend_from_slice(&lef(1.0 - i as f32 * 0.5));
    }
    // triangle: v1, v2, material, v3
    g.extend_from_slice(&0u16.to_le_bytes());
    g.extend_from_slice(&1u16.to_le_bytes());
    g.extend_from_slice(&0u16.to_le_bytes()); // material 0
    g.extend_from_slice(&2u16.to_le_bytes());
    // morph header: sphere + hasPos + hasNorm
    g.extend_from_slice(&lef(0.0));
    g.extend_from_slice(&lef(0.0));
    g.extend_from_slice(&lef(0.0));
    g.extend_from_slice(&lef(1.0));
    g.extend_from_slice(&le32(1)); // has positions
    g.extend_from_slice(&le32(1)); // has normals
    // positions
    for p in [[0.0f32, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]] {
        for v in p {
            g.extend_from_slice(&lef(v));
        }
    }
    // normals
    for _ in 0..3 {
        for v in [0.0f32, 0.0, 1.0] {
            g.extend_from_slice(&lef(v));
        }
    }

    // --- material ---
    let mut mat_struct = Vec::new();
    mat_struct.extend_from_slice(&le32(0)); // flags
    mat_struct.extend_from_slice(&[255, 255, 255, 255]); // color RGBA
    mat_struct.extend_from_slice(&le32(0)); // unused
    mat_struct.extend_from_slice(&le32(1)); // textured
    mat_struct.extend_from_slice(&lef(0.5)); // ambient
    mat_struct.extend_from_slice(&lef(1.0)); // specular
    mat_struct.extend_from_slice(&lef(1.0)); // diffuse
    let mat = {
        let mut inner = chunk(0x01, &mat_struct);
        // texture chunk with name
        let tex = chunk(
            0x02,
            b"testtex\0",
        );
        let texture = chunk(0x06, &chunk(0x01, &[1, 0, 0, 0]).into_iter().chain(tex).collect::<Vec<_>>());
        inner.extend_from_slice(&texture);
        chunk(0x07, &inner)
    };
    let material_list = chunk(0x08, &mat);

    let geom_payload = {
        let mut v = chunk(0x01, &g);
        v.extend_from_slice(&material_list);
        v
    };
    let geometry = chunk(0x0F, &geom_payload);

    // --- geometry list ---
    let mut gl = chunk(0x01, &le32(1));
    gl.extend_from_slice(&geometry);
    let geometry_list = chunk(0x1A, &gl);

    // --- frame list ---
    let mut fl_struct = Vec::new();
    fl_struct.extend_from_slice(&le32(1)); // one frame
    for row in [[1.0f32, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] {
        for v in row {
            fl_struct.extend_from_slice(&lef(v));
        }
    }
    for v in [0.0f32, 0.0, 0.0] {
        fl_struct.extend_from_slice(&lef(v));
    }
    fl_struct.extend_from_slice(&le32(0xFFFF_FFFF)); // parent = -1
    fl_struct.extend_from_slice(&le32(0)); // flags
    let mut fl = chunk(0x01, &fl_struct);
    fl.extend_from_slice(&chunk(0x03, b"root\0"));
    let frame_list = chunk(0x0E, &fl);

    // --- atomic ---
    let atom_struct = {
        let mut v = Vec::new();
        v.extend_from_slice(&le32(0)); // frame
        v.extend_from_slice(&le32(0)); // geometry
        v.extend_from_slice(&le32(4)); // flags
        v.extend_from_slice(&le32(0));
        v
    };
    let atomic = chunk(0x14, &chunk(0x01, &atom_struct));

    let mut root = Vec::new();
    root.extend_from_slice(&chunk(0x01, &le32(0).repeat(3)));
    root.extend_from_slice(&frame_list);
    root.extend_from_slice(&geometry_list);
    root.extend_from_slice(&atomic);
    chunk(0x10, &root)
}

#[test]
fn dff_parses_minimal_clump() {
    let bytes = build_minimal_dff();
    let parsed = dff::parse(&bytes).expect("minimal DFF should parse");
    assert_eq!(parsed.version, 0x1803_FFFF);
    assert_eq!(parsed.frames.len(), 1);
    assert_eq!(parsed.frames[0].name, "root");
    assert!(parsed.frames[0].is_identity_rotation());
    assert_eq!(parsed.geometries.len(), 1);
    assert_eq!(parsed.atomics.len(), 1);

    let g = &parsed.geometries[0];
    assert_eq!(g.positions.len(), 3);
    assert_eq!(g.normals.len(), 3);
    assert_eq!(g.triangles, vec![[0, 1, 2]]);
    assert_eq!(g.triangle_materials, vec![0]);
    assert_eq!(g.uvs.len(), 1);
    assert_eq!(g.uvs[0].len(), 3);
    assert_eq!(g.materials.len(), 1);
    assert_eq!(g.materials[0].texture_name.as_deref(), Some("testtex"));
}

#[test]
fn dff_rejects_wrong_root_chunk() {
    let bytes = chunk(0x2B, &[0u8; 16]);
    let err = dff::parse(&bytes).expect_err("0x2B is not a Clump");
    assert!(err.to_string().contains("0x2B"), "error was {err}");
}

#[test]
fn dff_rejects_truncated_payload() {
    let bytes = build_minimal_dff();
    let truncated = &bytes[..bytes.len() / 2];
    assert!(dff::parse(truncated).is_err());
}

#[test]
fn dff_rejects_out_of_range_triangle_index() {
    let mut bytes = build_minimal_dff();
    // Patch the triangle's third vertex index (0x... find via parsing offsets)
    // Simpler: rebuild with an out-of-range index by locating the byte pattern.
    let needle: [u8; 8] = {
        let mut n = [0u8; 8];
        n[0..2].copy_from_slice(&0u16.to_le_bytes());
        n[2..4].copy_from_slice(&1u16.to_le_bytes());
        n[4..6].copy_from_slice(&0u16.to_le_bytes());
        n[6..8].copy_from_slice(&2u16.to_le_bytes());
        n
    };
    let pos = bytes
        .windows(8)
        .position(|w| w == needle)
        .expect("triangle bytes present");
    bytes[pos + 6..pos + 8].copy_from_slice(&99u16.to_le_bytes());
    let err = dff::parse(&bytes).expect_err("out of range vertex must fail");
    assert!(err.to_string().contains("out of range"), "error was {err}");
}

#[test]
fn dff_parse_with_limit_rejects_oversized_payload() {
    let bytes = build_minimal_dff();
    let err = dff::parse_with_limit(&bytes, 4).expect_err("limit must reject");
    assert!(err.to_string().contains("limit"));
}

// --------------------------------------------------------------------- TXD

fn build_txd_rgba(w: u16, h: u16) -> Vec<u8> {
    // 32-bit BGRA uncompressed raster.
    let mut raster_struct = Vec::new();
    raster_struct.extend_from_slice(&le32(9)); // platform
    raster_struct.extend_from_slice(&le32(0x1101)); // flags
    let mut name = [0u8; 32];
    name[..8].copy_from_slice(b"testtex\0");
    raster_struct.extend_from_slice(&name);
    raster_struct.extend_from_slice(&[0u8; 32]); // mask
    raster_struct.extend_from_slice(&le32(0x600)); // raster format
    raster_struct.extend_from_slice(&le32(0x15)); // d3d A8R8G8B8
    raster_struct.extend_from_slice(&w.to_le_bytes());
    raster_struct.extend_from_slice(&h.to_le_bytes());
    raster_struct.push(32); // depth
    raster_struct.push(1); // levels
    raster_struct.push(4); // raster type
    raster_struct.push(0); // compression
    let pixels: Vec<u8> = (0..(w as usize * h as usize))
        .flat_map(|i| [i as u8, 0, 0, 255]) // BGRA
        .collect();
    raster_struct.extend_from_slice(&(pixels.len() as u32).to_le_bytes());
    raster_struct.extend_from_slice(&pixels);

    let tex_struct = [1u8, 0, 0, 0];
    let mut inner = Vec::new();
    inner.extend_from_slice(&chunk(0x01, &tex_struct));
    inner.extend_from_slice(&chunk(0x02, b"testtex\0"));
    inner.extend_from_slice(&chunk(0x01, &raster_struct));
    let native = chunk(0x15, &inner);
    let mut root = chunk(0x01, &[1u8, 0, 0, 0]);
    root.extend_from_slice(&native);
    chunk(0x16, &root)
}

#[test]
fn txd_parses_and_decodes_uncompressed_raster() {
    let bytes = build_txd_rgba(2, 2);
    let parsed = txd::parse(&bytes).expect("TXD should parse");
    assert_eq!(parsed.textures.len(), 1);
    let tex = &parsed.textures[0];
    assert_eq!(tex.name, "testtex");
    assert_eq!(tex.rasters.len(), 1);
    let r = &tex.rasters[0];
    assert_eq!(r.width, 2);
    assert_eq!(r.height, 2);
    assert_eq!(txd::format_status(r), "A8R8G8B8");

    let raw = &bytes[r.pixels_offset..r.pixels_offset + r.pixels_len];
    let rgba = txd::decode_rgba8(r, raw).expect("decode").expect("supported");
    assert_eq!(rgba.len(), 16);
    // First pixel: BGRA (0,0,0,255) -> RGBA (0,0,0,255)
    assert_eq!(&rgba[0..4], &[0, 0, 0, 255]);
    // Second pixel: BGRA (1,0,0,255) -> RGBA (0,0,1,255)
    assert_eq!(&rgba[4..8], &[0, 0, 1, 255]);
}

#[test]
fn txd_rejects_wrong_root_and_reports_unsupported_format() {
    let err = txd::parse(&chunk(0x10, &[0u8; 8])).expect_err("wrong root");
    assert!(err.to_string().contains("0x16"), "error was {err}");

    // A recognised-but-unsupported format reports Ok(None), never fake pixels.
    let bytes = build_txd_rgba(1, 1);
    let parsed = txd::parse(&bytes).expect("parse");
    let mut r = parsed.textures[0].rasters[0].clone();
    r.d3d_format = 0x3154_5844; // DXT1 with non-DXT data length is still DXT1
    let raw = &bytes[r.pixels_offset..r.pixels_offset + r.pixels_len];
    // DXT1 of 1x1 requires 8 bytes; our payload has 4 -> decode error, not fake.
    assert!(txd::decode_rgba8(&r, raw).is_err());

    r.d3d_format = 0x9999_9999; // unknown format
    let result = txd::decode_rgba8(&r, raw).expect("unknown format is Ok");
    assert!(result.is_none());
}

#[test]
fn txd_decodes_dxt1_block_with_alpha() {
    // 4x4 DXT1 block: c0 > c1, all indices 0 -> color0, and index 3 -> black/alpha 0.
    let mut r = txd::Raster {
        name: "dxt1".to_string(),
        mask_name: String::new(),
        raster_format: 0x200,
        d3d_format: txd::D3DFMT_DXT1,
        width: 4,
        height: 4,
        depth: 16,
        levels: 1,
        raster_type: 4,
        compression: 8,
        data_size: 8,
        pixels_offset: 0,
        pixels_len: 8,
        mip_levels: Vec::new(),
    };
    // c0 = 0xF800 (red), c1 = 0x001F (blue), bits = all index 3 (alpha)
    let mut block = Vec::new();
    block.extend_from_slice(&0xF800u16.to_le_bytes());
    block.extend_from_slice(&0x001Fu16.to_le_bytes());
    block.extend_from_slice(&0xFFFF_FFFFu32.to_le_bytes());
    // Reset c0 > c1 so index 3 is a solid colour (midpoint), alpha 255.
    let rgba = txd::decode_rgba8(&r, &block).expect("decode").expect("supported");
    assert_eq!(rgba.len(), 4 * 4 * 4);
    // With c0 > c1, index 3 = 2/3 toward c1, alpha 255.
    assert_eq!(rgba[3], 255);

    // Now c0 <= c1 -> index 3 is transparent black.
    block[0..2].copy_from_slice(&0x001Fu16.to_le_bytes());
    block[2..4].copy_from_slice(&0xF800u16.to_le_bytes());
    let rgba2 = txd::decode_rgba8(&r, &block).expect("decode").expect("supported");
    assert_eq!(&rgba2[0..4], &[0, 0, 0, 0]);
    r.d3d_format = txd::D3DFMT_DXT3;
    assert!(txd::decode_rgba8(&r, &block[..8]).is_err());
}

// --------------------------------------------------------------------- COL

fn build_col_entry(magic: &[u8; 4], name: &str, size: usize) -> Vec<u8> {
    let mut e = vec![0u8; 8 + size];
    e[0..4].copy_from_slice(magic);
    e[4..8].copy_from_slice(&(size as u32).to_le_bytes());
    let nb = name.as_bytes();
    e[8..8 + nb.len()].copy_from_slice(nb);
    // bbox min / max
    for (i, v) in [(-1.0f32), (-2.0), (-3.0), 1.0, 2.0, 3.0].iter().enumerate() {
        e[0x20 + i * 4..0x24 + i * 4].copy_from_slice(&lef(*v));
    }
    // sphere center + radius
    for (i, v) in [0.0f32, 0.0, 0.0, 1.5].iter().enumerate() {
        e[0x38 + i * 4..0x3C + i * 4].copy_from_slice(&lef(*v));
    }
    e
}

#[test]
fn col_parses_col2_and_col3_headers() {
    // Phase 5: the body parser is real, so an entry must at least cover the
    // full header (COL2 ends 0x6C, COL3 0x78). With all counts zero the
    // empty body decodes as "ok" instead of the old header-only claim.
    for (magic, header_end) in [(b"COL2", 0x6cusize), (b"COL3", 0x78usize)] {
        let bytes = build_col_entry(magic, "entry_a", header_end - 8);
        let archive = col::parse(&bytes).expect("header parse");
        assert_eq!(&archive.magic, &String::from_utf8_lossy(magic));
        assert_eq!(archive.models.len(), 1);
        let m = &archive.models[0];
        assert_eq!(m.name, "entry_a");
        assert_eq!(m.bbox_min, [-1.0, -2.0, -3.0]);
        assert_eq!(m.bbox_max, [1.0, 2.0, 3.0]);
        assert_eq!(m.bounding_sphere, [0.0, 0.0, 0.0, 1.5]);
        assert_eq!(m.body_bytes, 0);
        assert!(m.body_supported, "empty body decodes: {}", m.body_status);
        assert_eq!(m.body_status, "ok");
    }
}

#[test]
fn col_rejects_bad_magic_and_truncated_entry() {
    let err = col::parse(b"COL9\x00\x00\x00\x00").expect_err("bad magic");
    assert!(err.to_string().contains("COL9"), "error was {err}");

    // P7-1d: a truncated entry is a per-model malformed result, not an
    // archive failure.
    let mut bytes = build_col_entry(b"COL3", "x", 0x60);
    bytes.truncate(0x30);
    let archive = col::parse(&bytes).expect("truncated entry is per-model");
    assert_eq!(archive.models.len(), 1);
    assert!(archive.models[0].body_status.starts_with("malformed:"), "{}", archive.models[0].body_status);
    assert!(!archive.models[0].body_supported);

    // Size field that claims more than the buffer: same per-model rule.
    let mut bytes = build_col_entry(b"COL3", "x", 0x60);
    bytes[4..8].copy_from_slice(&0xFFFFu32.to_le_bytes());
    let archive = col::parse(&bytes).expect("over-declared entry is per-model");
    assert!(archive.models[0].body_status.starts_with("malformed: entry terpotong"), "{}", archive.models[0].body_status);
}

// --------------------------------------------------------------------- GLB

#[test]
fn glb_writes_valid_container_with_mesh_and_texture() {
    let model = glb::GlbModel {
        meshes: vec![glb::GlbMesh {
            name: "mesh0".to_string(),
            primitives: vec![glb::GlbPrimitive {
                positions: vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
                normals: vec![[0.0, 0.0, 1.0]; 3],
                uvs: vec![[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]],
                colors: vec![],
                indices: vec![0, 1, 2],
                material: 0,
            }],
            dff_geometry: None,
        }],
        materials: vec![glb::GlbMaterial {
            name: "mat0".to_string(),
            base_color: [1.0, 1.0, 1.0, 1.0],
            alpha_blend: false,
            base_color_texture: Some(0),
            double_sided: true,
            dff_geometry: None,
            dff_material_indices: vec![],
            dff_texture_name: None,
        }],
        textures: vec![glb::GlbTexture {
            name: "tex0".to_string(),
            width: 2,
            height: 2,
            rgba: vec![255u8; 16],
        }],
        translations: vec![[0.0, 0.0, 0.0]],
    };

    let out = glb::build_glb(&model).expect("glb built");
    assert_eq!(&out[0..4], b"glTF");
    assert_eq!(u32::from_le_bytes([out[4], out[5], out[6], out[7]]), 2);
    let total = u32::from_le_bytes([out[8], out[9], out[10], out[11]]) as usize;
    assert_eq!(total, out.len());

    // JSON chunk
    let json_len = u32::from_le_bytes([out[12], out[13], out[14], out[15]]) as usize;
    assert_eq!(&out[16..20], b"JSON");
    let json_text = std::str::from_utf8(&out[20..20 + json_len]).expect("json utf8");
    let parsed: serde_json::Value = serde_json::from_str(json_text).expect("valid json");
    assert_eq!(parsed["asset"]["version"], "2.0");
    assert_eq!(parsed["meshes"][0]["primitives"][0]["mode"], 4);
    assert!(parsed["accessors"]
        .as_array()
        .expect("accessors")
        .iter()
        .any(|a| a["type"] == "VEC3"));
    assert!(parsed["images"][0]["mimeType"] == "image/png");
    assert!(parsed["textures"].as_array().unwrap().len() == 1);

    // BIN chunk
    let bin_off = 20 + json_len;
    let bin_len = u32::from_le_bytes([out[bin_off], out[bin_off + 1], out[bin_off + 2], out[bin_off + 3]]) as usize;
    assert_eq!(&out[bin_off + 4..bin_off + 8], b"BIN\0");
    assert!(bin_len > 0);
    assert_eq!(bin_off + 8 + bin_len, out.len());
}

#[test]
fn glb_rejects_empty_mesh() {
    let model = glb::GlbModel {
        meshes: vec![glb::GlbMesh {
            name: "empty".to_string(),
            primitives: vec![],
            dff_geometry: None,
        }],
        materials: vec![],
        textures: vec![],
        translations: vec![],
    };
    assert!(glb::build_glb(&model).is_err());
}
