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
    // ---- Phase 10 P10-6 advanced asset search (additive) ----
    /// The resolver-winning DFF entry exists in the scanned catalogue.
    /// Explorer lists catalogue DFF entries, so this is true for every
    /// listed item; IDE definitions whose DFF is absent are not listed
    /// here at all (never given a fabricated entry).
    pub dff_resolved: bool,
    /// Stored TXD relation of the resolver-winning IDE definition
    /// (IDE-name tier only; basename/content tiers live in
    /// ModelDetails). `None` = no IDE definition for this entry, so
    /// the status is unknown, not missing.
    pub txd_resolved: Option<bool>,
    /// Stored COL relation of the winning definition (body-valid
    /// only, P7-1a). `None` = no IDE definition (unknown).
    pub col_resolved: Option<bool>,
    /// P7-1c: the winning definition's stored relations are frozen
    /// from before the last IMG scan of its category. False when
    /// there is no IDE definition.
    pub relations_stale: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerQuery {
    pub query: String,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
    pub with_model_id: Option<bool>,
    // ---- Phase 10 P10-6 (all optional; absent/empty/"all"/"semua"
    // means no filter, so pre-P10-6 payloads keep working) ----
    /// IDE category of the resolver-winning definition
    /// (map|core|gameplay|samp|unreferenced|unknown), or "none" for
    /// catalogue entries without any IDE definition.
    #[serde(default)]
    pub category: Option<String>,
    /// IDE section of the winning definition (objs|tobj|anim|weap|
    /// veh|peds|hier), or "none" for entries without a definition.
    #[serde(default)]
    pub section: Option<String>,
    /// resolved|missing|unknown (see `dff_resolved`/`txd_resolved`/
    /// `col_resolved`); unknown values are an honest error.
    #[serde(default)]
    pub dff_status: Option<String>,
    #[serde(default)]
    pub txd_status: Option<String>,
    #[serde(default)]
    pub col_status: Option<String>,
    /// name-asc (default, pre-P10-6 order) | name-desc |
    /// model-id-asc | model-id-desc | size-asc | size-desc.
    /// Unknown values are an honest error.
    #[serde(default)]
    pub sort: Option<String>,
}

