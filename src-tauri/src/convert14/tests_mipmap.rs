//! TXD mip regeneration: premultiplied box-filter chain written as
//! one `[u32 size][pixels]` block per level, read back and verified
//! level by level through the SA TXD reader.

use super::export::{downsample_rgba, mip_chain, write_txd, TxdFormat};
use super::ir::{IrTexture, PropStatus};
use crate::assets::txd;

fn tex(name: &str, w: u32, h: u32, rgba: Vec<u8>) -> IrTexture {
    IrTexture {
        name: name.into(),
        width: Some(w),
        height: Some(h),
        source_format: Some("D3DFMT_A8R8G8B8".into()),
        mip_levels: Some(1),
        has_alpha: Some(true),
        rgba8: Some(rgba),
        pixel_status: PropStatus::Converted,
        provenance: "fixture".into(),
    }
}

fn solid(w: u32, h: u32, px: [u8; 4]) -> Vec<u8> {
    px.repeat((w * h) as usize)
}

#[test]
fn mip_chain_dims_and_last_level_1x1() {
    let chain = mip_chain(&solid(8, 8, [10, 20, 30, 255]), 8, 8);
    let dims: Vec<(u32, u32)> = chain.iter().map(|(_, w, h)| (*w, *h)).collect();
    assert_eq!(dims, vec![(8, 8), (4, 4), (2, 2), (1, 1)]);
    assert_eq!(chain.last().unwrap().0, vec![10, 20, 30, 255]);

    // NPOT: single level only (ceil-halved NPOT mip chains crashed
    // the SA client; level 0 quality is preserved untouched).
    let chain = mip_chain(&solid(492, 328, [1, 2, 3, 255]), 492, 328);
    let dims: Vec<(u32, u32)> = chain.iter().map(|(_, w, h)| (*w, *h)).collect();
    assert_eq!(dims, vec![(492, 328)]);
    let chain = mip_chain(&solid(6, 4, [1, 2, 3, 255]), 6, 4);
    assert_eq!(chain.len(), 1);

    // Already 1x1: single level, no downsample.
    assert_eq!(mip_chain(&solid(1, 1, [9, 9, 9, 255]), 1, 1).len(), 1);
}

#[test]
fn premultiplied_downsample_no_black_halo() {
    // Alpha cutout edge: opaque white beside transparent black.
    // Straight averaging would give gray (128) = black halo;
    // premultiplied keeps white with alpha 128.
    let rgba = vec![255, 255, 255, 255, 0, 0, 0, 0];
    let (out, w, h) = downsample_rgba(&rgba, 2, 1);
    assert_eq!((w, h), (1, 1));
    assert_eq!(out, vec![255, 255, 255, 128]);

    // 2x2 cutout: two opaque red, two transparent black.
    let mut rgba = Vec::new();
    for px in [[255, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0], [255, 0, 0, 255]] {
        rgba.extend(px);
    }
    let (out, _, _) = downsample_rgba(&rgba, 2, 2);
    assert_eq!(out, vec![255, 0, 0, 128]);

    // Fully transparent stays transparent black; opaque average exact.
    let (out, _, _) = downsample_rgba(&solid(2, 2, [50, 60, 70, 0]), 2, 2);
    assert_eq!(out, vec![0, 0, 0, 0]);
    let (out, _, _) = downsample_rgba(&solid(2, 2, [50, 60, 70, 255]), 2, 2);
    assert_eq!(out, vec![50, 60, 70, 255]);
}

