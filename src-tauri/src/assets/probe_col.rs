//! COL layout probes for both COL2 and COL3 found in the real archive.
//!
//! Run with `cargo test probe_col -- --ignored --nocapture`.

#![cfg(test)]

use std::io::{Read, Seek, SeekFrom};

const IMG_PATH: &str = r"D:\GTA\GTA SAMP ORI\models\gta3.img";

fn load(name: &str) -> Option<Vec<u8>> {
    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    crate::assets::store::import_img(
        &mut conn,
        std::path::Path::new(IMG_PATH),
        &std::sync::atomic::AtomicBool::new(false),
    )
    .expect("import img");
    let row: Option<(i64, i64)> = conn
        .query_row(
            "SELECT offset_bytes, size_bytes FROM img_entries WHERE name = ?1",
            [name],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();
    let (offset, size) = row?;
    let mut file = std::fs::File::open(IMG_PATH).ok()?;
    file.seek(SeekFrom::Start(offset as u64)).ok()?;
    let mut buf = vec![0u8; size as usize];
    file.read_exact(&mut buf).ok()?;
    Some(buf)
}

fn u32_at(d: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([d[off], d[off + 1], d[off + 2], d[off + 3]])
}

fn f32_at(d: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([d[off], d[off + 1], d[off + 2], d[off + 3]])
}

#[test]
#[ignore]
fn probe_col_formats() {
    for name in ["veh_mods.col", "seabed1.col"] {
        let Some(buf) = load(name) else {
            eprintln!("{name}: not found");
            continue;
        };
        eprintln!(
            "=== {name}: len={} magic={:?}",
            buf.len(),
            String::from_utf8_lossy(&buf[..4.min(buf.len())])
        );
        eprintln!("  u32 fields from 0x40:");
        let mut off = 0x40usize;
        while off + 4 <= buf.len().min(0x140) {
            let v = u32_at(&buf, off);
            let f = f32_at(&buf, off);
            let note = if v < 5000 { format!(" (count? {v})") } else { String::new() };
            eprintln!("    {off:04X}: u32={v:<12} f32={f:<14.6}{note}");
            off += 4;
        }
        // Find where float-looking vertex data begins: scan for runs of finite
        // floats in the model's bounding range.
        let mut run = 0usize;
        let mut run_start = 0usize;
        let mut hits = Vec::new();
        let mut i = 0x48usize;
        while i + 4 <= buf.len() {
            let f = f32_at(&buf, i);
            if f.is_finite() && f.abs() > 1e-4 && f.abs() < 10000.0 {
                if run == 0 {
                    run_start = i;
                }
                run += 1;
            } else {
                if run >= 12 {
                    hits.push((run_start, run));
                }
                run = 0;
            }
            i += 4;
        }
        eprintln!("  float runs (>=12) at: {hits:?}");
        // Search for u16 face-like blocks: consecutive u16 < vertex count.
        for (start, _) in hits.iter().take(3) {
            let end = start + 12 * 12;
            if end < buf.len() {
                eprintln!(
                    "  first 12 floats from {start:04X}: {:?}",
                    (0..12).map(|k| f32_at(&buf, start + k * 4)).collect::<Vec<_>>()
                );
            }
        }
    }
}
