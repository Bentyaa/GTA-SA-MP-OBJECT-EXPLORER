//! Minimal DEFLATE (RFC 1951) decoder, written in-tree because the
//! project declares no compression dependency and Phase 13 must not
//! add one silently. Supports stored, fixed-Huffman and
//! dynamic-Huffman blocks with a hard output cap (decompression-bomb
//! guard). Used for RSC7 resource payloads and RPF file entries,
//! both of which carry raw DEFLATE streams in GTA V.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InflateError {
    Truncated,
    BadBlockType(u32),
    BadStoredLength,
    BadCodeLengths,
    BadSymbol,
    BadDistance(u32),
    OutputTooLarge(usize),
}

impl std::fmt::Display for InflateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Truncated => write!(f, "deflate stream truncated"),
            Self::BadBlockType(t) => write!(f, "invalid deflate block type {t}"),
            Self::BadStoredLength => write!(f, "stored block LEN/NLEN mismatch"),
            Self::BadCodeLengths => write!(f, "invalid dynamic Huffman code lengths"),
            Self::BadSymbol => write!(f, "invalid Huffman symbol"),
            Self::BadDistance(d) => write!(f, "invalid deflate distance {d}"),
            Self::OutputTooLarge(cap) => write!(f, "decompressed output exceeds cap {cap}"),
        }
    }
}
impl std::error::Error for InflateError {}

struct Bits<'a> {
    data: &'a [u8],
    pos: usize, // bit position
}
impl<'a> Bits<'a> {
    fn get(&mut self, n: u32) -> Result<u32, InflateError> {
        let mut v = 0u32;
        for i in 0..n {
            let byte = *self.data.get(self.pos / 8).ok_or(InflateError::Truncated)?;
            v |= (((byte >> (self.pos % 8)) & 1) as u32) << i;
            self.pos += 1;
        }
        Ok(v)
    }
    fn align_byte(&mut self) {
        self.pos = self.pos.div_ceil(8) * 8;
    }
}

/// Canonical Huffman decoder built from code lengths (max 15 bits).
/// Arithmetic canonical decoding (counts + first-code per length),
/// O(code length) per symbol — a linear entry scan proved far too
/// slow on real multi-megabyte RSC7 payloads.
struct Huffman {
    counts: [u32; 16],
    symbols: Vec<u16>, // ordered by (code length, symbol)
    max_len: u8,
}
impl Huffman {
    fn new(lengths: &[u8]) -> Result<Self, InflateError> {
        let max_len = *lengths.iter().max().unwrap_or(&0);
        if max_len > 15 {
            return Err(InflateError::BadCodeLengths);
        }
        // Over-subscribed codes are invalid. Incomplete codes occur in
        // real streams (notably the distance alphabet) and are legal
        // as long as every used symbol still decodes unambiguously.
        let mut kraft = 0u32;
        let mut counts = [0u32; 16];
        for &l in lengths {
            if l > 0 {
                kraft += 1 << (15 - l);
                counts[l as usize] += 1;
            }
        }
        if kraft > (1 << 15) {
            return Err(InflateError::BadCodeLengths);
        }
        let mut offsets = [0usize; 16];
        for len in 1..15 {
            offsets[len + 1] = offsets[len] + counts[len] as usize;
        }
        let mut symbols = vec![0u16; lengths.iter().filter(|&&l| l > 0).count()];
        for (sym, &l) in lengths.iter().enumerate() {
            if l > 0 {
                symbols[offsets[l as usize]] = sym as u16;
                offsets[l as usize] += 1;
            }
        }
        Ok(Self { counts, symbols, max_len })
    }
    fn decode(&self, bits: &mut Bits) -> Result<u16, InflateError> {
        if self.symbols.is_empty() {
            return Err(InflateError::BadSymbol);
        }
        let mut code = 0i32;
        let mut first = 0i32;
        let mut index = 0i32;
        for len in 1..=self.max_len {
            code |= bits.get(1)? as i32;
            let count = self.counts[len as usize] as i32;
            if code - first < count {
                return Ok(self.symbols[(index + (code - first)) as usize]);
            }
            index += count;
            first = (first + count) << 1;
            code <<= 1;
        }
        Err(InflateError::BadSymbol)
    }
}

const LENGTH_BASE: [u32; 29] = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115,
    131, 163, 195, 227, 258,
];
const LENGTH_EXTRA: [u32; 29] = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE: [u32; 30] = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
    2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA: [u32; 30] = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13,
    13,
];
const CLEN_ORDER: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

