//! Binary YTD texture-dictionary decoder (Phase 18 stage 1, Task 3A).
//!
//! Layout proven on the real `bengkelgratisnew.ytd` (v13, 271
//! textures; `validation/phase18/probe_rsc7.py`):
//!
//! - Root (system segment): hash array header at +0x20, texture
//!   pointer array header at +0x30 (atArray style, counts agree,
//!   hashes sorted, `hash == joaat(lowercase(name))` for 271/271).
//! - Texture struct 0x90 bytes: name pointer +0x28, width/height u16
//!   +0x50, depth/stride u16 +0x54, format u32 +0x58 (FourCC
//!   DXT1/DXT5 or D3D enum 0x15 = A8R8G8B8), mip levels u8 +0x5D,
//!   pixel data graphics pointer +0x70.
//! - Stride = width * equivalent bytes-per-texel (DXT1 w/2, DXT5 w,
//!   A8R8G8B8 4w) on 271/271; level-0 bytes by the BC block formula
//!   equal `stride*height` on this corpus.
//!
//! Only version 13 is proven; other versions are reported, not
//! force-parsed. Unknown formats (including BC7, absent from the
//! corpus) keep their metadata with an unsupported-pixel diagnostic —
//! pixels are never invented. Pixel *decoding* lives in
//! `convert14::texture::decode_ytd_level0`, reusing the proven
//! BC1/BC2/BC3 + A8R8G8B8 decoder; this module proves the reference
//! (graphics offset + level-0 length) it decodes from.

use super::model::{DeepParse, ParsedResource, TextureInfo};
use super::resource::decompress_rsc7;
use super::rsc7bin::{joaat, Reader, Segment, Segments};
use super::{Diagnostic, Provenance, SupportStatus};
use serde::Serialize;

/// Only YTD version proven against a real sample so far.
pub const YTD_PROVEN_VERSION: u32 = 13;
/// Texture struct size in the system segment.
pub const YTD_TEXTURE_STRUCT_BYTES: usize = 0x90;
/// Hostile-input cap on dictionary entries.
pub const MAX_YTD_TEXTURES: u32 = 16_384;
/// Largest texture dimension accepted.
pub const MAX_YTD_DIMENSION: u32 = 16_384;

pub const FORMAT_DXT1: u32 = 0x3154_5844; // "DXT1"
pub const FORMAT_DXT3: u32 = 0x3354_5844; // "DXT3"
pub const FORMAT_DXT5: u32 = 0x3554_5844; // "DXT5"
pub const FORMAT_A8R8G8B8: u32 = 0x15;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PixelRefStatus {
    /// Graphics offset + level-0 length proven and in bounds, format
    /// has a proven decoder.
    Decodable,
    /// Format has no proven decoder (BC7/unknown): metadata only.
    UnsupportedFormat,
    /// Pixel reference failed validation; see diagnostics.
    InvalidReference,
}

#[derive(Debug, Clone, Serialize)]
pub struct YtdTexture {
    pub name: String,
    pub hash: u32,
    pub width: u32,
    pub height: u32,
    pub depth: u32,
    pub stride: u32,
    pub format_raw: u32,
    pub format_label: String,
    pub mip_levels: u32,
    /// Byte offset of level-0 pixels inside the graphics segment.
    pub data_offset: Option<usize>,
    /// Level-0 byte length when proven, else 0.
    pub level0_bytes: usize,
    pub pixel_status: PixelRefStatus,
}

