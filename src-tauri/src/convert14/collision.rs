//! Collision converter (P14-5): IR collision tree (from a GTA V
//! BoundsFile / embedded drawable Bounds) -> a flat GTA SA-shaped
//! collision model ([`SaCollision`]) that the COL exporter writes and
//! the existing COL parser re-reads.
//!
//! Mapping decisions (documented, never silent):
//! - Triangle polygons -> collision mesh faces (exact).
//! - Sphere polygons / Sphere nodes -> COL spheres (exact).
//! - Box nodes (BoxMin/BoxMax) -> COL boxes (exact, axis-aligned as
//!   stored). Box polygons (vertex list) -> AABB of their vertices
//!   (Approximated: orientation, if any, is lost).
//! - Capsule / Cylinder polygons have no COL equivalent: approximated
//!   by a chain of spheres along the segment, spacing <= radius
//!   (Approximated, counted in diagnostics). A capsule with missing
//!   radius/endpoints is dropped with a diagnostic, never invented.
//! - Surface/material: a source `material_index` is carried into the
//!   COL surface material byte only when present (<= 255; larger is
//!   clamped with a loss diagnostic). GTA V material indices and GTA
//!   SA surface ids are different namespaces, so this is Approximated
//!   at best. Absent index -> material 0 with status Missing; no
//!   surface is fabricated. Flag/brightness/light bytes stay 0.
//! - Transform: the Phase 13 bounds model carries no node transform,
//!   so conversion is identity unless the caller supplies
//!   [`CollisionOptions::offset`] / `scale`, applied uniformly.
//! - Degenerate / invalid-index / non-finite triangles are dropped
//!   with counts; caps mirror the COL format (u16 face indices and
//!   u16 sphere/box/face counts, i16/128 vertex range +-255.992).

use super::ir::{IrBounds, IrCollision, PropStatus};
use crate::gta5::Diagnostic;
use serde::Serialize;
use std::collections::BTreeMap;

/// COL vertex fixed-point range: i16 / 128.
pub const COL_COORD_LIMIT: f32 = 32767.0 / 128.0;
/// COL face indices are u16.
pub const COL_MAX_VERTICES: usize = 65_536;
/// COL header counts (spheres/boxes/faces) are u16.
pub const COL_MAX_COUNT: usize = 65_535;
/// Cap on spheres generated for one capsule/cylinder approximation.
const MAX_CHAIN_SPHERES: usize = 256;

#[derive(Debug, Clone, Copy)]
pub struct CollisionOptions {
    pub offset: [f32; 3],
    pub scale: f32,
}

