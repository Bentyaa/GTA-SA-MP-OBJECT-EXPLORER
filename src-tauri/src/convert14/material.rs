//! Material converter (P14-4): GTA V shader material -> IR material
//! with an explicit mapping table to GTA SA equivalents.
//!
//! | GTA V property            | IR               | GTA SA equivalent        | Status      |
//! |---------------------------|------------------|--------------------------|-------------|
//! | DiffuseSampler (Texture)  | diffuse_texture  | DFF material texture     | Exact       |
//! | matMaterialColorScale     | base_color tint  | DFF material colour      | Approximate |
//! |   [s,0,0,a] scalar scale  | grey [s,s,s,a]   | DFF material colour      | Approximate |
//! | RenderBucket (alpha)      | blend            | material alpha / TXD a.  | Approximate |
//! | shader file cutout/decal  | blend/flags      | alpha-test approximation | Approximate |
//! | BumpSampler/NormalSampler | texture_slots    | none (SA has no normals) | Unsupported |
//! | SpecularSampler           | texture_slots    | none                     | Unsupported |
//! | any other parameter       | unsupported_props| none                     | Unsupported |
//!
//! Unsupported properties are preserved verbatim and warned about —
//! never silently dropped. Fallback: diffuse texture + tint only.

use super::ir::{IrMaterial, PropStatus};
use crate::gta5::model::Material;
use crate::gta5::Diagnostic;
use std::collections::BTreeMap;

const DIFFUSE_SLOTS: [&str; 3] = ["DiffuseSampler", "diffuseSampler", "DiffuseTexSampler"];

