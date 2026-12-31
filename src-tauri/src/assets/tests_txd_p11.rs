//! P11-2/P11-3 synthetic pixel-exact fixtures: DXT1/3/5, 16-bit,
//! A8, mask composition, GLB COLOR_0. No GTA file is opened.

use crate::assets::{glb, txd};

fn raster(fmt: u32, w: u32, h: u32) -> txd::Raster {
    txd::Raster {
        name: "fixture".to_string(),
        mask_name: String::new(),
        raster_format: 0,
        d3d_format: fmt,
        width: w,
        height: h,
        depth: 32,
        levels: 1,
        raster_type: 4,
        compression: 0,
        data_size: 0,
        pixels_offset: 0,
        pixels_len: 0,
        mip_levels: Vec::new(),
    }
}

fn decode(fmt: u32, w: u32, h: u32, raw: &[u8]) -> Vec<u8> {
    txd::decode_rgba8(&raster(fmt, w, h), raw)
        .expect("decode")
        .expect("supported")
}

#[test]
fn p11_dxt5_alpha_interpolation_both_branches() {
    // a0 > a1: indices 0..7 -> 255,0,218,182,145,109,72,36 (a0=255,a1=0)
    let mut block = vec![255u8, 0];
    // alpha indices per pixel: 0,1,2,3,4,5,6,7 repeating (3 bits each)
    let mut bits: u64 = 0;
    for i in 0..16u64 {
        bits |= (i % 8) << (3 * i);
    }
    block.extend_from_slice(&bits.to_le_bytes()[..6]);
    block.extend_from_slice(&0xF800u16.to_le_bytes());
    block.extend_from_slice(&0x001Fu16.to_le_bytes());
    block.extend_from_slice(&0u32.to_le_bytes());
    let rgba = decode(txd::D3DFMT_DXT5, 4, 4, &block);
    let alphas: Vec<u8> = (0..8).map(|i| rgba[i * 4 + 3]).collect();
    assert_eq!(alphas, vec![255, 0, 218, 182, 145, 109, 72, 36]);
    assert_eq!(&rgba[0..3], &[255, 0, 0]);

    // a0 <= a1: index 6 = 0, index 7 = 255 (regression: old code
    // underflowed u16 and produced wrong alpha).
    block[0] = 0;
    block[1] = 255;
    let rgba = decode(txd::D3DFMT_DXT5, 4, 4, &block);
    let alphas: Vec<u8> = (0..8).map(|i| rgba[i * 4 + 3]).collect();
    assert_eq!(alphas, vec![0, 255, 51, 102, 153, 204, 0, 255]);
}

#[test]
fn p11_dxt3_alpha_and_dxt1_orientation() {
    // DXT3: alpha nibbles 0..15, colour index 0 = red.
    let mut block = Vec::new();
    let mut abits: u64 = 0;
    for i in 0..16u64 {
        abits |= i << (4 * i);
    }
    block.extend_from_slice(&abits.to_le_bytes());
    block.extend_from_slice(&0xF800u16.to_le_bytes());
    block.extend_from_slice(&0x001Fu16.to_le_bytes());
    block.extend_from_slice(&0u32.to_le_bytes());
    let rgba = decode(txd::D3DFMT_DXT3, 4, 4, &block);
    for i in 0..16 {
        assert_eq!(rgba[i * 4 + 3], (i as u8) * 17, "pixel {i}");
        assert_eq!(&rgba[i * 4..i * 4 + 3], &[255, 0, 0]);
    }
    // DXT1 non-multiple-of-4 size clips correctly.
    let mut b = Vec::new();
    b.extend_from_slice(&0x07E0u16.to_le_bytes()); // green
    b.extend_from_slice(&0x001Fu16.to_le_bytes());
    b.extend_from_slice(&0u32.to_le_bytes());
    let rgba = decode(txd::D3DFMT_DXT1, 2, 2, &b);
    assert_eq!(rgba.len(), 16);
    assert_eq!(&rgba[0..4], &[0, 255, 0, 255]);
}

#[test]
fn p11_uncompressed_channel_order_and_alpha() {
    // BGRA stored: B=10,G=20,R=30,A=40 -> RGBA 30,20,10,40.
    let rgba = decode(txd::D3DFMT_A8R8G8B8, 1, 1, &[10, 20, 30, 40]);
    assert_eq!(rgba, vec![30, 20, 10, 40]);
    // X8: alpha forced opaque.
    let rgba = decode(txd::D3DFMT_X8R8G8B8, 1, 1, &[10, 20, 30, 40]);
    assert_eq!(rgba, vec![30, 20, 10, 255]);
    // Truncated rejected.
    assert!(txd::decode_rgba8(&raster(txd::D3DFMT_A8R8G8B8, 2, 2), &[0; 4]).is_err());
}

