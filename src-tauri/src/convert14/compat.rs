//! GTA SA compatibility report (P14-6): per-asset checks of the IR
//! against the format limits the existing SA readers prove, with an
//! honest overall status. Limits cited are format limits (field
//! widths in DFF/TXD/COL as parsed by `crate::assets`), not gameplay
//! guesses:
//! - DFF triangle vertex indices are u16 -> <= 65_536 vertices per
//!   geometry; triangle material index is u16.
//! - TXD raster name/mask fields are 32 bytes; width/height are u16
//!   and the proven reader caps dimensions at 8_192; DXT blocks need
//!   dimensions that are multiples of 4 (otherwise uncompressed).
//! - COL face indices u16, sphere/box/face counts u16, vertices
//!   i16/128 (+-255.992 m), model name field 22 bytes.
//!
//! Overall status is the worst applicable verdict; a conversion is
//! never called exact while any property is approximated or lost.

use super::collision::{convert_collision, CollisionMetrics, CollisionOptions, SaCollision, COL_COORD_LIMIT, COL_MAX_COUNT, COL_MAX_VERTICES};
use super::ir::{IrAsset, PropStatus};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ConversionStatus {
    ConvertedExact,
    ConvertedApproximated,
    ConvertedWithLoss,
    PartiallyConverted,
    Blocked,
    Unsupported,
}

#[derive(Debug, Clone, Serialize)]
pub struct CompatCheck {
    pub name: String,
    /// Human-readable limit, e.g. "<= 65536 (u16 index)".
    pub limit: String,
    pub actual: String,
    /// "ok" | "approximated" | "loss" | "blocked" | "unsupported"
    pub verdict: &'static str,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CompatibilityReport {
    pub asset_name: Option<String>,
    pub status: ConversionStatus,
    pub checks: Vec<CompatCheck>,
    pub reasons: Vec<String>,
    pub collision_metrics: Option<CollisionMetrics>,
}

fn check(name: &str, limit: String, actual: String, verdict: &'static str, reason: String) -> CompatCheck {
    CompatCheck { name: name.to_string(), limit, actual, verdict, reason }
}

