//! Binary YDD drawable-dictionary decoder, version 165
//! (Phase 18 stage 2).
//!
//! Layout proven against the szio ground-truth pair
//! (`test_drawable_dictionary.ydd` + XML: 2 drawables
//! `test_object_a_lod` / `test_object_b_lod`) and the manz01 corpus
//! (15 YDD, 1 drawable each, `joaat(name) == dictionary hash` on
//! 15/15):
//!
//! - Root is the same pgDictionary shape as YTD: hash array header
//!   at +0x20, drawable pointer array header at +0x30 (atArray
//!   style, counts agree, hashes sorted ascending).
//! - Each drawable struct (0xD0 bytes) carries its name pointer at
//!   +0xA8 (system segment, NUL-terminated); the name's joaat
//!   equals the dictionary hash. Drawable internals (shader group,
//!   models, geometry) are the YDR decoder's job and are not
//!   decoded here — entries expose name, hash and drawable offset.
//!
//! Only version 165 (gen8) is proven; the gen9 v159 fixture is
//! reported, not force-parsed.

use super::model::{Bounds, DeepParse, Drawable, ParsedResource};
use super::resource::decompress_rsc7;
use super::rsc7bin::{joaat, Reader, Segment, Segments};
use super::{Diagnostic, Provenance, SupportStatus};
use serde::Serialize;

/// Only YDD version proven against real samples so far.
pub const YDD_PROVEN_VERSION: u32 = 165;
/// Drawable struct size; the name pointer lives at +0xA8.
pub const YDD_DRAWABLE_STRUCT_BYTES: usize = 0xD0;
pub const YDD_DRAWABLE_NAME_OFFSET: usize = 0xA8;
/// Hostile-input cap on dictionary entries.
pub const MAX_YDD_DRAWABLES: u32 = 16_384;

