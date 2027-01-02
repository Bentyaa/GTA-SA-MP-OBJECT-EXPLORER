//! Phase 16 stage 2 (P16-9..P16-12): interior export pipeline,
//! manifest, separate generated Pawn file, batch, round-trip
//! validation and synthetic benchmark.
//!
//! The generated Pawn is a NEW standalone filterscript using only
//! the SA-MP 0.3.DL API verified from the official DL package
//! (`AddSimpleModel(-1, baseid, newid, "x.dff", "x.txd")` with
//! NEGATIVE newids, `CreateObject`, `OnFilterScriptInit`). It does
//! not touch or alter the Mapping Studio Pawn exporter format.

use super::{convert_interior, split_submesh_capped, InteriorConversion, InteriorOptions};
use crate::convert14::export::{
    collision_triangle_verdict, effective_vertices, emitted_triangles, export_asset_to_folder,
    mark_antiparallel_sheet_pairs, sa_material_class, select_submeshes, CollisionTriVerdict,
    DffOptions, ExportedFile, FolderExportOptions, RoundTripReport, SaMatClass,
};
use crate::convert14::geometry::GeometryOptions;
use crate::convert14::ir::{IrAsset, IrCollision, IrSubmesh};
use crate::convert14::{convert_bounds, convert_resource, texture};
use crate::gta5::cwxml::parse_cwxml;
use crate::gta5::mlo::{load_mlo_path, MloArchetype, MloEntity, MloPortal, MloRoom};
use crate::gta5::{Diagnostic, Provenance};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

/// CRC-32 (IEEE, as in zlib) of file bytes. The SA-MP DL client
/// caches downloaded models under their content CRC32 and
/// deletes a cached file whose checksum does not match the
/// server's ("bad checksum", bengkel _v11: 0x65483856 =
/// i_n_r3_v11_s21_25.txd, a DXT1-only TXD — a transfer/cache
/// mismatch, not a format rejection). Recording the CRC32 of
/// every exported model file in the manifest lets the server
/// copy be verified byte-for-byte against the export.
pub(crate) fn crc32_ieee(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = (crc >> 1) ^ (0xEDB8_8320 & (0u32.wrapping_sub(crc & 1)));
        }
    }
    !crc
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct InteriorExportOptions {
    pub scale: f32,
    /// None/empty = all rooms. Unassigned entities only when
    /// `include_unassigned`.
    pub selected_rooms: Option<Vec<usize>>,
    pub include_unassigned: bool,
    pub write_pawn: bool,
    /// World origin added to entity positions in generated Pawn.
    pub origin: [f32; 3],
    /// First (negative) custom model id; decrements per model.
    pub first_new_id: i32,
    pub base_model_id: i32,
    pub overwrite: Vec<OverwriteConfirm>,
    /// Cache-busting model name version for the SA-MP 0.3.DL
    /// client, which caches downloaded models by file name: when
    /// set, exported model basenames become `{archetype}_v{version}`
    /// (parts `{archetype}_v{version}_part{n}`) so a re-export is
    /// not served the stale cached DFF/TXD. Sanitised to
    /// `[a-z0-9_]`; empty/invalid = None. Default None keeps the
    /// plain archetype basename (previous behaviour).
    pub model_version: Option<String>,
    /// Diagnostic bisection: when set (with
    /// `diagnostic_bisect_max_vertices`), the named archetype is
    /// exported as many small sequential-submesh-range parts
    /// instead of the normal DL-cap packing, so an in-game test
    /// isolates which submesh range a validator rejection follows.
    pub diagnostic_bisect_archetype: Option<String>,
    pub diagnostic_bisect_max_vertices: Option<usize>,
    /// Small-parts mode (bengkel _v6, Bent's decision 2027-01-01
    /// after every _v5 bisection part was accepted in-game):
    /// when set, EVERY entity is exported as sequential
    /// submesh-range parts under this vertex cap instead of the
    /// DL-cap packing — many small models rather than few large
    /// ones. Part names are the short traceable
    /// `{stem}_s{first}_{last}` form (<= 24 chars). `None`
    /// (default) keeps the previous DL-cap packing. A matching
    /// `diagnostic_bisect_*` archetype takes precedence.
    pub part_max_vertices: Option<usize>,
    /// Exterior inclusion (bengkel _v8, Bent 2027-01-02: "masukkan
    /// semuanya"): also export every YMAP placement in the folder
    /// whose archetype resolves to a YDR in the same resource but
    /// is not an interior entity (exterior building, lamps, road
    /// pieces), placed relative to the MLO instance transform so
    /// exterior + interior form one building at `origin`. YDR
    /// models with no placement anywhere are exported as models
    /// only (AddSimpleModel, no CreateObject — placement is never
    /// invented). Placements whose archetype file is absent from
    /// the resource (base-game city props) stay unexported and are
    /// counted in diagnostics. Default false = interior only.
    pub include_exterior_ymap: bool,
    /// Exterior archetypes to exclude even when
    /// `include_exterior_ymap` is set (_v14, Bent: jalan raya
    /// dt1_rd1_r1_37 + dt1_rd1_r1_03 dikeluarkan). Matched
    /// case-insensitively against the YDR stem; applies to
    /// placed AND unplaced models. Default empty = exclude
    /// nothing (previous behaviour).
    pub exclude_exterior_archetypes: Vec<String>,
}

