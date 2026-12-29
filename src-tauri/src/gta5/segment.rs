//! Binary RSC7 segment introspection (P13-2). What is provable from
//! real samples today: the 16-byte header, exact DEFLATE inflation,
//! page-multiple inflated size, and embedded ASCII name strings
//! (archetype/texture/drawable names are plainly visible in YTYP,
//! YMAP and YTD payloads). The system/graphics page split and inner
//! pointer structures are NOT yet proven, so no geometry is ever
//! fabricated from binary data — status stays PARTIALLY_SUPPORTED
//! with an explicit diagnostic.

use super::resource::{decompress_rsc7, Rsc7Header};
use super::{Diagnostic, Provenance, SupportStatus};
use serde::Serialize;

const MAX_NAME_STRINGS: usize = 512;
const MIN_NAME_LEN: usize = 4;
const MAX_NAME_LEN: usize = 96;

#[derive(Debug, Clone, Serialize)]
pub struct NameString {
    /// Offset inside the inflated segment payload.
    pub offset: usize,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SegmentInfo {
    pub status: SupportStatus,
    pub header: Option<Rsc7Header>,
    pub inflated_bytes: Option<usize>,
    /// Inflated size is an exact multiple of the 8 KiB page size
    /// observed across all real samples.
    pub page_multiple_8192: bool,
    /// Name-like ASCII strings (provenance only, not structure).
    pub name_strings: Vec<NameString>,
    pub provenance: Provenance,
    pub diagnostics: Vec<Diagnostic>,
}

/// A string is name-like when it is lowercase snake_case-ish GTA
/// naming: starts with a letter, contains only [a-z0-9_], and has
/// at least one underscore or digit. This filters the float-noise
/// strings that fill geometry segments.
fn is_name_like(s: &str) -> bool {
    s.len() >= MIN_NAME_LEN
        && s.len() <= MAX_NAME_LEN
        && s.as_bytes()[0].is_ascii_lowercase()
        && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        && s.bytes().any(|b| b == b'_' || b.is_ascii_digit())
}

pub fn extract_name_strings(payload: &[u8]) -> Vec<NameString> {
    let mut out: Vec<NameString> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut start: Option<usize> = None;
    for i in 0..=payload.len() {
        let printable = i < payload.len() && (0x20..0x7f).contains(&payload[i]);
        match (start, printable) {
            (None, true) => start = Some(i),
            (Some(s), false) => {
                if i - s >= MIN_NAME_LEN {
                    if let Ok(text) = std::str::from_utf8(&payload[s..i]) {
                        if is_name_like(text) && seen.insert(text.to_string()) {
                            out.push(NameString { offset: s, text: text.to_string() });
                            if out.len() >= MAX_NAME_STRINGS {
                                return out;
                            }
                        }
                    }
                }
                start = None;
            }
            _ => {}
        }
    }
    out
}

pub fn inspect_rsc7_segment(name: &str, data: &[u8]) -> SegmentInfo {
    let provenance = Provenance::file(name, data.len());
    match decompress_rsc7(data) {
        Ok((header, payload)) => {
            let name_strings = extract_name_strings(&payload);
            SegmentInfo {
                status: SupportStatus::PartiallySupported,
                page_multiple_8192: payload.len() % 8192 == 0,
                inflated_bytes: Some(payload.len()),
                header: Some(header),
                name_strings,
                provenance,
                diagnostics: vec![Diagnostic::new(
                    "segment_inner_unproven",
                    "RSC7 inflated exactly and name strings extracted; system/graphics split and inner pointer/geometry structure not yet proven, no geometry fabricated",
                )],
            }
        }
        Err(d) => SegmentInfo {
            status: SupportStatus::Malformed,
            header: None,
            inflated_bytes: None,
            page_multiple_8192: false,
            name_strings: Vec::new(),
            provenance,
            diagnostics: vec![d],
        },
    }
}
