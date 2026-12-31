//! Texture converter (P14-3).
//!
//! Honest pixel availability: CodeWalker XML texture entries carry
//! metadata only (name/dims/format/FileName) — no pixels. Pixel data
//! exists in the referenced `.dds` sidecar, which is not present in
//! Bent's ls_hills_house sample (binary RSC7 only) nor embedded in
//! XML. So metadata conversion always works, and pixel decoding runs
//! when DDS bytes are supplied: DXT1/DXT3/DXT5 (= BC1/BC2/BC3) and
//! uncompressed BGRA reuse the proven Phase 11 TXD decoder
//! (`crate::assets::txd::decode_rgba8`) instead of a second decoder.
//! BC7/ATI/BC4/BC5 are reported Unsupported, never mis-decoded.

use super::ir::{IrTexture, PropStatus};
use crate::assets::convert::sha256_hex;
use crate::assets::txd::{decode_rgba8, Raster, D3DFMT_A8R8G8B8, D3DFMT_DXT1, D3DFMT_DXT3, D3DFMT_DXT5};
use crate::gta5::model::TextureInfo;
use crate::gta5::Diagnostic;
use std::collections::BTreeMap;

pub fn format_has_alpha(format: Option<&str>) -> Option<bool> {
    match format {
        Some(f) => {
            let f = f.to_ascii_uppercase();
            if f.contains("DXT1") || f.contains("BC1") {
                Some(true) // 1-bit alpha possible
            } else if f.contains("DXT3") || f.contains("DXT5") || f.contains("BC2")
                || f.contains("BC3") || f.contains("BC7") || f.contains("A8R8G8B8")
                || f.contains("A8")
            {
                Some(true)
            } else if f.contains("X8R8G8B8") || f.contains("BC4") || f.contains("BC5") {
                Some(false)
            } else {
                None
            }
        }
        None => None,
    }
}

pub fn convert_texture_info(info: &TextureInfo, provenance: &str) -> IrTexture {
    IrTexture {
        name: info.name.clone(),
        width: info.width,
        height: info.height,
        source_format: info.format.clone(),
        mip_levels: info.mip_levels,
        has_alpha: format_has_alpha(info.format.as_deref()),
        rgba8: None,
        // XML path: pixels live in the .dds sidecar, absent here.
        pixel_status: PropStatus::Missing,
        provenance: format!("{provenance} file={:?}", info.file_name),
    }
}

