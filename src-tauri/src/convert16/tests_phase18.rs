//! Phase 18 final stage harness (ignored, env-gated, read-only
//! sources): bengkel MLO binary -> convert16 IR -> DFF/TXD/COL +
//! manifest + Pawn export with round-trip, corpus decode scan with
//! SHA-256 before/after, and decode benchmark. Evidence JSON is
//! written only to PHASE18_EVIDENCE_DIR; export only to
//! PHASE18_EXPORT_DIR. Nothing here runs in the default suite.

use super::pipeline::{analyze_interior, export_interior, InteriorExportOptions};
use crate::assets::convert::sha256_hex;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Instant;

fn env_dir(key: &str) -> Option<PathBuf> {
    std::env::var(key).ok().filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn sorted_files(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for e in entries.flatten() {
            if e.path().is_file() { out.push(e.path()); }
        }
    }
    out.sort();
    out
}

fn sha_map(dir: &Path) -> BTreeMap<String, String> {
    sorted_files(dir).iter().map(|p| {
        let name = p.file_name().unwrap().to_string_lossy().to_string();
        let sha = std::fs::read(p).map(|b| sha256_hex(&b)).unwrap_or_default();
        (name, sha)
    }).collect()
}

/// E2E: PHASE18_BENGKEL_DIR=<stream dir> PHASE18_EXPORT_DIR=<out>
/// PHASE18_EVIDENCE_DIR=<evidence>. Asserts the proven bengkel
/// counts, exports, and re-reads written files (round-trip report
/// comes from the export pipeline itself).
#[test]
#[ignore]
fn phase18_bengkel_e2e_export() {
    let (Some(src), Some(out), Some(evidence)) = (
        env_dir("PHASE18_BENGKEL_DIR"),
        env_dir("PHASE18_EXPORT_DIR"),
        env_dir("PHASE18_EVIDENCE_DIR"),
    ) else {
        panic!("set PHASE18_BENGKEL_DIR, PHASE18_EXPORT_DIR, PHASE18_EVIDENCE_DIR");
    };
    let sha_before = sha_map(&src);
    let opts = InteriorExportOptions {
        first_new_id: -2010, // clear of p14test -2001 / p16test -2002
        // DL client caches models by file name: versioned names
        // force a fresh download instead of the stale cache.
        // _v8: small parts for EVERY entity (cap 6000 verts),
        // Bent's decision 2027-01-01 after all 22 _v5 room1
        // bisection parts + every other model were accepted
        // in-game (chatlog clean): many small models rather than
        // few large ones. Model-name cap 24 stays (29-char names
        // were the proven Error(44014) cause).
        // _v8 (2027-01-01): SA material classes, packed Colour0
        // prelit, missing-pixel grey, derived-geometry collision.
        // _v8 (2027-01-02, Bent: "masih banyak yang belum masuk
        // texture dan models nya, masukkan semuanya"): exterior
        // YMAP placements of resource models + unplaced models
        // included.
        // _v9 (2027-01-02, Bent _v8 video: exterior neon
        // orange/pink/yellow planes, interior still washed
        // out): per-submesh Colour0 modes (packed AO curve
        // 104*sqrt(G/51) floor 40 cap 168; saturated blend
        // mask -> neutral 104), missing-diffuse materials
        // always grey 128 + modulate, emissive prelit 200.
        // _v10 (2027-01-02, Bent _v9 screenshots: white
        // pillars/booth/racks, green hoist, pink door glass,
        // red-orange road, invisible walls at lift/booth/
        // stairs): prelit ALWAYS grayscale calibrated (no
        // verbatim tint: white 255 -> 140, saturated -> 104,
        // neutral ~51 channel -> curve), glass neutral
        // alpha 128, derived collision FLOOR ONLY (nz > 0.5;
        // zero vertical derived triangles; perimeter from
        // shell YBN; no-floor parts get a minimal base box,
        // never an AABB block).
        // Placement is data-correct (city building surrounds
        // the MLO, road in front — bounds overlap the interior
        // footprint as in FiveM), so the whole package moves
        // to empty ocean south of LS instead of the LSIA apron
        // it visually swallowed; interior/exterior relation
        // and /bengkel teleport offset unchanged.
        model_version: Some("10".into()),
        origin: [0.0, -2700.0, 13.5],
        part_max_vertices: Some(6_000),
        include_exterior_ymap: true,
        ..Default::default()
    };
    let started = Instant::now();
    let loaded = analyze_interior(&src.to_string_lossy(), &opts)
        .unwrap_or_else(|d| panic!("analyze failed: {d:?}"));
    let analyze_ms = started.elapsed().as_secs_f64() * 1000.0;
    let conv = &loaded.conversion;
    println!("interior={} rooms={} portals={} entities={} assets={}",
        conv.interior_name, conv.rooms.len(), conv.portals.len(),
        conv.entities.len(), loaded.asset_count);
    for e in &conv.entities {
        println!("entity {} {:?} room={:?} portal={:?} v={} tri={} sub={} split={} tex={} collision={} status={:?}",
            e.entity_index, e.archetype_name, e.room_index, e.portal_index,
            e.vertex_count, e.triangle_count, e.submesh_count, e.split_submeshes,
            e.texture_names.len(), e.collision.is_some(), e.status);
    }
    for e in &conv.entities {
        if let Some(asset) = &e.export_asset {
            let mut shaders: Vec<String> = asset.materials.iter()
                .map(|m| format!("{:?}/{}/tex={:?}", m.shader_file, m.blend, m.diffuse_texture))
                .collect();
            shaders.sort(); shaders.dedup();
            println!("entity {} {:?} materials={} shader/blend/tex: {:?}",
                e.entity_index, e.archetype_name, asset.materials.len(), shaders);
        }
    }
    // Diffuse texture colour stats (level-0 RGBA): evidence for
    // plain-wall / pink-plane questions — mean/stddev per used
    // texture, plus triangle share per material.
    for e in &conv.entities {
        if let Some(asset) = &e.export_asset {
            let mut tri_by_mat: std::collections::BTreeMap<Option<usize>, usize> =
                std::collections::BTreeMap::new();
            for sub in &asset.submeshes {
                *tri_by_mat.entry(sub.material_index).or_default() += sub.indices.len() / 3;
            }
            for (mat_idx, tris) in &tri_by_mat {
                let Some(mat) = mat_idx.and_then(|i| asset.materials.get(i)) else { continue };
                let tex = mat.diffuse_texture.as_deref().unwrap_or("-");
                let stats = asset.textures.iter()
                    .find(|t| t.name.eq_ignore_ascii_case(tex))
                    .and_then(|t| t.rgba8.as_ref())
                    .map(|px| {
                        let n = (px.len() / 4).max(1) as f64;
                        let mut mean = [0f64; 4];
                        for c in px.chunks_exact(4) {
                            for i in 0..4 { mean[i] += c[i] as f64; }
                        }
                        for m in &mut mean { *m /= n; }
                        let mut var = [0f64; 3];
                        for c in px.chunks_exact(4) {
                            for i in 0..3 { var[i] += (c[i] as f64 - mean[i]).powi(2); }
                        }
                        format!("meanRGBA=({:.0},{:.0},{:.0},{:.0}) stdRGB=({:.0},{:.0},{:.0})",
                            mean[0], mean[1], mean[2], mean[3],
                            (var[0] / n).sqrt(), (var[1] / n).sqrt(), (var[2] / n).sqrt())
                    })
                    .unwrap_or_else(|| "no-pixels".into());
                println!("texstat entity {} {:?} tris={} shader={:?} blend={} tex={} {}",
                    e.entity_index, e.archetype_name, tris, mat.shader_file,
                    mat.blend, tex, stats);
            }
        }
    }
    // Vertex Colour0 distribution per entity: evidence for the
    // packed-G prelit curve (neutral 51 share, G range/mean).
    for e in &conv.entities {
        if let Some(asset) = &e.export_asset {
            let (mut total, mut packed, mut neutral) = (0usize, 0usize, 0usize);
            let (mut gmin, mut gmax, mut gsum) = (255u8, 0u8, 0u64);
            for sub in &asset.submeshes {
                for c in &sub.colors {
                    total += 1;
                    gmin = gmin.min(c[1]); gmax = gmax.max(c[1]);
                    gsum += c[1] as u64;
                    if c[1] == 51 { neutral += 1; }
                    let rb = c[0].max(c[2]);
                    if rb <= 48 && (8..=160).contains(&c[1]) && c[1] > rb { packed += 1; }
                }
            }
            if total > 0 {
                println!("vcstat entity {} {:?} total={} packed={} ({:.1}%) G min={} mean={:.1} max={} neutral51={} ({:.1}%)",
                    e.entity_index, e.archetype_name, total, packed,
                    packed as f64 * 100.0 / total as f64, gmin,
                    gsum as f64 / total as f64, gmax, neutral,
                    neutral as f64 * 100.0 / total as f64);
            }
        }
    }
    // _v9 collision analysis: structural-only derived collision
    // vs portal openings (Bent: invisible walls inside bengkel).
    // Per entity kept/dropped triangle counts by verdict, and
    // per portal how many KEPT triangles (door entities excluded)
    // have centroids inside the portal corner AABB — those would
    // block the doorway. Dropped-in-portal shows what _v8
    // collided with invisibly (glass/prop/ceiling).
    {
        use crate::convert14::export::{collision_triangle_verdict, CollisionTriVerdict};
        let rotate = |q: [f32; 4], v: [f32; 3]| {
            let [x, y, z, w] = q;
            let t = [2.0 * (y * v[2] - z * v[1]),
                     2.0 * (z * v[0] - x * v[2]),
                     2.0 * (x * v[1] - y * v[0])];
            [v[0] + w * t[0] + (y * t[2] - z * t[1]),
             v[1] + w * t[1] + (z * t[0] - x * t[2]),
             v[2] + w * t[2] + (x * t[1] - y * t[0])]
        };
        // (entity, centroid, verdict)
        let mut tris: Vec<(usize, [f32; 3], CollisionTriVerdict)> = Vec::new();
        for e in &conv.entities {
            let Some(asset) = &e.export_asset else { continue };
            let pos = e.position.unwrap_or([0.0; 3]);
            let rot = e.rotation_quat.unwrap_or([0.0, 0.0, 0.0, 1.0]);
            let mut counts = [0usize; 7];
            for sub in &asset.submeshes {
                for tri in sub.indices.chunks_exact(3) {
                    let verdict = collision_triangle_verdict(
                        asset, sub, [tri[0], tri[1], tri[2]]);
                    counts[verdict as usize] += 1;
                    let mut cen = [0.0f32; 3];
                    for &vi in tri {
                        let r = rotate(rot, sub.positions[vi as usize]);
                        for i in 0..3 { cen[i] += (pos[i] + r[i]) / 3.0; }
                    }
                    tris.push((e.entity_index, cen, verdict));
                }
            }
            println!("colstat entity {} {:?} kept_floor={} alpha={} glass={} emissive={} ceiling={} smallprop={} vertical={}",
                e.entity_index, e.archetype_name, counts[0], counts[1],
                counts[2], counts[3], counts[4], counts[5], counts[6]);
        }
        for portal in &conv.portals {
            if portal.corners.is_empty() { continue; }
            let mut mn = [f32::INFINITY; 3];
            let mut mx = [f32::NEG_INFINITY; 3];
            for c in &portal.corners {
                for i in 0..3 { mn[i] = mn[i].min(c[i]); mx[i] = mx[i].max(c[i]); }
            }
            let (mut kept, mut dropped, mut kept_above_floor) = (0usize, 0usize, 0usize);
            for (entity, cen, verdict) in &tris {
                if portal.attached_entity_indices.contains(&(*entity as i64)) { continue; }
                if (0..3).all(|i| cen[i] >= mn[i] - 0.1 && cen[i] <= mx[i] + 0.1) {
                    if *verdict == CollisionTriVerdict::KeptStructural {
                        kept += 1;
                        if cen[2] > mn[2] + 0.5 { kept_above_floor += 1; }
                    }
                    else { dropped += 1; }
                }
            }
            println!("portal {} rooms {:?}->{:?} bbox={mn:?}..{mx:?} kept_tris_in_opening={kept} kept_above_floor={kept_above_floor} dropped_tris_in_opening={dropped}",
                portal.portal_index, portal.room_from, portal.room_to);
        }
    }
    println!("budget={:?}", conv.budget);
    for d in &conv.diagnostics { println!("diag {} {}", d.code, d.message); }
    assert_eq!(conv.rooms.len(), 6);
    assert_eq!(conv.portals.len(), 9);
    assert_eq!(conv.entities.len(), 12);
    assert_eq!(conv.budget.unresolved_entities, 0,
        "all 12 bengkel entities must resolve from binary YDR");
    for ext in &loaded.exterior {
        println!("exterior {} ymap={:?} pos={:?} v={} tri={} tex={}",
            ext.archetype_name, ext.ymap_file, ext.position,
            ext.vertex_count, ext.triangle_count, ext.texture_names.len());
        // _v9 diagnosis evidence: exterior shader/base-colour and
        // vertex Colour0 distribution (blend-mask vs packed AO).
        if let Some(asset) = &ext.export_asset {
            let mut tri_by_mat: std::collections::BTreeMap<Option<usize>, usize> =
                std::collections::BTreeMap::new();
            for sub in &asset.submeshes {
                *tri_by_mat.entry(sub.material_index).or_default() += sub.indices.len() / 3;
            }
            for (mat_idx, tris) in &tri_by_mat {
                let Some(mat) = mat_idx.and_then(|i| asset.materials.get(i)) else { continue };
                let has_px = mat.diffuse_texture.as_ref().map(|t| asset.textures.iter()
                    .any(|x| x.rgba8.is_some() && x.name.eq_ignore_ascii_case(t)))
                    .unwrap_or(false);
                println!("extmat {} tris={} shader={:?} blend={} base={:?} tex={:?} pixels={}",
                    ext.archetype_name, tris, mat.shader_file, mat.blend,
                    mat.base_color, mat.diffuse_texture, has_px);
            }
            let (mut total, mut packed, mut saturated, mut white) = (0usize, 0usize, 0usize, 0usize);
            let mut mean = [0f64; 4];
            for sub in &asset.submeshes {
                for c in &sub.colors {
                    total += 1;
                    for i in 0..4 { mean[i] += c[i] as f64; }
                    let rb = c[0].max(c[2]);
                    if rb <= 48 && (8..=160).contains(&c[1]) && c[1] > rb { packed += 1; }
                    let mut ch = [c[0], c[1], c[2]];
                    ch.sort();
                    if ch[2] - ch[0] > 80 && ch[1] >= 64 { saturated += 1; }
                    if c[0] > 240 && c[1] > 240 && c[2] > 240 { white += 1; }
                }
            }
            {
                // Colour mode per submesh (same classification as
                // write_dff): vertices by mode.
                let (mut m_packed, mut m_blend, mut m_verbatim) = (0usize, 0usize, 0usize);
                for sub in &asset.submeshes {
                    if sub.colors.len() != sub.positions.len() || sub.colors.is_empty() {
                        m_verbatim += sub.positions.len(); continue;
                    }
                    let (mut pk, mut sat) = (0usize, 0usize);
                    for c in &sub.colors {
                        let rb = c[0].max(c[2]);
                        if rb <= 48 && (8..=160).contains(&c[1]) && c[1] > rb { pk += 1; }
                        let mut ch = [c[0], c[1], c[2]]; ch.sort();
                        if ch[2] - ch[0] > 80 && ch[1] >= 64 { sat += 1; }
                    }
                    if pk * 2 > sub.colors.len() { m_packed += sub.positions.len(); }
                    else if sat * 2 > sub.colors.len() { m_blend += sub.positions.len(); }
                    else { m_verbatim += sub.positions.len(); }
                }
                println!("extmode {} packed_v={} blend_v={} verbatim_v={}",
                    ext.archetype_name, m_packed, m_blend, m_verbatim);
            }
            if total > 0 {
                println!("extvc {} total={} packed={:.1}% saturated={:.1}% white={:.1}% meanRGBA=({:.0},{:.0},{:.0},{:.0}) bounds={:?}..{:?}",
                    ext.archetype_name, total,
                    packed as f64 * 100.0 / total as f64,
                    saturated as f64 * 100.0 / total as f64,
                    white as f64 * 100.0 / total as f64,
                    mean[0] / total as f64, mean[1] / total as f64,
                    mean[2] / total as f64, mean[3] / total as f64,
                    asset.bounds.min, asset.bounds.max);
            }
        }
    }
    let ext_names: Vec<&str> = loaded.exterior.iter()
        .map(|e| e.archetype_name.as_str()).collect();
    for want in ["bg_lampfront", "dt1_25_build", "dt1_25_build_ns",
                 "dt1_25_build_gluea", "dt1_rd1_r1_37", "dt1_rd1_r1_03"] {
        assert!(ext_names.contains(&want), "exterior missing {want}: {ext_names:?}");
    }
    assert_eq!(ext_names.iter().filter(|n| **n == "bg_lampfront").count(), 3,
        "three lampfront placements");
    let unplaced: Vec<_> = loaded.exterior.iter()
        .filter(|e| e.ymap_file.is_none()).collect();
    assert_eq!(unplaced.len(), 1, "only dt1_rd1_r1_03 unplaced");
    assert_eq!(unplaced[0].archetype_name, "dt1_rd1_r1_03");
    assert!(loaded.exterior.iter().all(|e| e.export_asset.is_some()
        && e.triangle_count > 0), "every exterior model decoded");

    let started = Instant::now();
    let result = export_interior(
        &src.to_string_lossy(), &out.to_string_lossy(), &opts, &AtomicBool::new(false))
        .unwrap_or_else(|d| panic!("export failed: {d:?}"));
    let export_ms = started.elapsed().as_secs_f64() * 1000.0;
    for f in &result.files {
        println!("file {} {} {}B", f.file_name, f.status, f.bytes);
    }
    println!("round_trip_ok={} rt={:?}", result.round_trip_ok, result.round_trip);
    assert!(result.round_trip_ok, "round-trip re-read must pass");
    assert!(result.pawn_file.is_some());
    let written: Vec<_> = result.files.iter().filter(|f| f.status == "written").collect();
    assert!(written.iter().any(|f| f.file_name.ends_with(".dff")));
    assert!(written.iter().any(|f| f.file_name.ends_with("_manifest.json")));
    // Cache versioning _v9 + DL model-name cap + small parts:
    // every model basename <= 24 chars and carries _v10_s{range}.
    assert_eq!(result.model_version.as_deref(), Some("10"));
    let model_files: Vec<_> = written.iter()
        .filter(|f| [".dff", ".txd", ".col"].iter()
            .any(|ext| f.file_name.ends_with(ext)))
        .collect();
    assert!(!model_files.is_empty());
    for f in &model_files {
        let stem = f.file_name.rsplit_once('.').unwrap().0;
        assert!(stem.len() <= 24, "model basename over DL 24-char cap: {}", f.file_name);
        assert!(stem.contains("_v10_s"),
            "model file not a _v9 small part: {}", f.file_name);
    }
    for entry in &result.manifest {
        for part in &entry.parts {
            assert!(part.model_basename.contains("_v10_s"),
                "manifest basename not a _v9 small part: {}", part.model_basename);
            assert!(part.model_basename.len() <= 24,
                "manifest basename over DL 24-char cap: {}", part.model_basename);
            assert!(part.vertices <= 6_000,
                "part over small-parts cap: {} {}", part.model_basename, part.vertices);
        }
    }
    let manifest_name = written.iter()
        .find(|f| f.file_name.ends_with("_manifest.json")).unwrap();
    let manifest_json: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(out.join(&manifest_name.file_name)).unwrap()).unwrap();
    assert_eq!(manifest_json["modelVersion"], "10");
    assert_eq!(manifest_json["partMaxVertices"], 6_000);
    let pawn = std::fs::read_to_string(
        out.join(result.pawn_file.as_ref().unwrap())).unwrap();
    for line in pawn.lines()
        .filter(|l| l.trim_start().starts_with("AddSimpleModel")) {
        assert!(line.contains("_v10_s"), "AddSimpleModel not a _v9 small part: {line}");
    }
    assert!(pawn.contains("SetPlayerPos(playerid, 0.0000, -2708.0000, 15.0000)"),
        "teleport must land at shifted origin, clear of LSIA: {pawn}");
    let room1 = result.manifest.iter()
        .find(|e| e.archetype_name.as_deref() == Some("int_noyagarage_room1"))
        .expect("room1 manifest entry");
    assert!(room1.parts.len() >= 10,
        "room1 small parts must be many: {}", room1.parts.len());
    for part in &room1.parts {
        assert!(part.model_basename.starts_with("i_n_r1_v10_s"),
            "room1 part name lacks submesh range: {}", part.model_basename);
    }
    // Every resolved entity is small-part split, not just room1.
    for entry in &result.manifest {
        if entry.archetype_name.is_some() && !entry.parts.is_empty() {
            assert!(entry.parts.iter().all(|p| p.vertices <= 6_000),
                "entity {:?} has a part over the small-parts cap", entry.archetype_name);
        }
    }
    assert!(result.diagnostics.iter().any(|d| d.code == "interior_small_parts"),
        "small-parts diagnostic missing");
    // Clean missing diagnostics: every missing-pixel diagnostic
    // names a diffuse texture of an interior entity (used High
    // submeshes); exterior city / bump / spec / unused-material
    // textures must not appear.
    let used: Vec<String> = conv.entities.iter()
        .flat_map(|e| e.texture_names.iter().map(|t| t.to_ascii_lowercase()))
        .chain(loaded.exterior.iter()
            .flat_map(|e| e.texture_names.iter().map(|t| t.to_ascii_lowercase())))
        .collect();
    let missing: Vec<_> = result.diagnostics.iter()
        .filter(|d| d.code == "interior_texture_pixels_missing").collect();
    println!("missing-pixel diagnostics: {}", missing.len());
    for d in &missing {
        let name = d.message.split('\'').nth(1).unwrap_or_default()
            .to_ascii_lowercase();
        assert!(used.contains(&name),
            "missing diagnostic for non-entity/unused texture '{name}': {}", d.message);
    }
    for group in &conv.txd_groups {
        for name in group.texture_names.iter().chain(&group.missing_pixels) {
            assert!(used.contains(&name.to_ascii_lowercase()),
                "txd group holds non-used texture {name}");
        }
    }

    // Every texture name a written DFF references must exist as a
    // raster in its paired TXD (31-char truncated, case-insensitive)
    // — no dangling reference renders white/missing in SA. The one
    // source-absent diffuse (nxg_im_branches_44b) is written
    // untextured, so it must NOT appear as a DFF reference.
    let mut dff_refs = 0usize;
    for f in written.iter().filter(|f| f.file_name.ends_with(".dff")) {
        let stem = f.file_name.trim_end_matches(".dff");
        let dff = crate::assets::dff::parse(
            &std::fs::read(out.join(&f.file_name)).unwrap()).unwrap();
        let txd = crate::assets::txd::parse(
            &std::fs::read(out.join(format!("{stem}.txd"))).unwrap()).unwrap();
        let rasters: Vec<String> = txd.textures.iter()
            .flat_map(|t| t.rasters.iter().map(|r| r.name.to_ascii_lowercase()))
            .collect();
        for g in &dff.geometries {
            for m in &g.materials {
                if let Some(name) = &m.texture_name {
                    dff_refs += 1;
                    assert!(rasters.contains(&name.to_ascii_lowercase()),
                        "{stem}: DFF texture '{name}' has no raster in paired TXD");
                    assert_ne!(name.to_ascii_lowercase(), "nxg_im_branches_44b",
                        "source-absent texture must be untextured, not referenced");
                }
            }
        }
    }
    println!("dff texture references all present in paired TXD: {dff_refs}");
    assert!(dff_refs > 0);
    // _v10 prelit proof: every exported vertex prelit is
    // grayscale, none white-255, none saturated, max is the
    // emissive 200 — no clip-white / neon tint can render.
    let (mut pv, mut pmax, mut p200) = (0usize, 0u8, 0usize);
    let mut hist = [0usize; 5]; // <=40, 41-104, 105-140, 141-168, 169-200
    for f in written.iter().filter(|f| f.file_name.ends_with(".dff")) {
        let dff = crate::assets::dff::parse(
            &std::fs::read(out.join(&f.file_name)).unwrap()).unwrap();
        for g in &dff.geometries {
            for c in &g.prelit {
                pv += 1;
                assert!(c[0] == c[1] && c[1] == c[2],
                    "{}: non-grey prelit {c:?}", f.file_name);
                assert!(c[0] <= 200, "{}: prelit over emissive cap {c:?}", f.file_name);
                pmax = pmax.max(c[0]);
                if c[0] == 200 { p200 += 1; }
                hist[match c[0] { 0..=40 => 0, 41..=104 => 1,
                    105..=140 => 2, 141..=168 => 3, _ => 4 }] += 1;
            }
        }
    }
    println!("prelitstat verts={pv} max={pmax} emissive200={p200} hist_le40={} 41_104={} 105_140={} 141_168={} 169_200={}",
        hist[0], hist[1], hist[2], hist[3], hist[4]);
    assert!(pv > 0 && pmax <= 200);

    let sha_after = sha_map(&src);
    assert_eq!(sha_before, sha_after, "source corpus must be unchanged");

    std::fs::create_dir_all(&evidence).unwrap();
    let report = serde_json::json!({
        "phase": 18, "kind": "bengkel_e2e_export",
        "source": src.to_string_lossy(), "exportDir": out.to_string_lossy(),
        "interior": conv.interior_name,
        "rooms": conv.rooms.iter().map(|r| serde_json::json!({
            "index": r.room_index, "name": r.name, "entities": r.entity_indices,
            "portals": r.portal_indices })).collect::<Vec<_>>(),
        "portals": conv.portals.len(),
        "entities": conv.entities.iter().map(|e| serde_json::json!({
            "index": e.entity_index, "archetype": e.archetype_name,
            "room": e.room_index, "portal": e.portal_index,
            "vertices": e.vertex_count, "triangles": e.triangle_count,
            "submeshes": e.submesh_count, "splitSubmeshes": e.split_submeshes,
            "textures": e.texture_names,
            "collisionFaces": e.collision.as_ref().map(|c| c.faces.len()),
            "collisionSpheres": e.collision.as_ref().map(|c| c.spheres.len()),
            "collisionBoxes": e.collision.as_ref().map(|c| c.boxes.len()),
            "status": format!("{:?}", e.status) })).collect::<Vec<_>>(),
        "exterior": loaded.exterior.iter().map(|e| serde_json::json!({
            "archetype": e.archetype_name, "ymap": e.ymap_file,
            "position": e.position, "rotationQuat": e.rotation_quat,
            "vertices": e.vertex_count, "triangles": e.triangle_count,
            "textures": e.texture_names })).collect::<Vec<_>>(),
        "budget": serde_json::to_value(&conv.budget).unwrap(),
        "overallStatus": format!("{:?}", conv.overall_status),
        "compatibility": serde_json::to_value(&conv.compatibility).unwrap(),
        "diagnostics": conv.diagnostics.iter()
            .map(|d| serde_json::json!({"code": d.code, "message": d.message}))
            .collect::<Vec<_>>(),
        "export": {
            "modelVersion": result.model_version,
            "files": result.files.iter().map(|f| serde_json::json!({
                "name": f.file_name, "status": f.status, "bytes": f.bytes,
                "sha256": std::fs::read(out.join(&f.file_name))
                    .map(|b| sha256_hex(&b)).ok() })).collect::<Vec<_>>(),
            "manifest": serde_json::to_value(&result.manifest).unwrap(),
            "roundTripOk": result.round_trip_ok,
            "roundTrip": serde_json::to_value(&result.round_trip).unwrap(),
            "pawnFile": result.pawn_file,
        },
        "timingMs": { "analyze": analyze_ms, "export": export_ms },
        "sourceSha256Before": sha_before, "sourceSha256After": sha_after,
        "sourceUnchanged": true,
    });
    std::fs::write(evidence.join("bengkel_e2e.json"),
        serde_json::to_string_pretty(&report).unwrap()).unwrap();
    println!("evidence written");
}

