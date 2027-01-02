//! GTA SA exporters (P14-6) — a separate adapter layer consuming the
//! IR. Writers produce DFF (RenderWare clump), TXD (texture
//! dictionary) and COL (COL2/COL3) bytes that are **proven by
//! re-reading them with the existing SA readers**
//! (`crate::assets::{dff,txd,col}`) in [`round_trip`] and in tests.
//! In-game behaviour is NOT claimed: structural validity per the
//! proven readers is what is established here.
//!
//! Safety semantics mirror Phase 8 export: writing to a folder never
//! silently overwrites — without explicit overwrite confirmation an
//! existing target is a `conflict` (atomic `create_new`); overwrite
//! requires the fingerprint (size + mtime) the user saw, writes via
//! temp file + rename, and re-checks before renaming. Basenames are
//! sanitised (no separators/traversal) and a folder inside
//! `SERVER_SAMP_CEF` (production) is refused.
//!
//! A writer that cannot prove its output returns a BLOCKED
//! diagnostic instead of a fake file.

use super::collision::{convert_collision, CollisionOptions, SaBox, SaCollision, COL_COORD_LIMIT};
use super::ir::{IrAsset, IrBounds, IrTexture};
use crate::assets::txd::{D3DFMT_A8R8G8B8, D3DFMT_DXT1};
use crate::gta5::Diagnostic;
use serde::Serialize;
use std::path::{Path, PathBuf};

/// RenderWare version word observed in SA DFF/TXD corpus fixtures.
const RW_VERSION: u32 = 0x1803_FFFF;

#[derive(Debug, Clone, Default, Serialize)]
pub struct ExportReport {
    pub format: String,
    pub bytes: usize,
    pub diagnostics: Vec<Diagnostic>,
}

fn blocked(code: &'static str, msg: String) -> Diagnostic {
    Diagnostic::new(code, msg)
}

fn chunk(kind: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + payload.len());
    out.extend(kind.to_le_bytes());
    out.extend((payload.len() as u32).to_le_bytes());
    out.extend(RW_VERSION.to_le_bytes());
    out.extend(payload);
    out
}

fn trunc_name(name: &str, max: usize, what: &str, diagnostics: &mut Vec<Diagnostic>) -> String {
    let clean: String = name.chars().map(|c| if c.is_ascii_graphic() || c == ' ' { c } else { '_' }).collect();
    if clean.len() > max {
        diagnostics.push(Diagnostic::new(
            "export_name_truncated",
            format!("{what} name '{clean}' truncated to {max} chars for SA field width"),
        ));
        clean[..max].to_string()
    } else {
        clean
    }
}

// ---------------------------------------------------------------- DFF

#[derive(Debug, Clone)]
pub struct DffOptions {
    /// LOD bucket to export when several exist ("High" preferred by
    /// default selection); `None` exports every submesh.
    pub lod: Option<String>,
    /// _v11 interior pipeline: diffuse without pixels is written
    /// untextured coloured, never a placeholder-textured white
    /// material. Generic XML export keeps the reference (external
    /// TXD expected).
    pub untextured_missing_diffuse: bool,
}

impl Default for DffOptions {
    fn default() -> Self {
        Self { lod: None, untextured_missing_diffuse: false }
    }
}

/// Select submeshes for export: explicit LOD, else "High" when the
/// asset carries several LOD buckets, else everything.
pub(crate) fn select_submeshes<'a>(asset: &'a IrAsset, opts: &DffOptions) -> Vec<&'a super::ir::IrSubmesh> {
    let usable: Vec<_> = asset
        .submeshes
        .iter()
        .filter(|s| !s.positions.is_empty() && !s.indices.is_empty())
        .collect();
    if let Some(lod) = &opts.lod {
        let picked: Vec<_> = usable.iter().copied().filter(|s| &s.lod == lod).collect();
        if !picked.is_empty() {
            return picked;
        }
    }
    let mut lods: Vec<&str> = usable.iter().map(|s| s.lod.as_str()).collect();
    lods.sort();
    lods.dedup();
    if lods.len() > 1 && lods.contains(&"High") {
        return usable.into_iter().filter(|s| s.lod == "High").collect();
    }
    usable
}

/// True when the asset carries decoded pixels for this diffuse
/// name (31-char truncated, case-insensitive — the exact name the
/// DFF references and the TXD raster carries).
fn diffuse_has_pixels(asset: &IrAsset, name: &str) -> bool {
    let key: String = name.chars().take(31).collect::<String>().to_ascii_lowercase();
    asset.textures.iter().any(|t| {
        t.rgba8.is_some()
            && t.name.chars().take(31).collect::<String>().to_ascii_lowercase() == key
    })
}

/// Diffuse alpha statistics (mean, % texels alpha<200, % texels
/// alpha<10) for the texture a material references, when pixels
/// exist. The near-zero share is what separates a real alpha
/// mask (cutout/decal holes are fully transparent texels) from
/// GTA V opaque-shader diffuse alpha, which is a specular/
/// reflectivity mask of intermediate values (_v12 audit).
fn diffuse_alpha_stats(asset: &IrAsset, name: &str) -> Option<(f32, f32, f32)> {
    let key: String = name.chars().take(31).collect::<String>().to_ascii_lowercase();
    let tex = asset.textures.iter().find(|t| {
        t.rgba8.is_some()
            && t.name.chars().take(31).collect::<String>().to_ascii_lowercase() == key
    })?;
    let rgba = tex.rgba8.as_ref()?;
    // Cache: collision verdict asks per triangle; scanning a
    // megapixel diffuse each time is minutes. Key name+len.
    thread_local! {
        static CACHE: std::cell::RefCell<std::collections::HashMap<(String, usize), (f32, f32, f32)>> =
            std::cell::RefCell::new(Default::default());
    }
    let cache_key = (key.clone(), rgba.len());
    if let Some(v) = CACHE.with(|c| c.borrow().get(&cache_key).copied()) {
        return Some(v);
    }
    let n = (rgba.len() / 4).max(1) as f32;
    let (mut sum, mut low, mut zero) = (0f32, 0f32, 0f32);
    for px in rgba.chunks_exact(4) {
        sum += px[3] as f32;
        if px[3] < 200 { low += 1.0; }
        if px[3] < 10 { zero += 1.0; }
    }
    let out = (sum / n, low / n * 100.0, zero / n * 100.0);
    CACHE.with(|c| { c.borrow_mut().insert(cache_key, out); });
    Some(out)
}

/// SA material class decided from shader class AND diffuse
/// alpha evidence (_v11, tightened _v12 after Bent: "tekstur/
/// model masih ada yang tembus"). _v12 bengkel audit (16 unique
/// assets, 322 used materials): alpha254 was 23 materials /
/// 12_531 tris, of which the locker decal (diffuse mean alpha
/// 252, 0.07% near-zero texels, 420 tris), two water-cooler
/// materials (mean 211, 21.7% texels <200 but 0% near-zero,
/// 2_976 tris) and the light table (uniform alpha 149, 0%
/// near-zero) were opaque surfaces whose GTA V diffuse alpha
/// is a specular mask, not opacity — written alpha 254 they
/// rendered see-through. A real alpha mask (plant, hedge,
/// shutter, grill, badges, leaf, bench cutout, wall-overlay/
/// sign decals) always carries >8% fully-transparent texels.
/// So alpha evidence is now: near-zero share >1% (mask holes)
/// or mean <200 (uniform translucency, e.g. streetlight glass
/// mean 149); for hash/opaque shaders only a >10% near-zero
/// mask (or a glass-named diffuse) overrides the opaque
/// shader. Glass-flag materials are glass only with pixel
/// evidence (door diff mean 80, barglass 95 stay transparent;
/// blank TV mean 255 and pixel-less glass are opaque — an
/// untextured alpha-128 plane is pure see-through).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum SaMatClass { Opaque, Alpha, Glass }

pub(crate) fn sa_material_class(asset: &IrAsset, m: &super::ir::IrMaterial) -> SaMatClass {
    // _v14: terrain blend material whose only layers are
    // height/bump/spec (no colour layer) is an opaque floor/
    // ground surface written untextured — never alpha/glass,
    // whatever the blend shader bucket says (Bent gambar2
    // purple "glass" floor).
    if m.flags.iter().any(|f| f == "terrain_no_colour_layer") {
        return SaMatClass::Opaque;
    }
    let stats = m.diffuse_texture.as_deref().and_then(|t| diffuse_alpha_stats(asset, t));
    let has_pixels = m.diffuse_texture.as_deref().map(|t| diffuse_has_pixels(asset, t)).unwrap_or(false);
    // Explicit uniform translucency from the source material
    // (matMaterialColorScale alpha <1) on an alpha shader.
    let explicit_alpha = m.base_color.map(|c| c[3]).or(m.alpha)
        .map(|a| a < 0.999).unwrap_or(false);
    if m.flags.iter().any(|f| f == "glass") {
        return match stats {
            Some((mean, _, _)) if mean < 200.0 => SaMatClass::Glass,
            _ => SaMatClass::Opaque,
        };
    }
    if !has_pixels {
        // Untextured colour, alpha 255 — unless the source
        // material itself is uniformly translucent.
        return if explicit_alpha && m.blend != "opaque" {
            SaMatClass::Alpha
        } else {
            SaMatClass::Opaque
        };
    }
    let (mean, _low_pct, zero_pct) = stats.unwrap_or((255.0, 0.0, 0.0));
    let alpha_meaningful = zero_pct > 1.0 || mean < 200.0;
    if m.blend == "alpha_blend" || m.blend == "alpha_test" {
        return if alpha_meaningful || explicit_alpha {
            SaMatClass::Alpha
        } else {
            SaMatClass::Opaque // near-opaque diffuse: opaque 255
        };
    }
    // Hash-shader materials default opaque in IR but a diffuse
    // alpha MASK (plant/hedge/shutter/grill: >10% fully
    // transparent texels) is a cutout: alpha-test it. A diffuse
    // named glass with translucent mean (streetlight glass)
    // likewise stays alpha. Spec-mask alpha (water cooler,
    // light table: intermediate values, ~0% near-zero) and
    // emissive lamps stay opaque.
    let glass_named = m.diffuse_texture.as_deref()
        .map(|t| t.to_ascii_lowercase().contains("glass")).unwrap_or(false);
    if (zero_pct > 10.0 || (glass_named && mean < 200.0))
        && m.shader_file.is_some()
        && !m.flags.iter().any(|f| f == "emissive")
    {
        return SaMatClass::Alpha;
    }
    SaMatClass::Opaque
}

/// _v11 plausible colour for diffuse-absent materials, from the
/// texture name only (city exterior: road asphalt, sidewalk,
/// kerb, building, roof, ground). Honest approximation, diagnosed;
/// never a fake texture.
fn absent_diffuse_colour(name: &str) -> [u8; 3] {
    let n = name.to_ascii_lowercase();
    if n.contains("road_damage") || n.contains("damage_dirt") { [105, 98, 88] }
    else if n.contains("roadmarkings") { [200, 200, 192] }
    else if n.contains("road_crossing") { [120, 120, 118] }
    else if n.contains("road_edge") || n.contains("roadblends") { [92, 92, 94] }
    else if n.contains("road") { [84, 84, 88] }
    else if n.contains("drains") { [60, 63, 66] }
    else if n.contains("kerbs") { [150, 148, 142] }
    else if n.contains("sidewalk") || n.contains("concrete") { [168, 165, 158] }
    else if n.contains("ground_dirt") { [115, 98, 78] }
    else if n.contains("ground_tiles") { [140, 135, 125] }
    else if n.contains("ground") { [122, 120, 114] }
    else if n.contains("roof") { [115, 112, 108] }
    else if n.contains("building") {
        let v = n.bytes().fold(0u32, |a, b| a.wrapping_mul(31).wrapping_add(b as u32));
        let base = 150 + (v % 31) as u8;
        [base, base.saturating_sub(8), base.saturating_sub(18)]
    }
    else if n.contains("walloverlay") || n.contains("wall_overlay") { [160, 158, 152] }
    else if n.contains("wall") { [150, 138, 124] }
    else if n.contains("sign") || n.contains("billboard") { [170, 168, 160] }
    else if n.contains("door") { [95, 90, 85] }
    else { [128, 128, 128] }
}

/// _v12 flicker fix (Bent _v11: tekstur/model "nge bling nge
/// bling"). _v11 wrote the reversed copy of a double-sided
/// triangle on the SAME vertices: 14_053 exact coplanar
/// opposite-winding pairs in the _v11 export (24 of 69 models),
/// so front and back faces z-fought at every distance. Decals
/// were single-sided but coplanar with the wall/bench behind
/// them, and 744 exact same-winding duplicate triangles came
/// through from the source. Now:
/// - double-sided for every open sheet (boundary edges exist),
///   glass/alpha AND opaque (_v12 transparency audit: 274 of
///   289 opaque bengkel submeshes, 174_824 tris, were open
///   sheets written single-sided because they were not
///   thin-vertical — walls/floors/ceilings/partitions were
///   see-through from behind). A closed solid (every edge
///   shared by 2 triangles; bottle, lamp shade) stays
///   single-sided — its reversed copy would double-blend
///   inside the solid. Decals stay single-sided and lifted:
///   the host surface is directly behind them.
/// - the reversed copy gets its own vertices offset
///   [`DOUBLE_SIDE_OFFSET`] behind the front face (along the
///   copy's own normal), flipped vertex normals, same UV/colour.
/// - decal vertices move [`DECAL_OFFSET`] along their averaged
///   face normal, off the surface behind them.
/// - exact duplicate triangles (same vertex set) are dropped;
///   a source reversed pair in a single-sided submesh keeps both
///   faces but the second is offset like a generated copy.
/// Result invariant, regression-tested: no two emitted
/// triangles share a vertex set, and every opposite-winding
/// pair is separated by the offset — zero coplanar pairs.
pub(crate) const DOUBLE_SIDE_OFFSET: f32 = 0.012;
/// _v14: 0.012 -> 0.030. OFFICE facade audit: gluea overlay
/// sat only 4 mm in front of the black facade panel
/// (y=-1.194 vs -1.190), inside z-fight range at distance.
/// A 30 mm decal lift gives clear separation from the host
/// panel while staying visually flush.
pub(crate) const DECAL_OFFSET: f32 = 0.030;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum SideMode { Single, Double, Decal }

/// _v14 blueprint sheets (BG_blueprint, 3 copies in bengkel):
/// the offset reversed copy of a printed sheet reads mirrored
/// from behind, and one sheet's UV u increases toward the
/// viewer's left (mirrored from the front). Blueprint submeshes
/// are therefore single-sided (no mirror copy; the back faces
/// a wall) and a front-mirrored sheet gets u flipped (see
/// [`blueprint_uv_mirrored`]). Other posters are untouched.
/// _v15: blueprint is Decal mode, not Single — Single got no
/// [`DECAL_OFFSET`] lift, so the sheet sat only ~8 mm in front
/// of the board behind it (z-fight range); Decal lifts it
/// 30 mm along its face normal (toward the room), giving
/// >= 38 mm separation, still single-sided, no mirror copy.
/// The u flip is per connected sheet component, not per
/// submesh: bengkel's small sheet is front-mirrored while the
/// large sheet in the same submesh is correct.
pub(crate) fn is_blueprint_submesh(asset: &IrAsset, s: &super::ir::IrSubmesh) -> bool {
    s.material_index.and_then(|i| asset.materials.get(i))
        .and_then(|m| m.diffuse_texture.as_deref())
        .map(|t| t.to_ascii_lowercase().contains("blueprint"))
        .unwrap_or(false)
}

/// True when a blueprint sheet's u decreases toward the
/// viewer's right (texture mirrored from the front). Viewer
/// right = up x face-normal (average winding normal);
/// covariance of u against position along that axis decides.
/// Guarded to single-sheet UV ranges (u span <= 1.01) so tiled
/// surfaces never flip.
pub(crate) fn blueprint_uv_mirrored(s: &super::ir::IrSubmesh) -> bool {
    blueprint_flip_vertices(s).iter().any(|f| *f)
}

