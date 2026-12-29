//! GTA San Andreas COL parser — header **and** COL2/COL3 body.
//!
//! Layout verified in Phase 4 over 8,255 real COL2/COL3 entries (see
//! `COL_FORMAT_RESEARCH.md`), implemented with strict bounds, count and
//! memory-limit checks:
//!   header COL2 ends 0x6C, COL3 0x78; offsets relative to `entry start + 4`;
//!   sphere 20 B, box 28 B, vertex 6 B (`i16 / 128`), face 8 B
//!   (`u16 a,b,c`, material u8, light u8), face groups 28 B each followed by a `u32`
//!   count immediately before the face array (records first, count last —
//!   the layout the Phase 4 corpus script verified), 2-byte vertex padding for odd
//!   counts, COL3 shadow mesh = u32 count + separate vertex/face arrays.
//! A malformed body never aborts the archive: the model carries
//! `body_status = "malformed: …"` and `body_supported = false`.
//!
//! `COLL` (v1, Phase 6 P6-7) is decoded from the documented layout in
//! `COLL_COL4_RESEARCH.md`: 72-byte header (bounding radius/center before
//! the bbox — the reverse of COL2/COL3), then sequential `u32` counts for
//! spheres (20 B, radius first), an unknown section (must be 0), boxes
//! (28 B), vertices (12 B raw `f32[3]`) and faces (16 B, `u32` indices +
//! TSurface). The walk must tile the entry **exactly**; any remainder is
//! malformed, never guessed. Bent's Windows corpus run (27 Dec 2026,
//! `COLL_COL4_VALIDATION_REPORT.md`) proved the section layout by exact
//! tiling on every well-formed entry, and exposed the original
//! `peds.col` corruptions documented in `COLL_COL4_RESEARCH.md` §6:
//! sphere surface byte 1 is **not** a 0/1 flag in v1 ped spheres (values
//! 2..12 patterned per sphere index), and a few entries are genuinely
//! corrupt in the shipped file (cop/playert/mwat counts and face
//! indices; male01/fatmale02/b_wom1 missing a header byte, desyncing
//! the walk by one byte). Corrupt entries stay `malformed: …` with no
//! geometry; the archive walk resyncs to the next plausible entry
//! instead of stopping, so entries after a corrupt one are still read.
//! The support claim still waits for the rerun of
//! `scripts/validate-coll-col4.mjs` with these corrections.
//!
//! `COL4` entries stay explicit, not fatal: when the size field lets us
//! skip them safely they become models with
//! `body_status = "unsupported: COL4"`, `body = None` and no decoded header
//! geometry (bbox/sphere stay zero — callers must not draw them). A truly
//! unknown magic is still a format error at the start of the file and a
//! warning (stop) after at least one known entry.
//!
//! Phase 7 P7-1a/1d: one corrupt COL2/COL3 header (non-finite bounds,
//! invalid radius, declared size below the header, over the size limit or
//! past the buffer) is a per-model `malformed: …` result like COLL, never
//! a whole-archive failure when the walk can continue or stop honestly at
//! that model. Index rows carry the validated body status (`ok` =
//! body-valid, `malformed: …`, `unsupported: …`); legacy rows written
//! before P7-1a keep `header-indexed` (header-only, body never validated)
//! until a rescan/backfill revalidates them.

use crate::error::{AppError, AppResult};

/// COLL v1 header end (documented layout, `COLL_COL4_RESEARCH.md` §3).
pub const HEADER_COLL_END: usize = 0x48;
pub const HEADER_COL2_END: usize = 0x6c;
pub const HEADER_COL3_END: usize = 0x78;
pub const SPHERE_BYTES: usize = 20;
pub const BOX_BYTES: usize = 28;
pub const VERTEX_BYTES: usize = 6;
pub const FACE_BYTES: usize = 8;
pub const FACE_GROUP_BYTES: usize = 28;
/// COLL v1 vertex record: raw `f32[3]` (no fixed-point compression).
pub const VERTEX_V1_BYTES: usize = 12;
/// COLL v1 face record: `u32 a, b, c` + 4-byte TSurface.
pub const FACE_V1_BYTES: usize = 16;

/// The single COL size limit (P7-1d), stated once and used everywhere:
/// 64 MiB per declared COL model entry here, per `.col` IMG entry payload
/// in the indexer (`col_index::MAX_COL_ENTRY_BYTES`), per entry payload
/// read (`convert::MAX_PAYLOAD`), and in the validation scripts
/// (`MAX_COL_ENTRY_BYTES` in `scripts/validate-coll-col4.mjs`). Before
/// P7-1d these were 16/64/32/64 MiB, so an entry could be indexed as
/// resolved yet fail to open.
pub const MAX_ENTRY_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_VERTICES: usize = 200_000;
pub const MAX_FACES: usize = 400_000;
pub const MAX_FACE_GROUPS: usize = 10_000;
pub const MAX_SPHERES: usize = 50_000;
pub const MAX_BOXES: usize = 50_000;
pub const MAX_SHADOW_FACES: usize = 200_000;
/// P11-4: cap on models per archive walk (allocation guard).
pub const MAX_MODELS: usize = 100_000;

pub const FLAG_CONES: u32 = 1;
pub const FLAG_NOT_EMPTY: u32 = 2;
pub const FLAG_FACE_GROUPS: u32 = 8;
pub const FLAG_SHADOW_MESH: u32 = 16;
const KNOWN_FLAGS: u32 = FLAG_CONES | FLAG_NOT_EMPTY | FLAG_FACE_GROUPS | FLAG_SHADOW_MESH;

/// Tolerated difference between decoded vertices and the header bounding box
/// (Phase 4 corpus check: 0 samples outside with 0.05 slack).
const BBOX_SLACK: f32 = 0.05;

#[derive(Debug, Clone, PartialEq)]
pub struct ColSphere {
    pub center: [f32; 3],
    pub radius: f32,
    /// 4 raw TSurface bytes: material, flag, brightness, light.
    pub surface: [u8; 4],
}

#[derive(Debug, Clone, PartialEq)]
pub struct ColBox {
    pub min: [f32; 3],
    pub max: [f32; 3],
    pub surface: [u8; 4],
}

