//! RenderWare TXD (Texture Dictionary) decoder.
//!
//! Layout verified against real `gta3.img` TXDs (see `probe_*` tests):
//! - root chunk 0x16 (TextureDictionary), child 0x15 (TextureNative)
//! - TextureNative: struct 0x01 (>=92 bytes header), name in a 0x02 string
//!   chunk, raster in a 0x15 chunk containing 0x01 struct + pixel data
//! - raster struct: name[32] @8, mask[32] @40, rasterFormat @72, d3dFormat @76,
//!   width u16 @80, height u16 @82, depth @84, levels @85, rasterType @86,
//!   compression @87, dataSize @88, pixels @92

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

const MAX_TEXTURES: usize = 8192;
const MAX_DIMENSION: u32 = 8192;
const MAX_PIXEL_BYTES: usize = 64 * 1024 * 1024;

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
    pub pixels_offset: usize,
    pub pixels_len: usize,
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

    // Pixel data follows the 92-byte header inside the same struct chunk.
    let header_len = 92usize;
    let pixels_offset = struct_chunk.data_start + header_len;
    let available = struct_chunk.data_end.saturating_sub(pixels_offset);
    let pixels_len = (data_size as usize).min(available);
    if pixels_len == 0 {
        return Err(AppError::Format(format!(
            "raster '{name}' has no pixel data (declared {data_size}, available {available})"
        )));
    }
    if pixels_len > MAX_PIXEL_BYTES {
        return Err(AppError::Format(format!(
            "raster '{name}' pixel block of {pixels_len} bytes exceeds limit"
        )));
    }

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
                                (((8 - aidx as u16) * a0 + (aidx as u16 - 1) * a1) / 7) as u16
                            } else {
                                (((6 - aidx as u16) * a0 + (aidx as u16 - 1) * a1) / 5) as u16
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

/// Returns a human-readable status for a raster format.
pub fn format_status(raster: &Raster) -> &'static str {
    match raster.d3d_format {
        D3DFMT_A8R8G8B8 => "A8R8G8B8",
        D3DFMT_X8R8G8B8 => "X8R8G8B8",
        D3DFMT_DXT1 => "DXT1",
        D3DFMT_DXT3 => "DXT3",
        D3DFMT_DXT5 => "DXT5",
        _ => "unsupported",
    }
}