/// Assess one IR asset. Collision is converted (for metrics/limits)
/// but nothing is written here.
pub fn assess(asset: &IrAsset) -> CompatibilityReport {
    let mut checks: Vec<CompatCheck> = Vec::new();
    let mut reasons: Vec<String> = Vec::new();

    let has_geometry = asset.submeshes.iter().any(|s| !s.positions.is_empty() && !s.indices.is_empty());
    let has_collision = asset.collision.is_some();
    let has_textures = !asset.textures.is_empty();

    if asset.diagnostics.iter().any(|d| d.code == "resource_not_convertible") {
        reasons.push("source resource was not decoded (no geometry/material/collision to convert)".into());
        return CompatibilityReport {
            asset_name: asset.name.clone(),
            status: ConversionStatus::Unsupported,
            checks,
            reasons,
            collision_metrics: None,
        };
    }
    if !has_geometry && !has_collision && !has_textures && asset.entities.is_empty() {
        reasons.push("IR asset carries no geometry, collision, textures or entities".into());
        return CompatibilityReport {
            asset_name: asset.name.clone(),
            status: ConversionStatus::Unsupported,
            checks,
            reasons,
            collision_metrics: None,
        };
    }

    // ---- geometry vs DFF limits ------------------------------------
    let mut blocked = false;
    let mut loss = false;
    let mut approximated = false;
    let mut partial = false;

    for (i, s) in asset.submeshes.iter().enumerate() {
        let label = format!("submesh[{i}] lod={}", s.lod);
        if s.positions.len() > COL_MAX_VERTICES {
            blocked = true;
            checks.push(check(
                &format!("{label} vertices"),
                "<= 65536 (DFF u16 triangle index)".into(),
                s.positions.len().to_string(),
                "blocked",
                "geometry splitting is not implemented; exporter refuses instead of truncating".into(),
            ));
        }
        if s.positions.is_empty() || s.indices.is_empty() {
            partial = true;
            checks.push(check(
                &format!("{label} geometry"),
                "non-empty".into(),
                format!("{} vertices / {} indices", s.positions.len(), s.indices.len()),
                "loss",
                "empty submesh is skipped by the DFF exporter".into(),
            ));
        }
        let non_finite = s.positions.iter().filter(|p| !p.iter().all(|c| c.is_finite())).count();
        if non_finite > 0 {
            blocked = true;
            checks.push(check(
                &format!("{label} finite positions"),
                "all finite".into(),
                format!("{non_finite} non-finite"),
                "blocked",
                "non-finite vertices cannot be written to DFF".into(),
            ));
        }
        for (prop, st) in &s.status {
            match st {
                PropStatus::Unsupported => {
                    loss = true;
                    checks.push(check(&format!("{label} {prop}"), "SA equivalent".into(), "unsupported".into(), "loss",
                        "property preserved as metadata only; not written to DFF".into()));
                }
                PropStatus::Missing if matches!(*prop, "normals" | "uvs") && !s.positions.is_empty() => {
                    approximated = true;
                    checks.push(check(&format!("{label} {prop}"), "present".into(), "missing".into(), "approximated",
                        "DFF geometry written without this attribute".into()));
                }
                _ => {}
            }
        }
        if !s.normals.is_empty() && s.normals.len() != s.positions.len() {
            loss = true;
            checks.push(check(&format!("{label} normals count"), "== vertices".into(),
                format!("{} vs {}", s.normals.len(), s.positions.len()), "loss",
                "mismatched normals are dropped by the exporter".into()));
        }
        if !s.uvs.is_empty() && s.uvs.len() != s.positions.len() {
            loss = true;
            checks.push(check(&format!("{label} uv count"), "== vertices".into(),
                format!("{} vs {}", s.uvs.len(), s.positions.len()), "loss",
                "mismatched UVs are dropped by the exporter".into()));
        }
        if !s.colors.is_empty() && s.colors.len() != s.positions.len() {
            loss = true;
            checks.push(check(&format!("{label} colour count"), "== vertices".into(),
                format!("{} vs {}", s.colors.len(), s.positions.len()), "loss",
                "mismatched vertex colours are dropped by the exporter".into()));
        }
    }
    if has_geometry {
        let max_v = asset.submeshes.iter().map(|s| s.positions.len()).max().unwrap_or(0);
        let total_t: usize = asset.submeshes.iter().map(|s| s.indices.len() / 3).sum();
        checks.push(check("geometry totals", "per-geometry u16 indices".into(),
            format!("{} submeshes, max {max_v} vertices, {total_t} triangles", asset.submeshes.len()),
            if blocked { "blocked" } else { "ok" }, String::new()));
    }

    // ---- materials --------------------------------------------------
    if asset.materials.len() > COL_MAX_COUNT {
        blocked = true;
        checks.push(check("material count", "<= 65535 (u16 triangle material)".into(),
            asset.materials.len().to_string(), "blocked", String::new()));
    }
    for m in &asset.materials {
        if !m.unsupported_props.is_empty() {
            loss = true;
            checks.push(check(&format!("material '{}' shader props", m.name),
                "SA equivalent".into(), format!("{} unsupported", m.unsupported_props.len()), "loss",
                m.unsupported_props.join("; ")));
        }
        if m.base_color.is_some() || m.blend != "opaque" {
            approximated = true;
            checks.push(check(&format!("material '{}' colour/blend", m.name),
                "exact SA equivalent".into(), format!("blend={} tint={:?}", m.blend, m.base_color),
                "approximated", "tint/blend mapped approximately to DFF material colour/alpha".into()));
        }
        if let Some(tex) = &m.diffuse_texture {
            if tex.len() > 31 {
                approximated = true;
                checks.push(check(&format!("material '{}' texture name", m.name),
                    "<= 31 chars (TXD 32-byte field)".into(), format!("{} chars", tex.len()),
                    "approximated", "name truncated in DFF/TXD; reference kept consistent by exporter".into()));
            }
            let known = asset.textures.iter().any(|t| t.name.eq_ignore_ascii_case(tex));
            if !known {
                partial = true;
                checks.push(check(&format!("material '{}' diffuse texture", m.name),
                    "present in asset textures".into(), tex.clone(), "loss",
                    "diffuse texture not in this asset (external TXD dependency); DFF references it by name".into()));
            }
        }
    }

    // ---- textures ---------------------------------------------------
    for t in &asset.textures {
        if t.name.len() > 31 {
            approximated = true;
            checks.push(check(&format!("texture '{}' name", t.name), "<= 31 chars".into(),
                format!("{} chars", t.name.len()), "approximated", "truncated in TXD raster field".into()));
        }
        match (t.width, t.height) {
            (Some(w), Some(h)) => {
                if w > 8192 || h > 8192 {
                    blocked = true;
                    checks.push(check(&format!("texture '{}' dimensions", t.name),
                        "<= 8192 (proven TXD reader cap)".into(), format!("{w}x{h}"), "blocked", String::new()));
                } else if w % 4 != 0 || h % 4 != 0 {
                    approximated = true;
                    checks.push(check(&format!("texture '{}' dimensions", t.name),
                        "multiple of 4 for DXT".into(), format!("{w}x{h}"), "approximated",
                        "written uncompressed instead of DXT".into()));
                }
            }
            _ => {
                partial = true;
                checks.push(check(&format!("texture '{}' dimensions", t.name),
                    "known".into(), "missing".into(), "loss", "metadata-only texture".into()));
            }
        }
        match t.pixel_status {
            PropStatus::Missing => {
                partial = true;
                checks.push(check(&format!("texture '{}' pixels", t.name),
                    "decoded RGBA".into(), "missing (metadata only)".into(), "loss",
                    "TXD export skips textures without pixels; supply the .dds sidecar".into()));
            }
            PropStatus::Unsupported => {
                loss = true;
                checks.push(check(&format!("texture '{}' pixels", t.name),
                    "decodable format".into(), format!("{:?}", t.source_format), "loss",
                    "source pixel format has no proven decoder".into()));
            }
            _ => {}
        }
        if t.mip_levels.map(|m| m > 1).unwrap_or(false) && t.rgba8.is_some() {
            approximated = true;
            checks.push(check(&format!("texture '{}' mipmaps", t.name),
                "all levels".into(), format!("{:?} levels", t.mip_levels), "approximated",
                "TXD mip chain regenerated from level 0 (premultiplied box filter), not copied from source levels".into()));
        }
    }

    // ---- collision --------------------------------------------------
    let mut collision_metrics = None;
    if let Some(col) = &asset.collision {
        let (sa, metrics) = convert_collision(col, CollisionOptions::default());
        assess_collision(&sa, &metrics, &mut checks, &mut blocked, &mut loss, &mut approximated, &mut partial);
        collision_metrics = Some(metrics);
    }

    // ---- entities (Phase 15 data, not SA-exportable here) -----------
    if !asset.entities.is_empty() {
        partial = true;
        checks.push(check("entities", "SA placement export".into(),
            format!("{} entities", asset.entities.len()), "loss",
            "entity placement is carried in IR for Phase 15; no SA placement export in Phase 14".into()));
    }

    for d in &asset.diagnostics {
        if matches!(d.code, "geometry_skin_unsupported" | "geometry_extra_uv_sets" | "geometry_tangents_not_extracted") {
            loss = true;
        }
    }

    let status = if blocked {
        ConversionStatus::Blocked
    } else if partial && (has_geometry || has_collision) {
        // Something real converts, something does not.
        if loss { ConversionStatus::PartiallyConverted } else { ConversionStatus::PartiallyConverted }
    } else if partial {
        ConversionStatus::PartiallyConverted
    } else if loss {
        ConversionStatus::ConvertedWithLoss
    } else if approximated {
        ConversionStatus::ConvertedApproximated
    } else {
        ConversionStatus::ConvertedExact
    };
    for c in &checks {
        if c.verdict != "ok" {
            reasons.push(format!("{}: {} (actual {}, limit {})", c.name, c.reason, c.actual, c.limit));
        }
    }
    CompatibilityReport { asset_name: asset.name.clone(), status, checks, reasons, collision_metrics }
}