#[derive(Debug, Clone, PartialEq)]
pub struct ColFace {
    pub indices: [u16; 3],
    pub material: u8,
    pub light: u8,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ColFaceGroup {
    pub min: [f32; 3],
    pub max: [f32; 3],
    pub start_face: u16,
    pub end_face: u16,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ColShadowMesh {
    pub vertices: Vec<[f32; 3]>,
    pub faces: Vec<ColFace>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct ColBody {
    pub flags: u32,
    pub spheres: Vec<ColSphere>,
    pub boxes: Vec<ColBox>,
    pub vertices: Vec<[f32; 3]>,
    pub faces: Vec<ColFace>,
    pub face_groups: Vec<ColFaceGroup>,
    pub shadow: Option<ColShadowMesh>,
    /// 2-byte alignment padding after an odd vertex count (0 or 2).
    pub padding_bytes: usize,
    /// Bytes left after the last section (0 for every real corpus entry).
    pub trailing_bytes: usize,
    /// Axis samples outside the header bounding box (+0.05 slack).
    pub vertices_outside_bbox: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ColModel {
    pub magic: String,
    pub name: String,
    pub model_id: u16,
    pub flags: u32,
    pub bbox_min: [f32; 3],
    pub bbox_max: [f32; 3],
    pub bounding_sphere: [f32; 4],
    pub num_spheres: u16,
    pub num_boxes: u16,
    pub num_faces: u16,
    /// True when the collision body was decoded (COLL/COL2/COL3 valid layout).
    pub body_supported: bool,
    /// `"ok"`, `"malformed: <reason>"` or `"unsupported: <reason>"`.
    pub body_status: String,
    /// Body length after the known header (COLL 0x48, COL2 0x6C, COL3 0x78).
    /// For unsupported COL4 entries there is no verified header end, so this
    /// is the declared payload size after the 8-byte FourCC+size prefix.
    pub body_bytes: usize,
    pub body: Option<ColBody>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ColArchive {
    pub magic: String,
    pub models: Vec<ColModel>,
    pub warnings: Vec<String>,
}

impl ColModel {
    pub fn vertex_count(&self) -> usize {
        self.body.as_ref().map(|b| b.vertices.len()).unwrap_or(0)
    }
    pub fn face_count(&self) -> usize {
        self.body.as_ref().map(|b| b.faces.len()).unwrap_or(0)
    }
    pub fn face_group_count(&self) -> usize {
        self.body.as_ref().map(|b| b.face_groups.len()).unwrap_or(0)
    }
    pub fn shadow_face_count(&self) -> usize {
        self.body
            .as_ref()
            .and_then(|b| b.shadow.as_ref())
            .map(|s| s.faces.len())
            .unwrap_or(0)
    }
}

/// The three honest COL body states (P7-1a). `HeaderOnly` covers a
/// readable header whose body was not validated (`header-indexed` legacy
/// index rows) or cannot be decoded (`unsupported: COL4`); only
/// `BodyValid` counts as resolved anywhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColBodyState {
    BodyValid,
    HeaderOnly,
    Malformed,
}

pub fn classify_body_status(body_status: &str) -> ColBodyState {
    if body_status == "ok" {
        ColBodyState::BodyValid
    } else if body_status.starts_with("malformed") {
        ColBodyState::Malformed
    } else {
        // "header-indexed", "unsupported: …", and any unknown legacy text:
        // the body was not proven valid, so it is never body-valid.
        ColBodyState::HeaderOnly
    }
}

fn u16_at(d: &[u8], off: usize) -> Result<u16, String> {
    if off + 2 > d.len() {
        return Err(format!("u16 di 0x{off:X} di luar entry ({} byte)", d.len()));
    }
    Ok(u16::from_le_bytes([d[off], d[off + 1]]))
}

fn u32_at(d: &[u8], off: usize) -> Result<u32, String> {
    if off + 4 > d.len() {
        return Err(format!("u32 di 0x{off:X} di luar entry ({} byte)", d.len()));
    }
    Ok(u32::from_le_bytes([d[off], d[off + 1], d[off + 2], d[off + 3]]))
}

fn f32_at(d: &[u8], off: usize) -> Result<f32, String> {
    Ok(f32::from_bits(u32_at(d, off)?))
}

fn i16_at(d: &[u8], off: usize) -> Result<i16, String> {
    if off + 2 > d.len() {
        return Err(format!("i16 di 0x{off:X} di luar entry"));
    }
    Ok(i16::from_le_bytes([d[off], d[off + 1]]))
}

fn vec3_at(d: &[u8], off: usize) -> Result<[f32; 3], String> {
    Ok([f32_at(d, off)?, f32_at(d, off + 4)?, f32_at(d, off + 8)?])
}

struct ParsedHeader {
    magic: String,
    name: String,
    model_id: u16,
    bbox_min: [f32; 3],
    bbox_max: [f32; 3],
    sphere_center: [f32; 3],
    sphere_radius: f32,
    num_spheres: u16,
    num_boxes: u16,
    num_faces: u16,
    flags: u32,
    off_spheres: u32,
    off_boxes: u32,
    off_vertices: u32,
    off_faces: u32,
    num_shadow_faces: u32,
    off_shadow_vertices: u32,
    off_shadow_faces: u32,
}

/// Magics whose body layout is not decoded: the entry is skipped via its
/// size field and reported as an explicit unsupported model instead of
/// aborting the whole archive. Since P6-7 that is COL4 only — COLL v1 has
/// a documented-layout parser (corpus claim still pending, see module doc).
fn unsupported_reason(magic: &str) -> Option<&'static str> {
    match magic {
        "COL4" => Some("unsupported: COL4"),
        _ => None,
    }
}

fn is_known_magic(magic: &str) -> bool {
    magic == "COLL" || magic == "COL2" || magic == "COL3" || unsupported_reason(magic).is_some()
}

/// Name (0x08, NUL-terminated, printable only) and header Model ID
/// (0x1E; 0 = unknown for COL4, whose layout at that offset is
/// unverified) read without trusting the rest of the header.
fn entry_name_id(entry: &[u8], magic: &str) -> (String, u16) {
    let name = if entry.len() >= 30 {
        let raw = &entry[8..30];
        let nul = raw.iter().position(|b| *b == 0).unwrap_or(raw.len());
        if raw[..nul].iter().all(|b| (0x20..0x7f).contains(b)) {
            raw[..nul].iter().map(|b| *b as char).collect()
        } else {
            String::new()
        }
    } else {
        String::new()
    };
    let model_id = if magic != "COL4" && entry.len() >= 0x20 {
        u16::from_le_bytes([entry[0x1e], entry[0x1f]])
    } else {
        0
    };
    (name, model_id)
}

/// Placeholder model with no geometry: bbox/bounding sphere/flags/counts
/// stay zero because nothing about the body was proven — inventing
/// geometry would be worse than reporting none. Used for COL4
/// (`unsupported: …`) and for per-model `malformed: …` header failures
/// (P7-1d), so one corrupt header never aborts the archive walk.
fn placeholder_model(entry: &[u8], magic: &str, body_status: String, size: usize) -> ColModel {
    let (name, model_id) = entry_name_id(entry, magic);
    ColModel {
        magic: magic.to_string(),
        name,
        model_id,
        flags: 0,
        bbox_min: [0.0; 3],
        bbox_max: [0.0; 3],
        bounding_sphere: [0.0; 4],
        num_spheres: 0,
        num_boxes: 0,
        num_faces: 0,
        body_supported: false,
        body_status,
        body_bytes: size,
        body: None,
    }
}

fn malformed_model(entry: &[u8], magic: &str, reason: String, size: usize) -> ColModel {
    placeholder_model(entry, magic, format!("malformed: {reason}"), size)
}

/// One index row of a COL archive walk (Phase 6 P6-2 index, Phase 7
/// P7-1a body validation).
///
/// `body_status` is the validated state of this model: `"ok"` =
/// body-valid (the full body parser accepted it), `"malformed: …"` =
/// header or body corrupt (including the documented known-corrupt COLL
/// entries), `"unsupported: COL4"` = header-only, body not decodable.
/// Rows persisted before P7-1a carry `"header-indexed"` (header-only,
/// body never validated) until a rescan/backfill rewrites them; only
/// `"ok"` counts as resolved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ColHeaderIndex {
    pub magic: String,
    pub name: String,
    /// Header Model ID at 0x1E (documented for COLL/COL2/COL3; for COLL not
    /// yet corpus-verified, so name-first resolution records any mismatch).
    /// For COL4 that offset is unverified, so the id is reported as 0
    /// (unknown) instead of trusting the bytes.
    pub model_id: u16,
    /// Byte offset of this model inside the COL entry payload.
    pub offset_bytes: usize,
    /// Bytes this model occupies inside the payload (8-byte FourCC+size
    /// prefix + declared payload; clamped to the buffer for a truncated
    /// or over-limit tail entry, whose status is malformed).
    pub size_bytes: usize,
    pub body_status: String,
}

impl ColHeaderIndex {
    pub fn state(&self) -> ColBodyState {
        classify_body_status(&self.body_status)
    }
    pub fn is_body_valid(&self) -> bool {
        self.state() == ColBodyState::BodyValid
    }
    pub fn is_malformed(&self) -> bool {
        self.state() == ColBodyState::Malformed
    }
    pub fn is_unsupported(&self) -> bool {
        self.body_status.starts_with("unsupported")
    }
}

/// Plausible entry start for walk resync after a corrupt entry desyncs
/// the declared-size walk (original `peds.col`: male01/fatmale02/b_wom1
/// are missing one header byte, so the walk lands one byte past the next
/// entry — `COLL_COL4_RESEARCH.md` §6). A candidate must have a known
/// magic, a declared size that fits the buffer and covers at least the
/// version header, a non-empty printable name, and must end exactly at
/// EOF, zero padding, or another known magic. That
/// combination makes a magic string inside a body an implausible hit.
fn plausible_entry_end(buf: &[u8], offset: usize) -> Option<usize> {
    if offset + 8 > buf.len() {
        return None;
    }
    let magic = std::str::from_utf8(&buf[offset..offset + 4]).ok()?;
    if !is_known_magic(magic) {
        return None;
    }
    let size = u32::from_le_bytes([
        buf[offset + 4],
        buf[offset + 5],
        buf[offset + 6],
        buf[offset + 7],
    ]) as usize;
    if size > MAX_ENTRY_BYTES {
        return None;
    }
    let total = 8usize.checked_add(size)?;
    let header_min = match magic {
        "COLL" => HEADER_COLL_END,
        "COL2" => HEADER_COL2_END,
        "COL3" => HEADER_COL3_END,
        _ => 0x20, // COL4: name/model-id area only, layout unverified
    };
    if total < header_min || offset + total > buf.len() {
        return None;
    }
    let entry = &buf[offset..offset + total];
    let raw_name = &entry[8..30];
    let nul = raw_name.iter().position(|b| *b == 0).unwrap_or(raw_name.len());
    if nul == 0 || !raw_name[..nul].iter().all(|b| (0x20..0x7f).contains(b)) {
        return None;
    }
    // Header bounds are deliberately not checked here: the resync target
    // may itself be a missing-byte corrupt entry (b_wom1 in peds.col)
    // whose shifted bounds are garbage; it must still be found and then
    // reported malformed by the real parser. Name + size + end alignment
    // is the plausibility evidence.
    let end = offset + total;
    // End alignment may be off by one for a missing-byte corrupt entry
    // (its declared size counts the missing byte, so the next entry
    // starts at end - 1); accept both alignments.
    let aligned = |at: usize| {
        at == buf.len()
            || buf[at..].iter().all(|b| *b == 0)
            || (at + 4 <= buf.len()
                && std::str::from_utf8(&buf[at..at + 4])
                    .map(is_known_magic)
                    .unwrap_or(false))
    };
    if aligned(end) || (end > offset && aligned(end - 1)) {
        Some(end)
    } else {
        None
    }
}

/// Finds the next plausible entry start after the walk desynced at
/// `failed_offset` (unknown magic there). The search starts a few bytes
/// before the failure point — a missing-byte corrupt entry makes the
/// walk land one byte *past* the next entry — but never at or before
/// `min_offset` (the previous entry start), so a magic inside the
/// previous body cannot rewind the walk into it. Bounded search window;
/// `None` means the walk stops honestly at the failure point.
fn find_resync(buf: &[u8], failed_offset: usize, min_offset: usize) -> Option<usize> {
    const SEARCH_WINDOW: usize = 1024 * 1024;
    let start = failed_offset.saturating_sub(8).max(min_offset);
    let stop = buf
        .len()
        .saturating_sub(8)
        .min(failed_offset.saturating_add(SEARCH_WINDOW));
    let mut candidate = start;
    while candidate <= stop {
        if candidate != failed_offset && plausible_entry_end(buf, candidate).is_some() {
            return Some(candidate);
        }
        candidate += 1;
    }
    None
}

/// Index rows plus walk warnings (resync skips, truncated tail, unknown
/// magic, empty/zero payload). The indexer persists the warnings as the
/// entry status detail so a partial walk is never presented as complete.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ColHeaderIndexReport {
    pub rows: Vec<ColHeaderIndex>,
    pub warnings: Vec<String>,
}

/// Validated index of a COL archive: one row per model, walking declared
/// sizes and running the full body parser per model (geometry is
/// discarded; only the status is kept). A corrupt header/body becomes a
/// malformed row and the walk continues at the next declared entry; a
/// declared size past the buffer or over the unified 64 MiB limit becomes
/// a malformed row and the walk stops there honestly (warning recorded).
/// At an unknown magic it first tries to resync to the next plausible
/// entry (corrupt-entry desync in the original `peds.col`).
pub fn header_index_detailed(buf: &[u8]) -> ColHeaderIndexReport {
    let (walked, warnings) = walk_archive(buf);
    let rows = walked
        .into_iter()
        .map(|(offset_bytes, size_bytes, model)| ColHeaderIndex {
            magic: model.magic,
            name: model.name.trim().to_string(),
            model_id: model.model_id,
            offset_bytes,
            size_bytes,
            body_status: model.body_status,
        })
        .collect();
    ColHeaderIndexReport { rows, warnings }
}

pub fn header_index(buf: &[u8]) -> Vec<ColHeaderIndex> {
    header_index_detailed(buf).rows
}

/// (model name, model id) per validated index row. Kept for the legacy
/// archive scan fallback; new code uses [`header_index_detailed`], which
/// also carries magic/offset/body_status and walk warnings.
pub fn model_index(buf: &[u8]) -> Vec<(String, u16)> {
    header_index(buf)
        .into_iter()
        .map(|row| (row.name, row.model_id))
        .collect()
}

/// Parses one COL model entry (COLL/COL2/COL3 body decoded; COL4 explicit
/// unsupported). Every header/body failure is a `malformed: …` model with
/// no geometry (P7-1d) — this function never fails the archive.
fn parse_single_model(entry: &[u8], magic: &str, size: usize) -> ColModel {
    if let Some(reason) = unsupported_reason(magic) {
        return placeholder_model(entry, magic, reason.to_string(), size);
    }
    if magic == "COLL" {
        return parse_coll_model(entry, size);
    }
    let header_end = if magic == "COL3" {
        HEADER_COL3_END
    } else {
        HEADER_COL2_END
    };
    if entry.len() < header_end {
        return malformed_model(
            entry,
            magic,
            format!(
                "header {magic} terpotong ({} byte, perlu {header_end})",
                entry.len()
            ),
            size,
        );
    }
    let header = match parse_header(entry, magic) {
        Ok(header) => header,
        Err(reason) => return malformed_model(entry, magic, reason, size),
    };
    let (body, body_status) = match parse_body(entry, &header, header_end) {
        Ok(body) => (Some(body), "ok".to_string()),
        Err(reason) => (None, format!("malformed: {reason}")),
    };
    ColModel {
        magic: header.magic,
        name: header.name,
        model_id: header.model_id,
        flags: header.flags,
        bbox_min: header.bbox_min,
        bbox_max: header.bbox_max,
        bounding_sphere: [
            header.sphere_center[0],
            header.sphere_center[1],
            header.sphere_center[2],
            header.sphere_radius,
        ],
        num_spheres: header.num_spheres,
        num_boxes: header.num_boxes,
        num_faces: header.num_faces,
        body_supported: body.is_some(),
        body_status,
        body_bytes: entry.len().saturating_sub(header_end),
        body,
    }
}

/// Shared archive walk for [`parse`] and [`header_index_detailed`]:
/// (offset, bytes occupied in buffer, model) per entry plus warnings.
/// Per-model failures never abort the walk (P7-1d); the walk only stops
/// where continuing would require inventing bytes (declared size past
/// the buffer, unknown magic with no plausible resync, truncated tail),
/// and every such stop is a recorded warning.
fn walk_archive(buf: &[u8]) -> (Vec<(usize, usize, ColModel)>, Vec<String>) {
    let mut models: Vec<(usize, usize, ColModel)> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    if buf.is_empty() {
        warnings.push("payload COL kosong (0 byte); tidak ada model".to_string());
        return (models, warnings);
    }
    if buf.iter().all(|b| *b == 0) {
        warnings.push(format!(
            "payload COL {} byte semua nol (padding); tidak ada model",
            buf.len()
        ));
        return (models, warnings);
    }
    let mut offset = 0usize;
    let mut prev_entry_start = 0usize;
    while offset + 8 <= buf.len() {
        if models.len() >= MAX_MODELS {
            warnings.push(format!(
                "jumlah model melebihi batas {MAX_MODELS}; walk berhenti di offset {offset}"
            ));
            break;
        }
        let entry_magic = String::from_utf8_lossy(&buf[offset..offset + 4]).to_string();
        if !is_known_magic(&entry_magic) {
            // IMG sector padding after the last entry is all zeros; that is
            // expected layout, not a format problem worth warning about.
            if buf[offset..].iter().all(|b| *b == 0) {
                break;
            }
            // A corrupt entry can desync the declared-size walk (original
            // peds.col missing-byte headers land one byte past the next
            // entry). Resync to the next plausible entry instead of
            // losing every model after the corrupt one; the skip is
            // reported, never silent.
            match find_resync(buf, offset, prev_entry_start + 8) {
                Some(resumed) => {
                    warnings.push(format!(
                        "walk desync at {offset} (unknown magic '{entry_magic}'); resynced to plausible entry at {resumed}"
                    ));
                    offset = resumed;
                    continue;
                }
                None => {
                    warnings.push(format!(
                        "trailing bytes at {offset} start with unknown magic '{entry_magic}' (expected COLL/COL2/COL3/COL4); no plausible entry found, stopped"
                    ));
                    break;
                }
            }
        }
        prev_entry_start = offset;
        let size = u32::from_le_bytes([
            buf[offset + 4],
            buf[offset + 5],
            buf[offset + 6],
            buf[offset + 7],
        ]) as usize;
        let available = buf.len() - offset;
        let total = 8usize.saturating_add(size);
        if size > MAX_ENTRY_BYTES {
            // Over the unified limit: this model is malformed, neighbours
            // are not. Continue only when the declared stride still lands
            // inside the buffer; otherwise stop honestly at this model.
            let occupied = total.min(available);
            models.push((
                offset,
                occupied,
                malformed_model(
                    &buf[offset..offset + occupied],
                    &entry_magic,
                    format!(
                        "ukuran deklarasi {size} byte melebihi batas COL {MAX_ENTRY_BYTES} byte"
                    ),
                    size,
                ),
            ));
            if total > available {
                warnings.push(format!(
                    "entry {entry_magic} di {offset} deklarasi {size} byte melebihi batas dan buffer; walk berhenti di model malformed ini"
                ));
                offset = buf.len();
                break;
            }
            offset += total;
            continue;
        }
        if total > available {
            models.push((
                offset,
                available,
                malformed_model(
                    &buf[offset..],
                    &entry_magic,
                    format!(
                        "entry terpotong: deklarasi stride {total} byte, sisa payload {available} byte"
                    ),
                    size,
                ),
            ));
            warnings.push(format!(
                "entry {entry_magic} di {offset} terpotong (stride {total} > sisa {available}); walk berhenti di model malformed ini"
            ));
            offset = buf.len();
            break;
        }
        let entry = &buf[offset..offset + total];
        models.push((offset, total, parse_single_model(entry, &entry_magic, size)));
        offset += total;
    }
    if offset < buf.len() && buf[offset..].iter().any(|b| *b != 0) {
        warnings.push(format!(
            "sisa {} byte terpotong di offset {offset} (kurang dari header 8 byte); tidak ada model ditebak dari sisa ini",
            buf.len() - offset
        ));
    }
    (models, warnings)
}

/// Parses a COL archive (COLL/COL2/COL3 bodies decoded; COL4 entries are
/// explicit unsupported models; mixed versions allowed per file). One
/// corrupt header/body is a per-model malformed result (P7-1d); only a
/// payload with no identifiable first entry at all (too small, unknown
/// first magic, all padding) is an archive-level format error.
pub fn parse(buf: &[u8]) -> AppResult<ColArchive> {
    if buf.len() < 8 {
        return Err(AppError::Format("COL payload too small".to_string()));
    }
    let first_magic = String::from_utf8_lossy(&buf[..4]).to_string();
    if !is_known_magic(&first_magic) {
        return Err(AppError::Format(format!(
            "unsupported COL magic '{first_magic}' (expected COLL, COL2, COL3 or COL4)"
        )));
    }
    let (walked, warnings) = walk_archive(buf);
    let models: Vec<ColModel> = walked.into_iter().map(|(_, _, model)| model).collect();
    if models.is_empty() {
        return Err(AppError::Format("COL file contains no models".to_string()));
    }
    Ok(ColArchive {
        magic: first_magic,
        models,
        warnings,
    })
}


/// Parses one COLL v1 entry from the documented layout
/// (`COLL_COL4_RESEARCH.md` §3, not yet corpus-verified locally). Every
/// failure is a `malformed: …` model with no geometry — the archive walk
/// continues at the next entry via the declared size.
fn parse_coll_model(entry: &[u8], size: usize) -> ColModel {
    let name = if entry.len() >= 30 {
        let raw = &entry[8..30];
        let nul = raw.iter().position(|b| *b == 0).unwrap_or(raw.len());
        raw[..nul].iter().map(|b| *b as char).collect()
    } else {
        String::new()
    };
    // Documented at the same 0x1E offset as COL2/COL3 ("if not valid, name
    // is used"); read as-is, never invented. Name-first resolution records
    // any mismatch against the IDE Model ID.
    let model_id = if entry.len() >= 0x20 {
        u16::from_le_bytes([entry[0x1e], entry[0x1f]])
    } else {
        0
    };
    let mut model = ColModel {
        magic: "COLL".to_string(),
        name,
        model_id,
        flags: 0, // v1 has no flags field
        bbox_min: [0.0; 3],
        bbox_max: [0.0; 3],
        bounding_sphere: [0.0; 4],
        num_spheres: 0,
        num_boxes: 0,
        num_faces: 0,
        body_supported: false,
        body_status: String::new(),
        body_bytes: entry.len().saturating_sub(HEADER_COLL_END),
        body: None,
    };
    if entry.len() < HEADER_COLL_END {
        model.body_status = format!(
            "malformed: header COLL terpotong ({} byte, perlu {HEADER_COLL_END})",
            entry.len()
        );
        model.body_bytes = size;
        return model;
    }
    // TBounds v1 order: radius, center, min, max (reverse of COL2/COL3).
    let radius = f32_at(entry, 0x20).unwrap_or(f32::NAN);
    let center = vec3_at(entry, 0x24).unwrap_or([f32::NAN; 3]);
    let bbox_min = vec3_at(entry, 0x30).unwrap_or([f32::NAN; 3]);
    let bbox_max = vec3_at(entry, 0x3c).unwrap_or([f32::NAN; 3]);
    let header_finite = radius.is_finite()
        && radius >= 0.0
        && center
            .iter()
            .chain(bbox_min.iter())
            .chain(bbox_max.iter())
            .all(|v| v.is_finite());
    if !header_finite {
        model.body_status =
            "malformed: bounding COLL non-finite atau radius negatif".to_string();
        return model;
    }
    model.bbox_min = bbox_min;
    model.bbox_max = bbox_max;
    model.bounding_sphere = [center[0], center[1], center[2], radius];

    match parse_coll_body(entry, &bbox_min, &bbox_max) {
        Ok(body) => {
            // Header count fields are u16 in the shared model shape; v1
            // counts are u32, so saturate instead of wrapping. The body
            // itself always carries the true counts.
            let sat = |n: usize| u16::try_from(n).unwrap_or(u16::MAX);
            model.num_spheres = sat(body.spheres.len());
            model.num_boxes = sat(body.boxes.len());
            model.num_faces = sat(body.faces.len());
            model.body_supported = true;
            model.body_status = "ok".to_string();
            model.body = Some(body);
        }
        Err(reason) => {
            model.body_status = format!("malformed: {reason}");
        }
    }
    model
}

/// Sequential COLL v1 body walk: spheres, unknown (must be 0), boxes,
/// vertices, faces — each a `u32` count followed by its array. The walk
/// must end exactly at the entry end (tiling exact); anything else is a
/// descriptive error and no geometry is produced.
fn parse_coll_body(
    entry: &[u8],
    bbox_min: &[f32; 3],
    bbox_max: &[f32; 3],
) -> Result<ColBody, String> {
    let end = entry.len();
    let mut cursor = HEADER_COLL_END;

    fn read_count(entry: &[u8], cursor: &mut usize, what: &str) -> Result<usize, String> {
        let count = u32_at(entry, *cursor).map_err(|_| {
            format!(
                "count {what} COLL terpotong di offset {} (entry {} byte)",
                *cursor,
                entry.len()
            )
        })? as usize;
        *cursor += 4;
        Ok(count)
    }
    fn take(
        cursor: &mut usize,
        count: usize,
        record: usize,
        end: usize,
        what: &str,
    ) -> Result<usize, String> {
        let bytes = count
            .checked_mul(record)
            .ok_or_else(|| format!("array {what} COLL overflow"))?;
        let start = *cursor;
        let stop = start
            .checked_add(bytes)
            .ok_or_else(|| format!("array {what} COLL overflow"))?;
        if stop > end {
            return Err(format!(
                "array {what} COLL [{start}..{stop}) melewati akhir entry {end}; tiling gagal"
            ));
        }
        *cursor = stop;
        Ok(start)
    }

    // --- spheres (radius first, unlike COL2/COL3) ---------------------------
    let ns = read_count(entry, &mut cursor, "sphere")?;
    if ns > MAX_SPHERES {
        return Err(format!("jumlah sphere {ns} melebihi batas {MAX_SPHERES}"));
    }
    let spheres_start = take(&mut cursor, ns, SPHERE_BYTES, end, "sphere")?;
    let mut spheres = Vec::with_capacity(ns);
    for i in 0..ns {
        let p = spheres_start + i * SPHERE_BYTES;
        let radius = f32_at(entry, p)?;
        let center = vec3_at(entry, p + 4)?;
        if !center.iter().all(|v| v.is_finite()) || !radius.is_finite() || radius < 0.0 {
            return Err(format!("sphere #{i} non-finite atau radius negatif"));
        }
        // Surface byte 1 is NOT a 0/1 flag in COLL v1 ped spheres: Bent's
        // corpus run showed values 2..12 patterned per sphere index across
        // playert/mwat/fbi/medic/fireman (body-part-like ids), in entries
        // whose tiling is otherwise exact. The COL2/COL3 corpus rule
        // (flag <= 1, 8,255 entries) does not transfer to v1; the byte is
        // recorded as-is. See COLL_COL4_RESEARCH.md §6.
        let surface = [entry[p + 16], entry[p + 17], entry[p + 18], entry[p + 19]];
        spheres.push(ColSphere { center, radius, surface });
    }

    // --- unknown section (documented as 0; record size unknown) -------------
    let unknown = read_count(entry, &mut cursor, "unknown")?;
    if unknown != 0 {
        return Err(format!(
            "section unknown COLL berisi {unknown} (terdokumentasi 0, ukuran record tidak dikenal; tidak ditebak)"
        ));
    }

    // --- boxes ----------------------------------------------------------------
    let nb = read_count(entry, &mut cursor, "box")?;
    if nb > MAX_BOXES {
        return Err(format!("jumlah box {nb} melebihi batas {MAX_BOXES}"));
    }
    let boxes_start = take(&mut cursor, nb, BOX_BYTES, end, "box")?;
    let mut boxes = Vec::with_capacity(nb);
    for i in 0..nb {
        let p = boxes_start + i * BOX_BYTES;
        let min = vec3_at(entry, p)?;
        let max = vec3_at(entry, p + 12)?;
        if !min.iter().chain(max.iter()).all(|v| v.is_finite()) {
            return Err(format!("box #{i} non-finite"));
        }
        for k in 0..3 {
            if min[k] > max[k] + 1e-4 {
                return Err(format!("box #{i} min > max pada sumbu {k}"));
            }
        }
        let surface = [entry[p + 24], entry[p + 25], entry[p + 26], entry[p + 27]];
        boxes.push(ColBox { min, max, surface });
    }

    // --- vertices (raw f32[3]) -------------------------------------------------
    let nv = read_count(entry, &mut cursor, "vertex")?;
    if nv > MAX_VERTICES {
        return Err(format!("jumlah vertex {nv} melebihi batas {MAX_VERTICES}"));
    }
    let vertices_start = take(&mut cursor, nv, VERTEX_V1_BYTES, end, "vertex")?;
    let mut vertices = Vec::with_capacity(nv);
    let mut vertices_outside_bbox = 0usize;
    for i in 0..nv {
        let p = vertices_start + i * VERTEX_V1_BYTES;
        let v = vec3_at(entry, p)?;
        if !v.iter().all(|c| c.is_finite()) {
            return Err(format!("vertex #{i} non-finite"));
        }
        for k in 0..3 {
            if v[k] < bbox_min[k] - BBOX_SLACK || v[k] > bbox_max[k] + BBOX_SLACK {
                vertices_outside_bbox += 1;
            }
        }
        vertices.push(v);
    }

    // --- faces (u32 indices + TSurface) ----------------------------------------
    let nf = read_count(entry, &mut cursor, "face")?;
    if nf > MAX_FACES {
        return Err(format!("jumlah face {nf} melebihi batas {MAX_FACES}"));
    }
    let faces_start = take(&mut cursor, nf, FACE_V1_BYTES, end, "face")?;
    let mut faces = Vec::with_capacity(nf);
    for f in 0..nf {
        let p = faces_start + f * FACE_V1_BYTES;
        let raw = [u32_at(entry, p)?, u32_at(entry, p + 4)?, u32_at(entry, p + 8)?];
        let mut indices = [0u16; 3];
        for (k, idx) in raw.iter().enumerate() {
            if *idx as usize >= nv {
                return Err(format!("face #{f} mereferensikan vertex {idx} di luar {nv}"));
            }
            indices[k] = u16::try_from(*idx).map_err(|_| {
                format!("face #{f} indeks vertex {idx} melebihi u16 payload; tidak dipotong")
            })?;
        }
        let surface = [entry[p + 12], entry[p + 13], entry[p + 14], entry[p + 15]];
        faces.push(ColFace {
            indices,
            material: surface[0],
            light: surface[3],
        });
    }

    if cursor != end {
        return Err(format!(
            "tiling COLL tidak exact: walk berakhir di {cursor}, entry {end} byte ({} byte sisa tidak terhitung)",
            end - cursor
        ));
    }

    let mut warnings = Vec::new();
    if vertices_outside_bbox > 0 {
        warnings.push(format!(
            "{vertices_outside_bbox} sampel sumbu vertex di luar bounding box header"
        ));
    }
    // P11-4 diagnostics: degenerate triangles and face-group spatial
    // coverage are reported, never silently accepted or "fixed".
    let degenerate = faces
        .iter()
        .filter(|f| f.indices[0] == f.indices[1] || f.indices[1] == f.indices[2] || f.indices[0] == f.indices[2])
        .count();
    if degenerate > 0 {
        warnings.push(format!("{degenerate} face degenerat (indeks vertex berulang)"));
    }
    let bad_box_flag = boxes.iter().filter(|b| b.surface[1] > 1).count();
    if bad_box_flag > 0 {
        warnings.push(format!(
            "{bad_box_flag} box dengan flag surface > 1 (dicatat apa adanya)"
        ));
    }
    Ok(ColBody {
        flags: 0,
        spheres,
        boxes,
        vertices,
        faces,
        face_groups: Vec::new(),
        shadow: None,
        padding_bytes: 0,
        trailing_bytes: 0,
        vertices_outside_bbox,
        warnings,
    })
}

fn parse_header(entry: &[u8], magic: &str) -> Result<ParsedHeader, String> {
    let name_raw = &entry[8..30];
    let nul = name_raw.iter().position(|b| *b == 0).unwrap_or(name_raw.len());
    let name: String = name_raw[..nul].iter().map(|b| *b as char).collect();
    let bbox_min = vec3_at(entry, 0x20)?;
    let bbox_max = vec3_at(entry, 0x2c)?;
    let sphere_center = vec3_at(entry, 0x38)?;
    let sphere_radius = f32_at(entry, 0x44)?;
    for v in bbox_min
        .iter()
        .chain(bbox_max.iter())
        .chain(sphere_center.iter())
    {
        if !v.is_finite() {
            return Err(format!(
                "header COL '{name}' bounding non-finite"
            ));
        }
    }
    if !sphere_radius.is_finite() || sphere_radius < 0.0 {
        return Err(format!(
            "header COL '{name}' radius sphere tidak valid {sphere_radius}"
        ));
    }
    let is_col3 = magic == "COL3";
    Ok(ParsedHeader {
        magic: magic.to_string(),
        name,
        model_id: u16::from_le_bytes([entry[0x1e], entry[0x1f]]),
        bbox_min,
        bbox_max,
        sphere_center,
        sphere_radius,
        num_spheres: u16::from_le_bytes([entry[0x48], entry[0x49]]),
        num_boxes: u16::from_le_bytes([entry[0x4a], entry[0x4b]]),
        num_faces: u16::from_le_bytes([entry[0x4c], entry[0x4d]]),
        flags: u32_at(entry, 0x50)?,
        off_spheres: u32_at(entry, 0x54)?,
        off_boxes: u32_at(entry, 0x58)?,
        off_vertices: u32_at(entry, 0x60)?,
        off_faces: u32_at(entry, 0x64)?,
        num_shadow_faces: if is_col3 {
            u32_at(entry, 0x6c)?
        } else {
            0
        },
        off_shadow_vertices: if is_col3 {
            u32_at(entry, 0x70)?
        } else {
            0
        },
        off_shadow_faces: if is_col3 {
            u32_at(entry, 0x74)?
        } else {
            0
        },
    })
}

/// Decodes the collision body. Every failure is a descriptive string; the
/// caller records it in `body_status` and leaves `body = None`.
fn parse_body(entry: &[u8], h: &ParsedHeader, header_end: usize) -> Result<ColBody, String> {
    let end = entry.len();
    let abs = |rel: u32| -> Result<usize, String> {
        (rel as usize)
            .checked_add(4)
            .ok_or_else(|| "offset overflow".to_string())
    };
    let mut warnings: Vec<String> = Vec::new();
    if h.flags & !KNOWN_FLAGS != 0 {
        warnings.push(format!("flag bits 0x{:X} tidak dikenal", h.flags & !KNOWN_FLAGS));
    }
    if h.flags & FLAG_CONES != 0 {
        warnings.push("flag cones (bit 1) diset; data line/cone tidak didukung".to_string());
    }

    // --- spheres -------------------------------------------------------------
    let ns = h.num_spheres as usize;
    if ns > MAX_SPHERES {
        return Err(format!("jumlah sphere {ns} melebihi batas {MAX_SPHERES}"));
    }
    let mut spheres = Vec::with_capacity(ns);
    if ns > 0 {
        let start = abs(h.off_spheres)?;
        let bytes = ns * SPHERE_BYTES;
        let stop = start
            .checked_add(bytes)
            .ok_or_else(|| "array sphere overflow".to_string())?;
        if start < header_end || stop > end {
            return Err(format!(
                "array sphere [{start}..{stop}) di luar entry (header {header_end}, entry {end})"
            ));
        }
        for i in 0..ns {
            let p = start + i * SPHERE_BYTES;
            let center = vec3_at(entry, p)?;
            let radius = f32_at(entry, p + 12)?;
            if !center.iter().all(|v| v.is_finite()) || !radius.is_finite() || radius < 0.0 {
                return Err(format!("sphere #{i} non-finite atau radius negatif"));
            }
            let surface = [entry[p + 16], entry[p + 17], entry[p + 18], entry[p + 19]];
            if surface[1] > 1 {
                return Err(format!("sphere #{i} flag surface {} (harus 0/1)", surface[1]));
            }
            spheres.push(ColSphere { center, radius, surface });
        }
    }

    // --- boxes ---------------------------------------------------------------
    let nb = h.num_boxes as usize;
    if nb > MAX_BOXES {
        return Err(format!("jumlah box {nb} melebihi batas {MAX_BOXES}"));
    }
    let mut boxes = Vec::with_capacity(nb);
    if nb > 0 {
        let start = abs(h.off_boxes)?;
        let bytes = nb * BOX_BYTES;
        let stop = start
            .checked_add(bytes)
            .ok_or_else(|| "array box overflow".to_string())?;
        if start < header_end || stop > end {
            return Err(format!(
                "array box [{start}..{stop}) di luar entry (header {header_end}, entry {end})"
            ));
        }
        for i in 0..nb {
            let p = start + i * BOX_BYTES;
            let min = vec3_at(entry, p)?;
            let max = vec3_at(entry, p + 12)?;
            if !min.iter().chain(max.iter()).all(|v| v.is_finite()) {
                return Err(format!("box #{i} non-finite"));
            }
            for k in 0..3 {
                if min[k] > max[k] + 1e-4 {
                    return Err(format!("box #{i} min > max pada sumbu {k}"));
                }
            }
            let surface = [entry[p + 24], entry[p + 25], entry[p + 26], entry[p + 27]];
            boxes.push(ColBox { min, max, surface });
        }
    }

    // --- mesh ----------------------------------------------------------------
    let faces_n = h.num_faces as usize;
    if faces_n > MAX_FACES {
        return Err(format!("jumlah face {faces_n} melebihi batas {MAX_FACES}"));
    }
    let mut vertices: Vec<[f32; 3]> = Vec::new();
    let mut faces: Vec<ColFace> = Vec::new();
    let mut face_groups: Vec<ColFaceGroup> = Vec::new();
    let mut padding_bytes = 0usize;
    let mut vertices_outside_bbox = 0usize;
    let mut faces_end = header_end;

    if faces_n > 0 {
        let vert_start = abs(h.off_vertices)?;
        let face_start = abs(h.off_faces)?;
        let face_stop = face_start
            .checked_add(faces_n * FACE_BYTES)
            .ok_or_else(|| "array face overflow".to_string())?;
        if vert_start < header_end || face_start < vert_start || face_stop > end {
            return Err(format!(
                "array mesh tidak valid (vertex {vert_start}, face {face_start}..{face_stop}, entry {end})"
            ));
        }
        let mut group_count = 0usize;
        let mut group_bytes = 0usize;
        if h.flags & FLAG_FACE_GROUPS != 0 {
            if face_start < 4 {
                return Err("jumlah face group di luar entry".to_string());
            }
            let count = u32_at(entry, face_start - 4)? as usize;
            if count > MAX_FACE_GROUPS {
                return Err(format!(
                    "jumlah face group {count} melebihi batas {MAX_FACE_GROUPS}"
                ));
            }
            group_count = count;
            group_bytes = 4 + count * FACE_GROUP_BYTES;
            if face_start < group_bytes || face_start - group_bytes < vert_start {
                return Err("blok face group tidak valid / menimpa vertex".to_string());
            }
        }
        let payload = face_start - vert_start - group_bytes;
        let pad = payload % VERTEX_BYTES;
        if (pad != 0 && pad != 2) || payload <= pad {
            return Err(format!("region vertex {payload} B bukan 6*N (+2 pad)"));
        }
        padding_bytes = pad;
        let vertex_count = (payload - pad) / VERTEX_BYTES;
        if vertex_count == 0 {
            return Err("vertex count 0 padahal ada face".to_string());
        }
        if vertex_count > MAX_VERTICES {
            return Err(format!(
                "jumlah vertex {vertex_count} melebihi batas {MAX_VERTICES}"
            ));
        }
        vertices = Vec::with_capacity(vertex_count);
        for i in 0..vertex_count {
            let p = vert_start + i * VERTEX_BYTES;
            let v = [
                i16_at(entry, p)? as f32 / 128.0,
                i16_at(entry, p + 2)? as f32 / 128.0,
                i16_at(entry, p + 4)? as f32 / 128.0,
            ];
            for k in 0..3 {
                if v[k] < h.bbox_min[k] - BBOX_SLACK || v[k] > h.bbox_max[k] + BBOX_SLACK {
                    vertices_outside_bbox += 1;
                }
            }
            vertices.push(v);
        }

        if group_count > 0 {
            let gbase = face_start - group_bytes;
            face_groups.reserve(group_count);
            for g in 0..group_count {
                let p = gbase + g * FACE_GROUP_BYTES;
                let min = vec3_at(entry, p)?;
                let max = vec3_at(entry, p + 12)?;
                if !min.iter().chain(max.iter()).all(|v| v.is_finite()) {
                    return Err(format!("face group #{g} non-finite"));
                }
                for k in 0..3 {
                    if min[k] > max[k] + 1e-4 {
                        return Err(format!("face group #{g} min > max pada sumbu {k}"));
                    }
                }
                let start_face = u16_at(entry, p + 24)?;
                let end_face = u16_at(entry, p + 26)?;
                if end_face < start_face
                    || (end_face as usize) >= faces_n
                    || (start_face as usize) >= faces_n
                {
                    return Err(format!(
                        "face group #{g} rentang {start_face}..{end_face} di luar {faces_n} face"
                    ));
                }
                face_groups.push(ColFaceGroup {
                    min,
                    max,
                    start_face,
                    end_face,
                });
            }
        }

        faces.reserve(faces_n);
        for f in 0..faces_n {
            let p = face_start + f * FACE_BYTES;
            let a = u16_at(entry, p)?;
            let b = u16_at(entry, p + 2)?;
            let c = u16_at(entry, p + 4)?;
            if a as usize >= vertex_count || b as usize >= vertex_count || c as usize >= vertex_count
            {
                return Err(format!(
                    "face #{f} mereferensikan vertex di luar {vertex_count}"
                ));
            }
            faces.push(ColFace {
                indices: [a, b, c],
                material: entry[p + 6],
                light: entry[p + 7],
            });
        }
        faces_end = face_stop;
    }

    // --- COL3 shadow mesh ----------------------------------------------------
    let shadow_n = h.num_shadow_faces as usize;
    if shadow_n > MAX_SHADOW_FACES {
        return Err(format!(
            "jumlah shadow face {shadow_n} melebihi batas {MAX_SHADOW_FACES}"
        ));
    }
    let mut shadow: Option<ColShadowMesh> = None;
    let mut shadow_end = header_end;
    if shadow_n > 0 {
        if h.magic != "COL3" {
            return Err("shadow mesh hanya ada di COL3".to_string());
        }
        let sv_start = abs(h.off_shadow_vertices)?;
        let sf_start = abs(h.off_shadow_faces)?;
        let sf_stop = sf_start
            .checked_add(shadow_n * FACE_BYTES)
            .ok_or_else(|| "array shadow face overflow".to_string())?;
        if sv_start < header_end || sf_start < sv_start || sf_stop > end {
            return Err(format!(
                "array shadow tidak valid (vertex {sv_start}, face {sf_start}..{sf_stop}, entry {end})"
            ));
        }
        let sv_bytes = sf_start - sv_start;
        // Same 2-byte alignment pad as the mesh vertex array: an odd shadow
        // vertex count makes the region 6*N + 2 (142 corpus models).
        let sv_pad = sv_bytes % VERTEX_BYTES;
        if (sv_pad != 0 && sv_pad != 2) || sv_bytes <= sv_pad {
            return Err(format!("region shadow vertex {sv_bytes} B bukan 6*N (+2 pad)"));
        }
        let sv_count = (sv_bytes - sv_pad) / VERTEX_BYTES;
        if sv_count > MAX_VERTICES {
            return Err(format!(
                "jumlah shadow vertex {sv_count} melebihi batas {MAX_VERTICES}"
            ));
        }
        let mut sverts = Vec::with_capacity(sv_count);
        for i in 0..sv_count {
            let p = sv_start + i * VERTEX_BYTES;
            sverts.push([
                i16_at(entry, p)? as f32 / 128.0,
                i16_at(entry, p + 2)? as f32 / 128.0,
                i16_at(entry, p + 4)? as f32 / 128.0,
            ]);
        }
        let mut sfaces = Vec::with_capacity(shadow_n);
        for f in 0..shadow_n {
            let p = sf_start + f * FACE_BYTES;
            let a = u16_at(entry, p)?;
            let b = u16_at(entry, p + 2)?;
            let c = u16_at(entry, p + 4)?;
            if a as usize >= sv_count || b as usize >= sv_count || c as usize >= sv_count {
                return Err(format!(
                    "shadow face #{f} mereferensikan vertex di luar {sv_count}"
                ));
            }
            sfaces.push(ColFace {
                indices: [a, b, c],
                material: entry[p + 6],
                light: entry[p + 7],
            });
        }
        shadow_end = sf_stop;
        shadow = Some(ColShadowMesh {
            vertices: sverts,
            faces: sfaces,
        });
    } else if h.flags & FLAG_SHADOW_MESH != 0 {
        warnings.push("flag shadow mesh diset tapi jumlah shadow face 0".to_string());
    }

    // Sections must not leave gaps inside the entry; trailing bytes are legal
    // but reported (0 for every real corpus entry).
    let spheres_end = if ns > 0 {
        abs(h.off_spheres)? + ns * SPHERE_BYTES
    } else {
        header_end
    };
    let boxes_end = if nb > 0 {
        abs(h.off_boxes)? + nb * BOX_BYTES
    } else {
        header_end
    };
    let last_end = header_end.max(spheres_end).max(boxes_end).max(faces_end).max(shadow_end);
    let trailing_bytes = end.saturating_sub(last_end);
    if trailing_bytes > 0 {
        warnings.push(format!("{trailing_bytes} byte setelah section terakhir"));
    }
    if vertices_outside_bbox > 0 {
        warnings.push(format!(
            "{vertices_outside_bbox} sampel sumbu vertex di luar bounding box header"
        ));
    }
    // P11-4 diagnostics: degenerate triangles and face-group spatial
    // coverage are reported, never silently accepted or "fixed".
    let degenerate = faces
        .iter()
        .filter(|f| f.indices[0] == f.indices[1] || f.indices[1] == f.indices[2] || f.indices[0] == f.indices[2])
        .count();
    if degenerate > 0 {
        warnings.push(format!("{degenerate} face degenerat (indeks vertex berulang)"));
    }
    if let Some(sh) = &shadow {
        let sdeg = sh
            .faces
            .iter()
            .filter(|f| f.indices[0] == f.indices[1] || f.indices[1] == f.indices[2] || f.indices[0] == f.indices[2])
            .count();
        if sdeg > 0 {
            warnings.push(format!("{sdeg} shadow face degenerat"));
        }
    }
    let bad_box_flag = boxes.iter().filter(|b| b.surface[1] > 1).count();
    if bad_box_flag > 0 {
        warnings.push(format!(
            "{bad_box_flag} box dengan flag surface > 1 (dicatat apa adanya)"
        ));
    }
    if !face_groups.is_empty() && !faces.is_empty() {
        let mut covered = vec![false; faces.len()];
        let mut overlaps = 0usize;
        for g in &face_groups {
            for f in g.start_face as usize..=g.end_face as usize {
                if covered[f] { overlaps += 1; }
                covered[f] = true;
            }
        }
        let uncovered = covered.iter().filter(|c| !**c).count();
        if uncovered > 0 {
            warnings.push(format!(
                "{uncovered} dari {} face tidak tercakup face group",
                faces.len()
            ));
        }
        if overlaps > 0 {
            warnings.push(format!("{overlaps} face tercakup lebih dari satu face group"));
        }
    }

    Ok(ColBody {
        flags: h.flags,
        spheres,
        boxes,
        vertices,
        faces,
        face_groups,
        shadow,
        padding_bytes,
        trailing_bytes,
        vertices_outside_bbox,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put_u16(buf: &mut [u8], off: usize, v: u16) {
        buf[off..off + 2].copy_from_slice(&v.to_le_bytes());
    }
    fn put_u32(buf: &mut [u8], off: usize, v: u32) {
        buf[off..off + 4].copy_from_slice(&v.to_le_bytes());
    }
    fn put_f32(buf: &mut [u8], off: usize, v: f32) {
        put_u32(buf, off, v.to_bits());
    }
    fn pf(out: &mut Vec<u8>, v: f32) {
        out.extend(v.to_le_bytes());
    }
    fn p3(out: &mut Vec<u8>, v: [f32; 3]) {
        for c in v {
            pf(out, c);
        }
    }
    fn sphere_bytes(center: [f32; 3], radius: f32, surface: [u8; 4]) -> Vec<u8> {
        let mut out = Vec::new();
        p3(&mut out, center);
        pf(&mut out, radius);
        out.extend(surface);
        out
    }
    fn box_bytes(min: [f32; 3], max: [f32; 3], surface: [u8; 4]) -> Vec<u8> {
        let mut out = Vec::new();
        p3(&mut out, min);
        p3(&mut out, max);
        out.extend(surface);
        out
    }
    fn mesh_vertices(points: &[[i16; 3]]) -> Vec<u8> {
        let mut out = Vec::new();
        for p in points {
            for c in p {
                out.extend(c.to_le_bytes());
            }
        }
        out
    }
    fn face(a: u16, b: u16, c: u16, material: u8, light: u8) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend(a.to_le_bytes());
        out.extend(b.to_le_bytes());
        out.extend(c.to_le_bytes());
        out.push(material);
        out.push(light);
        out
    }
    fn group_block(min: [f32; 3], max: [f32; 3], start: u16, end: u16) -> Vec<u8> {
        let mut out = Vec::new();
        p3(&mut out, min);
        p3(&mut out, max);
        out.extend(start.to_le_bytes());
        out.extend(end.to_le_bytes());
        out
    }

    #[derive(Clone)]
    struct Spec {
        magic: &'static str,
        name: &'static str,
        model_id: u16,
        bbox_min: [f32; 3],
        bbox_max: [f32; 3],
        flags: u32,
        num_spheres: u16,
        num_boxes: u16,
        num_faces: u16,
        spheres: Vec<u8>,
        boxes: Vec<u8>,
        vertices: Vec<u8>,
        groups: Option<Vec<u8>>,
        faces: Vec<u8>,
        shadow_n: u32,
        shadow_vertices: Vec<u8>,
        shadow_faces: Vec<u8>,
        tail: Vec<u8>,
    }

    fn base(magic: &'static str) -> Spec {
        Spec {
            magic,
            name: "test_model",
            model_id: 4242,
            bbox_min: [-4.0, -4.0, -4.0],
            bbox_max: [4.0, 4.0, 4.0],
            flags: FLAG_NOT_EMPTY,
            num_spheres: 0,
            num_boxes: 0,
            num_faces: 0,
            spheres: Vec::new(),
            boxes: Vec::new(),
            vertices: Vec::new(),
            groups: None,
            faces: Vec::new(),
            shadow_n: 0,
            shadow_vertices: Vec::new(),
            shadow_faces: Vec::new(),
            tail: Vec::new(),
        }
    }

    fn build(spec: &Spec) -> Vec<u8> {
        let header_end = if spec.magic == "COL3" {
            HEADER_COL3_END
        } else {
            HEADER_COL2_END
        };
        let mut body: Vec<u8> = Vec::new();
        let rel = |abs_pos: usize| -> u32 { (abs_pos - 4) as u32 };
        let (mut off_spheres, mut off_boxes, mut off_vertices, mut off_faces, mut off_sv, mut off_sf) =
            (0u32, 0u32, 0u32, 0u32, 0u32, 0u32);
        if !spec.spheres.is_empty() {
            off_spheres = rel(header_end + body.len());
            body.extend(&spec.spheres);
        }
        if !spec.boxes.is_empty() {
            off_boxes = rel(header_end + body.len());
            body.extend(&spec.boxes);
        }
        if !spec.faces.is_empty() {
            off_vertices = rel(header_end + body.len());
            body.extend(&spec.vertices);
            if let Some(g) = &spec.groups {
                body.extend(g);
            }
            off_faces = rel(header_end + body.len());
            body.extend(&spec.faces);
        }
        if spec.shadow_n > 0 {
            off_sv = rel(header_end + body.len());
            body.extend(&spec.shadow_vertices);
            off_sf = rel(header_end + body.len());
            body.extend(&spec.shadow_faces);
        }
        body.extend(&spec.tail);

        let mut out = vec![0u8; header_end];
        out[0..4].copy_from_slice(spec.magic.as_bytes());
        put_u32(&mut out, 4, (header_end - 8 + body.len()) as u32);
        let nb = spec.name.as_bytes();
        out[8..8 + nb.len()].copy_from_slice(nb);
        put_u16(&mut out, 0x1e, spec.model_id);
        for k in 0..3 {
            put_f32(&mut out, 0x20 + k * 4, spec.bbox_min[k]);
            put_f32(&mut out, 0x2c + k * 4, spec.bbox_max[k]);
            put_f32(&mut out, 0x38 + k * 4, (spec.bbox_min[k] + spec.bbox_max[k]) / 2.0);
        }
        put_f32(&mut out, 0x44, 2.0);
        put_u16(&mut out, 0x48, spec.num_spheres);
        put_u16(&mut out, 0x4a, spec.num_boxes);
        put_u16(&mut out, 0x4c, spec.num_faces);
        put_u32(&mut out, 0x50, spec.flags);
        put_u32(&mut out, 0x54, off_spheres);
        put_u32(&mut out, 0x58, off_boxes);
        put_u32(&mut out, 0x60, off_vertices);
        put_u32(&mut out, 0x64, off_faces);
        if spec.magic == "COL3" {
            put_u32(&mut out, 0x6c, spec.shadow_n);
            put_u32(&mut out, 0x70, off_sv);
            put_u32(&mut out, 0x74, off_sf);
        }
        out.extend(body);
        out
    }

    fn mesh3_spec(magic: &'static str) -> Spec {
        let mut s = base(magic);
        s.num_faces = 1;
        s.vertices = mesh_vertices(&[[128, 0, -128], [256, 128, 0], [0, -256, 64]]);
        s.faces = face(0, 1, 2, 5, 7);
        s
    }

    #[test]
    fn col2_spheres_and_boxes_are_decoded() {
        let mut s = base("COL2");
        s.num_spheres = 1;
        s.spheres = sphere_bytes([1.0, 2.0, 3.0], 0.5, [1, 0, 200, 0]);
        s.num_boxes = 1;
        s.boxes = box_bytes([-1.0, -2.0, -3.0], [1.0, 2.0, 3.0], [2, 0, 10, 0]);
        let bytes = build(&s);
        let archive = parse(&bytes).expect("parse");
        assert_eq!(archive.models.len(), 1);
        let m = &archive.models[0];
        assert_eq!(m.magic, "COL2");
        assert_eq!(m.name, "test_model");
        assert_eq!(m.model_id, 4242);
        assert!(m.body_supported, "status: {}", m.body_status);
        assert_eq!(m.body_status, "ok");
        let body = m.body.as_ref().unwrap();
        assert_eq!(body.spheres.len(), 1);
        assert_eq!(body.spheres[0].center, [1.0, 2.0, 3.0]);
        assert_eq!(body.spheres[0].radius, 0.5);
        assert_eq!(body.spheres[0].surface, [1, 0, 200, 0]);
        assert_eq!(body.boxes.len(), 1);
        assert_eq!(body.boxes[0].min, [-1.0, -2.0, -3.0]);
        assert_eq!(body.boxes[0].max, [1.0, 2.0, 3.0]);
        assert!(body.faces.is_empty());
        assert_eq!(body.trailing_bytes, 0);
    }

    #[test]
    fn col3_mesh_groups_padding_and_shadow_are_decoded() {
        let mut s = mesh3_spec("COL3");
        s.flags = FLAG_NOT_EMPTY | FLAG_FACE_GROUPS | FLAG_SHADOW_MESH;
        // Odd vertex count → 2 padding bytes between vertices and the groups.
        s.vertices.extend([0u8, 0u8]);
        let mut groups = Vec::new();
        groups.extend(group_block([-2.0, -2.0, -2.0], [2.0, 2.0, 2.0], 0, 0));
        groups.extend(1u32.to_le_bytes());
        s.groups = Some(groups);
        s.shadow_n = 1;
        // Odd shadow vertex count → same 2-byte alignment pad as the mesh
        // array (142 real corpus models, e.g. ne_bit_15: region 272 B).
        s.shadow_vertices = mesh_vertices(&[[0, 0, 0], [128, 0, 0], [0, 128, 0]]);
        s.shadow_vertices.extend([0u8, 0u8]);
        s.shadow_faces = face(0, 1, 2, 0, 0);
        let bytes = build(&s);
        let archive = parse(&bytes).expect("parse");
        let m = &archive.models[0];
        assert!(m.body_supported, "status: {}", m.body_status);
        let body = m.body.as_ref().unwrap();
        assert_eq!(body.padding_bytes, 2);
        assert_eq!(body.vertices.len(), 3);
        assert_eq!(body.vertices[0], [1.0, 0.0, -1.0]);
        assert_eq!(body.vertices[1], [2.0, 1.0, 0.0]);
        assert_eq!(body.vertices[2], [0.0, -2.0, 0.5]);
        assert_eq!(body.face_groups.len(), 1);
        assert_eq!(body.face_groups[0].start_face, 0);
        assert_eq!(body.face_groups[0].end_face, 0);
        assert_eq!(body.faces.len(), 1);
        assert_eq!(body.faces[0].indices, [0, 1, 2]);
        assert_eq!(body.faces[0].material, 5);
        assert_eq!(body.faces[0].light, 7);
        let shadow = body.shadow.as_ref().expect("shadow");
        assert_eq!(shadow.vertices.len(), 3);
        assert_eq!(shadow.faces.len(), 1);
        assert_eq!(body.trailing_bytes, 0);
        assert_eq!(body.vertices_outside_bbox, 0);
        assert!(body.warnings.is_empty(), "{:?}", body.warnings);
        assert_eq!(m.vertex_count(), 3);
        assert_eq!(m.face_count(), 1);
        assert_eq!(m.shadow_face_count(), 1);
    }

    #[test]
    fn mixed_versions_and_trailing_garbage_stop() {
        let mut a = build(&base("COL2"));
        let b = build(&mesh3_spec("COL3"));
        a.extend(b);
        a.extend(*b"JUNKJUNK");
        let archive = parse(&a).expect("parse mixed");
        assert_eq!(archive.models.len(), 2);
        assert_eq!(archive.models[0].magic, "COL2");
        assert_eq!(archive.models[1].magic, "COL3");
        assert!(archive.models[1].body_supported);
        assert!(archive.warnings.iter().any(|w| w.contains("trailing")));
    }

    /// Parses a single mutated entry and requires a rejected body with reason.
    fn expect_malformed(bytes: &[u8], reason_part: &str) {
        let archive = parse(bytes).expect("archive should still parse");
        let m = &archive.models[0];
        assert!(!m.body_supported, "body should be rejected");
        assert!(m.body.is_none());
        assert!(
            m.body_status.starts_with("malformed: ") && m.body_status.contains(reason_part),
            "status '{}' tidak memuat '{}'",
            m.body_status,
            reason_part
        );
    }

    #[test]
    fn malformed_mesh_violations_are_rejected_not_fabricated() {
        // Face index beyond the decoded vertex count.
        let mut s = mesh3_spec("COL3");
        s.faces = face(0, 1, 5, 5, 7);
        expect_malformed(&build(&s), "mereferensikan vertex");

        // Vertex region 4 bytes is neither 6*N nor 6*N+2.
        let mut s = mesh3_spec("COL3");
        s.vertices = vec![0u8; 4];
        expect_malformed(&build(&s), "bukan 6*N");

        // Face-group count above the 10k limit.
        let mut s = mesh3_spec("COL3");
        s.flags = FLAG_NOT_EMPTY | FLAG_FACE_GROUPS;
        let mut groups = Vec::new();
        groups.extend(group_block([-1.0, -1.0, -1.0], [1.0, 1.0, 1.0], 0, 0));
        groups.extend(0x7FFF_FFFFu32.to_le_bytes());
        s.groups = Some(groups);
        expect_malformed(&build(&s), "face group");

        // Group face range outside the face array.
        let mut s = mesh3_spec("COL3");
        s.flags = FLAG_NOT_EMPTY | FLAG_FACE_GROUPS;
        let mut groups = Vec::new();
        groups.extend(group_block([-1.0, -1.0, -1.0], [1.0, 1.0, 1.0], 0, 5));
        groups.extend(1u32.to_le_bytes());
        s.groups = Some(groups);
        expect_malformed(&build(&s), "rentang");

        // Offset pointing outside the entry (0x64 = offset faces).
        let mut bytes = build(&mesh3_spec("COL3"));
        put_u32(&mut bytes, 0x64, 0x00FF_FFFF);
        expect_malformed(&bytes, "array mesh tidak valid");
    }

    #[test]
    fn malformed_sphere_box_shadow_violations_are_rejected() {
        // NaN sphere center.
        let mut s = base("COL2");
        s.num_spheres = 1;
        s.spheres = sphere_bytes([f32::NAN, 0.0, 0.0], 0.5, [0, 0, 0, 0]);
        expect_malformed(&build(&s), "non-finite");

        // Inverted box.
        let mut s = base("COL2");
        s.num_boxes = 1;
        s.boxes = box_bytes([2.0, -2.0, -2.0], [1.0, 2.0, 2.0], [0, 0, 0, 0]);
        expect_malformed(&build(&s), "min > max");

        // Shadow vertex offset pointing backwards/outside.
        let mut s = mesh3_spec("COL3");
        s.flags = FLAG_NOT_EMPTY | FLAG_SHADOW_MESH;
        s.shadow_n = 1;
        s.shadow_vertices = mesh_vertices(&[[0, 0, 0], [128, 0, 0], [0, 128, 0]]);
        s.shadow_faces = face(0, 1, 2, 0, 0);
        let mut bytes = build(&s);
        put_u32(&mut bytes, 0x70, 0x00FF_FFFF);
        expect_malformed(&bytes, "array shadow tidak valid");

        // Shadow face referencing a vertex beyond the shadow vertex region.
        let mut s = mesh3_spec("COL3");
        s.flags = FLAG_NOT_EMPTY | FLAG_SHADOW_MESH;
        s.shadow_n = 1;
        s.shadow_vertices = mesh_vertices(&[[0, 0, 0], [128, 0, 0], [0, 128, 0]]);
        s.shadow_faces = face(0, 1, 9, 0, 0);
        expect_malformed(&build(&s), "shadow face #0");

        // Shadow face count above the limit (0x6C in the COL3 header).
        let mut bytes = build(&mesh3_spec("COL3"));
        put_u32(&mut bytes, 0x6c, 0x000F_FFFF);
        expect_malformed(&bytes, "melebihi batas");
    }

    #[test]
    fn warnings_are_reported_but_body_still_parses() {
        let mut s = mesh3_spec("COL3");
        s.flags = FLAG_NOT_EMPTY | 0x100;
        s.tail = vec![1, 2, 3, 4];
        let bytes = build(&s);
        let archive = parse(&bytes).expect("parse");
        let m = &archive.models[0];
        assert!(m.body_supported, "{}", m.body_status);
        let body = m.body.as_ref().unwrap();
        assert_eq!(body.trailing_bytes, 4);
        assert!(body.warnings.iter().any(|w| w.contains("tidak dikenal")));
        assert!(body.warnings.iter().any(|w| w.contains("setelah section")));
    }

    /// Minimal COL4 entry: FourCC + size + name/model-id bytes only.
    fn unsupported_entry(magic: &str, name: &str, model_id: u16, payload: usize) -> Vec<u8> {
        let mut out = vec![0u8; 8 + payload];
        out[0..4].copy_from_slice(magic.as_bytes());
        put_u32(&mut out, 4, payload as u32);
        let nb = name.as_bytes();
        out[8..8 + nb.len()].copy_from_slice(nb);
        if payload >= 0x18 {
            put_u16(&mut out, 0x1e, model_id);
        }
        out
    }

    /// Synthetic COLL v1 entry built from the documented layout
    /// (COLL_COL4_RESEARCH.md §3) — fixture only, NOT corpus evidence.
    /// Header bbox -4..4, bounding sphere center origin radius 2.
    fn coll_entry(
        name: &str,
        model_id: u16,
        spheres: &[(f32, [f32; 3], [u8; 4])],
        unknown: u32,
        boxes: &[([f32; 3], [f32; 3], [u8; 4])],
        vertices: &[[f32; 3]],
        faces: &[([u32; 3], [u8; 4])],
    ) -> Vec<u8> {
        let mut body: Vec<u8> = Vec::new();
        body.extend((spheres.len() as u32).to_le_bytes());
        for (radius, center, surface) in spheres {
            pf(&mut body, *radius);
            p3(&mut body, *center);
            body.extend(surface);
        }
        body.extend(unknown.to_le_bytes());
        body.extend((boxes.len() as u32).to_le_bytes());
        for (min, max, surface) in boxes {
            p3(&mut body, *min);
            p3(&mut body, *max);
            body.extend(surface);
        }
        body.extend((vertices.len() as u32).to_le_bytes());
        for v in vertices {
            p3(&mut body, *v);
        }
        body.extend((faces.len() as u32).to_le_bytes());
        for (indices, surface) in faces {
            for idx in indices {
                body.extend(idx.to_le_bytes());
            }
            body.extend(surface);
        }
        let mut out = vec![0u8; HEADER_COLL_END];
        out[0..4].copy_from_slice(b"COLL");
        put_u32(&mut out, 4, (HEADER_COLL_END - 8 + body.len()) as u32);
        let nb = name.as_bytes();
        out[8..8 + nb.len()].copy_from_slice(nb);
        put_u16(&mut out, 0x1e, model_id);
        put_f32(&mut out, 0x20, 2.0); // bounding radius first (v1 TBounds)
        put_f32(&mut out, 0x24, 0.0);
        put_f32(&mut out, 0x28, 0.0);
        put_f32(&mut out, 0x2c, 0.0);
        for k in 0..3 {
            put_f32(&mut out, 0x30 + k * 4, -4.0);
            put_f32(&mut out, 0x3c + k * 4, 4.0);
        }
        out.extend(body);
        out
    }

    fn coll_full_entry() -> Vec<u8> {
        coll_entry(
            "legacy_ped",
            7,
            &[(0.5, [1.0, 2.0, 3.0], [1, 0, 200, 0])],
            0,
            &[([-1.0, -2.0, -3.0], [1.0, 2.0, 3.0], [2, 0, 10, 0])],
            &[[1.0, 0.0, -1.0], [2.0, 1.0, 0.0], [0.0, -2.0, 0.5]],
            &[([0, 1, 2], [5, 0, 0, 7])],
        )
    }

    #[test]
    fn coll_v1_synthetic_body_decoded_with_exact_tiling() {
        let bytes = coll_full_entry();
        let archive = parse(&bytes).expect("parse COLL sintetis");
        assert_eq!(archive.magic, "COLL");
        let m = &archive.models[0];
        assert_eq!(m.name, "legacy_ped");
        assert_eq!(m.model_id, 7);
        assert_eq!(m.flags, 0, "v1 tidak punya flags field");
        assert_eq!(m.bbox_min, [-4.0; 3]);
        assert_eq!(m.bbox_max, [4.0; 3]);
        assert_eq!(m.bounding_sphere, [0.0, 0.0, 0.0, 2.0]);
        assert!(m.body_supported, "status: {}", m.body_status);
        assert_eq!(m.body_status, "ok");
        assert_eq!(m.body_bytes, bytes.len() - HEADER_COLL_END);
        assert_eq!((m.num_spheres, m.num_boxes, m.num_faces), (1, 1, 1));
        let body = m.body.as_ref().unwrap();
        assert_eq!(body.spheres[0].center, [1.0, 2.0, 3.0]);
        assert_eq!(body.spheres[0].radius, 0.5);
        assert_eq!(body.spheres[0].surface, [1, 0, 200, 0]);
        assert_eq!(body.boxes[0].min, [-1.0, -2.0, -3.0]);
        assert_eq!(body.boxes[0].max, [1.0, 2.0, 3.0]);
        assert_eq!(body.vertices.len(), 3);
        assert_eq!(body.vertices[2], [0.0, -2.0, 0.5]);
        assert_eq!(body.faces[0].indices, [0, 1, 2]);
        assert_eq!(body.faces[0].material, 5);
        assert_eq!(body.faces[0].light, 7);
        assert!(body.face_groups.is_empty() && body.shadow.is_none());
        assert_eq!(body.trailing_bytes, 0);
        assert_eq!(body.vertices_outside_bbox, 0);

        // P7-1a index: the body is validated, so a tiling-exact COLL row
        // is body-valid ("ok"), not merely header-indexed.
        let rows = header_index(&bytes);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].magic, "COLL");
        assert_eq!(rows[0].body_status, "ok");
        assert!(rows[0].is_body_valid());
        assert!(!rows[0].is_unsupported());
        assert_eq!(rows[0].model_id, 7);
    }

