//! Runtime validation for the GLB conversion pipeline against real assets.
//!
//! Run with `cargo test runtime_convert_glb -- --ignored --nocapture`.

#![cfg(test)]

use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};

const IMG_PATH: &str = r"D:\GTA\GTA SAMP ORI\models\gta3.img";
const IDE_PATH: &str = r"D:\GTA\GTA SAMP ORI\data\default.ide";

fn build_conn() -> rusqlite::Connection {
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
    conn
}

#[test]
#[ignore]
fn runtime_convert_glb_samples() {
    let conn = build_conn();
    let out_dir = std::env::temp_dir().join("object-explorer-glb-runtime");
    let _ = std::fs::remove_dir_all(&out_dir);
    let _ = std::fs::create_dir_all(&out_dir);

    // A spread of models: simple prop, multi-material, textured, complex.
    let samples = [
        "bbb_lr_slv1.dff",
        "bntl_b_ov.dff",
        "bnt_b_sc_l.dff",
        "airport_front.dff",
        "bistrobar.dff",
        "cj_bag_det.dff",
        "alpha_fence.dff",
        "boxkitch.dff",
        "exh_a_f.dff",
        "bridge_1.dff",
    ];

    let started = std::time::Instant::now();
    let mut ok = 0usize;
    let mut fail = 0usize;
    let mut total_bytes = 0usize;

    for name in samples {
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
                eprintln!(
                    "GLB {name}: {res:?}",
                    res = (res.status, res.glb_bytes, res.vertex_count, res.triangle_count, res.material_count, res.texture_count, res.geometry_count, res.frame_count, res.texture_status, res.duration_ms, res.cached)
                );
                // Verify the written file starts with the glTF magic and has the declared size.
                if let Ok(meta) = std::fs::metadata(&res.glb_path) {
                    assert_eq!(meta.len() as i64, res.glb_bytes);
                }
                let bytes = std::fs::read(&res.glb_path).expect("read glb");
                assert_eq!(&bytes[..4], b"glTF");
                assert!(bytes.len() > 100);
                // Drop the file into the output dir listing for the report.
                let mut f = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(out_dir.join("_index.txt"))
                    .expect("index");
                let _ = writeln!(f, "{name}\t{}", res.glb_path);
            }
            Err(err) => {
                fail += 1;
                eprintln!("GLB FAIL {name}: {err}");
            }
        }
    }

    // Second pass must hit the cache for every converted entry.
    let mut cached_hits = 0usize;
    for name in samples {
        if let Ok(res) = crate::assets::convert::convert_entry(
            &conn,
            std::path::Path::new(IMG_PATH),
            name,
            &out_dir,
            &AtomicBool::new(false),
        ) {
            if res.cached {
                cached_hits += 1;
            }
        }
    }

    // Cancellation path.
    let cancel = AtomicBool::new(true);
    let cancelled = crate::assets::convert::convert_entry(
        &conn,
        std::path::Path::new(IMG_PATH),
        "bntl_b_ov.dff",
        &out_dir.join("cancel"),
        &cancel,
    )
    .expect("cancel path should not error");

    eprintln!(
        "GLB RUNTIME: ok={ok} fail={fail} total_bytes={total_bytes} cached_hits={cached_hits} cancel_status={} elapsed_ms={}",
        cancelled.status,
        started.elapsed().as_millis()
    );

    // Memory: report current process working set via PowerShell.
    let pid = std::process::id();
    if let Ok(out) = std::process::Command::new("powershell")
        .args(["-NoProfile", "-Command", &format!("$p=Get-Process -Id {pid}; 'peak=' + $p.PeakWorkingSet64 + ' ws=' + $p.WorkingSet64")])
        .output()
    {
        eprintln!("MEMORY: {}", String::from_utf8_lossy(&out.stdout).trim());
    }

    assert!(ok >= 8, "expected most samples to convert, got {ok}");
    assert_eq!(cached_hits, ok, "second pass should be served from cache");
    assert_eq!(cancelled.status, "cancelled");

    // Keep output for inspection.
    eprintln!("GLB output dir: {}", out_dir.display());
}