/// Decode a DDS file's level 0 to RGBA8. Returns the texture with
/// pixel_status Converted, or Unsupported/Missing with a diagnostic.
pub fn decode_dds(name: &str, bytes: &[u8], diagnostics: &mut Vec<Diagnostic>) -> IrTexture {
    let mut tex = IrTexture {
        name: name.to_string(),
        width: None,
        height: None,
        source_format: None,
        mip_levels: None,
        has_alpha: None,
        rgba8: None,
        pixel_status: PropStatus::Missing,
        provenance: format!("dds:{name} {} bytes", bytes.len()),
    };
    let u32le = |o: usize| -> Option<u32> {
        bytes.get(o..o + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    };
    if bytes.len() < 128 || &bytes[0..4] != b"DDS " {
        diagnostics.push(Diagnostic::new("texture_dds_malformed", format!("{name}: not a DDS file (bad magic/size)")));
        tex.pixel_status = PropStatus::Unsupported;
        return tex;
    }
    let height = u32le(12).unwrap_or(0);
    let width = u32le(16).unwrap_or(0);
    let mips = u32le(28).unwrap_or(1).max(1);
    tex.width = Some(width);
    tex.height = Some(height);
    tex.mip_levels = Some(mips);
    if width == 0 || height == 0 || width > 16384 || height > 16384 {
        diagnostics.push(Diagnostic::new("texture_dds_bad_dims", format!("{name}: invalid dimensions {width}x{height}")));
        tex.pixel_status = PropStatus::Unsupported;
        return tex;
    }
    // DDS_PIXELFORMAT at 76: size, flags, fourCC, RGB bit count, masks.
    let pf_flags = u32le(80).unwrap_or(0);
    let fourcc = &bytes[84..88];
    let (d3d_format, label): (u32, String) = if pf_flags & 0x4 != 0 {
        match fourcc {
            b"DXT1" => (D3DFMT_DXT1, "D3DFMT_DXT1".into()),
            b"DXT3" => (D3DFMT_DXT3, "D3DFMT_DXT3".into()),
            b"DXT5" => (D3DFMT_DXT5, "D3DFMT_DXT5".into()),
            other => {
                let label = String::from_utf8_lossy(other).to_string();
                diagnostics.push(Diagnostic::new(
                    "texture_format_unsupported",
                    format!("{name}: DDS FourCC {label} (BC7/ATI/etc.) has no proven decoder; pixels not invented"),
                ));
                tex.source_format = Some(label);
                tex.pixel_status = PropStatus::Unsupported;
                return tex;
            }
        }
    } else if u32le(88) == Some(32) {
        (D3DFMT_A8R8G8B8, "D3DFMT_A8R8G8B8".into())
    } else {
        diagnostics.push(Diagnostic::new("texture_format_unsupported", format!("{name}: uncompressed DDS bit depth {:?} unsupported", u32le(88))));
        tex.pixel_status = PropStatus::Unsupported;
        return tex;
    };
    tex.source_format = Some(label);
    tex.has_alpha = format_has_alpha(tex.source_format.as_deref());
    let raster = Raster {
        name: name.to_string(),
        mask_name: String::new(),
        raster_format: 0,
        d3d_format,
        width,
        height,
        depth: 32,
        levels: mips.min(255) as u8,
        raster_type: 0,
        compression: 0,
        data_size: 0,
        pixels_offset: 128,
        pixels_len: bytes.len() - 128,
        mip_levels: Vec::new(),
    };
    match decode_rgba8(&raster, &bytes[128..]) {
        Ok(Some(rgba)) => {
            // Alpha reality check: report whether alpha is actually used.
            if tex.has_alpha == Some(true) && rgba.chunks_exact(4).all(|p| p[3] == 255) {
                diagnostics.push(Diagnostic::new("texture_alpha_unused", format!("{name}: format has alpha but every pixel is opaque")));
            }
            tex.rgba8 = Some(rgba);
            tex.pixel_status = PropStatus::Converted;
        }
        Ok(None) => {
            diagnostics.push(Diagnostic::new("texture_format_unsupported", format!("{name}: decoder returned unsupported")));
            tex.pixel_status = PropStatus::Unsupported;
        }
        Err(e) => {
            diagnostics.push(Diagnostic::new("texture_decode_failed", format!("{name}: {e}")));
            tex.pixel_status = PropStatus::Unsupported;
        }
    }
    tex
}

/// Duplicate detection: same name (case-insensitive) and, when pixels
/// exist, same SHA-256 of RGBA. Returns groups of texture indices.
pub fn find_duplicates(textures: &[IrTexture]) -> Vec<Vec<usize>> {
    let mut by_name: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    let mut by_hash: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (i, t) in textures.iter().enumerate() {
        by_name.entry(t.name.to_ascii_lowercase()).or_default().push(i);
        if let Some(rgba) = &t.rgba8 {
            by_hash.entry(sha256_hex(rgba)).or_default().push(i);
        }
    }
    let mut groups: Vec<Vec<usize>> = by_name.into_values().filter(|g| g.len() > 1).collect();
    for g in by_hash.into_values().filter(|g| g.len() > 1) {
        if !groups.contains(&g) {
            groups.push(g);
        }
    }
    groups
}

/// Decode level-0 pixels of one binary-YTD texture (Phase 18) from
/// the graphics segment, reusing the proven BC1/BC2/BC3 + A8R8G8B8
/// decoder. The pixel reference (offset + length) was proven and
/// bounds-checked by `gta5::ytdbin`; BC7/unknown formats and invalid
/// references stay Unsupported with a diagnostic, never invented.
pub fn decode_ytd_level0(
    tex: &crate::gta5::ytdbin::YtdTexture,
    graphics: &[u8],
    diagnostics: &mut Vec<Diagnostic>,
) -> IrTexture {
    use crate::gta5::ytdbin::{PixelRefStatus, FORMAT_A8R8G8B8, FORMAT_DXT1, FORMAT_DXT3, FORMAT_DXT5};
    let mut out = IrTexture {
        name: tex.name.clone(),
        width: Some(tex.width),
        height: Some(tex.height),
        source_format: Some(tex.format_label.clone()),
        mip_levels: Some(tex.mip_levels),
        has_alpha: format_has_alpha(Some(&tex.format_label)),
        rgba8: None,
        pixel_status: PropStatus::Unsupported,
        provenance: format!("ytd-binary:{} hash=0x{:08x}", tex.name, tex.hash),
    };
    if tex.pixel_status != PixelRefStatus::Decodable {
        diagnostics.push(Diagnostic::new(
            "texture_format_unsupported",
            format!(
                "{}: format {} pixel reference is {:?}; pixels not invented",
                tex.name, tex.format_label, tex.pixel_status
            ),
        ));
        return out;
    }
    let d3d_format = match tex.format_raw {
        FORMAT_DXT1 => D3DFMT_DXT1,
        FORMAT_DXT3 => D3DFMT_DXT3,
        FORMAT_DXT5 => D3DFMT_DXT5,
        FORMAT_A8R8G8B8 => D3DFMT_A8R8G8B8,
        _ => {
            diagnostics.push(Diagnostic::new(
                "texture_format_unsupported",
                format!("{}: format {} has no proven decoder", tex.name, tex.format_label),
            ));
            return out;
        }
    };
    // Cap decoded RGBA so one hostile texture cannot exhaust memory.
    const MAX_RGBA_BYTES: u64 = 64 * 1024 * 1024;
    if tex.width as u64 * tex.height as u64 * 4 > MAX_RGBA_BYTES {
        diagnostics.push(Diagnostic::new(
            "texture_too_large",
            format!("{}: {}x{} RGBA exceeds cap {MAX_RGBA_BYTES}", tex.name, tex.width, tex.height),
        ));
        return out;
    }
    let Some(offset) = tex.data_offset else {
        diagnostics.push(Diagnostic::new(
            "texture_pixel_ref_missing",
            format!("{}: decodable status without a data offset", tex.name),
        ));
        return out;
    };
    let Some(raw) = graphics.get(offset..offset.saturating_add(tex.level0_bytes)) else {
        diagnostics.push(Diagnostic::new(
            "texture_pixel_ref_out_of_bounds",
            format!(
                "{}: level0 [{offset}..{}) outside graphics segment ({} bytes)",
                tex.name,
                offset.saturating_add(tex.level0_bytes),
                graphics.len()
            ),
        ));
        return out;
    };
    let raster = Raster {
        name: tex.name.clone(),
        mask_name: String::new(),
        raster_format: 0,
        d3d_format,
        width: tex.width,
        height: tex.height,
        depth: 32,
        levels: tex.mip_levels.min(255) as u8,
        raster_type: 0,
        compression: 0,
        data_size: 0,
        pixels_offset: 0,
        pixels_len: raw.len(),
        mip_levels: Vec::new(),
    };
    match decode_rgba8(&raster, raw) {
        Ok(Some(rgba)) => {
            out.rgba8 = Some(rgba);
            out.pixel_status = PropStatus::Converted;
        }
        Ok(None) => diagnostics.push(Diagnostic::new(
            "texture_format_unsupported",
            format!("{}: decoder returned unsupported", tex.name),
        )),
        Err(e) => diagnostics.push(Diagnostic::new(
            "texture_decode_failed",
            format!("{}: {e}", tex.name),
        )),
    }
    out
}