    #[test]
    fn coll_v1_empty_body_tiles_exactly() {
        let bytes = coll_entry("empty", 0, &[], 0, &[], &[], &[]);
        let archive = parse(&bytes).expect("parse COLL kosong sintetis");
        let m = &archive.models[0];
        assert!(m.body_supported, "status: {}", m.body_status);
        let body = m.body.as_ref().unwrap();
        assert!(body.spheres.is_empty() && body.boxes.is_empty());
        assert!(body.vertices.is_empty() && body.faces.is_empty());
    }

    #[test]
    fn coll_v1_malformed_is_reported_not_fabricated() {
        // Truncated body: declared size shrinks with the buffer, so the
        // face array overruns the entry end.
        let mut bytes = coll_full_entry();
        bytes.truncate(bytes.len() - 4);
        let size = (bytes.len() - 8) as u32;
        put_u32(&mut bytes, 4, size);
        expect_malformed(&bytes, "tiling gagal");

        // Count/region mismatch: 4 unaccounted tail bytes break exact tiling.
        let mut bytes = coll_full_entry();
        bytes.extend([9u8; 4]);
        let size = (bytes.len() - 8) as u32;
        put_u32(&mut bytes, 4, size);
        expect_malformed(&bytes, "tiling COLL tidak exact");

        // Unknown section non-zero: record size undocumented, never guessed.
        let bytes = coll_entry("legacy", 7, &[], 1, &[], &[], &[]);
        expect_malformed(&bytes, "section unknown COLL");

        // Face index outside the vertex array.
        let bytes = coll_entry(
            "legacy",
            7,
            &[],
            0,
            &[],
            &[[0.0; 3], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
            &[([0, 1, 5], [5, 0, 0, 7])],
        );
        expect_malformed(&bytes, "mereferensikan vertex");

        // Truncated header (< 0x48) with a skippable size: malformed model,
        // zero geometry, archive still parses.
        let archive = parse(&unsupported_entry("COLL", "legacy", 7, 0x20)).expect("parse");
        let m = &archive.models[0];
        assert!(!m.body_supported && m.body.is_none());
        assert!(m.body_status.starts_with("malformed: header COLL terpotong"), "{}", m.body_status);
        assert_eq!(m.bbox_min, [0.0; 3]);
        assert_eq!(m.bounding_sphere, [0.0; 4]);

        // Wrong magic is still an archive-level format error.
        let mut bytes = coll_full_entry();
        bytes[0..4].copy_from_slice(b"COLX");
        let err = parse(&bytes).unwrap_err().to_string();
        assert!(err.contains("unsupported COL magic"), "{err}");
    }

    #[test]
    fn coll_v1_sphere_surface_byte1_is_not_a_0_1_flag() {
        // Corpus evidence (Bent, 27 Dec 2026): ped COLL spheres carry
        // values 2..12 in surface byte 1, patterned per sphere index, in
        // entries whose tiling is exact. Rejecting them was the bug.
        let bytes = coll_entry(
            "legacy_ped",
            64,
            &[
                (0.5, [0.0, 0.0, 0.0], [1, 3, 0, 0]),
                (0.5, [0.0, 1.0, 0.0], [1, 12, 0, 0]),
            ],
            0,
            &[],
            &[],
            &[],
        );
        let archive = parse(&bytes).expect("parse COLL flag ped");
        let m = &archive.models[0];
        assert!(m.body_supported, "status: {}", m.body_status);
        let body = m.body.as_ref().unwrap();
        assert_eq!(body.spheres[0].surface[1], 3);
        assert_eq!(body.spheres[1].surface[1], 12);
    }

    #[test]
    fn walk_resyncs_past_missing_byte_corrupt_entry() {
        // Original peds.col male01 pattern: one header byte missing, size
        // field unchanged, so the declared-size walk lands one byte past
        // the next entry. The corrupt entry stays malformed; the entry
        // after it must still be read (parse + header index).
        let mut corrupt = coll_entry("male01like", 0, &[(0.5, [0.0; 3], [1, 0, 0, 0])], 0, &[], &[], &[]);
        corrupt.remove(20); // one name-padding byte gone, size field kept
        let mut bytes = coll_full_entry();
        bytes.extend(&corrupt);
        bytes.extend(coll_entry("after", 7, &[], 0, &[], &[], &[]));
        let archive = parse(&bytes).expect("parse dengan resync");
        assert_eq!(archive.models.len(), 3, "warnings: {:?}", archive.warnings);
        assert!(archive.models[0].body_supported);
        assert!(
            archive.models[1].body_status.starts_with("malformed:"),
            "{}",
            archive.models[1].body_status
        );
        assert_eq!(archive.models[2].name, "after");
        assert!(archive.models[2].body_supported, "{}", archive.models[2].body_status);
        assert!(
            archive.warnings.iter().any(|w| w.contains("resynced")),
            "warnings: {:?}",
            archive.warnings
        );
        let rows = header_index(&bytes);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[2].name, "after");
        // P7-1a: the missing-byte corrupt entry is a malformed index row,
        // its neighbours body-valid — never resolved, never hidden.
        assert_eq!(rows[0].body_status, "ok");
        assert!(rows[1].is_malformed(), "{}", rows[1].body_status);
        assert_eq!(rows[2].body_status, "ok");
    }