impl Default for CollisionOptions {
    fn default() -> Self {
        Self { offset: [0.0; 3], scale: 1.0 }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SaSphere {
    pub center: [f32; 3],
    pub radius: f32,
    /// TSurface bytes: material, flag, brightness, light.
    pub surface: [u8; 4],
}

#[derive(Debug, Clone, Serialize)]
pub struct SaBox {
    pub min: [f32; 3],
    pub max: [f32; 3],
    pub surface: [u8; 4],
}

#[derive(Debug, Clone, Serialize)]
pub struct SaFace {
    pub indices: [u32; 3],
    pub material: u8,
    pub light: u8,
}

/// Flat GTA SA collision model: exactly what a COL2/COL3 entry holds.
#[derive(Debug, Clone, Default, Serialize)]
pub struct SaCollision {
    pub spheres: Vec<SaSphere>,
    pub boxes: Vec<SaBox>,
    pub vertices: Vec<[f32; 3]>,
    pub faces: Vec<SaFace>,
    pub bounds: IrBounds,
    pub status: BTreeMap<&'static str, PropStatus>,
    pub diagnostics: Vec<Diagnostic>,
}

/// Source-vs-converted comparison metrics (counts, bounds, volumes).
#[derive(Debug, Clone, Default, Serialize)]
pub struct CollisionMetrics {
    pub source_nodes: usize,
    pub source_vertices: usize,
    pub source_triangles: usize,
    pub source_spheres: usize,
    pub source_boxes: usize,
    pub source_capsules: usize,
    pub source_unsupported: usize,
    pub converted_vertices: usize,
    pub converted_faces: usize,
    pub converted_spheres: usize,
    pub converted_boxes: usize,
    pub dropped_triangles: usize,
    pub approximated_primitives: usize,
    pub source_bounds: IrBounds,
    pub converted_bounds: IrBounds,
    /// Bounding-box volume (m^3) of source vs converted bounds.
    pub source_bbox_volume: f64,
    pub converted_bbox_volume: f64,
    /// Sum of sphere volumes + box volumes (converted side only;
    /// source primitives have no single comparable volume).
    pub converted_primitive_volume: f64,
    /// Total collision-mesh surface area (m^2), converted faces.
    pub converted_mesh_area: f64,
}

fn diag(code: &'static str, msg: String) -> Diagnostic {
    Diagnostic::new(code, msg)
}

fn finite3(p: [f32; 3]) -> bool {
    p.iter().all(|c| c.is_finite())
}

fn surface_byte(
    material_index: Option<u32>,
    what: &str,
    diagnostics: &mut Vec<Diagnostic>,
    saw_material: &mut bool,
    clamped: &mut bool,
) -> u8 {
    match material_index {
        Some(i) => {
            *saw_material = true;
            if i > 255 {
                *clamped = true;
                diagnostics.push(diag(
                    "collision_material_clamped",
                    format!("{what}: source material index {i} exceeds COL surface byte; clamped to 255"),
                ));
                255
            } else {
                i as u8
            }
        }
        None => 0,
    }
}

struct Ctx {
    opts: CollisionOptions,
    out: SaCollision,
    metrics: CollisionMetrics,
    saw_material: bool,
    clamped_material: bool,
    approximated: bool,
}

impl Ctx {
    fn xform(&self, p: [f32; 3]) -> [f32; 3] {
        [
            p[0] * self.opts.scale + self.opts.offset[0],
            p[1] * self.opts.scale + self.opts.offset[1],
            p[2] * self.opts.scale + self.opts.offset[2],
        ]
    }

    fn chain_spheres(
        &mut self,
        a: [f32; 3],
        b: [f32; 3],
        radius: f32,
        material: u8,
        kind: &str,
    ) {
        let (a, b) = (self.xform(a), self.xform(b));
        let r = radius * self.opts.scale.abs();
        let d = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2) + (b[2] - a[2]).powi(2)).sqrt();
        let steps = if r > 0.0 {
            ((d / r).ceil() as usize).clamp(1, MAX_CHAIN_SPHERES - 1)
        } else {
            1
        };
        if d / (steps as f32) > r && r > 0.0 {
            self.out.diagnostics.push(diag(
                "collision_chain_capped",
                format!("{kind}: segment {d:.2} m needs more than {MAX_CHAIN_SPHERES} spheres at radius {r:.3}; spacing widened"),
            ));
        }
        for i in 0..=steps {
            let t = i as f32 / steps as f32;
            self.out.spheres.push(SaSphere {
                center: [
                    a[0] + (b[0] - a[0]) * t,
                    a[1] + (b[1] - a[1]) * t,
                    a[2] + (b[2] - a[2]) * t,
                ],
                radius: r,
                surface: [material, 0, 0, 0],
            });
        }
        self.metrics.approximated_primitives += 1;
        self.approximated = true;
        self.out.diagnostics.push(diag(
            "collision_primitive_approximated",
            format!("{kind} approximated by {} COL spheres along its segment (no COL capsule/cylinder)", steps + 1),
        ));
    }

