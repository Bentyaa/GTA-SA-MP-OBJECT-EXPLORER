//! Generic RenderWare 3.6 chunk reader with strict bounds validation.
//!
//! Header layout (12 bytes): u32 type, u32 size, u32 version.
//!
//! Convention note: the `size` field in the GTA SA assets inspected here is the
//! payload length (the 12-byte header is not included). This was verified by
//! walking real DFF/TXD chunks until they align exactly with the next sibling
//! chunk. `ChunkMode` allows callers to test both conventions so a corpus can
//! be validated rather than assumed.

use crate::error::{AppError, AppResult};

pub const HEADER_LEN: usize = 12;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChunkMode {
    /// `size` counts payload bytes only (observed in GTA SA assets).
    PayloadOnly,
    /// `size` counts the 12-byte header plus payload (classic RW docs).
    IncludeHeader,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Chunk {
    pub kind: u32,
    pub size: u32,
    pub version: u32,
    pub start: usize,
    pub data_start: usize,
    pub data_end: usize,
}

impl Chunk {
    pub fn data<'a>(&self, buf: &'a [u8]) -> &'a [u8] {
        &buf[self.data_start..self.data_end]
    }

    pub fn data_len(&self) -> usize {
        self.data_end - self.data_start
    }
}

/// Reads a chunk header at `pos` and validates its declared size against the
/// buffer using the selected size convention.
pub fn read_chunk(buf: &[u8], pos: usize, mode: ChunkMode) -> AppResult<Chunk> {
    if pos + HEADER_LEN > buf.len() {
        return Err(AppError::Format(format!(
            "chunk header at {pos} exceeds buffer of {} bytes",
            buf.len()
        )));
    }
    let kind = u32::from_le_bytes([buf[pos], buf[pos + 1], buf[pos + 2], buf[pos + 3]]);
    let size = u32::from_le_bytes([buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]]);
    let version = u32::from_le_bytes([buf[pos + 8], buf[pos + 9], buf[pos + 10], buf[pos + 11]]);

    let total = match mode {
        ChunkMode::PayloadOnly => HEADER_LEN + size as usize,
        ChunkMode::IncludeHeader => {
            if (size as usize) < HEADER_LEN {
                return Err(AppError::Format(format!(
                    "chunk 0x{kind:02X} at {pos} declares size {size}, smaller than the 12-byte header"
                )));
            }
            size as usize
        }
    };
    let end = pos
        .checked_add(total)
        .ok_or_else(|| AppError::Format(format!("chunk 0x{kind:02X} at {pos} size overflows usize")))?;
    if end > buf.len() {
        return Err(AppError::Format(format!(
            "chunk 0x{kind:02X} at {pos} ends at {end}, past buffer of {} bytes",
            buf.len()
        )));
    }

    Ok(Chunk {
        kind,
        size,
        version,
        start: pos,
        data_start: pos + HEADER_LEN,
        data_end: end,
    })
}

/// Reads all direct children of a chunk. A child that overruns the parent
/// payload is treated as corrupt.
/// Cap on direct children per chunk (P11-1): a malformed size field must
/// not turn into an unbounded allocation or walk.
pub const MAX_CHILDREN: usize = 100_000;

pub fn read_children(buf: &[u8], parent: &Chunk, mode: ChunkMode) -> AppResult<Vec<Chunk>> {
    let mut out = Vec::new();
    let mut pos = parent.data_start;
    while pos < parent.data_end {
        if out.len() >= MAX_CHILDREN {
            return Err(AppError::Format(format!(
                "chunk 0x{:02X} declares more than {MAX_CHILDREN} children",
                parent.kind
            )));
        }
        let child = read_chunk(buf, pos, mode)?;
        if child.data_end > parent.data_end {
            return Err(AppError::Format(format!(
                "child chunk 0x{:02X} at {pos} overruns parent 0x{:02X} (ends {}, parent ends {})",
                child.kind, parent.kind, child.data_end, parent.data_end
            )));
        }
        pos = child.data_end;
        out.push(child);
    }
    Ok(out)
}

pub fn first_child(buf: &[u8], parent: &Chunk, kind: u32, mode: ChunkMode) -> AppResult<Option<Chunk>> {
    for child in read_children(buf, parent, mode)? {
        if child.kind == kind {
            return Ok(Some(child));
        }
    }
    Ok(None)
}