impl YtdTexture {
    pub fn to_texture_info(&self) -> TextureInfo {
        TextureInfo {
            name: self.name.clone(),
            width: Some(self.width),
            height: Some(self.height),
            mip_levels: Some(self.mip_levels),
            format: Some(self.format_label.clone()),
            file_name: None,
            usage: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct YtdBinary {
    pub version: u32,
    pub system_bytes: usize,
    pub graphics_bytes: usize,
    pub textures: Vec<YtdTexture>,
    pub diagnostics: Vec<Diagnostic>,
    /// Graphics segment bytes (Phase 18 final): kept so dictionary
    /// texture pixels can be decoded level-0 by the converter
    /// (`convert14::texture::decode_ytd_level0`) without re-inflating,
    /// mirroring `YdrBinary::graphics`.
    #[serde(skip)]
    pub graphics: Vec<u8>,
}

/// Human label for a raw format word. FourCC words that are printable
/// ASCII are shown as-is; anything else as hex. Never guessed.
pub fn format_label(raw: u32) -> String {
    match raw {
        FORMAT_DXT1 => "DXT1".into(),
        FORMAT_DXT3 => "DXT3".into(),
        FORMAT_DXT5 => "DXT5".into(),
        FORMAT_A8R8G8B8 => "A8R8G8B8".into(),
        _ => {
            let bytes = raw.to_le_bytes();
            if bytes.iter().all(|b| (0x20..0x7F).contains(b)) {
                String::from_utf8_lossy(&bytes).trim_end().to_string()
            } else {
                format!("0x{raw:08x}")
            }
        }
    }
}

fn is_bc7(raw: u32) -> bool {
    // FourCC spellings "BC7\0" / "BC7 " — recognised only to report
    // the unsupported diagnostic precisely; no BC7 sample exists in
    // the corpus and no decoder is claimed.
    let b = raw.to_le_bytes();
    &b[0..3] == b"BC7"
}

/// Level-0 byte length for a proven format, `None` when the format
/// has no proven layout. BC formats use the 4x4 block formula.
pub fn level0_bytes(format_raw: u32, width: u32, height: u32) -> Option<usize> {
    let blocks = ((width as usize).div_ceil(4)) * ((height as usize).div_ceil(4));
    match format_raw {
        FORMAT_DXT1 => Some(blocks * 8),
        FORMAT_DXT3 | FORMAT_DXT5 => Some(blocks * 16),
        FORMAT_A8R8G8B8 => Some(width as usize * height as usize * 4),
        _ => None,
    }
}

fn expected_stride(format_raw: u32, width: u32) -> Option<u32> {
    match format_raw {
        FORMAT_DXT1 => Some(width / 2),
        FORMAT_DXT3 | FORMAT_DXT5 => Some(width),
        FORMAT_A8R8G8B8 => Some(width * 4),
        _ => None,
    }
}

/// Parse a binary YTD payload into detailed texture records.
/// Structural failures are diagnostics inside the result (with the
/// textures that could be proven), never panics or fabricated entries.
pub fn parse_ytd_binary_detailed(name: &str, data: &[u8]) -> YtdBinary {
    let mut diagnostics = Vec::new();
    let fail = |diagnostics: Vec<Diagnostic>, version: u32| YtdBinary {
        version,
        system_bytes: 0,
        graphics_bytes: 0,
        textures: Vec::new(),
        diagnostics,
        graphics: Vec::new(),
    };
    let (header, payload) = match decompress_rsc7(data) {
        Ok(v) => v,
        Err(d) => return fail(vec![d], 0),
    };
    if header.version != YTD_PROVEN_VERSION {
        diagnostics.push(Diagnostic::new(
            "ytd_version_unproven",
            format!(
                "{name}: YTD version {} is not proven (only v{YTD_PROVEN_VERSION} decoded); not force-parsed",
                header.version
            ),
        ));
        return fail(diagnostics, header.version);
    }
    let segments = match Segments::split(&header, &payload) {
        Ok(s) => s,
        Err(e) => return fail(vec![e.to_diagnostic()], header.version),
    };
    let reader = Reader::new(segments);
    let mut out = YtdBinary {
        version: header.version,
        system_bytes: segments.system.len(),
        graphics_bytes: segments.graphics.len(),
        textures: Vec::new(),
        diagnostics: Vec::new(),
        graphics: segments.graphics.to_vec(),
    };

    out.textures = parse_texture_dictionary(&reader, 0, &mut out.diagnostics);
    out
}

/// Parse one texture dictionary (hash array at `root+0x20`, texture
/// pointer array at `root+0x30`) — the YTD root layout, also proven
/// for the dictionary embedded in a binary YDR shader group
/// (Phase 18 stage 2, model_with_embedded_textures ground truth).
pub(crate) fn parse_texture_dictionary(
    reader: &Reader,
    root: usize,
    diagnostics: &mut Vec<Diagnostic>,
) -> Vec<YtdTexture> {
    let mut textures = Vec::new();
    let hashes = match reader.array_header(Segment::System, root + 0x20, Segment::System, MAX_YTD_TEXTURES, "ytd.hashes") {
    Ok(h) => h,
    Err(e) => {
        diagnostics.push(e.to_diagnostic());
        return textures;
    }
    };
    let pointers = match reader.array_header(Segment::System, root + 0x30, Segment::System, MAX_YTD_TEXTURES, "ytd.textures") {
    Ok(h) => h,
    Err(e) => {
        diagnostics.push(e.to_diagnostic());
        return textures;
    }
    };
    if hashes.count != pointers.count {
    diagnostics.push(Diagnostic::new(
        "ytd_dictionary_count_mismatch",
        format!(
            "hash array count {} != texture array count {}; parsing the smaller",
            hashes.count, pointers.count
        ),
    ));
    }
    let count = hashes.count.min(pointers.count);
    let hash_base = match reader.check_array_bounds(&hashes, 4, "ytd.hashes") {
    Ok(b) => b,
    Err(e) => {
        diagnostics.push(e.to_diagnostic());
        return textures;
    }
    };
    let ptr_base = match reader.check_array_bounds(&pointers, 8, "ytd.textures") {
    Ok(b) => b,
    Err(e) => {
        diagnostics.push(e.to_diagnostic());
        return textures;
    }
    };

    let mut prev_hash: Option<u32> = None;
    for i in 0..count as usize {
    let hash = match reader.u32(Segment::System, hash_base + i * 4, "ytd.hashes[i]") {
        Ok(h) => h,
        Err(e) => {
            diagnostics.push(e.to_diagnostic());
            continue;
        }
    };
    if let Some(prev) = prev_hash {
        if hash < prev {
            diagnostics.push(Diagnostic::new(
                "ytd_hashes_not_sorted",
                format!("dictionary hash[{i}] 0x{hash:08x} < previous 0x{prev:08x}"),
            ));
        }
    }
    prev_hash = Some(hash);

    let tex_ptr = match reader.ptr(Segment::System, ptr_base + i * 8, Segment::System, "ytd.textures[i]") {
        Ok(p) => p,
        Err(e) => {
            diagnostics.push(e.to_diagnostic());
            continue;
        }
    };
    let base = tex_ptr.offset;
    if let Err(e) = reader.bytes(Segment::System, base, YTD_TEXTURE_STRUCT_BYTES, "ytd.texture") {
        diagnostics.push(e.to_diagnostic());
        continue;
    }
    let name = match reader
        .ptr(Segment::System, base + 0x28, Segment::System, "ytd.texture.name")
        .and_then(|p| reader.cstring(p, "ytd.texture.name"))
    {
        Ok(n) if !n.is_empty() => n,
        Ok(_) => {
            diagnostics.push(Diagnostic::new(
                "ytd_texture_name_empty",
                format!("texture[{i}] hash 0x{hash:08x} has an empty name; entry skipped, name not invented"),
            ));
            continue;
        }
        Err(e) => {
            diagnostics.push(e.to_diagnostic());
            continue;
        }
    };
    if joaat(&name) != hash {
        diagnostics.push(Diagnostic::new(
            "ytd_hash_name_mismatch",
            format!("texture '{name}' joaat 0x{:08x} != dictionary hash 0x{hash:08x}", joaat(&name)),
        ));
    }
    // Field reads inside the already bounds-checked struct.
    let rd16 = |off: usize| reader.u16(Segment::System, base + off, "ytd.texture").unwrap_or(0);
    let width = rd16(0x50) as u32;
    let height = rd16(0x52) as u32;
    let depth = rd16(0x54) as u32;
    let stride = rd16(0x56) as u32;
    let format_raw = reader.u32(Segment::System, base + 0x58, "ytd.texture.format").unwrap_or(0);
    let mip_levels = reader.u8(Segment::System, base + 0x5D, "ytd.texture.mips").unwrap_or(0) as u32;
    let label = format_label(format_raw);

    if width == 0 || height == 0 || width > MAX_YTD_DIMENSION || height > MAX_YTD_DIMENSION {
        diagnostics.push(Diagnostic::new(
            "ytd_texture_bad_dims",
            format!("texture '{name}' dimensions {width}x{height} outside 1..={MAX_YTD_DIMENSION}; entry skipped"),
        ));
        continue;
    }
    if mip_levels == 0 || mip_levels > 16 {
        diagnostics.push(Diagnostic::new(
            "ytd_texture_bad_mips",
            format!("texture '{name}' mip levels {mip_levels} outside 1..=16"),
        ));
    }
    if let Some(expect) = expected_stride(format_raw, width) {
        if stride != expect {
            diagnostics.push(Diagnostic::new(
                "ytd_texture_stride_unexpected",
                format!("texture '{name}' stride {stride}, expected {expect} for {label} width {width}"),
            ));
        }
    }

    let (data_offset, level0, pixel_status) = match level0_bytes(format_raw, width, height) {
        None => {
            diagnostics.push(Diagnostic::new(
                "ytd_texture_format_unsupported",
                format!(
                    "texture '{name}' format {label} (0x{format_raw:08x}){} has no proven pixel decoder; metadata only",
                    if is_bc7(format_raw) { " (BC7)" } else { "" }
                ),
            ));
            (None, 0, PixelRefStatus::UnsupportedFormat)
        }
        Some(bytes) => {
            if stride as usize * height as usize != bytes {
                diagnostics.push(Diagnostic::new(
                    "ytd_texture_level0_stride_mismatch",
                    format!(
                        "texture '{name}' stride*height {} != block-formula level0 {bytes}; pixel reference not claimed",
                        stride as usize * height as usize
                    ),
                ));
                (None, 0, PixelRefStatus::InvalidReference)
            } else {
                match reader.ptr(Segment::System, base + 0x70, Segment::Graphics, "ytd.texture.data") {
                    Ok(p) => match reader.bytes(Segment::Graphics, p.offset, bytes, "ytd.texture.data") {
                        Ok(_) => (Some(p.offset), bytes, PixelRefStatus::Decodable),
                        Err(e) => {
                            diagnostics.push(e.to_diagnostic());
                            (None, 0, PixelRefStatus::InvalidReference)
                        }
                    },
                    Err(e) => {
                        diagnostics.push(e.to_diagnostic());
                        (None, 0, PixelRefStatus::InvalidReference)
                    }
                }
            }
        }
    };

    textures.push(YtdTexture {
        name,
        hash,
        width,
        height,
        depth,
        stride,
        format_raw,
        format_label: label,
        mip_levels,
        data_offset,
        level0_bytes: level0,
        pixel_status,
    });
    }
    textures
    }

/// Deep-parse entry point: binary YTD into the existing model structs.
/// Status is PARTIALLY_SUPPORTED when textures were proven (pixel
/// orientation vs CodeWalker ground truth is still unverified),
/// HEADER_ONLY when the dictionary itself could not be decoded.
pub fn parse_ytd_binary(name: &str, data: &[u8]) -> DeepParse {
    let detailed = parse_ytd_binary_detailed(name, data);
    let provenance = Provenance::file(name, data.len());
    if detailed.textures.is_empty() {
        return DeepParse {
            status: SupportStatus::HeaderOnly,
            resource: ParsedResource::Undecoded { label: name.to_string() },
            provenance,
            diagnostics: detailed.diagnostics,
        };
    }
    let mut diagnostics = detailed.diagnostics;
    diagnostics.push(Diagnostic::new(
        "ytd_binary_decoded",
        format!(
            "binary YTD v{} decoded: {} textures, system {} + graphics {} bytes; pixel references proven in-bounds, orientation vs CodeWalker ground truth unverified",
            detailed.version,
            detailed.textures.len(),
            detailed.system_bytes,
            detailed.graphics_bytes
        ),
    ));
    DeepParse {
        status: SupportStatus::PartiallySupported,
        resource: ParsedResource::TextureDictionary {
            textures: detailed.textures.iter().map(|t| t.to_texture_info()).collect(),
        },
        provenance,
        diagnostics,
    }
}
