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
        // _v15 paket besar: portal guard derived+visual
        // (bukaan garasi kosong, partisi kaca tetap collide),
        // COL shell dilokalisasi per part, suppression copy
        // sheet antiparalel (papan tulis), blueprint Decal +
        // flip per komponen, filter prop-top derived (seat).
        model_version: Some("15".into()),
        origin: [0.0, -2700.0, 13.5],
        part_max_vertices: Some(6_000),
        include_exterior_ymap: true,
        // _v15 (Bent): jalan raya dikeluarkan dari paket.
        exclude_exterior_archetypes: vec![
            "dt1_rd1_r1_37".into(), "dt1_rd1_r1_03".into()],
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
            let mut counts = [0usize; 8];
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
            println!("colstat entity {} {:?} kept_floor={} alpha={} glass={} emissive={} ceiling={} smallprop={} vertical={} kept_glass_panel={}",
                e.entity_index, e.archetype_name, counts[0], counts[1],
                counts[2], counts[3], counts[4], counts[5], counts[6], counts[7]);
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
                    if matches!(verdict, CollisionTriVerdict::KeptStructural
                        | CollisionTriVerdict::KeptGlassPanel) {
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
    // _v15 blueprint audit: per entity, blueprint submeshes
    // and whether the front-mirrored sheet was detected.
    for e in &conv.entities {
        if let Some(asset) = &e.export_asset {
            for (i, sub) in asset.submeshes.iter().enumerate() {
                if crate::convert14::export::is_blueprint_submesh(asset, sub) {
                    let (mut umin, mut umax) = (f32::INFINITY, f32::NEG_INFINITY);
                    for uv in &sub.uvs { umin = umin.min(uv[0]); umax = umax.max(uv[0]); }
                    println!("blueprint entity {} {:?} submesh={} tris={} mirrored_front={} u_range={umin:.3}..{umax:.3} bounds={:?}..{:?}",
                        e.entity_index, e.archetype_name, i,
                        sub.indices.len() / 3,
                        crate::convert14::export::blueprint_uv_mirrored(sub),
                        sub.bounds.min, sub.bounds.max);
                }
            }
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
                 "dt1_25_build_gluea"] {
        assert!(ext_names.contains(&want), "exterior missing {want}: {ext_names:?}");
    }
    // _v15: both road archetypes excluded, placed and unplaced.
    for road in ["dt1_rd1_r1_37", "dt1_rd1_r1_03"] {
        assert!(!ext_names.contains(&road),
            "excluded road {road} still exterior: {ext_names:?}");
    }
    assert!(conv.diagnostics.iter().any(|d|
        d.code == "exterior_excluded_archetypes"
            && d.message.contains("dt1_rd1_r1_37")
            && d.message.contains("dt1_rd1_r1_03")),
        "exclusion diagnostic missing: {:?}", conv.diagnostics);
    assert_eq!(ext_names.iter().filter(|n| **n == "bg_lampfront").count(), 3,
        "three lampfront placements");
    let unplaced: Vec<_> = loaded.exterior.iter()
        .filter(|e| e.ymap_file.is_none()).collect();
    assert_eq!(unplaced.len(), 0,
        "no unplaced models left after road exclusion: {:?}",
        unplaced.iter().map(|e| &e.archetype_name).collect::<Vec<_>>());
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
    // Cache versioning + DL model-name cap + small parts:
    // every model basename <= 24 chars and carries _v15_s{range}.
    assert_eq!(result.model_version.as_deref(), Some("15"));
    let model_files: Vec<_> = written.iter()
        .filter(|f| [".dff", ".txd", ".col"].iter()
            .any(|ext| f.file_name.ends_with(ext)))
        .collect();
    assert!(!model_files.is_empty());
    for f in &model_files {
        let stem = f.file_name.rsplit_once('.').unwrap().0;
        assert!(stem.len() <= 24, "model basename over DL 24-char cap: {}", f.file_name);
        assert!(stem.contains("_v15_s"),
            "model file not a _v15 small part: {}", f.file_name);
    }
    for entry in &result.manifest {
        for part in &entry.parts {
            assert!(part.model_basename.contains("_v15_s"),
                "manifest basename not a _v15 small part: {}", part.model_basename);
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
    assert_eq!(manifest_json["modelVersion"], "15");
    assert_eq!(manifest_json["partMaxVertices"], 6_000);
    assert_eq!(manifest_json["excludeExteriorArchetypes"],
        serde_json::json!(["dt1_rd1_r1_37", "dt1_rd1_r1_03"]));
    // _v15: no road archetype anywhere in manifest entries.
    for entry in &result.manifest {
        assert!(!matches!(entry.archetype_name.as_deref(),
            Some("dt1_rd1_r1_37") | Some("dt1_rd1_r1_03")),
            "excluded road in manifest: {:?}", entry.archetype_name);
    }
    // Model/object counts: objects = models + 2 extra lampfront
    // placements (3 placements share one model set; no unplaced
    // model remains). Projection before _v15 split changes was
    // 196 models / 200 objects; shell half-cap + grouping move
    // the exact numbers, printed for the report.
    let model_count = result.manifest.iter()
        .flat_map(|e| e.parts.iter().map(|p| p.model_basename.clone()))
        .collect::<std::collections::BTreeSet<_>>().len();
    let object_count: usize = result.manifest.iter()
        .filter(|e| e.placed).map(|e| e.parts.len()).sum();
    println!("v15stat models={model_count} objects={object_count} files_written={}",
        written.len());
    assert!(object_count >= model_count,
        "objects {object_count} < models {model_count}");
    assert!((150..=300).contains(&model_count), "model count {model_count}");
    let pawn = std::fs::read_to_string(
        out.join(result.pawn_file.as_ref().unwrap())).unwrap();
    for line in pawn.lines()
        .filter(|l| l.trim_start().starts_with("AddSimpleModel")) {
        assert!(line.contains("_v15_s"), "AddSimpleModel not a _v15 small part: {line}");
    }
    assert!(pawn.contains("SetPlayerPos(playerid, 0.0000, -2708.0000, 15.0000)"),
        "teleport must land at shifted origin, clear of LSIA: {pawn}");
    assert!(!pawn.contains("dt1_rd1") && !pawn.contains("d_r_r"),
        "excluded road model in Pawn: {pawn}");
    let room1 = result.manifest.iter()
        .find(|e| e.archetype_name.as_deref() == Some("int_noyagarage_room1"))
        .expect("room1 manifest entry");
    assert!(room1.parts.len() >= 10,
        "room1 small parts must be many: {}", room1.parts.len());
    for part in &room1.parts {
        assert!(part.model_basename.starts_with("i_n_r1_v15_s"),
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
    // _v15 manifest diagnostics: portal guard + kept glass
    // panel per model, COL localization for the shell.
    for code in ["portal_derived_cut", "portal_glass_visual_dropped",
                 "kept_glass_panel", "collision_localized_per_part"] {
        let rows: Vec<_> = result.diagnostics.iter()
            .filter(|d| d.code == code).collect();
        assert!(!rows.is_empty(), "_v15 diagnostic {code} missing");
        for d in rows { println!("v15diag {} {}", d.code, d.message); }
    }
    for code in ["antiparallel_copy_suppressed", "prop_top_derived_dropped"] {
        for d in result.diagnostics.iter().filter(|d| d.code == code) {
            println!("v15diag {} {}", d.code, d.message);
        }
    }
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
    // _v15 sisa flicker/tembus audit: material alpha only
    // 224 (glass) / 254 (alpha class) / 255 (opaque), and zero
    // exact duplicate triangle position sets per DFF (coplanar
    // z-fight pairs).
    let (mut alpha224, mut alpha254, mut alpha255, mut dup_tris) =
        (0usize, 0usize, 0usize, 0usize);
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
                match m.color[3] {
                    224 => alpha224 += 1,
                    254 => alpha254 += 1,
                    255 => alpha255 += 1,
                    other => panic!("{stem}: material alpha {other} outside 224/254/255"),
                }
                if let Some(name) = &m.texture_name {
                    dff_refs += 1;
                    assert!(rasters.contains(&name.to_ascii_lowercase()),
                        "{stem}: DFF texture '{name}' has no raster in paired TXD");
                    assert_ne!(name.to_ascii_lowercase(), "nxg_im_branches_44b",
                        "source-absent texture must be untextured, not referenced");
                    // _v15: height map never a diffuse reference.
                    assert!(!name.to_ascii_lowercase().ends_with("_h")
                        && !name.to_ascii_lowercase().contains("_height"),
                        "{stem}: height map '{name}' referenced as diffuse");
                }
            }
            let quant = |p: [f32; 3]| [(p[0] * 2000.0).round() as i32,
                                       (p[1] * 2000.0).round() as i32,
                                       (p[2] * 2000.0).round() as i32];
            let mut seen: std::collections::HashSet<[[i32; 3]; 3]> = Default::default();
            for (ti, tri) in g.triangles.iter().enumerate() {
                let mut key = [quant(g.positions[tri[0] as usize]),
                               quant(g.positions[tri[1] as usize]),
                               quant(g.positions[tri[2] as usize])];
                key.sort();
                if !seen.insert(key) {
                    dup_tris += 1;
                    println!("dupdetail {stem} tri={ti} material={:?} positions={:?}",
                        g.triangle_materials.get(ti),
                        tri.iter().map(|&vi| g.positions[vi as usize])
                            .collect::<Vec<_>>());
                }
            }
        }
    }
    println!("v15audit material_alpha glass224={alpha224} alpha254={alpha254} opaque255={alpha255} duplicate_tris={dup_tris}");
    assert_eq!(dup_tris, 0, "exact duplicate triangles remain (z-fight)");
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

/// Collision audit (Bent _v11: invisible walls + fall through
/// floor): grid/barycentric sampling of visual floor triangles
/// (nz > 0.5, all interior entities) vs exported collision union
/// (shell YBN faces + derived floor-only kept triangles incl.
/// shell supplement), plus YBN vertical faces inside portal
/// openings. Analyze only; writes nothing.
/// PHASE18_BENGKEL_DIR=<stream dir>
#[test]
#[ignore]
fn phase18_bengkel_collision_audit() {
    let src = env_dir("PHASE18_BENGKEL_DIR").expect("set PHASE18_BENGKEL_DIR");
    let opts = InteriorExportOptions {
        model_version: Some("15".into()),
        origin: [0.0, -2700.0, 13.5],
        part_max_vertices: Some(6_000),
        include_exterior_ymap: true,
        // _v15 (Bent): jalan raya dikeluarkan dari paket.
        exclude_exterior_archetypes: vec![
            "dt1_rd1_r1_37".into(), "dt1_rd1_r1_03".into()],
        ..Default::default()
    };
    let loaded = analyze_interior(&src.to_string_lossy(), &opts)
        .unwrap_or_else(|d| panic!("analyze failed: {d:?}"));
    let conv = &loaded.conversion;
    for e in &conv.entities {
        if let Some(asset) = &e.export_asset {
            for (i, sub) in asset.submeshes.iter().enumerate() {
                if crate::convert14::export::is_blueprint_submesh(asset, sub) {
                    let (mut umin, mut umax) = (f32::INFINITY, f32::NEG_INFINITY);
                    for uv in &sub.uvs { umin = umin.min(uv[0]); umax = umax.max(uv[0]); }
                    let mut n = [0.0f32; 3];
                    for tri in sub.indices.chunks_exact(3) {
                        let (a, b, c) = (sub.positions[tri[0] as usize],
                                         sub.positions[tri[1] as usize],
                                         sub.positions[tri[2] as usize]);
                        let u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
                        let v = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
                        n[0] += u[1]*v[2]-u[2]*v[1];
                        n[1] += u[2]*v[0]-u[0]*v[2];
                        n[2] += u[0]*v[1]-u[1]*v[0];
                    }
                    println!("blueprint entity {} {:?} submesh={} tris={} mirrored_front={} u_range={umin:.3}..{umax:.3} bounds={:?}..{:?} avg_normal={n:?} asset_bounds={:?}..{:?}",
                        e.entity_index, e.archetype_name, i, sub.indices.len() / 3,
                        crate::convert14::export::blueprint_uv_mirrored(sub),
                        sub.bounds.min, sub.bounds.max,
                        asset.bounds.min, asset.bounds.max);
                }
            }
        }
    }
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
    let xform = |e: &super::EntityConversion, p: [f32; 3]| {
        let pos = e.position.unwrap_or([0.0; 3]);
        let r = rotate(e.rotation_quat.unwrap_or([0.0, 0.0, 0.0, 1.0]), p);
        [pos[0] + r[0], pos[1] + r[1], pos[2] + r[2]]
    };
    let tri_nz_area = |t: [[f32; 3]; 3]| {
        let u = [t[1][0]-t[0][0], t[1][1]-t[0][1], t[1][2]-t[0][2]];
        let v = [t[2][0]-t[0][0], t[2][1]-t[0][1], t[2][2]-t[0][2]];
        let n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
        let da = (n[0]*n[0]+n[1]*n[1]+n[2]*n[2]).sqrt();
        if da == 0.0 { (0.0, 0.0) } else { (n[2]/da, da/2.0) }
    };
    // Exported collision union in MLO frame.
    // (tri, source label, nz)
    let mut coll: Vec<([[f32; 3]; 3], &'static str)> = Vec::new();
    let mut coll_boxes: Vec<([f32; 3], [f32; 3])> = Vec::new();
    for e in &conv.entities {
        if let Some(sa) = &e.collision {
            println!("ybn entity {} {:?} verts={} faces={} spheres={} boxes={} bounds={:?}..{:?}",
                e.entity_index, e.archetype_name, sa.vertices.len(), sa.faces.len(),
                sa.spheres.len(), sa.boxes.len(), sa.bounds.min, sa.bounds.max);
            for f in &sa.faces {
                coll.push(([
                    xform(e, sa.vertices[f.indices[0] as usize]),
                    xform(e, sa.vertices[f.indices[1] as usize]),
                    xform(e, sa.vertices[f.indices[2] as usize]),
                ], "ybn"));
            }
            for b in &sa.boxes {
                coll_boxes.push((xform(e, b.min), xform(e, b.max)));
            }
        }
        if let Some(asset) = &e.export_asset {
            let mut kept = 0usize;
            for sub in &asset.submeshes {
                for tri in sub.indices.chunks_exact(3) {
                    if matches!(collision_triangle_verdict(asset, sub, [tri[0], tri[1], tri[2]]),
                        CollisionTriVerdict::KeptStructural
                            | CollisionTriVerdict::KeptGlassPanel) {
                        kept += 1;
                        coll.push(([
                            xform(e, sub.positions[tri[0] as usize]),
                            xform(e, sub.positions[tri[1] as usize]),
                            xform(e, sub.positions[tri[2] as usize]),
                        ], "derived"));
                    }
                }
            }
            println!("derived entity {} {:?} room={:?} kept_floor_tris={kept}",
                e.entity_index, e.archetype_name, e.room_index);
        }
    }
    let (mut ybn_vert, mut ybn_floor, mut ybn_ceil) = (0usize, 0usize, 0usize);
    for (t, src_label) in &coll {
        if *src_label != "ybn" { continue; }
        let (nz, _) = tri_nz_area(*t);
        if nz > 0.5 { ybn_floor += 1; }
        else if nz < -0.5 { ybn_ceil += 1; }
        else { ybn_vert += 1; }
    }
    println!("collision union tris={} ybn_floor={ybn_floor} ybn_vertical={ybn_vert} ybn_ceiling={ybn_ceil} boxes={}",
        coll.len(), coll_boxes.len());
    // Spatial hash of collision tris by XY bbox, 1 m cells.
    let mut grid: std::collections::HashMap<(i32, i32), Vec<usize>> = Default::default();
    for (i, (t, _)) in coll.iter().enumerate() {
        let mnx = t.iter().map(|p| p[0]).fold(f32::INFINITY, f32::min).floor() as i32;
        let mxx = t.iter().map(|p| p[0]).fold(f32::NEG_INFINITY, f32::max).floor() as i32;
        let mny = t.iter().map(|p| p[1]).fold(f32::INFINITY, f32::min).floor() as i32;
        let mxy = t.iter().map(|p| p[1]).fold(f32::NEG_INFINITY, f32::max).floor() as i32;
        if (mxx - mnx) * (mxy - mny) > 400 { continue; }
        for cx in mnx..=mxx { for cy in mny..=mxy {
            grid.entry((cx, cy)).or_default().push(i);
        } }
    }
    let covered = |p: [f32; 3]| -> bool {
        let key = (p[0].floor() as i32, p[1].floor() as i32);
        if let Some(list) = grid.get(&key) {
            for &i in list {
                let t = coll[i].0;
                let (nz, _) = tri_nz_area(t);
                if nz <= 0.3 { continue; }
                let d = (t[1][1]-t[2][1])*(t[0][0]-t[2][0])
                      + (t[2][0]-t[1][0])*(t[0][1]-t[2][1]);
                if d.abs() < 1e-9 { continue; }
                let a = ((t[1][1]-t[2][1])*(p[0]-t[2][0])
                       + (t[2][0]-t[1][0])*(p[1]-t[2][1])) / d;
                let b = ((t[2][1]-t[0][1])*(p[0]-t[2][0])
                       + (t[0][0]-t[2][0])*(p[1]-t[2][1])) / d;
                let c = 1.0 - a - b;
                if a >= -0.01 && b >= -0.01 && c >= -0.01 {
                    let z = a*t[0][2] + b*t[1][2] + c*t[2][2];
                    if (z - p[2]).abs() <= 0.4 { return true; }
                }
            }
        }
        coll_boxes.iter().any(|(mn, mx)|
            p[0] >= mn[0] && p[0] <= mx[0] && p[1] >= mn[1] && p[1] <= mx[1]
            && (mx[2] - p[2]).abs() <= 0.4)
    };
    // Sample visual floor: barycentric subdivision ~0.3 m.
    // Per entity: samples, covered, uncovered by verdict, z bands.
    for e in &conv.entities {
        let Some(asset) = &e.export_asset else { continue };
        let (mut total, mut cov) = (0usize, 0usize);
        let mut by_verdict = [0usize; 8];
        let mut uncovered_z: Vec<f32> = Vec::new();
        let mut uncovered_pts: Vec<[f32; 3]> = Vec::new();
        for sub in &asset.submeshes {
            for tri in sub.indices.chunks_exact(3) {
                let t = [
                    xform(e, sub.positions[tri[0] as usize]),
                    xform(e, sub.positions[tri[1] as usize]),
                    xform(e, sub.positions[tri[2] as usize]),
                ];
                let (nz, area) = tri_nz_area(t);
                if nz <= 0.5 || area < 0.005 { continue; }
                let verdict = collision_triangle_verdict(
                    asset, sub, [tri[0], tri[1], tri[2]]);
                let max_edge = (0..3).map(|i| {
                    let a = t[i]; let b = t[(i + 1) % 3];
                    ((a[0]-b[0]).powi(2)+(a[1]-b[1]).powi(2)+(a[2]-b[2]).powi(2)).sqrt()
                }).fold(0.0f32, f32::max);
                let n = ((max_edge / 0.3).ceil() as usize).clamp(1, 40);
                for i in 0..=n { for j in 0..=(n - i) {
                    let (a, b) = (i as f32 / n as f32, j as f32 / n as f32);
                    let c = 1.0 - a - b;
                    let p = [
                        a*t[0][0] + b*t[1][0] + c*t[2][0],
                        a*t[0][1] + b*t[1][1] + c*t[2][1],
                        a*t[0][2] + b*t[1][2] + c*t[2][2],
                    ];
                    total += 1;
                    if covered(p) { cov += 1; }
                    else {
                        by_verdict[verdict as usize] += 1;
                        uncovered_z.push(p[2]);
                        if uncovered_pts.len() < 8 { uncovered_pts.push(p); }
                    }
                } }
            }
        }
        if total > 0 {
            uncovered_z.sort_by(|a, b| a.partial_cmp(b).unwrap());
            let zr = if uncovered_z.is_empty() { String::new() } else {
                format!(" uncovered_z={:.2}..{:.2} median={:.2}",
                    uncovered_z[0], uncovered_z[uncovered_z.len()-1],
                    uncovered_z[uncovered_z.len()/2])
            };
            println!("floorcov entity {} {:?} room={:?} samples={total} covered={cov} ({:.2}%) uncovered_by_verdict kept={} alpha={} glass={} emissive={} ceiling={} small={} vertical={}{zr} examples={uncovered_pts:?}",
                e.entity_index, e.archetype_name, e.room_index,
                cov as f64 * 100.0 / total as f64,
                by_verdict[0], by_verdict[1], by_verdict[2], by_verdict[3],
                by_verdict[4], by_verdict[5], by_verdict[6]);
        }
    }
    // YBN vertical faces inside portal openings.
    for portal in &conv.portals {
        if portal.corners.is_empty() { continue; }
        let mut mn = [f32::INFINITY; 3];
        let mut mx = [f32::NEG_INFINITY; 3];
        for c in &portal.corners {
            for i in 0..3 { mn[i] = mn[i].min(c[i]); mx[i] = mx[i].max(c[i]); }
        }
        let (mut vert, mut vert_area, mut all) = (0usize, 0.0f32, 0usize);
        for (t, src_label) in &coll {
            if *src_label != "ybn" { continue; }
            let cen = [(t[0][0]+t[1][0]+t[2][0])/3.0,
                       (t[0][1]+t[1][1]+t[2][1])/3.0,
                       (t[0][2]+t[1][2]+t[2][2])/3.0];
            if (0..3).all(|i| cen[i] >= mn[i] - 0.05 && cen[i] <= mx[i] + 0.05) {
                all += 1;
                let (nz, area) = tri_nz_area(*t);
                if nz.abs() <= 0.5 && cen[2] > mn[2] + 0.3 {
                    vert += 1; vert_area += area;
                }
            }
        }
        println!("portal_ybn {} rooms {:?}->{:?} bbox={mn:?}..{mx:?} attached={:?} ybn_tris_centroid_in={all} vertical_above_floor={vert} vert_area={vert_area:.2}",
            portal.portal_index, portal.room_from, portal.room_to,
            portal.attached_entity_indices);
    }

    // --- extended: entity transforms, walkable bands, portal
    // opening blockage (segment vs YBN tri), YBN vertical vs visual
    for e in &conv.entities {
        println!("entitypos {} {:?} pos={:?} rot={:?}", e.entity_index,
            e.archetype_name, e.position, e.rotation_quat);
    }
    // Portal opening grid: sample across quad, segment +-0.35 m
    // along quad normal vs YBN triangles (Moeller-Trumbore).
    let ybn_tris: Vec<[[f32; 3]; 3]> = coll.iter()
        .filter(|(_, l)| *l == "ybn").map(|(t, _)| *t).collect();
    for portal in &conv.portals {
        if portal.corners.len() != 4 { continue; }
        let c = &portal.corners;
        // Order corners: bottom edge = two lowest z.
        let mut idx: Vec<usize> = (0..4).collect();
        idx.sort_by(|&a, &b| c[a][2].partial_cmp(&c[b][2]).unwrap());
        let (b0, b1) = (c[idx[0]], c[idx[1]]);
        let (t0, t1) = (c[idx[2]], c[idx[3]]);
        let width = ((b1[0]-b0[0]).powi(2)+(b1[1]-b0[1]).powi(2)).sqrt();
        let height = ((t0[2]-b0[2]).abs()).max(0.1);
        // Normal from bottom edge x up.
        let edge = [b1[0]-b0[0], b1[1]-b0[1], 0.0];
        let el = (edge[0]*edge[0]+edge[1]*edge[1]).sqrt().max(1e-6);
        let normal = [-edge[1]/el, edge[0]/el, 0.0];
        let (mut total, mut blocked) = (0usize, 0usize);
        let mut blocked_pts: Vec<[f32; 3]> = Vec::new();
        let nu = ((width / 0.2) as usize).max(1);
        let nv = ((height / 0.2) as usize).max(1);
        for iu in 0..=nu { for iv in 0..=nv {
            let (u, v) = (iu as f32 / nu as f32, iv as f32 / nv as f32);
            // Skip 0.3 m frame margin + below 0.3 m (threshold).
            let along = u * width;
            let up = v * height;
            if along < 0.3 || along > width - 0.3 || up < 0.3 || up > height - 0.2 {
                continue;
            }
            let base = [b0[0] + (b1[0]-b0[0]) * u,
                        b0[1] + (b1[1]-b0[1]) * u,
                        b0[2] + up];
            total += 1;
            let origin = [base[0] - normal[0] * 0.35,
                          base[1] - normal[1] * 0.35, base[2]];
            let dir = [normal[0] * 0.7, normal[1] * 0.7, 0.0];
            let mut hit = false;
            for t in &ybn_tris {
                let e1 = [t[1][0]-t[0][0], t[1][1]-t[0][1], t[1][2]-t[0][2]];
                let e2 = [t[2][0]-t[0][0], t[2][1]-t[0][1], t[2][2]-t[0][2]];
                let pv = [dir[1]*e2[2]-dir[2]*e2[1],
                          dir[2]*e2[0]-dir[0]*e2[2],
                          dir[0]*e2[1]-dir[1]*e2[0]];
                let det = e1[0]*pv[0] + e1[1]*pv[1] + e1[2]*pv[2];
                if det.abs() < 1e-9 { continue; }
                let inv = 1.0 / det;
                let tv = [origin[0]-t[0][0], origin[1]-t[0][1], origin[2]-t[0][2]];
                let uu = (tv[0]*pv[0] + tv[1]*pv[1] + tv[2]*pv[2]) * inv;
                if !(0.0..=1.0).contains(&uu) { continue; }
                let qv = [tv[1]*e1[2]-tv[2]*e1[1],
                          tv[2]*e1[0]-tv[0]*e1[2],
                          tv[0]*e1[1]-tv[1]*e1[0]];
                let vv = (dir[0]*qv[0] + dir[1]*qv[1] + dir[2]*qv[2]) * inv;
                if vv < 0.0 || uu + vv > 1.0 { continue; }
                let tt = (e2[0]*qv[0] + e2[1]*qv[1] + e2[2]*qv[2]) * inv;
                if (0.0..=1.0).contains(&tt) { hit = true; break; }
            }
            if hit {
                blocked += 1;
                if blocked_pts.len() < 6 { blocked_pts.push(base); }
            }
        } }
        println!("portal_block {} rooms {:?}->{:?} w={width:.2} h={height:.2} samples={total} blocked_by_ybn={blocked} ({:.1}%) examples={blocked_pts:?}",
            portal.portal_index, portal.room_from, portal.room_to,
            if total > 0 { blocked as f64 * 100.0 / total as f64 } else { 0.0 });
        let _ = (t0, t1);
    }
    // YBN vertical tris: area + centroid, distance to nearest
    // visual tri centroid (grid approx).
    let mut visual_cen: Vec<[f32; 3]> = Vec::new();
    for e in &conv.entities {
        let Some(asset) = &e.export_asset else { continue };
        for sub in &asset.submeshes {
            for tri in sub.indices.chunks_exact(3) {
                let mut cen = [0.0f32; 3];
                for &vi in tri {
                    let p = xform(e, sub.positions[vi as usize]);
                    for i in 0..3 { cen[i] += p[i] / 3.0; }
                }
                visual_cen.push(cen);
            }
        }
    }
    let mut vgrid: std::collections::HashMap<(i32, i32, i32), Vec<usize>> = Default::default();
    for (i, p) in visual_cen.iter().enumerate() {
        vgrid.entry((p[0].floor() as i32, p[1].floor() as i32, p[2].floor() as i32))
            .or_default().push(i);
    }
    let nearest_visual = |p: [f32; 3]| -> f32 {
        let mut best = f32::INFINITY;
        for dx in -2..=2 { for dy in -2..=2 { for dz in -2..=2 {
            let key = (p[0].floor() as i32 + dx, p[1].floor() as i32 + dy,
                       p[2].floor() as i32 + dz);
            if let Some(list) = vgrid.get(&key) {
                for &i in list {
                    let q = visual_cen[i];
                    let d = ((p[0]-q[0]).powi(2)+(p[1]-q[1]).powi(2)+(p[2]-q[2]).powi(2)).sqrt();
                    if d < best { best = d; }
                }
            }
        } } }
        best
    };
    let mut vert_rows: Vec<(f32, [f32; 3], f32)> = Vec::new();
    for t in &ybn_tris {
        let (nz, area) = tri_nz_area(*t);
        if nz.abs() > 0.5 { continue; }
        let cen = [(t[0][0]+t[1][0]+t[2][0])/3.0,
                   (t[0][1]+t[1][1]+t[2][1])/3.0,
                   (t[0][2]+t[1][2]+t[2][2])/3.0];
        vert_rows.push((area, cen, nearest_visual(cen)));
    }
    vert_rows.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap());
    let far = vert_rows.iter().filter(|r| r.2 > 0.75).count();
    let far_area: f32 = vert_rows.iter().filter(|r| r.2 > 0.75).map(|r| r.0).sum();
    println!("ybn_vertical_total={} far_from_visual(>0.75m)={far} far_area={far_area:.1} worst={:?}",
        vert_rows.len(), &vert_rows[..vert_rows.len().min(12)]);
    // Walkable-band floor coverage: ground z<0.6, upper 4.3..5.3,
    // stairs/other between; visual nz>0.5 all entities.
    for (label, zlo, zhi) in [("ground", -1.0f32, 0.6f32),
                              ("mid/stairs", 0.6, 4.3),
                              ("upper", 4.3, 5.3),
                              ("high", 5.3, 20.0)] {
        let (mut total, mut cov) = (0usize, 0usize);
        for e in &conv.entities {
            let Some(asset) = &e.export_asset else { continue };
            for sub in &asset.submeshes {
                for tri in sub.indices.chunks_exact(3) {
                    let t = [
                        xform(e, sub.positions[tri[0] as usize]),
                        xform(e, sub.positions[tri[1] as usize]),
                        xform(e, sub.positions[tri[2] as usize]),
                    ];
                    let (nz, area) = tri_nz_area(t);
                    if nz <= 0.5 || area < 0.005 { continue; }
                    let max_edge = (0..3).map(|i| {
                        let a = t[i]; let b = t[(i + 1) % 3];
                        ((a[0]-b[0]).powi(2)+(a[1]-b[1]).powi(2)+(a[2]-b[2]).powi(2)).sqrt()
                    }).fold(0.0f32, f32::max);
                    let n = ((max_edge / 0.3).ceil() as usize).clamp(1, 40);
                    for i in 0..=n { for j in 0..=(n - i) {
                        let (a, b) = (i as f32 / n as f32, j as f32 / n as f32);
                        let c = 1.0 - a - b;
                        let p = [a*t[0][0]+b*t[1][0]+c*t[2][0],
                                 a*t[0][1]+b*t[1][1]+c*t[2][1],
                                 a*t[0][2]+b*t[1][2]+c*t[2][2]];
                        if p[2] < zlo || p[2] >= zhi { continue; }
                        total += 1;
                        if covered(p) { cov += 1; }
                    } }
                }
            }
        }
        println!("bandcov {label} z={zlo}..{zhi} samples={total} covered={cov} ({:.2}%)",
            if total > 0 { cov as f64 * 100.0 / total as f64 } else { 0.0 });
    }

    // YBN vertical interior (non-perimeter) tris.
    let mut interior_vert: Vec<(f32, [f32; 3])> = Vec::new();
    for t in &ybn_tris {
        let (nz, area) = tri_nz_area(*t);
        if nz.abs() > 0.5 { continue; }
        let cen = [(t[0][0]+t[1][0]+t[2][0])/3.0,
                   (t[0][1]+t[1][1]+t[2][1])/3.0,
                   (t[0][2]+t[1][2]+t[2][2])/3.0];
        if cen[0] > -18.9 && cen[0] < 19.7 && cen[1] > -0.5 && cen[1] < 21.7 {
            interior_vert.push((area, cen));
        }
    }
    interior_vert.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
    println!("ybn_vertical_interior={} area={:.1} largest={:?}",
        interior_vert.len(),
        interior_vert.iter().map(|r| r.0).sum::<f32>(),
        &interior_vert[..interior_vert.len().min(20)]);
    // Exterior derived floor tris inside interior footprint:
    // invisible slab/step candidates (dt1 building surrounds MLO).
    for ext in &loaded.exterior {
        let (Some(asset), Some(pos)) = (&ext.export_asset, ext.position) else { continue };
        let rot = ext.rotation_quat.unwrap_or([0.0, 0.0, 0.0, 1.0]);
        let (mut kept, mut inside, mut inside_area) = (0usize, 0usize, 0.0f32);
        let mut examples: Vec<[f32; 3]> = Vec::new();
        for sub in &asset.submeshes {
            for tri in sub.indices.chunks_exact(3) {
                if !matches!(collision_triangle_verdict(asset, sub, [tri[0], tri[1], tri[2]]),
                    CollisionTriVerdict::KeptStructural
                        | CollisionTriVerdict::KeptGlassPanel) { continue; }
                kept += 1;
                let mut cen = [0.0f32; 3];
                let mut t = [[0.0f32; 3]; 3];
                for (k, &vi) in tri.iter().enumerate() {
                    let r = rotate(rot, sub.positions[vi as usize]);
                    t[k] = [pos[0]+r[0], pos[1]+r[1], pos[2]+r[2]];
                    for i in 0..3 { cen[i] += t[k][i] / 3.0; }
                }
                if cen[0] > -19.4 && cen[0] < 20.2 && cen[1] > -1.0
                    && cen[1] < 22.2 && cen[2] > -0.5 && cen[2] < 8.2 {
                    inside += 1;
                    inside_area += tri_nz_area(t).1;
                    if examples.len() < 6 { examples.push(cen); }
                }
            }
        }
        println!("exterior_derived {:?} pos={pos:?} kept={kept} inside_interior={inside} inside_area={inside_area:.1} examples={examples:?}",
            ext.archetype_name);
    }
    for d in &conv.diagnostics {
        if d.code.contains("collision") { println!("diag {} {}", d.code, d.message); }
    }
}

/// Transparency audit (_v12, Bent: "tekstur/model masih ada yang
/// tembus"): per unique asset (interior entities + exterior
/// models, placements deduplicated by archetype), every used
/// material's SA class vs shader blend/flags/base alpha/diffuse
/// alpha evidence, TXD raster alpha usage by referencing class,
/// and open-sheet vs closed submeshes by class. Analyze only;
/// writes nothing. PHASE18_BENGKEL_DIR=<stream dir>
#[test]
#[ignore]
fn phase18_bengkel_transparency_audit() {
    use crate::convert14::export::{sa_material_class, select_submeshes, DffOptions, SaMatClass};
    let src = env_dir("PHASE18_BENGKEL_DIR").expect("set PHASE18_BENGKEL_DIR");
    let opts = InteriorExportOptions {
        model_version: Some("15".into()),
        origin: [0.0, -2700.0, 13.5],
        part_max_vertices: Some(6_000),
        include_exterior_ymap: true,
        // _v15 (Bent): jalan raya dikeluarkan dari paket.
        exclude_exterior_archetypes: vec![
            "dt1_rd1_r1_37".into(), "dt1_rd1_r1_03".into()],
        ..Default::default()
    };
    let loaded = analyze_interior(&src.to_string_lossy(), &opts)
        .unwrap_or_else(|d| panic!("analyze failed: {d:?}"));
    // Unique assets by archetype name (exterior placements clone).
    let mut assets: Vec<(String, &crate::convert14::ir::IrAsset)> = Vec::new();
    for e in &loaded.conversion.entities {
        if let Some(a) = &e.export_asset {
            let key = e.archetype_name.clone().unwrap_or_default();
            if !assets.iter().any(|(k, _)| *k == key) { assets.push((key, a)); }
        }
    }
    for x in &loaded.exterior {
        if let Some(a) = &x.export_asset {
            if !assets.iter().any(|(k, _)| *k == x.archetype_name) {
                assets.push((x.archetype_name.clone(), a));
            }
        }
    }
    println!("AUDIT unique_assets={} interior_entities={} exterior_placements={}",
        assets.len(), loaded.conversion.entities.len(), loaded.exterior.len());
    let alpha_stats = |asset: &crate::convert14::ir::IrAsset, name: &str| {
        let key: String = name.chars().take(31).collect::<String>().to_ascii_lowercase();
        asset.textures.iter()
            .find(|t| t.rgba8.is_some()
                && t.name.chars().take(31).collect::<String>().to_ascii_lowercase() == key)
            .and_then(|t| t.rgba8.as_ref().map(|px| {
                let n = (px.len() / 4).max(1) as f64;
                let (mut sum, mut low, mut zero, mut any) = (0f64, 0f64, 0f64, 0f64);
                for p in px.chunks_exact(4) {
                    sum += p[3] as f64;
                    if p[3] < 200 { low += 1.0; }
                    if p[3] < 10 { zero += 1.0; }
                    if p[3] != 255 { any += 1.0; }
                }
                (sum / n, low / n * 100.0, zero / n * 100.0, any / n * 100.0)
            }))
    };
    // (mats, tris) per class; leak categories.
    let mut class_mt = [(0usize, 0usize); 3]; // opaque, alpha, glass
    let (mut alpha_by_blend, mut opaque_alpha_leak, mut opaque_base_alpha) =
        (std::collections::BTreeMap::<String, (usize, usize)>::new(), (0usize, 0usize), (0usize, 0usize));
    let (mut glass_no_pixels, mut alpha_weak) = ((0usize, 0usize), (0usize, 0usize));
    // texture key -> (classes referencing, stats, dims)
    let mut tex_use: std::collections::BTreeMap<String,
        (std::collections::BTreeSet<&'static str>, Option<(f64, f64, f64, f64)>, Option<(u32, u32)>)> =
        Default::default();
    // submesh openness: (open, closed) x (mats-class label) tris+count
    let mut sheet: std::collections::BTreeMap<&'static str, (usize, usize, usize, usize)> =
        Default::default(); // label -> (open_sub, open_tris, closed_sub, closed_tris)
    let mut opaque_open_not_thin = (0usize, 0usize);
    for (aname, asset) in &assets {
        let subs = select_submeshes(asset, &DffOptions::default());
        let mut tri_by_mat: std::collections::BTreeMap<Option<usize>, usize> = Default::default();
        for s in &subs { *tri_by_mat.entry(s.material_index).or_default() += s.indices.len() / 3; }
        for (mi, tris) in &tri_by_mat {
            let Some(m) = mi.and_then(|i| asset.materials.get(i)) else {
                println!("MAT {aname} <none> tris={tris}");
                continue;
            };
            let class = sa_material_class(asset, m);
            let ci = match class { SaMatClass::Opaque => 0, SaMatClass::Alpha => 1, SaMatClass::Glass => 2 };
            class_mt[ci].0 += 1; class_mt[ci].1 += tris;
            let stats = m.diffuse_texture.as_deref().and_then(|t| alpha_stats(asset, t));
            let base_a = m.base_color.map(|c| c[3]).or(m.alpha);
            if class == SaMatClass::Alpha {
                let e = alpha_by_blend.entry(m.blend.clone()).or_default();
                e.0 += 1; e.1 += tris;
                if let Some((mean, low, _, _)) = stats {
                    if low <= 10.0 && mean >= 200.0 { alpha_weak.0 += 1; alpha_weak.1 += tris; }
                }
            }
            if class == SaMatClass::Glass && stats.is_none() {
                glass_no_pixels.0 += 1; glass_no_pixels.1 += tris;
            }
            if class == SaMatClass::Opaque {
                if let Some((mean, low, _, any)) = stats {
                    if any > 0.0 && (low > 1.0 || mean < 250.0) {
                        opaque_alpha_leak.0 += 1; opaque_alpha_leak.1 += tris;
                    }
                }
                if base_a.map(|a| a < 0.999).unwrap_or(false) {
                    opaque_base_alpha.0 += 1; opaque_base_alpha.1 += tris;
                }
            }
            if class != SaMatClass::Opaque
                || stats.map(|(mean, low, _, _)| low > 1.0 || mean < 250.0).unwrap_or(false)
                || base_a.map(|a| a < 0.999).unwrap_or(false)
            {
                println!("MAT {aname} {:?} class={class:?} blend={} flags={:?} shader={:?} base_a={base_a:?} tex={:?} alpha(mean,low<200%,zero%,any<255%)={stats:?} tris={tris}",
                    m.name, m.blend, m.flags, m.shader_file, m.diffuse_texture);
            }
            if let Some(t) = &m.diffuse_texture {
                let key = t.chars().take(31).collect::<String>().to_ascii_lowercase();
                let tex = asset.textures.iter().find(|x| x.rgba8.is_some()
                    && x.name.chars().take(31).collect::<String>().to_ascii_lowercase() == key);
                if tex.is_some() {
                    let e = tex_use.entry(key).or_insert_with(|| (Default::default(), stats,
                        tex.and_then(|x| Some((x.width?, x.height?)))));
                    e.0.insert(match class {
                        SaMatClass::Opaque => "opaque", SaMatClass::Alpha => "alpha",
                        SaMatClass::Glass => "glass" });
                }
            }
        }
        for s in &subs {
            let mat = s.material_index.and_then(|i| asset.materials.get(i));
            let label = if mat.map(|m| m.flags.iter().any(|f| f == "decal")).unwrap_or(false) {
                "decal"
            } else {
                match mat.map(|m| sa_material_class(asset, m)) {
                    Some(SaMatClass::Opaque) => "opaque",
                    Some(SaMatClass::Alpha) => "alpha",
                    Some(SaMatClass::Glass) => "glass",
                    None => "none",
                }
            };
            let mut edges: std::collections::HashMap<(u32, u32), u32> = Default::default();
            for tri in s.indices.chunks_exact(3) {
                for (a, b) in [(tri[0], tri[1]), (tri[1], tri[2]), (tri[2], tri[0])] {
                    *edges.entry((a.min(b), a.max(b))).or_default() += 1;
                }
            }
            let open = edges.values().any(|&c| c == 1);
            let tris = s.indices.len() / 3;
            let e = sheet.entry(label).or_default();
            if open { e.0 += 1; e.1 += tris; } else { e.2 += 1; e.3 += tris; }
            if open && label == "opaque" {
                let b = crate::convert14::ir::IrBounds::from_positions(&s.positions);
                let thin_vertical = match (b.min, b.max) {
                    (Some(mn), Some(mx)) => {
                        let d = [mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2]];
                        (d[0] < 0.08 || d[1] < 0.08) && d[2] > 0.5 && d[0].max(d[1]) > 0.5
                    }
                    _ => false,
                };
                if !thin_vertical { opaque_open_not_thin.0 += 1; opaque_open_not_thin.1 += tris; }
            }
        }
    }
    println!("SUMMARY class opaque mats={} tris={} | alpha254 mats={} tris={} | glass128 mats={} tris={}",
        class_mt[0].0, class_mt[0].1, class_mt[1].0, class_mt[1].1, class_mt[2].0, class_mt[2].1);
    println!("SUMMARY alpha254_by_blend={alpha_by_blend:?} alpha_weak(low<=10%&mean>=200)={alpha_weak:?} glass_no_pixels={glass_no_pixels:?}");
    println!("SUMMARY opaque_diffuse_alpha_leak(mats,tris)={opaque_alpha_leak:?} opaque_base_alpha<1={opaque_base_alpha:?}");
    let (mut tex_opaque_alpha, mut tex_mixed_alpha, mut tex_alpha_only, mut tex_clean) =
        (0usize, 0usize, 0usize, 0usize);
    for (name, (classes, stats, dims)) in &tex_use {
        let Some((mean, low, zero, any)) = stats else { continue };
        if *any == 0.0 { tex_clean += 1; continue; }
        let near_opaque = *low < 1.0 && *mean > 250.0;
        if classes.len() == 1 && classes.contains("opaque") {
            tex_opaque_alpha += 1;
            println!("TEX opaque-only alpha tex={name} dims={dims:?} mean={mean:.1} low={low:.2}% zero={zero:.2}% any={any:.2}% near_opaque_forced_today={near_opaque}");
        } else if classes.contains("opaque") {
            tex_mixed_alpha += 1;
            println!("TEX mixed-use alpha tex={name} classes={classes:?} dims={dims:?} mean={mean:.1} low={low:.2}% zero={zero:.2}% any={any:.2}%");
        } else {
            tex_alpha_only += 1;
        }
    }
    println!("SUMMARY textures referenced_with_pixels={} clean_opaque_alpha={tex_clean} opaque_only_with_alpha={tex_opaque_alpha} mixed_use_with_alpha={tex_mixed_alpha} alpha_glass_only_with_alpha={tex_alpha_only}",
        tex_use.len());
    for (label, (os, ot, cs, ct)) in &sheet {
        println!("SUMMARY sheet {label}: open_submeshes={os} open_tris={ot} closed_submeshes={cs} closed_tris={ct}");
    }
    println!("SUMMARY opaque_open_not_thin_vertical(submeshes,tris)={opaque_open_not_thin:?} (open opaque sheets: double-sided offset copies since _v12 transparency fix)");
}