/// _v15 per-vertex blueprint u-flip: connected sheet components
/// (shared vertex indices) are judged separately — bengkel's
/// small sheet is front-mirrored, the large sheet in the same
/// submesh is correct, so a per-submesh flip would mirror the
/// large sheet. Returns one bool per position.
pub(crate) fn blueprint_flip_vertices(s: &super::ir::IrSubmesh) -> Vec<bool> {
    let nv = s.positions.len();
    let mut flip = vec![false; nv];
    if s.uvs.len() != nv || nv == 0 {
        return flip;
    }
    // Union-find over vertices joined by a triangle.
    let mut parent: Vec<usize> = (0..nv).collect();
    fn find(parent: &mut [usize], mut x: usize) -> usize {
        while parent[x] != x {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        x
    }
    let mut used = vec![false; nv];
    for tri in s.indices.chunks_exact(3) {
        if tri.iter().any(|&i| i as usize >= nv) { continue; }
        for &i in tri { used[i as usize] = true; }
        let (a, b, c) = (tri[0] as usize, tri[1] as usize, tri[2] as usize);
        for (x, y) in [(a, b), (b, c)] {
            let (rx, ry) = (find(&mut parent, x), find(&mut parent, y));
            if rx != ry { parent[rx] = ry; }
        }
    }
    let mut components: std::collections::HashMap<usize, Vec<usize>> = Default::default();
    for i in 0..nv {
        if used[i] {
            let r = find(&mut parent, i);
            components.entry(r).or_default().push(i);
        }
    }
    for verts in components.values() {
        if sheet_component_mirrored(s, verts) {
            for &i in verts { flip[i] = true; }
        }
    }
    flip
}

/// Mirrored-front test for one sheet component (see
/// [`blueprint_uv_mirrored`]).
fn sheet_component_mirrored(s: &super::ir::IrSubmesh, verts: &[usize]) -> bool {
    let in_comp: std::collections::HashSet<usize> = verts.iter().copied().collect();
    let (mut umin, mut umax) = (f32::INFINITY, f32::NEG_INFINITY);
    for &i in verts { umin = umin.min(s.uvs[i][0]); umax = umax.max(s.uvs[i][0]); }
    if !(0.05..=1.01).contains(&(umax - umin)) {
        return false;
    }
    // Average winding normal over the component's triangles.
    let mut n = [0.0f32; 3];
    for tri in s.indices.chunks_exact(3) {
        if tri.iter().any(|&i| !in_comp.contains(&(i as usize))) { continue; }
        let (a, b, c) = (s.positions[tri[0] as usize],
                         s.positions[tri[1] as usize],
                         s.positions[tri[2] as usize]);
        let u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
        let v = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
        n[0] += u[1]*v[2]-u[2]*v[1];
        n[1] += u[2]*v[0]-u[0]*v[2];
        n[2] += u[0]*v[1]-u[1]*v[0];
    }
    let nl = (n[0]*n[0] + n[1]*n[1] + n[2]*n[2]).sqrt();
    if nl < 1e-9 { return false; }
    let n = [n[0]/nl, n[1]/nl, n[2]/nl];
    // right = up x n; near-horizontal sheet: no viewer right.
    let r = [-n[1], n[0], 0.0];
    let rl = (r[0]*r[0] + r[1]*r[1]).sqrt();
    if rl < 0.2 { return false; }
    let r = [r[0]/rl, r[1]/rl, 0.0];
    let count = verts.len() as f32;
    let (mut mean_x, mut mean_u) = (0.0f32, 0.0f32);
    for &i in verts {
        mean_x += s.positions[i][0]*r[0] + s.positions[i][1]*r[1];
        mean_u += s.uvs[i][0];
    }
    mean_x /= count; mean_u /= count;
    let (mut cov, mut var_x) = (0.0f32, 0.0f32);
    for &i in verts {
        let dx = s.positions[i][0]*r[0] + s.positions[i][1]*r[1] - mean_x;
        cov += dx * (s.uvs[i][0] - mean_u);
        var_x += dx * dx;
    }
    var_x > 0.01 && cov < 0.0
}

fn side_mode(asset: &IrAsset, s: &super::ir::IrSubmesh) -> SideMode {
    let mat = s.material_index.and_then(|i| asset.materials.get(i));
    if mat.map(|m| m.flags.iter().any(|f| f == "decal")).unwrap_or(false) {
        return SideMode::Decal;
    }
    if is_blueprint_submesh(asset, s) {
        // _v15: Decal (single-sided + DECAL_OFFSET lift off
        // the board behind), not Single (no lift, ~8 mm gap).
        return SideMode::Decal;
    }
    // Open sheet only, whatever the material class: a closed
    // solid has every undirected edge shared by exactly 2
    // triangles and needs no back faces; an open opaque sheet
    // (wall/floor/ceiling/partition) is see-through from
    // behind without the offset reversed copy.
    let mut edges: std::collections::HashMap<(u32, u32), u32> = Default::default();
    for tri in s.indices.chunks_exact(3) {
        for (a, b) in [(tri[0], tri[1]), (tri[1], tri[2]), (tri[2], tri[0])] {
            *edges.entry((a.min(b), a.max(b))).or_default() += 1;
        }
    }
    if edges.values().any(|&c| c == 1) {
        SideMode::Double
    } else {
        SideMode::Single
    }
}

/// Vertices write_dff will emit for this submesh: source plus
/// one shared offset copy per used vertex when double-sided
/// (upper bound; source reversed pairs in single-sided
/// submeshes add at most the same). Split packing must budget
/// this, not the source count, or a part under the source cap
/// can exceed the u16 geometry cap once copies are added.
pub(crate) fn effective_vertices(asset: &IrAsset, s: &super::ir::IrSubmesh) -> usize {
    // _v15 marks: dropped visual triangles emit nothing;
    // suppressed antiparallel copies emit no copy vertices.
    // Base positions are still emitted in Double/Single mode
    // (write_dff pushes every source vertex), so they stay in
    // the budget; Decal emits per-face vertices only.
    let tris = s.indices.len() / 3;
    let dropped = (0..tris)
        .filter(|&i| super::ir::IrSubmesh::tri_marked(&s.drop_visual, i)).count();
    let suppressed = (0..tris).filter(|&i| {
        super::ir::IrSubmesh::tri_marked(&s.suppress_backface_copy, i)
            && !super::ir::IrSubmesh::tri_marked(&s.drop_visual, i)
    }).count();
    match side_mode(asset, s) {
        // _v13: copy vertices are per-face (3 per triangle),
        // offset along the exact face normal — shared averaged-
        // normal copies warped at edges and separation shrank
        // to ~0, leaving flicker (audit _v12: overlap <=2mm).
        SideMode::Double => {
            s.positions.len() + 3 * (tris - dropped - suppressed)
        }
        SideMode::Decal => 3 * (tris - dropped),
        SideMode::Single => s.positions.len(),
    }
}

/// Triangles write_dff will emit for this submesh (double-sided
/// open sheets emit the offset reversed copy too). Part packing
/// budgets this against the per-material DL cap, not the source
/// count, or a double-sided part can carry twice the proven
/// per-material triangle count.
pub(crate) fn emitted_triangles(asset: &IrAsset, s: &super::ir::IrSubmesh) -> usize {
    let tris = s.indices.len() / 3;
    let dropped = (0..tris)
        .filter(|&i| super::ir::IrSubmesh::tri_marked(&s.drop_visual, i)).count();
    match side_mode(asset, s) {
        SideMode::Double => {
            let suppressed = (0..tris).filter(|&i| {
                super::ir::IrSubmesh::tri_marked(&s.suppress_backface_copy, i)
                    && !super::ir::IrSubmesh::tri_marked(&s.drop_visual, i)
            }).count();
            2 * (tris - dropped) - suppressed
        }
        _ => tris - dropped,
    }
}

/// _v15 antiparallel sheet-pair copy suppression (Bent
/// blackboard: writing sheet BG_blackboard 2.80x1.86 facing
/// the room, blank back sheet prop_chrome_dirty_02 2.86x1.93
/// 11.7 mm behind it; DOUBLE_SIDE_OFFSET 12 mm > 11.7 mm, so
/// the back sheet's generated reversed copy landed 0.3 mm IN
/// FRONT of the writing sheet and covered it with the blank
/// side). Generic rule, detected per entity before part
/// splitting: triangle pairs from DIFFERENT submeshes,
/// normals antiparallel (dot < -0.98), plane
/// distance 2..20 mm, projected overlap > 50% of the smaller
/// triangle. Double-sided triangles of the pair are marked
/// `suppress_backface_copy` (front faces only — together the
/// pair already forms the two visible sides of the board).
/// DOUBLE_SIDE_OFFSET itself is unchanged. Returns
/// (qualifying pairs, newly marked triangles).
///
/// _v15 audit correction: the partner sheet need not itself
/// be double-sided. In the real bengkel export the writing
/// sheet's submesh is a closed solid (Single, no copy) while
/// the blank back sheet is an open Double sheet — requiring
/// both Double missed the actual board and the chrome copy
/// still landed 0.28 mm in front of the writing. Partners of
/// any side mode qualify; only Double triangles (the ones
/// that generate a copy) are marked.
pub(crate) fn mark_antiparallel_sheet_pairs(asset: &mut IrAsset) -> (usize, usize) {
    struct TriRec {
        submesh: usize,
        tri: usize,
        double: bool,
        pts: [[f32; 3]; 3],
        normal: [f32; 3],
        area: f32,
        centroid: [f32; 3],
    }
    // Selected submesh indices (same selection write_dff uses).
    let selected: Vec<usize> = {
        let refs = select_submeshes(asset, &DffOptions::default());
        asset.submeshes.iter().enumerate()
            .filter(|(_, s)| refs.iter().any(|r| std::ptr::eq(*r, *s)))
            .map(|(i, _)| i).collect()
    };
    let mut recs: Vec<TriRec> = Vec::new();
    for &si in &selected {
        let s = &asset.submeshes[si];
        let double = side_mode(asset, s) == SideMode::Double;
        for (ti, tri) in s.indices.chunks_exact(3).enumerate() {
            if super::ir::IrSubmesh::tri_marked(&s.drop_visual, ti)
                || tri.iter().any(|&i| i as usize >= s.positions.len()) {
                continue;
            }
            let pts = [s.positions[tri[0] as usize],
                       s.positions[tri[1] as usize],
                       s.positions[tri[2] as usize]];
            let u = [pts[1][0]-pts[0][0], pts[1][1]-pts[0][1], pts[1][2]-pts[0][2]];
            let v = [pts[2][0]-pts[0][0], pts[2][1]-pts[0][1], pts[2][2]-pts[0][2]];
            let n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
            let da = (n[0]*n[0] + n[1]*n[1] + n[2]*n[2]).sqrt();
            if da < 1e-9 { continue; }
            recs.push(TriRec {
                submesh: si, tri: ti, double, pts,
                normal: [n[0]/da, n[1]/da, n[2]/da],
                area: da / 2.0,
                centroid: [(pts[0][0]+pts[1][0]+pts[2][0]) / 3.0,
                           (pts[0][1]+pts[1][1]+pts[2][1]) / 3.0,
                           (pts[0][2]+pts[1][2]+pts[2][2]) / 3.0],
            });
        }
    }
    // Spatial hash by 1 m cells over triangle bboxes.
    let mut grid: std::collections::HashMap<(i32, i32, i32), Vec<usize>> =
        Default::default();
    for (ri, r) in recs.iter().enumerate() {
        let mut mn = [i32::MAX; 3];
        let mut mx = [i32::MIN; 3];
        for p in &r.pts {
            for k in 0..3 {
                mn[k] = mn[k].min(p[k].floor() as i32);
                mx[k] = mx[k].max(p[k].floor() as i32);
            }
        }
        // Cap cell fan-out for huge triangles; they still meet
        // partners through the partner's own cells only if the
        // partner is inserted — a huge-vs-huge pair could be
        // missed, accepted (board/roof sheets are metres, not
        // tens of metres, per triangle).
        if (0..3).any(|k| mx[k] - mn[k] > 24) { continue; }
        for cx in mn[0]..=mx[0] {
            for cy in mn[1]..=mx[1] {
                for cz in mn[2]..=mx[2] {
                    grid.entry((cx, cy, cz)).or_default().push(ri);
                }
            }
        }
    }
    let mut seen: std::collections::HashSet<(usize, usize)> = Default::default();
    let mut pairs = 0usize;
    let mut to_mark: Vec<(usize, usize)> = Vec::new();
    for idxs in grid.values() {
        for ii in 0..idxs.len() {
            for jj in (ii + 1)..idxs.len() {
                let (ai, bi) = (idxs[ii], idxs[jj]);
                let key = (ai.min(bi), ai.max(bi));
                if !seen.insert(key) { continue; }
                let (a, b) = (&recs[ai], &recs[bi]);
                if a.submesh == b.submesh { continue; }
                if !a.double && !b.double { continue; }
                let dot = a.normal[0]*b.normal[0] + a.normal[1]*b.normal[1]
                    + a.normal[2]*b.normal[2];
                if dot >= -0.98 { continue; }
                let dist = ((b.centroid[0]-a.centroid[0]) * a.normal[0]
                    + (b.centroid[1]-a.centroid[1]) * a.normal[1]
                    + (b.centroid[2]-a.centroid[2]) * a.normal[2]).abs();
                if !(0.002..=0.020).contains(&dist) { continue; }
                let overlap = projected_overlap_area(a.pts, b.pts, a.normal);
                if overlap > 0.5 * a.area.min(b.area) {
                    pairs += 1;
                    if a.double { to_mark.push((a.submesh, a.tri)); }
                    if b.double { to_mark.push((b.submesh, b.tri)); }
                }
            }
        }
    }
    let mut marked = 0usize;
    for (si, ti) in to_mark {
        let s = &mut asset.submeshes[si];
        s.ensure_tri_marks();
        if !s.suppress_backface_copy[ti] {
            s.suppress_backface_copy[ti] = true;
            marked += 1;
        }
    }
    (pairs, marked)
}

/// Area of triangle `t1` clipped by triangle `t2` after
/// projecting both onto the plane with normal `n`
/// (Sutherland–Hodgman in a plane basis).
fn projected_overlap_area(t1: [[f32; 3]; 3], t2: [[f32; 3]; 3], n: [f32; 3]) -> f32 {
    let axis = (0..3).min_by(|&a, &b| n[a].abs().partial_cmp(&n[b].abs())
        .unwrap_or(std::cmp::Ordering::Equal)).unwrap_or(0);
    let mut reference = [0.0f32; 3];
    reference[axis] = 1.0;
    let u_raw = [n[1]*reference[2]-n[2]*reference[1],
                 n[2]*reference[0]-n[0]*reference[2],
                 n[0]*reference[1]-n[1]*reference[0]];
    let ul = (u_raw[0]*u_raw[0] + u_raw[1]*u_raw[1] + u_raw[2]*u_raw[2]).sqrt();
    if ul < 1e-9 { return 0.0; }
    let u = [u_raw[0]/ul, u_raw[1]/ul, u_raw[2]/ul];
    let v = [n[1]*u[2]-n[2]*u[1], n[2]*u[0]-n[0]*u[2], n[0]*u[1]-n[1]*u[0]];
    let proj = |t: [[f32; 3]; 3]| -> Vec<[f32; 2]> {
        t.iter().map(|p| [
            p[0]*u[0] + p[1]*u[1] + p[2]*u[2],
            p[0]*v[0] + p[1]*v[1] + p[2]*v[2],
        ]).collect()
    };
    let signed = |poly: &[[f32; 2]]| -> f32 {
        (0..poly.len()).map(|i| {
            let a = poly[i];
            let b = poly[(i + 1) % poly.len()];
            a[0]*b[1] - b[0]*a[1]
        }).sum::<f32>() / 2.0
    };
    let mut poly = proj(t1);
    let mut clip = proj(t2);
    if signed(&clip) < 0.0 { clip.reverse(); }
    for i in 0..3 {
        let a = clip[i];
        let b = clip[(i + 1) % 3];
        let edge = [b[0]-a[0], b[1]-a[1]];
        let side = |p: [f32; 2]| edge[0]*(p[1]-a[1]) - edge[1]*(p[0]-a[0]);
        let mut out: Vec<[f32; 2]> = Vec::new();
        if poly.is_empty() { break; }
        for j in 0..poly.len() {
            let cur = poly[j];
            let prev = poly[(j + poly.len() - 1) % poly.len()];
            let (dc, dp) = (side(cur), side(prev));
            if (dc >= -1e-9) != (dp >= -1e-9) {
                let t = if (dp - dc).abs() < 1e-12 { 0.0 } else { dp / (dp - dc) };
                out.push([prev[0] + (cur[0]-prev[0]) * t,
                          prev[1] + (cur[1]-prev[1]) * t]);
            }
            if dc >= -1e-9 { out.push(cur); }
        }
        poly = out;
    }
    if poly.len() < 3 { 0.0 } else { signed(&poly).abs() }
}

/// Unit face normal from winding (the culling-facing direction),
/// `None` for a degenerate triangle.
fn face_normal(positions: &[[f32; 3]], tri: [u32; 3]) -> Option<[f32; 3]> {
    let (a, b, c) = (
        positions[tri[0] as usize],
        positions[tri[1] as usize],
        positions[tri[2] as usize],
    );
    let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ];
    let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
    (len > 0.0).then(|| [n[0] / len, n[1] / len, n[2] / len])
}