    #[test]
    fn walk_resyncs_forward_over_garbage_between_entries() {
        let mut bytes = coll_full_entry();
        bytes.extend([0xABu8; 13]);
        bytes.extend(coll_entry("after", 7, &[], 0, &[], &[], &[]));
        let archive = parse(&bytes).expect("parse resync maju");
        assert_eq!(archive.models.len(), 2);
        assert_eq!(archive.models[1].name, "after");
        assert!(archive.warnings.iter().any(|w| w.contains("resynced")));
        assert_eq!(header_index(&bytes).len(), 2);
    }

    #[test]
    fn col4_stays_explicit_unsupported() {
        let archive = parse(&unsupported_entry("COL4", "future", 9, 0x40)).expect("parse COL4");
        let m = &archive.models[0];
        assert_eq!(m.body_status, "unsupported: COL4");
        assert!(!m.body_supported && m.body.is_none());
        assert_eq!(m.model_id, 0, "offset ID COL4 belum terverifikasi");
        assert_eq!(m.bbox_min, [0.0; 3]);
        assert_eq!(m.bounding_sphere, [0.0; 4]);
        let rows = header_index(&unsupported_entry("COL4", "future", 9, 0x40));
        assert_eq!(rows[0].body_status, "unsupported: COL4");
        assert!(rows[0].is_unsupported());
    }