impl Default for InteriorExportOptions {
    fn default() -> Self {
        Self {
            scale: 1.0, selected_rooms: None, include_unassigned: true,
            write_pawn: true, origin: [1500.0, -2593.0, 13.5],
            first_new_id: -2001, base_model_id: 19379, overwrite: Vec::new(),
            model_version: None,
            diagnostic_bisect_archetype: None,
            diagnostic_bisect_max_vertices: None,
            part_max_vertices: None,
            include_exterior_ymap: false,
            exclude_exterior_archetypes: Vec::new(),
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

impl InteriorExportOptions {
    /// Model version sanitised to `[a-z0-9_]`: lowercased, every
    /// other character becomes `_`, edge underscores trimmed.
    /// `None`/empty/all-invalid sanitises to `None` (no suffix).
    pub(crate) fn sanitized_model_version(&self) -> Option<String> {
        let raw = self.model_version.as_deref()?.trim();
        let clean: String = raw.chars().map(|c| {
            let c = c.to_ascii_lowercase();
            if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' }
        }).collect();
        let clean = clean.trim_matches('_');
        if clean.is_empty() { None } else { Some(clean.to_string()) }
    }
    fn interior(&self) -> InteriorOptions {
        InteriorOptions { scale: self.scale, ..Default::default() }
    }
    fn room_selected(&self, room: Option<usize>) -> bool {
        match (&self.selected_rooms, room) {
            (None, _) => true,
            (Some(rooms), Some(_)) if rooms.is_empty() => true,
            (Some(rooms), Some(r)) => rooms.contains(&r),
            (Some(_), None) => self.include_unassigned,
        }
    }
}

// ------------------------------------------------------------ loading

/// Result of scanning the MLO folder for entity assets (Phase 18:
/// XML and binary RSC7 side by side; XML still supported).
pub struct ScannedAssets {
    pub assets: BTreeMap<String, IrAsset>,
    /// Binary YBN collision by lowercase stem, for declared
    /// association only (physics dictionary / name equality).
    pub bounds: BTreeMap<String, IrCollision>,
    /// Every asset/bounds file stem seen (entity or not), for
    /// joaat hash -> name resolution of binary entities. Exterior
    /// stems are listed here but their files are never converted,
    /// attached or diagnosed.
    pub stems: Vec<String>,
    pub diagnostics: Vec<Diagnostic>,
}

/// Diffuse texture names actually referenced by the submeshes the
/// DFF exporter selects (usable High bucket when several LODs
/// exist, else all usable). Embedded bump/spec/normal maps and
/// diffuse of unused materials / unselected LODs are excluded:
/// SA materials reference diffuse only, so those names must not
/// produce missing-pixel diagnostics or TXD entries.
pub(crate) fn used_diffuse_names(asset: &IrAsset) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for sub in select_submeshes(asset, &DffOptions::default()) {
        if let Some(tex) = sub.material_index
            .and_then(|i| asset.materials.get(i))
            .and_then(|m| m.diffuse_texture.as_ref())
        {
            if !names.iter().any(|n| n.eq_ignore_ascii_case(tex)) {
                names.push(tex.clone());
            }
        }
    }
    names
}

/// Scan the MLO folder (or the file's parent) read-only for entity
/// assets and convert them to IR keyed by lowercase stem and asset
/// name. Sources, in priority order per stem (first wins):
/// CodeWalker XML (`.ydr.xml`/`.ydd.xml`, DDS sidecars) and binary
/// RSC7 (`.ydr` geometry/material/embedded textures, `.ytd`
/// dictionary pixels for referenced textures, `.ybn` collision).
/// Binary `.ydd` carries proven entries only (geometry undecoded),
/// so it never supplies an entity asset. Nothing is fabricated:
/// missing pixels/collision stay missing with diagnostics.
///
/// Only archetypes the interior's entities declare are converted,
/// pixel-attached or diagnosed: a stream folder also carries
/// exterior city assets (e.g. bengkel `dt1_25_*`) whose textures
/// are not the interior's problem and must not flood the manifest
/// with missing-pixel diagnostics. Entity identity is the declared
/// archetype name (XML) or archetype hash == joaat(file stem)
/// (binary YTYP entities carry hashes only). YBN bounds are kept
/// for entity stems plus the declared physics dictionary. XML
/// assets are additionally kept when their internal drawable name
/// is a declared entity archetype (stem may differ); non-entity
/// XML is parsed for that name check only, never attached or
/// diagnosed.
fn scan_entity_assets(
    root: &Path, arch: &MloArchetype, extra_names: &BTreeSet<String>,
) -> ScannedAssets {
    let entity_names: BTreeSet<String> = arch.entities.iter()
        .filter_map(|e| e.archetype_name.as_ref().map(|n| n.to_ascii_lowercase()))
        .collect();
    let entity_hashes: BTreeSet<u32> = arch.entities.iter()
        .filter_map(|e| e.archetype_hash).collect();
    let is_entity_name = |name: &str| {
        entity_names.contains(&name.to_ascii_lowercase())
            || entity_hashes.contains(&crate::gta5::rsc7bin::joaat(name))
            || extra_names.contains(&name.to_ascii_lowercase())
    };
    let mut bounds_names = entity_names.clone();
    for n in [&arch.physics_dictionary, &arch.asset_name] {
        if let Some(n) = n { bounds_names.insert(n.to_ascii_lowercase()); }
    }
    bounds_names.insert(arch.name.to_ascii_lowercase());
    let mut bounds_hashes = entity_hashes.clone();
    for h in [arch.physics_dictionary_hash, arch.asset_name_hash, arch.name_hash] {
        if let Some(h) = h { bounds_hashes.insert(h); }
    }
    let is_bounds_stem = |stem: &str| {
        bounds_names.contains(stem)
            || bounds_hashes.contains(&crate::gta5::rsc7bin::joaat(stem))
    };
    let dir = if root.is_dir() { root.to_path_buf() }
        else { root.parent().map(|p| p.to_path_buf()).unwrap_or_default() };
    let mut assets: BTreeMap<String, IrAsset> = BTreeMap::new();
    let mut bounds: BTreeMap<String, IrCollision> = BTreeMap::new();
    let mut diagnostics = Vec::new();
    let mut stack = vec![dir];
    let mut files = Vec::new();
    while let Some(d) = stack.pop() {
        if let Ok(entries) = std::fs::read_dir(&d) {
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() { stack.push(p); }
                else if files.len() < 2000 { files.push(p); }
            }
        }
    }
    files.sort();
    let mut stems: Vec<String> = files.iter().filter_map(|f| {
        let name = f.file_name()?.to_string_lossy().to_ascii_lowercase();
        (name.ends_with(".ydr") || name.ends_with(".ybn")
            || name.ends_with(".ydr.xml") || name.ends_with(".ydd.xml"))
            .then(|| name.split('.').next().unwrap_or(&name).to_string())
    }).collect();
    stems.sort();
    stems.dedup();
    // Pass 1: texture dictionaries (binary YTD) so referenced
    // texture pixels can attach to entity assets in pass 2. Only
    // metadata + graphics segment are kept; level-0 decode happens
    // per referenced texture, never for the whole dictionary.
    let mut dictionaries: Vec<crate::gta5::ytdbin::YtdBinary> = Vec::new();
    for file in &files {
        let name = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if !name.to_ascii_lowercase().ends_with(".ytd") { continue; }
        let Ok(bytes) = std::fs::read(file) else { continue };
        if bytes.len() > crate::gta5::limits::MAX_INPUT_BYTES {
            diagnostics.push(Diagnostic::new("interior_asset_too_large",
                format!("{name} exceeds input cap; skipped")));
            continue;
        }
        let detailed = crate::gta5::ytdbin::parse_ytd_binary_detailed(&name, &bytes);
        diagnostics.extend(detailed.diagnostics.iter().cloned());
        if !detailed.textures.is_empty() {
            diagnostics.push(Diagnostic::new("interior_ytd_dictionary",
                format!("{name}: {} binary YTD textures available for pixel attachment (provenance: binary RSC7)",
                    detailed.textures.len())));
            dictionaries.push(detailed);
        }
    }
    let attach_ytd_pixels = |asset: &mut IrAsset, diagnostics: &mut Vec<Diagnostic>| {
        // Only diffuse textures of the exported (used High)
        // submeshes that still lack pixels: embedded bump/spec/
        // normal entries and unused-material diffuse are never
        // attached and never reported missing. A used diffuse
        // already carrying embedded/DDS pixels is left untouched.
        let wanted: Vec<String> = used_diffuse_names(asset).into_iter()
            .filter(|name| !asset.textures.iter().any(|t|
                t.name.eq_ignore_ascii_case(name) && t.rgba8.is_some()))
            .collect();
        for name in wanted {
            let found = dictionaries.iter().find_map(|dict| {
                dict.textures.iter()
                    .find(|t| t.name.eq_ignore_ascii_case(&name))
                    .map(|t| (t, &dict.graphics))
            });
            match found {
                Some((tex, graphics)) => {
                    let mut diags = Vec::new();
                    let decoded = texture::decode_ytd_level0(tex, graphics, &mut diags);
                    diagnostics.extend(diags);
                    if decoded.rgba8.is_some() {
                        if let Some(slot) = asset.textures.iter_mut()
                            .find(|t| t.name.eq_ignore_ascii_case(&name)) {
                            *slot = decoded;
                        } else {
                            asset.textures.push(decoded);
                        }
                    }
                }
                None => diagnostics.push(Diagnostic::new(
                    "interior_texture_pixels_missing",
                    format!("texture '{name}' referenced but absent from binary YTD dictionaries and DDS sidecars; pixels not invented"))),
            }
        }
    };
    // Pass 2: entity assets (XML first in sorted order is NOT
    // guaranteed, so XML wins explicitly via a two-sweep loop).
    for sweep in 0..2 {
        for file in &files {
            let name = file.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            let lower = name.to_ascii_lowercase();
            let is_xml = lower.ends_with(".ydr.xml") || lower.ends_with(".ydd.xml");
            let is_ydr = lower.ends_with(".ydr");
            let is_ybn = lower.ends_with(".ybn");
            if sweep == 0 && !is_xml { continue; }
            if sweep == 1 && !(is_ydr || is_ybn) { continue; }
            let stem = name.split('.').next().unwrap_or(&name).to_ascii_lowercase();
            // Exterior stream assets are not interior entities:
            // never read, converted or diagnosed. (XML is gated
            // after parsing, on its internal drawable name.)
            if is_ydr && !is_entity_name(&stem) { continue; }
            if is_ybn && !is_bounds_stem(&stem) { continue; }
            let Ok(bytes) = std::fs::read(file) else { continue };
            if bytes.len() > crate::gta5::limits::MAX_INPUT_BYTES {
                if is_entity_name(&stem) || is_bounds_stem(&stem) {
                    diagnostics.push(Diagnostic::new("interior_asset_too_large",
                        format!("{name} exceeds input cap; skipped")));
                }
                continue;
            }
            let provenance = Provenance::file(file.to_string_lossy().to_string(), bytes.len());
            if is_ybn {
                let detailed = crate::gta5::ybnbin::parse_ybn_binary_detailed(&name, &bytes);
                diagnostics.extend(detailed.diagnostics.iter().cloned());
                if let Some(root_node) = &detailed.root {
                    let ir = convert_bounds(&root_node.to_bounds_node(), provenance);
                    if let Some(collision) = ir.collision {
                        bounds.entry(stem).or_insert(collision);
                    }
                }
                continue;
            }
            let mut converted: Vec<IrAsset> = if is_xml {
                let parsed = parse_cwxml(&name, &bytes);
                convert_resource(&parsed.resource, provenance, GeometryOptions::default())
            } else {
                let detailed = crate::gta5::ydrbin::parse_ydr_binary_detailed(&name, &bytes);
                diagnostics.extend(detailed.diagnostics.iter().cloned());
                match &detailed.drawable {
                    Some(drawable) if detailed.total_vertices > 0 => {
                        let mut asset = crate::convert14::convert_drawable(
                            drawable, provenance, GeometryOptions::default());
                        // Embedded texture pixels from the graphics
                        // segment, used diffuse only (bump/spec/normal
                        // embedded maps are not SA material textures).
                        let diffuse = used_diffuse_names(&asset);
                        for tex in asset.textures.iter_mut() {
                            if tex.rgba8.is_some()
                                || !diffuse.iter().any(|d| d.eq_ignore_ascii_case(&tex.name)) {
                                continue;
                            }
                            if let Some(emb) = detailed.embedded_textures.iter()
                                .find(|e| e.name.eq_ignore_ascii_case(&tex.name)) {
                                let mut diags = Vec::new();
                                let decoded = texture::decode_ytd_level0(
                                    emb, &detailed.graphics, &mut diags);
                                diagnostics.extend(diags);
                                if decoded.rgba8.is_some() { *tex = decoded; }
                            }
                        }
                        vec![asset]
                    }
                    _ => {
                        diagnostics.push(Diagnostic::new("interior_ydr_undecoded",
                            format!("{name}: binary YDR produced no geometry; entity asset not fabricated")));
                        Vec::new()
                    }
                }
            };
            for mut asset in converted.drain(..) {
                if asset.submeshes.is_empty() { continue; }
                // XML gate: keep only declared entity archetypes
                // (stem or internal drawable name). Non-entity XML
                // gets no DDS/YTD attach and no diagnostics.
                if is_xml && !is_entity_name(&stem)
                    && !asset.name.as_deref().map(|n| is_entity_name(n)).unwrap_or(false) {
                    continue;
                }
                let diffuse = used_diffuse_names(&asset);
                if let Some(parent) = file.parent() {
                    for tex in asset.textures.iter_mut() {
                        if tex.rgba8.is_some()
                            || !diffuse.iter().any(|d| d.eq_ignore_ascii_case(&tex.name)) {
                            continue;
                        }
                        let cand = parent.join(format!("{}.dds", tex.name));
                        if let Ok(dds) = std::fs::read(&cand) {
                            let mut diags = Vec::new();
                            let decoded = texture::decode_dds(&tex.name, &dds, &mut diags);
                            if decoded.rgba8.is_some() { *tex = decoded; }
                        }
                    }
                }
                attach_ytd_pixels(&mut asset, &mut diagnostics);
                if let Some(n) = &asset.name {
                    assets.entry(n.to_ascii_lowercase()).or_insert_with(|| asset.clone());
                }
                assets.entry(stem.clone()).or_insert(asset);
            }
        }
    }
    ScannedAssets { assets, bounds, stems, diagnostics }
}

/// Attach binary YBN collision by declared association only:
/// (a) YBN stem == entity archetype name -> that entity's asset;
/// (b) MLO physics dictionary (name, or hash == joaat(stem)) ->
/// the unique identity-transform entity (the shell slot), because
/// the bounds are stored in MLO-local space; if there is no unique
/// identity entity the collision is reported BLOCKED, not guessed.
/// Exterior YBNs with no declaration are never attached.
fn associate_binary_collision(
    arch: &crate::gta5::mlo::MloArchetype,
    assets: &mut BTreeMap<String, IrAsset>,
    bounds: &BTreeMap<String, IrCollision>,
    diagnostics: &mut Vec<Diagnostic>,
) {
    for (stem, collision) in bounds {
        let is_physics = arch.physics_dictionary.as_deref()
            .map(|n| n.eq_ignore_ascii_case(stem)).unwrap_or(false)
            || arch.physics_dictionary_hash
                .map(|h| h == crate::gta5::rsc7bin::joaat(stem)).unwrap_or(false);
        if let Some(asset) = assets.get_mut(stem) {
            if asset.collision.is_none() {
                asset.collision = Some(collision.clone());
                diagnostics.push(Diagnostic::new("interior_collision_from_ybn",
                    format!("collision for '{stem}' from binary {stem}.ybn (name-declared association)")));
            }
            continue;
        }
        if !is_physics { continue; }
        // MLO convention proven on bengkel: the shell entity is the
        // unique entity attached to the "limbo" room; the physics
        // bounds are MLO-local and belong to that shell slot. Five
        // bengkel entities share identity transforms (rooms+shell),
        // so identity alone cannot select the carrier.
        let limbo: Vec<&crate::gta5::mlo::MloEntity> = arch.entities.iter()
            .filter(|e| e.room_index
                .and_then(|r| arch.rooms.get(r))
                .and_then(|room| room.name.as_deref())
                .map(|n| n.eq_ignore_ascii_case("limbo")).unwrap_or(false))
            .collect();
        if limbo.len() == 1 {
            let only = limbo[0];
            if let Some(name) = &only.archetype_name {
                if let Some(asset) = assets.get_mut(&name.to_ascii_lowercase()) {
                    if asset.collision.is_none() {
                        asset.collision = Some(collision.clone());
                        diagnostics.push(Diagnostic::new("interior_collision_from_ybn",
                            format!("MLO physics dictionary {stem}.ybn attached to limbo-room shell entity {} ({name}); bounds are MLO-local, no per-room split exists in source",
                                only.index)));
                        continue;
                    }
                }
            }
            diagnostics.push(Diagnostic::new("interior_collision_unattached",
                format!("physics dictionary {stem}.ybn: limbo shell asset missing or already has collision; not attached")));
            continue;
        }
        let identity: Vec<&crate::gta5::mlo::MloEntity> = arch.entities.iter()
            .filter(|e| {
                let pos_ok = e.position.map(|p| p.iter().all(|v| v.abs() < 0.01)).unwrap_or(false);
                let rot_ok = e.rotation.map(|q| {
                    q[0].abs() < 0.01 && q[1].abs() < 0.01 && q[2].abs() < 0.01
                        && (q[3].abs() - 1.0).abs() < 0.01
                }).unwrap_or(false);
                pos_ok && rot_ok
            }).collect();
        match identity.as_slice() {
            [only] => {
                if let Some(name) = &only.archetype_name {
                    if let Some(asset) = assets.get_mut(&name.to_ascii_lowercase()) {
                        if asset.collision.is_none() {
                            asset.collision = Some(collision.clone());
                            diagnostics.push(Diagnostic::new("interior_collision_from_ybn",
                                format!("MLO physics dictionary {stem}.ybn attached to identity-transform entity {} ({name}); bounds are MLO-local, no per-room split exists in source",
                                    only.index)));
                            continue;
                        }
                    }
                }
                diagnostics.push(Diagnostic::new("interior_collision_unattached",
                    format!("physics dictionary {stem}.ybn: identity entity asset missing or already has collision; not attached")));
            }
            _ => diagnostics.push(Diagnostic::new("interior_collision_blocked",
                format!("physics dictionary {stem}.ybn decoded but {} identity-transform entities (need exactly 1); per-entity collision BLOCKED, not guessed",
                    identity.len()))),
        }
    }
}


// ------------------------------------------------------------ exterior

/// One exterior YMAP placement (or unplaced model) exported
/// alongside the interior when `include_exterior_ymap` is set.
/// Position/rotation are MLO-local (relative to the MLO instance
/// transform), the same frame interior entity positions use, so
/// the generated Pawn adds the same `origin`.
pub struct ExteriorPlacement {
    pub archetype_name: String,
    /// Source YMAP file; None = model exported without placement
    /// (no YMAP in the resource places this YDR).
    pub ymap_file: Option<String>,
    pub position: Option<[f32; 3]>,
    pub rotation_quat: Option<[f32; 4]>,
    pub effective_scale: [f32; 3],
    pub texture_names: Vec<String>,
    pub vertex_count: usize,
    pub triangle_count: usize,
    pub export_asset: Option<IrAsset>,
}

struct ExteriorScan {
    /// (archetype stem, ymap file, world position, rotation,
    /// scale_xy, scale_z)
    placements: Vec<(String, String, [f32; 3], [f32; 4], f32, f32)>,
    unplaced_stems: Vec<String>,
    mlo_position: [f32; 3],
    mlo_rotation: [f32; 4],
    diagnostics: Vec<Diagnostic>,
}

fn quat_conj(q: [f32; 4]) -> [f32; 4] { [-q[0], -q[1], -q[2], q[3]] }

fn quat_mul(a: [f32; 4], b: [f32; 4]) -> [f32; 4] {
    let [ax, ay, az, aw] = a;
    let [bx, by, bz, bw] = b;
    [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]
}

fn quat_rotate(q: [f32; 4], v: [f32; 3]) -> [f32; 3] {
    let len = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    if !len.is_finite() || len < 1e-6 { return v; }
    let q = [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
    let r = quat_mul(quat_mul(q, [v[0], v[1], v[2], 0.0]), quat_conj(q));
    [r[0], r[1], r[2]]
}

/// World placement -> MLO-local frame (inverse MLO transform).
pub(crate) fn relative_transform(
    mlo_pos: [f32; 3], mlo_rot: [f32; 4],
    pos: [f32; 3], rot: [f32; 4],
) -> ([f32; 3], [f32; 4]) {
    let inv = quat_conj(mlo_rot);
    let rel = quat_rotate(inv, [
        pos[0] - mlo_pos[0], pos[1] - mlo_pos[1], pos[2] - mlo_pos[2],
    ]);
    (rel, quat_mul(inv, rot))
}

/// Scan the folder's YMAPs for placements of resource YDRs that
/// are not interior entities. Interior archetype identity is the
/// declared entity name/hash set; the MLO instance itself is
/// never a placement. Unresolved placements (archetype file
/// absent — base-game city props) are counted, not exported.
fn scan_exterior_placements(
    root: &Path, arch: &MloArchetype, exclude: &BTreeSet<String>,
) -> ExteriorScan {
    let dir = if root.is_dir() { root.to_path_buf() }
        else { root.parent().map(|p| p.to_path_buf()).unwrap_or_default() };
    let mut files = Vec::new();
    let mut stack = vec![dir];
    while let Some(d) = stack.pop() {
        if let Ok(entries) = std::fs::read_dir(&d) {
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() { stack.push(p); }
                else if files.len() < 2000 { files.push(p); }
            }
        }
    }
    files.sort();
    let ydr_stems: Vec<String> = files.iter().filter_map(|f| {
        let n = f.file_name()?.to_string_lossy().to_ascii_lowercase();
        n.ends_with(".ydr").then(|| n.trim_end_matches(".ydr").to_string())
    }).collect();
    let interior_hashes: BTreeSet<u32> = arch.entities.iter()
        .filter_map(|e| e.archetype_hash).collect();
    let interior_names: BTreeSet<String> = arch.entities.iter()
        .filter_map(|e| e.archetype_name.as_ref().map(|n| n.to_ascii_lowercase()))
        .collect();
    let is_interior = |stem: &str| {
        interior_names.contains(stem)
            || interior_hashes.contains(&crate::gta5::rsc7bin::joaat(stem))
    };
    let mut diagnostics = Vec::new();
    let mut maps = Vec::new();
    let mut mlo: Option<([f32; 3], [f32; 4])> = None;
    for f in &files {
        let name = f.file_name().map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        if !name.to_ascii_lowercase().ends_with(".ymap") { continue; }
        let Ok(bytes) = std::fs::read(f) else { continue };
        let d = crate::gta5::ymapbin::parse_ymap_binary_detailed(&name, &bytes);
        for inst in &d.mlo_instances {
            if mlo.is_none() {
                mlo = Some((inst.entity.position, inst.entity.rotation));
            }
        }
        maps.push((name, d));
    }
    let (mlo_position, mlo_rotation) = mlo.unwrap_or(([0.0; 3], [0.0, 0.0, 0.0, 1.0]));
    if mlo.is_none() {
        diagnostics.push(Diagnostic::new("exterior_no_mlo_instance",
            "no CMloInstanceDef in folder YMAPs; exterior placements use world coordinates as-is"));
    }
    let mut placements = Vec::new();
    let mut placed_stems: BTreeSet<String> = BTreeSet::new();
    let (mut unresolved_total, mut unresolved_near) = (0usize, 0usize);
    // _v14 exclusion (placed + unplaced): excluded stems are
    // counted for the diagnostic, never exported, and an
    // excluded placed stem must not reappear as unplaced.
    let mut excluded_placed: Vec<String> = Vec::new();
    for (name, d) in &maps {
        for e in &d.entities {
            if e.entity_type == "CMloInstanceDef" { continue; }
            let stem = ydr_stems.iter()
                .find(|s| crate::gta5::rsc7bin::joaat(s) == e.archetype_hash);
            match stem {
                Some(stem) if !is_interior(stem) && exclude.contains(stem) => {
                    placed_stems.insert(stem.clone());
                    excluded_placed.push(stem.clone());
                }
                Some(stem) if !is_interior(stem) => {
                    placed_stems.insert(stem.clone());
                    placements.push((stem.clone(), name.clone(),
                        e.position, e.rotation, e.scale_xy, e.scale_z));
                }
                Some(_) => {} // interior entity placed in YMAP: already exported
                None => {
                    unresolved_total += 1;
                    let dx = e.position[0] - mlo_position[0];
                    let dy = e.position[1] - mlo_position[1];
                    if (dx * dx + dy * dy).sqrt() < 100.0 { unresolved_near += 1; }
                }
            }
        }
    }
    let excluded_unplaced: Vec<String> = ydr_stems.iter()
        .filter(|s| !is_interior(s) && !placed_stems.contains(*s)
            && exclude.contains(*s))
        .cloned().collect();
    let unplaced_stems: Vec<String> = ydr_stems.iter()
        .filter(|s| !is_interior(s) && !placed_stems.contains(*s)
            && !exclude.contains(*s))
        .cloned().collect();
    if !exclude.is_empty() {
        diagnostics.push(Diagnostic::new("exterior_excluded_archetypes",
            format!("exterior archetypes excluded by option ({}): {} placed placement(s) ({}) and {} unplaced model(s) ({}) not exported",
                exclude.iter().cloned().collect::<Vec<_>>().join(", "),
                excluded_placed.len(), excluded_placed.join(", "),
                excluded_unplaced.len(), excluded_unplaced.join(", "))));
    }
    diagnostics.push(Diagnostic::new("exterior_ymap_scan",
        format!("exterior YMAP scan: {} placements of resource models ({}), {} unplaced resource models ({}), {} placements unresolved (archetype file absent from resource; {} within 100 m of the MLO) — unresolved are base-game city props, not exported, not invented",
            placements.len(),
            placements.iter().map(|p| p.0.as_str()).collect::<Vec<_>>().join(", "),
            unplaced_stems.len(), unplaced_stems.join(", "),
            unresolved_total, unresolved_near)));
    ExteriorScan {
        placements, unplaced_stems, mlo_position, mlo_rotation, diagnostics,
    }
}

pub struct LoadedInterior {
    pub conversion: InteriorConversion,
    pub source_path: String,
    pub asset_count: usize,
    /// Exterior YMAP placements + unplaced models; empty unless
    /// `include_exterior_ymap`.
    pub exterior: Vec<ExteriorPlacement>,
}


/// _v12 portal-opening collision cut (Bent _v11: invisible
/// walls remain). Audit 2027-01-02 on bengkel: segment-grid
/// sampling of all 9 portal openings found 0% blocked by shell
/// YBN and 0 vertical YBN triangles with centroids inside any
/// portal AABB — the bengkel YBN does not close its portals.
/// This cut is therefore a safeguard for MLOs whose physics
/// dictionary does span a declared portal: vertical source
/// collision triangles intersecting the portal opening
/// (shrunk 0.25 m at sides/bottom, 0.15 m at top so frames and
/// thresholds stay) are removed from the carrier entity's
/// collision tree, and its flat SaCollision is recomputed.
/// Floor/ceiling triangles and door entities are untouched
/// (doors carry no panel collision by design). Returns the
/// number of triangles cut; always diagnosed by the caller.
/// Portal opening quad in MLO frame.
#[derive(Clone, Copy)]
pub(crate) struct PortalQuad {
    origin: [f32; 3],
    u: [f32; 3],
    v: [f32; 3],
    n: [f32; 3],
    width: f32,
    height: f32,
}

/// Portal quads from declared corners. `only_unattached`
/// (_v15 portal guard) keeps only portals with NO attached
/// entity: a portal with door entities attached spans a whole
/// wall segment (bengkel portal 5 = glass partition x=-13.83
/// with doors 9/10), and its glass partition must keep
/// collision/visual — only door-less openings (garage
/// portals 0-3, portal 7) must be completely empty.
pub(crate) fn portal_quads(
    portals: &[super::InteriorPortalIr], only_unattached: bool,
) -> Vec<PortalQuad> {
    let mut quads = Vec::new();
    for portal in portals {
        if only_unattached && !portal.attached_entity_indices.is_empty() {
            continue;
        }
        if portal.corners.len() != 4 { continue; }
        let c = &portal.corners;
        let mut idx: Vec<usize> = (0..4).collect();
        idx.sort_by(|&a, &b| c[a][2].partial_cmp(&c[b][2])
            .unwrap_or(std::cmp::Ordering::Equal));
        let (b0, b1) = (c[idx[0]], c[idx[1]]);
        let height = (c[idx[2]][2] - b0[2]).abs()
            .max((c[idx[3]][2] - b0[2]).abs());
        let edge = [b1[0] - b0[0], b1[1] - b0[1], b1[2] - b0[2]];
        let width = (edge[0]*edge[0] + edge[1]*edge[1] + edge[2]*edge[2]).sqrt();
        if width < 0.6 || height < 0.6 { continue; } // floor hatch etc.
        let u = [edge[0] / width, edge[1] / width, edge[2] / width];
        // v = up, orthogonalised against u; n = u x v.
        let up = [0.0, 0.0, 1.0];
        let d = up[0]*u[0] + up[1]*u[1] + up[2]*u[2];
        let mut v = [up[0] - d*u[0], up[1] - d*u[1], up[2] - d*u[2]];
        let vl = (v[0]*v[0] + v[1]*v[1] + v[2]*v[2]).sqrt();
        if vl < 1e-6 { continue; }
        for x in &mut v { *x /= vl; }
        let n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
        quads.push(PortalQuad { origin: b0, u, v, n, width, height });
    }
    quads
}

/// True when a VERTICAL triangle (MLO frame) intersects a
/// portal opening shrunk 0.25 m at sides/bottom, 0.15 m at
/// top (frames/thresholds stay). Floor/ceiling triangles
/// (nz > 0.5) never block: garage floor stays solid.
pub(crate) fn tri_blocks_portal(t: [[f32; 3]; 3], quads: &[PortalQuad]) -> bool {
    let u = [t[1][0]-t[0][0], t[1][1]-t[0][1], t[1][2]-t[0][2]];
    let v = [t[2][0]-t[0][0], t[2][1]-t[0][1], t[2][2]-t[0][2]];
    let n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
    let da = (n[0]*n[0] + n[1]*n[1] + n[2]*n[2]).sqrt();
    if da == 0.0 || (n[2] / da).abs() > 0.5 { return false; }
    for q in quads {
        // Triangle in portal (u, v, w) coordinates, clipped
        // to the shrunk opening rectangle; blocked when the
        // clipped polygon crosses the portal plane w = 0.
        let mut poly: Vec<[f32; 3]> = t.iter().map(|p| {
            let d = [p[0]-q.origin[0], p[1]-q.origin[1], p[2]-q.origin[2]];
            [d[0]*q.u[0]+d[1]*q.u[1]+d[2]*q.u[2],
             d[0]*q.v[0]+d[1]*q.v[1]+d[2]*q.v[2],
             d[0]*q.n[0]+d[1]*q.n[1]+d[2]*q.n[2]]
        }).collect();
        for (axis, lo, hi) in [(0usize, 0.25f32, q.width - 0.25),
                               (1usize, 0.25f32, q.height - 0.15)] {
            for (bound, keep_above) in [(lo, true), (hi, false)] {
                let mut out: Vec<[f32; 3]> = Vec::new();
                if poly.is_empty() { break; }
                for i in 0..poly.len() {
                    let cur = poly[i];
                    let prev = poly[(i + poly.len() - 1) % poly.len()];
                    let inside = |p: [f32; 3]| if keep_above {
                        p[axis] >= bound
                    } else {
                        p[axis] <= bound
                    };
                    if inside(cur) != inside(prev) {
                        let denom = cur[axis] - prev[axis];
                        let tt = if denom.abs() < 1e-9 { 0.0 }
                            else { (bound - prev[axis]) / denom };
                        out.push([
                            prev[0] + (cur[0]-prev[0]) * tt,
                            prev[1] + (cur[1]-prev[1]) * tt,
                            prev[2] + (cur[2]-prev[2]) * tt,
                        ]);
                    }
                    if inside(cur) { out.push(cur); }
                }
                poly = out;
            }
        }
        if poly.len() >= 3 {
            let wmin = poly.iter().map(|p| p[2]).fold(f32::INFINITY, f32::min);
            let wmax = poly.iter().map(|p| p[2]).fold(f32::NEG_INFINITY, f32::max);
            if wmin <= 0.05 && wmax >= -0.05 { return true; }
        }
    }
    false
}

fn cut_portal_blocking_collision(conv: &mut InteriorConversion) -> usize {
    let quads = portal_quads(&conv.portals, false);
    if quads.is_empty() { return 0; }
    let tri_blocks_portal = |t: [[f32; 3]; 3]| tri_blocks_portal(t, &quads);
    fn cut_tree(
        node: &mut IrCollision,
        xform: &dyn Fn([f32; 3]) -> [f32; 3],
        blocks: &dyn Fn([[f32; 3]; 3]) -> bool,
    ) -> usize {
        let mut cut = 0usize;
        node.primitives.retain(|prim| {
            if prim.kind.to_ascii_lowercase() != "triangle"
                || prim.vertex_indices.len() != 3 {
                return true;
            }
            let mut t = [[0.0f32; 3]; 3];
            for (k, &vi) in prim.vertex_indices.iter().enumerate() {
                match node.vertices.get(vi as usize) {
                    Some(p) => t[k] = xform(*p),
                    None => return true,
                }
            }
            if blocks(t) { cut += 1; false } else { true }
        });
        for child in &mut node.children {
            cut += cut_tree(child, xform, blocks);
        }
        cut
    }
    let mut total_cut = 0usize;
    for entity in &mut conv.entities {
        let Some(asset) = &mut entity.export_asset else { continue };
        if asset.collision.is_none() { continue; }
        let pos = entity.position.unwrap_or([0.0; 3]);
        let rot = entity.rotation_quat.unwrap_or([0.0, 0.0, 0.0, 1.0]);
        let xform = |p: [f32; 3]| {
            let r = quat_rotate(rot, p);
            [pos[0] + r[0], pos[1] + r[1], pos[2] + r[2]]
        };
        let cut = cut_tree(asset.collision.as_mut().unwrap(), &xform,
                           &tri_blocks_portal);
        if cut > 0 {
            total_cut += cut;
            // Recompute flat collision so .col/budget agree with
            // the embedded COL3 written from the tree.
            let (sa, metrics) = crate::convert14::collision::convert_collision(
                asset.collision.as_ref().unwrap(),
                crate::convert14::collision::CollisionOptions::default());
            entity.collision = Some(sa);
            entity.collision_metrics = Some(metrics);
        }
    }
    total_cut
}

/// _v15 portal guard for DERIVED collision + visual glass
/// (Bent: garage openings portal 0-3, plane y=-1 z 0..4.68,
/// are door-less passages — not glass — and must be truly
/// empty/passable; audit _v14 found them already empty, this
/// closes the gap that cut_portal_blocking_collision only cut
/// source YBN while derived collision (KeptGlassPanel) and
/// the YBN supplement never knew portals). Marks, per entity
/// before part splitting, in MLO frame:
/// - KeptGlassPanel triangles intersecting a door-less
///   portal's shrunk rect -> `drop_derived_collision`
///   (derived + supplement both skip marked triangles;
///   floor nz > 0.5 is never marked).
/// - Glass-class visual triangles intersecting the same
///   rect -> `drop_visual`, unless this entity is attached
///   to a portal (door entity: portal 4 bg_doormain glass
///   stays visual, still no panel collision by verdict).
/// Portals WITH attached entities are not guarded (portal 5
/// glass partition x=-13.83 keeps collision). Returns
/// (portal_derived_cut, portal_glass_visual_dropped,
/// kept_glass_panel remaining).
pub(crate) fn mark_portal_guard(
    asset: &mut IrAsset,
    position: [f32; 3],
    rotation_quat: [f32; 4],
    quads: &[PortalQuad],
    door_attached_entity: bool,
) -> (usize, usize, usize) {
    if quads.is_empty() {
        // Still count kept glass panels for the manifest.
        let mut kept = 0usize;
        for s in select_submeshes(asset, &DffOptions::default()) {
            for tri in s.indices.chunks_exact(3) {
                if collision_triangle_verdict(asset, s, [tri[0], tri[1], tri[2]])
                    == CollisionTriVerdict::KeptGlassPanel {
                    kept += 1;
                }
            }
        }
        return (0, 0, kept);
    }
    let selected: Vec<usize> = {
        let refs = select_submeshes(asset, &DffOptions::default());
        asset.submeshes.iter().enumerate()
            .filter(|(_, s)| refs.iter().any(|r| std::ptr::eq(*r, *s)))
            .map(|(i, _)| i).collect()
    };
    let (mut derived_cut, mut glass_dropped, mut kept_panel) = (0usize, 0usize, 0usize);
    // Collect marks first (verdict needs &asset).
    let mut marks: Vec<(usize, usize, bool)> = Vec::new(); // (sub, tri, visual)
    for &si in &selected {
        let s = &asset.submeshes[si];
        let glass_class = s.material_index
            .and_then(|i| asset.materials.get(i))
            .map(|m| sa_material_class(asset, m) == SaMatClass::Glass)
            .unwrap_or(false);
        for (ti, tri) in s.indices.chunks_exact(3).enumerate() {
            if tri.iter().any(|&i| i as usize >= s.positions.len()) { continue; }
            let verdict = collision_triangle_verdict(
                asset, s, [tri[0], tri[1], tri[2]]);
            if verdict != CollisionTriVerdict::KeptGlassPanel && !glass_class {
                continue;
            }
            let mut t = [[0.0f32; 3]; 3];
            for (k, &vi) in tri.iter().enumerate() {
                let r = quat_rotate(rotation_quat, s.positions[vi as usize]);
                t[k] = [position[0] + r[0], position[1] + r[1], position[2] + r[2]];
            }
            if tri_blocks_portal(t, quads) {
                if verdict == CollisionTriVerdict::KeptGlassPanel {
                    marks.push((si, ti, false));
                    derived_cut += 1;
                }
                if glass_class && !door_attached_entity {
                    marks.push((si, ti, true));
                    glass_dropped += 1;
                } else if verdict == CollisionTriVerdict::KeptGlassPanel
                    && door_attached_entity {
                    kept_panel += 1;
                }
            } else if verdict == CollisionTriVerdict::KeptGlassPanel {
                kept_panel += 1;
            }
        }
    }
    for (si, ti, visual) in marks {
        let s = &mut asset.submeshes[si];
        s.ensure_tri_marks();
        if visual {
            s.drop_visual[ti] = true;
        } else {
            s.drop_derived_collision[ti] = true;
        }
    }
    (derived_cut, glass_dropped, kept_panel)
}

/// _v15 isolated prop-top derived-collision filter (Bent
/// gambar6 Room5: no vertical collision without visual in
/// the corridor; candidate = front-row chair seats, 128
/// horizontal triangles z 5.03..5.23 whose backrests carry
/// no collision, so the seat slab reads as an invisible
/// wall/step). Connected components (shared quantized
/// vertices) of upward KeptStructural triangles per entity;
/// a component is marked `drop_derived_collision` only when
/// ALL hold: area < 0.6 m2, footprint <= 1.1 x 1.1 m, z
/// thickness < 0.65 m, and raised > 0.2 m above the nearest
/// floor band below it (z bins holding >= 1.0 m2 of upward
/// area in this entity). Floors/stairs/ramps/carlift are
/// large or long components and stay; visual is untouched.
/// Returns (components dropped, triangles, area m2, examples).
pub(crate) fn mark_prop_top_derived(
    asset: &mut IrAsset,
) -> (usize, usize, f32, Vec<String>) {
    struct Rec {
        submesh: usize,
        tri: usize,
        pts: [[f32; 3]; 3],
        area: f32,
        centroid_z: f32,
    }
    let selected: Vec<usize> = {
        let refs = select_submeshes(asset, &DffOptions::default());
        asset.submeshes.iter().enumerate()
            .filter(|(_, s)| refs.iter().any(|r| std::ptr::eq(*r, *s)))
            .map(|(i, _)| i).collect()
    };
    let mut recs: Vec<Rec> = Vec::new();
    for &si in &selected {
        let s = &asset.submeshes[si];
        for (ti, tri) in s.indices.chunks_exact(3).enumerate() {
            if tri.iter().any(|&i| i as usize >= s.positions.len()) { continue; }
            if crate::convert14::ir::IrSubmesh::tri_marked(
                &s.drop_derived_collision, ti) {
                continue;
            }
            if collision_triangle_verdict(asset, s, [tri[0], tri[1], tri[2]])
                != CollisionTriVerdict::KeptStructural {
                continue; // upward floor/tread/ramp/prop-top only
            }
            let pts = [s.positions[tri[0] as usize],
                       s.positions[tri[1] as usize],
                       s.positions[tri[2] as usize]];
            let u = [pts[1][0]-pts[0][0], pts[1][1]-pts[0][1], pts[1][2]-pts[0][2]];
            let v = [pts[2][0]-pts[0][0], pts[2][1]-pts[0][1], pts[2][2]-pts[0][2]];
            let n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
            let area = (n[0]*n[0] + n[1]*n[1] + n[2]*n[2]).sqrt() / 2.0;
            recs.push(Rec {
                submesh: si, tri: ti, pts, area,
                centroid_z: (pts[0][2] + pts[1][2] + pts[2][2]) / 3.0,
            });
        }
    }
    if recs.is_empty() {
        return (0, 0, 0.0, Vec::new());
    }
    // Floor bands: 0.1 m z bins with >= 1.0 m2 upward area.
    let mut band_area: BTreeMap<i32, f32> = BTreeMap::new();
    for r in &recs {
        *band_area.entry((r.centroid_z * 10.0).round() as i32).or_default() += r.area;
    }
    let bands: Vec<f32> = band_area.iter()
        .filter(|(_, a)| **a >= 1.0)
        .map(|(z, _)| *z as f32 / 10.0).collect();
    if bands.is_empty() {
        return (0, 0, 0.0, Vec::new());
    }
    // Components via shared quantized (0.5 mm) vertices.
    let quant = |p: [f32; 3]| [(p[0] * 2000.0).round() as i32,
                               (p[1] * 2000.0).round() as i32,
                               (p[2] * 2000.0).round() as i32];
    let mut parent: Vec<usize> = (0..recs.len()).collect();
    fn find(parent: &mut [usize], mut x: usize) -> usize {
        while parent[x] != x {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        x
    }
    let mut by_vertex: std::collections::HashMap<[i32; 3], usize> = Default::default();
    for (ri, r) in recs.iter().enumerate() {
        for p in &r.pts {
            match by_vertex.get(&quant(*p)) {
                Some(&other) => {
                    let (a, b) = (find(&mut parent, ri), find(&mut parent, other));
                    if a != b { parent[a] = b; }
                }
                None => { by_vertex.insert(quant(*p), ri); }
            }
        }
    }
    let mut components: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for ri in 0..recs.len() {
        let root = find(&mut parent, ri);
        components.entry(root).or_default().push(ri);
    }
    let (mut dropped_comps, mut dropped_tris, mut dropped_area) = (0usize, 0usize, 0.0f32);
    let mut examples: Vec<String> = Vec::new();
    let mut to_mark: Vec<(usize, usize)> = Vec::new();
    for comp in components.values() {
        let area: f32 = comp.iter().map(|&ri| recs[ri].area).sum();
        if area >= 0.6 { continue; }
        let mut mn = [f32::INFINITY; 3];
        let mut mx = [f32::NEG_INFINITY; 3];
        for &ri in comp {
            for p in &recs[ri].pts {
                for k in 0..3 {
                    mn[k] = mn[k].min(p[k]);
                    mx[k] = mx[k].max(p[k]);
                }
            }
        }
        if mx[0] - mn[0] > 1.1 || mx[1] - mn[1] > 1.1 { continue; }
        if mx[2] - mn[2] >= 0.65 { continue; }
        // Raised > 0.2 m above nearest floor band at/below it.
        let Some(band) = bands.iter().copied()
            .filter(|z| *z <= mn[2] + 0.05)
            .max_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal))
        else { continue };
        if mn[2] - band <= 0.2 { continue; }
        dropped_comps += 1;
        dropped_tris += comp.len();
        dropped_area += area;
        if examples.len() < 8 {
            examples.push(format!(
                "area={area:.2}m2 tris={} bounds=({:.2},{:.2},{:.2})..({:.2},{:.2},{:.2}) band_z={band:.1}",
                comp.len(), mn[0], mn[1], mn[2], mx[0], mx[1], mx[2]));
        }
        for &ri in comp {
            to_mark.push((recs[ri].submesh, recs[ri].tri));
        }
    }
    for (si, ti) in to_mark {
        let s = &mut asset.submeshes[si];
        s.ensure_tri_marks();
        s.drop_derived_collision[ti] = true;
    }
    (dropped_comps, dropped_tris, dropped_area, examples)
}

