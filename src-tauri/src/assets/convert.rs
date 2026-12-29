//! Conversion pipeline: DFF + TXD -> GLB.
//!
//! P7-1b: every payload read follows the P6-3 resolver winner for its
//! entry name — the DFF, the IDE/basename TXD, and the content-fallback
//! TXD (only the winning copy of each TXD name is ever scanned, never a
//! loser). The GLB cache key is versioned (`p7-1b-v1|…`) and carries
//! the winning DFF and TXD identities (entry, archive, offset, size)
//! plus SHA-256 hashes of both payloads, and the output file is
//! `<entry>.<key-hash>.glb`, so conversions of same-named entries from
//! different archives can no longer overwrite each other. Cache rows
//! written before P7-1b (unversioned key, plain `<entry>.glb`) never
//! match a winner lookup: they are reported as stale, left on disk,
//! and only removed by the explicit clear-cache action.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use rusqlite::{params, Connection};

use crate::assets::dff;
use crate::assets::glb::{build_glb, validate_glb, GlbMaterial, GlbMesh, GlbModel, GlbPrimitive, GlbTexture};
use crate::assets::txd;
use crate::error::{AppError, AppResult};
use crate::resolver::{EntryCandidate, ResolverContext};

/// Versioned cache-key prefix. Rows without it are pre-P7-1b legacy
/// cache and are never served as the current winner's GLB.
pub(crate) const CACHE_KEY_PREFIX: &str = "p7-1b-v1";

/// Content-fallback TXD scan limit (unchanged from Phase 5/6).
const TXD_CONTENT_MAX_BYTES: i64 = 8_000_000;

/// Entry payload read limit: the single unified COL limit (P7-1d), so an
/// entry the indexer accepts can always be opened by the COL parser and
/// viewer. (Was 32 MiB while the indexer allowed 64 MiB.)
const MAX_PAYLOAD: usize = crate::assets::col::MAX_ENTRY_BYTES;

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertResult {
    pub entry_name: String,
    pub status: String,
    pub glb_path: String,
    pub glb_bytes: i64,
    pub vertex_count: i64,
    pub triangle_count: i64,
    pub material_count: i64,
    pub texture_count: i64,
    pub geometry_count: i64,
    pub frame_count: i64,
    pub texture_status: String,
    pub duration_ms: i64,
    pub cached: bool,
    pub warnings: Vec<String>,
    pub bbox_min: [f32; 3],
    pub bbox_max: [f32; 3],
    pub dimensions: [f32; 3],
    pub has_alpha: bool,
    pub texture_names: Vec<String>,
}

impl ConvertResult {
    fn empty_cancelled(entry_name: &str) -> Self {
        Self {
            entry_name: entry_name.to_string(),
            status: "cancelled".to_string(),
            glb_path: String::new(),
            glb_bytes: 0,
            vertex_count: 0,
            triangle_count: 0,
            material_count: 0,
            texture_count: 0,
            geometry_count: 0,
            frame_count: 0,
            texture_status: "none".to_string(),
            duration_ms: 0,
            cached: false,
            warnings: vec!["cancelled before conversion started".to_string()],
            bbox_min: [0.0; 3],
            bbox_max: [0.0; 3],
            dimensions: [0.0; 3],
            has_alpha: false,
            texture_names: Vec::new(),
        }
    }
}

/// SHA-256 (FIPS 180-4), implemented locally so the cache key can carry
/// a content hash without a new dependency. Verified against the
/// standard "abc" / empty-string test vectors in the P7-1b tests.
pub(crate) fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(data.len() + 72);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for block in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (slot, v) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *slot = slot.wrapping_add(v);
        }
    }
    h.iter().map(|v| format!("{v:08x}")).collect()
}

fn normalize_archive(path: &str) -> String {
    path.replace('\\', "/").to_ascii_lowercase()
}

/// Identity segment of a cache key for the winning DFF entry. The
/// explorer list matches cached rows by this prefix; the full key
/// appends the content hash and the TXD identity + hash.
pub(crate) fn dff_identity_prefix(candidate: &EntryCandidate) -> String {
    format!(
        "{CACHE_KEY_PREFIX}|dff:{}|archive:{}|off:{}|size:{}|",
        candidate.entry_name.to_ascii_lowercase(),
        normalize_archive(&candidate.archive_path),
        candidate.offset_bytes,
        candidate.size_bytes
    )
}

fn txd_identity_segment(candidate: Option<&EntryCandidate>) -> String {
    match candidate {
        Some(c) => format!(
            "txd:{}|txdarchive:{}|txdoff:{}|txdsize:{}|",
            c.entry_name.to_ascii_lowercase(),
            normalize_archive(&c.archive_path),
            c.offset_bytes,
            c.size_bytes
        ),
        None => "txd:-|txdarchive:-|txdoff:-|txdsize:-|".to_string(),
    }
}

/// Converter-output version segment of the GLB cache key. Bump when the
/// emitted GLB changes shape so exact-match lookup reconverts instead of
/// serving bytes the current frontend cannot interpret the same way.
/// P7-4: GLB materials/meshes now carry `extras.gtoe` DFF slot
/// provenance for the Studio material preview; pre-P7-4 rows therefore
/// miss the exact match and are reconverted on demand (left on disk,
/// never deleted silently). The identity fallback (payload unreadable)
/// may still serve a pre-P7-4 GLB; the frontend labels its slot mapping
/// as unprovenanced in that case.
const GLB_FORMAT_SEGMENT: &str = "|glb:p11-v1";

fn build_cache_key(
    dff: &EntryCandidate,
    dff_sha256: &str,
    txd: Option<&EntryCandidate>,
    txd_sha256: &str,
) -> String {
    format!(
        "{}sha:{}|{}txdsha:{}{}",
        dff_identity_prefix(dff),
        dff_sha256,
        txd_identity_segment(txd),
        txd_sha256,
        GLB_FORMAT_SEGMENT
    )
}

