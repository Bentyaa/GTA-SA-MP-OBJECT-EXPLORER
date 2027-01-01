//! RenderWare TXD (Texture Dictionary) decoder.
//!
//! Layout verified against real `gta3.img` TXDs (see `probe_*` tests):
//! - root chunk 0x16 (TextureDictionary), child 0x15 (TextureNative)
//! - TextureNative: struct 0x01 (>=92 bytes header), name in a 0x02 string
//!   chunk, raster in a 0x15 chunk containing 0x01 struct + pixel data
//! - raster struct: name[32] @8, mask[32] @40, rasterFormat @72, d3dFormat @76,
//!   width u16 @80, height u16 @82, depth @84, levels @85, rasterType @86,
//!   compression @87; the 88-byte header is followed by one
//!   `[u32 dataSize][pixels]` block per mip level (level 0 first, each
//!   next level ceil(dim/2) per axis, min 1), so the u32 @88 is the
//!   level-0 size and level-0 pixels start @92. Layout per GTAMods
//!   "Texture Native Struct" (raster data repeated per mipmap) and
//!   consistent with the single-level files this reader already read.

use crate::assets::chunk::{read_children, Chunk, ChunkMode, Cursor};
use crate::error::{AppError, AppResult};

pub const MODE: ChunkMode = ChunkMode::PayloadOnly;

const CHUNK_STRUCT: u32 = 0x01;
const CHUNK_STRING: u32 = 0x02;
const CHUNK_TEXTURE_NATIVE: u32 = 0x15;
const CHUNK_TEXDICT: u32 = 0x16;

/// D3D9 format codes observed in San Andreas TXDs.
pub const D3DFMT_A8R8G8B8: u32 = 0x15;
pub const D3DFMT_X8R8G8B8: u32 = 0x16;
pub const D3DFMT_DXT1: u32 = 0x3154_5844; // "DXT1"
pub const D3DFMT_DXT3: u32 = 0x3354_5844; // "DXT3"
pub const D3DFMT_DXT5: u32 = 0x3554_5844; // "DXT5"
pub const D3DFMT_R5G6B5: u32 = 0x17;
pub const D3DFMT_X1R5G5B5: u32 = 0x18;
pub const D3DFMT_A1R5G5B5: u32 = 0x19;
pub const D3DFMT_A4R4G4B4: u32 = 0x1A;
pub const D3DFMT_A8: u32 = 0x1C;

const MAX_TEXTURES: usize = 8192;
const MAX_DIMENSION: u32 = 8192;
const MAX_PIXEL_BYTES: usize = 64 * 1024 * 1024;