pub fn analyze_interior(path: &str, opts: &InteriorExportOptions)
    -> Result<LoadedInterior, Diagnostic>
{
    if path.trim().is_empty() {
        return Err(Diagnostic::new("invalid_input", "MLO path is empty"));
    }
    let loaded = load_mlo_path(path)?;
    let mut report = loaded.interiors.into_iter().next().ok_or_else(|| Diagnostic::new(
        "mlo_none_found", "no MLO archetype in path; nothing to convert"))?;
    let exterior_scan = if opts.include_exterior_ymap {
        let exclude: BTreeSet<String> = opts.exclude_exterior_archetypes.iter()
            .map(|s| s.trim().to_ascii_lowercase())
            .filter(|s| !s.is_empty()).collect();
        Some(scan_exterior_placements(Path::new(path), &report.archetype, &exclude))
    } else { None };
    let extra_names: BTreeSet<String> = exterior_scan.as_ref().map(|scan| {
        scan.placements.iter().map(|p| p.0.clone())
            .chain(scan.unplaced_stems.iter().cloned()).collect()
    }).unwrap_or_default();
    let mut scanned = scan_entity_assets(
        Path::new(path), &report.archetype, &extra_names);
    let mut diags = std::mem::take(&mut scanned.diagnostics);
    // Phase 18: binary YTYP entities carry archetype HASHES only.
    // Resolve names by joaat equality against scanned asset/bounds
    // stems (proven cross-check rule); unresolved stays hash/None.
    {
        // File stems (entity + exterior, names only) plus scanned
        // asset keys (internal XML drawable names).
        let mut stems: Vec<String> = scanned.stems.clone();
        stems.extend(scanned.assets.keys().cloned());
        stems.extend(scanned.bounds.keys().cloned());
        stems.sort(); stems.dedup();
        let resolve = |hash: u32| stems.iter()
            .find(|stem| crate::gta5::rsc7bin::joaat(stem) == hash).cloned();
        if report.archetype.name.starts_with("hash_") {
            if let Some(name) = report.archetype.name_hash.and_then(resolve) {
                diags.push(Diagnostic::new("interior_name_resolved_by_hash",
                    format!("interior name '{}' resolved by joaat equality with scanned stem", name)));
                report.archetype.name = name;
            }
        }
        let mut resolved = 0usize;
        for entity in &mut report.archetype.entities {
            if entity.archetype_name.is_none() {
                if let Some(name) = entity.archetype_hash.and_then(resolve) {
                    entity.archetype_name = Some(name);
                    resolved += 1;
                }
            }
        }
        if resolved > 0 {
            diags.push(Diagnostic::new("interior_entities_resolved_by_hash",
                format!("{resolved} entity archetype names resolved by joaat equality with scanned YDR stems")));
        }
    }
    associate_binary_collision(
        &report.archetype, &mut scanned.assets, &scanned.bounds, &mut diags);
    let assets = scanned.assets;
    let asset_count = assets.len();
    // Exterior placements with scaled export assets, in the
    // MLO-local frame. Collision: name-declared YBN if the scan
    // attached one, else the exporter's derived-geometry COL3.
    let mut exterior: Vec<ExteriorPlacement> = Vec::new();
    if let Some(scan) = &exterior_scan {
        diags.extend(scan.diagnostics.iter().cloned());
        let build = |stem: &str, ymap: Option<String>,
                     pos: Option<[f32; 3]>, rot: Option<[f32; 4]>,
                     sxy: f32, sz: f32| {
            let sxy = if sxy.is_finite() && sxy > 0.0 { sxy } else { 1.0 };
            let sz = if sz.is_finite() && sz > 0.0 { sz } else { 1.0 };
            let effective = [opts.scale * sxy, opts.scale * sxy, opts.scale * sz];
            let export_asset = assets.get(stem)
                .map(|a| super::scaled_split_asset(a, effective).0);
            let (vertex_count, triangle_count) = export_asset.as_ref()
                .map(|a| {
                    let sel = select_submeshes(a, &DffOptions::default());
                    (sel.iter().map(|s| s.positions.len()).sum(),
                     sel.iter().map(|s| s.indices.len() / 3).sum())
                }).unwrap_or((0, 0));
            ExteriorPlacement {
                archetype_name: stem.to_string(),
                ymap_file: ymap,
                position: pos.map(|p| [p[0] * opts.scale, p[1] * opts.scale, p[2] * opts.scale]),
                rotation_quat: rot,
                effective_scale: effective,
                texture_names: export_asset.as_ref()
                    .map(|a| used_diffuse_names(a)).unwrap_or_default(),
                vertex_count, triangle_count, export_asset,
            }
        };
        for (stem, ymap, pos, rot, sxy, sz) in &scan.placements {
            let (rel, rel_rot) = relative_transform(
                scan.mlo_position, scan.mlo_rotation, *pos, *rot);
            exterior.push(build(stem, Some(ymap.clone()),
                Some(rel), Some(rel_rot), *sxy, *sz));
        }
        for stem in &scan.unplaced_stems {
            exterior.push(build(stem, None, None, None, 1.0, 1.0));
        }
    }
    let mut conversion = convert_interior(
        &report.archetype, &report.reconstructed, &assets, &opts.interior());
    let portal_cut = cut_portal_blocking_collision(&mut conversion);
    conversion.diagnostics.push(Diagnostic::new(
        "collision_portal_cut",
        format!("portal-opening collision cut: {portal_cut} vertical source-collision triangles intersecting declared portal openings removed (0 = source YBN does not close any portal)")));
    conversion.diagnostics.append(&mut diags);
    conversion.diagnostics.extend(loaded.diagnostics);
    Ok(LoadedInterior { conversion, source_path: path.to_string(), asset_count, exterior })
}