fn write_material(asset: &IrAsset, material_index: Option<usize>, untextured_missing: bool, diagnostics: &mut Vec<Diagnostic>) -> Vec<u8> {
    let mat = material_index.and_then(|i| asset.materials.get(i));
    let (mut color, texture_name, ambient, diffuse) = match mat {
        Some(m) => {
            let c = m.base_color.unwrap_or([1.0, 1.0, 1.0, m.alpha.unwrap_or(1.0)]);
            let byte = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
            // A diffuse reference whose pixels are absent from the
            // source (bengkel nxg_im_branches_44b, 170 tris) would
            // point at a raster the TXD does not contain -> SA
            // renders it white/missing. Write it untextured with a
            // neutral grey instead, honestly diagnosed. A material
            // with no diffuse at all (hash shader) likewise gets
            // mid-grey, not blown-out white.
            let texture_name = match &m.diffuse_texture {
                // Keep the reference when the asset carries no
                // pixel textures at all (XML/metadata-only asset,
                // external TXD expected); drop it only when other
                // textures have pixels but this one is absent from
                // the source (bengkel nxg_im_branches_44b).
                // _v11: keep reference only when pixels exist or
                // the texture is declared in the asset (XML
                // metadata, external TXD); a diffuse name with no
                // entry at all (city exterior) is untextured.
                Some(t) if diffuse_has_pixels(asset, t)
                    || (!untextured_missing
                        && (asset.textures.is_empty()
                            || asset.textures.iter().any(|x| x.name.eq_ignore_ascii_case(t)))) => {
                    Some(trunc_name(t, 31, "texture", diagnostics))
                }
                Some(t) => {
                    diagnostics.push(Diagnostic::new(
                        "export_dff_texture_missing_untextured",
                        format!("diffuse texture '{t}' has no pixels in the asset; material written untextured (neutral grey) instead of referencing a raster the TXD does not contain"),
                    ));
                    None
                }
                None => None,
            };
            let mut color = [byte(c[0]), byte(c[1]), byte(c[2]), byte(c[3])];
            if texture_name.is_none() {
                // _v9: untextured (diffuse pixels absent from the
                // source, or no diffuse at all) is ALWAYS neutral
                // grey 128, whatever matMaterialColorScale says.
                // _v8 kept a white base_color here, so exterior
                // city surfaces (47 absent diffuse names) rendered
                // white multiplied by blend-mask vertex colours —
                // the neon orange/pink planes in Bent's video.
                // 128 (not _v8's 160) with neutral prelit 104
                // lands mid-grey under SA daylight, road-like.
                // _v14: terrain material with no colour layer
                // (height map excluded) gets opaque concrete
                // floor-context colour, not neutral grey and
                // never the magenta height pixels.
                let rgb = if m.flags.iter().any(|f| f == "terrain_no_colour_layer") {
                    [168, 165, 158]
                } else {
                    m.diffuse_texture.as_deref().map(absent_diffuse_colour).unwrap_or([128, 128, 128])
                };
                color = [rgb[0], rgb[1], rgb[2], 255];
            }
            // _v7 SA material classes: alpha_blend (glass/decal/
            // alpha) and alpha_test (cutout) get material alpha
            // capped at 254 so SA renders them in the transparent
            // pass and the TXD texture alpha shapes the surface
            // (glass diff alpha ~80, decal/cutout alpha masks);
            // opaque materials keep alpha 255 untouched. Emissive
            // is ambient-only (diffuse 0): self-lit, no directional
            // shading, paired with white prelit in write_dff.
            // _v11: alpha 254 only for evidence-backed alpha
            // class; opaque sungguhan alpha 255.
            let class = sa_material_class(asset, m);
            if class == SaMatClass::Alpha {
                // 254 puts the surface in SA's transparent pass
                // and lets the TXD alpha shape it; an explicit
                // uniform source alpha below that is kept.
                color[3] = color[3].min(254);
            } else if class == SaMatClass::Opaque {
                // Opaque sungguhan 255, always (_v12): an
                // explicit base_color alpha on an opaque shader
                // is not opacity in GTA V, and keeping it wrote
                // see-through material alpha on solid surfaces.
                color[3] = 255;
            }
            // _v10: glass is neutral transparent. Bent _v9
            // screenshots: door glass rendered opaque pink —
            // material alpha 254 left transparency to the TXD
            // alpha alone. Glass gets a neutral pale tint and
            // material alpha 128 so it is see-through even if
            // the raster alpha is ignored by the client.
            if class == SaMatClass::Glass {
                color = [210, 220, 225, 224]; // _v13: 128 x diffuse mean 80 = ~40 effective, near-invisible
            }
            let emissive = m.flags.iter().any(|f| f == "emissive");
            (
                color,
                texture_name,
                1.0f32,
                if emissive { 0.0f32 } else { 1.0f32 },
            )
        }
        None => ([255, 255, 255, 255], None, 1.0, 1.0),
    };
    let _ = &mut color;
    let mut st = Vec::with_capacity(28);
    st.extend(0u32.to_le_bytes()); // flags
    st.extend(color);
    st.extend(0u32.to_le_bytes()); // unused
    st.extend((texture_name.is_some() as u32).to_le_bytes()); // isTextured
    st.extend(ambient.to_le_bytes()); // ambient
    st.extend(0.0f32.to_le_bytes()); // specular
    st.extend(diffuse.to_le_bytes()); // diffuse
    let mut payload = chunk(0x01, &st);
    if let Some(name) = texture_name {
        // Texture chunk matching known-good SA/DL DFFs (wallzzz.dff
        // from the official 0.3.DL server package, diffed 2026-12-30
        // after the DL client rejected our DFF with Error 44007:0x6):
        // struct (filtering word 0x00010106 as in wallzzz), name
        // string NUL-padded to a multiple of 4, mask string (4 zero
        // bytes when no mask), empty extension. The previous writer
        // omitted the mask string and extension entirely.
        let mut name_bytes = name.into_bytes();
        name_bytes.push(0);
        while name_bytes.len() % 4 != 0 {
            name_bytes.push(0);
        }
        let tex_payload = [
            chunk(0x01, &0x0001_0106u32.to_le_bytes()),
            chunk(0x02, &name_bytes),
            chunk(0x02, &[0u8; 4]),
            chunk(0x03, &[]),
        ]
        .concat();
        payload.extend(chunk(0x06, &tex_payload));
    }
    payload.extend(chunk(0x03, &[])); // extension (empty)
    chunk(0x07, &payload)
}

/// DFF triangle indices are u16: one RW geometry holds at most
/// this many vertices.
pub const DFF_MAX_VERTICES: usize = 65_536;

/// Per-BinMesh-split caps for the SA-MP DL validator. Evidence
/// (bengkel _v2 in-game, 2027-01-01): the only two rejected models
/// (room1 part1/part2, Error(44017) Deleting) were also the only
/// ones with a single material split above 8_192 triangles
/// (16_364 and 8_206 tris; 23_420 and 21_600 unique vertices),
/// while every accepted model stayed at or below 6_826 tris /
/// 13_686 unique vertices per split (room3/shell) even when the
/// whole DFF was larger (room3: 46_644 verts, 55 materials).
/// The true validator limit sits somewhere between the accepted
/// maxima and the rejected minima; rather than guess a boundary
/// value, splits are capped at exactly the largest accepted
/// observations (6_826 tris / 13_686 unique vertices), so every
/// emitted split is inside the proven-accepted envelope.
/// Material index groups are chunked into multiple BinMesh splits
/// (same material index repeated, as native RW mesh lists do).
/// Triangle material indices in the geometry struct are unchanged.
pub const BINMESH_SPLIT_MAX_TRIANGLES: usize = 6_826;
pub const BINMESH_SPLIT_MAX_UNIQUE_VERTICES: usize = 13_686;

/// Why a derived-collision triangle was kept or dropped (_v9).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CollisionTriVerdict {
    KeptStructural,
    DroppedAlphaClass,   // decal / cutout / alpha-blend
    DroppedGlass,        // transparent panes: invisible walls
    DroppedEmissive,     // lamps / light fixtures
    DroppedCeiling,      // downward-facing underside / plafon
    DroppedSmallProp,    // small triangle: prop detail
    DroppedVertical,     // _v10: wall/prop side — invisible wall
    KeptGlassPanel,      // _v14: large glass partition/window panel
}

/// _v9 structural-only derived collision (Bent 2027-01-02:
/// "ada beberapa tembok tak terlihat di dalam bengkelnya"),
/// _v10 floor-only, _v12 floor-complete (Bent _v11: still
/// invisible walls AND falling through the floor under the
/// map). Audit 2027-01-02 (grid/barycentric sampling of visual
/// floor nz > 0.5 vs exported collision union, bengkel):
/// ground band 96.83%, upper band 95.66%, room4 only 25.12%;
/// uncovered samples were overwhelmingly verdict `small`
/// (area < 0.02 m2: subdivided stair treads / floor strips,
/// e.g. room5 strip 1,983 samples, room4 161/215) and `alpha`
/// (alpha-class floor material, room1 1,118 + room2 867
/// samples with no opaque floor beneath). A horizontal
/// triangle cannot be an invisible WALL: alpha/glass/small
/// upward triangles are floor, tread, ramp or prop top at
/// their visual height, so _v12 keeps every upward triangle
/// (nz > 0.5, area >= 0.002 m2) except emissive lamp tops
/// (shell emissive uncovered = sign/lamp tops at z 2.77, not
/// walkable floor). Vertical/ceiling rules unchanged: no
/// derived wall collision at all, perimeter from shell YBN.
/// Shell keeps its real YBN collision; this is only the
/// derived fallback/supplement. Still derived, diagnosed.
pub fn collision_triangle_verdict(
    asset: &IrAsset,
    submesh: &super::ir::IrSubmesh,
    tri: [u32; 3],
) -> CollisionTriVerdict {
    let (a, b, c) = (
        submesh.positions[tri[0] as usize],
        submesh.positions[tri[1] as usize],
        submesh.positions[tri[2] as usize],
    );
    let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ];
    let double_area = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
    if double_area == 0.0 {
        return CollisionTriVerdict::DroppedSmallProp;
    }
    let nz = n[2] / double_area;
    if nz < -0.5 {
        return CollisionTriVerdict::DroppedCeiling;
    }
    let mat = submesh.material_index.and_then(|i| asset.materials.get(i));
    if nz > 0.5 {
        // _v12 floor-complete (see above): upward = floor /
        // tread / ramp / prop top regardless of alpha/glass
        // class or small area; only emissive lamp tops and
        // sub-0.002 m2 slivers stay non-colliding. Stair step
        // height is then the visual riser height (treads kept,
        // risers vertical-dropped), ramps keep their slope.
        if let Some(m) = mat {
            if m.flags.iter().any(|f| f == "emissive") {
                return CollisionTriVerdict::DroppedEmissive;
            }
        }
        return if double_area / 2.0 >= 0.002 {
            CollisionTriVerdict::KeptStructural
        } else {
            CollisionTriVerdict::DroppedSmallProp
        };
    }
    // _v10: derived collision is FLOOR ONLY. Vertical glass /
    // alpha / emissive keep their specific verdicts for audit
    // statistics; every other vertical triangle is dropped so
    // room geometry carries no derived wall collision at all.
    // _v14 exception (Bent: tembus kaca partisi x=-13.83, YBN
    // berlubang di partisi kaca): a LARGE glass panel submesh
    // (partition/window: height and horizontal span >= 0.8 m)
    // in a non-door asset keeps its vertical triangles as
    // collision — the pane is visible, so this is not an
    // invisible wall. Door assets (archetype/provenance name
    // contains "door") keep no panel collision, so doorways
    // stay passable until a door script exists; small glass
    // (bottles, streetlight, barglass) stays dropped.
    if let Some(m) = mat {
        if m.flags.iter().any(|f| f == "glass")
            || sa_material_class(asset, m) == SaMatClass::Glass
        {
            let door_asset = asset.name.as_deref().unwrap_or_default()
                    .to_ascii_lowercase().contains("door")
                || asset.provenance.source.to_ascii_lowercase().contains("door");
            let computed;
            let b = if submesh.bounds.min.is_some() && submesh.bounds.max.is_some() {
                &submesh.bounds
            } else {
                computed = super::ir::IrBounds::from_positions(&submesh.positions);
                &computed
            };
            let large_panel = match (b.min, b.max) {
                (Some(mn), Some(mx)) => {
                    mx[2] - mn[2] >= 0.8
                        && (mx[0] - mn[0]).max(mx[1] - mn[1]) >= 0.8
                }
                _ => false,
            };
            return if !door_asset && large_panel && double_area / 2.0 >= 0.002 {
                CollisionTriVerdict::KeptGlassPanel
            } else {
                CollisionTriVerdict::DroppedGlass
            };
        }
        if m.flags.iter().any(|f| f == "emissive") {
            return CollisionTriVerdict::DroppedEmissive;
        }
        if sa_material_class(asset, m) != SaMatClass::Opaque {
            return CollisionTriVerdict::DroppedAlphaClass;
        }
    }
    CollisionTriVerdict::DroppedVertical
}

/// Honest fallback collision when the source carries none (or its
/// real collision cannot be written): structural triangles of
/// the part's own geometry only (see
/// [`collision_triangle_verdict`]), so floors/walls/ramps stay
/// solid and door gaps stay open, without glass/prop/ceiling
/// invisible walls. Vertices are compacted to kept triangles.
/// Oversized geometry falls back to per-submesh AABB boxes
/// (`collision_derived_aabb_box`). SA-MP DL requires collision
/// embedded in the DFF, so an empty extension is rejected.
fn derived_geometry_collision(
    asset: &IrAsset,
    submeshes: &[&super::ir::IrSubmesh],
) -> Option<SaCollision> {
    use super::collision::SaFace;
    // Collect kept triangles first (positions + area): _v12
    // floor-complete verdict keeps many more small/alpha floor
    // triangles, so exceeding the COL u16 caps must degrade to
    // largest-area-first selection, never to None (which used
    // to become a minimal 2 cm box = a hole in the floor).
    let mut kept: Vec<([[f32; 3]; 3], f32)> = Vec::new();
    for s in submeshes {
        if s.positions.iter().any(|p| {
            p.iter().any(|c| !c.is_finite() || c.abs() > COL_COORD_LIMIT)
        }) {
            continue; // outside COL i16/128 range: skip submesh
        }
        for (ti, tri) in s.indices.chunks_exact(3).enumerate() {
            if tri[0] == tri[1] || tri[1] == tri[2] || tri[0] == tri[2] {
                continue; // degenerate
            }
            // _v15 portal guard / prop-top filter marks: the
            // supplement path uses this same derived set, so
            // portal openings stay empty in both.
            if super::ir::IrSubmesh::tri_marked(&s.drop_derived_collision, ti)
                || super::ir::IrSubmesh::tri_marked(&s.drop_visual, ti) {
                continue;
            }
            if !matches!(
                collision_triangle_verdict(asset, s, [tri[0], tri[1], tri[2]]),
                CollisionTriVerdict::KeptStructural
                    | CollisionTriVerdict::KeptGlassPanel
            ) {
                continue;
            }
            let t = [
                s.positions[tri[0] as usize],
                s.positions[tri[1] as usize],
                s.positions[tri[2] as usize],
            ];
            let u = [t[1][0]-t[0][0], t[1][1]-t[0][1], t[1][2]-t[0][2]];
            let v = [t[2][0]-t[0][0], t[2][1]-t[0][1], t[2][2]-t[0][2]];
            let n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
            let area = (n[0]*n[0] + n[1]*n[1] + n[2]*n[2]).sqrt() / 2.0;
            kept.push((t, area));
        }
    }
    if kept.is_empty() {
        return None;
    }
    if kept.len() > 65_535 {
        kept.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        kept.truncate(65_535);
    }
    // Compact vertices (exact-position dedup) under the u16 cap;
    // a triangle that would overflow is skipped, not fatal.
    let mut vertices: Vec<[f32; 3]> = Vec::new();
    let mut faces: Vec<SaFace> = Vec::new();
    let mut remap: std::collections::HashMap<[u32; 3], u32> = Default::default();
    for (t, _) in &kept {
        let new_verts = t.iter()
            .filter(|p| !remap.contains_key(&[p[0].to_bits(), p[1].to_bits(), p[2].to_bits()]))
            .count();
        if vertices.len() + new_verts > 65_536 {
            continue;
        }
        let mut idx = [0u32; 3];
        for (k, p) in t.iter().enumerate() {
            idx[k] = *remap
                .entry([p[0].to_bits(), p[1].to_bits(), p[2].to_bits()])
                .or_insert_with(|| {
                    vertices.push(*p);
                    (vertices.len() - 1) as u32
                });
        }
        faces.push(SaFace { indices: idx, material: 0, light: 0 });
    }
    if faces.is_empty() {
        return None;
    }
    let bounds = IrBounds::from_positions(&vertices);
    Some(SaCollision { vertices, faces, bounds, ..Default::default() })
}

