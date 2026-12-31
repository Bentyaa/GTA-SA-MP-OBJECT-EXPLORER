//! GTA V asset reader (Phase 13) — a module fully separate from the
//! GTA SA asset engine (`crate::assets`). Reader only: nothing here
//! writes to source files, and encrypted or unproven structures are
//! reported as diagnostics instead of being guessed at.
//!
//! Stage 1 scope: format inventory, RPF7 archive TOC reading, RSC7
//! resource container parsing (header + DEFLATE payload), resource
//! identification, and CodeWalker/Sollumz XML detection. Deep
//! per-format parsing (drawable geometry, textures, bounds, map
//! entities) is the next stage and must build on real samples.

pub mod browser;
pub mod cwxml;
pub mod graph;
pub mod inflate;
pub mod metabin;
pub mod mlo;
pub mod model;
pub mod resource;
pub mod rpf;
pub mod rsc7bin;
pub mod segment;
pub mod ybnbin;
pub mod yddbin;
pub mod ydrbin;
pub mod ymapbin;
pub mod ytypbin;
pub mod ytdbin;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_deep;
#[cfg(test)]
mod tests_mlo;
#[cfg(test)]
mod tests_phase17;
#[cfg(test)]
mod tests_phase18;
#[cfg(test)]
mod tests_phase18_ybn_ydd;
#[cfg(test)]
mod tests_phase18_ytyp_ymap;

/// Honest support status for a format or structure. Derived from
/// parser capability plus test/sample evidence, never assumed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SupportStatus {
    FullySupported,
    PartiallySupported,
    HeaderOnly,
    Unsupported,
    Malformed,
    Unverified,
}

/// Where a resource came from, traceable to its source bytes.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Provenance {
    /// Source file name or archive path as given by the caller.
    pub source: String,
    /// Entry path inside an RPF archive, when applicable.
    pub archive_entry: Option<String>,
    /// Byte size of the source payload that was parsed.
    pub source_bytes: usize,
}

impl Provenance {
    pub fn file(source: impl Into<String>, source_bytes: usize) -> Self {
        Self { source: source.into(), archive_entry: None, source_bytes }
    }
}

/// A non-fatal problem found while parsing. Parsing continues where
/// safe; the diagnostic is surfaced to the user verbatim.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Diagnostic {
    pub code: &'static str,
    pub message: String,
}

impl Diagnostic {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

/// Hard caps shared by GTA V parsers (hostile-input guards).
pub mod limits {
    /// Largest single resource/archive payload accepted in memory.
    pub const MAX_INPUT_BYTES: usize = 512 * 1024 * 1024;
    /// Largest decompressed resource payload.
    pub const MAX_DECOMPRESSED_BYTES: usize = 1024 * 1024 * 1024;
    /// Largest RPF TOC entry count accepted.
    pub const MAX_RPF_ENTRIES: u32 = 1_000_000;
    /// Largest RPF names table accepted.
    pub const MAX_RPF_NAMES_BYTES: u32 = 64 * 1024 * 1024;
}