/// One mip level's pixel block inside the TXD buffer.
#[derive(Debug, Clone, PartialEq)]
pub struct MipLevel {
    pub width: u32,
    pub height: u32,
    /// Absolute offset of this level's pixels in the TXD buffer.
    pub offset: usize,
    /// Declared (and bounds-verified) pixel byte count for this level.
    pub len: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Raster {
    pub name: String,
    pub mask_name: String,
    pub raster_format: u32,
    pub d3d_format: u32,
    pub width: u32,
    pub height: u32,
    pub depth: u8,
    pub levels: u8,
    pub raster_type: u8,
    pub compression: u8,
    pub data_size: u32,
    /// Level-0 pixel offset/length (kept for existing callers).
    pub pixels_offset: usize,
    pub pixels_len: usize,
    /// Every mip level, level 0 first. Empty only for synthetic
    /// rasters built by hand for `decode_rgba8`; `parse` always
    /// fills it (palette rasters keep the legacy single entry).
    pub mip_levels: Vec<MipLevel>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Texture {
    pub name: String,
    pub mask_name: String,
    pub rasters: Vec<Raster>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Txd {
    pub version: u32,
    pub textures: Vec<Texture>,
    pub warnings: Vec<String>,
}

fn decode_name(bytes: &[u8]) -> String {
    let end = bytes.iter().position(|b| *b == 0).unwrap_or(bytes.len());
    bytes[..end].iter().map(|b| *b as char).collect()
}

/// Parses the 0x01 struct chunk of a TextureNative (header + pixel bytes).
fn parse_raster(buf: &[u8], chunk: &Chunk) -> AppResult<Raster> {
    let struct_chunk = chunk;
    let d = struct_chunk.data(buf);
    if d.len() < 92 {
        return Err(AppError::Format(format!(
            "raster struct is {} bytes, expected at least 92",
            d.len()
        )));
    }
    let mut cur = Cursor::new(d);
    let _platform = cur.u32()?;
    let _flags = cur.u32()?;
    let name = decode_name(cur.take(32)?);
    let mask_name = decode_name(cur.take(32)?);
    let raster_format = cur.u32()?;
    let d3d_format = cur.u32()?;
    let width = cur.u16()? as u32;
    let height = cur.u16()? as u32;
    let depth = cur.u8()?;
    let levels = cur.u8()?;
    let raster_type = cur.u8()?;
    let compression = cur.u8()?;
    let data_size = cur.u32()?;

    if width == 0 || height == 0 || width > MAX_DIMENSION || height > MAX_DIMENSION {
        return Err(AppError::Format(format!(
            "raster '{name}' has invalid dimensions {width}x{height}"
        )));
    }

    // Pixel blocks follow the 88-byte header inside the same struct
    // chunk: [u32 size][pixels] repeated `levels` times. The u32 at
    // @88 (already read as `data_size`) is the level-0 block size.
    if levels > 16 {
        return Err(AppError::Format(format!(
            "raster '{name}' declares {levels} mip levels, expected at most 16"
        )));
    }
    let palette = raster_format & 0x6000 != 0; // FORMAT_EXT_PAL8/PAL4
    let mut mip_levels: Vec<MipLevel> = Vec::new();
    if palette {
        // Legacy path: a palette precedes the level blocks and this
        // reader has never decoded palette rasters; keep the old
        // single-block interpretation instead of inventing offsets.
        let pixels_offset = struct_chunk.data_start + 92;
        let available = struct_chunk.data_end.saturating_sub(pixels_offset);
        let pixels_len = (data_size as usize).min(available);
        if pixels_len == 0 {
            return Err(AppError::Format(format!(
                "raster '{name}' has no pixel data (declared {data_size}, available {available})"
            )));
        }
        mip_levels.push(MipLevel { width, height, offset: pixels_offset, len: pixels_len });
    } else {
        // levels == 0 is treated as 1 for tolerance with old writers.
        let count = (levels.max(1)) as usize;
        let mut pos = struct_chunk.data_start + 88;
        let (mut lw, mut lh) = (width, height);
        let mut total = 0usize;
        for level in 0..count {
            if pos + 4 > struct_chunk.data_end {
                return Err(AppError::Format(format!(
                    "raster '{name}' mip level {level} size field runs past struct chunk"
                )));
            }
            let declared = u32::from_le_bytes([buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]]) as usize;
            let offset = pos + 4;
            if declared == 0 || offset + declared > struct_chunk.data_end {
                return Err(AppError::Format(format!(
                    "raster '{name}' mip level {level} declares {declared} bytes, {} available in struct chunk",
                    struct_chunk.data_end.saturating_sub(offset)
                )));
            }
            if let Some(expected) = level_bytes(d3d_format, lw, lh) {
                if declared != expected {
                    return Err(AppError::Format(format!(
                        "raster '{name}' mip level {level} ({lw}x{lh}) declares {declared} bytes, expected {expected} for its format"
                    )));
                }
            }
            total += declared;
            if total > MAX_PIXEL_BYTES {
                return Err(AppError::Format(format!(
                    "raster '{name}' mip chain of {total} bytes exceeds limit"
                )));
            }
            mip_levels.push(MipLevel { width: lw, height: lh, offset, len: declared });
            pos = offset + declared;
            // Engine derives mip dims by floor halving; ceil
            // halving (our old NPOT writer) mismatched level sizes
            // and crashed the SA client loading the TXD.
            lw = (lw / 2).max(1);
            lh = (lh / 2).max(1);
        }
    }
    let pixels_offset = mip_levels[0].offset;
    let pixels_len = mip_levels[0].len;

    Ok(Raster {
        name,
        mask_name,
        raster_format,
        d3d_format,
        width,
        height,
        depth,
        levels,
        raster_type,
        compression,
        data_size,
        pixels_offset,
        pixels_len,
        mip_levels,
    })
}

fn parse_texture_native(buf: &[u8], chunk: &Chunk) -> AppResult<Texture> {
    let kids = read_children(buf, chunk, MODE)?;
    let mut name = String::new();
    let mut mask_name = String::new();
    let mut rasters = Vec::new();

    for k in &kids {
        match k.kind {
            CHUNK_STRUCT => {
                // TextureNative may contain a small 4-byte struct first and the
                // raster struct (>=92 bytes) later; only the latter is a raster.
                if k.data_len() < 92 {
                    continue;
                }
                let raster = parse_raster(buf, k)?;
                if name.is_empty() {
                    name = raster.name.clone();
                }
                if mask_name.is_empty() {
                    mask_name = raster.mask_name.clone();
                }
                rasters.push(raster);
            }
            CHUNK_STRING | 0x03 => {
                // Optional string chunks (older TXDs) may carry the name.
                let d = k.data(buf);
                let names: Vec<String> = d
                    .split(|b| *b == 0)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.iter().map(|b| *b as char).collect())
                    .collect();
                for n in names {
                    if name.is_empty() {
                        name = n;
                    } else if mask_name.is_empty() {
                        mask_name = n;
                    }
                }
            }
            _ => {}
        }
    }

    Ok(Texture {
        name,
        mask_name,
        rasters,
    })
}

/// Parses a complete TXD from an in-memory payload.
pub fn parse(buf: &[u8]) -> AppResult<Txd> {
    let root = crate::assets::chunk::read_chunk(buf, 0, MODE)?;
    if root.kind != CHUNK_TEXDICT {
        return Err(AppError::Format(format!(
            "TXD root chunk is 0x{:02X}, expected 0x16 (TextureDictionary)",
            root.kind
        )));
    }
    let kids = read_children(buf, &root, MODE)?;
    let mut warnings = Vec::new();
    let mut textures = Vec::new();

    for k in kids.iter().filter(|k| k.kind == CHUNK_TEXTURE_NATIVE) {
        if textures.len() >= MAX_TEXTURES {
            warnings.push(format!("texture count exceeded {MAX_TEXTURES}; truncated"));
            break;
        }
        match parse_texture_native(buf, k) {
            Ok(tex) => textures.push(tex),
            Err(err) => warnings.push(format!("skipped texture: {err}")),
        }
    }

    Ok(Txd {
        version: root.version,
        textures,
        warnings,
    })
}

/// Decodes RGBA8 pixels from a raster's raw bytes.
///
/// Supported: uncompressed A8R8G8B8/X8R8G8B8 (32-bit) and DXT1/DXT3/DXT5.
/// Returns `Ok(None)` for formats that are recognised but not supported, so the
/// caller can report `unsupported` instead of inventing pixels.
pub fn decode_rgba8(raster: &Raster, raw: &[u8]) -> AppResult<Option<Vec<u8>>> {
    let w = raster.width as usize;
    let h = raster.height as usize;
    let expected = w * h * 4;

    match raster.d3d_format {
        D3DFMT_A8R8G8B8 | D3DFMT_X8R8G8B8 => {
            if raw.len() < w * h * 4 {
                return Err(AppError::Format(format!(
                    "uncompressed raster '{}' is {} bytes, expected {}",
                    raster.name,
                    raw.len(),
                    w * h * 4
                )));
            }
            let mut out = vec![0u8; expected];
            for i in 0..w * h {
                // Stored BGRA -> RGBA.
                out[i * 4] = raw[i * 4 + 2];
                out[i * 4 + 1] = raw[i * 4 + 1];
                out[i * 4 + 2] = raw[i * 4];
                out[i * 4 + 3] = if raster.d3d_format == D3DFMT_X8R8G8B8 {
                    255
                } else {
                    raw[i * 4 + 3]
                };
            }
            Ok(Some(out))
        }
        D3DFMT_R5G6B5 | D3DFMT_X1R5G5B5 | D3DFMT_A1R5G5B5 | D3DFMT_A4R4G4B4 => {
            Ok(Some(decode_16bit(raster, raw, w, h)?))
        }
        D3DFMT_A8 => {
            if raw.len() < w * h {
                return Err(AppError::Format(format!(
                    "A8 raster '{}' is {} bytes, expected {}",
                    raster.name,
                    raw.len(),
                    w * h
                )));
            }
            let mut out = vec![0u8; expected];
            for i in 0..w * h {
                out[i * 4] = 255;
                out[i * 4 + 1] = 255;
                out[i * 4 + 2] = 255;
                out[i * 4 + 3] = raw[i];
            }
            Ok(Some(out))
        }
        D3DFMT_DXT1 => Ok(Some(decode_dxt1(raw, w, h)?)),
        D3DFMT_DXT3 => Ok(Some(decode_dxt3(raw, w, h)?)),
        D3DFMT_DXT5 => Ok(Some(decode_dxt5(raw, w, h)?)),
        _ => Ok(None),
    }
}

fn ensure_blocks(raw: &[u8], w: usize, h: usize, block_bytes: usize) -> AppResult<()> {
    let bw = (w + 3) / 4;
    let bh = (h + 3) / 4;
    let need = bw * bh * block_bytes;
    if raw.len() < need {
        return Err(AppError::Format(format!(
            "compressed block data is {} bytes, expected {need} for {w}x{h}",
            raw.len()
        )));
    }
    Ok(())
}

fn rgb565(c: u16) -> [u8; 3] {
    let r = ((c >> 11) & 0x1f) as u32;
    let g = ((c >> 5) & 0x3f) as u32;
    let b = (c & 0x1f) as u32;
    [
        ((r * 255 + 15) / 31) as u8,
        ((g * 255 + 31) / 63) as u8,
        ((b * 255 + 15) / 31) as u8,
    ]
}

fn color_quad(c0: u16, c1: u16, dxt1: bool) -> ([[u8; 4]; 4], bool) {
    let p0 = rgb565(c0);
    let p1 = rgb565(c1);
    let mut palette = [[0u8; 4]; 4];
    palette[0] = [p0[0], p0[1], p0[2], 255];
    palette[1] = [p1[0], p1[1], p1[2], 255];
    if c0 > c1 || !dxt1 {
        palette[2] = [
            ((p0[0] as u16 * 2 + p1[0] as u16) / 3) as u8,
            ((p0[1] as u16 * 2 + p1[1] as u16) / 3) as u8,
            ((p0[2] as u16 * 2 + p1[2] as u16) / 3) as u8,
            255,
        ];
        palette[3] = [
            ((p0[0] as u16 + p1[0] as u16 * 2) / 3) as u8,
            ((p0[1] as u16 + p1[1] as u16 * 2) / 3) as u8,
            ((p0[2] as u16 + p1[2] as u16 * 2) / 3) as u8,
            255,
        ];
        (palette, false)
    } else {
        palette[2] = [
            ((p0[0] as u16 + p1[0] as u16) / 2) as u8,
            ((p0[1] as u16 + p1[1] as u16) / 2) as u8,
            ((p0[2] as u16 + p1[2] as u16) / 2) as u8,
            255,
        ];
        palette[3] = [0, 0, 0, 0];
        (palette, true)
    }
}

fn write_block(out: &mut [u8], w: usize, h: usize, bx: usize, by: usize, palette: &[[u8; 4]; 4], bits: u32) {
    for py in 0..4 {
        let y = by * 4 + py;
        if y >= h {
            break;
        }
        for px in 0..4 {
            let x = bx * 4 + px;
            if x >= w {
                break;
            }
            let idx = ((bits >> (2 * (py * 4 + px))) & 0x3) as usize;
            let c = palette[idx];
            let off = (y * w + x) * 4;
            out[off..off + 4].copy_from_slice(&c);
        }
    }
}

fn decode_dxt1(raw: &[u8], w: usize, h: usize) -> AppResult<Vec<u8>> {
    ensure_blocks(raw, w, h, 8)?;
    let bw = (w + 3) / 4;
    let bh = (h + 3) / 4;
    let mut out = vec![0u8; w * h * 4];
    let mut off = 0usize;
    for by in 0..bh {
        for bx in 0..bw {
            let c0 = u16::from_le_bytes([raw[off], raw[off + 1]]);
            let c1 = u16::from_le_bytes([raw[off + 2], raw[off + 3]]);
            let bits = u32::from_le_bytes([raw[off + 4], raw[off + 5], raw[off + 6], raw[off + 7]]);
            let (palette, _) = color_quad(c0, c1, true);
            write_block(&mut out, w, h, bx, by, &palette, bits);
            off += 8;
        }
    }
    Ok(out)
}

fn decode_dxt3(raw: &[u8], w: usize, h: usize) -> AppResult<Vec<u8>> {
    ensure_blocks(raw, w, h, 16)?;
    let bw = (w + 3) / 4;
    let bh = (h + 3) / 4;
    let mut out = vec![0u8; w * h * 4];
    let mut off = 0usize;
    for by in 0..bh {
        for bx in 0..bw {
            let alpha_bits = u64::from_le_bytes([
                raw[off], raw[off + 1], raw[off + 2], raw[off + 3],
                raw[off + 4], raw[off + 5], raw[off + 6], raw[off + 7],
            ]);
            let c0 = u16::from_le_bytes([raw[off + 8], raw[off + 9]]);
            let c1 = u16::from_le_bytes([raw[off + 10], raw[off + 11]]);
            let bits = u32::from_le_bytes([raw[off + 12], raw[off + 13], raw[off + 14], raw[off + 15]]);
            let (mut palette, _) = color_quad(c0, c1, false);
            for py in 0..4 {
                let y = by * 4 + py;
                if y >= h {
                    break;
                }
                for px in 0..4 {
                    let x = bx * 4 + px;
                    if x >= w {
                        break;
                    }
                    let idx = ((bits >> (2 * (py * 4 + px))) & 0x3) as usize;
                    let a = ((alpha_bits >> (4 * (py * 4 + px))) & 0xf) as u16;
                    palette[idx][3] = (a * 17) as u8;
                    let c = palette[idx];
                    let o = (y * w + x) * 4;
                    out[o..o + 4].copy_from_slice(&c);
                    palette[idx][3] = 255;
                }
            }
            off += 16;
        }
    }
    Ok(out)
}

fn decode_dxt5(raw: &[u8], w: usize, h: usize) -> AppResult<Vec<u8>> {
    ensure_blocks(raw, w, h, 16)?;
    let bw = (w + 3) / 4;
    let bh = (h + 3) / 4;
    let mut out = vec![0u8; w * h * 4];
    let mut off = 0usize;
    for by in 0..bh {
        for bx in 0..bw {
            let a0 = raw[off] as u16;
            let a1 = raw[off + 1] as u16;
            let alpha_bits = u64::from_le_bytes([
                raw[off + 2], raw[off + 3], raw[off + 4], raw[off + 5], raw[off + 6], raw[off + 7], raw[off + 8], raw[off + 9],
            ]) & 0xFFFF_FFFF_FFFF;
            let c0 = u16::from_le_bytes([raw[off + 8], raw[off + 9]]);
            let c1 = u16::from_le_bytes([raw[off + 10], raw[off + 11]]);
            let bits = u32::from_le_bytes([raw[off + 12], raw[off + 13], raw[off + 14], raw[off + 15]]);
            let (mut palette, _) = color_quad(c0, c1, false);
            for py in 0..4 {
                let y = by * 4 + py;
                if y >= h {
                    break;
                }
                for px in 0..4 {
                    let x = bx * 4 + px;
                    if x >= w {
                        break;
                    }
                    let idx = ((bits >> (2 * (py * 4 + px))) & 0x3) as usize;
                    let aidx = ((alpha_bits >> (3 * (py * 4 + px))) & 0x7) as usize;
                    let a = match aidx {
                        0 => a0,
                        1 => a1,
                        _ => {
                            if a0 > a1 {
                                ((8 - aidx as u16) * a0 + (aidx as u16 - 1) * a1) / 7
                            } else if aidx == 6 {
                                0
                            } else if aidx == 7 {
                                255
                            } else {
                                ((6 - aidx as u16) * a0 + (aidx as u16 - 1) * a1) / 5
                            }
                        }
                    };
                    palette[idx][3] = a as u8;
                    let c = palette[idx];
                    let o = (y * w + x) * 4;
                    out[o..o + 4].copy_from_slice(&c);
                    palette[idx][3] = 255;
                }
            }
            off += 16;
        }
    }
    Ok(out)
}


fn expand5(v: u16) -> u8 { ((v * 255 + 15) / 31) as u8 }
fn expand6(v: u16) -> u8 { ((v * 255 + 31) / 63) as u8 }
fn expand4(v: u16) -> u8 { (v * 17) as u8 }

fn decode_16bit(raster: &Raster, raw: &[u8], w: usize, h: usize) -> AppResult<Vec<u8>> {
    if raw.len() < w * h * 2 {
        return Err(AppError::Format(format!(
            "16-bit raster '{}' is {} bytes, expected {}",
            raster.name,
            raw.len(),
            w * h * 2
        )));
    }
    let mut out = vec![0u8; w * h * 4];
    for i in 0..w * h {
        let v = u16::from_le_bytes([raw[i * 2], raw[i * 2 + 1]]);
        let px = match raster.d3d_format {
            D3DFMT_R5G6B5 => [expand5(v >> 11), expand6((v >> 5) & 0x3f), expand5(v & 0x1f), 255],
            D3DFMT_X1R5G5B5 => [expand5((v >> 10) & 0x1f), expand5((v >> 5) & 0x1f), expand5(v & 0x1f), 255],
            D3DFMT_A1R5G5B5 => [
                expand5((v >> 10) & 0x1f),
                expand5((v >> 5) & 0x1f),
                expand5(v & 0x1f),
                if v & 0x8000 != 0 { 255 } else { 0 },
            ],
            _ => [
                expand4((v >> 8) & 0xf),
                expand4((v >> 4) & 0xf),
                expand4(v & 0xf),
                expand4(v >> 12),
            ],
        };
        out[i * 4..i * 4 + 4].copy_from_slice(&px);
    }
    Ok(out)
}

/// Bytes one mip level of `width`x`height` occupies, when the format
/// is known. Compressed levels pad each axis up to whole 4x4 blocks.
pub fn level_bytes(d3d_format: u32, width: u32, height: u32) -> Option<usize> {
    let (w, h) = (width as usize, height as usize);
    match d3d_format {
        D3DFMT_A8R8G8B8 | D3DFMT_X8R8G8B8 => Some(w * h * 4),
        D3DFMT_R5G6B5 | D3DFMT_X1R5G5B5 | D3DFMT_A1R5G5B5 | D3DFMT_A4R4G4B4 => Some(w * h * 2),
        D3DFMT_A8 => Some(w * h),
        D3DFMT_DXT1 => Some(((w + 3) / 4) * ((h + 3) / 4) * 8),
        D3DFMT_DXT3 | D3DFMT_DXT5 => Some(((w + 3) / 4) * ((h + 3) / 4) * 16),
        _ => None,
    }
}

/// Bytes the base mip level (level 0) occupies, when the format is known.
pub fn level0_bytes(raster: &Raster) -> Option<usize> {
    level_bytes(raster.d3d_format, raster.width, raster.height)
}

/// Decodes one mip level of a parsed raster to RGBA8. `buf` is the
/// whole TXD buffer the raster was parsed from.
pub fn decode_mip_rgba8(raster: &Raster, buf: &[u8], level: usize) -> AppResult<Option<Vec<u8>>> {
    let mip = raster.mip_levels.get(level).ok_or_else(|| {
        AppError::Format(format!(
            "raster '{}' has {} mip levels, level {level} requested",
            raster.name,
            raster.mip_levels.len()
        ))
    })?;
    let raw = buf.get(mip.offset..mip.offset + mip.len).ok_or_else(|| {
        AppError::Format(format!("raster '{}' mip level {level} outside buffer", raster.name))
    })?;
    let mut view = raster.clone();
    view.width = mip.width;
    view.height = mip.height;
    decode_rgba8(&view, raw)
}

/// Whether the format can carry per-pixel alpha (hint only; decoded
/// pixels are the authority for a given texture).
pub fn format_has_alpha(raster: &Raster) -> bool {
    matches!(
        raster.d3d_format,
        D3DFMT_A8R8G8B8 | D3DFMT_DXT1 | D3DFMT_DXT3 | D3DFMT_DXT5
            | D3DFMT_A1R5G5B5 | D3DFMT_A4R4G4B4 | D3DFMT_A8
    )
}

/// Composes a RenderWare mask texture into a diffuse texture's alpha:
/// `alpha = min(diffuse_alpha, mask_value)`, where mask_value is the
/// mask's alpha when it varies, otherwise its luminance (the GTA SA
/// convention for grayscale masks). Dimensions must match exactly;
/// a mismatch is an error, never a silent resize.
pub fn compose_mask_alpha(
    rgba: &mut [u8],
    width: u32,
    height: u32,
    mask_rgba: &[u8],
    mask_width: u32,
    mask_height: u32,
) -> AppResult<()> {
    if width != mask_width || height != mask_height {
        return Err(AppError::Format(format!(
            "mask {mask_width}x{mask_height} does not match texture {width}x{height}"
        )));
    }
    let count = width as usize * height as usize;
    if rgba.len() < count * 4 || mask_rgba.len() < count * 4 {
        return Err(AppError::Format("mask compose buffer too small".to_string()));
    }
    let mask_alpha_varies = (0..count).any(|i| mask_rgba[i * 4 + 3] != 255);
    for i in 0..count {
        let m = if mask_alpha_varies {
            mask_rgba[i * 4 + 3]
        } else {
            let (r, g, b) = (
                mask_rgba[i * 4] as u32,
                mask_rgba[i * 4 + 1] as u32,
                mask_rgba[i * 4 + 2] as u32,
            );
            ((r * 299 + g * 587 + b * 114) / 1000) as u8
        };
        rgba[i * 4 + 3] = rgba[i * 4 + 3].min(m);
    }
    Ok(())
}

/// Returns a human-readable status for a raster format.
pub fn format_status(raster: &Raster) -> &'static str {
    match raster.d3d_format {
        D3DFMT_A8R8G8B8 => "A8R8G8B8",
        D3DFMT_X8R8G8B8 => "X8R8G8B8",
        D3DFMT_DXT1 => "DXT1",
        D3DFMT_DXT3 => "DXT3",
        D3DFMT_DXT5 => "DXT5",
        D3DFMT_R5G6B5 => "R5G6B5",
        D3DFMT_X1R5G5B5 => "X1R5G5B5",
        D3DFMT_A1R5G5B5 => "A1R5G5B5",
        D3DFMT_A4R4G4B4 => "A4R4G4B4",
        D3DFMT_A8 => "A8",
        _ => "unsupported",
    }
}