// ------------------------------------------------------------ writing

fn fingerprint(path: &Path) -> (Option<u64>, Option<i64>) {
    match std::fs::metadata(path) {
        Ok(m) => (Some(m.len()), m.modified().ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)),
        Err(_) => (None, None),
    }
}

/// Same Phase 8 semantics as convert14 folder export: no silent
/// overwrite; confirmed overwrite is fingerprint-checked and atomic
/// (temp file + rename in the same folder).
fn write_text_file(dir: &Path, name: &str, content: &[u8],
                   overwrite: Option<(Option<u64>, Option<i64>)>) -> ExportedFile {
    use std::io::Write;
    let path = dir.join(name);
    let mk = |status: &str, bytes: usize, diags: Vec<Diagnostic>| {
        let (size, modified) = fingerprint(&path);
        ExportedFile { file_name: name.to_string(), status: status.into(),
            path: Some(path.to_string_lossy().to_string()), bytes,
            existing_size: size, existing_modified_ms: modified, diagnostics: diags }
    };
    match overwrite {
        None => match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => match f.write_all(content) {
                Ok(()) => mk("written", content.len(), Vec::new()),
                Err(e) => mk("blocked", 0, vec![Diagnostic::new("export_write_failed", e.to_string())]),
            },
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => mk("conflict", 0,
                vec![Diagnostic::new("export_conflict",
                    "file exists; explicit overwrite confirmation required")]),
            Err(e) => mk("blocked", 0, vec![Diagnostic::new("export_write_failed", e.to_string())]),
        },
        Some((size, modified)) => {
            if fingerprint(&path) != (size, modified) {
                return mk("conflict", 0, vec![Diagnostic::new("export_conflict_changed",
                    "existing file changed since confirmation; re-confirm")]);
            }
            let tmp = dir.join(format!(".{name}.tmp-{}", std::process::id()));
            let result = std::fs::write(&tmp, content)
                .and_then(|()| std::fs::rename(&tmp, &path));
            match result {
                Ok(()) => mk("written", content.len(), Vec::new()),
                Err(e) => { let _ = std::fs::remove_file(&tmp);
                    mk("blocked", 0, vec![Diagnostic::new("export_write_failed", e.to_string())]) }
            }
        }
    }
}