/// Clump extension carrying embedded COL3 (`0x253F2FF`, the layout
/// in wallzzz.dff / the proven p14test+shell DFFs). Real source
/// collision is used when present and writable; otherwise the
/// derived AABB box above is embedded so every exported DFF has
/// collision. Only if even the derived box cannot be written does
/// the extension stay empty, with a diagnostic.
fn embedded_col3_ext(
    asset: &IrAsset,
    submeshes: &[&super::ir::IrSubmesh],
    diagnostics: &mut Vec<Diagnostic>,
) -> Vec<u8> {
    let name = asset.name.as_deref().unwrap_or("converted");
    if let Some(collision) = &asset.collision {
        let (mut sa, _metrics) = convert_collision(collision, CollisionOptions::default());
        // _v11: supplement real YBN with derived visual floor
        // triangles it misses (audit: upper west strip 2.3 m2
        // visual floor without collision). _v12: dedup only
        // against YBN FLOOR faces (a wall-face centroid near a
        // floor centroid used to suppress the supplement),
        // compact only added vertices, respect COL u16 caps
        // (largest first; overflow used to fail write_col and
        // lose the whole YBN), and grow sa.bounds to cover the
        // supplement (broadphase must not skip patched floor).
        if let Some(derived) = derived_geometry_collision(asset, submeshes) {
            let centroid = |verts: &[[f32; 3]], idx: [u32; 3]| {
                let mut c = [0f32; 3];
                for i in idx { for k in 0..3 { c[k] += verts[i as usize][k] / 3.0; } }
                c
            };
            let face_nz = |verts: &[[f32; 3]], idx: [u32; 3]| {
                let (a, b, c) = (verts[idx[0] as usize], verts[idx[1] as usize],
                                 verts[idx[2] as usize]);
                let u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
                let v = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
                let n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
                let da = (n[0]*n[0] + n[1]*n[1] + n[2]*n[2]).sqrt();
                if da == 0.0 { 0.0 } else { n[2] / da }
            };
            let existing: Vec<[f32; 3]> = sa.faces.iter()
                .filter(|f| face_nz(&sa.vertices, f.indices) > 0.5)
                .map(|f| centroid(&sa.vertices, f.indices)).collect();
            // _v14: derived glass-panel faces supplement YBN
            // holes (partition x=-13.83); dedup vertical
            // candidates against ALL YBN faces so a pane the
            // YBN already covers is not doubled.
            let existing_all: Vec<[f32; 3]> = sa.faces.iter()
                .map(|f| centroid(&sa.vertices, f.indices)).collect();
            let mut candidates: Vec<usize> = derived.faces.iter().enumerate()
                .filter(|(_, f)| {
                    let c = centroid(&derived.vertices, f.indices);
                    let pool = if face_nz(&derived.vertices, f.indices) > 0.5 {
                        &existing
                    } else {
                        &existing_all
                    };
                    !pool.iter().any(|e| (0..3).all(|k| (e[k] - c[k]).abs() < 0.05))
                })
                .map(|(i, _)| i).collect();
            let area_of = |i: usize| {
                let f = &derived.faces[i];
                let (a, b, c) = (derived.vertices[f.indices[0] as usize],
                                 derived.vertices[f.indices[1] as usize],
                                 derived.vertices[f.indices[2] as usize]);
                let u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]];
                let v = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
                let n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
                (n[0]*n[0] + n[1]*n[1] + n[2]*n[2]).sqrt() / 2.0
            };
            candidates.sort_by(|&a, &b| area_of(b).partial_cmp(&area_of(a))
                .unwrap_or(std::cmp::Ordering::Equal));
            let mut remap: std::collections::HashMap<u32, u32> = Default::default();
            let (mut added, mut skipped_cap) = (0usize, 0usize);
            for i in candidates {
                let f = &derived.faces[i];
                let new_verts = f.indices.iter().filter(|v| !remap.contains_key(v)).count();
                if sa.faces.len() + 1 > 65_535
                    || sa.vertices.len() + new_verts > 65_536 {
                    skipped_cap += 1;
                    continue;
                }
                let mut idx = [0u32; 3];
                for (k, &vi) in f.indices.iter().enumerate() {
                    idx[k] = *remap.entry(vi).or_insert_with(|| {
                        sa.vertices.push(derived.vertices[vi as usize]);
                        (sa.vertices.len() - 1) as u32
                    });
                }
                sa.faces.push(super::collision::SaFace {
                    indices: idx, material: 0, light: 0,
                });
                added += 1;
            }
            if added > 0 {
                let mut points = sa.vertices.clone();
                for sp in &sa.spheres {
                    points.push([sp.center[0]-sp.radius, sp.center[1]-sp.radius, sp.center[2]-sp.radius]);
                    points.push([sp.center[0]+sp.radius, sp.center[1]+sp.radius, sp.center[2]+sp.radius]);
                }
                for bx in &sa.boxes { points.push(bx.min); points.push(bx.max); }
                sa.bounds = IrBounds::from_positions(&points);
                diagnostics.push(Diagnostic::new(
                    "collision_floor_supplement",
                    format!("real collision supplemented with {added} derived visual-floor faces not covered by source YBN floor ({skipped_cap} skipped at COL cap)"),
                ));
            }
        }
        match write_col(&sa, name, 0, ColVersion::Col3) {
            Ok((col_bytes, _)) => return chunk(0x03, &chunk(0x253F_2FF, &col_bytes)),
            Err(d) => diagnostics.push(Diagnostic::new(
                "export_dff_embedded_col_failed",
                format!("real embedded collision not written ({}); derived collision used instead", d.message),
            )),
        }
    }
    let derived = match derived_geometry_collision(asset, submeshes) {
        Some(sa) => {
            diagnostics.push(Diagnostic::new(
                "collision_derived_geometry",
                format!(
                    "no writable source collision; embedded COL3 derived from floor geometry + large glass panels ({} vertices, {} faces; upward floor/tread/ramp incl. alpha/glass/small and non-door glass partition/window panels kept, other vertical/ceiling/emissive excluded), not source collision",
                    sa.vertices.len(), sa.faces.len()
                ),
            ));
            sa
        }
        None => {
            // _v10: never an AABB box — a part with no floor
            // triangles (doors, walls, props) would become a
            // solid invisible block. Embed a 2 cm box at the
            // part's lowest centre point instead: DL gets its
            // COL3 chunk, walking is unobstructed.
            diagnostics.push(Diagnostic::new(
                "collision_derived_minimal",
                "no writable source collision and no floor triangles; embedded COL3 is a minimal 2cm box at the part base (no derived wall collision), not source collision",
            ));
            let mut all: Vec<[f32; 3]> = Vec::new();
            for s in submeshes { all.extend_from_slice(&s.positions); }
            let b = IrBounds::from_positions(&all);
            let (min, max) = (b.min.unwrap_or([0.0; 3]), b.max.unwrap_or([0.0; 3]));
            let c = [(min[0] + max[0]) / 2.0, (min[1] + max[1]) / 2.0, min[2]];
            SaCollision {
                boxes: vec![SaBox {
                    min: [c[0] - 0.01, c[1] - 0.01, c[2]],
                    max: [c[0] + 0.01, c[1] + 0.01, c[2] + 0.02],
                    surface: [0; 4],
                }],
                bounds: b, ..Default::default()
            }
        }
    };
    match write_col(&derived, name, 0, ColVersion::Col3) {
        Ok((col_bytes, _)) => chunk(0x03, &chunk(0x253F_2FF, &col_bytes)),
        Err(d) => {
            diagnostics.push(Diagnostic::new(
                "export_dff_embedded_col_failed",
                format!("derived AABB collision not written: {}", d.message),
            ));
            chunk(0x03, &[])
        }
    }
}