/// Corpus scan + benchmark: PHASE18_BENGKEL_DIR, PHASE18_LSHH_DIR,
/// PHASE18_MANZ01_DIR, PHASE18_EVIDENCE_DIR. Per file: decode
/// status/counts/diagnostic codes/timing + SHA-256 before/after.
#[test]
#[ignore]
fn phase18_corpus_scan_benchmark() {
    let evidence = env_dir("PHASE18_EVIDENCE_DIR").expect("PHASE18_EVIDENCE_DIR");
    let corpora = [
        ("bengkel_free2", env_dir("PHASE18_BENGKEL_DIR")),
        ("ls_hills_house", env_dir("PHASE18_LSHH_DIR")),
        ("manz01", env_dir("PHASE18_MANZ01_DIR")),
    ];
    let mut report = serde_json::json!({ "phase": 18, "kind": "corpus_scan", "corpora": {} });
    for (label, dir) in corpora {
        let Some(dir) = dir else { panic!("missing env dir for {label}") };
        let sha_before = sha_map(&dir);
        let mut rows = Vec::new();
        let corpus_started = Instant::now();
        for path in sorted_files(&dir) {
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            let lower = name.to_ascii_lowercase();
            let bytes = std::fs::read(&path).unwrap();
            let started = Instant::now();
            let (status, counts, diags): (&str, serde_json::Value, Vec<String>) =
                if lower.ends_with(".ydr") {
                    let d = crate::gta5::ydrbin::parse_ydr_binary_detailed(&name, &bytes);
                    (if d.total_vertices > 0 { "decoded" } else { "undecoded" },
                     serde_json::json!({ "version": d.version, "vertices": d.total_vertices,
                        "indices": d.total_indices, "shaders": d.shaders.len(),
                        "embeddedTextures": d.embedded_textures.len(),
                        "boundsRef": d.bounds_ref.as_ref().map(|b| b.type_raw),
                        "lights": d.lights_count }),
                     d.diagnostics.iter().map(|x| x.code.to_string()).collect())
                } else if lower.ends_with(".ydd") {
                    let d = crate::gta5::yddbin::parse_ydd_binary_detailed(&name, &bytes);
                    (if d.entries.is_empty() { "undecoded" } else { "entries_only" },
                     serde_json::json!({ "version": d.version, "entries": d.entries.len(),
                        "entryNames": d.entries.iter().map(|e| e.name.clone()).collect::<Vec<_>>() }),
                     d.diagnostics.iter().map(|x| x.code.to_string()).collect())
                } else if lower.ends_with(".ytd") {
                    let d = crate::gta5::ytdbin::parse_ytd_binary_detailed(&name, &bytes);
                    (if d.textures.is_empty() { "undecoded" } else { "decoded" },
                     serde_json::json!({ "version": d.version, "textures": d.textures.len(),
                        "decodable": d.textures.iter()
                            .filter(|t| t.pixel_status == crate::gta5::ytdbin::PixelRefStatus::Decodable)
                            .count() }),
                     d.diagnostics.iter().map(|x| x.code.to_string()).collect())
                } else if lower.ends_with(".ybn") {
                    let d = crate::gta5::ybnbin::parse_ybn_binary_detailed(&name, &bytes);
                    (if d.root.is_some() { "decoded" } else { "undecoded" },
                     serde_json::json!({ "version": d.version,
                        "nodes": d.root.as_ref().map(|r| r.count_nodes()),
                        "vertices": d.root.as_ref().map(|r| r.count_vertices()),
                        "polygons": d.root.as_ref().map(|r| r.count_polygons()) }),
                     d.diagnostics.iter().map(|x| x.code.to_string()).collect())
                } else if lower.ends_with(".ytyp") {
                    let d = crate::gta5::ytypbin::parse_ytyp_binary_detailed(&name, &bytes);
                    let mlo = d.archetypes.iter().filter(|a| a.mlo.is_some()).count();
                    let rooms: usize = d.archetypes.iter()
                        .filter_map(|a| a.mlo.as_ref()).map(|m| m.rooms.len()).sum();
                    let portals: usize = d.archetypes.iter()
                        .filter_map(|a| a.mlo.as_ref()).map(|m| m.portals.len()).sum();
                    let entities: usize = d.archetypes.iter()
                        .filter_map(|a| a.mlo.as_ref()).map(|m| m.entities.len()).sum();
                    (if d.archetypes.is_empty() { "undecoded" } else { "decoded" },
                     serde_json::json!({ "version": d.version,
                        "archetypes": d.archetypes.len(), "mloArchetypes": mlo,
                        "rooms": rooms, "portals": portals, "mloEntities": entities }),
                     d.diagnostics.iter().map(|x| x.code.to_string()).collect())
                } else if lower.ends_with(".ymap") {
                    let d = crate::gta5::ymapbin::parse_ymap_binary_detailed(&name, &bytes);
                    ("decoded",
                     serde_json::json!({ "version": d.version,
                        "entities": d.entities.len(),
                        "mloInstances": d.mlo_instances.len() }),
                     d.diagnostics.iter().map(|x| x.code.to_string()).collect())
                } else {
                    ("unsupported_format", serde_json::json!({}), Vec::new())
                };
            let ms = started.elapsed().as_secs_f64() * 1000.0;
            let mut diag_counts: BTreeMap<String, usize> = BTreeMap::new();
            for c in diags { *diag_counts.entry(c).or_default() += 1; }
            rows.push(serde_json::json!({
                "file": name, "bytes": bytes.len(), "status": status,
                "counts": counts, "diagnosticCodes": diag_counts,
                "decodeMs": ms, "sha256": sha_before.get(&name),
            }));
        }
        let corpus_ms = corpus_started.elapsed().as_secs_f64() * 1000.0;
        let sha_after = sha_map(&dir);
        assert_eq!(sha_before, sha_after, "{label} source changed during scan");
        let decoded = rows.iter().filter(|r| r["status"] == "decoded").count();
        println!("{label}: {} files, {decoded} decoded, {corpus_ms:.1} ms", rows.len());
        report["corpora"][label] = serde_json::json!({
            "dir": dir.to_string_lossy(), "files": rows,
            "fileCount": rows.len(), "decodedCount": decoded,
            "totalDecodeMs": corpus_ms, "sourceUnchanged": true,
            "sha256Before": sha_before, "sha256After": sha_after,
        });
    }
    std::fs::create_dir_all(&evidence).unwrap();
    std::fs::write(evidence.join("corpus_scan.json"),
        serde_json::to_string_pretty(&report).unwrap()).unwrap();
    println!("corpus evidence written");
}

