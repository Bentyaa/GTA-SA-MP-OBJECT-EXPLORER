//! Geometry converter (P14-2): parsed GTA V drawable -> IR submeshes.
//!
//! Coordinate decision (documented, tested): GTA V and GTA SA share
//! the same world convention — X east, Y north, Z up, right-handed,
//! metres. The mapping is therefore identity, triangle winding is
//! preserved, and no axis flip is applied. The Three.js preview
//! mapping `(x, z, -y)` is a display concern only and is NOT applied
//! here. UV decision: GTA V (D3D-style, V=0 at top) and GTA SA
//! RenderWare (V=0 at top) agree, so V is not flipped for the SA
//! target — consistent with the existing Phase 11 GLB pipeline, which
//! also passes UVs through. `uv_v_flip` exists for GLB/OpenGL
//! consumers that need V=0 at bottom.

use super::ir::{IrBounds, IrSubmesh, PropStatus};
use crate::gta5::model::{Drawable, Geometry};
use crate::gta5::Diagnostic;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy)]
pub struct GeometryOptions {
    pub uv_v_flip: bool,
    /// Uniform scale applied to positions (1.0 = metres to metres).
    pub scale: f32,
}

impl Default for GeometryOptions {
    fn default() -> Self {
        Self { uv_v_flip: false, scale: 1.0 }
    }
}

fn diag(code: &'static str, msg: String) -> Diagnostic {
    Diagnostic::new(code, msg)
}