/// IR asset -> DFF bytes. SA-MP DL supports **single-geometry**
/// DFFs only (Kalcor forum statement; every known-good DL DFF —
/// wallzzz, p14test, shell — has exactly 1 geometry / 1 atomic /
/// 2 frames), so all selected submeshes are merged into ONE RW
/// geometry: concatenated vertices, per-triangle material indices
/// into a deduplicated material list, and a BinMesh PLG with one
/// split per material. A single-submesh asset produces byte-
/// identical output to the previous one-geometry-per-submesh
/// writer (except the new derived-COL3 fallback when the asset
/// has no collision). Merged totals above [`DFF_MAX_VERTICES`]
/// are BLOCKED here; the interior pipeline splits such models
/// into multiple part DFFs instead.
pub fn write_dff(asset: &IrAsset, opts: &DffOptions) -> Result<(Vec<u8>, ExportReport), Diagnostic> {
    let mut diagnostics = Vec::new();
    let submeshes = select_submeshes(asset, opts);
    if submeshes.is_empty() {
        return Err(blocked("export_dff_blocked", "no usable submesh geometry to write as DFF".into()));
    }
    if submeshes.len() < asset.submeshes.len() {
        diagnostics.push(Diagnostic::new(
            "export_dff_lod_selection",
            format!("exporting {} of {} submeshes (LOD selection); other LODs not written", submeshes.len(), asset.submeshes.len()),
        ));
    }
    let total_vertices: usize = submeshes.iter().map(|s| s.positions.len()).sum();
    if total_vertices > DFF_MAX_VERTICES {
        return Err(blocked(
            "export_dff_blocked",
            format!("merged geometry has {total_vertices} vertices; a single-geometry DFF holds at most {DFF_MAX_VERTICES} (u16 indices) — split the model into part DFFs (interior pipeline does this)"),
        ));
    }
    if submeshes.len() > 1 {
        diagnostics.push(Diagnostic::new(
            "export_dff_merged_single_geometry",
            format!("{} submeshes merged into one RW geometry ({total_vertices} vertices); SA-MP DL supports single-geometry DFF only", submeshes.len()),
        ));
    }

    // Per-submesh attribute validity; a merged attribute is written
    // when any submesh carries it, with defaults filled for the
    // submeshes that lack it (uv 0,0 / colour white / normal +Z).
    let valid = |len: usize, nv: usize| len == nv && nv > 0;
    let mut has_uv = false;
    let mut has_normals = false;
    let mut has_colors = false;
    for (gi, s) in submeshes.iter().enumerate() {
        let nv = s.positions.len();
        if s.positions.iter().any(|p| !p.iter().all(|c| c.is_finite())) {
            return Err(blocked("export_dff_blocked", format!("submesh[{gi}] has non-finite positions")));
        }
        if s.indices.iter().any(|i| *i as usize >= nv) {
            return Err(blocked("export_dff_blocked", format!("submesh[{gi}] has triangle indices out of range ({nv} vertices)")));
        }
        if !s.uvs.is_empty() && !valid(s.uvs.len(), nv) {
            diagnostics.push(Diagnostic::new("export_dff_attribute_dropped", format!("submesh[{gi}]: {} UVs vs {nv} vertices; UVs dropped", s.uvs.len())));
        }
        if !s.normals.is_empty() && !valid(s.normals.len(), nv) {
            diagnostics.push(Diagnostic::new("export_dff_attribute_dropped", format!("submesh[{gi}]: {} normals vs {nv} vertices; normals dropped", s.normals.len())));
        }
        if !s.colors.is_empty() && !valid(s.colors.len(), nv) {
            diagnostics.push(Diagnostic::new("export_dff_attribute_dropped", format!("submesh[{gi}]: {} colours vs {nv} vertices; colours dropped", s.colors.len())));
        }
        has_uv |= valid(s.uvs.len(), nv);
        has_normals |= valid(s.normals.len(), nv);
        has_colors |= valid(s.colors.len(), nv);
    }
    // GTA V Colour0 is packed non-RGB data, not a tint, and the
    // packing differs per submesh (_v9, per-submesh modes; _v8
    // classified the whole part, so exterior blend masks fell
    // through verbatim):
    // - Packed AO (interior): majority max(R,B) <= 48, G in
    //   8..=160, G > max(R,B) (003300ff-style, neutral G=51).
    //   G becomes grayscale prelit via 104*sqrt(G/51) floored
    //   40 capped 168 (neutral 51 -> 104). Calibration history:
    //   neutral 180 (_v7) and 128 (_v8) both washed out white
    //   in Bent's in-game videos — SA daylight ambient+diffuse
    //   multiplies prelit over bright albedo (wall_white mean
    //   194, shell mean G=86 -> prelit 166 at neutral 128).
    //   Neutral 104 keeps headroom; floor 40 lifts darkest AO
    //   off silhouette-black; cap 168 stops bright G clipping.
    // - Blend mask (exterior terrain/city): majority saturated
    //   with two active channels (max-min RGB > 80 and middle
    //   channel >= 64 — layer weights, not a pure RGB tint;
    //   synthetic white/red/green/blue stays verbatim). Bengkel exterior evidence _v8:
    //   dt1_rd1 road 98.0% saturated mean (249,134,2), dt1_25
    //   building 79.6% mean (141,42,150), build_ns 98.7%,
    //   gluea 72.8% — channel weights for texture layers SA
    //   cannot blend. Verbatim they are the neon orange/pink/
    //   yellow planes in Bent's _v8 video. Written neutral
    //   prelit 104: no tint, no invented AO.
    // - Otherwise plausible RGB (e.g. lampfront mean
    //   (228,228,255), 1.4% saturated): kept verbatim.
    // Alpha forced 255 in packed/blend modes (packed alpha is
    // often 0 and would hide the surface).
    #[derive(Clone, Copy, PartialEq)]
    enum ColorMode { Packed, BlendMask, Verbatim }
    let color_modes: Vec<ColorMode> = submeshes.iter().map(|s| {
        if !valid(s.colors.len(), s.positions.len()) {
            return ColorMode::Verbatim;
        }
        let (mut packed, mut saturated) = (0usize, 0usize);
        for c in &s.colors {
            let rb = c[0].max(c[2]);
            if rb <= 48 && (8..=160).contains(&c[1]) && c[1] > rb { packed += 1; }
            let mut ch = [c[0], c[1], c[2]];
            ch.sort();
            if ch[2] - ch[0] > 80 && ch[1] >= 64 { saturated += 1; }
        }
        let total = s.colors.len();
        if packed * 2 > total { ColorMode::Packed }
        else if saturated * 2 > total { ColorMode::BlendMask }
        else { ColorMode::Verbatim }
    }).collect();
    let any_packed = color_modes.contains(&ColorMode::Packed);
    let any_blend = color_modes.contains(&ColorMode::BlendMask);
    if any_packed {
        diagnostics.push(Diagnostic::new(
            "export_dff_vertex_colours_packed_curve",
            "packed GTA V Colour0 submeshes written as grayscale prelit via 104*sqrt(G/51) floored 40 capped 168, alpha 255",
        ));
    }
    if any_blend {
        diagnostics.push(Diagnostic::new(
            "export_dff_vertex_colours_blend_mask_neutral",
            "saturated GTA V Colour0 blend-mask submeshes (terrain/city layer weights, not a tint) written as neutral prelit 104, alpha 255",
        ));
    }
    // Emissive submeshes get bright prelit (self-lit) when prelit
    // is written at all; if the asset has emissive materials but
    // no vertex colours, prelit is created for them with neutral
    // 104 elsewhere so the lamps do not take the curve.
    let is_emissive = |s: &super::ir::IrSubmesh| {
        s.material_index
            .and_then(|i| asset.materials.get(i))
            .map(|m| m.flags.iter().any(|f| f == "emissive"))
            .unwrap_or(false)
    };
    let emissive_fill = !has_colors && submeshes.iter().any(|s| is_emissive(s));
    if emissive_fill {
        has_colors = true;
        diagnostics.push(Diagnostic::new(
            "export_dff_emissive_prelit",
            "emissive material present without vertex colours; prelit written (emissive 200, other submeshes neutral 104)",
        ));
    }
    for (gi, s) in submeshes.iter().enumerate() {
        let nv = s.positions.len();
        for (present, merged, what, fill) in [
            (valid(s.uvs.len(), nv), has_uv, "UVs", "0,0"),
            (valid(s.normals.len(), nv), has_normals, "normals", "+Z"),
            (valid(s.colors.len(), nv), has_colors, "colours", "white"),
        ] {
            if merged && !present && submeshes.len() > 1 {
                diagnostics.push(Diagnostic::new(
                    "export_dff_attribute_filled",
                    format!("submesh[{gi}] has no usable {what}; filled with {fill} so the merged geometry keeps consistent flags"),
                ));
            }
        }
    }

    // Material list: deduplicated by material identity (index into
    // asset.materials; None/out-of-range share the default slot),
    // in first-occurrence order.
    let mut material_slots: Vec<Option<usize>> = Vec::new();
    let mut slot_of: Vec<usize> = Vec::with_capacity(submeshes.len());
    for s in &submeshes {
        let key = s.material_index.filter(|i| *i < asset.materials.len());
        let slot = match material_slots.iter().position(|m| *m == key) {
            Some(slot) => slot,
            None => {
                material_slots.push(key);
                material_slots.len() - 1
            }
        };
        slot_of.push(slot);
    }

    // Merged vertex data. `vsrc` maps every merged vertex back
    // to (submesh, local index, flipped-normal) so colour/UV/
    // normal attributes follow offset copies. See SideMode for
    // the _v12 anti-flicker rules (offset reversed copies,
    // decal lift, duplicate drop).
    let mut positions: Vec<[f32; 3]> = Vec::with_capacity(total_vertices);
    let mut vsrc: Vec<(usize, u32, bool)> = Vec::with_capacity(total_vertices);
    let mut expanded: Vec<Vec<[u32; 3]>> = Vec::with_capacity(submeshes.len());
    let (mut double_tris, mut decal_verts, mut deduped_tris, mut source_reversed) =
        (0usize, 0usize, 0usize, 0usize);
    // _v15 marks honoured below.
    let (mut suppressed_copies, mut dropped_visual_tris) = (0usize, 0usize);
    // _v13 global dedup across submeshes of this asset part:
    // _v12 dedup was per-submesh, leaving 11,489 exact duplicate
    // triangles (101 m2) between submeshes of the same model
    // (prop_tool_draw_01, prop_chrome_dirty_02) z-fighting.
    // _v14: key is quantized (0.5 mm) sorted positions ONLY —
    // the _v13 key also included material index, leaving
    // cross-material coplanar duplicates (audit _v14 export:
    // 4 exact duplicate triangles) still z-fighting. Decal
    // triangles bypass dedup: they are lifted DECAL_OFFSET off
    // the host surface, so a decal sharing the host triangle's
    // source positions is not coplanar with it.
    let mut global_seen: std::collections::HashMap<[[i32; 3]; 3], [[i32; 3]; 3]> =
        Default::default();
    let quant = |p: [f32; 3]| [(p[0] * 2000.0).round() as i32,
                               (p[1] * 2000.0).round() as i32,
                               (p[2] * 2000.0).round() as i32];
    for (gi, s) in submeshes.iter().enumerate() {
        let mode = side_mode(asset, s);
        let base = positions.len() as u32;
        if mode != SideMode::Decal {
            for (li, p) in s.positions.iter().enumerate() {
                positions.push(*p);
                vsrc.push((gi, li as u32, false));
            }
        }
        // Per-face offset copy (_v13): 3 fresh vertices shifted
        // exactly DOUBLE_SIDE_OFFSET along the face normal, so
        // separation is uniform even at sharp edges.
        let mut tris: Vec<[u32; 3]> = Vec::new();
        for (ti, tri) in s.indices.chunks_exact(3).enumerate() {
            // _v15 portal guard: glass crossing a door-less
            // portal opening is not emitted at all (and does
            // not dedup-block its partner sheet).
            if super::ir::IrSubmesh::tri_marked(&s.drop_visual, ti) {
                dropped_visual_tris += 1;
                continue;
            }
            let suppress_copy =
                super::ir::IrSubmesh::tri_marked(&s.suppress_backface_copy, ti);
            let tri = [tri[0], tri[1], tri[2]];
            let q = [quant(s.positions[tri[0] as usize]),
                     quant(s.positions[tri[1] as usize]),
                     quant(s.positions[tri[2] as usize])];
            let mut key_q = q; key_q.sort();
            let key = key_q;
            match if mode == SideMode::Decal { None } else { global_seen.get(&key) } {
                Some(&first) if first == q => { deduped_tris += 1; continue; }
                Some(_) if mode == SideMode::Double => { deduped_tris += 1; continue; }
                Some(_) => {
                    // Source reversed pair: emit offset back face
                    // only (unless _v15-suppressed).
                    if suppress_copy {
                        suppressed_copies += 1;
                    } else if let Some(n) = face_normal(&s.positions, tri) {
                        let mut out = [0u32; 3];
                        for (k, &vi) in tri.iter().enumerate() {
                            let p = s.positions[vi as usize];
                            out[k] = positions.len() as u32;
                            positions.push([p[0] - n[0] * DOUBLE_SIDE_OFFSET,
                                            p[1] - n[1] * DOUBLE_SIDE_OFFSET,
                                            p[2] - n[2] * DOUBLE_SIDE_OFFSET]);
                            vsrc.push((gi, vi, true));
                        }
                        tris.push(out);
                        source_reversed += 1;
                    }
                    continue;
                }
                None => {
                    if mode != SideMode::Decal {
                        global_seen.insert(key, q);
                    }
                }
            }
            if mode == SideMode::Decal {
                // Per-face lift along exact face normal.
                let n = face_normal(&s.positions, tri).unwrap_or([0.0, 0.0, 1.0]);
                let mut out = [0u32; 3];
                for (k, &vi) in tri.iter().enumerate() {
                    let p = s.positions[vi as usize];
                    out[k] = positions.len() as u32;
                    positions.push([p[0] + n[0] * DECAL_OFFSET,
                                    p[1] + n[1] * DECAL_OFFSET,
                                    p[2] + n[2] * DECAL_OFFSET]);
                    vsrc.push((gi, vi, false));
                    decal_verts += 1;
                }
                tris.push(out);
                continue;
            }
            tris.push([tri[0] + base, tri[1] + base, tri[2] + base]);
            if mode == SideMode::Double && suppress_copy {
                // _v15 antiparallel sheet pair: front face only,
                // the offset copy would cover the partner sheet.
                suppressed_copies += 1;
            } else if mode == SideMode::Double {
                if let Some(n) = face_normal(&s.positions, tri) {
                    let rev = [tri[0], tri[2], tri[1]];
                    let mut out = [0u32; 3];
                    for (k, &vi) in rev.iter().enumerate() {
                        let p = s.positions[vi as usize];
                        out[k] = positions.len() as u32;
                        positions.push([p[0] - n[0] * DOUBLE_SIDE_OFFSET,
                                        p[1] - n[1] * DOUBLE_SIDE_OFFSET,
                                        p[2] - n[2] * DOUBLE_SIDE_OFFSET]);
                        vsrc.push((gi, vi, true));
                    }
                    tris.push(out);
                    double_tris += 1;
                }
            }
        }
        expanded.push(tris);
    }
    // _v14 post-emission dedup: a generated offset copy (or
    // decal lift) can land exactly on another emitted triangle
    // (audit _v14 export: 4 such duplicates in room1, tiny
    // tris) — source-level dedup cannot see those. Drop later
    // emitted triangles whose quantized position set duplicates
    // an earlier one, across submeshes/materials.
    {
        let mut emitted_seen: std::collections::HashSet<[[i32; 3]; 3]> =
            Default::default();
        for tris in &mut expanded {
            tris.retain(|tri| {
                let mut key = [quant(positions[tri[0] as usize]),
                               quant(positions[tri[1] as usize]),
                               quant(positions[tri[2] as usize])];
                key.sort();
                if emitted_seen.insert(key) {
                    true
                } else {
                    deduped_tris += 1;
                    false
                }
            });
        }
    }
    let total_vertices = positions.len();
    if total_vertices > DFF_MAX_VERTICES {
        return Err(blocked(
            "export_dff_blocked",
            format!("merged geometry has {total_vertices} vertices after double-sided offset copies; a single-geometry DFF holds at most {DFF_MAX_VERTICES} (u16 indices) — split the model into part DFFs (interior pipeline does this)"),
        ));
    }
    if double_tris + decal_verts + deduped_tris + source_reversed > 0 {
        diagnostics.push(Diagnostic::new(
            "export_dff_anti_flicker",
            format!("_v13 anti-flicker: {double_tris} double-sided triangles with reversed copy offset {DOUBLE_SIDE_OFFSET} m behind the front face, {decal_verts} decal vertices lifted {DECAL_OFFSET} m, {deduped_tris} exact duplicate triangles dropped, {source_reversed} source reversed faces offset; zero coplanar opposite-winding pairs"),
        ));
    }
    if suppressed_copies + dropped_visual_tris > 0 {
        diagnostics.push(Diagnostic::new(
            "export_dff_v15_tri_marks",
            format!("_v15: {suppressed_copies} antiparallel sheet-pair backface copies suppressed (front face only), {dropped_visual_tris} portal-guard glass triangles not emitted"),
        ));
    }
    let triangles: usize = expanded.iter().map(|t| t.len()).sum();

    // flags: positions 0x02 | textured 0x04 | prelit 0x08 |
    // normals 0x10 | light 0x20 | modulate material colour 0x40.
    // Modulate is set when any used material carries a non-white
    // tint or an alpha class (material alpha 254): without it SA
    // ignores the material colour/alpha and glass/decal render
    // opaque. Plain opaque white materials keep the proven
    // wallzzz flag word unchanged.
    let modulate = material_slots.iter().flatten().any(|i| {
        let m = &asset.materials[*i];
        sa_material_class(asset, m) != SaMatClass::Opaque
            || m.base_color.map(|c| c != [1.0, 1.0, 1.0, 1.0]).unwrap_or(false)
            || m.alpha.map(|a| a < 1.0).unwrap_or(false)
            // _v9: untextured neutral-grey materials (diffuse
            // pixels absent / no diffuse) need modulate or SA
            // ignores the grey and renders them white.
            || match &m.diffuse_texture {
                None => true,
                Some(t) => !diffuse_has_pixels(asset, t)
                    && (opts.untextured_missing_diffuse
                        || asset.textures.iter().any(|x| x.rgba8.is_some())),
            }
    });
    let mut flags: u16 = 0x02;
    if has_uv {
        flags |= 0x04;
    }
    if has_colors {
        flags |= 0x08;
    }
    if has_normals {
        flags |= 0x10 | 0x20; // normals + light (wallzzz: 0x36)
    }
    if modulate {
        flags |= 0x40;
    }
    let mut st = Vec::new();
    st.extend(flags.to_le_bytes());
    st.extend((has_uv as u16).to_le_bytes()); // num texture coord sets
    st.extend((triangles as u32).to_le_bytes());
    st.extend((total_vertices as u32).to_le_bytes());
    st.extend(1u32.to_le_bytes()); // morph targets
    if has_colors {
        for &(gi, li, _flip) in &vsrc {
            let s = submeshes[gi];
            if is_emissive(s) {
                // Self-lit prelit regardless of source; 200 not
                // 255/230: _v7/_v8 lamps clipped to flat white.
                st.extend([200u8, 200, 200, 255]);
            } else if valid(s.colors.len(), s.positions.len()) {
                let c = &s.colors[li as usize];
                {
                    // _v10: GTA V Colour0 is per-shader packed
                    // data, never a proven SA tint, so prelit is
                    // ALWAYS grayscale in the calibrated range.
                    // _v9 verbatim leaked (0,235,0) green hoist,
                    // (0,0,255) blue, (255,50,0) red road,
                    // (50,0,0) dark-red building, white 255
                    // pillars and (216,216,255) lift posts in
                    // Bent's screenshots. Rules per vertex:
                    // - packed AO (G dominant, R/B low): curve
                    //   104*sqrt(G/51) floor 40 cap 168;
                    // - a neutral ~51 channel among saturated
                    //   masks ((50,0,0), (255,50,0)): curve on
                    //   that channel (~104);
                    // - saturated blend mask / tint: neutral 104;
                    // - mild/white/grey: luminance scaled
                    //   104*lum/160, floor 36 cap 140 (white
                    //   255 -> 140, never clip-white).
                    let (r, g, b) = (c[0] as i32, c[1] as i32, c[2] as i32);
                    let curve = |ch: i32| (104.0 * (ch as f32 / 51.0).sqrt())
                        .round().clamp(40.0, 168.0) as u8;
                    let rb = r.max(b);
                    let mx = r.max(g).max(b);
                    let mn = r.min(g).min(b);
                    let neutral_ch = [r, g, b].iter().enumerate()
                        .find(|(i, ch)| (40..=64).contains(*ch)
                            && [r, g, b].iter().enumerate()
                                .all(|(j, o)| j == *i || *o <= 8 || *o >= 200))
                        .map(|(_, ch)| *ch);
                    let v = if rb <= 64 && g > rb && g >= 8 {
                        curve(g)
                    } else if let Some(ch) = neutral_ch {
                        curve(ch)
                    } else if mx - mn > 80 {
                        match [r, g, b].iter().find(|ch| (40..=64).contains(*ch)) {
                            Some(ch) => curve(*ch),
                            None => 104,
                        }
                    } else {
                        let lum = (r + g + b) as f32 / 3.0;
                        (lum * 104.0 / 160.0).round().clamp(36.0, 140.0) as u8
                    };
                    st.extend([v, v, v, 255]);
                }
            } else {
                // Fill neutral 104 (white fill clipped in _v9).
                st.extend([104u8, 104, 104, 255]);
            }
        }
    }
    // _v14/_v15: blueprint sheet component whose u runs
    // toward the viewer's left is mirrored from the front;
    // flip u=1-u for that component's vertices only (Decal
    // mode: single-sided + lift, no mirror copy).
    let blueprint_flip: Vec<Vec<bool>> = submeshes.iter()
        .map(|s| if is_blueprint_submesh(asset, s) {
            blueprint_flip_vertices(s)
        } else {
            vec![false; s.positions.len()]
        })
        .collect();
    if blueprint_flip.iter().flatten().any(|f| *f) {
        diagnostics.push(Diagnostic::new(
            "export_dff_blueprint_uv_flip",
            format!("blueprint sheet component(s) in submesh(es) {:?} front-mirrored (u toward viewer left): u flipped 1-u per component, decal-lifted single-sided without mirror copy; other posters unchanged",
                blueprint_flip.iter().enumerate()
                    .filter(|(_, f)| f.iter().any(|x| *x))
                    .map(|(i, _)| i).collect::<Vec<_>>()),
        ));
    }
    if has_uv {
        for &(gi, li, _flip) in &vsrc {
            let s = submeshes[gi];
            if valid(s.uvs.len(), s.positions.len()) {
                let uv = &s.uvs[li as usize];
                {
                    // _v11: extreme UV outliers (|uv|>20, audit:
                    // carlift/corner smear) wrapped to [0,1);
                    // legit tiling (<=20) untouched.
                    let fix = |v: f32| if v.abs() > 20.0 { v - v.floor() } else { v };
                    let u = if blueprint_flip[gi].get(li as usize).copied().unwrap_or(false) {
                        1.0 - fix(uv[0])
                    } else { fix(uv[0]) };
                    st.extend(u.to_le_bytes());
                    st.extend(fix(uv[1]).to_le_bytes());
                }
            } else {
                st.extend(0.0f32.to_le_bytes());
                st.extend(0.0f32.to_le_bytes());
            }
        }
    }
    for (gi, _s) in submeshes.iter().enumerate() {
        for tri in &expanded[gi] {
            // Record layout proven by reader: v1, v2, material, v3 (u16s).
            st.extend((tri[0] as u16).to_le_bytes());
            st.extend((tri[1] as u16).to_le_bytes());
            st.extend((slot_of[gi] as u16).to_le_bytes());
            st.extend((tri[2] as u16).to_le_bytes());
        }
    }
    // Morph target 0: bounding sphere + hasPositions + hasNormals.
    // Single submesh keeps its source bounds (byte-identical to the
    // previous writer); merged geometry recomputes from positions.
    let bounds = if submeshes.len() == 1
        && double_tris + decal_verts + source_reversed == 0
    {
        submeshes[0].bounds.clone()
    } else {
        IrBounds::from_positions(&positions)
    };
    let center = bounds.sphere_center.unwrap_or([0.0; 3]);
    let radius = bounds.sphere_radius.unwrap_or(0.0);
    for c in center {
        st.extend(c.to_le_bytes());
    }
    st.extend(radius.to_le_bytes());
    st.extend(1u32.to_le_bytes());
    st.extend((has_normals as u32).to_le_bytes());
    for p in &positions {
        for c in p {
            st.extend(c.to_le_bytes());
        }
    }
    if has_normals {
        for &(gi, li, flip) in &vsrc {
            let s = submeshes[gi];
            // Offset back-face copies carry flipped normals so
            // SA lighting matches the side being viewed.
            let sign = if flip { -1.0f32 } else { 1.0 };
            let n = if valid(s.normals.len(), s.positions.len()) {
                s.normals[li as usize]
            } else {
                [0.0, 0.0, 1.0]
            };
            for c in n {
                st.extend((c * sign).to_le_bytes());
            }
        }
    }
    // Material list: struct (count + -1 per own material) + materials.
    let mut ml_struct = Vec::new();
    ml_struct.extend((material_slots.len() as u32).to_le_bytes());
    for _ in &material_slots {
        ml_struct.extend((-1i32).to_le_bytes());
    }
    let mut ml_payload = chunk(0x01, &ml_struct);
    for slot in &material_slots {
        ml_payload.extend(write_material(asset, *slot, opts.untextured_missing_diffuse, &mut diagnostics));
    }
    let material_list = chunk(0x08, &ml_payload);
    // Geometry extension matching known-good SA/DL DFFs: BinMesh
    // PLG (0x50E, triangle list, one mesh split per material with
    // indices grouped by material) plus the 0x253F2FD chunk
    // (4 zero bytes) present in wallzzz/lapdpd2.
    let total_indices: usize = expanded.iter().map(|t| t.len() * 3).sum();
    // One split per material, chunked below the DL validator caps
    // (see BINMESH_SPLIT_MAX_*): a material group larger than a cap
    // becomes several splits repeating the same material index.
    let mut splits: Vec<(usize, Vec<u32>)> = Vec::new();
    // _v12 alpha sorting: BinMesh split order is the draw order
    // inside one geometry, and SA sorts transparency per object,
    // not per triangle. Emit opaque splits first, alpha next,
    // glass last so transparent surfaces blend over opaque ones
    // already in the depth/colour buffer instead of flickering
    // against them. Material indices are unchanged.
    let mut slot_order: Vec<usize> = (0..material_slots.len()).collect();
    slot_order.sort_by_key(|&slot| match material_slots[slot] {
        Some(i) => match sa_material_class(asset, &asset.materials[i]) {
            SaMatClass::Opaque => 0,
            SaMatClass::Alpha => 1,
            SaMatClass::Glass => 2,
        },
        None => 0,
    });
    for slot in slot_order {
        let grouped: Vec<u32> = submeshes
            .iter()
            .enumerate()
            .filter(|(gi, _)| slot_of[*gi] == slot)
            .flat_map(|(gi, _s)| expanded[gi].iter().flat_map(|tri| tri.iter().copied()))
            .collect();
        let mut cur: Vec<u32> = Vec::new();
        let mut cur_unique: std::collections::HashSet<u32> = std::collections::HashSet::new();
        for tri in grouped.chunks_exact(3) {
            let new_unique = tri.iter().filter(|i| !cur_unique.contains(i)).count();
            if !cur.is_empty()
                && (cur.len() / 3 >= BINMESH_SPLIT_MAX_TRIANGLES
                    || cur_unique.len() + new_unique > BINMESH_SPLIT_MAX_UNIQUE_VERTICES)
            {
                splits.push((slot, std::mem::take(&mut cur)));
                cur_unique.clear();
            }
            for &idx in tri {
                cur_unique.insert(idx);
                cur.push(idx);
            }
        }
        // Keep an (empty) split for a material with no triangles so
        // split count still covers every material slot.
        splits.push((slot, cur));
    }
    if splits.len() > material_slots.len() {
        diagnostics.push(Diagnostic::new(
            "export_dff_binmesh_split_chunked",
            format!(
                "BinMesh splits chunked {} material groups into {} splits (caps {BINMESH_SPLIT_MAX_TRIANGLES} triangles / {BINMESH_SPLIT_MAX_UNIQUE_VERTICES} unique vertices per split, DL validator evidence 2027-01-01)",
                material_slots.len(),
                splits.len()
            ),
        ));
    }
    let mut binmesh = Vec::new();
    binmesh.extend(0u32.to_le_bytes()); // flags: triangle list
    binmesh.extend((splits.len() as u32).to_le_bytes()); // num meshes
    binmesh.extend((total_indices as u32).to_le_bytes());
    for (slot, grouped) in &splits {
        binmesh.extend((grouped.len() as u32).to_le_bytes()); // mesh index count
        binmesh.extend((*slot as u32).to_le_bytes()); // material index
        for idx in grouped {
            binmesh.extend(idx.to_le_bytes());
        }
    }
    let geom_ext = chunk(
        0x03,
        &[chunk(0x050E, &binmesh), chunk(0x253F_2FD, &[0u8; 4])].concat(),
    );
    let geometry = chunk(0x0F, &[chunk(0x01, &st), material_list, geom_ext].concat());

    // Frame list: root + one geometry frame, identity transforms
    // (IR geometry is already in asset space) — the 2-frame layout
    // of every known-good DL DFF.
    let frame_count = 2usize;
    let mut fl_struct = Vec::new();
    fl_struct.extend((frame_count as u32).to_le_bytes());
    for i in 0..frame_count {
        for row in [[1.0f32, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] {
            for c in row {
                fl_struct.extend(c.to_le_bytes());
            }
        }
        fl_struct.extend([0.0f32; 3].iter().flat_map(|c| c.to_le_bytes()).collect::<Vec<_>>());
        fl_struct.extend((if i == 0 { -1i32 } else { 0 }).to_le_bytes()); // parent
        fl_struct.extend(0u32.to_le_bytes()); // flags
    }
    // One extension chunk per frame, each holding a Node Name chunk
    // (0x253F2FE) — the layout in wallzzz/lapdpd2.
    // Frame node name capped at 24 (SA model-name field width):
    // bengkel room1 parts carried a 29-char frame name and were
    // the only DL validator rejections in every version, while
    // accepted models stayed <= 21 chars (2027-01-01 _v4).
    let root_name = trunc_name(asset.name.as_deref().unwrap_or("converted"), 24, "frame", &mut diagnostics);
    let mut frame_exts = Vec::new();
    for i in 0..frame_count {
        let name = if i == 0 { root_name.clone() } else { "geom0".to_string() };
        frame_exts.extend(chunk(0x03, &chunk(0x253F_2FE, name.as_bytes())));
    }
    let frame_list = chunk(0x0E, &[chunk(0x01, &fl_struct), frame_exts].concat());

    let mut gl_struct = Vec::new();
    gl_struct.extend(1u32.to_le_bytes());
    let geometry_list = chunk(0x1A, &[chunk(0x01, &gl_struct), geometry].concat());

    // One atomic: frame 1 -> geometry 0, flags 5 (collision +
    // render, as in wallzzz).
    let mut atomic_struct = Vec::new();
    atomic_struct.extend(1u32.to_le_bytes()); // frame index
    atomic_struct.extend(0u32.to_le_bytes()); // geometry index
    atomic_struct.extend(5u32.to_le_bytes()); // flags
    atomic_struct.extend(0u32.to_le_bytes()); // unused
    let atomics = chunk(0x14, &[chunk(0x01, &atomic_struct), chunk(0x03, &[])].concat());

    // Clump struct: numAtomics, numLights, numCameras.
    let mut clump_struct = Vec::new();
    clump_struct.extend(1u32.to_le_bytes());
    clump_struct.extend(0u32.to_le_bytes());
    clump_struct.extend(0u32.to_le_bytes());
    // Clump extension: embedded COL3 for every DFF (real collision
    // when present, derived AABB box otherwise) — DL requires it.
    let clump_ext = embedded_col3_ext(asset, &submeshes, &mut diagnostics);
    let payload = [chunk(0x01, &clump_struct), frame_list, geometry_list, atomics, clump_ext].concat();
    let bytes = chunk(0x10, &payload);
    let report = ExportReport { format: "dff".into(), bytes: bytes.len(), diagnostics };
    Ok((bytes, report))
}

// ---------------------------------------------------------------- TXD

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TxdFormat {
    /// DXT1 when opaque + dims multiple of 4, else uncompressed.
    Auto,
    Dxt1,
    Uncompressed,
}

fn rgb565(r: u8, g: u8, b: u8) -> u16 {
    (((r >> 3) as u16) << 11) | (((g >> 2) as u16) << 5) | ((b >> 3) as u16)
}

fn expand565(v: u16) -> [u8; 3] {
    let r = ((v >> 11) & 0x1F) as u8;
    let g = ((v >> 5) & 0x3F) as u8;
    let b = (v & 0x1F) as u8;
    [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)]
}

