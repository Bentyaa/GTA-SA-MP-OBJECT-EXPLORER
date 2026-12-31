//! GTA V Asset Browser backend (P13-3/P13-5/P13-6).
//!
//! Read-only access to a user-chosen file or folder. Nothing here
//! writes to source files, extracts to disk, or guesses at encrypted
//! RPF contents. Parse results are cached in memory, keyed by
//! canonical path + entry, validated by a fingerprint
//! (size + mtime + SHA-256 of the parsed bytes) and a cache version;
//! a changed fingerprint always re-parses, so stale resources are
//! never served.

use super::cwxml::parse_cwxml;
use super::graph::{build_graph, DependencyGraph};
use super::model::{DeepParse, ParsedResource};
use super::resource::{inspect_resource, ResourceKind};
use super::rpf::{extract_file_entry, parse_rpf, RpfArchive, RpfEntryKind};
use super::segment::{inspect_rsc7_segment, SegmentInfo};
use super::ybnbin::parse_ybn_binary;
use super::yddbin::parse_ydd_binary;
use super::ydrbin::parse_ydr_binary;
use super::ymapbin::parse_ymap_binary;
use super::ytdbin::parse_ytd_binary;
use super::ytypbin::parse_ytyp_binary;
use super::{Diagnostic, SupportStatus};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

/// Bump when parser output shape/semantics change; old entries are
/// dropped instead of served.
pub const CACHE_VERSION: u32 = 1;
const MAX_FOLDER_FILES: usize = 5_000;
const MAX_FOLDER_DEPTH: usize = 8;
/// Files larger than this are listed header-only in folder scans.
const MAX_FOLDER_PARSE_BYTES: u64 = 64 * 1024 * 1024;
/// Preview payload caps for the inspect IPC (geometry arrays).
const MAX_PREVIEW_VERTICES: usize = 1_000_000;
const MAX_CACHE_ENTRIES: usize = 256;

