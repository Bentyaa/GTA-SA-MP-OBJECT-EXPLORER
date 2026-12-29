//! RPF7 archive reader (GTA V).
//!
//! Layout implemented (documented RPF7 structure; NO real .rpf
//! sample exists in Bent's workspace yet, so this reader is
//! UNVERIFIED against retail archives and says so in every report):
//! 16-byte header — magic `RPF7`, entry count, names length,
//! encryption word — then `entryCount` 16-byte TOC entries, then the
//! names table. Entry words: nameOffset, sizeOrMarker, offsetOrIndex,
//! uncompressedSizeOrCount. Directory entries carry the
//! `0x7FFFFF00` marker pattern in word 2; resource entries set the
//! high bit of word 2; plain files store size/offset/uncompressed
//! size, with the data offset in 512-byte units.
//!
//! Retail GTA V archives encrypt the TOC (AES/NG). Keys are not
//! available and must never be faked: encrypted archives return an
//! UNSUPPORTED diagnostic and no entries. Extraction is offered only
//! for unencrypted plain files (stored, or DEFLATE when the stored
//! size is smaller than the uncompressed size), with bounds,
//! overflow, decompression-cap and path-traversal guards.

use super::{limits, Diagnostic, SupportStatus};

pub const RPF7_MAGIC: &[u8; 4] = b"RPF7";
/// Encryption word for unencrypted ("OPEN") archives.
pub const ENCRYPTION_OPEN: u32 = 0x4E45_504F;
pub const ENCRYPTION_NONE: u32 = 0;
const DIR_MARKER_MASK: u32 = 0x7FFF_FF00;
const DIR_MARKER: u32 = 0x7FFF_FF00;
const RESOURCE_BIT: u32 = 0x8000_0000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RpfEntryKind {
    Directory,
    File,
    Resource,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct RpfEntry {
    pub name: String,
    pub kind: RpfEntryKind,
    /// Stored (compressed) size for files/resources.
    pub stored_size: u32,
    /// Uncompressed size for plain files; 0 when unknown/resource.
    pub uncompressed_size: u32,
    /// Absolute byte offset of entry data (512-byte units decoded).
    pub data_offset: u64,
    /// Directory: first child entry index / child count.
    pub entries_index: u32,
    pub entries_count: u32,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct RpfArchive {
    pub status: SupportStatus,
    pub entry_count: u32,
    pub names_bytes: u32,
    pub encryption: u32,
    pub entries: Vec<RpfEntry>,
    pub diagnostics: Vec<Diagnostic>,
}

fn u32le(data: &[u8], at: usize) -> Option<u32> {
    data.get(at..at + 4).map(|b| u32::from_le_bytes(b.try_into().unwrap()))
}

/// Reject names that could escape an extraction directory.
pub fn is_safe_entry_name(name: &str) -> bool {
    !name.is_empty()
        && !name.contains('\\')
        && !name.starts_with('/')
        && !name.split('/').any(|part| part == ".." || part == "." || part.is_empty())
        && !name.chars().any(|c| c.is_control() || c == ':')
}

pub fn parse_rpf(data: &[u8]) -> RpfArchive {
    let mut diagnostics = vec![Diagnostic::new(
        "rpf_unverified",
        "RPF7 layout implemented from documented structure; no real .rpf sample in workspace yet, retail verification pending",
    )];
    let fail = |diagnostics: Vec<Diagnostic>, status: SupportStatus| RpfArchive {
        status,
        entry_count: 0,
        names_bytes: 0,
        encryption: 0,
        entries: Vec::new(),
        diagnostics,
    };
    if data.len() > limits::MAX_INPUT_BYTES {
        diagnostics.push(Diagnostic::new("input_too_large", "archive exceeds in-memory cap"));
        return fail(diagnostics, SupportStatus::Malformed);
    }
    if data.len() < 16 || &data[0..4] != RPF7_MAGIC {
        diagnostics.push(Diagnostic::new("bad_magic", "not an RPF7 archive"));
        return fail(diagnostics, SupportStatus::Malformed);
    }
    let entry_count = u32le(data, 4).unwrap();
    let names_bytes = u32le(data, 8).unwrap();
    let encryption = u32le(data, 12).unwrap();
    if encryption != ENCRYPTION_OPEN && encryption != ENCRYPTION_NONE {
        diagnostics.push(Diagnostic::new(
            "rpf_encrypted_unsupported",
            format!("archive encryption word {encryption:#010x} (AES/NG retail): TOC cannot be read without keys; not faked"),
        ));
        return RpfArchive {
            status: SupportStatus::Unsupported,
            entry_count,
            names_bytes,
            encryption,
            entries: Vec::new(),
            diagnostics,
        };
    }
    if entry_count > limits::MAX_RPF_ENTRIES || names_bytes > limits::MAX_RPF_NAMES_BYTES {
        diagnostics.push(Diagnostic::new("toc_too_large", "entry count or names table exceeds cap"));
        return fail(diagnostics, SupportStatus::Malformed);
    }
    let toc_bytes = (entry_count as usize).checked_mul(16);
    let names_start = toc_bytes.and_then(|t| 16usize.checked_add(t));
    let names_end = names_start.and_then(|s| s.checked_add(names_bytes as usize));
    let (Some(names_start), Some(names_end)) = (names_start, names_end) else {
        diagnostics.push(Diagnostic::new("toc_overflow", "TOC size overflow"));
        return fail(diagnostics, SupportStatus::Malformed);
    };
    if names_end > data.len() {
        diagnostics.push(Diagnostic::new("toc_truncated", "TOC/names table extends past end of file"));
        return fail(diagnostics, SupportStatus::Malformed);
    }
    let names = &data[names_start..names_end];
    let mut entries = Vec::with_capacity(entry_count as usize);
    for i in 0..entry_count as usize {
        let at = 16 + i * 16;
        let name_offset = u32le(data, at).unwrap() as usize;
        let word2 = u32le(data, at + 4).unwrap();
        let word3 = u32le(data, at + 8).unwrap();
        let word4 = u32le(data, at + 12).unwrap();
        let mut entry_diag = Vec::new();
        let name = match names.get(name_offset..) {
            Some(rest) => {
                let end = rest.iter().position(|&b| b == 0).unwrap_or(rest.len());
                String::from_utf8_lossy(&rest[..end]).into_owned()
            }
            None => {
                entry_diag.push(Diagnostic::new("name_offset_out_of_bounds", "name offset outside names table"));
                String::new()
            }
        };
        if !name.is_empty() && !is_safe_entry_name(&name) {
            entry_diag.push(Diagnostic::new("unsafe_entry_name", "entry name fails path-traversal guard; extraction refused"));
        }
        let entry = if word2 & DIR_MARKER_MASK == DIR_MARKER && word2 & RESOURCE_BIT == 0 {
            RpfEntry {
                name,
                kind: RpfEntryKind::Directory,
                stored_size: 0,
                uncompressed_size: 0,
                data_offset: 0,
                entries_index: word3,
                entries_count: word4,
                diagnostics: entry_diag,
            }
        } else if word2 & RESOURCE_BIT != 0 {
            let stored_size = word2 & !RESOURCE_BIT;
            let data_offset = (word3 as u64) * 512;
            if data_offset.checked_add(stored_size as u64).map_or(true, |end| end > data.len() as u64) {
                entry_diag.push(Diagnostic::new("entry_out_of_bounds", "resource data extends past end of archive"));
            }
            entry_diag.push(Diagnostic::new(
                "resource_entry_flags_in_toc",
                "resource entry: RSC7 flags live in the TOC; full flag decoding unverified without a real archive",
            ));
            RpfEntry {
                name,
                kind: RpfEntryKind::Resource,
                stored_size,
                uncompressed_size: 0,
                data_offset,
                entries_index: 0,
                entries_count: 0,
                diagnostics: entry_diag,
            }
        } else {
            let stored_size = word2;
            let data_offset = (word3 as u64) * 512;
            if data_offset.checked_add(stored_size as u64).map_or(true, |end| end > data.len() as u64) {
                entry_diag.push(Diagnostic::new("entry_out_of_bounds", "file data extends past end of archive"));
            }
            RpfEntry {
                name,
                kind: RpfEntryKind::File,
                stored_size,
                uncompressed_size: word4,
                data_offset,
                entries_index: 0,
                entries_count: 0,
                diagnostics: entry_diag,
            }
        };
        entries.push(entry);
    }
    RpfArchive {
        status: SupportStatus::Unverified,
        entry_count,
        names_bytes,
        encryption,
        entries,
        diagnostics,
    }
}

/// Extract one plain-file entry: stored bytes when sizes match,
/// DEFLATE when stored < uncompressed. Anything else is a
/// diagnostic, never a guess. The archive bytes are never modified.
pub fn extract_file_entry(data: &[u8], entry: &RpfEntry) -> Result<Vec<u8>, Diagnostic> {
    if entry.kind != RpfEntryKind::File {
        return Err(Diagnostic::new("not_plain_file", "only plain file entries can be extracted in this stage"));
    }
    if !is_safe_entry_name(&entry.name) {
        return Err(Diagnostic::new("unsafe_entry_name", "extraction refused by path-traversal guard"));
    }
    let start = usize::try_from(entry.data_offset)
        .map_err(|_| Diagnostic::new("entry_out_of_bounds", "offset does not fit address space"))?;
    let end = start
        .checked_add(entry.stored_size as usize)
        .ok_or_else(|| Diagnostic::new("entry_out_of_bounds", "entry size overflow"))?;
    let stored = data
        .get(start..end)
        .ok_or_else(|| Diagnostic::new("entry_out_of_bounds", "entry data extends past end of archive"))?;
    if entry.uncompressed_size == 0 || entry.uncompressed_size == entry.stored_size {
        return Ok(stored.to_vec());
    }
    if entry.uncompressed_size as usize > limits::MAX_DECOMPRESSED_BYTES {
        return Err(Diagnostic::new("decompressed_too_large", "declared uncompressed size exceeds cap"));
    }
    let out = super::inflate::inflate(stored, entry.uncompressed_size as usize)
        .map_err(|e| Diagnostic::new("inflate_failed", e.to_string()))?;
    if out.len() != entry.uncompressed_size as usize {
        return Err(Diagnostic::new(
            "size_mismatch",
            format!("inflated {} bytes, TOC declares {}", out.len(), entry.uncompressed_size),
        ));
    }
    Ok(out)
}
