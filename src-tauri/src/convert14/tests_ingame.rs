//! Ignored harness: generate the Phase 14 in-game test package from a
//! real CodeWalker XML sample. Env: INGAME_SRC (xml path, DDS sidecar
//! next to it), INGAME_OUT (folder), INGAME_BASE (basename).
use super::pipeline::{convert_export, convert_inspect, ConvertOptions};

#[test]
#[ignore]
fn generate_ingame_test_package() {
    let src = std::env::var("INGAME_SRC").expect("INGAME_SRC");
    let out = std::env::var("INGAME_OUT").expect("INGAME_OUT");
    let base = std::env::var("INGAME_BASE").unwrap_or_else(|_| "p14cube".into());
    let scale: f32 = std::env::var("INGAME_SCALE").ok().and_then(|v| v.parse().ok()).unwrap_or(1.0);
    let opts = ConvertOptions { scale, model_id: 20001, ..Default::default() };
    let inspect = convert_inspect(&src, &opts).expect("inspect");
    println!("INSPECT {}", serde_json::to_string_pretty(&inspect).unwrap());
    let result = convert_export(&src, &out, Some(&base), &opts).expect("export");
    println!("EXPORT {}", serde_json::to_string_pretty(&result).unwrap());
    for asset in &result.assets {
        assert!(asset.files.iter().filter(|f| f.status == "written").count() >= 2, "{:?}", asset.files);
        assert!(asset.round_trip.diagnostics.is_empty(), "{:?}", asset.round_trip.diagnostics);
    }
}

/// Regenerate p14test DFF with embedded collision: cube geometry/
/// texture asset + bounds asset collision attached before write_dff.
#[test]
#[ignore]
fn regenerate_p14test_with_embedded_collision() {
    use super::export::{write_col, write_dff, write_txd, ColVersion, DffOptions, TxdFormat};
    use super::collision::{convert_collision, CollisionOptions};
    use super::{convert_resource, geometry::GeometryOptions};
    use crate::gta5::cwxml::parse_cwxml;
    use crate::gta5::Provenance;
    let dir = std::env::var("INGAME_DIR").expect("INGAME_DIR");
    let cube = std::fs::read(format!("{dir}/source/sollumz_cube.ydr.xml")).unwrap();
    let bounds = std::fs::read(format!("{dir}/source/model_with_simple_bounds.ydr.xml")).unwrap();
    let mut assets = convert_resource(&parse_cwxml("sollumz_cube.ydr.xml", &cube).resource, Provenance::file("cube", 0), GeometryOptions::default());
    let bassets = convert_resource(&parse_cwxml("model_with_simple_bounds.ydr.xml", &bounds).resource, Provenance::file("bounds", 0), GeometryOptions::default());
    let asset = &mut assets[0];
    asset.collision = bassets[0].collision.clone();
    // Attach DDS pixels like pipeline sidecar does.
    let dds = std::fs::read(format!("{dir}/source/sollumz_icon.dds")).unwrap();
    let mut diags = Vec::new();
    let decoded = super::texture::decode_dds("sollumz_icon", &dds, &mut diags);
    println!("dds rgba={:?} {:?}", decoded.rgba8.as_ref().map(|r| r.len()), diags);
    asset.textures = vec![decoded];
    let (dff, _) = write_dff(asset, &DffOptions::default()).unwrap();
    std::fs::write(format!("{dir}/models/p14test.dff"), &dff).unwrap();
    let (txd, _) = write_txd(&asset.textures, TxdFormat::Auto).unwrap();
    std::fs::write(format!("{dir}/models/p14test.txd"), &txd).unwrap();
    let (sa, _) = convert_collision(asset.collision.as_ref().unwrap(), CollisionOptions::default());
    let (col, _) = write_col(&sa, "p14test", 0, ColVersion::Col3).unwrap();
    std::fs::write(format!("{dir}/models/p14test.col"), &col).unwrap();
    println!("dff {} txd {} col {}", dff.len(), txd.len(), col.len());
}
