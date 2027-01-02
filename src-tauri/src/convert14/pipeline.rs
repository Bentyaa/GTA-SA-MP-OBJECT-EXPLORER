//! Phase 14 stage 3 pipeline (P14-7/P14-8/P14-10): load a GTA V
//! resource (file or `archive.rpf#entry`, read-only, uncapped by the
//! preview IPC limit), convert to IR, attach DDS sidecar pixels when
//! present next to the source, inspect compatibility, export
//! DFF/TXD/COL with Phase 8 overwrite semantics, batch with
//! cancellation, and a synthetic benchmark. Reader ≠ Converter ≠
//! Exporter stays intact: this module only orchestrates them.

use super::compat::{assess, CompatibilityReport};
use super::export::{
    export_asset_to_folder, ColVersion, DffOptions, ExportedFile, FolderExportOptions,
    RoundTripReport, TxdFormat,
};
use super::geometry::GeometryOptions;
use super::ir::{IrAsset, PropStatus};
use super::{convert_resource, texture};
use crate::gta5::cwxml::parse_cwxml;
use crate::gta5::ydrbin::parse_ydr_binary_detailed;
use crate::gta5::ytdbin::parse_ytd_binary;
use crate::gta5::model::ParsedResource;
use crate::gta5::resource::ResourceKind;
use crate::gta5::rpf::{extract_file_entry, parse_rpf, RpfEntryKind};
use crate::gta5::{Diagnostic, Provenance, SupportStatus};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

const MAX_PREVIEW_VERTICES: usize = 250_000;
pub const MAX_BATCH_ITEMS: usize = 1_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ConvertOptions {
    pub scale: f32,
    pub uv_v_flip: bool,
    pub lod: Option<String>,
    pub export_dff: bool,
    pub export_txd: bool,
    pub export_col: bool,
    /// "auto" | "dxt1" | "uncompressed"
    pub txd_format: String,
    /// "col2" | "col3"
    pub col_version: String,
    pub model_id: u16,
    /// Phase 8: explicit overwrite confirmations (file, size, mtime).
    pub overwrite: Vec<OverwriteConfirm>,
}

