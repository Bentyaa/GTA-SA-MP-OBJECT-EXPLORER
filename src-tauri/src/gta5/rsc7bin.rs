//! Binary RSC7 decoder foundation (Phase 18 stage 1).
//!
//! Proven against the real bengkel_free2 corpus (34/34 RSC7 files,
//! `validation/phase18/probe_rsc7.py` +
//! `validation/phase18/RSC7_BINARY_FORMAT_NOTES.md`):
//!
//! - Segment sizes come from the header flags words:
//!   `size = (512 << (f & 0xF)) * (16*units + rev4((f>>24)&0xF))` with
//!   `units = 16*f[4] + 8*f[5..6] + 4*f[7..10] + 2*f[11..16] +
//!   f[17..23]`. System+graphics equals the inflated size exactly on
//!   every corpus file. Bits 28..31 do not affect the size; their
//!   meaning is unproven and ignored here.
//! - Virtual pointers are u32 values in 8-byte slots (high u32 zero):
//!   top nibble `0x5` = system segment, `0x6` = graphics segment, low
//!   28 bits = byte offset inside that segment. Only trusted at field
//!   positions whose layout is proven (float data elsewhere can look
//!   like pointers), so resolution always checks the expected segment
//!   and bounds.
//! - atArray-style headers are 16 bytes: pointer slot, u16 count,
//!   u16 capacity, padding.
//!
//! Everything here is bounded and panic-free: reads are checked,
//! arrays and strings are capped, and every failure is a
//! [`ParseError`] carrying the field name and offset. No structure is
//! ever fabricated from unproven bytes.

use super::resource::Rsc7Header;
use super::Diagnostic;

/// Largest array element count accepted from a binary header.
pub const MAX_ARRAY_COUNT: u32 = 1_000_000;
/// Largest NUL-terminated string accepted from a segment.
pub const MAX_STRING_BYTES: usize = 512;
/// Largest single byte-range read accepted through the reader.
pub const MAX_READ_BYTES: usize = 256 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Segment {
    System,
    Graphics,
}

impl Segment {
    pub fn label(self) -> &'static str {
        match self {
            Segment::System => "system",
            Segment::Graphics => "graphics",
        }
    }
}

/// A resolved virtual pointer: which segment, and the byte offset in it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VirtualPtr {
    pub segment: Segment,
    pub offset: usize,
}

impl VirtualPtr {
    /// Decode a raw u32 pointer value. `None` for null or for values
    /// whose top nibble is neither system (0x5) nor graphics (0x6).
    pub fn from_raw(raw: u32) -> Option<Self> {
        let segment = match raw >> 28 {
            5 => Segment::System,
            6 => Segment::Graphics,
            _ => return None,
        };
        Some(Self { segment, offset: (raw & 0x0FFF_FFFF) as usize })
    }
}

/// One bounded-parse failure, with the field and offset that caused it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParseError {
    pub code: &'static str,
    pub field: &'static str,
    pub offset: usize,
    pub message: String,
}

impl ParseError {
    pub fn new(code: &'static str, field: &'static str, offset: usize, message: impl Into<String>) -> Self {
        Self { code, field, offset, message: message.into() }
    }
    pub fn to_diagnostic(&self) -> Diagnostic {
        Diagnostic::new(
            self.code,
            format!("{} @0x{:x}: {}", self.field, self.offset, self.message),
        )
    }
}

impl From<ParseError> for Diagnostic {
    fn from(e: ParseError) -> Self {
        e.to_diagnostic()
    }
}

/// Segment size in bytes encoded by one RSC7 flags word. Proven exact
/// on the bengkel corpus; see module docs. Bits 28..31 are ignored
/// (their meaning is unproven, and the formula is exact without them).
pub fn segment_size(flags: u32) -> u64 {
    let low = flags & 0xF;
    let units = 16 * ((flags >> 4) & 1)
        + 8 * ((flags >> 5) & 3)
        + 4 * ((flags >> 7) & 0xF)
        + 2 * ((flags >> 11) & 0x3F)
        + ((flags >> 17) & 0x7F);
    let v = (flags >> 24) & 0xF;
    let rev4 = ((v & 1) << 3) | ((v & 2) << 1) | ((v & 4) >> 1) | ((v & 8) >> 3);
    (512u64 << low) * (16 * units as u64 + rev4 as u64)
}

/// The two inflated segments, borrowed from the payload.
#[derive(Debug, Clone, Copy)]
pub struct Segments<'a> {
    pub system: &'a [u8],
    pub graphics: &'a [u8],
}

