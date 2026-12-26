//! GTA San Andreas IMG archive scanner.
//!
//! Format (verified against a real `gta3.img`, see ASSET_ENGINE_PLAN.md):
//! - 8 byte header: magic `VER2` + u32 little-endian entry count
//! - directory: `entry_count` records of 32 bytes:
//!     u32 offset_sector, u32 size_sector, char name[24] (NUL terminated)
//! - data address = offset_sector * 2048, size = size_sector * 2048
//!
//! The scanner only ever reads the header and the directory blocks; archive
//! payloads are never loaded and the archive is opened read-only.

use std::collections::HashSet;
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::error::{AppError, AppResult};

pub const SECTOR_SIZE: u64 = 2048;
pub const ENTRY_SIZE: usize = 32;
/// Directory entries read per block (1024 * 32 = 32 KiB per read).
pub const BLOCK_ENTRIES: usize = 1024;
pub const MAGIC_VER2: [u8; 4] = *b"VER2";
/// RenderWare 3.6 version stamp observed in DFF/TXD chunks of San Andreas.
pub const RW_VERSION_3_6: u32 = 0x1803_FFFF;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImgHeader {
    pub magic: [u8; 4],
    pub declared_entries: u32,
    pub file_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImgEntry {
    /// Position of the record in the directory.
    pub index: u32,
    pub name: String,
    pub name_lower: String,
    pub extension: String,
    pub offset_sector: u32,
    pub size_sector: u32,
    pub offset_bytes: u64,
    pub size_bytes: u64,
    /// True when the payload range lies inside the archive file.
    pub bounds_ok: bool,
    /// True when an earlier entry used the same name (case-insensitive).
    pub is_duplicate: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ImgScanSummary {
    pub archive_kind: String,
    pub declared_entries: u32,
    pub entries_scanned: usize,
    pub entries_emitted: usize,
    pub entries_skipped: usize,
    pub duplicates: usize,
    pub out_of_bounds: usize,
    pub file_bytes: u64,
    pub truncated: bool,
    pub cancelled: bool,
    pub warnings: Vec<String>,
}

fn printable(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|b| if (0x20..=0x7e).contains(b) { *b as char } else { '.' })
        .collect()
}

/// Reads and validates the 8-byte IMG header without touching the payload area.
pub fn read_header(path: &Path) -> AppResult<ImgHeader> {
    let mut file = File::open(path)?;
    let file_bytes = file.metadata()?.len();
    if file_bytes < 8 {
        return Err(AppError::Format(format!(
            "IMG archive too small ({file_bytes} bytes); expected at least 8 bytes of header"
        )));
    }
    let mut header = [0u8; 8];
    file.read_exact(&mut header)?;
    let magic = [header[0], header[1], header[2], header[3]];
    if magic != MAGIC_VER2 {
        return Err(AppError::Format(format!(
            "unsupported IMG magic '{}' (expected VER2)",
            printable(&magic)
        )));
    }
    let declared_entries = u32::from_le_bytes([header[4], header[5], header[6], header[7]]);
    Ok(ImgHeader {
        magic,
        declared_entries,
        file_bytes,
    })
}

fn sanitize_name(bytes: &[u8]) -> String {
    bytes
        .iter()
        .filter(|b| **b >= 0x20 && **b <= 0x7e)
        .map(|b| *b as char)
        .collect::<String>()
        .trim()
        .to_string()
}

fn extension_of(name_lower: &str) -> String {
    match name_lower.rsplit_once('.') {
        Some((_, ext)) if !ext.is_empty() => ext.to_string(),
        _ => String::new(),
    }
}

/// Scans the directory of an IMG archive, streaming entry blocks through
/// `on_entry` so the caller never has to hold the whole directory in memory.
///
/// The archive is opened read-only. `cancel` is checked once per block.
pub fn scan_with<F>(path: &Path, cancel: &AtomicBool, mut on_entry: F) -> AppResult<ImgScanSummary>
where
    F: FnMut(&ImgEntry) -> AppResult<()>,
{
    let header = read_header(path)?;
    let file_bytes = header.file_bytes;

    let mut summary = ImgScanSummary {
        archive_kind: String::from_utf8_lossy(&header.magic).to_string(),
        declared_entries: header.declared_entries,
        file_bytes,
        ..Default::default()
    };

    let max_by_file = ((file_bytes - 8) / ENTRY_SIZE as u64) as u32;
    let usable = header.declared_entries.min(max_by_file);
    if header.declared_entries > max_by_file {
        summary.truncated = true;
        summary.warnings.push(format!(
            "directory declares {} entries but the file only fits {}; scanning {}",
            header.declared_entries, max_by_file, max_by_file
        ));
    }

    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(8))?;
    let mut reader = BufReader::with_capacity(BLOCK_ENTRIES * ENTRY_SIZE, file);
    let mut block = vec![0u8; BLOCK_ENTRIES * ENTRY_SIZE];
    let mut seen: HashSet<String> = HashSet::new();
    let mut remaining = usable;

    while remaining > 0 {
        if cancel.load(Ordering::Relaxed) {
            summary.cancelled = true;
            break;
        }
        let want = remaining.min(BLOCK_ENTRIES as u32) as usize;
        let bytes = want * ENTRY_SIZE;
        if let Err(err) = reader.read_exact(&mut block[..bytes]) {
            summary.truncated = true;
            summary.warnings.push(format!(
                "directory read stopped early after {} entries: {err}",
                summary.entries_scanned
            ));
            break;
        }

        for i in 0..want {
            let raw = &block[i * ENTRY_SIZE..(i + 1) * ENTRY_SIZE];
            let index = summary.entries_scanned as u32;
            summary.entries_scanned += 1;

            let offset_sector = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]);
            let size_sector = u32::from_le_bytes([raw[4], raw[5], raw[6], raw[7]]);
            let name_field = &raw[8..32];
            let end = name_field
                .iter()
                .position(|b| *b == 0)
                .unwrap_or(name_field.len());
            let name = sanitize_name(&name_field[..end]);

            if name.is_empty() {
                // Empty directory slot (deleted entry) or unreadable name.
                summary.entries_skipped += 1;
                if offset_sector != 0 || size_sector != 0 {
                    summary.warnings.push(format!(
                        "entry #{index} has an empty name but points at sector {offset_sector} ({size_sector} sectors); skipped"
                    ));
                }
                continue;
            }

            let name_lower = name.to_ascii_lowercase();
            let extension = extension_of(&name_lower);

            let offset_bytes = (offset_sector as u64).checked_mul(SECTOR_SIZE);
            let size_bytes = (size_sector as u64).checked_mul(SECTOR_SIZE);
            let (offset_bytes, size_bytes) = match (offset_bytes, size_bytes) {
                (Some(o), Some(s)) => (o, s),
                _ => {
                    summary.entries_skipped += 1;
                    summary.warnings.push(format!(
                        "entry #{index} ('{name}') has an overflowing sector range; skipped"
                    ));
                    continue;
                }
            };

            let in_range = offset_bytes
                .checked_add(size_bytes)
                .map(|end| end <= file_bytes)
                .unwrap_or(false);
            let bounds_ok = size_sector > 0 && offset_sector > 0 && in_range;

            let is_duplicate = !seen.insert(name_lower.clone());
            if is_duplicate {
                summary.duplicates += 1;
            }
            if !bounds_ok {
                summary.out_of_bounds += 1;
            }

            let entry = ImgEntry {
                index,
                name,
                name_lower,
                extension,
                offset_sector,
                size_sector,
                offset_bytes,
                size_bytes,
                bounds_ok,
                is_duplicate,
            };
            on_entry(&entry)?;
            summary.entries_emitted += 1;
        }

        remaining -= want as u32;
    }

    Ok(summary)
}