impl Default for ConvertOptions {
    fn default() -> Self {
        Self {
            scale: 1.0,
            uv_v_flip: false,
            lod: None,
            export_dff: true,
            export_txd: true,
            export_col: true,
            txd_format: "auto".into(),
            col_version: "col3".into(),
            model_id: 0,
            overwrite: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverwriteConfirm {
    pub file_name: String,
    pub existing_size: Option<u64>,
    pub existing_modified_ms: Option<i64>,
}

impl ConvertOptions {
    fn geometry(&self) -> GeometryOptions {
        GeometryOptions {
            uv_v_flip: self.uv_v_flip,
            scale: if self.scale.is_finite() && self.scale > 0.0 { self.scale } else { 1.0 },
        }
    }
    fn folder(&self) -> FolderExportOptions {
        FolderExportOptions {
            dff: DffOptions { lod: self.lod.clone(), untextured_missing_diffuse: false },
            txd_format: Some(match self.txd_format.as_str() {
                "dxt1" => TxdFormat::Dxt1,
                "uncompressed" => TxdFormat::Uncompressed,
                _ => TxdFormat::Auto,
            }),
            col_version: Some(if self.col_version == "col2" { ColVersion::Col2 } else { ColVersion::Col3 }),
            model_id: self.model_id,
            formats: Some((self.export_dff, self.export_txd, self.export_col)),
            overwrite: self
                .overwrite
                .iter()
                .map(|o| (o.file_name.clone(), o.existing_size, o.existing_modified_ms))
                .collect(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetMetrics {
    pub submeshes: usize,
    pub vertices: usize,
    pub triangles: usize,
    pub materials: usize,
    pub textures: usize,
    pub textures_with_pixels: usize,
    pub entities: usize,
    pub collision_primitives: usize,
    pub bounds_min: Option<[f32; 3]>,
    pub bounds_max: Option<[f32; 3]>,
}

fn count_collision(c: &super::ir::IrCollision) -> usize {
    c.primitives.len() + c.children.iter().map(count_collision).sum::<usize>()
}

pub fn metrics(asset: &IrAsset) -> AssetMetrics {
    AssetMetrics {
        submeshes: asset.submeshes.len(),
        vertices: asset.submeshes.iter().map(|s| s.positions.len()).sum(),
        triangles: asset.submeshes.iter().map(|s| s.indices.len() / 3).sum(),
        materials: asset.materials.len(),
        textures: asset.textures.len(),
        textures_with_pixels: asset.textures.iter().filter(|t| t.rgba8.is_some()).count(),
        entities: asset.entities.len(),
        collision_primitives: asset.collision.as_ref().map(count_collision).unwrap_or(0),
        bounds_min: asset.bounds.min,
        bounds_max: asset.bounds.max,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewGeometry {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub colours0: Vec<[u8; 4]>,
    pub indices: Vec<u32>,
    pub shader_index: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetInspect {
    pub name: Option<String>,
    pub metrics: AssetMetrics,
    pub compat: CompatibilityReport,
    pub diagnostics: Vec<Diagnostic>,
    pub material_names: Vec<String>,
    pub texture_names: Vec<String>,
    pub preview: Vec<PreviewGeometry>,
    pub preview_truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertInspectResult {
    pub source: String,
    pub status: SupportStatus,
    pub assets: Vec<AssetInspect>,
    pub diagnostics: Vec<Diagnostic>,
}

struct Loaded {
    assets: Vec<IrAsset>,
    status: SupportStatus,
    diagnostics: Vec<Diagnostic>,
    stem: String,
}

fn read_capped(path: &Path) -> Result<Vec<u8>, Diagnostic> {
    let meta = std::fs::metadata(path)
        .map_err(|e| Diagnostic::new("read_failed", format!("{}: {e}", path.display())))?;
    if meta.len() as usize > crate::gta5::limits::MAX_INPUT_BYTES {
        return Err(Diagnostic::new("input_too_large", format!("{} exceeds input cap", path.display())));
    }
    std::fs::read(path).map_err(|e| Diagnostic::new("read_failed", format!("{}: {e}", path.display())))
}

fn stem_of(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let base = base.strip_suffix(".xml").unwrap_or(base);
    match base.rfind('.') {
        Some(i) if i > 0 => base[..i].to_string(),
        _ => base.to_string(),
    }
}

/// Attach `<texture>.dds` sidecars sitting next to the source file
/// (CW export layout). Missing sidecar = diagnostic, never invented
/// pixels; unreadable/unsupported DDS keeps metadata + diagnostic.
fn attach_dds_sidecars(asset: &mut IrAsset, source_dir: Option<&Path>) {
    let Some(dir) = source_dir else { return };
    for tex in asset.textures.iter_mut() {
        if tex.rgba8.is_some() {
            continue;
        }
        let candidate = dir.join(format!("{}.dds", tex.name));
        if !candidate.is_file() {
            asset.diagnostics.push(Diagnostic::new(
                "texture_sidecar_missing",
                format!("texture '{}': no {}.dds sidecar next to source; pixels missing", tex.name, tex.name),
            ));
            continue;
        }
        match read_capped(&candidate) {
            Ok(bytes) => {
                let mut diags = Vec::new();
                let decoded = texture::decode_dds(&tex.name, &bytes, &mut diags);
                asset.diagnostics.extend(diags);
                if decoded.rgba8.is_some() {
                    *tex = decoded;
                }
            }
            Err(d) => asset.diagnostics.push(d),
        }
    }
    // Material diffuse references with no texture entry at all.
    let known: Vec<String> = asset.textures.iter().map(|t| t.name.to_ascii_lowercase()).collect();
    for mat in &asset.materials {
        if let Some(diffuse) = &mat.diffuse_texture {
            if !known.contains(&diffuse.to_ascii_lowercase()) {
                asset.diagnostics.push(Diagnostic::new(
                    "missing_dependency",
                    format!("material '{}' diffuse texture '{}' not in resource textures", mat.name, diffuse),
                ));
            }
        }
    }
}

/// Load + convert one resource path (`file` or `archive.rpf#entry`).
/// Binary RSC7 (undecoded) converts to an honest empty IR asset with
/// `resource_not_convertible`, exactly like the reader reports it.
fn load_and_convert(raw: &str, opts: &ConvertOptions) -> Result<Loaded, Diagnostic> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(Diagnostic::new("invalid_input", "path is empty"));
    }
    let (file_part, entry_part) = match trimmed.rsplit_once('#') {
        Some((f, e)) if ResourceKind::from_extension(f) == ResourceKind::Archive && !e.is_empty() => {
            (f.to_string(), Some(e.to_string()))
        }
        _ => (trimmed.to_string(), None),
    };
    let path = PathBuf::from(&file_part);
    if !path.is_file() {
        return Err(Diagnostic::new("invalid_input", format!("file does not exist: {}", path.display())));
    }
    let bytes = read_capped(&path)?;
    let (name, payload, archive_entry) = match &entry_part {
        None => {
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            (name, bytes, None)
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
                .ok_or_else(|| Diagnostic::new("entry_not_found", format!("entry {entry_name} not in archive TOC")))?;
            if entry.kind != RpfEntryKind::File {
                return Err(Diagnostic::new(
                    "resource_entry_unverified",
                    "RPF resource/directory entry: TOC metadata only, conversion not faked",
                ));
            }
            (entry_name.clone(), extract_file_entry(&bytes, entry)?, Some(entry_name.clone()))
        }
    };
    let provenance = Provenance {
        source: file_part.clone(),
        archive_entry,
        source_bytes: payload.len(),
    };
    let is_xml = name.to_ascii_lowercase().ends_with(".xml")
        || std::str::from_utf8(&payload[..payload.len().min(64)])
            .map(|t| t.trim_start_matches('\u{feff}').trim_start().starts_with('<'))
            .unwrap_or(false);
    // Phase 18 stage 2: binary YDR carries embedded textures with
    // proven pixel references; keep them aside so IR textures get
    // real pixels after conversion (provenance: binary).
    let mut ydr_embedded: Option<(Vec<crate::gta5::ytdbin::YtdTexture>, Vec<u8>)> = None;
    let (resource, status, mut diagnostics) = if is_xml {
        let parsed = parse_cwxml(&name, &payload);
        (parsed.resource, parsed.status, parsed.diagnostics)
    } else if name.to_ascii_lowercase().ends_with(".ydr") {
        let detailed = parse_ydr_binary_detailed(&name, &payload);
        let status = if detailed.total_vertices > 0 {
            SupportStatus::PartiallySupported
        } else {
            SupportStatus::HeaderOnly
        };
        let mut diags = detailed.diagnostics.clone();
        diags.push(Diagnostic::new(
            "ydr_binary_decoded",
            format!(
                "binary YDR v{} decoded (provenance: binary RSC7): {} vertices, {} indices, {} shaders, {} embedded textures",
                detailed.version,
                detailed.total_vertices,
                detailed.total_indices,
                detailed.shaders.len(),
                detailed.embedded_textures.len()
            ),
        ));
        let resource = match detailed.drawable.clone() {
            Some(drawable) if detailed.total_vertices > 0 => {
                ParsedResource::Drawable(drawable)
            }
            _ => ParsedResource::Undecoded { label: name.clone() },
        };
        ydr_embedded = Some((detailed.embedded_textures.clone(), detailed.graphics.clone()));
        (resource, status, diags)
    } else if name.to_ascii_lowercase().ends_with(".ytd") {
        // Phase 18: binary YTD dictionary decode is proven on the
        // bengkel corpus; other binary formats stay Undecoded below.
        let parsed = parse_ytd_binary(&name, &payload);
        (parsed.resource, parsed.status, parsed.diagnostics)
    } else if name.to_ascii_lowercase().ends_with(".ybn") {
        // Phase 18: binary YBN bounds decode (collision IR only).
        let parsed = crate::gta5::ybnbin::parse_ybn_binary(&name, &payload);
        (parsed.resource, parsed.status, parsed.diagnostics)
    } else if name.to_ascii_lowercase().ends_with(".ydd") {
        // Phase 18: binary YDD entries are proven (names/offsets);
        // drawable geometry inside YDD is NOT decoded yet and the
        // parser diagnostic states that explicitly.
        let parsed = crate::gta5::yddbin::parse_ydd_binary(&name, &payload);
        (parsed.resource, parsed.status, parsed.diagnostics)
    } else {
        (
            ParsedResource::Undecoded { label: name.clone() },
            SupportStatus::HeaderOnly,
            vec![Diagnostic::new(
                "binary_resource_undecoded",
                "binary RSC7 inner geometry not decoded yet; conversion reports UNSUPPORTED, no fake model",
            )],
        )
    };
    let mut assets = convert_resource(&resource, provenance, opts.geometry());
    if let Some((embedded, graphics)) = &ydr_embedded {
        for asset in assets.iter_mut() {
            for tex in asset.textures.iter_mut() {
                if tex.rgba8.is_some() {
                    continue;
                }
                if let Some(emb) = embedded
                    .iter()
                    .find(|e| e.name.eq_ignore_ascii_case(&tex.name))
                {
                    let mut diags = Vec::new();
                    let decoded = texture::decode_ytd_level0(emb, graphics, &mut diags);
                    asset.diagnostics.extend(diags);
                    if decoded.rgba8.is_some() {
                        *tex = decoded;
                    }
                }
            }
        }
    }
    let source_dir = if entry_part.is_none() { path.parent().map(|p| p.to_path_buf()) } else { None };
    for asset in assets.iter_mut() {
        attach_dds_sidecars(asset, source_dir.as_deref());
    }
    diagnostics.extend(assets.iter().flat_map(|a| a.diagnostics.iter().cloned()));
    Ok(Loaded { assets, status, diagnostics, stem: stem_of(&name) })
}

fn inspect_asset(asset: &IrAsset) -> AssetInspect {
    let mut preview = Vec::new();
    let mut used = 0usize;
    let mut truncated = false;
    for s in &asset.submeshes {
        if used + s.positions.len() > MAX_PREVIEW_VERTICES {
            truncated = true;
            continue;
        }
        used += s.positions.len();
        preview.push(PreviewGeometry {
            positions: s.positions.clone(),
            normals: s.normals.clone(),
            colours0: s.colors.clone(),
            indices: s.indices.clone(),
            shader_index: s.source_shader_index,
        });
    }
    AssetInspect {
        name: asset.name.clone(),
        metrics: metrics(asset),
        compat: assess(asset),
        diagnostics: asset.diagnostics.clone(),
        material_names: asset.materials.iter().map(|m| m.name.clone()).collect(),
        texture_names: asset.textures.iter().map(|t| t.name.clone()).collect(),
        preview,
        preview_truncated: truncated,
    }
}

/// P14-7 inspect: compatibility report + diagnostics + metrics +
/// converted-IR preview geometry (Three.js), nothing written.
pub fn convert_inspect(path: &str, opts: &ConvertOptions) -> Result<ConvertInspectResult, Diagnostic> {
    let loaded = load_and_convert(path, opts)?;
    Ok(ConvertInspectResult {
        source: path.to_string(),
        status: loaded.status,
        assets: loaded.assets.iter().map(inspect_asset).collect(),
        diagnostics: loaded.diagnostics,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetExportResult {
    pub name: Option<String>,
    pub compat_status: String,
    pub files: Vec<ExportedFile>,
    pub round_trip: RoundTripReport,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertExportResult {
    pub source: String,
    pub folder: String,
    pub assets: Vec<AssetExportResult>,
}

/// Export selected formats for every IR asset of one resource.
/// Unselected formats are reported `blocked` with a `skipped_by_user`
/// diagnostic instead of being silently omitted. Multi-asset
/// resources get `<stem>_<asset>` basenames.
pub fn convert_export(
    path: &str,
    folder: &str,
    basename: Option<&str>,
    opts: &ConvertOptions,
) -> Result<ConvertExportResult, Diagnostic> {
    if folder.trim().is_empty() {
        return Err(Diagnostic::new("invalid_input", "export folder is empty"));
    }
    let loaded = load_and_convert(path, opts)?;
    let multi = loaded.assets.len() > 1;
    let mut out = Vec::new();
    for (i, asset) in loaded.assets.iter().enumerate() {
        let base = match basename {
            Some(b) if !b.trim().is_empty() => {
                if multi { format!("{}_{}", b.trim(), i + 1) } else { b.trim().to_string() }
            }
            _ => match &asset.name {
                Some(n) if multi => format!("{}_{}", loaded.stem, n),
                _ => loaded.stem.clone(),
            },
        };
        let compat = assess(asset);
        let (files, proof) =
            export_asset_to_folder(asset, Path::new(folder), &base, &opts.folder())?;
        out.push(AssetExportResult {
            name: asset.name.clone(),
            compat_status: format!("{:?}", compat.status),
            files,
            round_trip: proof,
            diagnostics: asset.diagnostics.clone(),
        });
    }
    Ok(ConvertExportResult { source: path.to_string(), folder: folder.to_string(), assets: out })
}

// ---------------------------------------------------------------- batch

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchItemReport {
    pub source: String,
    /// "converted" | "failed" | "cancelled"
    pub status: String,
    pub compat_statuses: Vec<String>,
    pub files_written: usize,
    pub files_conflict: usize,
    pub files_blocked: usize,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchResult {
    pub items: Vec<BatchItemReport>,
    pub converted: usize,
    pub failed: usize,
    pub cancelled: usize,
    pub elapsed_ms: u64,
}

/// P14-8 core batch: each item exports into `<folder>/<stem>/`
/// (output isolation), one failure never touches other items, cancel
/// is checked before every item so no half-written item is started;
/// an in-flight item finishes its atomic per-file writes. Retry of
/// failed items = call again with only the failed sources (UI does
/// exactly that; tested headless).
pub fn batch_convert(
    paths: &[String],
    folder: &str,
    opts: &ConvertOptions,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(usize, usize, &BatchItemReport),
) -> Result<BatchResult, Diagnostic> {
    if paths.len() > MAX_BATCH_ITEMS {
        return Err(Diagnostic::new(
            "batch_too_large",
            format!("{} items exceeds batch cap {MAX_BATCH_ITEMS}", paths.len()),
        ));
    }
    if folder.trim().is_empty() {
        return Err(Diagnostic::new("invalid_input", "export folder is empty"));
    }
    let started = Instant::now();
    let mut items = Vec::new();
    for (i, path) in paths.iter().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            let report = BatchItemReport {
                source: path.clone(),
                status: "cancelled".into(),
                compat_statuses: Vec::new(),
                files_written: 0,
                files_conflict: 0,
                files_blocked: 0,
                diagnostics: vec![Diagnostic::new("batch_cancelled", "cancelled before item started; nothing written")],
            };
            progress(i + 1, paths.len(), &report);
            items.push(report);
            continue;
        }
        let stem = stem_of(path.rsplit('#').next().unwrap_or(path));
        let item_folder = Path::new(folder).join(&stem);
        let report = match convert_export(path, &item_folder.to_string_lossy(), None, opts) {
            Ok(result) => {
                let (mut w, mut c, mut b) = (0, 0, 0);
                for a in &result.assets {
                    for f in &a.files {
                        match f.status.as_str() {
                            "written" => w += 1,
                            "conflict" => c += 1,
                            _ => b += 1,
                        }
                    }
                }
                BatchItemReport {
                    source: path.clone(),
                    status: if w > 0 { "converted".into() } else { "failed".into() },
                    compat_statuses: result.assets.iter().map(|a| a.compat_status.clone()).collect(),
                    files_written: w,
                    files_conflict: c,
                    files_blocked: b,
                    diagnostics: result.assets.into_iter().flat_map(|a| a.diagnostics).collect(),
                }
            }
            Err(d) => BatchItemReport {
                source: path.clone(),
                status: "failed".into(),
                compat_statuses: Vec::new(),
                files_written: 0,
                files_conflict: 0,
                files_blocked: 0,
                diagnostics: vec![d],
            },
        };
        progress(i + 1, paths.len(), &report);
        items.push(report);
    }
    Ok(BatchResult {
        converted: items.iter().filter(|i| i.status == "converted").count(),
        failed: items.iter().filter(|i| i.status == "failed").count(),
        cancelled: items.iter().filter(|i| i.status == "cancelled").count(),
        items,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

// ------------------------------------------------------------- benchmark

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BenchmarkRow {
    pub resources: usize,
    pub parse_ms: f64,
    pub convert_ms: f64,
    pub export_ms: f64,
    pub total_ms: f64,
    pub resources_per_second: f64,
    pub vertices: usize,
    pub triangles: usize,
    pub output_bytes: usize,
    /// Rough IR heap estimate (positions/normals/uv/index/texture
    /// bytes), labelled approximate — not a measured RSS.
    pub approx_ir_bytes: usize,
    pub failures: usize,
}

fn synthetic_xml(i: usize) -> String {
    // 8x8 grid quad patch = 81 vertices, 128 triangles, 1 material,
    // 1 embedded texture metadata, box bounds. Deterministic.
    let mut verts = String::new();
    for y in 0..9 {
        for x in 0..9 {
            verts.push_str(&format!(
                "{} {} 0 0 0 1 255 255 255 255 {} {}\n",
                x as f32 * 0.5,
                y as f32 * 0.5,
                x as f32 / 8.0,
                y as f32 / 8.0
            ));
        }
    }
    let mut idx = String::new();
    for y in 0..8 {
        for x in 0..8 {
            let a = y * 9 + x;
            idx.push_str(&format!("{a} {} {} {a} {} {} ", a + 1, a + 10, a + 10, a + 9));
        }
    }
    format!(
        r#"<?xml version="1.0"?><Drawable><Name>bench_{i}</Name>
<BoundingBoxMin x="0" y="0" z="0"/><BoundingBoxMax x="4" y="4" z="1"/>
<ShaderGroup><TextureDictionary><Item><Name>bench_tex</Name><Width value="64"/><Height value="64"/><MipLevels value="1"/><Format>D3DFMT_DXT1</Format></Item></TextureDictionary>
<Shaders><Item><Name>default</Name><FileName>default.sps</FileName><Parameters>
<Item name="DiffuseSampler" type="Texture"><Name>bench_tex</Name></Item>
</Parameters></Item></Shaders></ShaderGroup>
<DrawableModelsHigh><Item><HasSkin value="0"/><Geometries><Item><ShaderIndex value="0"/>
<VertexBuffer><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
<Data>{verts}</Data></VertexBuffer>
<IndexBuffer><Data>{idx}</Data></IndexBuffer>
</Item></Geometries></Item></DrawableModelsHigh>
<Bounds type="Box"><BoxMin x="0" y="0" z="0"/><BoxMax x="4" y="4" z="1"/></Bounds>
</Drawable>"#
    )
}

/// P14-10 synthetic benchmark: CW-XML parse + IR convert + compat +
/// in-memory DFF/COL export bytes for 1/100/500/1000 resources.
/// Synthetic only — never claimed as real-library performance.
pub fn benchmark(counts: &[usize]) -> Vec<BenchmarkRow> {
    counts
        .iter()
        .map(|&n| {
            let (mut parse_ms, mut convert_ms, mut export_ms) = (0f64, 0f64, 0f64);
            let (mut vertices, mut triangles, mut output_bytes, mut approx, mut failures) =
                (0usize, 0usize, 0usize, 0usize, 0usize);
            for i in 0..n {
                let xml = synthetic_xml(i);
                let t = Instant::now();
                let parsed = parse_cwxml("bench.ydr.xml", xml.as_bytes());
                parse_ms += t.elapsed().as_secs_f64() * 1000.0;
                let t = Instant::now();
                let assets = convert_resource(
                    &parsed.resource,
                    Provenance::file("bench.ydr.xml", xml.len()),
                    GeometryOptions::default(),
                );
                convert_ms += t.elapsed().as_secs_f64() * 1000.0;
                let t = Instant::now();
                for asset in &assets {
                    let _ = assess(asset);
                    match super::export::write_dff(asset, &DffOptions::default()) {
                        Ok((bytes, _)) => output_bytes += bytes.len(),
                        Err(_) => failures += 1,
                    }
                    if let Some(col) = &asset.collision {
                        let (sa, _) = super::collision::convert_collision(
                            col,
                            super::collision::CollisionOptions::default(),
                        );
                        match super::export::write_col(&sa, "bench", 0, ColVersion::Col3) {
                            Ok((bytes, _)) => output_bytes += bytes.len(),
                            Err(_) => failures += 1,
                        }
                    }
                    let m = metrics(asset);
                    vertices += m.vertices;
                    triangles += m.triangles;
                    approx += asset
                        .submeshes
                        .iter()
                        .map(|s| {
                            s.positions.len() * 12
                                + s.normals.len() * 12
                                + s.uvs.len() * 8
                                + s.colors.len() * 4
                                + s.indices.len() * 4
                        })
                        .sum::<usize>()
                        + asset.textures.iter().map(|t| t.rgba8.as_ref().map(|r| r.len()).unwrap_or(0)).sum::<usize>();
                }
                export_ms += t.elapsed().as_secs_f64() * 1000.0;
            }
            let total = parse_ms + convert_ms + export_ms;
            BenchmarkRow {
                resources: n,
                parse_ms,
                convert_ms,
                export_ms,
                total_ms: total,
                resources_per_second: if total > 0.0 { n as f64 / (total / 1000.0) } else { 0.0 },
                vertices,
                triangles,
                output_bytes,
                approx_ir_bytes: approx,
                failures,
            }
        })
        .collect()
}

/// Texture pixel status helper for reports/tests.
pub fn texture_pixel_status(asset: &IrAsset) -> Vec<PropStatus> {
    asset.textures.iter().map(|t| t.pixel_status).collect()
}