    fn walk(&mut self, node: &IrCollision) {
        self.metrics.source_nodes += 1;
        self.metrics.source_vertices += node.vertices.len();
        let node_kind = node.node_type.to_ascii_lowercase();

        // Leaf primitive nodes carry their shape in bounds, not polygons.
        if node.primitives.is_empty() && node.children.is_empty() {
            match node_kind.as_str() {
                "box" => {
                    if let (Some(min), Some(max)) = (node.bounds.min, node.bounds.max) {
                        if finite3(min) && finite3(max) {
                            let material = surface_byte(None, "box node", &mut self.out.diagnostics, &mut self.saw_material, &mut self.clamped_material);
                            let (mut lo, mut hi) = (self.xform(min), self.xform(max));
                            for i in 0..3 {
                                if lo[i] > hi[i] {
                                    std::mem::swap(&mut lo[i], &mut hi[i]);
                                }
                            }
                            self.metrics.source_boxes += 1;
                            self.out.boxes.push(SaBox { min: lo, max: hi, surface: [material, 0, 0, 0] });
                            return;
                        }
                    }
                    self.out.diagnostics.push(diag("collision_box_missing_bounds", "Box node without finite BoxMin/BoxMax dropped".into()));
                    self.metrics.source_unsupported += 1;
                    return;
                }
                "sphere" => {
                    if let (Some(center), Some(radius)) = (node.bounds.sphere_center, node.bounds.sphere_radius) {
                        if finite3(center) && radius.is_finite() && radius >= 0.0 {
                            self.metrics.source_spheres += 1;
                            self.out.spheres.push(SaSphere {
                                center: self.xform(center),
                                radius: radius * self.opts.scale.abs(),
                                surface: [0, 0, 0, 0],
                            });
                            return;
                        }
                    }
                    self.out.diagnostics.push(diag("collision_sphere_missing_bounds", "Sphere node without finite centre/radius dropped".into()));
                    self.metrics.source_unsupported += 1;
                    return;
                }
                _ => {}
            }
        }

        // Mesh vertices are appended per node; face indices re-based.
        // Only vertices actually referenced by kept faces would need
        // compaction — vertices are kept whole so indices stay exact,
        // and unreferenced vertices are reported by the metrics gap.
        let base = self.out.vertices.len() as u32;
        let mut node_vertices: Vec<[f32; 3]> = Vec::with_capacity(node.vertices.len());
        for v in &node.vertices {
            node_vertices.push(self.xform(*v));
        }

        let mut kept_faces: Vec<SaFace> = Vec::new();
        for poly in &node.primitives {
            let kind = poly.kind.to_ascii_lowercase();
            let material = surface_byte(
                poly.material_index,
                &format!("{} polygon", poly.kind),
                &mut self.out.diagnostics,
                &mut self.saw_material,
                &mut self.clamped_material,
            );
            let pts: Vec<Option<[f32; 3]>> = poly
                .vertex_indices
                .iter()
                .map(|i| node.vertices.get(*i as usize).copied())
                .collect();
            match kind.as_str() {
                "triangle" => {
                    self.metrics.source_triangles += 1;
                    if poly.vertex_indices.len() != 3 || pts.iter().any(|p| p.is_none()) {
                        self.metrics.dropped_triangles += 1;
                        self.out.diagnostics.push(diag(
                            "collision_triangle_invalid",
                            format!("triangle with indices {:?} dropped (needs 3 in-range vertices of {})", poly.vertex_indices, node.vertices.len()),
                        ));
                        continue;
                    }
                    let idx = poly.vertex_indices.clone();
                    if idx[0] == idx[1] || idx[1] == idx[2] || idx[0] == idx[2] {
                        self.metrics.dropped_triangles += 1;
                        continue;
                    }
                    let p: Vec<[f32; 3]> = pts.iter().map(|p| self.xform(p.unwrap())).collect();
                    if !p.iter().all(|q| finite3(*q)) {
                        self.metrics.dropped_triangles += 1;
                        self.out.diagnostics.push(diag("collision_triangle_non_finite", "triangle with non-finite vertex dropped".into()));
                        continue;
                    }
                    let u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
                    let v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
                    let cross = [
                        u[1] * v[2] - u[2] * v[1],
                        u[2] * v[0] - u[0] * v[2],
                        u[0] * v[1] - u[1] * v[0],
                    ];
                    if cross.iter().all(|c| c.abs() < 1e-12) {
                        self.metrics.dropped_triangles += 1;
                        continue;
                    }
                    kept_faces.push(SaFace {
                        indices: [base + idx[0], base + idx[1], base + idx[2]],
                        material,
                        light: 0,
                    });
                }
                "sphere" => {
                    self.metrics.source_spheres += 1;
                    match (pts.first().copied().flatten(), poly.radius) {
                        (Some(center), Some(radius)) if finite3(center) && radius.is_finite() && radius >= 0.0 => {
                            self.out.spheres.push(SaSphere {
                                center: self.xform(center),
                                radius: radius * self.opts.scale.abs(),
                                surface: [material, 0, 0, 0],
                            });
                        }
                        _ => {
                            self.metrics.source_unsupported += 1;
                            self.out.diagnostics.push(diag(
                                "collision_sphere_incomplete",
                                format!("sphere polygon indices={:?} radius={:?} dropped (centre/radius missing)", poly.vertex_indices, poly.radius),
                            ));
                        }
                    }
                }
                "capsule" | "cylinder" => {
                    self.metrics.source_capsules += 1;
                    let ends = (pts.first().copied().flatten(), pts.get(1).copied().flatten());
                    match (ends, poly.radius) {
                        ((Some(a), Some(b)), Some(radius))
                            if finite3(a) && finite3(b) && radius.is_finite() && radius > 0.0 =>
                        {
                            self.chain_spheres(a, b, radius, material, &poly.kind);
                        }
                        _ => {
                            self.metrics.source_unsupported += 1;
                            self.out.diagnostics.push(diag(
                                "collision_capsule_incomplete",
                                format!("{} polygon indices={:?} radius={:?} dropped (endpoints/radius missing)", poly.kind, poly.vertex_indices, poly.radius),
                            ));
                        }
                    }
                }
                "box" => {
                    self.metrics.source_boxes += 1;
                    let valid: Vec<[f32; 3]> = pts.iter().flatten().copied().filter(|p| finite3(*p)).collect();
                    if valid.len() >= 2 && valid.len() == pts.len() {
                        let b = IrBounds::from_positions(&valid.iter().map(|p| self.xform(*p)).collect::<Vec<_>>());
                        self.out.boxes.push(SaBox {
                            min: b.min.unwrap(),
                            max: b.max.unwrap(),
                            surface: [material, 0, 0, 0],
                        });
                        self.metrics.approximated_primitives += 1;
                        self.approximated = true;
                        self.out.diagnostics.push(diag(
                            "collision_primitive_approximated",
                            format!("box polygon ({} vertices) approximated by its axis-aligned bounding box", valid.len()),
                        ));
                    } else {
                        self.metrics.source_unsupported += 1;
                        self.out.diagnostics.push(diag(
                            "collision_box_incomplete",
                            format!("box polygon indices={:?} dropped (vertices missing/non-finite)", poly.vertex_indices),
                        ));
                    }
                }
                other => {
                    self.metrics.source_unsupported += 1;
                    self.out.diagnostics.push(diag(
                        "collision_primitive_unsupported",
                        format!("collision polygon kind '{other}' has no COL mapping; dropped"),
                    ));
                }
            }
        }

        if !kept_faces.is_empty() {
            self.out.vertices.extend(node_vertices);
            self.out.faces.extend(kept_faces);
        }

        for child in &node.children {
            self.walk(child);
        }
    }
}