/// DXT1 (BC1) encoder: per-4x4 min/max endpoints, nearest of the 4
/// interpolated colours. Lossy by design; proven by decoding the
/// result with the Phase 11 decoder in round-trip tests. Dimensions
/// that are not a multiple of 4 (small mip levels, NPOT sources) are
/// padded to whole blocks by edge clamping, matching the block
/// layout the TXD reader expects (`ceil(dim/4)` blocks per axis).
pub fn encode_dxt1(rgba: &[u8], width: u32, height: u32) -> Vec<u8> {
    let (w, h) = (width as usize, height as usize);
    let mut out = Vec::with_capacity(((w + 3) / 4) * ((h + 3) / 4) * 8);
    for by in (0..h).step_by(4) {
        for bx in (0..w).step_by(4) {
            let mut pixels = [[0u8; 3]; 16];
            for y in 0..4 {
                for x in 0..4 {
                    let sx = (bx + x).min(w - 1);
                    let sy = (by + y).min(h - 1);
                    let i = (sy * w + sx) * 4;
                    pixels[y * 4 + x] = [rgba[i], rgba[i + 1], rgba[i + 2]];
                }
            }
            let mut min = [255u8; 3];
            let mut max = [0u8; 3];
            for p in &pixels {
                for c in 0..3 {
                    min[c] = min[c].min(p[c]);
                    max[c] = max[c].max(p[c]);
                }
            }
            let (mut c0, mut c1) = (rgb565(max[0], max[1], max[2]), rgb565(min[0], min[1], min[2]));
            if c0 < c1 {
                std::mem::swap(&mut c0, &mut c1);
            }
            if c0 == c1 {
                // Keep c0 > c1 so the decoder uses 4-colour mode.
                if c0 > 0 {
                    c1 = c0 - 1;
                } else {
                    c0 = 1;
                }
            }
            let e0 = expand565(c0);
            let e1 = expand565(c1);
            let palette: [[u8; 3]; 4] = [
                e0,
                e1,
                [
                    ((2 * e0[0] as u16 + e1[0] as u16) / 3) as u8,
                    ((2 * e0[1] as u16 + e1[1] as u16) / 3) as u8,
                    ((2 * e0[2] as u16 + e1[2] as u16) / 3) as u8,
                ],
                [
                    ((e0[0] as u16 + 2 * e1[0] as u16) / 3) as u8,
                    ((e0[1] as u16 + 2 * e1[1] as u16) / 3) as u8,
                    ((e0[2] as u16 + 2 * e1[2] as u16) / 3) as u8,
                ],
            ];
            let mut indices: u32 = 0;
            for (i, p) in pixels.iter().enumerate() {
                let mut best = 0usize;
                let mut best_err = u32::MAX;
                for (j, q) in palette.iter().enumerate() {
                    let err: u32 = (0..3).map(|c| {
                        let d = p[c] as i32 - q[c] as i32;
                        (d * d) as u32
                    }).sum();
                    if err < best_err {
                        best_err = err;
                        best = j;
                    }
                }
                indices |= (best as u32) << (i * 2);
            }
            out.extend(c0.to_le_bytes());
            out.extend(c1.to_le_bytes());
            out.extend(indices.to_le_bytes());
        }
    }
    out
}

/// One box-filter downsample step in premultiplied-alpha space, so
/// fully transparent texels (whose RGB is usually black) do not bleed
/// a dark halo into semi-transparent edge texels. The next level is
/// `ceil(dim/2)` per axis (min 1); odd edges average only the texels
/// that exist. A texel whose source alpha sums to zero stays
/// transparent black.
pub fn downsample_rgba(rgba: &[u8], width: u32, height: u32) -> (Vec<u8>, u32, u32) {
    let (w, h) = (width as usize, height as usize);
    let (w2, h2) = (((width + 1) / 2).max(1), ((height + 1) / 2).max(1));
    let mut out = vec![0u8; (w2 * h2 * 4) as usize];
    for y in 0..h2 as usize {
        for x in 0..w2 as usize {
            let mut sum_a: u32 = 0;
            let mut sum_c = [0u32; 3];
            let mut count: u32 = 0;
            for sy in (2 * y)..(2 * y + 2).min(h) {
                for sx in (2 * x)..(2 * x + 2).min(w) {
                    let i = (sy * w + sx) * 4;
                    let a = rgba[i + 3] as u32;
                    sum_a += a;
                    for c in 0..3 {
                        sum_c[c] += rgba[i + c] as u32 * a;
                    }
                    count += 1;
                }
            }
            let o = (y * w2 as usize + x) * 4;
            out[o + 3] = ((sum_a + count / 2) / count) as u8;
            if sum_a > 0 {
                for c in 0..3 {
                    out[o + c] = ((sum_c[c] + sum_a / 2) / sum_a).min(255) as u8;
                }
            }
        }
    }
    (out, w2, h2)
}

/// Full mip chain regenerated from level 0 down to 1x1, level 0 first.
/// Source mip levels are never copied (only level-0 RGBA survives the
/// IR), so distant sampling gets a regenerated chain instead of the
/// shimmer a single level produces under trilinear filtering.
///
/// NPOT rasters get a single level: the _v3 in-game crash
/// (2027-01-01, exception in TXD load with "BG_blueprint" 492x328
/// DXT1 on the stack) came from a ceil-halved NPOT mip chain whose
/// level sizes/dimensions do not match what the SA engine derives
/// (floor halving, D3D9 NPOT mipmaps unsupported on many GPUs).
/// Level 0 stays byte-identical full quality; only distant
/// sampling of NPOT textures loses mip filtering.
pub fn mip_chain(rgba: &[u8], width: u32, height: u32) -> Vec<(Vec<u8>, u32, u32)> {
    let mut chain = vec![(rgba.to_vec(), width, height)];
    if !width.is_power_of_two() || !height.is_power_of_two() {
        return chain;
    }
    while chain.last().map(|(_, w, h)| (*w, *h)) != Some((1, 1)) {
        let (prev, w, h) = chain.last().unwrap();
        chain.push(downsample_rgba(prev, *w, *h));
    }
    chain
}

fn write_raster(tex: &IrTexture, format: TxdFormat, force_opaque: bool, diagnostics: &mut Vec<Diagnostic>) -> Result<Vec<u8>, Diagnostic> {
    let (w, h) = match (tex.width, tex.height) {
        (Some(w), Some(h)) if w > 0 && h > 0 && w <= 8192 && h <= 8192 => (w, h),
        _ => return Err(blocked("export_txd_blocked", format!("texture '{}' has missing/oversized dimensions {:?}x{:?}", tex.name, tex.width, tex.height))),
    };
    let rgba = tex.rgba8.as_ref().ok_or_else(|| {
        blocked("export_txd_blocked", format!("texture '{}' has no decoded pixels (metadata only)", tex.name))
    })?;
    if rgba.len() != (w * h * 4) as usize {
        return Err(blocked(
            "export_txd_blocked",
            format!("texture '{}' pixel buffer {} bytes, expected {}", tex.name, rgba.len(), w * h * 4),
        ));
    }
    // _v11: near-opaque alpha (DXT5 noise: <1% texels <200 and
    // mean >250) is forced opaque so the texture takes the proven
    // DXT1 path instead of unverified uncompressed alpha.
    // _v12: a raster referenced ONLY by opaque-class materials
    // is forced opaque whatever its alpha (BG_cable mean 248
    // with 2.76% fully-transparent texels, locker/water-cooler/
    // light-table spec-mask alpha): SA blends by raster alpha
    // even under material alpha 255, so solid surfaces rendered
    // with see-through holes. RGB is untouched; after forcing,
    // Auto takes DXT1 when dimensions allow, else uncompressed
    // A8R8G8B8 with alpha 255. Alpha/glass rasters keep theirs.
    let (mut a_sum, mut a_low) = (0f64, 0usize);
    for p in rgba.chunks_exact(4) { a_sum += p[3] as f64; if p[3] < 200 { a_low += 1; } }
    let n_px = (rgba.len() / 4).max(1) as f64;
    let near_opaque = (a_low as f64 / n_px) < 0.01 && (a_sum / n_px) > 250.0;
    let owned_rgba: Vec<u8>;
    let rgba: &[u8] = if (force_opaque || near_opaque)
        && rgba.chunks_exact(4).any(|p| p[3] != 255)
    {
        if force_opaque && !near_opaque {
            diagnostics.push(Diagnostic::new(
                "export_txd_opaque_alpha_forced",
                format!("texture '{}': referenced only by opaque materials; raster alpha forced 255 (mean {:.1}, {:.2}% texels <200 was specular/mask data, not opacity)", tex.name, a_sum / n_px, a_low as f64 / n_px * 100.0),
            ));
        }
        owned_rgba = rgba.chunks_exact(4).flat_map(|p| [p[0], p[1], p[2], 255]).collect();
        &owned_rgba
    } else { rgba };
    // _v13: alpha-class rasters (cutout/overlay/glass) rendered
    // too see-through: material alpha x diffuse alpha (glass
    // 128 x mean 80 = ~40) and mip dilution of cutout masks.
    // Scale raster alpha x1.6 (holes stay holes); glass material
    // alpha also raised 128 -> 224.
    let boosted_rgba: Vec<u8>;
    let rgba: &[u8] = if !force_opaque && !near_opaque
        && rgba.chunks_exact(4).any(|p| p[3] != 255) {
        boosted_rgba = rgba.chunks_exact(4)
            .flat_map(|p| [p[0], p[1], p[2],
                if p[3] <= 10 { p[3] } else { ((p[3] as u32 * 8 / 5).min(255)) as u8 }])
            .collect();
        &boosted_rgba
    } else { rgba };
    let alpha_used = rgba.chunks_exact(4).any(|p| p[3] != 255);
    let use_dxt1 = match format {
        TxdFormat::Dxt1 => {
            if w % 4 != 0 || h % 4 != 0 {
                return Err(blocked("export_txd_blocked", format!("texture '{}' {w}x{h} not multiple of 4 for DXT1", tex.name)));
            }
            if alpha_used {
                diagnostics.push(Diagnostic::new(
                    "export_txd_alpha_loss",
                    format!("texture '{}': DXT1 forced but alpha is used; alpha will be lost (1-bit at best)", tex.name),
                ));
            }
            true
        }
        TxdFormat::Uncompressed => false,
        TxdFormat::Auto => !alpha_used && w % 4 == 0 && h % 4 == 0
            // _v13: large NPOT (BG_poster3 1256x1256, the repeat
            // bad-checksum file in _v11/_v12) goes uncompressed
            // A8R8G8B8 lossless instead of NPOT DXT1.
            && !((!w.is_power_of_two() || !h.is_power_of_two()) && w.max(h) > 1024),
    };
    // Regenerate the full mip chain from level 0 (premultiplied box
    // filter) and encode every level; fidelity over size, including
    // for large uncompressed rasters (~+1/3 bytes).
    let chain = mip_chain(rgba, w, h);
    let levels = chain.len() as u8;
    let (level_blocks, d3d_format, depth, mut raster_format, compression) = if use_dxt1 {
        diagnostics.push(Diagnostic::new(
            "export_txd_dxt1_lossy",
            format!("texture '{}' written as DXT1 (lossy); {levels} mip levels regenerated from level 0", tex.name),
        ));
        // raster_format/compression values observed on a real SA DXT1
        // raster in Bent's corpus (coach.txd: 0x200 / 8).
        let blocks: Vec<Vec<u8>> = chain.iter().map(|(px, lw, lh)| encode_dxt1(px, *lw, *lh)).collect();
        (blocks, D3DFMT_DXT1, 16u8, 0x200u32, 8u8)
    } else {
        let blocks: Vec<Vec<u8>> = chain
            .iter()
            .map(|(px, _, _)| {
                let mut bgra = Vec::with_capacity(px.len());
                for p in px.chunks_exact(4) {
                    bgra.extend([p[2], p[1], p[0], p[3]]);
                }
                bgra
            })
            .collect();
        // _v11: RW FORMAT_8888 = 0x0500 (565 DXT1 corpus = 0x200).
        // _v10 wrote raster_format 0, unverified — suspect for
        // white/transparent alpha textures in-game.
        (blocks, D3DFMT_A8R8G8B8, 32u8, 0x0500u32, 0u8)
    };
    if levels > 1 {
        raster_format |= 0x8000; // FORMAT_EXT_MIPMAP: mipmaps included
    }
    let payload_len: usize = level_blocks.iter().map(|b| 4 + b.len()).sum();
    let name = trunc_name(&tex.name, 31, "texture", diagnostics);
    let mut st = Vec::with_capacity(88 + payload_len);
    st.extend(9u32.to_le_bytes()); // platform id (D3D9, as in SA TXDs)
    st.extend(0u32.to_le_bytes()); // flags
    let mut name_field = [0u8; 32];
    name_field[..name.len()].copy_from_slice(name.as_bytes());
    st.extend(name_field);
    st.extend([0u8; 32]); // mask name (none; mask composition is source-side)
    st.extend(raster_format.to_le_bytes());
    st.extend(d3d_format.to_le_bytes());
    st.extend((w as u16).to_le_bytes());
    st.extend((h as u16).to_le_bytes());
    st.push(depth);
    st.push(levels);
    st.push(4); // raster type (texture)
    st.push(compression);
    // One [u32 size][pixels] block per mip level, level 0 first; the
    // first size u32 sits at header offset 88 exactly as before, so
    // single-level output is byte-identical to the old writer.
    for block in &level_blocks {
        st.extend((block.len() as u32).to_le_bytes());
        st.extend(block);
    }
    Ok(chunk(0x15, &chunk(0x01, &st)))
}