    #[test]
    fn mixed_versions_mid_archive_do_not_abort_neighbours() {
        let mut bytes = build(&mesh3_spec("COL3"));
        bytes.extend(coll_full_entry());
        bytes.extend(build(&base("COL2")));
        bytes.extend(unsupported_entry("COL4", "future", 0, 0x20));
        let archive = parse(&bytes).expect("mixed parse");
        assert_eq!(archive.models.len(), 4);
        assert!(archive.models[0].body_supported, "COL3 regresi");
        assert_eq!(archive.models[1].magic, "COLL");
        assert!(archive.models[1].body_supported, "{}", archive.models[1].body_status);
        assert!(archive.models[2].body_supported, "COL2 regresi");
        assert_eq!(archive.models[3].body_status, "unsupported: COL4");
    }

    #[test]
    fn unskippable_or_over_limit_size_is_per_model_malformed() {
        // P7-1d: declared size past the buffer cannot be skipped, but it
        // is one malformed model plus a warning, not an archive failure.
        let mut bytes = coll_full_entry();
        put_u32(&mut bytes, 4, 0xFFFF);
        let archive = parse(&bytes).expect("parse truncated declaration");
        assert_eq!(archive.models.len(), 1);
        assert!(archive.models[0].body_status.starts_with("malformed: entry terpotong"), "{}", archive.models[0].body_status);
        assert!(!archive.warnings.is_empty());
        let rows = header_index(&bytes);
        assert_eq!(rows.len(), 1);
        assert!(rows[0].is_malformed());
        // Declared size over the unified 64 MiB limit.
        let mut bytes = unsupported_entry("COL4", "future", 1, 0x40);
        put_u32(&mut bytes, 4, (MAX_ENTRY_BYTES + 1) as u32);
        let archive = parse(&bytes).expect("parse over-limit declaration");
        assert_eq!(archive.models.len(), 1);
        assert!(archive.models[0].body_status.contains("melebihi batas COL"), "{}", archive.models[0].body_status);
        assert_eq!(MAX_ENTRY_BYTES, 64 * 1024 * 1024, "batas tunggal P7-1d");
    }

