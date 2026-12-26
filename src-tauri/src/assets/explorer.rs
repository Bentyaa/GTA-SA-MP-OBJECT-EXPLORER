//! Phase 3 queries: explorer model list, model details, cache info, texture
//! thumbnails, favorites, and Pawn presets.
//!
//! All values come from the SQLite data produced by Phase 1/2/2-advanced. When
//! a field is not present in the database it is returned as `None`/empty and
//! the UI shows "Unknown" — nothing is fabricated.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::assets::convert::default_output_dir;
use crate::assets::{col, glb, txd};
use crate::error::AppResult;

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 200;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerModel {
    pub entry_name: String,
    pub model_id: Option<i64>,
    pub model_name: Option<String>,
    pub section: Option<String>,
    pub txd_name: Option<String>,
    pub size_bytes: i64,
    pub glb_cached: bool,
    pub dbl_resolved: bool,
    // ---- Phase 6 P6-3 resolver (additive) ----
    /// Definitions sharing this model name; >1 means the displayed
    /// definition is the resolver winner, losers remain in ide_models.
    pub ide_definitions: i64,
    pub ide_category: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerQuery {
    pub query: String,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
    pub with_model_id: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerPage {
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
    pub query: String,
    pub items: Vec<ExplorerModel>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextureEntry {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub depth: u8,
    pub levels: u8,
    pub d3d_format: String,
    pub raster_format: String,
    pub compression: u8,
    pub has_alpha_hint: bool,
    pub status: String,
    pub material: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TexturePage {
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
    pub query: String,
    pub items: Vec<TextureEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDetails {
    pub entry_name: String,
    pub model_id: Option<i64>,
    pub model_name: Option<String>,
    pub section: Option<String>,
    pub txd_name: Option<String>,
    pub col_available: bool,
    pub col_entry: Option<String>,
    // ---- Phase 6 P6-2 provenance (all additive; None = not in DB) ----
    /// IMG archive path holding the DFF entry the runtime would read
    /// (P6-3 resolver winner); `dff_archives` lists every archive
    /// holding that entry name in resolver order.
    pub dff_archive: Option<String>,
    pub dff_archive_label: Option<String>,
    pub dff_archives: Vec<String>,
    pub txd_archive: Option<String>,
    pub txd_archive_label: Option<String>,
    pub txd_archives: Vec<String>,
    /// TXD resolution tier: `ide` | `basename` | `content` |
    /// `ide-unresolved` (IDE names a TXD that is not in any scanned
    /// archive) | None (no TXD known at all).
    pub txd_resolution: Option<String>,
    pub ide_file: Option<String>,
    pub ide_line_no: Option<i64>,
    /// How many IDE definitions share this model name (duplicates are
    /// shown, not merged; the displayed row is the P6-3 resolver winner).
    pub ide_definitions: i64,
    pub ide_category: Option<String>,
    /// Resolver decision reason when several definitions share the name.
    pub ide_resolution_reason: Option<String>,
    pub col_archive: Option<String>,
    pub col_archive_label: Option<String>,
    pub col_model_name: Option<String>,
    pub col_header_model_id: Option<i64>,
    pub col_magic: Option<String>,
    pub col_body_status: Option<String>,
    /// COL resolution: `name+id` | `name` | `id` | `conflict` |
    /// `unsupported:<tier>` | `not-in-index` | `legacy-sibling` |
    /// `legacy-scan` | `sibling-entry` (exact sibling entry exists but is
    /// not indexed) | None.
    pub col_resolution: Option<String>,
    pub col_provenance: Option<String>,
    /// P6-3 discrepancy note: name match chosen, but its header ID
    /// differs and/or the Model ID points at another COL model.
    pub col_conflict: Option<String>,
    pub glb_status: String,
    pub glb_path: String,
    pub glb_bytes: i64,
    pub vertex_count: Option<i64>,
    pub triangle_count: Option<i64>,
    pub geometry_count: Option<i64>,
    pub frame_count: Option<i64>,
    pub material_count: Option<i64>,
    pub texture_count: Option<i64>,
    pub has_alpha: bool,
    pub bbox_min: Option<[f32; 3]>,
    pub bbox_max: Option<[f32; 3]>,
    pub dimensions: Option<[f32; 3]>,
    pub texture_names: Vec<String>,
    pub cached: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlbCacheInfo {
    pub dir: String,
    pub entries: i64,
    pub bytes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteRow {
    pub id: i64,
    pub model_id: Option<i64>,
    pub entry_name: String,
    pub label: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PawnPresetRow {
    pub id: i64,
    pub name: String,
    pub model_id: i64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub rx: f64,
    pub ry: f64,
    pub rz: f64,
    pub target: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PawnPresetInput {
    pub name: String,
    pub model_id: i64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub rx: f64,
    pub ry: f64,
    pub rz: f64,
    pub target: String,
}

fn escape_like(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

fn parse_triple(text: &str) -> Option<[f32; 3]> {
    let mut parts = text.split(',');
    let a = parts.next()?.trim().parse::<f32>().ok()?;
    let b = parts.next()?.trim().parse::<f32>().ok()?;
    let c = parts.next()?.trim().parse::<f32>().ok()?;
    Some([a, b, c])
}

/// Paginated list of DFF entries with IDE metadata when it exists.
/// DFFs without an IDE Model ID still appear (with `modelId = null`)
/// rather than being given a fabricated ID. P6-3: the displayed
/// definition is the resolver winner for that model name and the entry
/// size comes from the resolver-winning archive — baseline was an
/// arbitrary `GROUP BY` row. Search still matches any definition of the
/// name (so a losing duplicate stays findable), display is canonical.
pub fn explorer_models(conn: &Connection, req: &ExplorerQuery) -> AppResult<ExplorerPage> {
    let limit = req.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let offset = req.offset.unwrap_or(0).max(0);
    let text = req.query.trim().to_string();
    let text_lower = text.to_ascii_lowercase();
    let text_id: Option<i64> = text.parse().ok();

    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let definitions = crate::resolver::all_definitions(conn, &ctx)?;
    let mut defs_by_name: std::collections::HashMap<String, Vec<crate::resolver::IdeDefinition>> =
        std::collections::HashMap::new();
    for def in definitions {
        defs_by_name
            .entry(def.model_name.trim().to_ascii_lowercase())
            .or_default()
            .push(def);
    }
    let cached: std::collections::HashSet<String> = {
        let mut stmt = conn.prepare("SELECT entry_name FROM conversion_cache")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .map(|n| n.to_ascii_lowercase())
            .collect()
    };

    let decisions = crate::resolver::entry_decisions_by_extension(conn, &ctx, "dff")?;
    let mut names: Vec<&String> = decisions
        .keys()
        .filter(|name| name.ends_with(".dff"))
        .collect();
    names.sort();

    let mut items: Vec<ExplorerModel> = Vec::new();
    for name_lower in names {
        let decision = &decisions[name_lower];
        let base = name_lower.strip_suffix(".dff").unwrap_or(name_lower);
        let group = defs_by_name.get(base);
        let chosen = group.and_then(|defs| {
            crate::resolver::decide_definitions(
                defs[0].model_id,
                &defs[0].model_name,
                defs.clone(),
            )
            .map(|d| d.chosen)
        });
        if req.with_model_id == Some(true) && chosen.is_none() {
            continue;
        }
        if !text.is_empty() {
            let name_hit = name_lower.contains(&text_lower);
            let def_hit = group
                .map(|defs| {
                    defs.iter().any(|d| {
                        d.model_name.to_ascii_lowercase().contains(&text_lower)
                            || text_id == Some(d.model_id)
                    })
                })
                .unwrap_or(false);
            if !name_hit && !def_hit {
                continue;
            }
        }
        items.push(ExplorerModel {
            entry_name: decision.chosen.entry_name.clone(),
            size_bytes: decision.chosen.size_bytes,
            model_id: chosen.as_ref().map(|d| d.model_id),
            model_name: chosen.as_ref().map(|d| d.model_name.clone()),
            section: chosen.as_ref().map(|d| d.section.clone()),
            txd_name: chosen.as_ref().map(|d| d.txd_name.clone()),
            glb_cached: cached.contains(name_lower),
            dbl_resolved: chosen.is_some(),
            ide_definitions: group.map(|g| g.len() as i64).unwrap_or(0),
            ide_category: chosen.as_ref().map(|d| d.category.clone()),
        });
    }

    let total = items.len() as i64;
    let start = (offset as usize).min(items.len());
    let end = (start + limit as usize).min(items.len());
    Ok(ExplorerPage {
        total,
        limit,
        offset,
        query: text,
        items: items[start..end].to_vec(),
    })
}

/// Full metadata for one DFF entry: IDE model identity, TXD name, COL presence,
/// cached conversion facts, and dimensions when a conversion has been run.
/// Finds the COL archive containing `base` by scanning archive headers
/// only (legacy path, index empty). P6-3 name-first: every archive is
/// checked for a name match before any header-ID match is accepted, and
/// archives are visited in resolver precedence order. Returns None when
/// no archive matches; unreadable archives are skipped, never fabricated.
fn find_col_archive(conn: &Connection, base: &str, model_id: Option<i64>) -> Option<String> {
    let ctx = crate::resolver::ResolverContext::load(conn).ok()?;
    let mut stmt = conn
        .prepare(
            "SELECT e.name, s.path, e.offset_bytes, e.size_bytes, e.index_no, e.id
             FROM img_entries e
             JOIN asset_sources s ON s.id = e.source_id
             WHERE e.extension = 'col' AND e.bounds_ok = 1",
        )
        .ok()?;
    let mut rows: Vec<(String, String, i64, i64, i64, i64)> = stmt
        .query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
        })
        .ok()?
        .filter_map(|r| r.ok())
        .collect();
    rows.sort_by(|a, b| {
        ctx.archive_order(&a.1)
            .unwrap_or(crate::resolver::ORDER_UNKNOWN)
            .cmp(&ctx.archive_order(&b.1).unwrap_or(crate::resolver::ORDER_UNKNOWN))
            .then_with(|| a.1.to_ascii_lowercase().cmp(&b.1.to_ascii_lowercase()))
            .then_with(|| a.4.cmp(&b.4))
            .then_with(|| a.5.cmp(&b.5))
    });
    let mut scanned: Vec<(String, Vec<(String, u16)>)> = Vec::new();
    for (name, path, offset, size, _index, _id) in rows {
        let Ok(bytes) = crate::assets::convert::read_at(
            std::path::Path::new(&path),
            offset as u64,
            size as u64,
        ) else {
            continue;
        };
        scanned.push((name, col::model_index(&bytes)));
    }
    for (name, models) in &scanned {
        if models.iter().any(|(n, _)| n.eq_ignore_ascii_case(base)) {
            return Some(name.clone());
        }
    }
    if let Some(want) = model_id {
        for (name, models) in &scanned {
            if models.iter().any(|(_, id)| *id != 0 && *id as i64 == want) {
                return Some(name.clone());
            }
        }
    }
    None
}

/// Archives holding an entry name in P6-3 resolver order (winner
/// first). Returns (label, path) pairs, deduplicated.
fn archives_for_entry(conn: &Connection, entry_name: &str) -> Vec<(String, String)> {
    let Ok(ctx) = crate::resolver::ResolverContext::load(conn) else {
        return Vec::new();
    };
    let Ok(candidates) = crate::resolver::entry_candidates(conn, &ctx, entry_name) else {
        return Vec::new();
    };
    let mut out: Vec<(String, String)> = Vec::new();
    for candidate in candidates {
        let pair = (candidate.archive_label, candidate.archive_path);
        if !out.contains(&pair) {
            out.push(pair);
        }
    }
    out
}

pub fn model_details(conn: &Connection, entry_name: &str) -> AppResult<ModelDetails> {
    let base = entry_name
        .trim_end_matches(".dff")
        .trim_end_matches(".DFF")
        .to_string();

    // P6-3 resolver winner among definitions sharing this name
    // (baseline: newest imported definition won). Losers stay stored;
    // the decision reason travels as provenance.
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let ide_decision = crate::resolver::resolve_model_name(conn, &ctx, &base)?;
    let ide: Option<(i64, String, String, String, String, i64)> =
        ide_decision.as_ref().map(|d| {
            (
                d.chosen.model_id,
                d.chosen.model_name.clone(),
                d.chosen.section.clone(),
                d.chosen.txd_name.clone(),
                d.chosen.file_name.clone(),
                d.chosen.line_no,
            )
        });
    let ide_definitions: i64 = ide_decision
        .as_ref()
        .map(|d| 1 + d.losers.len() as i64)
        .unwrap_or(0);
    let ide_category: Option<String> =
        ide_decision.as_ref().map(|d| d.chosen.category.clone());
    let ide_resolution_reason: Option<String> = ide_decision
        .as_ref()
        .filter(|d| !d.losers.is_empty())
        .map(|d| d.reason.clone());

    let cache: Option<(
        String,
        String,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        i64,
        String,
        String,
        String,
        i64,
        String,
    )> = conn
        .query_row(
            "SELECT status, output_path, output_bytes, vertex_count, triangle_count,
                    material_count, texture_count, vertex_count, has_alpha,
                    bbox_min, bbox_max, dimensions, texture_count, texture_names
             FROM conversion_cache WHERE entry_name = ?1 COLLATE NOCASE
             ORDER BY id DESC LIMIT 1",
            params![entry_name],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                    r.get(9)?,
                    r.get(10)?,
                    r.get(11)?,
                    r.get(12)?,
                    r.get(13)?,
                ))
            },
        )
        .optional()?;

    // ---- COL (P6-2): persisted header index first. The legacy sibling +
    // archive-header scan only runs when the index is empty (DB scanned
    // before P6-2 and not backfilled yet), so Phase 5 behaviour survives
    // until the index is filled. A name-vs-ID conflict is surfaced and the
    // COL is deliberately not chosen.
    let model_id = ide.as_ref().map(|i| i.0);
    let index_models = crate::col_index::index_size(conn).unwrap_or(0);
    let mut col_entry: Option<String> = None;
    let mut col_archive: Option<String> = None;
    let mut col_archive_label: Option<String> = None;
    let mut col_model_name: Option<String> = None;
    let mut col_header_model_id: Option<i64> = None;
    let mut col_magic: Option<String> = None;
    let mut col_body_status: Option<String> = None;
    let mut col_resolution: Option<String>;
    let mut col_provenance: Option<String>;
    let mut col_conflict: Option<String> = None;

    if index_models > 0 {
        let res = crate::col_index::resolve_for_model_with_context(conn, &ctx, &base, model_id)?;
        col_resolution = Some(res.status.clone());
        col_provenance = Some(res.provenance.clone());
        if res.has_discrepancy() {
            col_conflict = Some(res.provenance.clone());
        }
        match &res.chosen {
            Some(c) => {
                col_entry = Some(c.col_entry_name.clone());
                col_archive = Some(c.archive_path.clone());
                col_archive_label = Some(c.archive_label.clone());
                col_model_name = Some(c.model_name.clone());
                col_header_model_id = Some(c.header_model_id);
                col_magic = Some(c.magic.clone());
                col_body_status = Some(c.body_status.clone());
            }
            None => {
                // Exact sibling entry that exists but was never indexed
                // (unreadable payload): keep the Phase 5 claim, labelled.
                if let Ok(Some(sibling)) = crate::col_index::unindexed_sibling_col(conn, &base) {
                    let archives = archives_for_entry(conn, &sibling);
                    col_archive_label = archives.first().map(|a| a.0.clone());
                    col_archive = archives.first().map(|a| a.1.clone());
                    col_entry = Some(sibling);
                    col_resolution = Some("sibling-entry".to_string());
                    col_provenance = Some(format!(
                        "model tidak ada di indeks COL, tetapi entry sibling persis ada dan belum terindeks; {}",
                        res.provenance
                    ));
                }
            }
        }
    } else {
        // Legacy path (index empty): sibling prefix first, then scanning
        // archive headers — exactly the Phase 5 behaviour.
        let sibling: Option<String> = {
            let mut stmt = conn.prepare(
                "SELECT e.name, s.path, e.index_no, e.id FROM img_entries e
                 JOIN asset_sources s ON s.id = e.source_id
                 WHERE e.extension = 'col' AND e.bounds_ok = 1
                   AND e.name_lower LIKE ?1 ESCAPE '\\'",
            )?;
            let rows = stmt.query_map(
                params![format!("{}%", escape_like(&base.to_ascii_lowercase()))],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, i64>(3)?,
                    ))
                },
            )?;
            let mut candidates: Vec<(String, String, i64, i64)> =
                rows.collect::<Result<Vec<_>, _>>()?;
            candidates.sort_by(|a, b| {
                ctx.archive_order(&a.1)
                    .unwrap_or(crate::resolver::ORDER_UNKNOWN)
                    .cmp(&ctx.archive_order(&b.1).unwrap_or(crate::resolver::ORDER_UNKNOWN))
                    .then_with(|| a.1.to_ascii_lowercase().cmp(&b.1.to_ascii_lowercase()))
                    .then_with(|| a.2.cmp(&b.2))
                    .then_with(|| a.3.cmp(&b.3))
            });
            candidates.into_iter().next().map(|c| c.0)
        };
        match sibling {
            Some(entry) => {
                let archives = archives_for_entry(conn, &entry);
                col_archive_label = archives.first().map(|a| a.0.clone());
                col_archive = archives.first().map(|a| a.1.clone());
                col_entry = Some(entry);
                col_resolution = Some("legacy-sibling".to_string());
                col_provenance = Some(
                    "indeks COL kosong (DB lama); entry sibling ditemukan jalur lama Phase 5 —                      jalankan backfill indeks COL"
                        .to_string(),
                );
            }
            None => {
                if let Some(entry) = find_col_archive(conn, &base, model_id) {
                    let archives = archives_for_entry(conn, &entry);
                    col_archive_label = archives.first().map(|a| a.0.clone());
                    col_archive = archives.first().map(|a| a.1.clone());
                    col_entry = Some(entry);
                    col_resolution = Some("legacy-scan".to_string());
                    col_provenance = Some(
                        "indeks COL kosong (DB lama); arsip COL ditemukan memindai header                          semua arsip jalur lama Phase 5 — jalankan backfill indeks COL"
                            .to_string(),
                    );
                } else {
                    col_resolution = Some("not-in-index".to_string());
                    col_provenance = Some(
                        "indeks COL kosong dan jalur lama tidak menemukan COL untuk model ini"
                            .to_string(),
                    );
                }
            }
        }
    }

    // ---- TXD with recorded tier: IDE name when usable, otherwise basename,
    // otherwise dictionary content (map models do not declare their TXD in
    // the IDE). Same result as Phase 5, now auditable.
    let ide_txd = ide.as_ref().map(|i| i.3.clone());
    let (txd_entry, txd_resolution): (Option<String>, Option<String>) =
        match ide_txd.as_deref() {
            Some(name) if !name.trim().is_empty() => {
                let file = format!("{}.txd", name.trim().to_ascii_lowercase());
                let exists: Option<String> =
                    crate::resolver::resolve_entry(conn, &ctx, &file)?
                        .map(|d| d.chosen.entry_name);
                match exists {
                    Some(entry) => (Some(entry), Some("ide".to_string())),
                    None => match resolve_txd_inner(conn, entry_name, Some(name))
                        .ok()
                        .flatten()
                    {
                        Some((entry, tier)) => (Some(entry), Some(tier)),
                        None => (None, Some("ide-unresolved".to_string())),
                    },
                }
            }
            _ => match resolve_txd_inner(conn, entry_name, ide_txd.as_deref())
                .ok()
                .flatten()
            {
                Some((entry, tier)) => (Some(entry), Some(tier)),
                None => (None, None),
            },
        };

    let dff_archives_pairs = archives_for_entry(conn, entry_name);
    let txd_archives_pairs = txd_entry
        .as_deref()
        .map(|name| archives_for_entry(conn, name))
        .unwrap_or_default();

    let glb_cached = cache
        .as_ref()
        .map(|c| c.0 == "ok" && !c.1.is_empty())
        .unwrap_or(false);

    let (status, path, bytes, vcount, tcount, mcount, texcount, _dup, has_alpha_num, bmin, bmax, dims, _dup2, tex_names) =
        match cache {
            Some(c) => (
                c.0, c.1, c.2, Some(c.3), Some(c.4), Some(c.5), Some(c.6), c.7, c.8, c.9, c.10, c.11, c.12, c.13,
            ),
            None => (
                "not_converted".to_string(),
                String::new(),
                0,
                None,
                None,
                None,
                None,
                0,
                0,
                String::new(),
                String::new(),
                String::new(),
                0,
                String::new(),
            ),
        };

    let texture_names: Vec<String> = serde_json::from_str(&tex_names).unwrap_or_default();

    Ok(ModelDetails {
        entry_name: entry_name.to_string(),
        model_id: ide.as_ref().map(|i| i.0),
        model_name: ide.as_ref().map(|i| i.1.clone()),
        section: ide.as_ref().map(|i| i.2.clone()),
        txd_name: txd_entry.or_else(|| ide.as_ref().map(|i| i.3.clone())),
        col_available: col_entry.is_some(),
        col_entry,
        dff_archive: dff_archives_pairs.first().map(|a| a.1.clone()),
        dff_archive_label: dff_archives_pairs.first().map(|a| a.0.clone()),
        dff_archives: dff_archives_pairs.iter().map(|a| a.1.clone()).collect(),
        txd_archive: txd_archives_pairs.first().map(|a| a.1.clone()),
        txd_archive_label: txd_archives_pairs.first().map(|a| a.0.clone()),
        txd_archives: txd_archives_pairs.iter().map(|a| a.1.clone()).collect(),
        txd_resolution,
        ide_file: ide.as_ref().map(|i| i.4.clone()),
        ide_line_no: ide.as_ref().map(|i| i.5),
        ide_definitions,
        ide_category,
        ide_resolution_reason,
        col_archive,
        col_archive_label,
        col_model_name,
        col_header_model_id,
        col_magic,
        col_body_status,
        col_resolution,
        col_provenance,
        col_conflict,
        glb_status: status,
        glb_path: path,
        glb_bytes: bytes,
        vertex_count: vcount,
        triangle_count: tcount,
        geometry_count: None,
        frame_count: None,
        material_count: mcount,
        texture_count: texcount,
        has_alpha: has_alpha_num != 0,
        bbox_min: parse_triple(&bmin),
        bbox_max: parse_triple(&bmax),
        dimensions: parse_triple(&dims),
        texture_names,
        cached: glb_cached,
    })
}

/// Texture metadata for a DFF entry: parsed from the TXD dictionary that the
/// conversion would use. Does not decode pixels.
pub fn glb_texture_info(
    conn: &Connection,
    entry_name: &str,
    query: &str,
    limit: Option<i64>,
    offset: Option<i64>,
) -> AppResult<TexturePage> {
    let limit = limit.unwrap_or(50).clamp(1, MAX_LIMIT);
    let offset = offset.unwrap_or(0).max(0);
    let text = query.trim().to_ascii_lowercase();

    // The caller may pass either a TXD entry name (Texture Browser) or a DFF
    // entry name (viewer). A `.txd` suffix is used verbatim; otherwise resolve.
    let txd_file = if entry_name.to_ascii_lowercase().ends_with(".txd") {
        Some(entry_name.to_string())
    } else {
        resolve_txd_entry_name(conn, entry_name)?
    };
    let Some(txd_file) = txd_file else {
        return Ok(TexturePage {
            total: 0,
            limit,
            offset,
            query: query.to_string(),
            items: Vec::new(),
        });
    };

    let payload = crate::assets::convert::read_at_entry(conn, &txd_file)?;
    let dict = txd::parse(&payload)?;

    let mut items: Vec<TextureEntry> = Vec::new();
    for tex in &dict.textures {
        let Some(raster) = tex.rasters.first() else { continue };
        if !text.is_empty() && !tex.name.to_ascii_lowercase().contains(&text) {
            continue;
        }
        let fmt = txd::format_status(raster).to_string();
        items.push(TextureEntry {
            name: tex.name.clone(),
            width: raster.width,
            height: raster.height,
            depth: raster.depth,
            levels: raster.levels,
            d3d_format: format!("0x{:X}", raster.d3d_format),
            raster_format: format!("0x{:X}", raster.raster_format),
            compression: raster.compression,
            has_alpha_hint: matches!(fmt.as_str(), "A8R8G8B8" | "DXT1" | "DXT3" | "DXT5"),
            status: fmt,
            material: tex.mask_name.clone(),
        });
    }
    let total = items.len() as i64;
    let start = (offset as usize).min(items.len());
    let end = (start + limit as usize).min(items.len());
    let page = items[start..end].to_vec();

    Ok(TexturePage {
        total,
        limit,
        offset,
        query: query.to_string(),
        items: page,
    })
}

/// Finds the TXD entry name that would be used for a DFF entry: IDE relation,
/// same basename, then content search.
pub fn resolve_txd_entry_name(conn: &Connection, entry_name: &str) -> AppResult<Option<String>> {
    Ok(resolve_txd_inner(conn, entry_name, None)?.map(|(name, _tier)| name))
}

/// Same resolution as [`resolve_txd_entry_name`], also returning the tier
/// that produced the hit (`ide` | `basename` | `content`) so ModelDetails
/// can record it for audit (P6-2). `preferred_ide_txd` lets model_details
/// pass the TXD name of the exact IDE row it displays instead of re-querying
/// an arbitrary duplicate definition.
fn resolve_txd_inner(
    conn: &Connection,
    entry_name: &str,
    preferred_ide_txd: Option<&str>,
) -> AppResult<Option<(String, String)>> {
    let base = entry_name
        .trim_end_matches(".dff")
        .trim_end_matches(".DFF")
        .to_string();

    // P6-3: TXD name of the resolver-winning definition (baseline: an
    // arbitrary duplicate row).
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let ide_txd: Option<String> = match preferred_ide_txd {
        Some(name) => Some(name.to_string()),
        None => crate::resolver::resolve_model_name(conn, &ctx, &base)?
            .map(|d| d.chosen.txd_name),
    };
    if let Some(t) = ide_txd {
        let lower = t.trim().to_ascii_lowercase();
        if !lower.is_empty() {
            let file = if lower.ends_with(".txd") {
                lower
            } else {
                format!("{lower}.txd")
            };
            let exists: Option<String> =
                crate::resolver::resolve_entry(conn, &ctx, &file)?
                    .map(|d| d.chosen.entry_name);
            if let Some(entry) = exists {
                return Ok(Some((entry, "ide".to_string())));
            }
        }
    }

    let same: Option<String> = crate::resolver::resolve_entry(
        conn,
        &ctx,
        &format!("{}.txd", base.to_ascii_lowercase()),
    )?
    .map(|d| d.chosen.entry_name);
    if let Some(entry) = same {
        return Ok(Some((entry, "basename".to_string())));
    }

    // Content-based: parse the DFF to get texture names and look for a TXD that
    // carries them.
    let dff_payload = crate::assets::convert::read_at_entry(conn, entry_name)?;
    let parsed = crate::assets::dff::parse(&dff_payload)?;
    let mut wanted: Vec<String> = Vec::new();
    for g in &parsed.geometries {
        for m in &g.materials {
            if let Some(n) = &m.texture_name {
                let lower = n.to_ascii_lowercase();
                if !lower.is_empty() && !wanted.contains(&lower) {
                    wanted.push(lower);
                }
            }
        }
    }
    if wanted.is_empty() {
        return Ok(None);
    }

    // Content tier scans distinct TXD names (resolver winner per name,
    // read via read_at_entry) smallest first, name as stable tiebreak.
    let mut stmt = conn.prepare(
        "SELECT name, offset_bytes, size_bytes FROM img_entries
         WHERE extension = 'txd' AND bounds_ok = 1 AND size_bytes <= 8000000
         ORDER BY size_bytes ASC, name_lower ASC, id ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
    })?;
    let mut best: Option<(usize, String)> = None;
    for row in rows {
        let (name, off, size) = row?;
        let Some(path) = source_path_for_entry(conn, &name)? else {
            continue;
        };
        let Ok(bytes) = crate::assets::convert::read_at(std::path::Path::new(&path), off as u64, size as u64) else {
            continue;
        };
        let Ok(dict) = txd::parse(&bytes) else { continue };
        let names: Vec<String> = dict.textures.iter().map(|t| t.name.to_ascii_lowercase()).collect();
        let hits = wanted.iter().filter(|w| names.iter().any(|n| n == *w)).count();
        if hits == 0 {
            continue;
        }
        let better = best.as_ref().map(|b| hits > b.0).unwrap_or(true);
        if better {
            best = Some((hits, name));
            if hits == wanted.len() {
                break;
            }
        }
    }
    Ok(best.map(|b| (b.1, "content".to_string())))
}

fn source_path_for_entry(conn: &Connection, entry_name: &str) -> AppResult<Option<String>> {
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    Ok(crate::resolver::resolve_entry(conn, &ctx, entry_name)?
        .map(|d| d.chosen.archive_path))
}

/// Returns a PNG thumbnail (as a data URI) for one raster of a TXD entry.
/// The result is cached in `texture_thumb_cache` so the same raster is not
/// decoded twice.
pub fn texture_thumbnail(conn: &Connection, txd_entry: &str, raster_name: &str) -> AppResult<String> {
    let key = format!("{}|{}", txd_entry.to_ascii_lowercase(), raster_name.to_ascii_lowercase());
    let cached: Option<String> = conn
        .query_row(
            "SELECT png_b64 FROM texture_thumb_cache WHERE texture_key = ?1",
            params![key],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(b64) = cached {
        return Ok(format!("data:image/png;base64,{b64}"));
    }

    let payload = crate::assets::convert::read_at_entry(conn, txd_entry)?;
    let dict = txd::parse(&payload)?;
    let wanted = raster_name.to_ascii_lowercase();
    let target = dict
        .textures
        .iter()
        .find(|t| t.name.to_ascii_lowercase() == wanted)
        .or_else(|| dict.textures.iter().find(|t| t.name.to_ascii_lowercase().contains(&wanted)));

    let Some(tex) = target else {
        return Ok(String::new());
    };
    let Some(raster) = tex.rasters.first() else {
        return Ok(String::new());
    };
    let raw = &payload[raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
    let Some(rgba) = txd::decode_rgba8(raster, raw)? else {
        return Ok(String::new());
    };

    // Downscale to at most 128px for the thumbnail to keep IPC payload small.
    let max_dim = 128u32;
    let (tw, th, scaled) = if raster.width > max_dim || raster.height > max_dim {
        let scale = max_dim as f32 / raster.width.max(raster.height) as f32;
        let tw = ((raster.width as f32 * scale).round() as u32).max(1);
        let th = ((raster.height as f32 * scale).round() as u32).max(1);
        let mut out = vec![0u8; (tw * th * 4) as usize];
        for y in 0..th {
            for x in 0..tw {
                let sx = (x as f32 / tw as f32 * raster.width as f32) as u32;
                let sy = (y as f32 / th as f32 * raster.height as f32) as u32;
                let src = ((sy.min(raster.height - 1) * raster.width + sx.min(raster.width - 1)) * 4) as usize;
                let dst = ((y * tw + x) * 4) as usize;
                out[dst..dst + 4].copy_from_slice(&rgba[src..src + 4]);
            }
        }
        (tw, th, out)
    } else {
        (raster.width, raster.height, rgba)
    };

    let png = glb::encode_png_rgba(tw, th, &scaled);
    let b64 = base64_encode(&png);
    conn.execute(
        "INSERT INTO texture_thumb_cache (texture_key, png_b64, width, height)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(texture_key) DO UPDATE SET
           png_b64 = excluded.png_b64, width = excluded.width, height = excluded.height",
        params![key, b64, tw as i64, th as i64],
    )?;

    Ok(format!("data:image/png;base64,{b64}"))
}

/// Minimal base64 encoder (no external crates).
fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    let mut i = 0;
    while i + 3 <= data.len() {
        let n = ((data[i] as u32) << 16) | ((data[i + 1] as u32) << 8) | data[i + 2] as u32;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(TABLE[((n >> 6) & 63) as usize] as char);
        out.push(TABLE[(n & 63) as usize] as char);
        i += 3;
    }
    match data.len() - i {
        1 => {
            let n = (data[i] as u32) << 16;
            out.push(TABLE[((n >> 18) & 63) as usize] as char);
            out.push(TABLE[((n >> 12) & 63) as usize] as char);
            out.push('=');
            out.push('=');
        }
        2 => {
            let n = ((data[i] as u32) << 16) | ((data[i + 1] as u32) << 8);
            out.push(TABLE[((n >> 18) & 63) as usize] as char);
            out.push(TABLE[((n >> 12) & 63) as usize] as char);
            out.push(TABLE[((n >> 6) & 63) as usize] as char);
            out.push('=');
        }
        _ => {}
    }
    out
}

/// Cache directory stats.
pub fn glb_cache_info(conn: &Connection) -> AppResult<GlbCacheInfo> {
    let dir = default_output_dir();
    let entries: i64 = conn.query_row("SELECT COUNT(*) FROM conversion_cache", [], |r| r.get(0))?;
    let bytes: i64 = conn.query_row(
        "SELECT COALESCE(SUM(output_bytes), 0) FROM conversion_cache",
        [],
        |r| r.get(0),
    )?;
    Ok(GlbCacheInfo {
        dir: dir.to_string_lossy().to_string(),
        entries,
        bytes,
    })
}

/// Deletes one cache entry (file + DB row) or all of them when `entry_name` is
/// None. Returns the number of removed cache rows.
pub fn clear_glb_cache(conn: &Connection, entry_name: Option<&str>) -> AppResult<i64> {
    let rows: Vec<(i64, String)> = match entry_name {
        Some(name) => {
            let mut stmt = conn.prepare(
                "SELECT id, output_path FROM conversion_cache WHERE entry_name = ?1 COLLATE NOCASE",
            )?;
            let mapped = stmt.query_map(params![name], |r| Ok((r.get(0)?, r.get(1)?)))?;
            mapped.collect::<Result<Vec<_>, _>>()?
        }
        None => {
            let mut stmt = conn.prepare("SELECT id, output_path FROM conversion_cache")?;
            let mapped = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            mapped.collect::<Result<Vec<_>, _>>()?
        }
    };

    for (id, path) in &rows {
        if !path.is_empty() {
            let _ = std::fs::remove_file(path);
        }
        conn.execute("DELETE FROM conversion_cache WHERE id = ?1", params![id])?;
    }
    Ok(rows.len() as i64)
}

// ------------------------------------------------------------------ favorites

pub fn favorites_list(conn: &Connection) -> AppResult<Vec<FavoriteRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, model_id, entry_name, label, created_at
         FROM favorites ORDER BY id DESC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(FavoriteRow {
                id: r.get(0)?,
                model_id: r.get(1)?,
                entry_name: r.get(2)?,
                label: r.get(3)?,
                created_at: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn favorites_toggle(
    conn: &Connection,
    model_id: Option<i64>,
    entry_name: &str,
    label: &str,
) -> AppResult<bool> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT id FROM favorites
             WHERE entry_name = ?1 AND COALESCE(model_id, -1) = COALESCE(?2, -1)
             LIMIT 1",
            params![entry_name, model_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(id) = exists {
        conn.execute("DELETE FROM favorites WHERE id = ?1", params![id])?;
        return Ok(false);
    }
    conn.execute(
        "INSERT INTO favorites (model_id, entry_name, label) VALUES (?1, ?2, ?3)",
        params![model_id, entry_name, label],
    )?;
    Ok(true)
}

// --------------------------------------------------------------- pawn presets

pub fn pawn_preset_save(conn: &Connection, input: &PawnPresetInput) -> AppResult<PawnPresetRow> {
    if input.name.trim().is_empty() {
        return Err(crate::error::AppError::InvalidInput(
            "preset name is empty".to_string(),
        ));
    }
    if input.model_id < 0 {
        return Err(crate::error::AppError::InvalidInput(
            "model id must be non-negative".to_string(),
        ));
    }
    conn.execute(
        "INSERT INTO pawn_presets (name, model_id, x, y, z, rx, ry, rz, target)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            input.name.trim(),
            input.model_id,
            input.x,
            input.y,
            input.z,
            input.rx,
            input.ry,
            input.rz,
            input.target
        ],
    )?;
    let id = conn.last_insert_rowid();
    let row = conn.query_row(
        "SELECT id, name, model_id, x, y, z, rx, ry, rz, target, created_at
         FROM pawn_presets WHERE id = ?1",
        params![id],
        |r| {
            Ok(PawnPresetRow {
                id: r.get(0)?,
                name: r.get(1)?,
                model_id: r.get(2)?,
                x: r.get(3)?,
                y: r.get(4)?,
                z: r.get(5)?,
                rx: r.get(6)?,
                ry: r.get(7)?,
                rz: r.get(8)?,
                target: r.get(9)?,
                created_at: r.get(10)?,
            })
        },
    )?;
    Ok(row)
}

pub fn pawn_preset_list(conn: &Connection) -> AppResult<Vec<PawnPresetRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, model_id, x, y, z, rx, ry, rz, target, created_at
         FROM pawn_presets ORDER BY id DESC LIMIT 100",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(PawnPresetRow {
                id: r.get(0)?,
                name: r.get(1)?,
                model_id: r.get(2)?,
                x: r.get(3)?,
                y: r.get(4)?,
                z: r.get(5)?,
                rx: r.get(6)?,
                ry: r.get(7)?,
                rz: r.get(8)?,
                target: r.get(9)?,
                created_at: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn pawn_preset_delete(conn: &Connection, id: i64) -> AppResult<i64> {
    let removed = conn.execute("DELETE FROM pawn_presets WHERE id = ?1", params![id])?;
    Ok(removed as i64)
}