/// Output file name for a cache key: `<entry>.<32 hex of key hash>.glb`.
/// Same-named entries from different archives (or with different TXD
/// winners) get different files and never overwrite each other; the
/// pre-P7-1b plain `<entry>.glb` name is never produced or read.
fn output_file_name(entry_name: &str, cache_key: &str) -> String {
    let stem: String = entry_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!("{}.{}.glb", stem, &sha256_hex(cache_key.as_bytes())[..32])
}

/// The resolver-winning TXD candidate for a TXD entry name, if any.
pub(crate) fn txd_winner(
    conn: &Connection,
    ctx: &ResolverContext,
    txd_entry_name: &str,
) -> AppResult<Option<EntryCandidate>> {
    Ok(crate::resolver::resolve_entry(conn, ctx, txd_entry_name)?.map(|d| d.chosen))
}

/// Finds a TXD whose dictionary contains the wanted texture names,
/// scanning only the resolver-winning copy of each TXD name (P7-1b:
/// baseline scanned every row, so a losing archive's dictionary could
/// win). Candidates are visited smallest first, name as stable
/// tiebreak, and the scan stops at the first dictionary covering all
/// wanted names — the same order as before, over winners only.
/// Returns the winning candidate, its payload bytes, and the parsed
/// dictionary, so callers hash/decode exactly the bytes that matched.
pub(crate) fn find_txd_by_content(
    conn: &Connection,
    ctx: &ResolverContext,
    wanted: &[String],
) -> AppResult<Option<(EntryCandidate, Vec<u8>, txd::Txd)>> {
    if wanted.is_empty() {
        return Ok(None);
    }
    let decisions = crate::resolver::entry_decisions_by_extension(conn, ctx, "txd")?;
    let mut winners: Vec<EntryCandidate> = decisions
        .into_values()
        .map(|d| d.chosen)
        .filter(|c| c.size_bytes <= TXD_CONTENT_MAX_BYTES)
        .collect();
    winners.sort_by(|a, b| {
        a.size_bytes
            .cmp(&b.size_bytes)
            .then_with(|| {
                a.entry_name
                    .to_ascii_lowercase()
                    .cmp(&b.entry_name.to_ascii_lowercase())
            })
            .then_with(|| a.entry_id.cmp(&b.entry_id))
    });

    let mut best: Option<(usize, EntryCandidate, Vec<u8>, txd::Txd)> = None;
    for candidate in winners {
        let Ok(bytes) = read_at(
            Path::new(&candidate.archive_path),
            candidate.offset_bytes as u64,
            candidate.size_bytes as u64,
        ) else {
            continue;
        };
        let Ok(dict) = txd::parse(&bytes) else {
            continue;
        };
        let names: Vec<String> = dict
            .textures
            .iter()
            .map(|t| t.name.to_ascii_lowercase())
            .collect();
        let hits = wanted
            .iter()
            .filter(|w| names.iter().any(|n| n == *w))
            .count();
        if hits == 0 {
            continue;
        }
        let better = best.as_ref().map(|b| hits > b.0).unwrap_or(true);
        if better {
            let full = hits == wanted.len();
            best = Some((hits, candidate, bytes, dict));
            if full {
                break;
            }
        }
    }

    Ok(best.map(|(_, candidate, bytes, dict)| (candidate, bytes, dict)))
}

/// Texture names referenced by a parsed DFF's materials (lowercase,
/// deduplicated, in first-seen order).
pub(crate) fn dff_texture_names(parsed: &dff::Dff) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for g in &parsed.geometries {
        for m in &g.materials {
            if let Some(name) = &m.texture_name {
                let lower = name.to_ascii_lowercase();
                if !lower.is_empty() && !names.contains(&lower) {
                    names.push(lower);
                }
            }
        }
    }
    names
}

/// Mask texture names referenced by DFF materials (lowercase, deduped).
pub(crate) fn dff_mask_names(parsed: &dff::Dff) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for g in &parsed.geometries {
        for m in &g.materials {
            if let Some(name) = &m.texture_mask_name {
                let lower = name.to_ascii_lowercase();
                if !lower.is_empty() && !names.contains(&lower) {
                    names.push(lower);
                }
            }
        }
    }
    names
}

/// TXD name declared by the resolver-winning IDE definition for a model
/// base name, if a definition exists.
fn ide_txd_name(conn: &Connection, ctx: &ResolverContext, dff_entry_name: &str) -> Option<String> {
    let base = dff_entry_name
        .trim_end_matches(".dff")
        .trim_end_matches(".DFF");
    crate::resolver::resolve_model_name(conn, ctx, base)
        .ok()
        .flatten()
        .map(|d| d.chosen.txd_name)
}

/// Winner identities for a conversion, from the database alone (no
/// payload reads): the DFF winner and, when the IDE/basename tiers
/// decide it, the TXD winner. `txd_known` is false when only the
/// content tier could decide, which needs the DFF payload.
pub(crate) struct WinnerIdentity {
    pub dff: EntryCandidate,
    pub txd: Option<EntryCandidate>,
    pub txd_known: bool,
}

pub(crate) fn winner_identity(
    conn: &Connection,
    entry_name: &str,
) -> AppResult<Option<WinnerIdentity>> {
    let ctx = ResolverContext::load(conn)?;
    let Some(dff) = crate::resolver::resolve_entry(conn, &ctx, entry_name)?.map(|d| d.chosen)
    else {
        return Ok(None);
    };
    // Tier 1: TXD declared by the winning IDE definition.
    if let Some(txd_base) = ide_txd_name(conn, &ctx, &dff.entry_name) {
        let trimmed = txd_base.trim().to_ascii_lowercase();
        if !trimmed.is_empty() {
            let file = if trimmed.ends_with(".txd") {
                trimmed
            } else {
                format!("{trimmed}.txd")
            };
            if let Some(candidate) = txd_winner(conn, &ctx, &file)? {
                return Ok(Some(WinnerIdentity {
                    dff,
                    txd: Some(candidate),
                    txd_known: true,
                }));
            }
        }
    }
    // Tier 2: same basename as the DFF.
    let base = dff
        .entry_name
        .trim_end_matches(".dff")
        .trim_end_matches(".DFF")
        .to_ascii_lowercase();
    if let Some(candidate) = txd_winner(conn, &ctx, &format!("{base}.txd"))? {
        return Ok(Some(WinnerIdentity {
            dff,
            txd: Some(candidate),
            txd_known: true,
        }));
    }
    // Tier 3 (content) needs the DFF's texture names.
    Ok(Some(WinnerIdentity {
        dff,
        txd: None,
        txd_known: false,
    }))
}