fn guard_folder(folder: &str) -> Result<PathBuf, Diagnostic> {
    if folder.trim().is_empty() {
        return Err(Diagnostic::new("invalid_input", "export folder is empty"));
    }
    let dir = PathBuf::from(folder);
    // Phase 17: judge BEFORE creating anything. Lexical segment check
    // (both separators, trailing dots/spaces stripped as Windows does)
    // plus canonical nearest-existing-ancestor check, so a symlink/
    // junction into production is refused without creating folders
    // inside the production tree.
    let lexical_bad = folder.split(['/', '\\']).any(|part|
        part.trim_end_matches(['.', ' ']).eq_ignore_ascii_case("SERVER_SAMP_CEF"));
    let mut ancestor: &std::path::Path = &dir;
    let resolved_bad = loop {
        if ancestor.exists() {
            break std::fs::canonicalize(ancestor).map(|c| c.components().any(|comp|
                comp.as_os_str().to_string_lossy().trim_end_matches(['.', ' '])
                    .eq_ignore_ascii_case("SERVER_SAMP_CEF"))).unwrap_or(false);
        }
        match ancestor.parent() { Some(p) => ancestor = p, None => break false }
    };
    if lexical_bad || resolved_bad {
        return Err(Diagnostic::new("export_dir_production",
            "export folder is inside SERVER_SAMP_CEF (production); refused"));
    }
    std::fs::create_dir_all(&dir).map_err(|e| Diagnostic::new(
        "export_dir_invalid", format!("cannot create {}: {e}", dir.display())))?;
    let canonical = dir.canonicalize().map_err(|e| Diagnostic::new(
        "export_dir_invalid", format!("cannot resolve {}: {e}", dir.display())))?;
    if canonical.components().any(|c|
        c.as_os_str().to_string_lossy().eq_ignore_ascii_case("SERVER_SAMP_CEF")) {
        return Err(Diagnostic::new("export_dir_production",
            "export folder is inside SERVER_SAMP_CEF (production); refused"));
    }
    Ok(canonical)
}

// ------------------------------------------------------------ export

