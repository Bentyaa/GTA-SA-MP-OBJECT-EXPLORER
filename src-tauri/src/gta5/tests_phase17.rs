//! Phase 17 real-MLO harness (ignored): run reader/converter on the
//! real bengkel_free2 binary assets, read-only, write JSON evidence.
//! Env: PHASE17_SRC=<stream dir> PHASE17_OUT=<json path>
use super::cwxml::parse_cwxml;
use super::mlo::{load_mlo_path, parse_mlo_archetypes, parse_mlo_instances};
use super::model::ParsedResource;
use super::resource::inspect_resource;
use super::segment::inspect_rsc7_segment;
use super::Provenance;
use crate::convert14::convert_resource;
use crate::convert14::geometry::GeometryOptions;

#[test]
#[ignore]
fn phase17_real_bengkel_probe() {
    let src = std::env::var("PHASE17_SRC").expect("PHASE17_SRC");
    let out = std::env::var("PHASE17_OUT").expect("PHASE17_OUT");
    let mut names: Vec<_> = std::fs::read_dir(&src).unwrap()
        .flatten().map(|e| e.path()).collect();
    names.sort();
    let mut files = Vec::new();
    for path in &names {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let data = std::fs::read(path).unwrap();
        let info = inspect_resource(&name, &data);
        let seg = inspect_rsc7_segment(&name, &data);
        let deep = parse_cwxml(&name, &data);
        let deep_kind = match &deep.resource {
            ParsedResource::Drawable(_) => "drawable",
            ParsedResource::DrawableDictionary { .. } => "drawable_dictionary",
            ParsedResource::TextureDictionary { .. } => "texture_dictionary",
            ParsedResource::Bounds { .. } => "bounds",
            ParsedResource::MapData(_) => "map_data",
            ParsedResource::MapTypes(_) => "map_types",
            ParsedResource::Undecoded { .. } => "undecoded",
        };
        let assets = convert_resource(&deep.resource,
            Provenance::file(&name, data.len()), GeometryOptions::default());
        let (submeshes, vertices, triangles, textures, collision) =
            assets.iter().fold((0, 0, 0, 0, 0), |a, x| (
                a.0 + x.submeshes.len(),
                a.1 + x.submeshes.iter().map(|s| s.positions.len()).sum::<usize>(),
                a.2 + x.submeshes.iter().map(|s| s.indices.len() / 3).sum::<usize>(),
                a.3 + x.textures.len(),
                a.4 + x.collision.as_ref().map(|c| c.primitives.len()).unwrap_or(0),
            ));
        files.push(serde_json::json!({
            "name": name, "bytes": data.len(),
            "kind": format!("{:?}", info.kind),
            "status": format!("{:?}", info.status),
            "version": info.header.as_ref().map(|h| h.version),
            "decompressed_bytes": info.decompressed_bytes,
            "diagnostics": info.diagnostics.iter().map(|d| d.code).collect::<Vec<_>>(),
            "segment_status": format!("{:?}", seg.status),
            "page_multiple_8192": seg.page_multiple_8192,
            "name_strings": seg.name_strings.iter().map(|n| &n.text).collect::<Vec<_>>(),
            "deep_status": format!("{:?}", deep.status),
            "deep_kind": deep_kind,
            "deep_diagnostics": deep.diagnostics.iter().map(|d| d.code).collect::<Vec<_>>(),
            "ir_assets": assets.len(), "ir_submeshes": submeshes,
            "ir_vertices": vertices, "ir_triangles": triangles,
            "ir_textures": textures, "ir_collision_primitives": collision,
        }));
    }
    // MLO-specific attempts on the binary archetype/map files.
    let ytyp = std::fs::read(format!("{src}/int_noyagarage_main.ytyp")).unwrap();
    let (arch_status, archs, arch_diags) =
        parse_mlo_archetypes("int_noyagarage_main.ytyp", &ytyp);
    let mut instances = Vec::new();
    for map in ["noyagarage.ymap", "noyagarage2.ymap"] {
        let data = std::fs::read(format!("{src}/{map}")).unwrap();
        let (st, inst, diags) = parse_mlo_instances(map, &data);
        instances.push(serde_json::json!({
            "file": map, "status": format!("{st:?}"), "instances": inst.len(),
            "diagnostics": diags.iter().map(|d| d.code).collect::<Vec<_>>(),
        }));
    }
    let load = load_mlo_path(&src).map(|r| serde_json::json!({
        "status": format!("{:?}", r.status),
        "interiors": r.interiors.len(), "instances": r.instances.len(),
        "diagnostics": r.diagnostics.iter().map(|d| d.code).collect::<Vec<_>>(),
    })).unwrap_or_else(|e| serde_json::json!({"error": e.code}));
    let xml_count = names.iter()
        .filter(|p| p.extension().map(|e| e == "xml").unwrap_or(false)).count();
    let report = serde_json::json!({
        "source_dir": src, "file_count": files.len(), "xml_files": xml_count,
        "files": files,
        "mlo_archetype_binary": {
            "status": format!("{arch_status:?}"), "archetypes": archs.len(),
            "diagnostics": arch_diags.iter().map(|d| d.code).collect::<Vec<_>>(),
        },
        "mlo_instances_binary": instances,
        "load_mlo_path": load,
    });
    std::fs::write(&out, serde_json::to_string_pretty(&report).unwrap()).unwrap();
    println!("phase17 probe written: {out}");
}
