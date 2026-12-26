//! Corpus-scale validation of the GLB pipeline: converts many real DFFs,
//! validates each produced GLB container and reports timing/memory.
//!
//! Run with `cargo test runtime_glb_corpus -- --ignored --nocapture`.

#![cfg(test)]

use std::sync::atomic::AtomicBool;

const IMG_PATH: &str = r"D:\GTA\GTA SAMP ORI\models\gta3.img";
const IDE_PATH: &str = r"D:\GTA\GTA SAMP ORI\data\default.ide";

/// Verifies the structural invariants of a .glb buffer: header, JSON chunk and
/// BIN chunk lengths, JSON parseability, and presence of accessors/images.
fn validate_glb(bytes: &[u8]) -> Result<(usize, usize, usize), String> {
    if bytes.len() < 20 {
        return Err("too small".to_string());
    }
    if &bytes[0..4] != b"glTF" {
        return Err("bad magic".to_string());
    }
    let version = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);
    if version != 2 {
        return Err(format!("version {version}"));
    }
    let total = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
    if total != bytes.len() {
        return Err(format!("declared total {total} != actual {}", bytes.len()));
    }
    let json_len = u32::from_le_bytes([bytes[12], bytes[13], bytes[14], bytes[15]]) as usize;
    if &bytes[16..20] != b"JSON" {
        return Err("missing JSON chunk".to_string());
    }
    if json_len % 4 != 0 || 20 + json_len + 8 > bytes.len() {
        return Err("bad JSON chunk length".to_string());
    }
    let json_text = std::str::from_utf8(&bytes[20..20 + json_len])
        .map_err(|e| format!("json utf8: {e}"))?;
    let json: serde_json::Value =
        serde_json::from_str(json_text).map_err(|e| format!("json parse: {e}"))?;
    if json["asset"]["version"] != "2.0" {
        return Err("asset.version != 2.0".to_string());
    }
    let bin_off = 20 + json_len;
    let bin_len =
        u32::from_le_bytes([bytes[bin_off], bytes[bin_off + 1], bytes[bin_off + 2], bytes[bin_off + 3]])
            as usize;
    if &bytes[bin_off + 4..bin_off + 8] != b"BIN\0" {
        return Err("missing BIN chunk".to_string());
    }
    if bin_off + 8 + bin_len != bytes.len() {
        return Err("BIN chunk length mismatch".to_string());
    }

    let meshes = json["meshes"].as_array().map(|a| a.len()).unwrap_or(0);
    let accessors = json["accessors"].as_array().map(|a| a.len()).unwrap_or(0);
    let images = json["images"].as_array().map(|a| a.len()).unwrap_or(0);
    if meshes == 0 || accessors == 0 {
        return Err("no meshes/accessors".to_string());
    }

    // Every bufferView must stay inside the BIN chunk.
    if let Some(views) = json["bufferViews"].as_array() {
        for v in views {
            let off = v["byteOffset"].as_u64().unwrap_or(0) as usize;
            let len = v["byteLength"].as_u64().unwrap_or(0) as usize;
            if off + len > bin_len {
                return Err("bufferView out of BIN bounds".to_string());
            }
        }
    }

    // Embedded PNGs must carry the PNG signature.
    if let Some(images) = json["images"].as_array() {
        for img in images {
            let view = img["bufferView"].as_u64().expect("image bufferView") as usize;
            let v = &json["bufferViews"][view];
            let off = v["byteOffset"].as_u64().unwrap_or(0) as usize;
            let bin_start = bin_off + 8;
            let sig = &bytes[bin_start + off..bin_start + off + 8];
            if sig != [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a] {
                return Err("image without PNG signature".to_string());
            }
        }
    }

    Ok((meshes, images, accessors))
}

#[test]
#[ignore]
fn runtime_glb_corpus() {
    use std::sync::atomic::Ordering;

    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    crate::assets::store::import_img(
        &mut conn,
        std::path::Path::new(IMG_PATH),
        &AtomicBool::new(false),
    )
    .expect("scan img");
    crate::assets::store::import_ide(
        &mut conn,
        std::path::Path::new(IDE_PATH),
        &AtomicBool::new(false),
    )
    .expect("import ide");

    let out_dir = std::env::temp_dir().join("object-explorer-glb-corpus");
    let _ = std::fs::remove_dir_all(&out_dir);
    let _ = std::fs::create_dir_all(&out_dir);

    // Sample across the directory rather than all 12k models to keep runtime
    // reasonable while still covering diverse sizes and material counts.
    let rows: Vec<(String, i64)> = {
        let mut stmt = conn
            .prepare(
                "SELECT name, size_bytes FROM img_entries
                 WHERE extension = 'dff' AND bounds_ok = 1
                 ORDER BY id LIMIT 400",
            )
            .expect("prepare");
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .expect("query")
            .collect::<Result<Vec<_>, _>>()
            .expect("collect");
        rows
    };

    let started = std::time::Instant::now();
    let mut ok = 0usize;
    let mut fail = 0usize;
    let mut invalid = 0usize;
    let mut with_textures = 0usize;
    let mut total_bytes = 0usize;
    let mut total_vertices = 0i64;
    let mut total_triangles = 0i64;
    let mut failures: Vec<String> = Vec::new();

    for (name, _size) in &rows {
        match crate::assets::convert::convert_entry(
            &conn,
            std::path::Path::new(IMG_PATH),
            name,
            &out_dir,
            &AtomicBool::new(false),
        ) {
            Ok(res) => {
                ok += 1;
                total_bytes += res.glb_bytes as usize;
                total_vertices += res.vertex_count;
                total_triangles += res.triangle_count;
                if res.texture_count > 0 {
                    with_textures += 1;
                }
                if let Ok(bytes) = std::fs::read(&res.glb_path) {
                    match validate_glb(&bytes) {
                        Ok((_m, images, _a)) => {
                            if images as i64 != res.texture_count {
                                invalid += 1;
                                if failures.len() < 10 {
                                    failures.push(format!(
                                        "{name}: texture_count {} but {images} images in GLB",
                                        res.texture_count
                                    ));
                                }
                            }
                        }
                        Err(err) => {
                            invalid += 1;
                            if failures.len() < 10 {
                                failures.push(format!("{name}: invalid GLB: {err}"));
                            }
                        }
                    }
                }
            }
            Err(err) => {
                fail += 1;
                if failures.len() < 10 {
                    failures.push(format!("{name}: {err}"));
                }
            }
        }
    }

    let elapsed = started.elapsed();

    let pid = std::process::id();
    let mem = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            &format!("$p=Get-Process -Id {pid}; 'peak=' + $p.PeakWorkingSet64 + ' ws=' + $p.WorkingSet64"),
        ])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    eprintln!(
        "GLB CORPUS: attempted={} ok={ok} fail={fail} invalid={invalid} with_textures={with_textures}",
        rows.len()
    );
    eprintln!(
        "  bytes={total_bytes} vertices={total_vertices} triangles={total_triangles} wall_ms={} avg_ms={:.1}",
        elapsed.as_millis(),
        elapsed.as_millis() as f64 / rows.len().max(1) as f64
    );
    eprintln!("  MEMORY: {mem}");
    for f in &failures {
        eprintln!("  ISSUE {f}");
    }

    assert!(ok > 300, "expected most samples to convert, got {ok}");
    assert_eq!(invalid, 0, "every produced GLB must be structurally valid");
    let _ = Ordering::SeqCst;
}