impl<'a> Segments<'a> {
    /// Split an inflated payload using the header flags. Fails when
    /// the proven sizes do not add up to the payload length exactly —
    /// the split is never guessed.
    pub fn split(header: &Rsc7Header, payload: &'a [u8]) -> Result<Self, ParseError> {
        let sys = segment_size(header.system_flags);
        let gfx = segment_size(header.graphics_flags);
        if sys + gfx != payload.len() as u64 {
            return Err(ParseError::new(
                "rsc7_segment_size_mismatch",
                "header.flags",
                0,
                format!(
                    "flags encode system {sys} + graphics {gfx} = {} bytes, inflated payload is {} bytes",
                    sys + gfx,
                    payload.len()
                ),
            ));
        }
        let sys = sys as usize;
        Ok(Self { system: &payload[..sys], graphics: &payload[sys..] })
    }

    pub fn bytes(&self, segment: Segment) -> &'a [u8] {
        match segment {
            Segment::System => self.system,
            Segment::Graphics => self.graphics,
        }
    }
}

/// Bounded little-endian reader over the two segments. Every read
/// names its field so diagnostics point at the exact structure.
#[derive(Debug, Clone, Copy)]
pub struct Reader<'a> {
    pub segments: Segments<'a>,
}

impl<'a> Reader<'a> {
    pub fn new(segments: Segments<'a>) -> Self {
        Self { segments }
    }