/// Walks a single chunk tree rooted at `start` and validates that every child
/// fits inside its parent. Trailing padding after the root chunk (IMG payloads
/// are sector-padded to 2048 bytes) is ignored.
pub fn validate_tree(buf: &[u8], start: usize, mode: ChunkMode, depth: usize) -> Result<usize, String> {
    let root = read_chunk(buf, start, mode).map_err(|e| e.to_string())?;
    let mut count = 1usize;
    let is_container = matches!(
        root.kind,
        0x10 | 0x0F | 0x14 | 0x15 | 0x16 | 0x1A | 0x09 | 0x08 | 0x07 | 0x0E
    );
    if is_container && depth < 4 {
        let mut pos = root.data_start;
        while pos < root.data_end {
            let child = read_chunk(buf, pos, mode).map_err(|e| e.to_string())?;
            if child.data_end > root.data_end {
                return Err(format!(
                    "child 0x{:02X} at {pos} overruns parent 0x{:02X}",
                    child.kind, root.kind
                ));
            }
            count += validate_tree(buf, pos, mode, depth + 1)?;
            pos = child.data_end;
        }
    }
    Ok(count)
}

/// Recursively prints a chunk tree for diagnostics.
pub fn dump_tree(buf: &[u8], start: usize, depth: usize, mode: ChunkMode, out: &mut String) {
    let mut pos = start;
    while pos + HEADER_LEN <= buf.len() {
        let Ok(chunk) = read_chunk(buf, pos, mode) else {
            out.push_str(&format!("{}<invalid chunk at {pos}>\n", "  ".repeat(depth)));
            return;
        };
        out.push_str(&format!(
            "{}0x{:02X} size={} version=0x{:08X}\n",
            "  ".repeat(depth),
            chunk.kind,
            chunk.size,
            chunk.version
        ));
        let is_container = matches!(
            chunk.kind,
            0x10 | 0x0F | 0x14 | 0x15 | 0x16 | 0x1A | 0x09 | 0x08 | 0x07 | 0x0E
        );
        if is_container && depth < 5 {
            dump_tree(&buf[chunk.data_start..chunk.data_end], 0, depth + 1, mode, out);
        }
        pos = chunk.data_end;
    }
}

/// Bounds-checked primitive reader over a byte slice.
pub struct Cursor<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Cursor<'a> {
    pub fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    pub fn at(buf: &'a [u8], pos: usize) -> Self {
        Self { buf, pos }
    }

    pub fn position(&self) -> usize {
        self.pos
    }

    pub fn remaining(&self) -> usize {
        self.buf.len().saturating_sub(self.pos)
    }

    pub fn take(&mut self, n: usize) -> AppResult<&'a [u8]> {
        if n > self.remaining() {
            return Err(AppError::Format(format!(
                "read of {n} bytes at offset {} exceeds buffer of {} bytes",
                self.pos,
                self.buf.len()
            )));
        }
        let slice = &self.buf[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }

    pub fn skip(&mut self, n: usize) -> AppResult<()> {
        self.take(n).map(|_| ())
    }

    pub fn u8(&mut self) -> AppResult<u8> {
        Ok(self.take(1)?[0])
    }

    pub fn u16(&mut self) -> AppResult<u16> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    pub fn u32(&mut self) -> AppResult<u32> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn i32(&mut self) -> AppResult<i32> {
        let b = self.take(4)?;
        Ok(i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn f32(&mut self) -> AppResult<f32> {
        let b = self.take(4)?;
        Ok(f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn vec3(&mut self) -> AppResult<[f32; 3]> {
        Ok([self.f32()?, self.f32()?, self.f32()?])
    }

    pub fn vec2(&mut self) -> AppResult<[f32; 2]> {
        Ok([self.f32()?, self.f32()?])
    }

    pub fn fixed_string(&mut self, n: usize) -> AppResult<String> {
        let raw = self.take(n)?;
        let end = raw.iter().position(|b| *b == 0).unwrap_or(raw.len());
        Ok(raw[..end].iter().map(|b| *b as char).collect())
    }
}