const GTA5_EXTENSIONS: &[&str] = &[
    "ydr", "ydd", "yft", "ytd", "ybn", "ymap", "ytyp", "ymf", "rpf",
];

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceCounts {
    pub geometries: usize,
    pub vertices: usize,
    pub triangles: usize,
    pub materials: usize,
    pub textures: usize,
    pub entities: usize,
    pub archetypes: usize,
    pub bounds_nodes: usize,
    pub drawables: usize,
    pub rooms: usize,
    pub portals: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Gta5ResourceSummary {
    /// Stable id: absolute path, or `path#entry` inside an RPF.
    pub id: String,
    pub name: String,
    pub relative_path: String,
    pub kind: String,
    pub kind_label: String,
    pub status: SupportStatus,
    pub size_bytes: u64,
    pub counts: ResourceCounts,
    pub diagnostics: Vec<Diagnostic>,
    pub provenance_source: String,
    pub archive_entry: Option<String>,
    pub from_cache: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Gta5OpenResult {
    pub root_path: String,
    /// file | folder | rpf
    pub root_kind: String,
    pub resources: Vec<Gta5ResourceSummary>,
    pub graph: DependencyGraph,
    pub diagnostics: Vec<Diagnostic>,
    pub cache_version: u32,
    pub cache_hits: usize,
    pub cache_misses: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Gta5InspectResult {
    pub summary: Gta5ResourceSummary,
    /// Deep CW-XML parse when available (snake_case fields, as parsed).
    pub deep: Option<DeepParse>,
    /// Binary RSC7 metadata + name strings; never a fake model.
    pub segment: Option<SegmentInfo>,
    /// RPF TOC when the inspected resource is an archive.
    pub archive: Option<RpfArchive>,
    pub diagnostics: Vec<Diagnostic>,
    pub fingerprint: String,
    pub cache_version: u32,
    pub from_cache: bool,
}

// ---------------------------------------------------------------- cache

#[derive(Clone)]
struct CacheEntry {
    version: u32,
    fingerprint: String,
    summary: Gta5ResourceSummary,
    deep: Option<DeepParse>,
    segment: Option<SegmentInfo>,
    archive: Option<RpfArchive>,
}

fn cache() -> &'static Mutex<HashMap<String, CacheEntry>> {
    static CACHE: OnceLock<Mutex<HashMap<String, CacheEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn fingerprint(path: &Path, bytes: &[u8]) -> String {
    let meta = std::fs::metadata(path).ok();
    let mtime = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!(
        "v{CACHE_VERSION}:{}:{mtime}:{}",
        bytes.len(),
        crate::assets::convert::sha256_hex(bytes)
    )
}

fn cache_get(key: &str, fingerprint: &str) -> Option<CacheEntry> {
    let guard = cache().lock().ok()?;
    let entry = guard.get(key)?;
    if entry.version == CACHE_VERSION && entry.fingerprint == fingerprint {
        Some(entry.clone())
    } else {
        None
    }
}

fn cache_put(key: String, entry: CacheEntry) {
    if let Ok(mut guard) = cache().lock() {
        if guard.len() >= MAX_CACHE_ENTRIES && !guard.contains_key(&key) {
            guard.clear();
        }
        guard.insert(key, entry);
    }
}

// ---------------------------------------------------------------- helpers

fn kind_key(kind: ResourceKind) -> &'static str {
    match kind {
        ResourceKind::Drawable => "ydr",
        ResourceKind::DrawableDictionary => "ydd",
        ResourceKind::Fragment => "yft",
        ResourceKind::TextureDictionary => "ytd",
        ResourceKind::Bounds => "ybn",
        ResourceKind::MapData => "ymap",
        ResourceKind::MapTypes => "ytyp",
        ResourceKind::Manifest => "ymf",
        ResourceKind::Archive => "rpf",
        ResourceKind::Unknown => "unknown",
    }
}

fn is_gta5_file(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let base = lower.strip_suffix(".xml").unwrap_or(&lower);
    base.rsplit('.').next().is_some_and(|ext| GTA5_EXTENSIONS.contains(&ext))
}

fn is_xml_name(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".xml")
}

fn count_bounds(node: &super::model::BoundsNode, counts: &mut ResourceCounts) {
    counts.bounds_nodes += 1;
    counts.vertices += node.vertices.len();
    counts.triangles += node
        .polygons
        .iter()
        .filter(|p| p.kind.eq_ignore_ascii_case("triangle"))
        .count();
    for child in &node.children {
        count_bounds(child, counts);
    }
}

fn count_drawable(d: &super::model::Drawable, counts: &mut ResourceCounts) {
    counts.drawables += 1;
    counts.materials += d.materials.len();
    counts.textures += d.embedded_textures.len();
    for model in &d.models {
        for g in &model.geometries {
            counts.geometries += 1;
            counts.vertices += g.positions.len();
            counts.triangles += g.indices.len() / 3;
        }
    }
    if let Some(b) = &d.bounds_node {
        count_bounds(b, counts);
    }
}

fn counts_of(deep: &DeepParse) -> ResourceCounts {
    let mut counts = ResourceCounts::default();
    match &deep.resource {
        ParsedResource::Drawable(d) => count_drawable(d, &mut counts),
        ParsedResource::DrawableDictionary { drawables, .. } => {
            for d in drawables {
                count_drawable(d, &mut counts);
            }
        }
        ParsedResource::TextureDictionary { textures } => counts.textures = textures.len(),
        ParsedResource::Bounds { root } => count_bounds(root, &mut counts),
        ParsedResource::MapData(m) => counts.entities = m.entities.len(),
        ParsedResource::MapTypes(m) => {
            counts.archetypes = m.archetypes.len();
            counts.rooms = m.archetypes.iter().map(|a| a.mlo_rooms).sum();
            counts.portals = m.archetypes.iter().map(|a| a.mlo_portals).sum();
            counts.entities = m.archetypes.iter().map(|a| a.mlo_entities).sum();
        }
        ParsedResource::Undecoded { .. } => {}
    }
    counts
}

/// Strip oversized geometry arrays before IPC; counts/diagnostics
/// still describe the real resource, preview is refused honestly.
fn cap_preview(deep: &mut DeepParse, diagnostics: &mut Vec<Diagnostic>) {
    let total: usize = match &deep.resource {
        ParsedResource::Drawable(d) => d
            .models
            .iter()
            .flat_map(|m| &m.geometries)
            .map(|g| g.positions.len())
            .sum(),
        ParsedResource::DrawableDictionary { drawables, .. } => drawables
            .iter()
            .flat_map(|d| &d.models)
            .flat_map(|m| &m.geometries)
            .map(|g| g.positions.len())
            .sum(),
        _ => 0,
    };
    if total <= MAX_PREVIEW_VERTICES {
        return;
    }
    diagnostics.push(Diagnostic::new(
        "preview_too_large",
        format!(
            "{total} vertices exceeds preview cap {MAX_PREVIEW_VERTICES}; geometry arrays withheld from IPC, metadata/counts remain exact"
        ),
    ));
    fn strip(d: &mut super::model::Drawable) {
        for model in &mut d.models {
            for g in &mut model.geometries {
                g.positions.clear();
                g.normals.clear();
                g.colours0.clear();
                g.texcoords0.clear();
                g.indices.clear();
            }
        }
    }
    match &mut deep.resource {
        ParsedResource::Drawable(d) => strip(d),
        ParsedResource::DrawableDictionary { drawables, .. } => {
            for d in drawables {
                strip(d);
            }
        }
        _ => {}
    }
}

struct Parsed {
    summary: Gta5ResourceSummary,
    deep: Option<DeepParse>,
    segment: Option<SegmentInfo>,
    archive: Option<RpfArchive>,
}

/// Parse one payload (file bytes or extracted RPF entry bytes).
fn parse_payload(
    id: String,
    name: &str,
    relative_path: String,
    provenance_source: String,
    archive_entry: Option<String>,
    bytes: &[u8],
) -> Parsed {
    let kind = ResourceKind::from_extension(name);
    let mut diagnostics: Vec<Diagnostic> = Vec::new();
    let mut deep = None;
    let mut segment = None;
    let mut archive = None;
    let mut counts = ResourceCounts::default();
    let status;

    if kind == ResourceKind::Archive {
        let arc = parse_rpf(bytes);
        status = arc.status;
        diagnostics.extend(arc.diagnostics.iter().cloned());
        counts.entities = arc.entries.len();
        archive = Some(arc);
    } else if is_xml_name(name)
        || std::str::from_utf8(&bytes[..bytes.len().min(64)])
            .map(|t| t.trim_start_matches('\u{feff}').trim_start().starts_with('<'))
            .unwrap_or(false)
    {
        let mut parsed = parse_cwxml(name, bytes);
        counts = counts_of(&parsed);
        status = parsed.status;
        diagnostics.extend(parsed.diagnostics.iter().cloned());
        cap_preview(&mut parsed, &mut diagnostics);
        deep = Some(parsed);
    } else if matches!(
        kind,
        ResourceKind::Drawable
            | ResourceKind::TextureDictionary
            | ResourceKind::Bounds
            | ResourceKind::DrawableDictionary
            | ResourceKind::MapData
            | ResourceKind::MapTypes
    ) && bytes.len() >= 4
        && &bytes[0..4] == super::resource::RSC7_MAGIC
    {
        // Phase 18: binary deep decode (YDR v165, YTD v13,
        // YBN v43, YDD v165, YMAP/YTYP v2 meta).
        let mut parsed = match kind {
            ResourceKind::Drawable => parse_ydr_binary(name, bytes),
            ResourceKind::TextureDictionary => parse_ytd_binary(name, bytes),
            ResourceKind::Bounds => parse_ybn_binary(name, bytes),
            ResourceKind::DrawableDictionary => parse_ydd_binary(name, bytes),
            ResourceKind::MapData => parse_ymap_binary(name, bytes),
            _ => parse_ytyp_binary(name, bytes),
        };
        counts = counts_of(&parsed);
        status = parsed.status;
        diagnostics.extend(parsed.diagnostics.iter().cloned());
        cap_preview(&mut parsed, &mut diagnostics);
        deep = Some(parsed);
    } else {
        let info = inspect_resource(name, bytes);
        status = info.status;
        diagnostics.extend(info.diagnostics.iter().cloned());
        if bytes.len() >= 4 && &bytes[0..4] == super::resource::RSC7_MAGIC {
            let seg = inspect_rsc7_segment(name, bytes);
            let existing: std::collections::HashSet<&str> =
                diagnostics.iter().map(|d| d.code).collect();
            diagnostics.extend(
                seg.diagnostics
                    .iter()
                    .filter(|d| !existing.contains(d.code))
                    .cloned(),
            );
            segment = Some(seg);
        }
    }

    Parsed {
        summary: Gta5ResourceSummary {
            id,
            name: name.to_string(),
            relative_path,
            kind: kind_key(kind).to_string(),
            kind_label: kind.label().to_string(),
            status,
            size_bytes: bytes.len() as u64,
            counts,
            diagnostics,
            provenance_source,
            archive_entry,
            from_cache: false,
        },
        deep,
        segment,
        archive,
    }
}

fn read_capped(path: &Path) -> Result<Vec<u8>, Diagnostic> {
    let meta = std::fs::metadata(path)
        .map_err(|e| Diagnostic::new("read_failed", format!("{}: {e}", path.display())))?;
    if meta.len() as usize > super::limits::MAX_INPUT_BYTES {
        return Err(Diagnostic::new(
            "input_too_large",
            format!(
                "{} is {} bytes, cap is {}",
                path.display(),
                meta.len(),
                super::limits::MAX_INPUT_BYTES
            ),
        ));
    }
    std::fs::read(path)
        .map_err(|e| Diagnostic::new("read_failed", format!("{}: {e}", path.display())))
}

fn canonical(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

// ---------------------------------------------------------------- open

/// Open a user-chosen file or folder. Folder scans are recursive with
/// depth/file caps and only list GTA V extensions; symlinked dirs are
/// not followed (path guard), sources are never written.
pub fn open_path(raw: &str) -> Result<Gta5OpenResult, Diagnostic> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(Diagnostic::new("invalid_input", "path is empty"));
    }
    let path = PathBuf::from(trimmed);
    if !path.exists() {
        return Err(Diagnostic::new(
            "invalid_input",
            format!("path does not exist: {}", path.display()),
        ));
    }
    let root = canonical(&path);
    let mut diagnostics = Vec::new();
    let mut resources = Vec::new();
    let mut deep_parses: Vec<DeepParse> = Vec::new();
    let mut known_files: Vec<String> = Vec::new();
    let mut cache_hits = 0usize;
    let mut cache_misses = 0usize;

    let add_file = |file: &Path,
                        relative: String,
                        resources: &mut Vec<Gta5ResourceSummary>,
                        deep_parses: &mut Vec<DeepParse>,
                        known_files: &mut Vec<String>,
                        diagnostics: &mut Vec<Diagnostic>,
                        hits: &mut usize,
                        misses: &mut usize| {
        let name = file
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        known_files.push(name.clone());
        let size = std::fs::metadata(file).map(|m| m.len()).unwrap_or(0);
        if size > MAX_FOLDER_PARSE_BYTES {
            let kind = ResourceKind::from_extension(&name);
            resources.push(Gta5ResourceSummary {
                id: file.to_string_lossy().into_owned(),
                name: name.clone(),
                relative_path: relative,
                kind: kind_key(kind).to_string(),
                kind_label: kind.label().to_string(),
                status: SupportStatus::HeaderOnly,
                size_bytes: size,
                counts: ResourceCounts::default(),
                diagnostics: vec![Diagnostic::new(
                    "folder_scan_size_cap",
                    format!("{size} bytes exceeds folder-scan parse cap {MAX_FOLDER_PARSE_BYTES}; open the file directly to inspect"),
                )],
                provenance_source: file.to_string_lossy().into_owned(),
                archive_entry: None,
                from_cache: false,
            });
            return;
        }
        let bytes = match read_capped(file) {
            Ok(b) => b,
            Err(d) => {
                diagnostics.push(d);
                return;
            }
        };
        let key = file.to_string_lossy().into_owned();
        let fp = fingerprint(file, &bytes);
        if let Some(hit) = cache_get(&key, &fp) {
            *hits += 1;
            let mut summary = hit.summary;
            summary.from_cache = true;
            summary.relative_path = relative;
            if let Some(deep) = hit.deep {
                deep_parses.push(deep);
            }
            resources.push(summary);
            return;
        }
        *misses += 1;
        let parsed = parse_payload(
            key.clone(),
            &name,
            relative,
            key.clone(),
            None,
            &bytes,
        );
        if let Some(deep) = &parsed.deep {
            deep_parses.push(deep.clone());
        }
        cache_put(
            key,
            CacheEntry {
                version: CACHE_VERSION,
                fingerprint: fp,
                summary: parsed.summary.clone(),
                deep: parsed.deep,
                segment: parsed.segment,
                archive: parsed.archive,
            },
        );
        resources.push(parsed.summary);
    };

    let root_kind;
    if root.is_file() {
        let name = root
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        if ResourceKind::from_extension(&name) == ResourceKind::Archive {
            root_kind = "rpf";
            // List archive entries as resources (TOC only; entry bytes
            // are extracted to memory on inspect, never to disk).
            let bytes = read_capped(&root)?;
            let arc = parse_rpf(&bytes);
            diagnostics.extend(arc.diagnostics.iter().cloned());
            for entry in &arc.entries {
                known_files.push(entry.name.clone());
                let kind = ResourceKind::from_extension(&entry.name);
                let mut entry_diag = entry.diagnostics.clone();
                let status = match entry.kind {
                    RpfEntryKind::Directory => SupportStatus::HeaderOnly,
                    _ if arc.status == SupportStatus::Unsupported => {
                        SupportStatus::Unsupported
                    }
                    _ => SupportStatus::Unverified,
                };
                if entry.kind == RpfEntryKind::Resource {
                    entry_diag.push(Diagnostic::new(
                        "resource_entry_inspect_partial",
                        "RPF resource entry: RSC7 flags live in TOC; inspect shows entry metadata, deep parse unverified",
                    ));
                }
                resources.push(Gta5ResourceSummary {
                    id: format!("{}#{}", root.to_string_lossy(), entry.name),
                    name: entry.name.clone(),
                    relative_path: entry.name.clone(),
                    kind: kind_key(kind).to_string(),
                    kind_label: kind.label().to_string(),
                    status,
                    size_bytes: entry.stored_size as u64,
                    counts: ResourceCounts::default(),
                    diagnostics: entry_diag,
                    provenance_source: root.to_string_lossy().into_owned(),
                    archive_entry: Some(entry.name.clone()),
                    from_cache: false,
                });
            }
            if arc.entries.is_empty() && arc.status == SupportStatus::Unsupported {
                diagnostics.push(Diagnostic::new(
                    "rpf_encrypted_unsupported",
                    "encrypted RPF (AES/NG): entry list unavailable without keys; not faked",
                ));
            }
        } else {
            root_kind = "file";
            add_file(
                &root,
                name,
                &mut resources,
                &mut deep_parses,
                &mut known_files,
                &mut diagnostics,
                &mut cache_hits,
                &mut cache_misses,
            );
        }
    } else if root.is_dir() {
        root_kind = "folder";
        let mut stack: Vec<(PathBuf, usize)> = vec![(root.clone(), 0)];
        let mut truncated = false;
        while let Some((dir, depth)) = stack.pop() {
            let entries = match std::fs::read_dir(&dir) {
                Ok(e) => e,
                Err(err) => {
                    diagnostics.push(Diagnostic::new(
                        "read_failed",
                        format!("{}: {err}", dir.display()),
                    ));
                    continue;
                }
            };
            let mut paths: Vec<PathBuf> =
                entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
            paths.sort();
            for child in paths {
                let file_type = match std::fs::symlink_metadata(&child) {
                    Ok(m) => m.file_type(),
                    Err(_) => continue,
                };
                if file_type.is_symlink() {
                    continue; // never follow links out of the chosen root
                }
                if file_type.is_dir() {
                    if depth < MAX_FOLDER_DEPTH {
                        stack.push((child, depth + 1));
                    }
                } else if file_type.is_file() {
                    let name = child
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    if !is_gta5_file(&name) {
                        continue;
                    }
                    if resources.len() >= MAX_FOLDER_FILES {
                        truncated = true;
                        continue;
                    }
                    let relative = child
                        .strip_prefix(&root)
                        .map(|p| p.to_string_lossy().replace('\\', "/"))
                        .unwrap_or_else(|_| name.clone());
                    add_file(
                        &child,
                        relative,
                        &mut resources,
                        &mut deep_parses,
                        &mut known_files,
                        &mut diagnostics,
                        &mut cache_hits,
                        &mut cache_misses,
                    );
                }
            }
        }
        if truncated {
            diagnostics.push(Diagnostic::new(
                "folder_scan_truncated",
                format!("folder scan capped at {MAX_FOLDER_FILES} GTA V files"),
            ));
        }
        resources.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    } else {
        return Err(Diagnostic::new(
            "invalid_input",
            format!("path is neither file nor folder: {}", root.display()),
        ));
    }

    let graph = build_graph(&deep_parses, &known_files);
    Ok(Gta5OpenResult {
        root_path: root.to_string_lossy().into_owned(),
        root_kind: root_kind.to_string(),
        resources,
        graph,
        diagnostics,
        cache_version: CACHE_VERSION,
        cache_hits,
        cache_misses,
    })
}