fn assess_collision(
    sa: &SaCollision,
    metrics: &CollisionMetrics,
    checks: &mut Vec<CompatCheck>,
    blocked: &mut bool,
    loss: &mut bool,
    approximated: &mut bool,
    partial: &mut bool,
) {
    checks.push(check(
        "collision totals",
        "COL u16 counts / u16 face indices".into(),
        format!(
            "{} vertices, {} faces, {} spheres, {} boxes (source: {} triangles, {} spheres, {} boxes, {} capsules)",
            sa.vertices.len(), sa.faces.len(), sa.spheres.len(), sa.boxes.len(),
            metrics.source_triangles, metrics.source_spheres, metrics.source_boxes, metrics.source_capsules
        ),
        "ok",
        String::new(),
    ));
    if sa.vertices.len() > COL_MAX_VERTICES
        || sa.faces.len() > COL_MAX_COUNT
        || sa.spheres.len() > COL_MAX_COUNT
        || sa.boxes.len() > COL_MAX_COUNT
    {
        *blocked = true;
        checks.push(check("collision counts", "<= 65536 vertices, <= 65535 faces/spheres/boxes".into(),
            format!("v={} f={} s={} b={}", sa.vertices.len(), sa.faces.len(), sa.spheres.len(), sa.boxes.len()),
            "blocked", "COL export refuses; decimation/splitting not implemented".into()));
    }
    let oor = sa.vertices.iter().filter(|v| v.iter().any(|c| !c.is_finite() || c.abs() > COL_COORD_LIMIT)).count();
    if oor > 0 {
        *blocked = true;
        checks.push(check("collision vertex range", format!("+-{COL_COORD_LIMIT:.3} m (i16/128)"),
            format!("{oor} vertices outside"), "blocked", String::new()));
    }
    if metrics.dropped_triangles > 0 {
        *loss = true;
        checks.push(check("collision triangles", "all kept".into(),
            format!("{} dropped", metrics.dropped_triangles), "loss",
            "degenerate/invalid/non-finite source triangles".into()));
    }
    if metrics.approximated_primitives > 0 {
        *approximated = true;
        checks.push(check("collision primitives", "exact COL equivalent".into(),
            format!("{} approximated", metrics.approximated_primitives), "approximated",
            "capsule/cylinder -> sphere chain; box polygon -> AABB".into()));
    }
    if metrics.source_unsupported > 0 {
        *partial = true;
        checks.push(check("collision unsupported", "all mapped".into(),
            format!("{} unsupported primitives", metrics.source_unsupported), "loss",
            "see collision diagnostics".into()));
    }
    if sa.faces.is_empty() && sa.spheres.is_empty() && sa.boxes.is_empty() {
        *partial = true;
        checks.push(check("collision content", "non-empty".into(), "empty".into(), "loss",
            "collision tree converted to nothing writable".into()));
    }
    // Vertex quantisation to i16/128 is inherent to COL: approximated
    // whenever the mesh has vertices not on the 1/128 grid.
    let off_grid = sa.vertices.iter().filter(|v| v.iter().any(|c| (c * 128.0).fract().abs() > 1e-4)).count();
    if off_grid > 0 {
        *approximated = true;
        checks.push(check("collision vertex precision", "1/128 m grid".into(),
            format!("{off_grid} vertices off-grid"), "approximated",
            "COL stores i16/128 fixed point; max error 1/256 m".into()));
    }
}
