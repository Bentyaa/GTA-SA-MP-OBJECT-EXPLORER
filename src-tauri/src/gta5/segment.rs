//! Binary RSC7 segment introspection (P13-2, split proven Phase 18).
//! Provable from real samples: the 16-byte header, exact DEFLATE
//! inflation, the flags -> system/graphics segment split
//! (`rsc7bin::segment_size`, exact on 34/34 bengkel files), and
//! embedded ASCII name strings. Inner geometry structures are
//! decoded per format in their own modules (YTD: `ytdbin`); this
//! introspection never fabricates geometry — status stays
//! PARTIALLY_SUPPORTED with an explicit diagnostic.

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
            let system_bytes = super::rsc7bin::segment_size(header.system_flags);
            let graphics_bytes = super::rsc7bin::segment_size(header.graphics_flags);
            SegmentInfo {
                status: SupportStatus::PartiallySupported,
                page_multiple_8192: payload.len() % 8192 == 0,
                inflated_bytes: Some(payload.len()),
                header: Some(header),
                name_strings,
                provenance,
                diagnostics: vec![Diagnostic::new(
                    "segment_split_proven_inner_unproven",
                    format!(
                        "RSC7 inflated exactly; system {} + graphics {} bytes from flags (proven Phase 18); name strings extracted; inner geometry structure per format not yet decoded here, no geometry fabricated",
                        system_bytes, graphics_bytes
                    ),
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