// ---------------------------------------------------------------- inspect

/// Inspect one resource: a file path, or `archive.rpf#entry` for an
/// RPF entry (extracted to memory only when the entry format is
/// proven; encrypted/resource entries report diagnostics).
pub fn inspect_path(raw: &str) -> Result<Gta5InspectResult, Diagnostic> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(Diagnostic::new("invalid_input", "path is empty"));
    }
    let (file_part, entry_part) = match trimmed.rsplit_once('#') {
        Some((f, e))
            if ResourceKind::from_extension(f) == ResourceKind::Archive && !e.is_empty() =>
        {
            (f.to_string(), Some(e.to_string()))
        }
        _ => (trimmed.to_string(), None),
    };
    let path = PathBuf::from(&file_part);
    if !path.is_file() {
        return Err(Diagnostic::new(
            "invalid_input",
            format!("file does not exist: {}", path.display()),
        ));
    }
    let file = canonical(&path);
    let bytes = read_capped(&file)?;
    let fp = fingerprint(&file, &bytes);
    let key = match &entry_part {
        Some(entry) => format!("{}#{entry}", file.to_string_lossy()),
        None => file.to_string_lossy().into_owned(),
    };
    if let Some(hit) = cache_get(&key, &fp) {
        let mut summary = hit.summary;
        summary.from_cache = true;
        return Ok(Gta5InspectResult {
            summary,
            deep: hit.deep,
            segment: hit.segment,
            archive: hit.archive,
            diagnostics: Vec::new(),
            fingerprint: fp,
            cache_version: CACHE_VERSION,
            from_cache: true,
        });
    }

    let parsed = match &entry_part {
        None => {
            let name = file
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            parse_payload(
                key.clone(),
                &name,
                name.clone(),
                key.clone(),
                None,
                &bytes,
            )
        }
        Some(entry_name) => {
            let arc = parse_rpf(&bytes);
            if arc.status == SupportStatus::Unsupported {
                return Err(Diagnostic::new(
                    "rpf_encrypted_unsupported",
                    "encrypted RPF (AES/NG): entries cannot be read without keys; not faked",
                ));
            }
            let entry = arc
                .entries
                .iter()
                .find(|e| &e.name == entry_name)
                .ok_or_else(|| {
                    Diagnostic::new(
                        "entry_not_found",
                        format!("entry {entry_name} not in archive TOC"),
                    )
                })?;
            match entry.kind {
                RpfEntryKind::File => {
                    let payload = extract_file_entry(&bytes, entry)?;
                    parse_payload(
                        key.clone(),
                        entry_name,
                        entry_name.clone(),
                        file.to_string_lossy().into_owned(),
                        Some(entry_name.clone()),
                        &payload,
                    )
                }
                RpfEntryKind::Resource | RpfEntryKind::Directory => {
                    // Honest partial: metadata only, no fabricated parse.
                    let kind = ResourceKind::from_extension(entry_name);
                    Parsed {
                        summary: Gta5ResourceSummary {
                            id: key.clone(),
                            name: entry_name.clone(),
                            relative_path: entry_name.clone(),
                            kind: kind_key(kind).to_string(),
                            kind_label: kind.label().to_string(),
                            status: SupportStatus::Unverified,
                            size_bytes: entry.stored_size as u64,
                            counts: ResourceCounts::default(),
                            diagnostics: vec![Diagnostic::new(
                                "resource_entry_unverified",
                                "RPF resource/directory entry: TOC metadata only; RSC7 flag decoding from TOC unverified without a real archive",
                            )],
                            provenance_source: file.to_string_lossy().into_owned(),
                            archive_entry: Some(entry_name.clone()),
                            from_cache: false,
                        },
                        deep: None,
                        segment: None,
                        archive: None,
                    }
                }
            }
        }
    };

    cache_put(
        key,
        CacheEntry {
            version: CACHE_VERSION,
            fingerprint: fp.clone(),
            summary: parsed.summary.clone(),
            deep: parsed.deep.clone(),
            segment: parsed.segment.clone(),
            archive: parsed.archive.clone(),
        },
    );
    Ok(Gta5InspectResult {
        summary: parsed.summary,
        deep: parsed.deep,
        segment: parsed.segment,
        archive: parsed.archive,
        diagnostics: Vec::new(),
        fingerprint: fp,
        cache_version: CACHE_VERSION,
        from_cache: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "gta5-browser-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    const DRAWABLE_XML: &str = r#"<?xml version="1.0"?>
<Drawable>
  <Name>test_house</Name>
  <BoundingSphereCenter x="0" y="0" z="0"/><BoundingSphereRadius value="2"/>
  <BoundingBoxMin x="-1" y="-1" z="-1"/><BoundingBoxMax x="1" y="1" z="1"/>
  <ShaderGroup><Shaders>
    <Item><Name>default</Name><FileName>default.sps</FileName>
      <Parameters><Item name="DiffuseSampler" type="Texture"><Name>house_diffuse</Name></Item></Parameters>
    </Item>
  </Shaders></ShaderGroup>
  <DrawableModelsHigh>
    <Item><RenderMask value="255"/><Flags value="0"/><HasSkin value="false"/><BoneIndex value="0"/>
      <Geometries><Item>
        <ShaderIndex value="0"/>
        <BoundingBoxMin x="-1" y="-1" z="-1"/><BoundingBoxMax x="1" y="1" z="1"/>
        <VertexBuffer><Flags value="0"/><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
        <Data>
0 0 0 0 0 1 255 255 255 255 0 0
1 0 0 0 0 1 255 255 255 255 1 0
0 1 0 0 0 1 255 255 255 255 0 1
        </Data></VertexBuffer>
        <IndexBuffer><Data>0 1 2</Data></IndexBuffer>
      </Item></Geometries>
    </Item>
  </DrawableModelsHigh>
</Drawable>"#;

    #[test]
    fn open_folder_lists_and_inspects_xml_with_cache() {
        let dir = temp_dir("folder");
        std::fs::write(dir.join("test_house.ydr.xml"), DRAWABLE_XML).unwrap();
        std::fs::write(dir.join("notes.txt"), "ignore me").unwrap();
        let opened = open_path(dir.to_str().unwrap()).unwrap();
        assert_eq!(opened.root_kind, "folder");
        assert_eq!(opened.resources.len(), 1);
        let summary = &opened.resources[0];
        assert_eq!(summary.kind, "ydr");
        assert_eq!(summary.counts.vertices, 3);
        assert_eq!(summary.counts.triangles, 1);
        assert_eq!(summary.counts.materials, 1);
        // Second open is a fingerprint-validated cache hit.
        let again = open_path(dir.to_str().unwrap()).unwrap();
        assert_eq!(again.cache_hits, 1);
        assert!(again.resources[0].from_cache);
        // Inspect returns deep geometry for preview.
        let detail = inspect_path(&summary.id).unwrap();
        let deep = detail.deep.expect("deep parse");
        match deep.resource {
            ParsedResource::Drawable(d) => {
                assert_eq!(d.models[0].geometries[0].positions.len(), 3);
                assert_eq!(d.materials[0].texture_names(), vec!["house_diffuse"]);
            }
            _ => panic!("expected drawable"),
        }
        // Changed source invalidates the cache (fingerprint differs).
        std::fs::write(
            dir.join("test_house.ydr.xml"),
            DRAWABLE_XML.replace("test_house", "renamed_house"),
        )
        .unwrap();
        let changed = open_path(dir.to_str().unwrap()).unwrap();
        assert_eq!(changed.cache_misses, 1);
        assert!(!changed.resources[0].from_cache);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn open_missing_path_is_diagnostic_not_panic() {
        assert!(open_path("").is_err());
        assert!(open_path("/nonexistent/gta5/nope.ydr").is_err());
        assert!(inspect_path("/nonexistent/gta5/nope.ydr").is_err());
    }

    #[test]
    fn binary_rsc7_malformed_ydr_is_undecoded_not_fake_geometry() {
        let dir = temp_dir("rsc7");
        // RSC7 header + stored (uncompressed) DEFLATE block of zeros.
        let payload = vec![0u8; 8192];
        let mut data = Vec::new();
        data.extend_from_slice(b"RSC7");
        data.extend_from_slice(&165u32.to_le_bytes());
        data.extend_from_slice(&0u32.to_le_bytes());
        data.extend_from_slice(&0u32.to_le_bytes());
        // Stored block: BFINAL=1, BTYPE=00 -> first byte 0x01, then
        // LEN/NLEN little-endian (payload <= 65535).
        data.push(0x01);
        data.extend_from_slice(&(payload.len() as u16).to_le_bytes());
        data.extend_from_slice(&(!(payload.len() as u16)).to_le_bytes());
        data.extend_from_slice(&payload);
        let file = dir.join("house.ydr");
        std::fs::write(&file, &data).unwrap();
        let detail = inspect_path(file.to_str().unwrap()).unwrap();
        // Phase 18: binary YDR is deep-parsed, but this payload's
        // flags encode 0+0 segment bytes for an 8192-byte inflate,
        // so it must stay Undecoded with a diagnostic — no fake
        // geometry from malformed binary.
        let deep = detail.deep.expect("deep parse attempt");
        assert!(
            matches!(deep.resource, ParsedResource::Undecoded { .. }),
            "no fake geometry from malformed binary"
        );
        assert_eq!(detail.summary.status, SupportStatus::HeaderOnly);
        assert!(
            detail.summary.diagnostics.iter().any(|d| d.code == "rsc7_segment_size_mismatch"),
            "{:?}",
            detail.summary.diagnostics
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