    #[test]
    fn corrupt_col2_col3_header_is_per_model_not_archive_failure() {
        // P7-1d: a COL3 header with non-finite bounds between two valid
        // neighbours. Before P7-1d parse_header aborted the whole archive.
        let mut corrupt = build(&mesh3_spec("COL3"));
        corrupt[8..8 + 8].copy_from_slice(b"corrupt\0");
        put_f32(&mut corrupt, 0x20, f32::NAN);
        let mut bytes = build(&mesh3_spec("COL3"));
        bytes.extend(&corrupt);
        bytes.extend(build(&base("COL2")));
        let archive = parse(&bytes).expect("neighbours survive corrupt header");
        assert_eq!(archive.models.len(), 3);
        assert_eq!(archive.models[0].body_status, "ok");
        assert!(archive.models[1].body_status.starts_with("malformed: header COL"), "{}", archive.models[1].body_status);
        assert!(!archive.models[1].body_supported && archive.models[1].body.is_none());
        assert_eq!(archive.models[1].bbox_min, [0.0; 3], "no fabricated geometry");
        assert_eq!(archive.models[2].body_status, "ok");
        // The index carries the same three states.
        let rows = header_index(&bytes);
        let states: Vec<ColBodyState> = rows.iter().map(|r| r.state()).collect();
        assert_eq!(states, vec![ColBodyState::BodyValid, ColBodyState::Malformed, ColBodyState::BodyValid]);
        assert_eq!(rows[1].name, "corrupt");

        // Invalid sphere radius and a declared size below the header are
        // likewise per-model malformed.
        let mut bad_radius = build(&base("COL2"));
        put_f32(&mut bad_radius, 0x44, -1.0);
        let archive = parse(&bad_radius).expect("parse bad radius");
        assert!(archive.models[0].body_status.contains("radius sphere tidak valid"), "{}", archive.models[0].body_status);
        let mut tiny = build(&base("COL2"));
        tiny.truncate(12);
        put_u32(&mut tiny, 4, 4);
        let archive = parse(&tiny).expect("parse tiny header");
        assert!(archive.models[0].body_status.starts_with("malformed: header COL2 terpotong"), "{}", archive.models[0].body_status);
    }