#[test]
fn txd_dxt1_8x8_all_levels_round_trip() {
    let t = tex("wall", 8, 8, solid(8, 8, [200, 30, 30, 255]));
    let (bytes, _) = write_txd(std::slice::from_ref(&t), TxdFormat::Auto).unwrap();
    let parsed = txd::parse(&bytes).unwrap();
    assert!(parsed.warnings.is_empty(), "{:?}", parsed.warnings);
    let raster = &parsed.textures[0].rasters[0];
    assert_eq!(raster.d3d_format, txd::D3DFMT_DXT1);
    assert_eq!(raster.levels, 4);
    assert_eq!(raster.raster_format, 0x8200, "0x200 | FORMAT_EXT_MIPMAP");
    // Block sizes: 8x8=4 blocks, 4x4/2x2/1x1 = 1 padded block each.
    let sizes: Vec<usize> = raster.mip_levels.iter().map(|m| m.len).collect();
    assert_eq!(sizes, vec![32, 8, 8, 8]);
    let dims: Vec<(u32, u32)> = raster.mip_levels.iter().map(|m| (m.width, m.height)).collect();
    assert_eq!(dims, vec![(8, 8), (4, 4), (2, 2), (1, 1)]);
    // Level-0 legacy fields still point at the first block.
    assert_eq!(raster.data_size, 32);
    assert_eq!(raster.pixels_len, 32);
    assert_eq!(raster.pixels_offset, raster.mip_levels[0].offset);
    // Every level decodes back to (near) the solid colour.
    for level in 0..4 {
        let rgba = txd::decode_mip_rgba8(raster, &bytes, level).unwrap().unwrap();
        let (lw, lh) = dims[level];
        assert_eq!(rgba.len(), (lw * lh * 4) as usize);
        for px in rgba.chunks_exact(4) {
            assert!((px[0] as i32 - 200).abs() <= 8, "level {level} px {px:?}");
            assert!((px[1] as i32 - 30).abs() <= 8, "level {level} px {px:?}");
            assert_eq!(px[3], 255);
        }
    }
    assert!(txd::decode_mip_rgba8(raster, &bytes, 4).is_err());
}

#[test]
fn txd_npot_alpha_6x4_uncompressed_levels() {
    // Alpha used + NPOT -> A8R8G8B8, single level only: ceil-halved
    // NPOT mip chains crashed the SA client (BG_blueprint 492x328
    // on the crash stack, 2027-01-01). Level 0 stays full quality.
    let mut rgba = solid(6, 4, [255, 255, 255, 255]);
    for i in (0..24).step_by(2) {
        rgba[i * 4..i * 4 + 4].copy_from_slice(&[0, 0, 0, 0]);
    }
    let t = tex("cutout", 6, 4, rgba);
    let (bytes, _) = write_txd(std::slice::from_ref(&t), TxdFormat::Auto).unwrap();
    let parsed = txd::parse(&bytes).unwrap();
    let raster = &parsed.textures[0].rasters[0];
    assert_eq!(raster.d3d_format, txd::D3DFMT_A8R8G8B8);
    assert_eq!(raster.levels, 1);
    assert_eq!(raster.raster_format, 0x0500, "_v11 FORMAT_8888, no MIPMAP flag NPOT");
    let sizes: Vec<usize> = raster.mip_levels.iter().map(|m| m.len).collect();
    assert_eq!(sizes, vec![96]);
    assert!(txd::decode_mip_rgba8(raster, &bytes, 1).is_err());
}

#[test]
fn txd_single_level_1x1_unchanged_shape() {
    let t = tex("dot", 1, 1, vec![10, 20, 30, 40]); // _v13 alpha boost -> 64
    let (bytes, _) = write_txd(std::slice::from_ref(&t), TxdFormat::Auto).unwrap();
    let parsed = txd::parse(&bytes).unwrap();
    let raster = &parsed.textures[0].rasters[0];
    assert_eq!(raster.levels, 1);
    assert_eq!(raster.raster_format, 0x0500, "_v11 FORMAT_8888, no MIPMAP flag one level");
    assert_eq!(raster.mip_levels.len(), 1);
    assert_eq!(raster.mip_levels[0].len, 4);
    let rgba = txd::decode_mip_rgba8(raster, &bytes, 0).unwrap().unwrap();
    assert_eq!(rgba, vec![10, 20, 30, 64]);
}

#[test]
fn reader_rejects_truncated_or_missized_mip_level() {
    let t = tex("wall", 8, 8, solid(8, 8, [200, 30, 30, 255]));
    let (bytes, _) = write_txd(std::slice::from_ref(&t), TxdFormat::Auto).unwrap();

    // Corrupt the level-1 declared size (first block: header 88 +
    // u32 + 32 bytes, inside the struct chunk payload). Locate it via
    // the parsed offsets instead of hardcoding chunk layout.
    let parsed = txd::parse(&bytes).unwrap();
    let raster = &parsed.textures[0].rasters[0];
    let size_field = raster.mip_levels[1].offset - 4;
    let mut bad = bytes.clone();
    bad[size_field] = 7; // DXT1 4x4 must declare 8
    let parsed = txd::parse(&bad).unwrap();
    assert!(parsed.textures.is_empty(), "missized level must be rejected");
    assert_eq!(parsed.warnings.len(), 1);

    // Truncate inside the last level: chunk sizes no longer cover it.
    let truncated = &bytes[..bytes.len() - 4];
    assert!(txd::parse(truncated).is_err() || txd::parse(truncated).unwrap().textures.is_empty());
}