/// Everything a conversion reads, resolved once: winning DFF + TXD
/// payloads, the parsed DFF when the content tier needed it, and the
/// exact cache key / output file name for those bytes.
pub(crate) struct ConversionInputs {
    pub dff: EntryCandidate,
    pub source_id: i64,
    pub dff_bytes: Vec<u8>,
    pub parsed: Option<dff::Dff>,
    pub txd: Option<EntryCandidate>,
    /// TXD payload; None when there is no TXD or its winner payload
    /// could not be read (the key then records `txdsha:unreadable`, so
    /// a later readable TXD produces a different key and reconverts).
    pub txd_bytes: Option<Vec<u8>>,
    /// False when the content tier could not run (DFF unparseable), so
    /// the key's TXD segment is not proven; such a key must not be
    /// used for an exact cache lookup.
    pub key_reliable: bool,
    pub cache_key: String,
    pub output_file_name: String,
}

pub(crate) fn resolve_conversion_inputs(
    conn: &Connection,
    entry_name: &str,
) -> AppResult<Option<ConversionInputs>> {
    let Some(identity) = winner_identity(conn, entry_name)? else {
        return Ok(None);
    };
    let WinnerIdentity {
        dff,
        mut txd,
        mut txd_known,
    } = identity;
    let source_id: i64 = conn.query_row(
        "SELECT source_id FROM img_entries WHERE id = ?1",
        params![dff.entry_id],
        |r| r.get(0),
    )?;
    let dff_bytes = read_at(
        Path::new(&dff.archive_path),
        dff.offset_bytes as u64,
        dff.size_bytes as u64,
    )?;

    let mut parsed: Option<dff::Dff> = None;
    let mut txd_bytes: Option<Vec<u8>> = None;
    if let Some(candidate) = &txd {
        txd_bytes = read_at(
            Path::new(&candidate.archive_path),
            candidate.offset_bytes as u64,
            candidate.size_bytes as u64,
        )
        .ok();
    } else if !txd_known {
        // Content tier: parse the DFF for its texture names, then scan
        // winning TXDs only.
        match dff::parse(&dff_bytes) {
            Ok(p) => {
                let wanted = dff_texture_names(&p);
                parsed = Some(p);
                txd_known = true;
                if !wanted.is_empty() {
                    let ctx = ResolverContext::load(conn)?;
                    if let Some((candidate, bytes, _dict)) =
                        find_txd_by_content(conn, &ctx, &wanted)?
                    {
                        txd = Some(candidate);
                        txd_bytes = Some(bytes);
                    }
                }
            }
            Err(_) => {
                // txd_known stays false: the key is not reliable and
                // conversion re-parses to surface the real error.
            }
        }
    }

    let dff_sha = sha256_hex(&dff_bytes);
    let txd_sha = match (&txd, &txd_bytes) {
        (Some(_), Some(bytes)) => sha256_hex(bytes),
        (Some(_), None) => "unreadable".to_string(),
        (None, _) => "-".to_string(),
    };
    let cache_key = build_cache_key(&dff, &dff_sha, txd.as_ref(), &txd_sha);
    let output_file_name = output_file_name(&dff.entry_name, &cache_key);
    Ok(Some(ConversionInputs {
        dff,
        source_id,
        dff_bytes,
        parsed,
        txd,
        txd_bytes,
        key_reliable: txd_known,
        cache_key,
        output_file_name,
    }))
}

/// One `conversion_cache` row with the metadata the viewer shows.
#[derive(Debug, Clone)]
pub(crate) struct CacheRow {
    pub cache_key: String,
    pub entry_name: String,
    pub output_path: String,
    pub output_bytes: i64,
    pub vertex_count: i64,
    pub triangle_count: i64,
    pub material_count: i64,
    pub texture_count: i64,
    pub note: String,
    pub bbox_min: String,
    pub bbox_max: String,
    pub dimensions: String,
    pub has_alpha: i64,
    pub texture_names: String,
}

impl CacheRow {
    /// A row is servable only when it is an ok conversion whose file is
    /// still present at exactly the recorded size. A truncated or
    /// replaced file is stale, never served as winner bytes.
    fn usable(&self) -> bool {
        if self.output_path.is_empty() || self.output_bytes <= 0 {
            return false;
        }
        std::fs::metadata(&self.output_path)
            .map(|m| m.is_file() && m.len() as i64 == self.output_bytes)
            .unwrap_or(false)
    }

    fn to_result(&self, extra_warning: Option<&str>) -> ConvertResult {
        let mut warnings: Vec<String> = if self.note.is_empty() {
            Vec::new()
        } else {
            vec![self.note.clone()]
        };
        if let Some(warning) = extra_warning {
            warnings.push(warning.to_string());
        }
        ConvertResult {
            entry_name: self.entry_name.clone(),
            status: "ok".to_string(),
            glb_path: self.output_path.clone(),
            glb_bytes: self.output_bytes,
            vertex_count: self.vertex_count,
            triangle_count: self.triangle_count,
            material_count: self.material_count,
            texture_count: self.texture_count,
            geometry_count: 0,
            frame_count: 0,
            texture_status: if self.texture_count > 0 {
                "decoded".to_string()
            } else {
                "none".to_string()
            },
            duration_ms: 0,
            cached: true,
            warnings,
            bbox_min: parse_triple(&self.bbox_min).unwrap_or([0.0; 3]),
            bbox_max: parse_triple(&self.bbox_max).unwrap_or([0.0; 3]),
            dimensions: parse_triple(&self.dimensions).unwrap_or([0.0; 3]),
            has_alpha: self.has_alpha != 0,
            texture_names: serde_json::from_str(&self.texture_names).unwrap_or_default(),
        }
    }
}