    #[test]
    fn header_index_detailed_reports_empty_zero_and_unknown_payloads() {
        // Sibling-entry honesty (P7-1a): empty / zero-padding / unknown
        // payloads yield no rows and a recorded reason, never a model.
        let empty = header_index_detailed(&[]);
        assert!(empty.rows.is_empty());
        assert!(empty.warnings[0].contains("kosong"), "{:?}", empty.warnings);
        let zeros = header_index_detailed(&[0u8; 2048]);
        assert!(zeros.rows.is_empty());
        assert!(zeros.warnings[0].contains("semua nol"), "{:?}", zeros.warnings);
        let unknown = header_index_detailed(b"XXXX\x10\x00\x00\x00garbagegarbage!!");
        assert!(unknown.rows.is_empty());
        assert!(unknown.warnings[0].contains("unknown magic"), "{:?}", unknown.warnings);
        // Truncated tail after a valid model: row kept, tail warned.
        let mut bytes = build(&base("COL2"));
        bytes.extend_from_slice(b"COL3\xff\xff");
        let report = header_index_detailed(&bytes);
        assert_eq!(report.rows.len(), 1);
        assert_eq!(report.rows[0].body_status, "ok");
        assert!(report.warnings.iter().any(|w| w.contains("terpotong")), "{:?}", report.warnings);
    }