fn inflate_block(
    bits: &mut Bits,
    lit: &Huffman,
    dist: &Huffman,
    out: &mut Vec<u8>,
    cap: usize,
) -> Result<(), InflateError> {
    loop {
        let sym = lit.decode(bits)?;
        match sym {
            0..=255 => {
                out.push(sym as u8);
                if out.len() > cap {
                    return Err(InflateError::OutputTooLarge(cap));
                }
            }
            256 => return Ok(()),
            257..=285 => {
                let i = (sym - 257) as usize;
                let len = LENGTH_BASE[i] + bits.get(LENGTH_EXTRA[i])?;
                let dsym = dist.decode(bits)? as usize;
                if dsym >= 30 {
                    return Err(InflateError::BadDistance(dsym as u32));
                }
                let distance = (DIST_BASE[dsym] + bits.get(DIST_EXTRA[dsym])?) as usize;
                if distance == 0 || distance > out.len() {
                    return Err(InflateError::BadDistance(distance as u32));
                }
                if out.len() + len as usize > cap {
                    return Err(InflateError::OutputTooLarge(cap));
                }
                let start = out.len() - distance;
                for k in 0..len as usize {
                    let b = out[start + k];
                    out.push(b);
                }
            }
            _ => return Err(InflateError::BadSymbol),
        }
    }
}

/// Decompress a raw DEFLATE stream. `cap` bounds the output size.
pub fn inflate(data: &[u8], cap: usize) -> Result<Vec<u8>, InflateError> {
    let mut bits = Bits { data, pos: 0 };
    let mut out = Vec::new();
    loop {
        let bfinal = bits.get(1)?;
        let btype = bits.get(2)?;
        match btype {
            0 => {
                bits.align_byte();
                let byte_pos = bits.pos / 8;
                let hdr = data
                    .get(byte_pos..byte_pos + 4)
                    .ok_or(InflateError::Truncated)?;
                let len = u16::from_le_bytes([hdr[0], hdr[1]]) as usize;
                let nlen = u16::from_le_bytes([hdr[2], hdr[3]]);
                if len as u16 != !nlen {
                    return Err(InflateError::BadStoredLength);
                }
                let start = byte_pos + 4;
                let chunk = data.get(start..start + len).ok_or(InflateError::Truncated)?;
                if out.len() + len > cap {
                    return Err(InflateError::OutputTooLarge(cap));
                }
                out.extend_from_slice(chunk);
                bits.pos = (start + len) * 8;
            }
            1 => {
                let mut lit_len = [0u8; 288];
                lit_len[0..144].fill(8);
                lit_len[144..256].fill(9);
                lit_len[256..280].fill(7);
                lit_len[280..288].fill(8);
                let lit = Huffman::new(&lit_len)?;
                let dist = Huffman::new(&[5u8; 30])?;
                inflate_block(&mut bits, &lit, &dist, &mut out, cap)?;
            }
            2 => {
                let hlit = bits.get(5)? as usize + 257;
                let hdist = bits.get(5)? as usize + 1;
                let hclen = bits.get(4)? as usize + 4;
                if hlit > 288 || hdist > 32 {
                    return Err(InflateError::BadCodeLengths);
                }
                let mut clen = [0u8; 19];
                for &idx in CLEN_ORDER.iter().take(hclen) {
                    clen[idx] = bits.get(3)? as u8;
                }
                let chuff = Huffman::new(&clen)?;
                let total = hlit + hdist;
                let mut lengths = vec![0u8; total];
                let mut i = 0;
                while i < total {
                    let sym = chuff.decode(&mut bits)?;
                    match sym {
                        0..=15 => {
                            lengths[i] = sym as u8;
                            i += 1;
                        }
                        16 => {
                            if i == 0 {
                                return Err(InflateError::BadCodeLengths);
                            }
                            let prev = lengths[i - 1];
                            let rep = 3 + bits.get(2)? as usize;
                            if i + rep > total {
                                return Err(InflateError::BadCodeLengths);
                            }
                            lengths[i..i + rep].fill(prev);
                            i += rep;
                        }
                        17 => {
                            let rep = 3 + bits.get(3)? as usize;
                            if i + rep > total {
                                return Err(InflateError::BadCodeLengths);
                            }
                            i += rep;
                        }
                        18 => {
                            let rep = 11 + bits.get(7)? as usize;
                            if i + rep > total {
                                return Err(InflateError::BadCodeLengths);
                            }
                            i += rep;
                        }
                        _ => return Err(InflateError::BadCodeLengths),
                    }
                }
                if lengths[256] == 0 {
                    return Err(InflateError::BadCodeLengths);
                }
                let lit = Huffman::new(&lengths[..hlit])?;
                let dist = Huffman::new(&lengths[hlit..])?;
                inflate_block(&mut bits, &lit, &dist, &mut out, cap)?;
            }
            t => return Err(InflateError::BadBlockType(t)),
        }
        if bfinal == 1 {
            return Ok(out);
        }
    }
}