const CACHE_ROW_SELECT: &str = "SELECT cache_key, entry_name, output_path, output_bytes, \
     vertex_count, triangle_count, material_count, texture_count, note, \
     bbox_min, bbox_max, dimensions, has_alpha, texture_names \
     FROM conversion_cache";

fn cache_row_from(row: &rusqlite::Row<'_>) -> rusqlite::Result<CacheRow> {
    Ok(CacheRow {
        cache_key: row.get(0)?,
        entry_name: row.get(1)?,
        output_path: row.get(2)?,
        output_bytes: row.get(3)?,
        vertex_count: row.get(4)?,
        triangle_count: row.get(5)?,
        material_count: row.get(6)?,
        texture_count: row.get(7)?,
        note: row.get(8)?,
        bbox_min: row.get(9)?,
        bbox_max: row.get(10)?,
        dimensions: row.get(11)?,
        has_alpha: row.get(12)?,
        texture_names: row.get(13)?,
    })
}

fn cache_rows_for_entry(conn: &Connection, entry_name: &str) -> AppResult<Vec<CacheRow>> {
    let sql = format!("{CACHE_ROW_SELECT} WHERE entry_name = ?1 COLLATE NOCASE AND status = 'ok'");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![entry_name], cache_row_from)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// Outcome of looking up the current winner's cached GLB.
pub(crate) enum CacheSelection {
    /// Exact key match (winner DFF+TXD identities and content hashes).
    Exact(CacheRow),
    /// The source payloads could not be read/verified right now, but
    /// exactly one versioned row matches the current winner identity
    /// recorded in the database. Served with a warning, never chosen
    /// by recency among several candidates.
    Identity(CacheRow),
    /// Cache rows exist for the name but none is the current winner's
    /// (legacy pre-P7-1b rows, a different winner, changed content, a
    /// missing/truncated file, or an ambiguous identity match). The
    /// rows and files are left untouched; reconversion is required.
    Stale { rows: usize },
    /// No cache row for the name at all.
    None,
}

pub(crate) struct CacheLookup {
    pub selection: CacheSelection,
    /// Resolved inputs, when the lookup already read them, so a
    /// following conversion does not resolve (and content-scan) twice.
    pub inputs: Option<ConversionInputs>,
}

/// Selects the cached GLB for the *current* resolver winner of
/// `entry_name` — never the newest row per name and never a legacy
/// row. Cheap paths first: with no versioned row for the name, no
/// payload is read and no content scan runs.
pub(crate) fn select_winner_cache(
    conn: &Connection,
    entry_name: &str,
) -> AppResult<CacheLookup> {
    let rows = cache_rows_for_entry(conn, entry_name)?;
    if rows.is_empty() {
        return Ok(CacheLookup {
            selection: CacheSelection::None,
            inputs: None,
        });
    }
    let versioned: Vec<&CacheRow> = rows
        .iter()
        .filter(|r| r.cache_key.starts_with(&format!("{CACHE_KEY_PREFIX}|")))
        .collect();
    if versioned.is_empty() {
        return Ok(CacheLookup {
            selection: CacheSelection::Stale { rows: rows.len() },
            inputs: None,
        });
    }

    match resolve_conversion_inputs(conn, entry_name) {
        Ok(Some(inputs)) if inputs.key_reliable => {
            let exact = versioned
                .iter()
                .find(|r| r.cache_key == inputs.cache_key)
                .map(|r| (*r).clone());
            let selection = match exact {
                Some(row) if row.usable() => CacheSelection::Exact(row),
                _ => CacheSelection::Stale { rows: rows.len() },
            };
            Ok(CacheLookup {
                selection,
                inputs: Some(inputs),
            })
        }
        Ok(inputs) => {
            // Entry vanished from the index, or the DFF no longer
            // parses so the content-tier TXD is unproven: fall back to
            // a unique identity match, otherwise stale.
            let selection = identity_selection(conn, entry_name, &versioned, rows.len())?;
            Ok(CacheLookup { selection, inputs })
        }
        Err(_) => {
            // Winner payload unreadable (archive moved/offline): same
            // unique-identity rule.
            let selection = identity_selection(conn, entry_name, &versioned, rows.len())?;
            Ok(CacheLookup {
                selection,
                inputs: None,
            })
        }
    }
}

fn identity_selection(
    conn: &Connection,
    entry_name: &str,
    versioned: &[&CacheRow],
    total_rows: usize,
) -> AppResult<CacheSelection> {
    let Some(identity) = winner_identity(conn, entry_name)? else {
        return Ok(CacheSelection::Stale { rows: total_rows });
    };
    let dff_prefix = dff_identity_prefix(&identity.dff);
    let txd_segment = txd_identity_segment(identity.txd.as_ref());
    let matches: Vec<&CacheRow> = versioned
        .iter()
        .filter(|r| {
            r.cache_key.starts_with(&dff_prefix)
                && (!identity.txd_known || r.cache_key.contains(&txd_segment))
                && r.usable()
        })
        .copied()
        .collect();
    Ok(match matches.len() {
        1 => CacheSelection::Identity(matches[0].clone()),
        _ => CacheSelection::Stale { rows: total_rows },
    })
}

/// DFF identity prefixes of every versioned cache row, for the
/// explorer list's cached badge (winner-scoped; legacy rows excluded).
pub(crate) fn cached_dff_identity_prefixes(
    conn: &Connection,
) -> AppResult<std::collections::HashSet<String>> {
    let mut stmt = conn.prepare(
        "SELECT cache_key FROM conversion_cache WHERE status = 'ok' AND cache_key LIKE ?1",
    )?;
    let rows = stmt.query_map(params![format!("{CACHE_KEY_PREFIX}|%")], |r| {
        r.get::<_, String>(0)
    })?;
    let mut out = std::collections::HashSet::new();
    for row in rows {
        let key = row?;
        if let Some(at) = key.find("|sha:") {
            out.insert(key[..at + 1].to_string());
        }
    }
    Ok(out)
}