/// One facet value with its count over the text-query match set
/// (before category/section/status filters), for UI filter choices.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerFacet {
    pub value: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerPage {
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
    pub query: String,
    pub items: Vec<ExplorerModel>,
    // ---- Phase 10 P10-6 (additive) ----
    /// Category counts over entries matching the text query (and
    /// `with_model_id`), before category/section/status filters.
    /// Includes "none" when entries without an IDE definition match.
    /// Ordered by count descending, then value ascending.
    pub category_facets: Vec<ExplorerFacet>,
    /// Same set and ordering as `category_facets`, by IDE section.
    pub section_facets: Vec<ExplorerFacet>,
    /// Backend wall time for this query in milliseconds.
    pub query_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextureEntry {
    pub name: String,
    pub txd_name: String,
    pub mask_name: String,
    pub data_size: u32,
    pub decoder_status: String,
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
    /// COL resolution: `name+id` | `name` | `id` (body-valid) |
    /// `header-only:<tier>` | `malformed:<tier>` | `unsupported:<tier>` |
    /// `not-in-index` | `header-only:legacy-sibling` | `legacy-scan` |
    /// `header-only|malformed:sibling-entry` | None. `col_available`
    /// is true only for a body-valid match (P7-1a).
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
    /// Pre-P7-1b cache rows (unversioned key): never served as the
    /// current winner's GLB, left on disk until explicit clear.
    pub legacy_entries: i64,
    pub legacy_bytes: i64,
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

/// P10-6 resolve-status filter values. `Unknown` means there is no
/// IDE definition to take a stored relation from (TXD/COL only; a
/// listed DFF entry is by construction present in the catalogue, so
/// its status is always `Resolved`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum StatusFilter {
    Resolved,
    Missing,
    Unknown,
}

/// Normalizes an optional filter value: absent, empty, "all" and
/// "semua" (any case, trimmed) all mean "no filter".
fn normalize_filter(raw: &Option<String>) -> Option<String> {
    let value = raw.as_deref()?.trim().to_ascii_lowercase();
    match value.as_str() {
        "" | "all" | "semua" => None,
        _ => Some(value),
    }
}

fn parse_status_filter(field: &str, raw: &Option<String>) -> AppResult<Option<StatusFilter>> {
    match normalize_filter(raw).as_deref() {
        None => Ok(None),
        Some("resolved") => Ok(Some(StatusFilter::Resolved)),
        Some("missing") => Ok(Some(StatusFilter::Missing)),
        Some("unknown") => Ok(Some(StatusFilter::Unknown)),
        Some(other) => Err(crate::error::AppError::InvalidInput(format!(
            "filter {field} tidak dikenal: '{other}' (pakai resolved|missing|unknown|all)"
        ))),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ExplorerSort {
    NameAsc,
    NameDesc,
    ModelIdAsc,
    ModelIdDesc,
    SizeAsc,
    SizeDesc,
}

fn parse_sort(raw: &Option<String>) -> AppResult<ExplorerSort> {
    match normalize_filter(raw).as_deref() {
        None | Some("name-asc") => Ok(ExplorerSort::NameAsc),
        Some("name-desc") => Ok(ExplorerSort::NameDesc),
        Some("model-id-asc") => Ok(ExplorerSort::ModelIdAsc),
        Some("model-id-desc") => Ok(ExplorerSort::ModelIdDesc),
        Some("size-asc") => Ok(ExplorerSort::SizeAsc),
        Some("size-desc") => Ok(ExplorerSort::SizeDesc),
        Some(other) => Err(crate::error::AppError::InvalidInput(format!(
            "sort tidak dikenal: '{other}' (pakai name-asc|name-desc|model-id-asc|model-id-desc|size-asc|size-desc)"
        ))),
    }
}

fn status_of(resolved: Option<bool>) -> StatusFilter {
    match resolved {
        Some(true) => StatusFilter::Resolved,
        Some(false) => StatusFilter::Missing,
        None => StatusFilter::Unknown,
    }
}

fn facets_from(counts: std::collections::HashMap<String, i64>) -> Vec<ExplorerFacet> {
    let mut facets: Vec<ExplorerFacet> = counts
        .into_iter()
        .map(|(value, count)| ExplorerFacet { value, count })
        .collect();
    facets.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.value.cmp(&b.value)));
    facets
}

/// Paginated list of DFF entries with IDE metadata when it exists.
/// DFFs without an IDE Model ID still appear (with `modelId = null`)
/// rather than being given a fabricated ID. P6-3: the displayed
/// definition is the resolver winner for that model name and the entry
/// size comes from the resolver-winning archive — baseline was an
/// arbitrary `GROUP BY` row. Search still matches any definition of the
/// name (so a losing duplicate stays findable), display is canonical.
///
/// P10-6: category/section/status filters and the sort whitelist are
/// applied server-side in the same single pass over the catalogue
/// (no per-item DB query; definitions, entry decisions and the cache
/// set are each loaded once, as before). Category/section/status
/// describe the resolver-winning definition only; losing duplicates
/// are neither removed nor hidden (`ide_definitions` still reports
/// them, and text search still matches them). Facet counts cover the
/// text-query match set before the P10-6 filters so the UI can offer
/// choices with honest counts. `total` is the count after every
/// filter, before pagination.
pub fn explorer_models(conn: &Connection, req: &ExplorerQuery) -> AppResult<ExplorerPage> {
    let started = std::time::Instant::now();
    let limit = req.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let offset = req.offset.unwrap_or(0).max(0);
    let text = req.query.trim().to_string();
    let text_lower = text.to_ascii_lowercase();
    let text_id: Option<i64> = text.parse().ok();
    // Validate the whitelist filters up front: an unknown status/sort
    // is an honest error, never a silently ignored filter. Category
    // and section are open values (from the facets); an unmatched
    // value simply yields an honest empty result.
    let category_filter = normalize_filter(&req.category);
    let section_filter = normalize_filter(&req.section);
    let dff_status = parse_status_filter("dffStatus", &req.dff_status)?;
    let txd_status = parse_status_filter("txdStatus", &req.txd_status)?;
    let col_status = parse_status_filter("colStatus", &req.col_status)?;
    let sort = parse_sort(&req.sort)?;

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
    // P7-1b: the cached badge follows the resolver-winning DFF
    // identity; a loser's or legacy pre-P7-1b cache row does not mark
    // the winner as cached.
    let cached = crate::assets::convert::cached_dff_identity_prefixes(conn)?;

    let decisions = crate::resolver::entry_decisions_by_extension(conn, &ctx, "dff")?;
    let mut names: Vec<&String> = decisions
        .keys()
        .filter(|name| name.ends_with(".dff"))
        .collect();
    names.sort();

    // Items carry their lowercase entry name alongside so sorting
    // never re-lowercases inside the comparator.
    let mut items: Vec<(String, ExplorerModel)> = Vec::new();
    let mut category_counts: std::collections::HashMap<String, i64> =
        std::collections::HashMap::new();
    let mut section_counts: std::collections::HashMap<String, i64> =
        std::collections::HashMap::new();
    for name_lower in names {
        let decision = &decisions[name_lower];
        let base = name_lower.strip_suffix(".dff").unwrap_or(name_lower);
        let group = defs_by_name.get(base);
        let chosen = group.and_then(|defs| {
            if defs.len() == 1 {
                // Single definition: it is trivially the winner; skip
                // cloning the whole group into decide_definitions.
                Some(defs[0].clone())
            } else {
                crate::resolver::decide_definitions(
                    defs[0].model_id,
                    &defs[0].model_name,
                    defs.clone(),
                )
                .map(|d| d.chosen)
            }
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
        // Facets: text-query match set (with_model_id already
        // applied), before the P10-6 category/section/status filters.
        // "none" = no IDE definition; a definition whose category is
        // not proven keeps its honest "unknown" category value.
        let category_value = chosen
            .as_ref()
            .map(|d| d.category.trim().to_ascii_lowercase())
            .unwrap_or_else(|| "none".to_string());
        let section_value = chosen
            .as_ref()
            .map(|d| d.section.trim().to_ascii_lowercase())
            .unwrap_or_else(|| "none".to_string());
        *category_counts.entry(category_value.clone()).or_insert(0) += 1;
        *section_counts.entry(section_value.clone()).or_insert(0) += 1;

        let model = ExplorerModel {
            entry_name: decision.chosen.entry_name.clone(),
            size_bytes: decision.chosen.size_bytes,
            model_id: chosen.as_ref().map(|d| d.model_id),
            model_name: chosen.as_ref().map(|d| d.model_name.clone()),
            section: chosen.as_ref().map(|d| d.section.clone()),
            txd_name: chosen.as_ref().map(|d| d.txd_name.clone()),
            glb_cached: cached
                .contains(&crate::assets::convert::dff_identity_prefix(&decision.chosen)),
            dbl_resolved: chosen.is_some(),
            ide_definitions: group.map(|g| g.len() as i64).unwrap_or(0),
            ide_category: chosen.as_ref().map(|d| d.category.clone()),
            // Listed entries exist in the catalogue by construction.
            dff_resolved: true,
            txd_resolved: chosen.as_ref().map(|d| d.txd_resolved),
            col_resolved: chosen.as_ref().map(|d| d.col_resolved),
            relations_stale: chosen.as_ref().map(|d| d.relations_stale).unwrap_or(false),
        };

        if let Some(want) = &category_filter {
            if &category_value != want {
                continue;
            }
        }
        if let Some(want) = &section_filter {
            if &section_value != want {
                continue;
            }
        }
        if let Some(want) = dff_status {
            if status_of(Some(model.dff_resolved)) != want {
                continue;
            }
        }
        if let Some(want) = txd_status {
            if status_of(model.txd_resolved) != want {
                continue;
            }
        }
        if let Some(want) = col_status {
            if status_of(model.col_resolved) != want {
                continue;
            }
        }
        items.push((name_lower.clone(), model));
    }

    // Stable, deterministic order: primary key per the whitelist,
    // tiebreak always entryName ascending (lowercase). Model ID null
    // (no IDE definition) always sorts last, in both directions.
    items.sort_by(|(a_name, a), (b_name, b)| {
        let primary = match sort {
            ExplorerSort::NameAsc => a_name.cmp(b_name),
            ExplorerSort::NameDesc => b_name.cmp(a_name),
            ExplorerSort::ModelIdAsc | ExplorerSort::ModelIdDesc => {
                match (a.model_id, b.model_id) {
                    (Some(x), Some(y)) => {
                        if sort == ExplorerSort::ModelIdAsc {
                            x.cmp(&y)
                        } else {
                            y.cmp(&x)
                        }
                    }
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (None, None) => std::cmp::Ordering::Equal,
                }
            }
            ExplorerSort::SizeAsc => a.size_bytes.cmp(&b.size_bytes),
            ExplorerSort::SizeDesc => b.size_bytes.cmp(&a.size_bytes),
        };
        primary.then_with(|| a_name.cmp(b_name))
    });

    let total = items.len() as i64;
    let start = (offset as usize).min(items.len());
    let end = (start + limit as usize).min(items.len());
    Ok(ExplorerPage {
        total,
        limit,
        offset,
        query: text,
        items: items[start..end].iter().map(|(_, m)| m.clone()).collect(),
        category_facets: facets_from(category_counts),
        section_facets: facets_from(section_counts),
        query_ms: started.elapsed().as_secs_f64() * 1000.0,
    })
}

/// Full metadata for one DFF entry: IDE model identity, TXD name, COL presence,
/// cached conversion facts, and dimensions when a conversion has been run.
/// Finds the COL archive containing `base` by scanning and validating
/// archive entries (legacy path, index never attempted). P6-3 name-first:
/// every archive is checked for a name match before any header-ID match
/// is accepted, archives are visited in resolver precedence order, and
/// among matches the best body state wins (body-valid > header-only >
/// malformed, P7-1a). Returns the entry name plus the validated index
/// row; None when no archive matches. Unreadable archives are skipped,
/// never fabricated.
fn find_col_archive(
    conn: &Connection,
    base: &str,
    model_id: Option<i64>,
) -> Option<(String, col::ColHeaderIndex)> {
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
    let mut scanned: Vec<(String, Vec<col::ColHeaderIndex>)> = Vec::new();
    for (name, path, offset, size, _index, _id) in rows {
        let Ok(bytes) = crate::assets::convert::read_at(
            std::path::Path::new(&path),
            offset as u64,
            size as u64,
        ) else {
            continue;
        };
        scanned.push((name, col::header_index(&bytes)));
    }
    let rank = |row: &col::ColHeaderIndex| match row.state() {
        col::ColBodyState::BodyValid => 0u8,
        col::ColBodyState::HeaderOnly => 1,
        col::ColBodyState::Malformed => 2,
    };
    let best = |matches: Vec<(String, col::ColHeaderIndex)>| {
        // Stable sort keeps resolver archive order within a body state.
        let mut matches = matches;
        matches.sort_by_key(|(_, row)| rank(row));
        matches.into_iter().next()
    };
    let by_name: Vec<(String, col::ColHeaderIndex)> = scanned
        .iter()
        .flat_map(|(name, models)| {
            models
                .iter()
                .filter(|row| row.name.eq_ignore_ascii_case(base))
                .map(|row| (name.clone(), row.clone()))
                .collect::<Vec<_>>()
        })
        .collect();
    if let Some(found) = best(by_name) {
        return Some(found);
    }
    if let Some(want) = model_id {
        let by_id: Vec<(String, col::ColHeaderIndex)> = scanned
            .iter()
            .flat_map(|(name, models)| {
                models
                    .iter()
                    .filter(|row| row.model_id != 0 && row.model_id as i64 == want)
                    .map(|row| (name.clone(), row.clone()))
                    .collect::<Vec<_>>()
            })
            .collect();
        return best(by_id);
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

    // P7-1b: cached conversion facts follow the current resolver
    // winner (exact identity+hash key, or the unique-identity fallback
    // when the source is unreadable). Legacy/loser/stale rows report
    // `stale_cache`, never the newest row per name, and are not deleted.
    let cache_selection = crate::assets::convert::select_winner_cache(conn, entry_name)
        .map(|lookup| lookup.selection)
        .unwrap_or(crate::assets::convert::CacheSelection::None);

    // ---- COL (P6-2): persisted validated index first. The legacy
    // sibling + archive scan only runs when the index was never attempted
    // (DB scanned before P6-2 and not backfilled yet); an archive whose
    // entries are all malformed has zero model rows but recorded entry
    // statuses, and must not resurrect a legacy claim (P7-1a).
    // `col_available` means body-valid only; header-only/malformed
    // matches keep their entry/provenance but are not "available".
    let model_id = ide.as_ref().map(|i| i.0);
    let index_models = crate::col_index::index_size(conn).unwrap_or(0);
    let index_attempted = crate::col_index::index_attempted(conn).unwrap_or(false);
    let mut col_available = false;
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

    if index_models > 0 || index_attempted {
        let res = crate::col_index::resolve_for_model_with_context(conn, &ctx, &base, model_id)?;
        col_resolution = Some(res.status.clone());
        col_provenance = Some(res.provenance.clone());
        if res.has_discrepancy() {
            col_conflict = Some(res.provenance.clone());
        }
        col_available = res.resolved;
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
                // Exact sibling entry with no index rows, classified
                // header-only or malformed from its entry status (P7-1a):
                // shown with its reason, never counted available.
                if let Ok(Some(sibling)) = crate::col_index::unindexed_sibling_col(conn, &base) {
                    let archives = archives_for_entry(conn, &sibling.entry_name);
                    col_archive_label = archives.first().map(|a| a.0.clone());
                    col_archive = archives.first().map(|a| a.1.clone());
                    col_entry = Some(sibling.entry_name.clone());
                    let state_label = match sibling.state {
                        col::ColBodyState::Malformed => "malformed",
                        _ => "header-only",
                    };
                    col_resolution = Some(format!("{state_label}:sibling-entry"));
                    col_body_status = Some(match sibling.state {
                        col::ColBodyState::Malformed => {
                            if sibling.detail.starts_with("malformed") {
                                sibling.detail.clone()
                            } else {
                                format!("malformed: {}", sibling.detail)
                            }
                        }
                        _ => "header-indexed".to_string(),
                    });
                    col_provenance = Some(format!(
                        "model tidak ada di indeks COL; entry sibling persis {} ada tetapi {}; {}",
                        sibling.entry_name, sibling.detail, res.provenance
                    ));
                }
            }
        }
    } else {
        // Legacy path (index never attempted): sibling prefix first
        // (unverified, header-only), then scanning/validating archives.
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
                col_resolution = Some("header-only:legacy-sibling".to_string());
                col_body_status = Some("header-indexed".to_string());
                col_provenance = Some(
                    "indeks COL belum pernah diisi (DB lama); entry sibling ditemukan jalur lama                      tetapi body-nya belum divalidasi — tidak dihitung tersedia;                      jalankan backfill indeks COL"
                        .to_string(),
                );
            }
            None => {
                if let Some((entry, row)) = find_col_archive(conn, &base, model_id) {
                    let archives = archives_for_entry(conn, &entry);
                    col_archive_label = archives.first().map(|a| a.0.clone());
                    col_archive = archives.first().map(|a| a.1.clone());
                    col_entry = Some(entry);
                    col_model_name = Some(row.name.clone());
                    col_header_model_id = Some(row.model_id as i64);
                    col_magic = Some(row.magic.clone());
                    col_body_status = Some(row.body_status.clone());
                    col_available = row.is_body_valid();
                    col_resolution = Some(match row.state() {
                        col::ColBodyState::BodyValid => "legacy-scan".to_string(),
                        col::ColBodyState::HeaderOnly => "header-only:legacy-scan".to_string(),
                        col::ColBodyState::Malformed => "malformed:legacy-scan".to_string(),
                    });
                    col_provenance = Some(format!(
                        "indeks COL belum pernah diisi (DB lama); model ditemukan memindai dan                          memvalidasi semua arsip jalur lama (status body '{}') —                          jalankan backfill indeks COL",
                        row.body_status
                    ));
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

    let (glb_cached, status, path, bytes, vcount, tcount, mcount, texcount, has_alpha_num, bmin, bmax, dims, tex_names) =
        match cache_selection {
            crate::assets::convert::CacheSelection::Exact(row)
            | crate::assets::convert::CacheSelection::Identity(row) => (
                true,
                "ok".to_string(),
                row.output_path,
                row.output_bytes,
                Some(row.vertex_count),
                Some(row.triangle_count),
                Some(row.material_count),
                Some(row.texture_count),
                row.has_alpha,
                row.bbox_min,
                row.bbox_max,
                row.dimensions,
                row.texture_names,
            ),
            crate::assets::convert::CacheSelection::Stale { .. } => (
                false,
                "stale_cache".to_string(),
                String::new(),
                0,
                None,
                None,
                None,
                None,
                0,
                String::new(),
                String::new(),
                String::new(),
                String::new(),
            ),
            crate::assets::convert::CacheSelection::None => (
                false,
                "not_converted".to_string(),
                String::new(),
                0,
                None,
                None,
                None,
                None,
                0,
                String::new(),
                String::new(),
                String::new(),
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
        col_available,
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
            txd_name: txd_file.clone(),
            mask_name: tex.mask_name.clone(),
            data_size: raster.data_size,
            decoder_status: if fmt == "unsupported" {
                "unsupported".to_string()
            } else if txd::level0_bytes(raster)
                .map(|need| raster.pixels_len >= need)
                .unwrap_or(false)
            {
                "supported".to_string()
            } else {
                "truncated".to_string()
            },
            width: raster.width,
            height: raster.height,
            depth: raster.depth,
            levels: raster.levels,
            d3d_format: format!("0x{:X}", raster.d3d_format),
            raster_format: format!("0x{:X}", raster.raster_format),
            compression: raster.compression,
            has_alpha_hint: txd::format_has_alpha(raster),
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
pub(crate) fn resolve_txd_inner(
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

    // Content-based: parse the winning DFF to get texture names and
    // look for a TXD that carries them. P7-1b: the shared scan only
    // reads the resolver-winning copy of each TXD name (baseline mixed
    // a loser row's offset/size with the winner's archive path).
    let dff_payload = crate::assets::convert::read_at_entry(conn, entry_name)?;
    let parsed = crate::assets::dff::parse(&dff_payload)?;
    let wanted = crate::assets::convert::dff_texture_names(&parsed);
    if wanted.is_empty() {
        return Ok(None);
    }
    let found = crate::assets::convert::find_txd_by_content(conn, &ctx, &wanted)?;
    Ok(found.map(|(candidate, _bytes, _dict)| (candidate.entry_name, "content".to_string())))
}

/// Returns a PNG thumbnail (as a data URI) for one raster of a TXD entry.
/// The result is cached in `texture_thumb_cache` so the same raster is not
/// decoded twice. P7-1b: the cache key carries the resolver-winning
/// TXD identity plus its content hash, so a loser's (or a legacy
/// pre-P7-1b) thumbnail is never served for the winner; legacy rows
/// are orphaned, not deleted.
pub fn texture_thumbnail(conn: &Connection, txd_entry: &str, raster_name: &str) -> AppResult<String> {
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let Some(winner) = crate::resolver::resolve_entry(conn, &ctx, txd_entry)?.map(|d| d.chosen)
    else {
        return Err(crate::error::AppError::InvalidInput(format!(
            "IMG entry '{txd_entry}' not found in scanned archives"
        )));
    };
    let payload = crate::assets::convert::read_at(
        std::path::Path::new(&winner.archive_path),
        winner.offset_bytes as u64,
        winner.size_bytes as u64,
    )?;
    let key = format!(
        "{}|thumb|txd:{}|archive:{}|off:{}|size:{}|sha:{}|raster:{}",
        crate::assets::convert::CACHE_KEY_PREFIX,
        winner.entry_name.to_ascii_lowercase(),
        winner.archive_path.replace('\\', "/").to_ascii_lowercase(),
        winner.offset_bytes,
        winner.size_bytes,
        crate::assets::convert::sha256_hex(&payload),
        raster_name.to_ascii_lowercase()
    );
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
    let (tw, th, scaled) = downscale_rgba(raster.width, raster.height, rgba, 128);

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

/// Nearest-neighbour downscale so neither dimension exceeds `max_dim`.
/// Returns the input untouched when it already fits.
fn downscale_rgba(width: u32, height: u32, rgba: Vec<u8>, max_dim: u32) -> (u32, u32, Vec<u8>) {
    if width <= max_dim && height <= max_dim {
        return (width, height, rgba);
    }
    let scale = max_dim as f32 / width.max(height) as f32;
    let tw = ((width as f32 * scale).round() as u32).max(1);
    let th = ((height as f32 * scale).round() as u32).max(1);
    let mut out = vec![0u8; (tw * th * 4) as usize];
    for y in 0..th {
        for x in 0..tw {
            let sx = (x as f32 / tw as f32 * width as f32) as u32;
            let sy = (y as f32 / th as f32 * height as f32) as u32;
            let src = ((sy.min(height - 1) * width + sx.min(width - 1)) * 4) as usize;
            let dst = ((y * tw + x) * 4) as usize;
            out[dst..dst + 4].copy_from_slice(&rgba[src..src + 4]);
        }
    }
    (tw, th, out)
}

/// P7-4: full-resolution PNG (data URI) for one raster of a TXD entry,
/// for the Studio material preview. Unlike the thumbnail this matches
/// the raster name EXACTLY (case-insensitive, no substring fallback —
/// a preview must never show a different texture than the slot names)
/// and keeps native resolution up to 1024px per side (GTA textures are
/// at most that in practice; the cap only bounds the IPC payload).
/// Bytes always come from the resolver-winning TXD copy (P7-1b).
/// Empty string = TXD entry exists but the named raster does not (or
/// its format is unsupported); unknown TXD entry is an error, same as
/// the thumbnail. Not DB-cached: the frontend caches decoded textures
/// per (txd, raster) for the session.
pub fn texture_image(conn: &Connection, txd_entry: &str, raster_name: &str) -> AppResult<String> {
    let ctx = crate::resolver::ResolverContext::load(conn)?;
    let Some(winner) = crate::resolver::resolve_entry(conn, &ctx, txd_entry)?.map(|d| d.chosen)
    else {
        return Err(crate::error::AppError::InvalidInput(format!(
            "IMG entry '{txd_entry}' not found in scanned archives"
        )));
    };
    let payload = crate::assets::convert::read_at(
        std::path::Path::new(&winner.archive_path),
        winner.offset_bytes as u64,
        winner.size_bytes as u64,
    )?;
    let dict = txd::parse(&payload)?;
    let wanted = raster_name.to_ascii_lowercase();
    let Some(tex) = dict
        .textures
        .iter()
        .find(|t| t.name.to_ascii_lowercase() == wanted)
    else {
        return Ok(String::new());
    };
    let Some(raster) = tex.rasters.first() else {
        return Ok(String::new());
    };
    let raw = &payload[raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
    let Some(rgba) = txd::decode_rgba8(raster, raw)? else {
        return Ok(String::new());
    };
    let (tw, th, scaled) = downscale_rgba(raster.width, raster.height, rgba, 1024);
    let png = glb::encode_png_rgba(tw, th, &scaled);
    Ok(format!("data:image/png;base64,{}", base64_encode(&png)))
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

/// Cache directory stats. Legacy pre-P7-1b rows are counted in the
/// totals and also reported separately: they are never served as the
/// current winner's GLB and stay until the explicit clear action.
pub fn glb_cache_info(conn: &Connection) -> AppResult<GlbCacheInfo> {
    let dir = default_output_dir();
    let entries: i64 = conn.query_row("SELECT COUNT(*) FROM conversion_cache", [], |r| r.get(0))?;
    let bytes: i64 = conn.query_row(
        "SELECT COALESCE(SUM(output_bytes), 0) FROM conversion_cache",
        [],
        |r| r.get(0),
    )?;
    let legacy_pattern = format!("{}|%", crate::assets::convert::CACHE_KEY_PREFIX);
    let legacy_entries: i64 = conn.query_row(
        "SELECT COUNT(*) FROM conversion_cache WHERE cache_key NOT LIKE ?1",
        params![legacy_pattern],
        |r| r.get(0),
    )?;
    let legacy_bytes: i64 = conn.query_row(
        "SELECT COALESCE(SUM(output_bytes), 0) FROM conversion_cache WHERE cache_key NOT LIKE ?1",
        params![legacy_pattern],
        |r| r.get(0),
    )?;
    Ok(GlbCacheInfo {
        dir: dir.to_string_lossy().to_string(),
        entries,
        bytes,
        legacy_entries,
        legacy_bytes,
    })
}

/// Deletes cache rows for one entry name (all winners/legacy rows of
/// that name) or all of them when `entry_name` is None. This explicit
/// user action is the only path that removes legacy cache files. A
/// file still referenced by a row outside the deletion set is kept.
/// Returns the number of removed cache rows.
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

    let deleting: std::collections::HashSet<i64> = rows.iter().map(|(id, _)| *id).collect();
    for (id, path) in &rows {
        if !path.is_empty() {
            let still_referenced: i64 = conn.query_row(
                "SELECT COUNT(*) FROM conversion_cache WHERE output_path = ?1 AND id != ?2",
                params![path, id],
                |r| r.get(0),
            )?;
            let others_deleting = rows
                .iter()
                .filter(|(other_id, other_path)| other_path == path && deleting.contains(other_id))
                .count() as i64;
            if still_referenced < others_deleting {
                let _ = std::fs::remove_file(path);
            }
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