/// Textures with pixels -> TXD bytes. Textures without pixels are
/// skipped with diagnostics; if none can be written, BLOCKED.
pub fn write_txd(textures: &[IrTexture], format: TxdFormat) -> Result<(Vec<u8>, ExportReport), Diagnostic> {
    write_txd_refs(&textures.iter().collect::<Vec<_>>(), format, &Default::default())
}

/// `force_opaque_keys`: sa_texture_key set of rasters referenced
/// only by opaque-class materials (see write_raster _v12).
fn write_txd_refs(
    textures: &[&IrTexture],
    format: TxdFormat,
    force_opaque_keys: &std::collections::HashSet<String>,
) -> Result<(Vec<u8>, ExportReport), Diagnostic> {
    let mut diagnostics = Vec::new();
    let mut natives = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for tex in textures.iter().copied() {
        let key = tex.name.to_ascii_lowercase();
        if seen.contains(&key) {
            diagnostics.push(Diagnostic::new("export_txd_duplicate_skipped", format!("duplicate texture name '{}' skipped", tex.name)));
            continue;
        }
        match write_raster(tex, format, force_opaque_keys.contains(&sa_texture_key(&tex.name)), &mut diagnostics) {
            Ok(bytes) => {
                seen.push(key);
                natives.extend(bytes);
            }
            Err(d) => diagnostics.push(d),
        }
    }
    if natives.is_empty() {
        return Err(blocked(
            "export_txd_blocked",
            format!("no texture could be written ({} skipped; see diagnostics)", textures.len()),
        ));
    }
    let mut dict_struct = Vec::new();
    dict_struct.extend((seen.len() as u16).to_le_bytes());
    dict_struct.extend(0u16.to_le_bytes()); // device id
    let payload = [chunk(0x01, &dict_struct), natives].concat();
    let bytes = chunk(0x16, &payload);
    Ok((bytes.clone(), ExportReport { format: "txd".into(), bytes: bytes.len(), diagnostics }))
}

// ---------------------------------------------------------------- COL

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColVersion {
    Col2,
    Col3,
}

/// SA collision model -> COL2/COL3 entry bytes. Face groups are
/// generated in chunks of 1024 faces with per-chunk bounds.
pub fn write_col(
    sa: &SaCollision,
    name: &str,
    model_id: u16,
    version: ColVersion,
) -> Result<(Vec<u8>, ExportReport), Diagnostic> {
    let mut diagnostics = Vec::new();
    if sa.faces.is_empty() && sa.spheres.is_empty() && sa.boxes.is_empty() {
        return Err(blocked("export_col_blocked", "collision model is empty; nothing to write".into()));
    }
    if sa.vertices.len() > 65_536 || sa.faces.len() > 65_535 || sa.spheres.len() > 65_535 || sa.boxes.len() > 65_535 {
        return Err(blocked(
            "export_col_blocked",
            format!(
                "counts exceed COL format limits (v={} f={} s={} b={}); decimation/splitting not implemented",
                sa.vertices.len(), sa.faces.len(), sa.spheres.len(), sa.boxes.len()
            ),
        ));
    }
    for (i, v) in sa.vertices.iter().enumerate() {
        if !v.iter().all(|c| c.is_finite() && c.abs() <= COL_COORD_LIMIT) {
            return Err(blocked(
                "export_col_blocked",
                format!("vertex {i} {v:?} outside COL fixed-point range +-{COL_COORD_LIMIT:.3} m"),
            ));
        }
    }
    for f in &sa.faces {
        if f.indices.iter().any(|i| *i as usize >= sa.vertices.len()) {
            return Err(blocked("export_col_blocked", format!("face indices {:?} out of range ({} vertices)", f.indices, sa.vertices.len())));
        }
    }

    let header_end = match version {
        ColVersion::Col2 => 0x6Cusize,
        ColVersion::Col3 => 0x78usize,
    };
    let mut body: Vec<u8> = Vec::new();
    let spheres_off = header_end + body.len();
    for s in &sa.spheres {
        for c in s.center {
            body.extend(c.to_le_bytes());
        }
        body.extend(s.radius.to_le_bytes());
        body.extend(s.surface);
    }
    let boxes_off = header_end + body.len();
    for b in &sa.boxes {
        for c in b.min {
            body.extend(c.to_le_bytes());
        }
        for c in b.max {
            body.extend(c.to_le_bytes());
        }
        body.extend(b.surface);
    }
    let vertices_off = header_end + body.len();
    for v in &sa.vertices {
        for c in v {
            let q = (c * 128.0).round().clamp(-32768.0, 32767.0) as i16;
            body.extend(q.to_le_bytes());
        }
    }
    if sa.vertices.len() % 2 == 1 {
        body.extend([0u8; 2]); // alignment pad proven by reader
    }
    // Face groups (28 B each) then u32 count then faces — the exact
    // order the proven parser reads.
    let mut groups: Vec<([f32; 3], [f32; 3], u16, u16)> = Vec::new();
    if !sa.faces.is_empty() {
        for (start, chunk_faces) in sa.faces.chunks(1024).enumerate() {
            let start_face = start * 1024;
            let end_face = start_face + chunk_faces.len() - 1;
            let pts: Vec<[f32; 3]> = chunk_faces
                .iter()
                .flat_map(|f| f.indices.iter().map(|i| sa.vertices[*i as usize]))
                .collect();
            let b = super::ir::IrBounds::from_positions(&pts);
            groups.push((b.min.unwrap_or([0.0; 3]), b.max.unwrap_or([0.0; 3]), start_face as u16, end_face as u16));
        }
        for (min, max, start_face, end_face) in &groups {
            for c in min {
                body.extend(c.to_le_bytes());
            }
            for c in max {
                body.extend(c.to_le_bytes());
            }
            body.extend(start_face.to_le_bytes());
            body.extend(end_face.to_le_bytes());
        }
        body.extend((groups.len() as u32).to_le_bytes());
    }
    let faces_off = header_end + body.len();
    for f in &sa.faces {
        for i in f.indices {
            body.extend((i as u16).to_le_bytes());
        }
        body.push(f.material);
        body.push(f.light);
    }

    let bounds = &sa.bounds;
    let bbox_min = bounds.min.unwrap_or([0.0; 3]);
    let bbox_max = bounds.max.unwrap_or([0.0; 3]);
    let sphere_center = bounds.sphere_center.unwrap_or([
        (bbox_min[0] + bbox_max[0]) / 2.0,
        (bbox_min[1] + bbox_max[1]) / 2.0,
        (bbox_min[2] + bbox_max[2]) / 2.0,
    ]);
    let sphere_radius = bounds.sphere_radius.unwrap_or(0.0);
    let flags: u32 = 2 | if groups.is_empty() { 0 } else { 8 }; // NOT_EMPTY | FACE_GROUPS
    let rel = |abs: usize| (abs - 4) as u32; // offsets relative to entry+4

    let name = trunc_name(name, 22, "COL model", &mut diagnostics);
    let mut out = vec![0u8; header_end];
    out[0..4].copy_from_slice(match version {
        ColVersion::Col2 => b"COL2",
        ColVersion::Col3 => b"COL3",
    });
    // Declared size: everything after the 8-byte magic+size prefix.
    let declared = (header_end + body.len() - 8) as u32;
    out[4..8].copy_from_slice(&declared.to_le_bytes());
    out[8..8 + name.len()].copy_from_slice(name.as_bytes());
    out[0x1E..0x20].copy_from_slice(&model_id.to_le_bytes());
    let put3 = |out: &mut [u8], off: usize, v: [f32; 3]| {
        for (i, c) in v.iter().enumerate() {
            out[off + i * 4..off + i * 4 + 4].copy_from_slice(&c.to_le_bytes());
        }
    };
    put3(&mut out, 0x20, bbox_min);
    put3(&mut out, 0x2C, bbox_max);
    put3(&mut out, 0x38, sphere_center);
    out[0x44..0x48].copy_from_slice(&sphere_radius.to_le_bytes());
    out[0x48..0x4A].copy_from_slice(&(sa.spheres.len() as u16).to_le_bytes());
    out[0x4A..0x4C].copy_from_slice(&(sa.boxes.len() as u16).to_le_bytes());
    out[0x4C..0x4E].copy_from_slice(&(sa.faces.len() as u16).to_le_bytes());
    out[0x50..0x54].copy_from_slice(&flags.to_le_bytes());
    out[0x54..0x58].copy_from_slice(&rel(spheres_off).to_le_bytes());
    out[0x58..0x5C].copy_from_slice(&rel(boxes_off).to_le_bytes());
    // 0x5C lines/cones offset: none written, flag bit 1 stays clear.
    out[0x60..0x64].copy_from_slice(&rel(vertices_off).to_le_bytes());
    out[0x64..0x68].copy_from_slice(&rel(faces_off).to_le_bytes());
    // 0x68 unknown, COL3 shadow fields at 0x6C/0x70/0x74 stay zero:
    // no shadow mesh is generated (documented loss vs COL3 sources).
    if version == ColVersion::Col3 {
        diagnostics.push(Diagnostic::new(
            "export_col_no_shadow",
            "COL3 written without shadow mesh (count 0); shadow generation is not implemented",
        ));
    }
    out.extend(body);
    Ok((out.clone(), ExportReport { format: "col".into(), bytes: out.len(), diagnostics }))
}

// ------------------------------------------------------- round-trip

#[derive(Debug, Clone, Default, Serialize)]
pub struct RoundTripReport {
    pub dff_geometries: usize,
    pub dff_vertices: usize,
    pub dff_triangles: usize,
    pub dff_materials: usize,
    pub dff_texture_names: Vec<String>,
    pub txd_textures: usize,
    pub txd_decoded: usize,
    pub col_models: usize,
    pub col_body_status: Vec<String>,
    pub col_vertices: usize,
    pub col_faces: usize,
    pub col_spheres: usize,
    pub col_boxes: usize,
    pub diagnostics: Vec<Diagnostic>,
}

/// Re-read exported bytes with the existing SA readers and summarise.
/// Any reader error becomes a diagnostic (export not proven).
pub fn round_trip(dff: Option<&[u8]>, txd: Option<&[u8]>, col: Option<&[u8]>) -> RoundTripReport {
    let mut r = RoundTripReport::default();
    if let Some(bytes) = dff {
        match crate::assets::dff::parse(bytes) {
            Ok(parsed) => {
                r.dff_geometries = parsed.geometries.len();
                for g in &parsed.geometries {
                    r.dff_vertices += g.positions.len();
                    r.dff_triangles += g.triangles.len();
                    r.dff_materials += g.materials.len();
                    for m in &g.materials {
                        if let Some(n) = &m.texture_name {
                            r.dff_texture_names.push(n.clone());
                        }
                    }
                }
                for w in parsed.warnings {
                    r.diagnostics.push(Diagnostic::new("round_trip_dff_warning", w));
                }
            }
            Err(e) => r.diagnostics.push(Diagnostic::new("round_trip_dff_failed", e.to_string())),
        }
    }
    if let Some(bytes) = txd {
        match crate::assets::txd::parse(bytes) {
            Ok(parsed) => {
                r.txd_textures = parsed.textures.len();
                for t in &parsed.textures {
                    for raster in &t.rasters {
                        let raw = &bytes[raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
                        match crate::assets::txd::decode_rgba8(raster, raw) {
                            Ok(Some(_)) => r.txd_decoded += 1,
                            Ok(None) => r.diagnostics.push(Diagnostic::new(
                                "round_trip_txd_unsupported",
                                format!("raster '{}' format not decodable by SA reader", raster.name),
                            )),
                            Err(e) => r.diagnostics.push(Diagnostic::new("round_trip_txd_failed", e.to_string())),
                        }
                    }
                }
            }
            Err(e) => r.diagnostics.push(Diagnostic::new("round_trip_txd_failed", e.to_string())),
        }
    }
    if let Some(bytes) = col {
        match crate::assets::col::parse(bytes) {
            Ok(parsed) => {
                r.col_models = parsed.models.len();
                for m in &parsed.models {
                    r.col_body_status.push(m.body_status.clone());
                    r.col_vertices += m.vertex_count();
                    r.col_faces += m.face_count();
                    if let Some(body) = &m.body {
                        r.col_spheres += body.spheres.len();
                        r.col_boxes += body.boxes.len();
                        for w in &body.warnings {
                            r.diagnostics.push(Diagnostic::new("round_trip_col_warning", w.clone()));
                        }
                    }
                }
            }
            Err(e) => r.diagnostics.push(Diagnostic::new("round_trip_col_failed", e.to_string())),
        }
    }
    r
}

// ------------------------------------------------- folder export API

#[derive(Debug, Clone, Serialize)]
pub struct ExportedFile {
    pub file_name: String,
    /// "written" | "conflict" | "blocked"
    pub status: String,
    pub path: Option<String>,
    pub bytes: usize,
    pub existing_size: Option<u64>,
    pub existing_modified_ms: Option<i64>,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, Default)]
pub struct FolderExportOptions {
    pub dff: DffOptions,
    pub txd_format: Option<TxdFormat>,
    pub col_version: Option<ColVersion>,
    pub model_id: u16,
    /// Explicit user-confirmed overwrite + the fingerprint they saw,
    /// per file name. Absent = never overwrite (Phase 8 semantics).
    pub overwrite: Vec<(String, Option<u64>, Option<i64>)>,
    /// (dff, txd, col) selection; `None` = all formats. Unselected
    /// formats are reported blocked/skipped and never written.
    pub formats: Option<(bool, bool, bool)>,
}

fn fingerprint(path: &Path) -> (Option<u64>, Option<i64>) {
    match std::fs::metadata(path) {
        Ok(m) => {
            let ms = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64);
            (Some(m.len()), ms)
        }
        Err(_) => (None, None),
    }
}