#[derive(Debug, Clone, Serialize)]
pub struct YddEntry {
    pub name: String,
    pub hash: u32,
    /// Byte offset of the drawable struct in the system segment,
    /// for the YDR decoder to continue from.
    pub drawable_offset: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct YddBinary {
    pub version: u32,
    pub system_bytes: usize,
    pub graphics_bytes: usize,
    pub entries: Vec<YddEntry>,
    pub diagnostics: Vec<Diagnostic>,
}

/// Parse a binary YDD payload into dictionary entries (names +
/// drawable offsets). Structural failures are diagnostics inside
/// the result, never panics or fabricated entries.
pub fn parse_ydd_binary_detailed(name: &str, data: &[u8]) -> YddBinary {
    let fail = |diagnostics: Vec<Diagnostic>, version: u32| YddBinary {
        version,
        system_bytes: 0,
        graphics_bytes: 0,
        entries: Vec::new(),
        diagnostics,
    };
    let (header, payload) = match decompress_rsc7(data) {
        Ok(v) => v,
        Err(d) => return fail(vec![d], 0),
    };
    if header.version != YDD_PROVEN_VERSION {
        return fail(
            vec![Diagnostic::new(
                "ydd_version_unproven",
                format!(
                    "{name}: YDD version {} is not proven (only v{YDD_PROVEN_VERSION} decoded); not force-parsed",
                    header.version
                ),
            )],
            header.version,
        );
    }
    let segments = match Segments::split(&header, &payload) {
        Ok(s) => s,
        Err(e) => return fail(vec![e.to_diagnostic()], header.version),
    };
    let reader = Reader::new(segments);
    let mut out = YddBinary {
        version: header.version,
        system_bytes: segments.system.len(),
        graphics_bytes: segments.graphics.len(),
        entries: Vec::new(),
        diagnostics: Vec::new(),
    };

    let hashes = match reader.array_header(Segment::System, 0x20, Segment::System, MAX_YDD_DRAWABLES, "ydd.hashes") {
        Ok(h) => h,
        Err(e) => {
            out.diagnostics.push(e.to_diagnostic());
            return out;
        }
    };
    let pointers = match reader.array_header(Segment::System, 0x30, Segment::System, MAX_YDD_DRAWABLES, "ydd.drawables") {
        Ok(h) => h,
        Err(e) => {
            out.diagnostics.push(e.to_diagnostic());
            return out;
        }
    };
    if hashes.count != pointers.count {
        out.diagnostics.push(Diagnostic::new(
            "ydd_dictionary_count_mismatch",
            format!(
                "hash array count {} != drawable array count {}; parsing the smaller",
                hashes.count, pointers.count
            ),
        ));
    }
    let count = hashes.count.min(pointers.count);
    let hash_base = match reader.check_array_bounds(&hashes, 4, "ydd.hashes") {
        Ok(b) => b,
        Err(e) => {
            out.diagnostics.push(e.to_diagnostic());
            return out;
        }
    };
    let ptr_base = match reader.check_array_bounds(&pointers, 8, "ydd.drawables") {
        Ok(b) => b,
        Err(e) => {
            out.diagnostics.push(e.to_diagnostic());
            return out;
        }
    };

    let mut prev_hash: Option<u32> = None;
    for i in 0..count as usize {
        let hash = match reader.u32(Segment::System, hash_base + i * 4, "ydd.hashes[i]") {
            Ok(h) => h,
            Err(e) => {
                out.diagnostics.push(e.to_diagnostic());
                continue;
            }
        };
        if let Some(prev) = prev_hash {
            if hash < prev {
                out.diagnostics.push(Diagnostic::new(
                    "ydd_hashes_not_sorted",
                    format!("dictionary hash[{i}] 0x{hash:08x} < previous 0x{prev:08x}"),
                ));
            }
        }
        prev_hash = Some(hash);

        let drawable_ptr = match reader.ptr(Segment::System, ptr_base + i * 8, Segment::System, "ydd.drawables[i]") {
            Ok(p) => p,
            Err(e) => {
                out.diagnostics.push(e.to_diagnostic());
                continue;
            }
        };
        let base = drawable_ptr.offset;
        if let Err(e) = reader.bytes(Segment::System, base, YDD_DRAWABLE_STRUCT_BYTES, "ydd.drawable") {
            out.diagnostics.push(e.to_diagnostic());
            continue;
        }
        let name = match reader
            .ptr(Segment::System, base + YDD_DRAWABLE_NAME_OFFSET, Segment::System, "ydd.drawable.name")
            .and_then(|p| reader.cstring(p, "ydd.drawable.name"))
        {
            Ok(n) if !n.is_empty() => n,
            Ok(_) => {
                out.diagnostics.push(Diagnostic::new(
                    "ydd_drawable_name_empty",
                    format!("drawable[{i}] hash 0x{hash:08x} has an empty name; entry skipped, name not invented"),
                ));
                continue;
            }
            Err(e) => {
                out.diagnostics.push(e.to_diagnostic());
                continue;
            }
        };
        if joaat(&name) != hash {
            out.diagnostics.push(Diagnostic::new(
                "ydd_hash_name_mismatch",
                format!("drawable '{name}' joaat 0x{:08x} != dictionary hash 0x{hash:08x}", joaat(&name)),
            ));
        }
        out.entries.push(YddEntry { name, hash, drawable_offset: base });
    }
    out
}

/// Deep-parse entry point: binary YDD into the existing model.
/// Drawables carry their proven name only; shader/model/geometry
/// internals stay undecoded until the YDR decoder lands, which the
/// diagnostic states explicitly. PARTIALLY_SUPPORTED when entries
/// were proven, HEADER_ONLY when the dictionary could not be read.
pub fn parse_ydd_binary(name: &str, data: &[u8]) -> DeepParse {
    let detailed = parse_ydd_binary_detailed(name, data);
    let provenance = Provenance::file(name, data.len());
    if detailed.entries.is_empty() {
        return DeepParse {
            status: SupportStatus::HeaderOnly,
            resource: ParsedResource::Undecoded { label: name.to_string() },
            provenance,
            diagnostics: detailed.diagnostics,
        };
    }
    let mut diagnostics = detailed.diagnostics.clone();
    diagnostics.push(Diagnostic::new(
        "ydd_binary_decoded",
        format!(
            "binary YDD v{} decoded: {} drawable entries (names + offsets proven); drawable internals (shaders/models/geometry) not decoded here",
            detailed.version,
            detailed.entries.len()
        ),
    ));
    DeepParse {
        status: SupportStatus::PartiallySupported,
        resource: ParsedResource::DrawableDictionary {
            name: None,
            drawables: detailed
                .entries
                .iter()
                .map(|e| Drawable {
                    name: Some(e.name.clone()),
                    bounds: Bounds::default(),
                    materials: Vec::new(),
                    embedded_textures: Vec::new(),
                    models: Vec::new(),
                    bounds_node: None,
                })
                .collect(),
        },
        provenance,
        diagnostics,
    }
}
