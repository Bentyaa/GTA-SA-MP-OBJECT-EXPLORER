//! Deep probe for the COL3 mesh body layout.
//!
//! Run with `cargo test probe_col_mesh -- --ignored --nocapture`.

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

fn u16_at(d: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([d[off], d[off + 1]])
}

/// Classifies every 4-byte word of a region: `S` small int (<= 5000),
/// `F` plausible coordinate, `Z` zero, `?` other.
fn classify(d: &[u8], from: usize, to: usize) -> Vec<(usize, char, u32)> {
    let mut out = Vec::new();
    let mut off = from;
    while off + 4 <= to {
        let v = u32_at(d, off);
        let f = f32_at(d, off);
        let c = if v == 0 {
            'Z'
        } else if v <= 5000 {
            'S'
        } else if f.is_finite() && f.abs() < 5000.0 && f.abs() > 1e-4 {
            'F'
        } else {
            '?'
        };
        out.push((off, c, v));
        off += 4;
    }
    out
}

#[test]
#[ignore]
fn probe_col_mesh() {
    let Some(buf) = load("countn2_1.col") else {
        eprintln!("countn2_1.col missing");
        return;
    };
    // Magic occurrences reveal the true stride.
    let mut magics = Vec::new();
    let mut i = 0usize;
    while i + 4 <= buf.len() {
        if &buf[i..i + 4] == b"COL3" {
            magics.push(i);
        }
        i += 1;
    }
    let stride = if magics.len() >= 2 { magics[1] } else { buf.len() };
    eprintln!("countn2_1: magics={} stride={stride}", magics.len());
    let entry = &buf[..stride.min(buf.len())];
    eprintln!("entry size field={} stride-8={}", u32_at(entry, 4), stride - 8);

    // Print the class map of the whole entry in rows of 32 words.
    let map = classify(entry, 0x48, stride);
    eprintln!("class map from 0x48 (each row = 32 words = 128 bytes):");
    for (row, chunk) in map.chunks(32).enumerate() {
        let start = 0x48 + row * 128;
        let line: String = chunk.iter().map(|(_, c, _)| *c).collect();
        eprintln!("  {start:04X}: {line}");
    }

    // Raw dump of the vertex region to settle the exact record layout.
    if stride > 0x2E0 {
        eprintln!("raw 0x240..0x2E0:");
        for off in (0x240..0x2E0).step_by(4) {
            eprintln!(
                "  {off:04X}: u32={:<12} f32={:>12.4} u16=({},{})",
                u32_at(entry, off),
                f32_at(entry, off),
                u16_at(entry, off),
                u16_at(entry, off + 2)
            );
        }
    }
    let _ = &map;

    // Find maximal runs of 'F' (coordinate-like words) that are multiples of 3.
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut run_start = 0usize;
    let mut run_len = 0usize;
    for (off, c, _) in &map {
        if *c == 'F' {
            if run_len == 0 {
                run_start = *off;
            }
            run_len += 1;
        } else {
            if run_len >= 6 {
                runs.push((run_start, run_len));
            }
            run_len = 0;
        }
    }
    if run_len >= 6 {
        runs.push((run_start, run_len));
    }
    eprintln!("F-word runs (offset, words): {runs:?}");
    for (s, n) in &runs {
        eprintln!("  run {s:04X}: words={n} verts={} first3={:?}", n / 3,
            (0..3).map(|k| (f32_at(entry, s + k * 4), f32_at(entry, s + k * 4 + 4), f32_at(entry, s + k * 4 + 8))).collect::<Vec<_>>());
    }
    // Look for S-runs that could be u16 face indices or small counts.
    for (off, c, v) in &map {
        if *c == 'S' && *v > 20 && *v < 4000 {
            // report candidates near block boundaries only
            if (*off as usize) < 0x80 || (*off as usize) > stride - 0x80 {
                eprintln!("  small-int candidate at {off:04X} = {v}");
            }
        }
    }
    // Check the word right before the first F-run: could be vertex count.
    if let Some((s, n)) = runs.first() {
        let prev = s - 4;
        eprintln!(
            "  before first F-run @{s:04X}: u32@{prev:04X}={} (run words {n}, {} verts)",
            u32_at(entry, prev),
            n / 3
        );
        // Face count would follow the vertex block.
        let after = s + n * 4;
        if after + 16 <= entry.len() {
            eprintln!(
                "  after vertex run @{after:04X}: u32={} next u16s=({},{},{},{},{},{})",
                u32_at(entry, after),
                u16_at(entry, after + 4),
                u16_at(entry, after + 6),
                u16_at(entry, after + 8),
                u16_at(entry, after + 10),
                u16_at(entry, after + 12),
                u16_at(entry, after + 14),
            );
        }
    }
}