    pub fn bytes(
        &self,
        segment: Segment,
        offset: usize,
        len: usize,
        field: &'static str,
    ) -> Result<&'a [u8], ParseError> {
        if len > MAX_READ_BYTES {
            return Err(ParseError::new(
                "rsc7_read_too_large",
                field,
                offset,
                format!("read of {len} bytes exceeds cap {MAX_READ_BYTES}"),
            ));
        }
        let data = self.segments.bytes(segment);
        let end = offset.checked_add(len).ok_or_else(|| {
            ParseError::new("rsc7_offset_overflow", field, offset, "offset+len overflows")
        })?;
        data.get(offset..end).ok_or_else(|| {
            ParseError::new(
                "rsc7_out_of_bounds",
                field,
                offset,
                format!(
                    "{} segment is {} bytes, read [{offset}..{end}) is outside",
                    segment.label(),
                    data.len()
                ),
            )
        })
    }

    pub fn u8(&self, segment: Segment, offset: usize, field: &'static str) -> Result<u8, ParseError> {
        Ok(self.bytes(segment, offset, 1, field)?[0])
    }

    pub fn u16(&self, segment: Segment, offset: usize, field: &'static str) -> Result<u16, ParseError> {
        let b = self.bytes(segment, offset, 2, field)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    pub fn u32(&self, segment: Segment, offset: usize, field: &'static str) -> Result<u32, ParseError> {
        let b = self.bytes(segment, offset, 4, field)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    pub fn i32(&self, segment: Segment, offset: usize, field: &'static str) -> Result<i32, ParseError> {
        Ok(self.u32(segment, offset, field)? as i32)
    }

    pub fn f32(&self, segment: Segment, offset: usize, field: &'static str) -> Result<f32, ParseError> {
        Ok(f32::from_bits(self.u32(segment, offset, field)?))
    }

    /// Read a pointer slot (u32 pointer + u32 that must be zero) and
    /// resolve it against the expected segment and its bounds. A null
    /// slot is an error here; callers that allow null check first.
    pub fn ptr(
        &self,
        segment: Segment,
        offset: usize,
        expect: Segment,
        field: &'static str,
    ) -> Result<VirtualPtr, ParseError> {
        let raw = self.u32(segment, offset, field)?;
        let high = self.u32(segment, offset + 4, field)?;
        if high != 0 {
            return Err(ParseError::new(
                "rsc7_pointer_high_nonzero",
                field,
                offset,
                format!("pointer slot high u32 is 0x{high:08x}, expected 0"),
            ));
        }
        self.resolve(raw, expect, field, offset)
    }

    /// Resolve a raw pointer value already read from somewhere,
    /// checking segment tag and that the offset itself is in bounds
    /// (element bounds are checked by the following read).
    pub fn resolve(
        &self,
        raw: u32,
        expect: Segment,
        field: &'static str,
        at_offset: usize,
    ) -> Result<VirtualPtr, ParseError> {
        if raw == 0 {
            return Err(ParseError::new(
                "rsc7_pointer_null",
                field,
                at_offset,
                "null pointer where a structure was expected",
            ));
        }
        let ptr = VirtualPtr::from_raw(raw).ok_or_else(|| {
            ParseError::new(
                "rsc7_pointer_bad_tag",
                field,
                at_offset,
                format!("pointer 0x{raw:08x} top nibble is neither 0x5 (system) nor 0x6 (graphics)"),
            )
        })?;
        if ptr.segment != expect {
            return Err(ParseError::new(
                "rsc7_pointer_wrong_segment",
                field,
                at_offset,
                format!(
                    "pointer 0x{raw:08x} targets {} segment, expected {}",
                    ptr.segment.label(),
                    expect.label()
                ),
            ));
        }
        let size = self.segments.bytes(expect).len();
        if ptr.offset >= size && !(size == 0 && ptr.offset == 0) {
            return Err(ParseError::new(
                "rsc7_pointer_out_of_bounds",
                field,
                at_offset,
                format!(
                    "pointer 0x{raw:08x} offset {} is outside {} segment ({} bytes)",
                    ptr.offset,
                    expect.label(),
                    size
                ),
            ));
        }
        Ok(ptr)
    }

    /// Read a capped NUL-terminated ASCII/UTF-8 string at a resolved
    /// pointer. Unterminated, oversized or non-UTF-8 strings fail.
    pub fn cstring(&self, ptr: VirtualPtr, field: &'static str) -> Result<String, ParseError> {
        let data = self.segments.bytes(ptr.segment);
        let rest = data.get(ptr.offset..).ok_or_else(|| {
            ParseError::new("rsc7_out_of_bounds", field, ptr.offset, "string pointer outside segment")
        })?;
        let window = &rest[..rest.len().min(MAX_STRING_BYTES + 1)];
        let nul = window.iter().position(|&b| b == 0).ok_or_else(|| {
            ParseError::new(
                "rsc7_string_unterminated",
                field,
                ptr.offset,
                format!("no NUL within {MAX_STRING_BYTES} bytes"),
            )
        })?;
        let text = std::str::from_utf8(&window[..nul]).map_err(|_| {
            ParseError::new("rsc7_string_not_utf8", field, ptr.offset, "string bytes are not UTF-8")
        })?;
        if text.bytes().any(|b| b < 0x20 || b == 0x7F) {
            return Err(ParseError::new(
                "rsc7_string_control_chars",
                field,
                ptr.offset,
                "string contains control characters",
            ));
        }
        Ok(text.to_string())
    }

    /// Read an atArray-style header (16 bytes: pointer slot, u16
    /// count, u16 capacity) and validate count/capacity against caps.
    /// Element storage bounds are validated by
    /// [`Reader::check_array_bounds`].
    pub fn array_header(
        &self,
        segment: Segment,
        offset: usize,
        expect: Segment,
        max_count: u32,
        field: &'static str,
    ) -> Result<ArrayHeader, ParseError> {
        let count = self.u16(segment, offset + 8, field)? as u32;
        let capacity = self.u16(segment, offset + 10, field)? as u32;
        if count > capacity {
            return Err(ParseError::new(
                "rsc7_array_count_over_capacity",
                field,
                offset,
                format!("array count {count} exceeds capacity {capacity}"),
            ));
        }
        if count > max_count.min(MAX_ARRAY_COUNT) {
            return Err(ParseError::new(
                "rsc7_array_too_large",
                field,
                offset,
                format!("array count {count} exceeds cap {}", max_count.min(MAX_ARRAY_COUNT)),
            ));
        }
        let ptr = if count == 0 {
            // An empty array may carry a null pointer; only resolve
            // when there are elements to read.
            let raw = self.u32(segment, offset, field)?;
            if raw == 0 {
                None
            } else {
                Some(self.ptr(segment, offset, expect, field)?)
            }
        } else {
            Some(self.ptr(segment, offset, expect, field)?)
        };
        Ok(ArrayHeader { ptr, count, capacity })
    }

    /// Validate that `count` elements of `elem_size` bytes fit at the
    /// array pointer inside its segment (checked arithmetic).
    pub fn check_array_bounds(
        &self,
        header: &ArrayHeader,
        elem_size: usize,
        field: &'static str,
    ) -> Result<usize, ParseError> {
        let Some(ptr) = header.ptr else {
            return Ok(0);
        };
        let total = (header.count as usize).checked_mul(elem_size).ok_or_else(|| {
            ParseError::new("rsc7_array_size_overflow", field, ptr.offset, "count*elem_size overflows")
        })?;
        self.bytes(ptr.segment, ptr.offset, total, field)?;
        Ok(ptr.offset)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ArrayHeader {
    pub ptr: Option<VirtualPtr>,
    pub count: u32,
    pub capacity: u32,
}

/// Jenkins one-at-a-time hash of the lowercased name — the dictionary
/// key proven on all 271 bengkel YTD textures.
pub fn joaat(name: &str) -> u32 {
    let mut h: u32 = 0;
    for c in name.bytes() {
        h = h.wrapping_add(c.to_ascii_lowercase() as u32);
        h = h.wrapping_add(h << 10);
        h ^= h >> 6;
    }
    h = h.wrapping_add(h << 3);
    h ^= h >> 11;
    h = h.wrapping_add(h << 15);
    h
}