/// Result of probing the first bytes at an IMG entry payload offset.
///
/// This is a *header probe only*: it identifies the RenderWare chunk type or
/// the `COLx` magic. It is not a DFF/TXD/COL parser.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RwProbe {
    /// `dff`, `txd`, `col`, `rw-other` or `unknown`.
    pub kind: String,
    pub chunk_type: Option<u32>,
    pub chunk_size: Option<u32>,
    pub chunk_version: Option<u32>,
    pub col_version: Option<String>,
}

/// Reads at most 16 bytes at `offset` and classifies the RenderWare header.
/// Never writes, never reads beyond the file.
pub fn probe_rw(path: &Path, offset: u64) -> AppResult<RwProbe> {
    let mut file = File::open(path)?;
    let file_bytes = file.metadata()?.len();
    if offset >= file_bytes {
        return Ok(RwProbe {
            kind: "unknown".to_string(),
            chunk_type: None,
            chunk_size: None,
            chunk_version: None,
            col_version: None,
        });
    }
    file.seek(SeekFrom::Start(offset))?;
    let mut buf = [0u8; 16];
    let mut read = 0usize;
    while read < buf.len() {
        let n = file.read(&mut buf[read..])?;
        if n == 0 {
            break;
        }
        read += n;
    }
    if read < 4 {
        return Ok(RwProbe {
            kind: "unknown".to_string(),
            chunk_type: None,
            chunk_size: None,
            chunk_version: None,
            col_version: None,
        });
    }

    // COL files start with an ASCII magic such as "COL3".
    if &buf[0..3] == b"COL" {
        let version = String::from_utf8_lossy(&buf[0..4]).to_string();
        return Ok(RwProbe {
            kind: "col".to_string(),
            chunk_type: None,
            chunk_size: None,
            chunk_version: None,
            col_version: Some(version),
        });
    }

    if read < 12 {
        return Ok(RwProbe {
            kind: "unknown".to_string(),
            chunk_type: None,
            chunk_size: None,
            chunk_version: None,
            col_version: None,
        });
    }

    let chunk_type = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]);
    let chunk_size = u32::from_le_bytes([buf[4], buf[5], buf[6], buf[7]]);
    let chunk_version = u32::from_le_bytes([buf[8], buf[9], buf[10], buf[11]]);

    let kind = match chunk_type {
        0x10 if chunk_version == RW_VERSION_3_6 => "dff",
        0x16 if chunk_version == RW_VERSION_3_6 => "txd",
        0x10 => "rw-other",
        0x16 => "rw-other",
        _ => "unknown",
    };

    Ok(RwProbe {
        kind: kind.to_string(),
        chunk_type: Some(chunk_type),
        chunk_size: Some(chunk_size),
        chunk_version: Some(chunk_version),
        col_version: None,
    })
}