/// Reads the current winner's cached GLB bytes for the WebView.
/// Legacy/stale/ambiguous cache is an honest error naming the remedy,
/// never a silent serve of another archive's bytes.
pub(crate) fn read_winner_glb(conn: &Connection, entry_name: &str) -> Result<Vec<u8>, String> {
    let lookup = select_winner_cache(conn, entry_name).map_err(|e| e.to_string())?;
    let row = match lookup.selection {
        CacheSelection::Exact(row) | CacheSelection::Identity(row) => row,
        CacheSelection::Stale { rows } => {
            return Err(format!(
                "cache GLB untuk '{entry_name}' basi ({rows} baris lama/bukan winner saat ini \
                 tidak dipakai dan tidak dihapus); jalankan konversi terlebih dahulu"
            ));
        }
        CacheSelection::None => {
            return Err(format!(
                "GLB untuk '{entry_name}' belum ada; jalankan konversi terlebih dahulu"
            ));
        }
    };
    let bytes = std::fs::read(&row.output_path)
        .map_err(|e| format!("gagal membaca GLB cache '{}': {e}", row.output_path))?;
    if bytes.len() as i64 != row.output_bytes || !bytes.starts_with(b"glTF") {
        return Err(format!(
            "file cache GLB '{}' tidak utuh (ukuran/magic tidak cocok); \
             jalankan konversi ulang",
            row.output_path
        ));
    }
    Ok(bytes)
}

fn cancelled_result(entry_name: &str, started: Instant) -> ConvertResult {
    let mut res = ConvertResult::empty_cancelled(entry_name);
    res.duration_ms = started.elapsed().as_millis() as i64;
    res
}