fn bbox_volume(b: &IrBounds) -> f64 {
    match (b.min, b.max) {
        (Some(min), Some(max)) => (0..3).map(|i| (max[i] - min[i]).max(0.0) as f64).product(),
        _ => 0.0,
    }
}

/// Convert an IR collision tree to the flat SA model plus metrics.
/// The result may still exceed COL format caps — that is reported in
/// diagnostics/status here and enforced (BLOCKED) by the exporter and
/// the compatibility report, never by silent truncation.
pub fn convert_collision(root: &IrCollision, opts: CollisionOptions) -> (SaCollision, CollisionMetrics) {
    let mut ctx = Ctx {
        opts,
        out: SaCollision::default(),
        metrics: CollisionMetrics::default(),
        saw_material: false,
        clamped_material: false,
        approximated: false,
    };
    if !opts.scale.is_finite() || opts.scale == 0.0 || !finite3(opts.offset) {
        ctx.out.diagnostics.push(diag(
            "collision_bad_transform",
            format!("offset {:?} scale {} not finite/non-zero; identity used", opts.offset, opts.scale),
        ));
        ctx.opts = CollisionOptions::default();
    }
    ctx.metrics.source_bounds = root.bounds.clone();
    ctx.walk(root);

    let out = &mut ctx.out;
    // Converted bounds from everything that will be written.
    let mut points: Vec<[f32; 3]> = out.vertices.clone();
    for s in &out.spheres {
        points.push([s.center[0] - s.radius, s.center[1] - s.radius, s.center[2] - s.radius]);
        points.push([s.center[0] + s.radius, s.center[1] + s.radius, s.center[2] + s.radius]);
    }
    for b in &out.boxes {
        points.push(b.min);
        points.push(b.max);
    }
    out.bounds = IrBounds::from_positions(&points);

    // Caps / range validation (reported, not truncated).
    let mut over_limit = false;
    for (what, count, limit) in [
        ("vertices", out.vertices.len(), COL_MAX_VERTICES),
        ("faces", out.faces.len(), COL_MAX_COUNT),
        ("spheres", out.spheres.len(), COL_MAX_COUNT),
        ("boxes", out.boxes.len(), COL_MAX_COUNT),
    ] {
        if count > limit {
            over_limit = true;
            out.diagnostics.push(diag(
                "collision_over_col_limit",
                format!("{what} count {count} exceeds COL format limit {limit}; COL export will be BLOCKED (no silent truncation)"),
            ));
        }
    }
    let out_of_range = out
        .vertices
        .iter()
        .filter(|v| v.iter().any(|c| !c.is_finite() || c.abs() > COL_COORD_LIMIT))
        .count();
    if out_of_range > 0 {
        over_limit = true;
        out.diagnostics.push(diag(
            "collision_vertex_out_of_range",
            format!("{out_of_range} vertices outside COL fixed-point range +-{COL_COORD_LIMIT:.3} m; COL export will be BLOCKED"),
        ));
    }
    if ctx.metrics.dropped_triangles > 0 {
        out.diagnostics.push(diag(
            "collision_triangles_dropped",
            format!("{} source triangles dropped (degenerate/invalid/non-finite)", ctx.metrics.dropped_triangles),
        ));
    }

    out.status.insert(
        "mesh",
        if out.faces.is_empty() {
            PropStatus::Missing
        } else if ctx.metrics.dropped_triangles > 0 {
            PropStatus::Approximated
        } else {
            PropStatus::Native
        },
    );
    out.status.insert(
        "primitives",
        if ctx.approximated {
            PropStatus::Approximated
        } else if out.spheres.is_empty() && out.boxes.is_empty() {
            PropStatus::Missing
        } else {
            PropStatus::Native
        },
    );
    out.status.insert(
        "surface_material",
        if ctx.clamped_material {
            PropStatus::Approximated
        } else if ctx.saw_material {
            // Carried byte, different namespace: approximated at best.
            PropStatus::Approximated
        } else {
            PropStatus::Missing
        },
    );
    out.status.insert(
        "col_limits",
        if over_limit { PropStatus::Unsupported } else { PropStatus::Converted },
    );

    let m = &mut ctx.metrics;
    m.converted_vertices = out.vertices.len();
    m.converted_faces = out.faces.len();
    m.converted_spheres = out.spheres.len();
    m.converted_boxes = out.boxes.len();
    m.converted_bounds = out.bounds.clone();
    m.source_bbox_volume = bbox_volume(&m.source_bounds);
    m.converted_bbox_volume = bbox_volume(&m.converted_bounds);
    m.converted_primitive_volume = out
        .spheres
        .iter()
        .map(|s| 4.0 / 3.0 * std::f64::consts::PI * (s.radius as f64).powi(3))
        .sum::<f64>()
        + out.boxes.iter().map(|b| bbox_volume(&IrBounds { min: Some(b.min), max: Some(b.max), ..Default::default() })).sum::<f64>();
    m.converted_mesh_area = out
        .faces
        .iter()
        .map(|f| {
            let p: Vec<[f32; 3]> = f.indices.iter().map(|i| out.vertices[*i as usize]).collect();
            let u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
            let v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
            let c = [
                (u[1] * v[2] - u[2] * v[1]) as f64,
                (u[2] * v[0] - u[0] * v[2]) as f64,
                (u[0] * v[1] - u[1] * v[0]) as f64,
            ];
            0.5 * (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt()
        })
        .sum();

    (ctx.out, ctx.metrics)
}