pub fn convert_geometry(
    geo: &Geometry,
    lod: &str,
    material_count: usize,
    opts: GeometryOptions,
    diagnostics: &mut Vec<Diagnostic>,
) -> IrSubmesh {
    let mut status: BTreeMap<&'static str, PropStatus> = BTreeMap::new();
    let label = format!("geometry lod={lod} shader={:?}", geo.shader_index);

    if geo.positions.is_empty() {
        diagnostics.push(diag("geometry_empty", format!("{label}: no vertices")));
        status.insert("positions", PropStatus::Missing);
    } else {
        status.insert("positions", if opts.scale == 1.0 { PropStatus::Native } else { PropStatus::Converted });
    }
    let positions: Vec<[f32; 3]> = geo
        .positions
        .iter()
        .map(|p| [p[0] * opts.scale, p[1] * opts.scale, p[2] * opts.scale])
        .collect();
    let non_finite = positions.iter().filter(|p| !p.iter().all(|c| c.is_finite())).count();
    if non_finite > 0 {
        diagnostics.push(diag(
            "geometry_non_finite",
            format!("{label}: {non_finite} vertices have NaN/Infinity; their triangles are dropped"),
        ));
    }

    // Normals: renormalise (CW XML floats may drift); zero normals flagged.
    let mut normals = Vec::with_capacity(geo.normals.len());
    let mut zero_normals = 0usize;
    for n in &geo.normals {
        let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        if len > 1e-6 && len.is_finite() {
            normals.push([n[0] / len, n[1] / len, n[2] / len]);
        } else {
            zero_normals += 1;
            normals.push([0.0, 0.0, 1.0]);
        }
    }
    if geo.normals.is_empty() {
        status.insert("normals", PropStatus::Missing);
        if !geo.positions.is_empty() {
            diagnostics.push(diag("geometry_missing_normals", format!("{label}: no normals in source")));
        }
    } else {
        status.insert("normals", PropStatus::Converted);
        if zero_normals > 0 {
            diagnostics.push(diag(
                "geometry_zero_normals",
                format!("{label}: {zero_normals} zero-length normals replaced with +Z"),
            ));
        }
        if geo.normals.len() != geo.positions.len() {
            diagnostics.push(diag(
                "geometry_attribute_count_mismatch",
                format!("{label}: {} normals vs {} positions", geo.normals.len(), geo.positions.len()),
            ));
        }
    }

    // Tangents: the Phase 13 CW-XML reader records the attribute name
    // but does not extract values yet — honest Missing, never invented.
    if geo.attributes.iter().any(|a| a == "Tangent") {
        status.insert("tangents", PropStatus::Unsupported);
        diagnostics.push(diag(
            "geometry_tangents_not_extracted",
            format!("{label}: Tangent attribute present but reader does not extract values yet"),
        ));
    } else {
        status.insert("tangents", PropStatus::Missing);
    }

    let uvs: Vec<[f32; 2]> = geo
        .texcoords0
        .iter()
        .map(|uv| if opts.uv_v_flip { [uv[0], 1.0 - uv[1]] } else { *uv })
        .collect();
    if geo.texcoords0.is_empty() {
        status.insert("uvs", PropStatus::Missing);
        if !geo.positions.is_empty() {
            diagnostics.push(diag("geometry_missing_uv", format!("{label}: no TexCoord0 in source")));
        }
    } else {
        status.insert("uvs", if opts.uv_v_flip { PropStatus::Converted } else { PropStatus::Native });
    }
    let extra_uv = geo.attributes.iter().filter(|a| a.starts_with("TexCoord") && *a != "TexCoord0").count();
    if extra_uv > 0 {
        diagnostics.push(diag(
            "geometry_extra_uv_sets",
            format!("{label}: {extra_uv} extra UV set(s) present; only TexCoord0 carried into IR"),
        ));
    }

    status.insert(
        "colors",
        if geo.colours0.is_empty() { PropStatus::Missing } else { PropStatus::Native },
    );

    // Indices: drop invalid/degenerate/non-finite triangles with counts.
    let vcount = positions.len() as u32;
    let mut indices = Vec::with_capacity(geo.indices.len());
    let (mut invalid, mut degenerate, mut dropped_nf, mut remainder) = (0usize, 0usize, 0usize, 0usize);
    if geo.indices.len() % 3 != 0 {
        remainder = geo.indices.len() % 3;
    }
    for tri in geo.indices.chunks_exact(3) {
        let [a, b, c] = [tri[0], tri[1], tri[2]];
        if a >= vcount || b >= vcount || c >= vcount {
            invalid += 1;
            continue;
        }
        if a == b || b == c || a == c {
            degenerate += 1;
            continue;
        }
        let (pa, pb, pc) = (positions[a as usize], positions[b as usize], positions[c as usize]);
        if ![pa, pb, pc].iter().all(|p| p.iter().all(|x| x.is_finite())) {
            dropped_nf += 1;
            continue;
        }
        let u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
        let v = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
        let cross = [
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
        ];
        if cross.iter().all(|x| x.abs() < 1e-12) {
            degenerate += 1;
            continue;
        }
        indices.extend_from_slice(tri);
    }
    if invalid > 0 {
        diagnostics.push(diag("geometry_invalid_indices", format!("{label}: {invalid} triangles dropped (index out of range)")));
    }
    if degenerate > 0 {
        diagnostics.push(diag("geometry_degenerate_triangles", format!("{label}: {degenerate} degenerate triangles dropped")));
    }
    if dropped_nf > 0 {
        diagnostics.push(diag("geometry_non_finite_triangles", format!("{label}: {dropped_nf} triangles dropped (non-finite vertex)")));
    }
    if remainder > 0 {
        diagnostics.push(diag("geometry_index_remainder", format!("{label}: {remainder} trailing indices not forming a triangle")));
    }
    status.insert("indices", PropStatus::Converted);

    let material_index = match geo.shader_index {
        Some(i) if (i as usize) < material_count => Some(i as usize),
        Some(i) => {
            diagnostics.push(diag(
                "geometry_shader_index_out_of_range",
                format!("{label}: shader index {i} but only {material_count} materials"),
            ));
            None
        }
        None => None,
    };

    let bounds = IrBounds::from_positions(&positions);
    IrSubmesh {
        material_index,
        source_shader_index: geo.shader_index,
        lod: lod.to_string(),
        positions,
        normals,
        tangents: Vec::new(),
        uvs,
        colors: geo.colours0.clone(),
        indices,
        bounds,
        status,
        suppress_backface_copy: Vec::new(), drop_visual: Vec::new(),
        drop_derived_collision: Vec::new(),
    }
}

/// All LOD models' geometries become submeshes (LOD preserved per
/// submesh so later stages can pick; nothing merged silently).
pub fn convert_drawable_geometry(
    drawable: &Drawable,
    opts: GeometryOptions,
    diagnostics: &mut Vec<Diagnostic>,
) -> Vec<IrSubmesh> {
    let mut out = Vec::new();
    for model in &drawable.models {
        if model.has_skin {
            diagnostics.push(diag(
                "geometry_skin_unsupported",
                format!("lod={} has skin/bone data; bind-pose geometry carried, skinning not converted", model.lod),
            ));
        }
        for geo in &model.geometries {
            out.push(convert_geometry(geo, &model.lod, drawable.materials.len(), opts, diagnostics));
        }
    }
    out
}