/// Audit (ignored, env-gated): every YMAP entity whose archetype
/// hash resolves to a YDR stem in the folder, with transform
/// relative to the MLO instance. Evidence for exterior inclusion.
#[test]
#[ignore]
fn phase18_bengkel_ymap_audit() {
    let src = env_dir("PHASE18_BENGKEL_DIR").expect("PHASE18_BENGKEL_DIR");
    let files = sorted_files(&src);
    let stems: Vec<String> = files.iter().filter_map(|f| {
        let n = f.file_name()?.to_string_lossy().to_ascii_lowercase();
        n.ends_with(".ydr").then(|| n.trim_end_matches(".ydr").to_string())
    }).collect();
    println!("ydr stems: {stems:?}");
    let mut mlo_pos = [0f32; 3];
    let mut maps = Vec::new();
    for f in &files {
        let n = f.file_name().unwrap().to_string_lossy().to_string();
        if !n.to_ascii_lowercase().ends_with(".ymap") { continue; }
        let d = crate::gta5::ymapbin::parse_ymap_binary_detailed(
            &n, &std::fs::read(f).unwrap());
        for inst in &d.mlo_instances { mlo_pos = inst.entity.position; }
        maps.push((n, d));
    }
    println!("mlo instance pos: {mlo_pos:?}");
    for (name, d) in &maps {
        let mut resolved = 0usize;
        for e in &d.entities {
            if let Some(stem) = stems.iter()
                .find(|s| crate::gta5::rsc7bin::joaat(s) == e.archetype_hash) {
                resolved += 1;
                let rel = [e.position[0] - mlo_pos[0],
                           e.position[1] - mlo_pos[1],
                           e.position[2] - mlo_pos[2]];
                let dist = (rel[0] * rel[0] + rel[1] * rel[1]).sqrt();
                println!("ymap={name} idx={} arch={stem} type={} rel=({:.2},{:.2},{:.2}) dist2d={dist:.1} rot={:?} scale=({},{}) lod={:?}/{} lodDist={} parent={} flags={:#x}",
                    e.index, e.entity_type, rel[0], rel[1], rel[2],
                    e.rotation, e.scale_xy, e.scale_z,
                    e.lod_level_name, e.lod_level, e.lod_dist,
                    e.parent_index, e.flags);
            }
        }
        println!("ymap={name} entities={} resolved_to_resource_ydr={resolved} physics_dicts={:?} occluders={} car_gens={}",
            d.entities.len(), d.physics_dictionary_hashes,
            d.box_occluders.len(), d.car_generators_count);
    }
    // YTYP archetypes + unresolved near placements.
    let all_stems: Vec<String> = files.iter().filter_map(|f| {
        let n = f.file_name()?.to_string_lossy().to_ascii_lowercase();
        Some(n.split('.').next().unwrap().to_string())
    }).collect();
    let resolve = |h: u32| all_stems.iter()
        .find(|s| crate::gta5::rsc7bin::joaat(s) == h).cloned();
    for f in &files {
        let n = f.file_name().unwrap().to_string_lossy().to_string();
        if n.to_ascii_lowercase().ends_with(".ytyp") {
            let d = crate::gta5::ytypbin::parse_ytyp_binary_detailed(
                &n, &std::fs::read(f).unwrap());
            for a in &d.archetypes {
                println!("ytyp arch hash={:#010x} name={:?} resolved={:?} texdict={:?} phys={:?} asset={:?} lodDist={} mlo={}",
                    a.name_hash, a.name, resolve(a.name_hash),
                    resolve(a.texture_dictionary_hash),
                    resolve(a.physics_dictionary_hash),
                    resolve(a.asset_name_hash), a.lod_dist, a.mlo.is_some());
            }
        }
    }
    for (name, d) in &maps {
        let mut near_unresolved = 0usize;
        for e in &d.entities {
            let rel = [e.position[0] - mlo_pos[0], e.position[1] - mlo_pos[1],
                       e.position[2] - mlo_pos[2]];
            let dist = (rel[0] * rel[0] + rel[1] * rel[1]).sqrt();
            let resolved = stems.iter()
                .any(|s| crate::gta5::rsc7bin::joaat(s) == e.archetype_hash);
            if name == "noyagarage2.ymap" {
                println!("n2 idx={} hash={:#010x} resolved={resolved} rel=({:.2},{:.2},{:.2}) dist={dist:.1} lod={:?} lodDist={}",
                    e.index, e.archetype_hash, rel[0], rel[1], rel[2],
                    e.lod_level_name, e.lod_dist);
            }
            if !resolved && dist < 100.0 { near_unresolved += 1; }
        }
        println!("ymap={name} unresolved_within_100m={near_unresolved}");
    }
    for f in &files {
        let n = f.file_name().unwrap().to_string_lossy().to_string();
        if n.to_ascii_lowercase().ends_with(".ytd") {
            let d = crate::gta5::ytdbin::parse_ytd_binary_detailed(
                &n, &std::fs::read(f).unwrap());
            for t in &d.textures { println!("ytdtex {}", t.name); }
        }
    }
}