/// Converts the resolver-winning DFF entry (plus its winning TXD, when
/// present) into a GLB file.
///
/// `archive` is kept for call-site compatibility but is no longer
/// authoritative: the bytes always come from the resolver winner's
/// archive (baseline read the winner's offset/size from the caller's
/// archive, which could be a loser's bytes). `out_dir` receives
/// `<entry>.<key-hash>.glb`; a cached result is reused only on an
/// exact winner-identity + content-hash key match (or the documented
/// unique-identity fallback when the source is unreadable). Legacy
/// pre-P7-1b cache rows/files are never reused or deleted here.
pub fn convert_entry(
    conn: &Connection,
    archive: &Path,
    entry_name: &str,
    out_dir: &Path,
    cancel: &AtomicBool,
) -> AppResult<ConvertResult> {
    let started = Instant::now();
    let _ = archive;

    let Some(identity) = winner_identity(conn, entry_name)? else {
        return Err(AppError::InvalidInput(format!(
            "IMG entry '{entry_name}' not found in scanned archives"
        )));
    };
    let stored_name = identity.dff.entry_name.clone();

    // Cancellation is honoured before any work (including a cache lookup) so a
    // cancelled request never reports a completed conversion.
    if cancel.load(Ordering::Relaxed) {
        return Ok(cancelled_result(&stored_name, started));
    }

    let lookup = select_winner_cache(conn, entry_name)?;
    match lookup.selection {
        CacheSelection::Exact(row) => return Ok(row.to_result(None)),
        CacheSelection::Identity(row) => {
            return Ok(row.to_result(Some(
                "arsip sumber winner tidak terbaca saat ini; GLB cache dari \
                 identitas winner yang sama dipakai",
            )));
        }
        CacheSelection::Stale { .. } | CacheSelection::None => {}
    }
    if cancel.load(Ordering::Relaxed) {
        return Ok(cancelled_result(&stored_name, started));
    }

    let inputs = match lookup.inputs {
        Some(inputs) => inputs,
        None => resolve_conversion_inputs(conn, entry_name)?.ok_or_else(|| {
            AppError::InvalidInput(format!(
                "IMG entry '{entry_name}' not found in scanned archives"
            ))
        })?,
    };
    let source_id = inputs.source_id;
    let img_entry_id = inputs.dff.entry_id;
    let key = inputs.cache_key.clone();
    let out_path = out_dir.join(&inputs.output_file_name);

    let parsed = match inputs.parsed {
        Some(parsed) => parsed,
        None => dff::parse(&inputs.dff_bytes)?,
    };
    let mut warnings: Vec<String> = parsed.warnings.clone();
    let tex_names = dff_texture_names(&parsed);

    // Decode the winning TXD resolved with the inputs (IDE tier, then
    // basename, then content over winning TXDs only).
    let mut textures: Vec<GlbTexture> = Vec::new();
    let mut texture_index: std::collections::HashMap<String, usize> = Default::default();
    let mut texture_status = if tex_names.is_empty() {
        "none".to_string()
    } else {
        "missing".to_string()
    };

    let mask_names = dff_mask_names(&parsed);
    // Decoded mask rasters by lowercase name, composed into diffuse
    // alpha below (P11-2). Masks are not emitted as GLB textures.
    let mut mask_pixels: std::collections::HashMap<String, (u32, u32, Vec<u8>)> =
        Default::default();
    let mut texture_has_alpha: Vec<bool> = Vec::new();
    let mut decoded_any = false;
    match (&inputs.txd, &inputs.txd_bytes) {
        (Some(_), Some(tbytes)) => match txd::parse(tbytes) {
            Ok(dict) => {
                // First pass: masks named by DFF materials or by the
                // raster's own mask field.
                for tex in &dict.textures {
                    let tex_key = tex.name.to_ascii_lowercase();
                    let raster_mask = tex.mask_name.to_ascii_lowercase();
                    let wanted_mask = mask_names.contains(&tex_key)
                        || dict.textures.iter().any(|t| {
                            t.mask_name.eq_ignore_ascii_case(&tex.name)
                                && tex_names.contains(&t.name.to_ascii_lowercase())
                        });
                    let _ = raster_mask;
                    if !wanted_mask || mask_pixels.contains_key(&tex_key) {
                        continue;
                    }
                    if let Some(raster) = tex.rasters.first() {
                        let raw = &tbytes
                            [raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
                        if let Ok(Some(rgba)) = txd::decode_rgba8(raster, raw) {
                            mask_pixels.insert(tex_key, (raster.width, raster.height, rgba));
                        }
                    }
                }
                for tex in &dict.textures {
                    let tex_key = tex.name.to_ascii_lowercase();
                    if !tex_names.contains(&tex_key) || texture_index.contains_key(&tex_key) {
                        continue;
                    }
                    let Some(raster) = tex.rasters.first() else { continue };
                    let raw =
                        &tbytes[raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
                    match txd::decode_rgba8(raster, raw) {
                        Ok(Some(mut rgba)) => {
                            // P11-2 mask composition: DFF mask name
                            // wins, then the raster's own mask field.
                            let dff_mask = parsed
                                .geometries
                                .iter()
                                .flat_map(|g| g.materials.iter())
                                .find(|m| {
                                    m.texture_name
                                        .as_deref()
                                        .map(|n| n.eq_ignore_ascii_case(&tex.name))
                                        .unwrap_or(false)
                                })
                                .and_then(|m| m.texture_mask_name.clone());
                            let mask_name = dff_mask
                                .filter(|n| !n.is_empty())
                                .or_else(|| {
                                    if tex.mask_name.is_empty() {
                                        None
                                    } else {
                                        Some(tex.mask_name.clone())
                                    }
                                });
                            if let Some(mask_name) = mask_name {
                                match mask_pixels.get(&mask_name.to_ascii_lowercase()) {
                                    Some((mw, mh, mpix)) => {
                                        match txd::compose_mask_alpha(
                                            &mut rgba,
                                            raster.width,
                                            raster.height,
                                            mpix,
                                            *mw,
                                            *mh,
                                        ) {
                                            Ok(()) => warnings.push(format!(
                                                "texture '{}': mask '{}' dikomposisi ke alpha",
                                                tex.name, mask_name
                                            )),
                                            Err(err) => warnings.push(format!(
                                                "texture '{}': mask '{}' tidak dikomposisi: {err}",
                                                tex.name, mask_name
                                            )),
                                        }
                                    }
                                    None => warnings.push(format!(
                                        "texture '{}': mask '{}' tidak ditemukan di TXD winner; tekstur asli dipertahankan",
                                        tex.name, mask_name
                                    )),
                                }
                            }
                            let idx = textures.len();
                            texture_has_alpha
                                .push(rgba.iter().skip(3).step_by(4).any(|a| *a < 255));
                            textures.push(GlbTexture {
                                name: tex.name.clone(),
                                width: raster.width,
                                height: raster.height,
                                rgba,
                            });
                            texture_index.insert(tex_key, idx);
                            decoded_any = true;
                        }
                        Ok(None) => {
                            warnings.push(format!(
                                "texture '{}' uses unsupported format {}",
                                tex.name,
                                txd::format_status(raster)
                            ));
                        }
                        Err(err) => warnings.push(format!("texture '{}': {err}", tex.name)),
                    }
                }
            }
            Err(err) => warnings.push(format!("TXD parse failed: {err}")),
        },
        (Some(candidate), None) => {
            warnings.push(format!(
                "TXD winner '{}' di {} tidak terbaca; tekstur dilewati",
                candidate.entry_name, candidate.archive_label
            ));
        }
        (None, _) => {}
    }

    if decoded_any {
        texture_status = "decoded".to_string();
    } else if !tex_names.is_empty() && texture_status == "missing" {
        warnings.push(format!(
            "no TXD found containing the {} referenced texture name(s)",
            tex_names.len()
        ));
    }

    // P11-3 diagnostics: referenced texture not decoded (missing or
    // unsupported) is named per material, never silently substituted.
    for (gi, geom) in parsed.geometries.iter().enumerate() {
        for (mi, m) in geom.materials.iter().enumerate() {
            if let Some(name) = &m.texture_name {
                if !texture_index.contains_key(&name.to_ascii_lowercase()) {
                    warnings.push(format!(
                        "material geometri {gi} slot {mi}: tekstur '{name}' tidak terdekode (hilang/unsupported); warna diffuse dipakai"
                    ));
                }
            }
        }
        if geom.prelit.len() == geom.positions.len() && !geom.prelit.is_empty() {
            warnings.push(format!(
                "geometri {gi}: {} vertex colour prelit dibawa ke GLB COLOR_0",
                geom.prelit.len()
            ));
        }
    }

    // Build GLB materials and meshes.
    let mut materials: Vec<GlbMaterial> = Vec::new();
    let mut material_lookup: std::collections::HashMap<String, usize> = Default::default();
    let mut meshes: Vec<GlbMesh> = Vec::new();
    let mut translations: Vec<[f32; 3]> = Vec::new();

    for (gi, geom) in parsed.geometries.iter().enumerate() {
        // Ensure materials exist for every index referenced by the triangles.
        let mut local_mat: Vec<usize> = Vec::new();
        for (mi, m) in geom.materials.iter().enumerate() {
            let mat_name = format!("{}_{}", m.texture_name.clone().unwrap_or_else(|| "mat".to_string()), gi);
            // P11-3: dedup only truly identical materials — same
            // texture with different colour/flags/mask must not merge.
            let dedup_key = format!(
                "{mat_name}|{:?}|{}|{}|{}",
                m.color,
                m.flags,
                m.texture_mask_name.clone().unwrap_or_default().to_ascii_lowercase(),
                m.textured
            );
            let mat_idx = if let Some(existing) = material_lookup.get(&dedup_key) {
                // P7-4 provenance: a deduped GLB material still owns every
                // DFF material index collapsed into it, so the Studio
                // preview can map materialindex -> mesh exactly instead
                // of guessing from GLB order (which dedup distorts).
                materials[*existing].dff_material_indices.push(mi);
                *existing
            } else {
                let tex = m
                    .texture_name
                    .as_ref()
                    .map(|n| n.to_ascii_lowercase())
                    .and_then(|n| texture_index.get(&n).copied());
                let alpha = (m.color[3] > 0 && m.color[3] < 255)
                    || tex.map(|t| texture_has_alpha.get(t).copied().unwrap_or(false)).unwrap_or(false)
                    || m.texture_mask_name.is_some();
                materials.push(GlbMaterial {
                    name: mat_name.clone(),
                    dff_geometry: Some(gi),
                    dff_material_indices: vec![mi],
                    dff_texture_name: m.texture_name.clone(),
                    base_color: [
                        m.color[0] as f32 / 255.0,
                        m.color[1] as f32 / 255.0,
                        m.color[2] as f32 / 255.0,
                        if m.color[3] == 0 { 1.0 } else { m.color[3] as f32 / 255.0 },
                    ],
                    alpha_blend: alpha,
                    base_color_texture: tex,
                    double_sided: true,
                });
                let idx = materials.len() - 1;
                material_lookup.insert(dedup_key, idx);
                idx
            };
            local_mat.push(mat_idx);
        }
        if local_mat.is_empty() {
            materials.push(GlbMaterial {
                name: format!("mat_{gi}"),
                // No DFF material list: no materialindex maps to this
                // synthetic material (empty indices, stated in extras).
                dff_geometry: Some(gi),
                dff_material_indices: vec![],
                dff_texture_name: None,
                base_color: [1.0, 1.0, 1.0, 1.0],
                alpha_blend: false,
                base_color_texture: None,
                double_sided: true,
            });
            local_mat.push(materials.len() - 1);
        }

        // Group triangles by material.
        let mut by_material: std::collections::BTreeMap<usize, Vec<u32>> = Default::default();
        let mut clamped_materials = 0usize;
        for (t, tri) in geom.triangles.iter().enumerate() {
            let mat = match geom.triangle_materials.get(t) {
                Some(m) if (*m as usize) < local_mat.len() => local_mat[*m as usize],
                Some(_) => {
                    // P11-5: out-of-range slot is counted and reported,
                    // never silently remapped to the last material.
                    clamped_materials += 1;
                    local_mat[0]
                }
                None => local_mat[0],
            };
            let list = by_material.entry(mat).or_default();
            list.extend_from_slice(&[tri[0], tri[1], tri[2]]);
        }

        let uvs = geom.uvs.first();
        let mut primitives = Vec::new();
        for (mat, indices) in by_material {
            if indices.is_empty() {
                continue;
            }
            primitives.push(GlbPrimitive {
                positions: geom.positions.clone(),
                normals: geom.normals.clone(),
                uvs: uvs.cloned().unwrap_or_default(),
                colors: if geom.prelit.len() == geom.positions.len() {
                    geom.prelit
                        .iter()
                        .map(|c| {
                            [
                                c[0] as f32 / 255.0,
                                c[1] as f32 / 255.0,
                                c[2] as f32 / 255.0,
                                c[3] as f32 / 255.0,
                            ]
                        })
                        .collect()
                } else {
                    Vec::new()
                },
                indices,
                material: mat,
            });
        }
        if clamped_materials > 0 {
            warnings.push(format!(
                "geometri {gi}: {clamped_materials} segitiga mereferensikan slot material di luar {} slot; dipetakan ke slot 0 dan dicatat",
                local_mat.len()
            ));
        }
        if primitives.is_empty() {
            // P11-5: a geometry with no triangles is reported, not
            // silently dropped from the geometry count.
            warnings.push(format!(
                "geometri {gi}: tidak ada segitiga ({} vertex); tidak masuk GLB",
                geom.positions.len()
            ));
            continue;
        }
        // P11-5: frame/transform come from the atomic that references
        // this geometry, not from assuming frame index == geometry
        // index. Fallback to gi only when no atomic references it.
        let frame_idx = parsed
            .atomics
            .iter()
            .find(|a| a.geometry_index as usize == gi)
            .map(|a| a.frame_index as usize)
            .unwrap_or(gi);
        let frame_name = parsed
            .frames
            .get(frame_idx)
            .map(|f| f.name.clone())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| format!("geometry_{gi}"));
        meshes.push(GlbMesh {
            name: frame_name,
            primitives,
            dff_geometry: Some(gi),
        });
        let t = parsed
            .frames
            .get(frame_idx)
            .map(|f| [f.position[0], f.position[2], -f.position[1]])
            .unwrap_or([0.0, 0.0, 0.0]);
        translations.push(t);
    }

    if meshes.is_empty() {
        return Err(AppError::Format(format!(
            "entry '{stored_name}' produced no renderable geometry"
        )));
    }

    let vertex_count: u64 = parsed.geometries.iter().map(|g| g.positions.len() as u64).sum();
    let triangle_count: u64 = parsed.geometries.iter().map(|g| g.triangles.len() as u64).sum();
    let material_count = materials.len() as u64;
    let texture_count = textures.len() as u64;
    let geometry_count = parsed.geometries.len() as u64;
    let frame_count = parsed.frames.len() as u64;

    // Aggregate bounding box across all geometries (DFF coordinates; z-up).
    let mut bbox_min = [f32::INFINITY; 3];
    let mut bbox_max = [f32::NEG_INFINITY; 3];
    for g in &parsed.geometries {
        for axis in 0..3 {
            bbox_min[axis] = bbox_min[axis].min(g.bounding_box[0][axis]);
            bbox_max[axis] = bbox_max[axis].max(g.bounding_box[1][axis]);
        }
    }
    if vertex_count == 0 {
        bbox_min = [0.0; 3];
        bbox_max = [0.0; 3];
    }
    let dimensions = [
        (bbox_max[0] - bbox_min[0]).max(0.0),
        (bbox_max[1] - bbox_min[1]).max(0.0),
        (bbox_max[2] - bbox_min[2]).max(0.0),
    ];
    let has_alpha = materials.iter().any(|m| m.alpha_blend);
    let texture_names_list: Vec<String> = textures.iter().map(|t| t.name.clone()).collect();
    let bbox_min_json = format!("{},{},{}", bbox_min[0], bbox_min[1], bbox_min[2]);
    let bbox_max_json = format!("{},{},{}", bbox_max[0], bbox_max[1], bbox_max[2]);
    let dimensions_json = format!("{},{},{}", dimensions[0], dimensions[1], dimensions[2]);
    let texture_names_json = serde_json::to_string(&texture_names_list).unwrap_or_else(|_| "[]".to_string());

    let model = GlbModel {
        meshes,
        materials,
        textures,
        translations,
    };
    let glb = build_glb(&model)?;
    // P11-5: every written GLB is re-validated from its bytes; a
    // structural problem fails the conversion instead of caching a
    // corrupt preview.
    let validation = validate_glb(&glb);
    if !validation.valid {
        return Err(AppError::Format(format!(
            "GLB hasil konversi tidak valid: {}",
            validation.errors.join("; ")
        )));
    }
    if (validation.meshes as u64) < geometry_count {
        warnings.push(format!(
            "GLB memuat {} mesh dari {} geometri DFF (selisih tercatat di peringatan geometri kosong)",
            validation.meshes, geometry_count
        ));
    }

    std::fs::create_dir_all(out_dir)?;
    std::fs::write(&out_path, &glb)?;

    let duration = started.elapsed().as_millis() as i64;
    let note = warnings.join(" | ");
    conn.execute(
        "INSERT INTO conversion_cache
         (cache_key, source_id, img_entry_id, entry_name, format, output_path, output_bytes,
          vertex_count, triangle_count, material_count, texture_count, status, note,
          bbox_min, bbox_max, dimensions, has_alpha, texture_names)
         VALUES (?1, ?2, ?3, ?4, 'glb', ?5, ?6, ?7, ?8, ?9, ?10, 'ok', ?11, ?12, ?13, ?14, ?15, ?16)
         ON CONFLICT(cache_key) DO UPDATE SET
           source_id = excluded.source_id,
           img_entry_id = excluded.img_entry_id,
           entry_name = excluded.entry_name,
           output_path = excluded.output_path,
           output_bytes = excluded.output_bytes,
           vertex_count = excluded.vertex_count,
           triangle_count = excluded.triangle_count,
           material_count = excluded.material_count,
           texture_count = excluded.texture_count,
           status = 'ok',
           note = excluded.note,
           bbox_min = excluded.bbox_min,
           bbox_max = excluded.bbox_max,
           dimensions = excluded.dimensions,
           has_alpha = excluded.has_alpha,
           texture_names = excluded.texture_names,
           created_at = datetime('now')",
        params![
            key,
            source_id,
            img_entry_id,
            stored_name,
            out_path.to_string_lossy(),
            glb.len() as i64,
            vertex_count as i64,
            triangle_count as i64,
            material_count as i64,
            texture_count as i64,
            note,
            bbox_min_json,
            bbox_max_json,
            dimensions_json,
            if has_alpha { 1i64 } else { 0i64 },
            texture_names_json
        ],
    )?;

    Ok(ConvertResult {
        entry_name: stored_name,
        status: "ok".to_string(),
        glb_path: out_path.to_string_lossy().to_string(),
        glb_bytes: glb.len() as i64,
        vertex_count: vertex_count as i64,
        triangle_count: triangle_count as i64,
        material_count: material_count as i64,
        texture_count: texture_count as i64,
        geometry_count: geometry_count as i64,
        frame_count: frame_count as i64,
        texture_status,
        duration_ms: duration,
        cached: false,
        warnings,
        bbox_min,
        bbox_max,
        dimensions,
        has_alpha,
        texture_names: texture_names_list,
    })
}

/// Parses "a,b,c" back into a triple. Returns None when malformed.
fn parse_triple(text: &str) -> Option<[f32; 3]> {
    let mut parts = text.split(',');
    let a = parts.next()?.trim().parse::<f32>().ok()?;
    let b = parts.next()?.trim().parse::<f32>().ok()?;
    let c = parts.next()?.trim().parse::<f32>().ok()?;
    Some([a, b, c])
}

/// Output directory for converted GLB files: `<app_data>/glb_cache`.
pub fn default_output_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("OBJECT_EXPLORER_GLB_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    let base = std::env::var("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("com.databyte.gtasamp.objectexplorer").join("glb_cache")
}

/// Reads the payload bytes of the P6-3 resolver-winning IMG entry.
pub fn read_at_entry(conn: &Connection, entry_name: &str) -> AppResult<Vec<u8>> {
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let Some(decision) = crate::resolver::resolve_entry(conn, &ctx, entry_name)? else {
        return Err(AppError::InvalidInput(format!(
            "IMG entry '{entry_name}' not found in scanned archives"
        )));
    };
    read_at(
        Path::new(&decision.chosen.archive_path),
        decision.chosen.offset_bytes as u64,
        decision.chosen.size_bytes as u64,
    )
}

/// Reads a payload from an archive. Exposed for the IPC layer.
pub fn read_at(path: &Path, offset: u64, size: u64) -> AppResult<Vec<u8>> {
    if size as usize > MAX_PAYLOAD {
        return Err(AppError::Format(format!(
            "payload of {size} bytes exceeds the {MAX_PAYLOAD} byte limit"
        )));
    }
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    if offset.checked_add(size).map_or(true, |end| end > len) {
        return Err(AppError::Format(format!(
            "payload range {offset}+{size} exceeds archive of {len} bytes"
        )));
    }
    file.seek(SeekFrom::Start(offset))?;
    let mut buf = vec![0u8; size as usize];
    file.read_exact(&mut buf)?;
    Ok(buf)
}

/// Lists cached conversions, newest first.
pub fn list_conversions(conn: &Connection) -> AppResult<Vec<crate::assets::summary::ConversionRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, entry_name, output_path, output_bytes, vertex_count, triangle_count,
                material_count, texture_count, status, note, created_at
         FROM conversion_cache ORDER BY id DESC LIMIT 200",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(crate::assets::summary::ConversionRow {
                id: r.get(0)?,
                entry_name: r.get(1)?,
                output_path: r.get(2)?,
                output_bytes: r.get(3)?,
                vertex_count: r.get(4)?,
                triangle_count: r.get(5)?,
                material_count: r.get(6)?,
                texture_count: r.get(7)?,
                status: r.get(8)?,
                note: r.get(9)?,
                created_at: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}