pub fn convert_material(mat: &Material, diagnostics: &mut Vec<Diagnostic>) -> IrMaterial {
    let mut status: BTreeMap<&'static str, PropStatus> = BTreeMap::new();
    let mut texture_slots = BTreeMap::new();
    let mut unsupported_props = Vec::new();
    let mut diffuse_texture = None;
    let mut base_color = None;

    for p in &mat.parameters {
        match (p.kind.as_str(), p.texture_name.as_deref(), p.vector) {
            ("Texture", Some(tex), _) => {
                texture_slots.insert(p.name.clone(), tex.to_string());
                if DIFFUSE_SLOTS.contains(&p.name.as_str()) {
                    diffuse_texture = Some(tex.to_string());
                } else {
                    unsupported_props.push(format!("{}={} (no GTA SA equivalent)", p.name, tex));
                }
            }
            ("Vector", _, Some(v)) if p.name == "matMaterialColorScale" => {
                // [s, 0, 0, a] is the common GTA V encoding of a
                // scalar material colour *scale* (s in x only), not
                // an RGB tint: read literally it made every such
                // surface solid red/pink in SA (ff0000ff, bengkel
                // in-game 2027-01-01). Expand to grey [s, s, s, a]
                // (s = 1 => white). A genuine tint carries g, b > 0
                // and is preserved unchanged.
                base_color = Some(if v[0] > 0.0 && v[1] == 0.0 && v[2] == 0.0 {
                    [v[0], v[0], v[0], v[3]]
                } else {
                    v
                });
            }
            _ => {
                unsupported_props.push(format!("{}:{} vector={:?}", p.name, p.kind, p.vector));
            }
        }
    }
    // _v13: terrain-blend shaders (dt1_25_build_ns, 428 tris)
    // have no DiffuseSampler, only blend layers; the surface
    // rendered flat grey. Use the first colour layer slot
    // (not bump/normal/spec/height/env) as diffuse — its
    // pixels are embedded in the resource (im_concrete31).
    // _v14 (Bent gambar2: permukaan ungu "kaca" yang seharusnya
    // jalan/lantai): the _v13 fallback picked
    // nxg_im_concrete31_h — a HEIGHT map (magenta, mean
    // 101,48,101) — because the exclusion list missed the `_h`
    // suffix. Height/displacement layers are never colour:
    // exclude `_h` / `_height` texture names too. When no real
    // colour layer exists the material stays diffuse-less and
    // is flagged `terrain_no_colour_layer`, so the DFF writer
    // renders it untextured in opaque floor-context colour
    // instead of a magenta height map.
    let mut terrain_no_colour_layer = false;
    if diffuse_texture.is_none() && !texture_slots.is_empty() {
        let mut cands: Vec<_> = texture_slots.iter().collect();
        cands.sort_by_key(|(_, tex)| !tex.to_ascii_lowercase().contains("concrete"));
        let mut excluded_height: Vec<String> = Vec::new();
        for (slot, tex) in cands {
            let sl = slot.to_ascii_lowercase();
            let tl = tex.to_ascii_lowercase();
            let is_height = sl.contains("height") || sl.contains("displace")
                || tl.ends_with("_h") || tl.contains("_height");
            if is_height {
                excluded_height.push(format!("{slot}={tex}"));
                continue;
            }
            if ["bump","normal","spec","env","reflect"].iter().any(|k| sl.contains(k))
                || tl.ends_with("_n") || tl.ends_with("_s") { continue; }
            diffuse_texture = Some(tex.clone());
            diagnostics.push(Diagnostic::new(
                "material_terrain_layer_diffuse",
                format!("material '{}': no DiffuseSampler; blend layer {slot}={tex} used as diffuse", mat.name),
            ));
            break;
        }
        if diffuse_texture.is_none() {
            terrain_no_colour_layer = true;
            diagnostics.push(Diagnostic::new(
                "material_terrain_no_colour_layer",
                format!("material '{}': no DiffuseSampler and no colour blend layer (height layers excluded: {}); written untextured opaque floor-context colour, height map never used as diffuse",
                    mat.name,
                    if excluded_height.is_empty() { "-".to_string() }
                    else { excluded_height.join(", ") }),
            ));
        }
    }
    status.insert(
        "diffuse_texture",
        if diffuse_texture.is_some() { PropStatus::Native } else { PropStatus::Missing },
    );
    status.insert(
        "base_color",
        if base_color.is_some() { PropStatus::Approximated } else { PropStatus::Missing },
    );
    if !unsupported_props.is_empty() {
        status.insert("shader_properties", PropStatus::Unsupported);
        diagnostics.push(Diagnostic::new(
            "material_props_unsupported",
            format!(
                "material '{}': {} shader propert{} without GTA SA equivalent kept as metadata: {}",
                mat.name,
                unsupported_props.len(),
                if unsupported_props.len() == 1 { "y" } else { "ies" },
                unsupported_props.join("; ")
            ),
        ));
    }

    // Blend classification: shader-file naming is a documented
    // heuristic (Approximated), render bucket is the source signal.
    // _v7 (2027-01-01): the class now drives real SA material
    // output in the DFF writer (alpha_blend/alpha_test -> material
    // alpha 254 + modulate flag so SA puts the surface in the
    // transparent pass and the TXD alpha shapes it; emissive ->
    // ambient-only material + white prelit). Class flags
    // (glass/decal/emissive) also steer derived collision:
    // decal/cutout/alpha surfaces are not solid, glass is.
    let shader = mat.shader_file.clone().unwrap_or_default().to_ascii_lowercase();
    let mut flags = Vec::new();
    if terrain_no_colour_layer {
        flags.push("terrain_no_colour_layer".to_string());
    }
    let blend = if shader.contains("cutout") || shader.contains("alpha") && shader.contains("test") {
        flags.push("alpha_test_heuristic".to_string());
        flags.push("cutout".to_string());
        "alpha_test"
    } else if shader.contains("decal") || shader.contains("transparent")
        || shader.contains("glass") || shader.contains("alpha")
    {
        flags.push("alpha_blend_heuristic".to_string());
        if shader.contains("glass") {
            flags.push("glass".to_string());
        } else if shader.contains("decal") {
            flags.push("decal".to_string());
        }
        "alpha_blend"
    } else if shader.contains("emissive") {
        flags.push("emissive".to_string());
        "opaque"
    } else {
        match mat.render_bucket {
            Some(0) | None => "opaque",
            Some(_) => "alpha_blend",
        }
    };
    status.insert("blend", PropStatus::Approximated);
    let alpha = base_color.map(|c| c[3]);
    status.insert("alpha", if alpha.is_some() { PropStatus::Approximated } else { PropStatus::Missing });

    IrMaterial {
        name: mat.name.clone(),
        shader_file: mat.shader_file.clone(),
        base_color,
        diffuse_texture,
        texture_slots,
        alpha,
        blend: blend.to_string(),
        flags,
        unsupported_props,
        status,
    }
}