fn guard_dir(dir: &Path) -> Result<PathBuf, Diagnostic> {
    let canonical = dir
        .canonicalize()
        .map_err(|e| blocked("export_dir_invalid", format!("export folder {} cannot be resolved: {e}", dir.display())))?;
    if canonical
        .components()
        .any(|c| c.as_os_str().to_string_lossy().eq_ignore_ascii_case("SERVER_SAMP_CEF"))
    {
        return Err(blocked(
            "export_dir_production",
            "export folder is inside SERVER_SAMP_CEF (production); refused".into(),
        ));
    }
    Ok(canonical)
}

fn sanitize_basename(base: &str) -> Result<String, Diagnostic> {
    let clean: String = base
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let clean = clean.trim_matches('_').to_string();
    if clean.is_empty() || clean == "." || clean == ".." {
        return Err(blocked("export_bad_basename", format!("basename '{base}' has no usable characters")));
    }
    Ok(clean)
}

fn write_one(
    dir: &Path,
    file_name: &str,
    content: &[u8],
    overwrite: Option<(Option<u64>, Option<i64>)>,
    diagnostics: Vec<Diagnostic>,
) -> ExportedFile {
    use std::io::Write;
    let path = dir.join(file_name);
    let conflict = |diagnostics: Vec<Diagnostic>| {
        let (size, modified) = fingerprint(&path);
        ExportedFile {
            file_name: file_name.to_string(),
            status: "conflict".into(),
            path: Some(path.to_string_lossy().to_string()),
            bytes: 0,
            existing_size: size,
            existing_modified_ms: modified,
            diagnostics,
        }
    };
    match overwrite {
        None => match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => match f.write_all(content) {
                Ok(()) => ExportedFile {
                    file_name: file_name.to_string(),
                    status: "written".into(),
                    path: Some(path.to_string_lossy().to_string()),
                    bytes: content.len(),
                    existing_size: None,
                    existing_modified_ms: None,
                    diagnostics,
                },
                Err(e) => {
                    let _ = std::fs::remove_file(&path);
                    let mut d = diagnostics;
                    d.push(blocked("export_write_failed", e.to_string()));
                    ExportedFile { file_name: file_name.to_string(), status: "blocked".into(), path: None, bytes: 0, existing_size: None, existing_modified_ms: None, diagnostics: d }
                }
            },
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => conflict(diagnostics),
            Err(e) => {
                let mut d = diagnostics;
                d.push(blocked("export_write_failed", e.to_string()));
                ExportedFile { file_name: file_name.to_string(), status: "blocked".into(), path: None, bytes: 0, existing_size: None, existing_modified_ms: None, diagnostics: d }
            }
        },
        Some((expected_size, expected_modified)) => {
            let (size, modified) = fingerprint(&path);
            if size.is_none() || size != expected_size || modified != expected_modified {
                return conflict(diagnostics);
            }
            let tmp = dir.join(format!(".{file_name}.tmp-{}", std::process::id()));
            let write_tmp = (|| -> std::io::Result<()> {
                let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
                f.write_all(content)
            })();
            if let Err(e) = write_tmp {
                let _ = std::fs::remove_file(&tmp);
                let mut d = diagnostics;
                d.push(blocked("export_write_failed", e.to_string()));
                return ExportedFile { file_name: file_name.to_string(), status: "blocked".into(), path: None, bytes: 0, existing_size: None, existing_modified_ms: None, diagnostics: d };
            }
            let (size2, modified2) = fingerprint(&path);
            if size2 != expected_size || modified2 != expected_modified {
                let _ = std::fs::remove_file(&tmp);
                return conflict(diagnostics);
            }
            match std::fs::rename(&tmp, &path) {
                Ok(()) => ExportedFile {
                    file_name: file_name.to_string(),
                    status: "written".into(),
                    path: Some(path.to_string_lossy().to_string()),
                    bytes: content.len(),
                    existing_size: None,
                    existing_modified_ms: None,
                    diagnostics,
                },
                Err(e) => {
                    let _ = std::fs::remove_file(&tmp);
                    let mut d = diagnostics;
                    d.push(blocked("export_write_failed", e.to_string()));
                    ExportedFile { file_name: file_name.to_string(), status: "blocked".into(), path: None, bytes: 0, existing_size: None, existing_modified_ms: None, diagnostics: d }
                }
            }
        }
    }
}

/// Texture-name key exactly as the DFF/TXD writers emit it:
/// sanitised, truncated to the 31-char SA field, case-insensitive.
fn sa_texture_key(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_ascii_graphic() || c == ' ' { c } else { '_' }).collect();
    clean[..clean.len().min(31)].to_ascii_lowercase()
}

/// Textures to write into this asset's TXD: only those referenced
/// as diffuse by the selected submeshes' materials. An interior
/// part asset otherwise carries the whole entity texture set
/// (normal/spec/bump included): bengkel room1 part1/part2 TXDs
/// held 61 identical rasters each and were the two models the DL
/// client deleted on download, while room3 (47 rasters, more
/// vertices/materials) was accepted (in-game 2027-01-01). SA has
/// no use for the unreferenced maps. Order follows
/// `asset.textures`; duplicates are left to `write_txd`. With no
/// diffuse references at all, previous behaviour is kept (write
/// everything) rather than producing an empty TXD.
fn txd_textures_for_export<'a>(asset: &'a IrAsset, opts: &DffOptions) -> (Vec<&'a IrTexture>, Vec<Diagnostic>) {
    let mut refs: Vec<(String, String)> = Vec::new(); // (key, display name)
    for s in select_submeshes(asset, opts) {
        if let Some(tex) = s
            .material_index
            .and_then(|i| asset.materials.get(i))
            .and_then(|m| m.diffuse_texture.as_ref())
        {
            let key = sa_texture_key(tex);
            if !refs.iter().any(|(k, _)| *k == key) {
                refs.push((key, tex.clone()));
            }
        }
    }
    if refs.is_empty() {
        return (asset.textures.iter().collect(), Vec::new());
    }
    let kept: Vec<&IrTexture> = asset
        .textures
        .iter()
        .filter(|t| refs.iter().any(|(k, _)| *k == sa_texture_key(&t.name)))
        .collect();
    let mut diagnostics = Vec::new();
    for (key, display) in &refs {
        if !asset.textures.iter().any(|t| sa_texture_key(&t.name) == *key) {
            diagnostics.push(Diagnostic::new(
                "export_txd_referenced_texture_missing",
                format!("diffuse texture '{display}' referenced by an exported material has no texture in the asset; DFF will reference a raster the TXD does not contain"),
            ));
        }
    }
    if kept.len() < asset.textures.len() {
        diagnostics.push(Diagnostic::new(
            "export_txd_pruned_unreferenced",
            format!(
                "TXD pruned to {} of {} textures: only diffuse textures referenced by the exported materials are written; {} unreferenced (normal/spec/bump/other) dropped",
                kept.len(),
                asset.textures.len(),
                asset.textures.len() - kept.len()
            ),
        ));
    }
    (kept, diagnostics)
}

/// _v12 opaque-raster preparation for a paired DFF+TXD export:
/// which diffuse rasters must be written with alpha forced 255
/// because every referencing material is opaque-class (SA
/// blends by raster alpha even under material alpha 255).
/// A raster shared by opaque AND alpha/glass materials cannot
/// be forced without breaking the transparent use, so it is
/// duplicated under a `_opq` name, the opaque materials are
/// repointed at the copy (DFF and TXD stay consistent), and
/// only the copy is forced. Bengkel audit: 0 mixed-use
/// textures, 8 opaque-only alpha textures after the class fix.
fn opaque_raster_prep<'a>(
    asset: &'a IrAsset,
    opts: &DffOptions,
) -> (std::borrow::Cow<'a, IrAsset>, std::collections::HashSet<String>, Vec<Diagnostic>) {
    // key -> (used by opaque, used by alpha/glass)
    let mut usage: std::collections::BTreeMap<String, (bool, bool)> = Default::default();
    for s in select_submeshes(asset, opts) {
        let Some(m) = s.material_index.and_then(|i| asset.materials.get(i)) else { continue };
        let Some(tex) = &m.diffuse_texture else { continue };
        if !diffuse_has_pixels(asset, tex) { continue; }
        let e = usage.entry(sa_texture_key(tex)).or_default();
        if sa_material_class(asset, m) == SaMatClass::Opaque { e.0 = true; } else { e.1 = true; }
    }
    let mut force: std::collections::HashSet<String> = usage.iter()
        .filter(|(_, (opaque, transparent))| *opaque && !*transparent)
        .map(|(k, _)| k.clone()).collect();
    let mixed: Vec<String> = usage.iter()
        .filter(|(_, (opaque, transparent))| *opaque && *transparent)
        .map(|(k, _)| k.clone()).collect();
    if mixed.is_empty() {
        return (std::borrow::Cow::Borrowed(asset), force, Vec::new());
    }
    let mut owned = asset.clone();
    let mut diagnostics = Vec::new();
    for key in mixed {
        let Some(src) = owned.textures.iter()
            .find(|t| t.rgba8.is_some() && sa_texture_key(&t.name) == key).cloned()
        else { continue };
        // `_opq` copy name inside the 31-char SA field, unique.
        let base: String = src.name.chars().take(26).collect();
        let mut copy_name = format!("{base}_opq");
        let mut n = 2;
        while owned.textures.iter().any(|t| sa_texture_key(&t.name) == sa_texture_key(&copy_name)) {
            copy_name = format!("{}_opq{n}", src.name.chars().take(25).collect::<String>());
            n += 1;
        }
        let mut copy = src.clone();
        copy.name = copy_name.clone();
        owned.textures.push(copy);
        // Repoint opaque materials only; class is decided on
        // the original asset so the copy's identical pixels
        // cannot flip it.
        let repoint: Vec<usize> = asset.materials.iter().enumerate()
            .filter(|(_, m)| m.diffuse_texture.as_deref()
                .map(|t| sa_texture_key(t) == key).unwrap_or(false)
                && sa_material_class(asset, m) == SaMatClass::Opaque)
            .map(|(i, _)| i).collect();
        for i in repoint {
            owned.materials[i].diffuse_texture = Some(copy_name.clone());
        }
        force.insert(sa_texture_key(&copy_name));
        diagnostics.push(Diagnostic::new(
            "export_txd_opaque_raster_duplicated",
            format!("texture '{}' is shared by opaque and transparent materials; opaque materials repointed at duplicated raster '{copy_name}' with alpha forced 255, original raster alpha kept for the transparent use", src.name),
        ));
    }
    (std::borrow::Cow::Owned(owned), force, diagnostics)
}

/// Export DFF/TXD/COL for one IR asset into a user folder. Each
/// format is attempted independently; a BLOCKED format is reported,
/// never written as a fake file. Returns per-file results plus the
/// round-trip proof over the bytes that were produced.
pub fn export_asset_to_folder(
    asset: &IrAsset,
    dir: &Path,
    basename: &str,
    opts: &FolderExportOptions,
) -> Result<(Vec<ExportedFile>, RoundTripReport), Diagnostic> {
    let base = sanitize_basename(basename)?;
    std::fs::create_dir_all(dir)
        .map_err(|e| blocked("export_dir_invalid", format!("export folder {} cannot be created: {e}", dir.display())))?;
    let dir = guard_dir(dir)?;
    // _v12: opaque-only diffuse rasters get alpha forced 255 in
    // the TXD; mixed-use rasters are duplicated for the opaque
    // materials (asset shadowed so DFF/TXD names stay paired).
    let (asset_cow, force_opaque_keys, opaque_prep_diags) = opaque_raster_prep(asset, &opts.dff);
    let asset = &*asset_cow;

    let mut produced: Vec<(String, Vec<u8>, Vec<Diagnostic>)> = Vec::new();
    let mut results: Vec<ExportedFile> = Vec::new();

    let (want_dff, want_txd, want_col) = opts.formats.unwrap_or((true, true, true));
    let skipped = |ext: &str| ExportedFile {
        file_name: format!("{base}.{ext}"),
        status: "blocked".into(),
        path: None,
        bytes: 0,
        existing_size: None,
        existing_modified_ms: None,
        diagnostics: vec![Diagnostic::new("skipped_by_user", "format not selected for export")],
    };
    if !want_dff { results.push(skipped("dff")); }
    if !want_txd { results.push(skipped("txd")); }
    if !want_col && asset.collision.is_some() { results.push(skipped("col")); }
    match if want_dff { write_dff(asset, &opts.dff) } else { Err(blocked("skipped_by_user", "dff not selected".into())) } {
        Ok((bytes, report)) => produced.push((format!("{base}.dff"), bytes, report.diagnostics)),
        Err(d) if want_dff => results.push(ExportedFile {
            file_name: format!("{base}.dff"),
            status: "blocked".into(),
            path: None,
            bytes: 0,
            existing_size: None,
            existing_modified_ms: None,
            diagnostics: vec![d],
        }),
        Err(_) => {}
    }
    let (txd_textures, txd_prune_diags) = if want_txd {
        txd_textures_for_export(asset, &opts.dff)
    } else {
        (Vec::new(), Vec::new())
    };
    match if want_txd { write_txd_refs(&txd_textures, opts.txd_format.unwrap_or(TxdFormat::Auto), &force_opaque_keys) } else { Err(blocked("skipped_by_user", "txd not selected".into())) } {
        Ok((bytes, report)) => {
            let mut diagnostics = txd_prune_diags;
            diagnostics.extend(opaque_prep_diags.clone());
            diagnostics.extend(report.diagnostics);
            produced.push((format!("{base}.txd"), bytes, diagnostics));
        }
        Err(d) if want_txd => {
            // DL AddSimpleModel names a .txd for every model: a
            // part whose diffuse textures are ALL absent from the
            // source (exterior city pieces, _v8) still needs the
            // file to exist or the client download fails. Write a
            // 4x4 neutral-grey placeholder dictionary; the DFF
            // materials are already untextured grey, so nothing
            // references the placeholder raster.
            // One grey raster per diffuse name the DFF references
            // (metadata-only assets keep their references), so
            // every DFF texture name exists in the paired TXD.
            let mut ref_names: Vec<String> = Vec::new();
            for sub in select_submeshes(asset, &opts.dff) {
                if let Some(name) = sub.material_index
                    .and_then(|i| asset.materials.get(i))
                    .and_then(|m| m.diffuse_texture.as_ref())
                {
                    let trunc: String = name.chars().take(31).collect();
                    if !ref_names.iter().any(|n| n.eq_ignore_ascii_case(&trunc)) {
                        ref_names.push(trunc);
                    }
                }
            }
            if ref_names.is_empty() { ref_names.push("placeholder".into()); }
            let placeholders: Vec<super::ir::IrTexture> = ref_names.iter()
                .map(|name| super::ir::IrTexture {
                    name: name.clone(),
                    width: Some(4), height: Some(4),
                    source_format: None, mip_levels: Some(1),
                    has_alpha: Some(false),
                    rgba8: Some(vec![128u8, 128, 128, 255].repeat(16)),
                    pixel_status: super::ir::PropStatus::Approximated,
                    provenance: "placeholder: no source texture pixels".into(),
                }).collect();
            match write_txd_refs(&placeholders.iter().collect::<Vec<_>>(),
                    opts.txd_format.unwrap_or(TxdFormat::Auto), &Default::default()) {
                Ok((bytes, report)) => {
                    let mut diagnostics = txd_prune_diags;
                    diagnostics.push(Diagnostic::new(
                        "export_txd_placeholder",
                        format!("no source texture could be written ({}) ; placeholder TXD written so the DL model pair is complete, DFF materials untextured grey", d.message)));
                    diagnostics.extend(report.diagnostics);
                    produced.push((format!("{base}.txd"), bytes, diagnostics));
                }
                Err(_) => {
                    let mut diagnostics = txd_prune_diags;
                    diagnostics.push(d);
                    results.push(ExportedFile {
                        file_name: format!("{base}.txd"),
                        status: "blocked".into(),
                        path: None,
                        bytes: 0,
                        existing_size: None,
                        existing_modified_ms: None,
                        diagnostics,
                    });
                }
            }
        }
        Err(_) => {}
    }
    if let Some(col) = asset.collision.as_ref().filter(|_| want_col) {
        let (sa, _metrics) = convert_collision(col, CollisionOptions::default());
        match write_col(&sa, &base, opts.model_id, opts.col_version.unwrap_or(ColVersion::Col3)) {
            Ok((bytes, report)) => produced.push((format!("{base}.col"), bytes, report.diagnostics)),
            Err(d) => results.push(ExportedFile {
                file_name: format!("{base}.col"),
                status: "blocked".into(),
                path: None,
                bytes: 0,
                existing_size: None,
                existing_modified_ms: None,
                diagnostics: vec![d],
            }),
        }
    }

    let get = |ext: &str| produced.iter().find(|(n, _, _)| n.ends_with(ext)).map(|(_, b, _)| b.as_slice());
    let proof = round_trip(get(".dff"), get(".txd"), get(".col"));

    for (name, bytes, diagnostics) in produced {
        let overwrite = opts
            .overwrite
            .iter()
            .find(|(n, _, _)| n == &name)
            .map(|(_, s, m)| (*s, *m));
        results.push(write_one(&dir, &name, &bytes, overwrite, diagnostics));
    }
    results.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    Ok((results, proof))
}