#[test]
fn p11_16bit_and_a8_formats() {
    // R5G6B5 pure red/green/blue/white.
    let raw: Vec<u8> = [0xF800u16, 0x07E0, 0x001F, 0xFFFF]
        .iter()
        .flat_map(|v| v.to_le_bytes())
        .collect();
    let rgba = decode(txd::D3DFMT_R5G6B5, 4, 1, &raw);
    assert_eq!(&rgba[0..4], &[255, 0, 0, 255]);
    assert_eq!(&rgba[4..8], &[0, 255, 0, 255]);
    assert_eq!(&rgba[8..12], &[0, 0, 255, 255]);
    assert_eq!(&rgba[12..16], &[255, 255, 255, 255]);
    // A1R5G5B5 alpha bit.
    let raw: Vec<u8> = [0x8000u16 | 0x7C00, 0x03E0]
        .iter()
        .flat_map(|v| v.to_le_bytes())
        .collect();
    let rgba = decode(txd::D3DFMT_A1R5G5B5, 2, 1, &raw);
    assert_eq!(&rgba[0..4], &[255, 0, 0, 255]);
    assert_eq!(&rgba[4..8], &[0, 255, 0, 0]);
    // A4R4G4B4: A=8,R=15,G=0,B=0 -> 136,255,0,0.
    let rgba = decode(txd::D3DFMT_A4R4G4B4, 1, 1, &0x8F00u16.to_le_bytes());
    assert_eq!(rgba, vec![255, 0, 0, 136]);
    // X1R5G5B5 opaque.
    let rgba = decode(txd::D3DFMT_X1R5G5B5, 1, 1, &0x7C00u16.to_le_bytes());
    assert_eq!(rgba, vec![255, 0, 0, 255]);
    // A8: white with alpha.
    let rgba = decode(txd::D3DFMT_A8, 2, 1, &[0, 200]);
    assert_eq!(rgba, vec![255, 255, 255, 0, 255, 255, 255, 200]);
    // Unknown format: Ok(None), never fake pixels.
    assert!(txd::decode_rgba8(&raster(0x9999, 1, 1), &[0; 4])
        .expect("ok")
        .is_none());
    assert_eq!(txd::format_status(&raster(txd::D3DFMT_DXT5, 4, 4)), "DXT5");
    assert!(txd::format_has_alpha(&raster(txd::D3DFMT_A4R4G4B4, 1, 1)));
    assert!(!txd::format_has_alpha(&raster(txd::D3DFMT_R5G6B5, 1, 1)));
}

#[test]
fn p11_mask_composition_luminance_and_alpha() {
    // Grayscale mask (alpha all 255): luminance drives alpha, min().
    let mut rgba = vec![10, 20, 30, 200, 10, 20, 30, 100];
    let mask = vec![255, 255, 255, 255, 0, 0, 0, 255];
    txd::compose_mask_alpha(&mut rgba, 2, 1, &mask, 2, 1).expect("compose");
    assert_eq!(rgba[3], 200);
    assert_eq!(rgba[7], 0);
    // Alpha mask: alpha channel drives.
    let mut rgba = vec![10, 20, 30, 200];
    let mask = vec![255, 255, 255, 50];
    txd::compose_mask_alpha(&mut rgba, 1, 1, &mask, 1, 1).expect("compose");
    assert_eq!(rgba[3], 50);
    // Dimension mismatch: error, no resize.
    assert!(txd::compose_mask_alpha(&mut rgba, 1, 1, &mask, 2, 1).is_err());
}

#[test]
fn p11_level0_bytes_and_mipmap_reporting() {
    assert_eq!(txd::level0_bytes(&raster(txd::D3DFMT_DXT1, 6, 6)), Some(32));
    assert_eq!(txd::level0_bytes(&raster(txd::D3DFMT_DXT5, 4, 4)), Some(16));
    assert_eq!(txd::level0_bytes(&raster(txd::D3DFMT_A8R8G8B8, 3, 3)), Some(36));
    assert_eq!(txd::level0_bytes(&raster(0x9999, 3, 3)), None);
}

#[test]
fn p11_glb_vertex_colors_color0() {
    let model = glb::GlbModel {
        meshes: vec![glb::GlbMesh {
            name: "m".to_string(),
            primitives: vec![glb::GlbPrimitive {
                positions: vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
                normals: vec![[0.0, 0.0, 1.0]; 3],
                uvs: vec![[0.0, 0.0]; 3],
                colors: vec![[1.0, 0.0, 0.0, 1.0], [0.0, 1.0, 0.0, 0.5], [0.0, 0.0, 1.0, 1.0]],
                indices: vec![0, 1, 2],
                material: 0,
            }],
            dff_geometry: Some(0),
        }],
        materials: vec![glb::GlbMaterial {
            name: "mat".to_string(),
            base_color: [1.0; 4],
            alpha_blend: true,
            base_color_texture: None,
            double_sided: true,
            dff_geometry: Some(0),
            dff_material_indices: vec![0],
            dff_texture_name: None,
        }],
        textures: vec![],
        translations: vec![[0.0; 3]],
    };
    let out = glb::build_glb(&model).expect("glb");
    let json_len = u32::from_le_bytes([out[12], out[13], out[14], out[15]]) as usize;
    let json: serde_json::Value =
        serde_json::from_slice(&out[20..20 + json_len]).expect("json");
    let attrs = &json["meshes"][0]["primitives"][0]["attributes"];
    assert!(attrs.get("COLOR_0").is_some(), "attrs {attrs}");
    assert_eq!(json["materials"][0]["alphaMode"], "BLEND");
}