/// One exported DFF/TXD model part of an entity. A model whose
/// merged geometry exceeds the single-geometry DFF vertex cap
/// (65_536) is split into several parts (`<base>_part1`, ...),
/// each with its own negative newid and CreateObject at the same
/// entity transform. Single-part models keep the plain basename.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestPart {
    pub part_index: usize,
    pub model_basename: String,
    pub new_model_id: i32,
    pub dff: String,
    pub txd: String,
    pub col: Option<String>,
    pub vertices: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestEntry {
    pub entity_index: usize,
    pub archetype_name: Option<String>,
    pub room_index: Option<usize>,
    pub is_door: bool,
    pub status: String,
    pub model_basename: Option<String>,
    pub new_model_id: Option<i32>,
    pub dff: Option<String>,
    pub txd: Option<String>,
    pub col: Option<String>,
    pub pawn_handle: Option<String>,
    /// All model parts for this entity (legacy fields above mirror
    /// part 0). Empty when the entity was not exported.
    pub parts: Vec<ManifestPart>,
    pub position: Option<[f32; 3]>,
    pub rotation_quat: Option<[f32; 4]>,
    pub effective_scale: [f32; 3],
    /// False = model exported without placement (resource YDR no
    /// YMAP places); Pawn registers it but creates no object.
    pub placed: bool,
    /// "interior" or the source YMAP file / "unplaced_model".
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InteriorExportResult {
    pub source: String,
    pub folder: String,
    pub interior_name: String,
    pub overall_status: String,
    /// Sanitised model name version actually applied to exported
    /// basenames (`{archetype}_v{version}`), None = plain names.
    pub model_version: Option<String>,
    pub files: Vec<ExportedFile>,
    pub manifest: Vec<ManifestEntry>,
    pub round_trip: RoundTripReport,
    pub round_trip_ok: bool,
    pub pawn_file: Option<String>,
    pub cancelled: bool,
    pub diagnostics: Vec<Diagnostic>,
}

/// Quaternion (x,y,z,w) -> SA Euler degrees (rx, ry, rz), ZYX order.
pub fn quat_to_euler_deg(q: [f32; 4]) -> [f32; 3] {
    let [x, y, z, w] = q;
    let len = (x * x + y * y + z * z + w * w).sqrt();
    if !len.is_finite() || len < 1e-6 { return [0.0, 0.0, 0.0]; }
    let (x, y, z, w) = (x / len, y / len, z / len, w / len);
    let roll = (2.0 * (w * x + y * z)).atan2(1.0 - 2.0 * (x * x + y * y));
    let pitch = (2.0 * (w * y - z * x)).clamp(-1.0, 1.0).asin();
    let yaw = (2.0 * (w * z + x * y)).atan2(1.0 - 2.0 * (y * y + z * z));
    [roll.to_degrees(), pitch.to_degrees(), yaw.to_degrees()]
}


/// Conservative per-part vertex cap for DL interior exports.
/// The format cap is DFF_MAX_VERTICES (u16 indices), but the
/// largest bengkel model the DL validator has actually accepted
/// in-game is room3 at 46_644 vertices (2027-01-01); room1 part1
/// at 65_500 vertices was rejected (its oversized BinMesh split
/// is chunked in the DFF writer, but no accepted evidence exists
/// anywhere near the u16 cap). Parts therefore stay below the
/// largest accepted model until in-game evidence raises it.
pub(crate) const DL_PART_MAX_VERTICES: usize = 46_644;

/// Per-material triangle cap per part: exactly the largest
/// per-material triangle count the DL validator has accepted
/// (room3's biggest material, 6_826). Room1 part1/part2 were
/// rejected Error(44014) with one material at 16_364 / 8_206
/// triangles despite BinMesh split chunking and part sizes below
/// room3 on every other metric (2027-01-01 _v3 evidence).
pub(crate) const DL_MATERIAL_MAX_TRIANGLES: usize = 6_826;

/// Model basename cap for DL exports. Evidence (bengkel _v4,
/// 2027-01-01): every accepted model basename was <= 23 chars
/// (`int_noyagarage_room3_v4`), while ALL rejected room1 parts in
/// every version were 29 chars (`int_noyagarage_room1_v4_part1`,
/// frame node name identical) — including the small part3
/// (16_704 verts / 7_922 tris / 5 materials, inside every other
/// accepted envelope). SA model names are 24-char fields (IMG
/// entry names), so basenames are capped at 24, preserving a
/// `_part{n}` suffix when present.
pub(crate) const DL_MODEL_NAME_MAX: usize = 24;

pub(crate) fn cap_model_basename(name: &str) -> String {
    if name.len() <= DL_MODEL_NAME_MAX {
        return name.to_string();
    }
    if let Some(pos) = name.rfind("_part") {
        let suffix = &name[pos..];
        if suffix.len() < DL_MODEL_NAME_MAX {
            let head = &name[..DL_MODEL_NAME_MAX - suffix.len()];
            return format!("{head}{suffix}");
        }
    }
    // Deterministic hash suffix keeps truncated names unique.
    let mut hash: u32 = 0x811c_9dc5;
    for b in name.bytes() {
        hash ^= b as u32;
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{}_{:04x}", &name[..DL_MODEL_NAME_MAX - 5], hash & 0xffff)
}

/// Short traceable stem for small/diagnostic parts: first
/// letter of each `_` segment plus its digits
/// (`int_noyagarage_room1_v5` -> `i_n_r1_v5`), so the submesh
/// range suffix fits the 24-char model-name cap.
fn small_part_stem(base: &str) -> String {
    base.split('_').filter(|seg| !seg.is_empty()).map(|seg| {
        let mut out = String::new();
        out.push(seg.chars().next().unwrap());
        out.extend(seg.chars().filter(|c| c.is_ascii_digit()));
        out
    }).collect::<Vec<_>>().join("_")
}

/// Split one submesh so every piece fits the EMITTED budgets:
/// a double-sided open sheet (_v12: opaque sheets included)
/// writes an offset reversed copy, so its source side gets
/// half the vertex/triangle caps. A closed submesh cut into
/// pieces becomes open pieces, so pieces are re-checked and
/// re-split once at half caps when needed.
fn split_piece_budgeted(
    asset: &IrAsset, sub: &IrSubmesh, vert_cap: usize, tri_cap: usize,
) -> Vec<IrSubmesh> {
    let double = effective_vertices(asset, sub) > sub.positions.len();
    let (sv, st) = if double {
        ((vert_cap / 2).max(3), (tri_cap / 2).max(1))
    } else {
        (vert_cap, tri_cap)
    };
    // _v13 per-face copy vertices: emitted = positions + 3/tris,
    // up to ~4x source, so halving once is not enough — keep
    // re-splitting over-budget pieces at shrinking source caps.
    let mut out = split_submesh_capped(sub, sv, st);
    for _ in 0..6 {
        if out.iter().all(|piece| effective_vertices(asset, piece) <= vert_cap
            && emitted_triangles(asset, piece) <= tri_cap) { break; }
        let mut next = Vec::new();
        for piece in out {
            if effective_vertices(asset, &piece) > vert_cap
                || emitted_triangles(asset, &piece) > tri_cap
            {
                let pv = (piece.positions.len() / 2).max(3);
                let pt = (piece.indices.len() / 6).max(1);
                next.extend(split_submesh_capped(&piece, pv, pt));
            } else {
                next.push(piece);
            }
        }
        out = next;
    }
    out
}

/// Small-parts split (also the diagnostic bisection split):
/// sequential (contiguous) packing of
/// selected submeshes under a small EMITTED vertex cap (offset
/// back-face copies included, _v12), each part named
/// `{stem}_s{first:02}_{last:02}` with the selected-submesh index
/// range, so an in-game validator rejection maps back to an exact
/// submesh range. Per-material emitted triangle cap still
/// applies inside each piece. Returns (basename, asset, first, last).
pub(crate) fn split_asset_bisect(
    asset: &IrAsset, base: &str, max_vertices: usize,
) -> Vec<(String, IrAsset, usize, usize)> {
    let selected = select_submeshes(asset, &DffOptions::default());
    // _v14 shell localization (Bent gambar1 Room5 + gambar2
    // tembok tak terlihat; audit COL bersih, dugaan part shell
    // besar sesekali tak ter-render): the asset carrying real
    // source collision (the MLO shell) splits at half cap, so
    // wall parts are smaller and more localized. _v15: the
    // YBN is localized per part (nearest + margin), no longer
    // duplicated whole into every part.
    let cap = if asset.collision.is_some() && max_vertices > 3_000 {
        3_000
    } else {
        max_vertices.max(3)
    };
    let mut bins: Vec<(usize, usize, usize, Vec<IrSubmesh>)> = Vec::new();
    for (idx, sub) in selected.iter().enumerate() {
        let pieces = split_piece_budgeted(asset, sub, cap, DL_MATERIAL_MAX_TRIANGLES);
        // _v14 facade grouping: when a whole submesh fits in one
        // fresh part but not in the current bin's remainder,
        // start a new bin instead of straddling the boundary —
        // panel triangles stay in one part whenever the cap
        // allows (OFFICE facade panel was split across parts).
        let group_verts: usize = pieces.iter()
            .map(|p| effective_vertices(asset, p)).sum();
        if group_verts <= cap {
            if let Some((used, _, _, _)) = bins.last() {
                if *used > 0 && *used + group_verts > cap {
                    bins.push((0, idx, idx, Vec::new()));
                }
            }
        }
        for piece in pieces {
            let verts = effective_vertices(asset, &piece);
            match bins.last_mut() {
                Some((used, _, last, bin)) if *used + verts <= cap => {
                    *used += verts;
                    *last = idx;
                    bin.push(piece);
                }
                _ => bins.push((verts, idx, idx, vec![piece])),
            }
        }
    }
    bins.retain(|(_, _, _, bin)| !bin.is_empty());
    // Full base when it fits with the `_s{first}_{last}` range
    // suffix (<= 24 chars, incl. possible b/c letter), else the
    // abbreviated stem — abbreviations alone collide across
    // archetypes (bg_doormain/second/third all -> b_d_v6).
    let stem = if base.len() + 9 <= DL_MODEL_NAME_MAX {
        base.to_string()
    } else {
        small_part_stem(base)
    };
    let mut range_counts: Vec<((usize, usize), usize)> = Vec::new();
    let mut parts: Vec<(String, IrAsset, usize, usize)> =
        bins.into_iter().map(|(_, first, last, mut submeshes)| {
        // One oversized submesh can yield several bins with the
        // same range; suffix b/c/... keeps basenames unique.
        let count = match range_counts.iter_mut().find(|(r, _)| *r == (first, last)) {
            Some((_, c)) => { *c += 1; *c }
            None => { range_counts.push(((first, last), 0)); 0 }
        };
        let suffix = if count == 0 { String::new() }
            else { ((b'a' + count as u8) as char).to_string() };
        let basename = cap_model_basename(&format!("{stem}_s{first:02}_{last:02}{suffix}"));
        let lod = submeshes.first().map(|s| s.lod.clone()).unwrap_or_else(|| "High".into());
        for sub in &mut submeshes {
            sub.lod = lod.clone();
        }
        let mut part = asset.clone();
        part.name = Some(basename.clone());
        part.submeshes = submeshes;
        (basename, part, first, last)
        }).collect();
    // _v15: source collision localized per part (shell YBN
    // no longer duplicated whole into every part).
    {
        let mut refs: Vec<&mut IrAsset> =
            parts.iter_mut().map(|p| &mut p.1).collect();
        localize_part_collision(&mut refs);
    }
    parts
}

/// Count triangle primitives in an asset's collision tree.
pub(crate) fn collision_triangle_count(asset: &IrAsset) -> usize {
    fn count(node: &IrCollision) -> usize {
        node.primitives.iter()
            .filter(|p| p.kind.to_ascii_lowercase() == "triangle"
                && p.vertex_indices.len() == 3)
            .count()
            + node.children.iter().map(count).sum::<usize>()
    }
    asset.collision.as_ref().map(count).unwrap_or(0)
}

/// _v15 shell COL localization (audit _v14: full YBN 557
/// faces embedded in EVERY one of 30 shell parts = 18,287
/// COL faces for 2,134 unique — a candidate engine-side
/// invisible wall: every part object at the same transform
/// carried the whole perimeter). Each source-collision
/// triangle now goes only to the spatially nearest part
/// (centroid to part visual AABB), plus neighbour parts
/// whose AABB is within 0.25 m (seam overlap margin), so the
/// union across parts at the shared transform is identical
/// and the total drops drastically. The derived supplement
/// in the DFF writer already only uses the part's own
/// submeshes. Non-triangle primitives (spheres/boxes) are
/// kept in every part (few, and their extent is not a
/// triangle centroid). A part left with no collision
/// primitives at all drops its collision tree so the writer
/// falls back to derived/minimal COL3 instead of an empty
/// COL. Single-part models are unchanged.
fn localize_part_collision(parts: &mut [&mut IrAsset]) {
    if parts.len() < 2 {
        return;
    }
    let Some(source) = parts[0].collision.clone() else { return };
    if parts.iter().any(|a| a.collision.is_none()) {
        return; // mixed carriers: leave as-is, do not guess
    }
    // Part visual bounds.
    let bounds: Vec<Option<([f32; 3], [f32; 3])>> = parts.iter().map(|a| {
        let mut mn = [f32::INFINITY; 3];
        let mut mx = [f32::NEG_INFINITY; 3];
        let mut any = false;
        for s in &a.submeshes {
            for p in &s.positions {
                if p.iter().all(|c| c.is_finite()) {
                    any = true;
                    for k in 0..3 {
                        mn[k] = mn[k].min(p[k]);
                        mx[k] = mx[k].max(p[k]);
                    }
                }
            }
        }
        any.then_some((mn, mx))
    }).collect();
    if bounds.iter().any(|b| b.is_none()) {
        return;
    }
    // Triangle centroids in deterministic traversal order.
    fn collect(node: &IrCollision, out: &mut Vec<Option<[f32; 3]>>) {
        for prim in &node.primitives {
            if prim.kind.to_ascii_lowercase() == "triangle"
                && prim.vertex_indices.len() == 3 {
                let mut cen = [0.0f32; 3];
                let mut ok = true;
                for &vi in &prim.vertex_indices {
                    match node.vertices.get(vi as usize) {
                        Some(p) => for k in 0..3 { cen[k] += p[k] / 3.0; },
                        None => ok = false,
                    }
                }
                out.push(ok.then_some(cen));
            }
        }
        for child in &node.children {
            collect(child, out);
        }
    }
    let mut centroids: Vec<Option<[f32; 3]>> = Vec::new();
    collect(&source, &mut centroids);
    if centroids.is_empty() {
        return;
    }
    let aabb_dist = |cen: [f32; 3], mn: [f32; 3], mx: [f32; 3]| -> f32 {
        let mut d2 = 0.0f32;
        for k in 0..3 {
            let d = if cen[k] < mn[k] { mn[k] - cen[k] }
                else if cen[k] > mx[k] { cen[k] - mx[k] } else { 0.0 };
            d2 += d * d;
        }
        d2.sqrt()
    };
    // Assignment: nearest part + neighbours within margin.
    let mut keep: Vec<std::collections::HashSet<usize>> =
        vec![Default::default(); parts.len()];
    for (ti, cen) in centroids.iter().enumerate() {
        let Some(cen) = cen else {
            // Unresolvable triangle: keep everywhere (never
            // silently lose perimeter).
            for set in &mut keep { set.insert(ti); }
            continue;
        };
        let dists: Vec<f32> = bounds.iter()
            .map(|b| { let (mn, mx) = b.unwrap(); aabb_dist(*cen, mn, mx) })
            .collect();
        let nearest = dists.iter().enumerate()
            .min_by(|a, b| a.1.partial_cmp(b.1)
                .unwrap_or(std::cmp::Ordering::Equal))
            .map(|(i, _)| i).unwrap_or(0);
        keep[nearest].insert(ti);
        for (pi, d) in dists.iter().enumerate() {
            if *d <= 0.25 {
                keep[pi].insert(ti);
            }
        }
    }
    fn prune(
        node: &mut IrCollision,
        keep: &std::collections::HashSet<usize>,
        counter: &mut usize,
    ) -> usize {
        let mut remaining = 0usize;
        node.primitives.retain(|prim| {
            if prim.kind.to_ascii_lowercase() == "triangle"
                && prim.vertex_indices.len() == 3 {
                let ti = *counter;
                *counter += 1;
                if keep.contains(&ti) {
                    remaining += 1;
                    true
                } else {
                    false
                }
            } else {
                remaining += 1;
                true
            }
        });
        for child in &mut node.children {
            remaining += prune(child, keep, counter);
        }
        remaining
    }
    for (pi, asset) in parts.iter_mut().enumerate() {
        let mut tree = source.clone();
        let mut counter = 0usize;
        let remaining = prune(&mut tree, &keep[pi], &mut counter);
        asset.collision = if remaining > 0 { Some(tree) } else { None };
    }
}

/// Split an entity asset into DFF-sized part assets. SA-MP DL
/// accepts single-geometry DFFs only and one geometry holds at
/// most DFF_MAX_VERTICES vertices (u16 indices); interior
/// parts use the stricter DL_PART_MAX_VERTICES (exactly the
/// largest accepted model), so a model
/// whose selected submeshes total more than that becomes several
/// part models. Pieces are grouped by material (first-occurrence
/// order) and first-fit packed; a single oversized submesh is
/// split by triangles via [`split_submesh`]. Each part asset
/// carries the full material/texture set (TXD written per part)
/// and the source collision, so embedded COL3 stays correct at
/// the shared entity transform. Models within the cap return one
/// part with the plain basename and the asset unchanged.
pub(crate) fn split_asset_into_dff_parts(asset: &IrAsset, base: &str) -> Vec<(String, IrAsset)> {
    let selected = select_submeshes(asset, &DffOptions::default());
    // Budget emitted vertices (double-sided offset copies
    // included), not source vertices.
    let total: usize = selected.iter().map(|s| effective_vertices(asset, s)).sum();
    let mut material_tris: Vec<(Option<usize>, usize)> = Vec::new();
    for sub in &selected {
        // Emitted triangles (back-face copies included) against
        // the per-material DL cap, not source triangles.
        let tris = emitted_triangles(asset, sub);
        match material_tris.iter_mut().find(|(m, _)| *m == sub.material_index) {
            Some((_, t)) => *t += tris,
            None => material_tris.push((sub.material_index, tris)),
        }
    }
    if total <= DL_PART_MAX_VERTICES
        && material_tris.iter().all(|(_, t)| *t <= DL_MATERIAL_MAX_TRIANGLES)
    {
        return vec![(base.to_string(), asset.clone())];
    }
    let mut pieces: Vec<IrSubmesh> = Vec::new();
    for sub in &selected {
        pieces.extend(split_piece_budgeted(
            asset, sub, DL_PART_MAX_VERTICES, DL_MATERIAL_MAX_TRIANGLES));
    }
    // Group by material identity, first-occurrence order, stable
    // within a material.
    let mut material_order: Vec<Option<usize>> = Vec::new();
    for piece in &pieces {
        if !material_order.contains(&piece.material_index) {
            material_order.push(piece.material_index);
        }
    }
    pieces.sort_by_key(|piece| {
        material_order.iter().position(|m| *m == piece.material_index).unwrap_or(usize::MAX)
    });
    // First-fit packing into bins under both caps: part vertices
    // and per-material triangles (same-material pieces must not
    // recombine past DL_MATERIAL_MAX_TRIANGLES in one part).
    let mut bins: Vec<(usize, Vec<(Option<usize>, usize)>, Vec<IrSubmesh>)> = Vec::new();
    for piece in pieces {
        let verts = effective_vertices(asset, &piece);
        let tris = emitted_triangles(asset, &piece);
        let fits = |used: &usize, mats: &Vec<(Option<usize>, usize)>| {
            *used + verts <= DL_PART_MAX_VERTICES
                && mats
                    .iter()
                    .find(|(m, _)| *m == piece.material_index)
                    .map(|(_, t)| *t + tris <= DL_MATERIAL_MAX_TRIANGLES)
                    .unwrap_or(true)
        };
        match bins.iter_mut().find(|(used, mats, _)| fits(used, mats)) {
            Some((used, mats, bin)) => {
                *used += verts;
                match mats.iter_mut().find(|(m, _)| *m == piece.material_index) {
                    Some((_, t)) => *t += tris,
                    None => mats.push((piece.material_index, tris)),
                }
                bin.push(piece);
            }
            None => bins.push((verts, vec![(piece.material_index, tris)], vec![piece])),
        }
    }
    let mut parts: Vec<(String, IrAsset)> = bins.into_iter()
        .enumerate()
        .map(|(i, (_, _, mut submeshes))| {
            let basename = cap_model_basename(&format!("{base}_part{}", i + 1));
            // Normalise LOD so write_dff exports every packed piece
            // instead of re-selecting a single LOD bucket.
            let lod = submeshes.first().map(|s| s.lod.clone()).unwrap_or_else(|| "High".into());
            for sub in &mut submeshes {
                sub.lod = lod.clone();
            }
            let mut part = asset.clone();
            part.name = Some(basename.clone());
            part.submeshes = submeshes;
            (basename, part)
        })
        .collect();
    // _v15: source collision localized per part.
    {
        let mut refs: Vec<&mut IrAsset> =
            parts.iter_mut().map(|p| &mut p.1).collect();
        localize_part_collision(&mut refs);
    }
    parts
}

pub(crate) fn pawn_source(conv: &InteriorConversion, manifest: &[ManifestEntry],
               opts: &InteriorExportOptions) -> String {
    let mut models: Vec<&ManifestPart> = Vec::new();
    for m in manifest {
        for part in &m.parts {
            if !models.iter().any(|x| x.model_basename == part.model_basename) {
                models.push(part);
            }
        }
    }
    let mut s = String::new();
    s.push_str(&format!(
"// Interior hasil konversi Phase 16: {} (sumber MLO GTA V)\n\
// File TERPISAH hasil generate — bukan ekspor Pawn Mapping Studio.\n\
// API SA-MP 0.3.DL terverifikasi dari paket resmi: AddSimpleModel\n\
// dengan newid NEGATIF, file .dff/.txd di folder models server,\n\
// collision tertanam COL3 di dalam DFF. Room/portal GTA V tidak\n\
// punya padanan engine SA: objek statis + metadata editor saja.\n\
#include <a_samp>\n\n\
public OnFilterScriptInit()\n{{\n", conv.interior_name));
    for part in &models {
        let base = &part.model_basename;
        s.push_str(&format!(
            "    AddSimpleModel(-1, {}, {}, \"{base}.dff\", \"{base}.txd\");\n",
            opts.base_model_id, part.new_model_id));
    }
    // One CreateObject per model part, all at the entity transform
    // (parts of an oversized model share the placement).
    for m in manifest.iter().filter(|m| !m.parts.is_empty() && !m.placed) {
        s.push_str(&format!(
            "    // {}: model terdaftar, tanpa penempatan (tidak ada YMAP yang menempatkannya)\n",
            m.archetype_name.as_deref().unwrap_or("model")));
    }
    for m in manifest.iter().filter(|m| !m.parts.is_empty() && m.placed) {
        let p = m.position.unwrap_or([0.0; 3]);
        let e = quat_to_euler_deg(m.rotation_quat.unwrap_or([0.0, 0.0, 0.0, 1.0]));
        for part in &m.parts {
            s.push_str(&format!(
                "    CreateObject({}, {:.4}, {:.4}, {:.4}, {:.4}, {:.4}, {:.4}, 300.0); // entity {} room {:?}{} part {}\n",
                part.new_model_id,
                opts.origin[0] + p[0], opts.origin[1] + p[1], opts.origin[2] + p[2],
                e[0], e[1], e[2], m.entity_index, m.room_index,
                if m.is_door { " door(metadata)" } else { "" },
                part.part_index + 1));
        }
    }
    s.push_str(&format!(
        "    return 1;\n}}\n\npublic OnPlayerCommandText(playerid, cmdtext[])\n{{\n    if (!strcmp(cmdtext, \"/bengkel\", true))\n    {{\n        SetPlayerPos(playerid, {:.4}, {:.4}, {:.4});\n        SetPlayerFacingAngle(playerid, 0.0);\n        SetCameraBehindPlayer(playerid);\n        SendClientMessage(playerid, 0xFFFFFFFF, \"Bengkel interior {}: {} objek.\");\n        return 1;\n    }}\n    return 0;\n}}\n",
        opts.origin[0], opts.origin[1] - 8.0, opts.origin[2] + 1.5,
        conv.interior_name, manifest.iter().filter(|m| m.placed).map(|m| m.parts.len()).sum::<usize>()));
    s
}

pub fn export_interior(path: &str, folder: &str, opts: &InteriorExportOptions,
                       cancel: &AtomicBool)
    -> Result<InteriorExportResult, Diagnostic>
{
    let dir = guard_folder(folder)?;
    let loaded = analyze_interior(path, opts)?;
    let conv = &loaded.conversion;
    let model_version = opts.sanitized_model_version();
    let overwrite_of = |name: &str| opts.overwrite.iter()
        .find(|o| o.file_name == name)
        .map(|o| (o.existing_size, o.existing_modified_ms));

    // Dedup models by archetype + effective scale. Each model is
    // one or more DFF parts (oversized merged geometry splits at
    // the single-geometry vertex cap), each part with its own
    // basename + negative newid.
    let mut model_keys: BTreeMap<String, Vec<ManifestPart>> = BTreeMap::new();
    let mut next_id = if opts.first_new_id < 0 { opts.first_new_id } else { -2001 };
    let mut files: Vec<ExportedFile> = Vec::new();
    let mut manifest: Vec<ManifestEntry> = Vec::new();
    let mut round_trip = RoundTripReport::default();
    let mut cancelled = false;
    let mut result_diagnostics = conv.diagnostics.clone();

    // Unified work list: interior entities first (unchanged
    // order/newids), then exterior YMAP placements + unplaced
    // models when include_exterior_ymap is set.
    struct WorkItem {
        entity_index: usize,
        archetype_name: Option<String>,
        room_index: Option<usize>,
        is_door: bool,
        status: String,
        asset: Option<IrAsset>,
        triangle_count: usize,
        vertex_count: usize,
        has_collision: bool,
        position: Option<[f32; 3]>,
        rotation_quat: Option<[f32; 4]>,
        effective_scale: [f32; 3],
        placed: bool,
        source: String,
        skip_status: Option<String>,
    }
    let mut work: Vec<WorkItem> = conv.entities.iter().map(|entity| WorkItem {
        entity_index: entity.entity_index,
        archetype_name: entity.archetype_name.clone(),
        room_index: entity.room_index,
        is_door: entity.is_door,
        status: format!("{:?}", entity.status),
        asset: entity.export_asset.clone(),
        triangle_count: entity.triangle_count,
        vertex_count: entity.vertex_count,
        has_collision: entity.collision.is_some(),
        position: entity.position,
        rotation_quat: entity.rotation_quat,
        effective_scale: entity.effective_scale,
        placed: true,
        source: "interior".into(),
        skip_status: (!opts.room_selected(entity.room_index))
            .then(|| "SkippedRoomNotSelected".to_string()),
    }).collect();
    for (i, ext) in loaded.exterior.iter().enumerate() {
        work.push(WorkItem {
            entity_index: conv.entities.len() + i,
            archetype_name: Some(ext.archetype_name.clone()),
            room_index: None,
            is_door: false,
            status: if ext.ymap_file.is_some() {
                "ExteriorYmapPlacement".into()
            } else {
                "ExportedNoPlacement".into()
            },
            asset: ext.export_asset.clone(),
            triangle_count: ext.triangle_count,
            vertex_count: ext.vertex_count,
            has_collision: ext.export_asset.as_ref()
                .map(|a| a.collision.is_some()).unwrap_or(false),
            position: ext.position,
            rotation_quat: ext.rotation_quat,
            effective_scale: ext.effective_scale,
            placed: ext.ymap_file.is_some(),
            source: ext.ymap_file.clone()
                .unwrap_or_else(|| "unplaced_model".into()),
            skip_status: None,
        });
    }

    // _v15 portal guard quads: door-less portals only.
    let guard_quads = portal_quads(&conv.portals, true);
    let door_attached: BTreeSet<usize> = conv.portals.iter()
        .flat_map(|p| p.attached_entity_indices.iter()
            .filter(|i| **i >= 0).map(|i| *i as usize))
        .collect();

    for entity in &work {
        let mut entry = ManifestEntry {
            entity_index: entity.entity_index,
            archetype_name: entity.archetype_name.clone(),
            room_index: entity.room_index, is_door: entity.is_door,
            status: entity.status.clone(),
            model_basename: None, new_model_id: None,
            dff: None, txd: None, col: None, pawn_handle: None,
            parts: Vec::new(),
            position: entity.position, rotation_quat: entity.rotation_quat,
            effective_scale: entity.effective_scale,
            placed: entity.placed,
            source: entity.source.clone(),
        };
        if let Some(skip) = &entity.skip_status {
            entry.status = skip.clone();
            manifest.push(entry);
            continue;
        }
        let Some(asset) = &entity.asset else {
            manifest.push(entry); // BLOCKED, not fabricated
            continue;
        };
        if entity.triangle_count == 0 {
            entry.status = "BlockedNoGeometry".into();
            manifest.push(entry);
            continue;
        }
        if cancel.load(Ordering::SeqCst) {
            cancelled = true;
            entry.status = "Cancelled".into();
            manifest.push(entry);
            continue;
        }
        // _v15 per-entity marks before part splitting:
        // portal guard (derived + visual glass), antiparallel
        // sheet-pair copy suppression, isolated prop-top
        // derived filter. Marks travel through
        // split_submesh_capped into each part; the dedup key
        // includes a mark hash so placement-specific portal
        // marks never silently share another placement's model.
        let mut marked_asset = asset.clone();
        let (portal_derived_cut, portal_glass_dropped, kept_glass_panel) =
            match entity.position {
                Some(pos) => mark_portal_guard(
                    &mut marked_asset, pos,
                    entity.rotation_quat.unwrap_or([0.0, 0.0, 0.0, 1.0]),
                    &guard_quads,
                    door_attached.contains(&entity.entity_index)),
                None => mark_portal_guard(
                    &mut marked_asset, [0.0; 3], [0.0, 0.0, 0.0, 1.0],
                    &[], false),
            };
        let (sheet_pairs, sheet_marked) =
            mark_antiparallel_sheet_pairs(&mut marked_asset);
        let (prop_top_comps, prop_top_tris, prop_top_area, prop_top_examples) =
            mark_prop_top_derived(&mut marked_asset);
        let asset = &marked_asset;
        let mark_hash = {
            let mut h: u64 = 0xcbf2_9ce4_8422_2325;
            for s in &marked_asset.submeshes {
                for marks in [&s.suppress_backface_copy, &s.drop_visual,
                              &s.drop_derived_collision] {
                    for m in marks {
                        h ^= *m as u64 + 1;
                        h = h.wrapping_mul(0x0000_0100_0000_01b3);
                    }
                    h ^= 0xff;
                    h = h.wrapping_mul(0x0000_0100_0000_01b3);
                }
            }
            h
        };
        let key = format!("{}|{:?}|{mark_hash:016x}",
            entity.archetype_name.as_deref().unwrap_or("entity").to_ascii_lowercase(),
            entity.effective_scale);
        let parts = match model_keys.get(&key) {
            Some(v) => v.clone(),
            None => {
                // Version suffix applied exactly once, here where
                // the model base is formed: parts then become
                // `{archetype}_v{version}_part{n}` via
                // split_asset_into_dff_parts, and deduped duplicate
                // entities share this basename through model_keys.
                let base = super::sanitize(
                    entity.archetype_name.as_deref().unwrap_or("interior_entity"));
                let base = match &model_version {
                    Some(version) => format!("{base}_v{version}"),
                    None => base,
                };
                let base = cap_model_basename(&base);
                let taken = |name: &str, keys: &BTreeMap<String, Vec<ManifestPart>>| {
                    keys.values().flatten().any(|part| part.model_basename == name)
                };
                let base = if taken(&base, &model_keys) {
                    format!("{base}_{}", entity.entity_index)
                } else { base };
                // _v15 manifest diagnostics (per exported model).
                result_diagnostics.push(Diagnostic::new(
                    "portal_derived_cut",
                    format!("model {base} entity {} {:?}: portal_derived_cut={portal_derived_cut} (KeptGlassPanel triangles intersecting door-less portal openings dropped from derived collision + supplement; floor never cut)",
                        entity.entity_index, entity.archetype_name)));
                result_diagnostics.push(Diagnostic::new(
                    "portal_glass_visual_dropped",
                    format!("model {base} entity {} {:?}: portal_glass_visual_dropped={portal_glass_dropped} (glass visual crossing door-less portal openings not emitted; door-entity glass kept)",
                        entity.entity_index, entity.archetype_name)));
                result_diagnostics.push(Diagnostic::new(
                    "kept_glass_panel",
                    format!("model {base} entity {} {:?}: kept_glass_panel={kept_glass_panel} (large glass partition/window triangles keeping derived collision after portal guard)",
                        entity.entity_index, entity.archetype_name)));
                if sheet_marked > 0 {
                    result_diagnostics.push(Diagnostic::new(
                        "antiparallel_copy_suppressed",
                        format!("model {base} entity {} {:?}: {sheet_pairs} antiparallel sheet pair(s), {sheet_marked} triangles marked suppress_backface_copy (front face only; offset copy would cover partner sheet)",
                            entity.entity_index, entity.archetype_name)));
                }
                if prop_top_comps > 0 {
                    result_diagnostics.push(Diagnostic::new(
                        "prop_top_derived_dropped",
                        format!("model {base} entity {} {:?}: {prop_top_comps} isolated prop-top component(s), {prop_top_tris} triangles, {prop_top_area:.2} m2 dropped from derived collision only (visual kept): {}",
                            entity.entity_index, entity.archetype_name,
                            prop_top_examples.join("; "))));
                }
                let bisect = opts.diagnostic_bisect_archetype.as_deref()
                    .filter(|name| entity.archetype_name.as_deref()
                        .map(|a| a.eq_ignore_ascii_case(name)).unwrap_or(false))
                    .and(opts.diagnostic_bisect_max_vertices);
                // Small-parts mode applies to every entity; a
                // named diagnostic bisection overrides its cap.
                let small_parts = bisect.map(|cap| (cap, true))
                    .or_else(|| opts.part_max_vertices.map(|cap| (cap, false)));
                let part_assets: Vec<(String, IrAsset)> = match small_parts {
                    Some((cap, diagnostic)) => {
                        let parts = split_asset_bisect(asset, &base, cap);
                        result_diagnostics.push(Diagnostic::new(
                            if diagnostic { "interior_diagnostic_bisect" }
                            else { "interior_small_parts" },
                            format!("model {base}: {} into {} sequential submesh-range parts (cap {cap} vertices): {}",
                                if diagnostic { "diagnostic bisection" } else { "small-parts split" },
                                parts.len(),
                                parts.iter().map(|(b, _, f, l)| format!("{b}=submeshes {f}..{l}"))
                                    .collect::<Vec<_>>().join(", "))));
                        parts.into_iter().map(|(b, a, _, _)| (b, a)).collect()
                    }
                    None => split_asset_into_dff_parts(asset, &base),
                };
                // _v15 COL localization evidence.
                let source_col_tris = collision_triangle_count(asset);
                if source_col_tris > 0 && part_assets.len() > 1 {
                    let localized: usize = part_assets.iter()
                        .map(|(_, a)| collision_triangle_count(a)).sum();
                    result_diagnostics.push(Diagnostic::new(
                        "collision_localized_per_part",
                        format!("model {base}: source collision {source_col_tris} triangles x {} parts = {} before localization, {localized} after (nearest part + 0.25 m neighbour margin; union perimeter unchanged)",
                            part_assets.len(),
                            source_col_tris * part_assets.len())));
                }
                if part_assets.len() > 1 && small_parts.is_none() {
                    result_diagnostics.push(Diagnostic::new(
                        "interior_model_split_parts",
                        format!("model {base}: merged geometry {} vertices exceeds DL part cap {DL_PART_MAX_VERTICES}; split into {} part models ({}), each single-geometry with its own newid, CreateObject at the same transform",
                            entity.vertex_count, part_assets.len(),
                            part_assets.iter().map(|(b, _)| b.as_str()).collect::<Vec<_>>().join(", "))));
                }
                let folder_opts = FolderExportOptions {
                    dff: DffOptions { lod: None, untextured_missing_diffuse: true },
                    overwrite: opts.overwrite.iter()
                        .map(|o| (o.file_name.clone(), o.existing_size, o.existing_modified_ms))
                        .collect(),
                    ..Default::default()
                };
                let mut parts: Vec<ManifestPart> = Vec::new();
                for (part_index, (part_base, part_asset)) in part_assets.iter().enumerate() {
                    // Guard against a part basename colliding with an
                    // already-exported model (e.g. a real archetype
                    // literally named "<base>_part1").
                    let part_base = if taken(part_base, &model_keys)
                        || parts.iter().any(|part| &part.model_basename == part_base) {
                        cap_model_basename(&format!("{part_base}_{}", entity.entity_index))
                    } else { part_base.clone() };
                    // Emitted vertices (back-face copies incl.).
                    let vertices = select_submeshes(part_asset, &DffOptions::default())
                        .iter().map(|s| effective_vertices(part_asset, s)).sum();
                    let (mut written, proof) =
                        export_asset_to_folder(part_asset, &dir, &part_base, &folder_opts)?;
                    files.append(&mut written);
                    round_trip.dff_geometries += proof.dff_geometries;
                    round_trip.dff_vertices += proof.dff_vertices;
                    round_trip.dff_triangles += proof.dff_triangles;
                    round_trip.dff_materials += proof.dff_materials;
                    round_trip.dff_texture_names.extend(proof.dff_texture_names);
                    round_trip.txd_textures += proof.txd_textures;
                    round_trip.txd_decoded += proof.txd_decoded;
                    round_trip.col_models += proof.col_models;
                    round_trip.col_body_status.extend(proof.col_body_status);
                    round_trip.col_vertices += proof.col_vertices;
                    round_trip.col_faces += proof.col_faces;
                    round_trip.col_spheres += proof.col_spheres;
                    round_trip.col_boxes += proof.col_boxes;
                    round_trip.diagnostics.extend(proof.diagnostics);
                    parts.push(ManifestPart {
                        part_index,
                        dff: format!("{part_base}.dff"),
                        txd: format!("{part_base}.txd"),
                        col: entity.has_collision.then(|| format!("{part_base}.col")),
                        model_basename: part_base,
                        new_model_id: next_id,
                        vertices,
                    });
                    next_id -= 1;
                }
                model_keys.insert(key, parts.clone());
                parts
            }
        };
        if let Some(first) = parts.first() {
            entry.model_basename = Some(first.model_basename.clone());
            entry.new_model_id = Some(first.new_model_id);
            entry.dff = Some(first.dff.clone());
            entry.txd = Some(first.txd.clone());
            entry.col = first.col.clone();
            entry.pawn_handle = Some(parts.iter()
                .map(|part| format!("CreateObject({}, ...)", part.new_model_id))
                .collect::<Vec<_>>().join("; "));
        }
        entry.parts = parts;
        manifest.push(entry);
    }

    let stem = super::sanitize(&conv.interior_name);
    // CRC32 of every written model file (DL cache checksum), so
    // a "bad checksum" client deletion can be traced to the
    // exact file and the server copy verified against export.
    let mut file_crc32: BTreeMap<String, String> = BTreeMap::new();
    for f in &files {
        if f.status == "written"
            && (f.file_name.ends_with(".dff") || f.file_name.ends_with(".txd")
                || f.file_name.ends_with(".col"))
        {
            if let Ok(bytes) = std::fs::read(dir.join(&f.file_name)) {
                file_crc32.insert(
                    f.file_name.clone(),
                    format!("0x{:08x}", crc32_ieee(&bytes)),
                );
            }
        }
    }
    // Manifest + compatibility report (JSON) — source->output mapping.
    let manifest_json = serde_json::json!({
        "phase": 16, "interior": conv.interior_name, "source": path,
        "overallStatus": format!("{:?}", conv.overall_status),
        "modelVersion": model_version,
        "partMaxVertices": opts.part_max_vertices,
        "includeExteriorYmap": opts.include_exterior_ymap,
        "excludeExteriorArchetypes": opts.exclude_exterior_archetypes,
        "rooms": conv.rooms, "portals": conv.portals, "doors": conv.doors,
        "budget": conv.budget, "compatibility": conv.compatibility,
        "txdGroups": conv.txd_groups, "entries": manifest,
        "fileCrc32": file_crc32,
        "diagnostics": result_diagnostics,
        "note": "rooms=editor groups, portals=editor metadata; SA has no MLO system",
    });
    files.push(write_text_file(&dir, &format!("{stem}_manifest.json"),
        serde_json::to_string_pretty(&manifest_json).unwrap_or_default().as_bytes(),
        overwrite_of(&format!("{stem}_manifest.json"))));
    let mut compat_md = format!("# Compatibility interior {}\n\nStatus keseluruhan: {:?}\n\n| Properti | Status | Strategi | Alasan |\n|---|---|---|---|\n",
        conv.interior_name, conv.overall_status);
    for p in &conv.compatibility {
        compat_md.push_str(&format!("| {} | {:?} | {} | {} |\n",
            p.property, p.status, p.strategy, p.reason.replace('|', "/")));
    }
    files.push(write_text_file(&dir, &format!("{stem}_compatibility.md"),
        compat_md.as_bytes(), overwrite_of(&format!("{stem}_compatibility.md"))));

    let mut pawn_file = None;
    if opts.write_pawn && !cancelled {
        let name = format!("{stem}_interior.pwn");
        let f = write_text_file(&dir, &name,
            pawn_source(conv, &manifest, opts).as_bytes(), overwrite_of(&name));
        if f.status == "written" { pawn_file = Some(name); }
        files.push(f);
    }
    files.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    let round_trip_ok = round_trip.dff_triangles > 0
        && !round_trip.diagnostics.iter().any(|d| d.code.contains("_failed"));
    Ok(InteriorExportResult {
        source: path.to_string(), folder: dir.to_string_lossy().to_string(),
        interior_name: conv.interior_name.clone(),
        overall_status: format!("{:?}", conv.overall_status),
        model_version,
        files, manifest, round_trip, round_trip_ok, pawn_file, cancelled,
        diagnostics: result_diagnostics,
    })
}

// ------------------------------------------------------------ batch

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InteriorBatchItem {
    pub source: String,
    /// "converted" | "failed" | "cancelled"
    pub status: String,
    pub interior_name: Option<String>,
    pub overall_status: Option<String>,
    pub files_written: usize,
    pub files_conflict: usize,
    pub files_blocked: usize,
    pub round_trip_ok: bool,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InteriorBatchResult {
    pub items: Vec<InteriorBatchItem>,
    pub converted: usize,
    pub failed: usize,
    pub cancelled: usize,
    pub elapsed_ms: u64,
}

/// Per-interior isolated subfolder; one failure never touches
/// others; cancel checked before each item. Retry = call again with
/// only failed sources (UI button does exactly that).
pub fn batch_export_interior(paths: &[String], folder: &str,
                             opts: &InteriorExportOptions, cancel: &AtomicBool)
    -> Result<InteriorBatchResult, Diagnostic>
{
    if paths.len() > 100 {
        return Err(Diagnostic::new("batch_too_large", "interior batch cap 100"));
    }
    let base = guard_folder(folder)?;
    let started = Instant::now();
    let mut items = Vec::new();
    for path in paths {
        if cancel.load(Ordering::SeqCst) {
            items.push(InteriorBatchItem {
                source: path.clone(), status: "cancelled".into(),
                interior_name: None, overall_status: None,
                files_written: 0, files_conflict: 0, files_blocked: 0,
                round_trip_ok: false,
                diagnostics: vec![Diagnostic::new("batch_cancelled",
                    "cancelled before item started; nothing written")],
            });
            continue;
        }
        let stem = Path::new(path).file_stem()
            .map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "interior".into());
        let item_dir = base.join(super::sanitize(&stem));
        let item = match export_interior(path, &item_dir.to_string_lossy(), opts, cancel) {
            Ok(r) => {
                let count = |st: &str| r.files.iter().filter(|f| f.status == st).count();
                InteriorBatchItem {
                    source: path.clone(),
                    status: if count("written") > 0 { "converted".into() } else { "failed".into() },
                    interior_name: Some(r.interior_name),
                    overall_status: Some(r.overall_status),
                    files_written: count("written"), files_conflict: count("conflict"),
                    files_blocked: count("blocked"), round_trip_ok: r.round_trip_ok,
                    diagnostics: r.diagnostics,
                }
            }
            Err(d) => InteriorBatchItem {
                source: path.clone(), status: "failed".into(),
                interior_name: None, overall_status: None,
                files_written: 0, files_conflict: 0, files_blocked: 0,
                round_trip_ok: false, diagnostics: vec![d],
            },
        };
        items.push(item);
    }
    Ok(InteriorBatchResult {
        converted: items.iter().filter(|i| i.status == "converted").count(),
        failed: items.iter().filter(|i| i.status == "failed").count(),
        cancelled: items.iter().filter(|i| i.status == "cancelled").count(),
        items, elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

// ------------------------------------------------------------ benchmark

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InteriorBenchmarkRow {
    pub rooms: usize,
    pub entities: usize,
    pub convert_ms: f64,
    pub export_ms: f64,
    pub total_ms: f64,
    pub objects: usize,
    pub vertices: usize,
    pub triangles: usize,
    pub collision_faces: usize,
    pub output_bytes: usize,
    pub failures: usize,
}

fn synthetic_interior(rooms: usize, entities: usize)
    -> (MloArchetype, BTreeMap<String, IrAsset>)
{
    use crate::convert14::ir::*;
    let positions = vec![[-1.0, -1.0, 0.0], [1.0, -1.0, 0.0], [1.0, 1.0, 0.0], [-1.0, 1.0, 0.0],
                         [-1.0, -1.0, 2.0], [1.0, -1.0, 2.0], [1.0, 1.0, 2.0], [-1.0, 1.0, 2.0]];
    let asset = IrAsset {
        name: Some("bench_prop".into()),
        submeshes: vec![IrSubmesh {
            material_index: Some(0), source_shader_index: Some(0), lod: "High".into(),
            normals: vec![[0.0, 0.0, 1.0]; 8], tangents: Vec::new(),
            uvs: vec![[0.0, 0.0]; 8], colors: Vec::new(),
            bounds: IrBounds::from_positions(&positions), positions,
            indices: vec![0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1,
                          1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0],
            status: BTreeMap::new(),
            suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
            drop_derived_collision: Vec::new(),
        }],
        materials: vec![IrMaterial {
            name: "mat".into(), shader_file: None, base_color: None,
            diffuse_texture: Some("bench_tex".into()), texture_slots: BTreeMap::new(),
            alpha: None, blend: "opaque".into(), flags: Vec::new(),
            unsupported_props: Vec::new(), status: BTreeMap::new(),
        }],
        textures: vec![IrTexture {
            name: "bench_tex".into(), width: Some(4), height: Some(4),
            source_format: Some("DXT1".into()), mip_levels: Some(1),
            has_alpha: Some(false), rgba8: Some(vec![200u8; 64]),
            pixel_status: PropStatus::Converted, provenance: "synthetic".into(),
        }],
        collision: Some(IrCollision {
            node_type: "BoundBox".into(),
            vertices: vec![[-1.0, -1.0, 0.0], [1.0, -1.0, 0.0], [1.0, 1.0, 0.0], [-1.0, 1.0, 0.0]],
            primitives: vec![
                IrCollisionPrimitive { kind: "Triangle".into(), vertex_indices: vec![0, 1, 2],
                    radius: None, material_index: Some(0), room_id: None },
                IrCollisionPrimitive { kind: "Triangle".into(), vertex_indices: vec![0, 2, 3],
                    radius: None, material_index: Some(0), room_id: None },
            ],
            bounds: IrBounds { min: Some([-1.0, -1.0, 0.0]), max: Some([1.0, 1.0, 2.0]),
                sphere_center: None, sphere_radius: None },
            children: Vec::new(), status: PropStatus::Native,
        }),
        entities: Vec::new(), interior: InteriorExtension::default(),
        bounds: IrBounds::default(), provenance: Provenance::file("synthetic", 0),
        diagnostics: Vec::new(),
    };
    let per_room = entities.div_ceil(rooms.max(1));
    let arch = MloArchetype {
        name: format!("bench_interior_{rooms}r_{entities}e"), name_hash: None,
        texture_dictionary: None, texture_dictionary_hash: None,
        drawable_dictionary: None, drawable_dictionary_hash: None,
        physics_dictionary: None, physics_dictionary_hash: None,
        asset_name: None, asset_name_hash: None,
        bb_min: None, bb_max: None, bs_centre: None, bs_radius: None,
        mlo_flags: None,
        rooms: (0..rooms).map(|r| MloRoom {
            index: r, name: Some(format!("room_{r}")),
            bb_min: Some([0.0, 0.0, 0.0]), bb_max: Some([10.0, 10.0, 3.0]),
            blend: None, timecycle_name: None, secondary_timecycle_name: None,
            flags: None, portal_count: None, floor_id: Some(0),
            exterior_visibility_depth: None,
            attached_objects: (r * per_room..((r + 1) * per_room).min(entities))
                .map(|i| i as i64).collect(),
        }).collect(),
        portals: (0..rooms.saturating_sub(1)).map(|p| MloPortal {
            index: p, room_from: Some(p as i64), room_to: Some(p as i64 + 1),
            flags: None, mirror_priority: None, opacity: None, audio_occlusion: None,
            corners: vec![[5.0, -0.5, 0.0], [5.0, 0.5, 0.0], [5.0, 0.5, 2.2], [5.0, -0.5, 2.2]],
            attached_objects: Vec::new(),
        }).collect(),
        entities: (0..entities).map(|i| MloEntity {
            index: i, entity_type: "CEntityDef".into(),
            archetype_hash: None, archetype_name: Some("bench_prop".into()),
            position: Some([(i % 50) as f32, (i / 50) as f32, 0.0]),
            rotation: Some([0.0, 0.0, 0.0, 1.0]),
            scale_xy: Some(1.0), scale_z: Some(1.0),
            parent_index: Some(-1), guid: Some(i as u64), lod_dist: Some(50.0),
            room_index: Some((i / per_room).min(rooms - 1)), portal_index: None,
            door: None,
        }).collect(),
        entity_sets: Vec::new(), timecycle_modifiers: Vec::new(),
        provenance: Provenance::file("synthetic.ytyp.xml", 0), diagnostics: Vec::new(),
    };
    (arch, BTreeMap::from([("bench_prop".into(), asset)]))
}

/// Synthetic benchmark: rooms 1/5/10/25 x entities 100/500/1000
/// (paired rows). Convert + export bytes in memory, nothing written.
pub fn benchmark() -> Vec<InteriorBenchmarkRow> {
    [(1usize, 100usize), (5, 500), (10, 1000), (25, 1000)].iter()
        .map(|&(rooms, entities)| {
            let (arch, assets) = synthetic_interior(rooms, entities);
            let rec = crate::gta5::mlo::reconstruct(&arch);
            let t0 = Instant::now();
            let conv = convert_interior(&arch, &rec, &assets, &InteriorOptions::default());
            let convert_ms = t0.elapsed().as_secs_f64() * 1000.0;
            let t1 = Instant::now();
            let (mut output_bytes, mut failures) = (0usize, 0usize);
            // Export each unique model once (dedup like pipeline).
            if let Some(first) = conv.entities.first() {
                match super::export_entity(first) {
                    Ok((dff, col)) => output_bytes += dff.len() + col.map(|c| c.len()).unwrap_or(0),
                    Err(_) => failures += 1,
                }
            }
            let export_ms = t1.elapsed().as_secs_f64() * 1000.0;
            InteriorBenchmarkRow {
                rooms, entities, convert_ms, export_ms,
                total_ms: convert_ms + export_ms,
                objects: conv.budget.object_count,
                vertices: conv.budget.total_vertices,
                triangles: conv.budget.total_triangles,
                collision_faces: conv.budget.collision_faces,
                output_bytes, failures,
            }
        }).collect()
}

#[cfg(test)]
mod guard_tests {
    use super::{guard_folder, relative_transform};

    #[test]
    fn exterior_relative_transform_identity_and_yaw() {
        // Identity MLO: placement is a plain translation.
        let (rel, rot) = relative_transform(
            [364.091, -1105.72, 28.4644], [0.0, 0.0, 0.0, 1.0],
            [359.96, -1105.99, 37.12], [0.0, 0.0, 0.0, 1.0]);
        assert!((rel[0] + 4.13).abs() < 0.01, "{rel:?}");
        assert!((rel[2] - 8.66).abs() < 0.01, "{rel:?}");
        assert_eq!(rot, [0.0, 0.0, 0.0, 1.0]);
        // MLO yawed +90 deg about Z: a placement 10 m east of the
        // MLO in world space is 10 m south in MLO-local space,
        // and its identity world rotation becomes -90 deg local.
        let s = std::f32::consts::FRAC_1_SQRT_2;
        let (rel, rot) = relative_transform(
            [0.0, 0.0, 0.0], [0.0, 0.0, s, s],
            [10.0, 0.0, 0.0], [0.0, 0.0, 0.0, 1.0]);
        assert!(rel[0].abs() < 1e-4 && (rel[1] + 10.0).abs() < 1e-4, "{rel:?}");
        assert!((rot[2] + s).abs() < 1e-6 && (rot[3] - s).abs() < 1e-6, "{rot:?}");
    }
    #[test]
    fn production_folder_refused_before_creation() {
        let base = std::env::temp_dir().join(format!("p17-guard-{}", std::process::id()));
        let prod = base.join("SERVER_SAMP_CEF").join("nested").join("export");
        assert!(guard_folder(&prod.to_string_lossy()).is_err());
        assert!(!base.join("SERVER_SAMP_CEF").exists(), "guard must not create inside production");
        let traversal = base.join("x").join("..").join("SERVER_SAMP_CEF");
        assert!(guard_folder(&traversal.to_string_lossy()).is_err());
        let ok = base.join("safe-export");
        assert!(guard_folder(&ok.to_string_lossy()).is_ok());
        let _ = std::fs::remove_dir_all(&base);
    }
}