    #[test]
    fn body_status_classification_is_honest() {
        assert_eq!(classify_body_status("ok"), ColBodyState::BodyValid);
        assert_eq!(classify_body_status("malformed: tiling gagal"), ColBodyState::Malformed);
        assert_eq!(classify_body_status("header-indexed"), ColBodyState::HeaderOnly);
        assert_eq!(classify_body_status("unsupported: COL4"), ColBodyState::HeaderOnly);
        assert_eq!(classify_body_status(""), ColBodyState::HeaderOnly);
    }

    #[test]
    fn archive_level_errors_are_only_unidentifiable_payloads() {
        // Unknown first magic and tiny buffers remain format errors: no
        // model can be identified at all.
        let mut bytes = build(&base("COL2"));
        bytes[0..4].copy_from_slice(b"COLX");
        let err = parse(&bytes).unwrap_err().to_string();
        assert!(err.contains("unsupported COL magic"), "{err}");
        assert!(parse(&[0u8; 4]).is_err());
        assert!(parse(&[0u8; 2048]).is_err(), "all padding has no first magic");
        // A truncated final entry is a malformed model now (P7-1d), with
        // the valid prefix model intact.
        let mut bytes = build(&mesh3_spec("COL3"));
        let valid_len = bytes.len();
        bytes.extend(build(&mesh3_spec("COL3")));
        bytes.truncate(valid_len + 40);
        let archive = parse(&bytes).expect("parse truncated tail entry");
        assert_eq!(archive.models.len(), 2);
        assert_eq!(archive.models[0].body_status, "ok");
        assert!(archive.models[1].body_status.starts_with("malformed: entry terpotong"), "{}", archive.models[1].body_status);
    }
}
