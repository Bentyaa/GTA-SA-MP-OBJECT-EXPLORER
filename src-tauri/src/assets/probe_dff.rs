//! Corpus validators for the DFF/TXD/COL parsers against the real archive.
//!
//! Run with `cargo test runtime_ -- --ignored --nocapture`.

#![cfg(test)]

use std::io::{Read, Seek, SeekFrom};

const IMG_PATH: &str = r"D:\GTA\GTA SAMP ORI\models\gta3.img";

fn open_real_conn() -> rusqlite::Connection {
    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    crate::assets::store::import_img(
        &mut conn,
        std::path::Path::new(IMG_PATH),
        &std::sync::atomic::AtomicBool::new(false),
    )
    .expect("import img");
    conn
}

fn read_payload(file: &mut std::fs::File, offset: i64, size: i64) -> Option<Vec<u8>> {
    if size <= 0 || size > 64 * 1024 * 1024 {
        return None;
    }
    file.seek(SeekFrom::Start(offset as u64)).ok()?;
    let mut buf = vec![0u8; size as usize];
    file.read_exact(&mut buf).ok()?;
    Some(buf)
}

fn rows_with_ext(conn: &rusqlite::Connection, ext: &str) -> Vec<(String, i64, i64)> {
    let mut stmt = conn
        .prepare(
            "SELECT name, offset_bytes, size_bytes FROM img_entries
             WHERE extension = ?1 AND bounds_ok = 1 ORDER BY id",
        )
        .expect("prepare");
    let rows = stmt
        .query_map([ext], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("collect");
    rows
}

/// Validates the DFF parser against every DFF in the real archive.
#[test]
#[ignore]
fn runtime_dff_parse_corpus() {
    let conn = open_real_conn();
    let mut file = std::fs::File::open(IMG_PATH).expect("open real img");
    let rows = rows_with_ext(&conn, "dff");

    let mut ok = 0usize;
    let mut skip_non_clump = 0usize;
    let mut fail = 0usize;
    let mut vertices = 0usize;
    let mut triangles = 0usize;
    let mut materials = 0usize;
    let mut multi_geometry = 0usize;
    let mut multi_material = 0usize;
    let mut geometry_without_positions = 0usize;
    let mut geometry_with_normals = 0usize;
    let mut failures: Vec<String> = Vec::new();
    let started = std::time::Instant::now();

    for (name, offset, size) in &rows {
        let Some(buf) = read_payload(&mut file, *offset, *size) else {
            fail += 1;
            continue;
        };
        if buf.len() >= 4 {
            let kind = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]);
            if kind == 0x2B {
                // 0x2B (PLG/2DFX effect) is not a Clump; tracked separately.
                skip_non_clump += 1;
                continue;
            }
        }
        match crate::assets::dff::parse(&buf) {
            Ok(dff) => {
                ok += 1;
                if dff.geometries.len() > 1 {
                    multi_geometry += 1;
                }
                for g in &dff.geometries {
                    vertices += g.positions.len();
                    triangles += g.triangles.len();
                    materials += g.materials.len();
                    if g.materials.len() > 1 {
                        multi_material += 1;
                    }
                    if g.positions.is_empty() {
                        geometry_without_positions += 1;
                    }
                    if !g.normals.is_empty() {
                        geometry_with_normals += 1;
                    }
                }
            }
            Err(err) => {
                fail += 1;
                if failures.len() < 12 {
                    failures.push(format!("{name}: {err}"));
                }
            }
        }
    }

    eprintln!(
        "DFF CORPUS: entries={} parsed_ok={ok} non_clump_skipped={skip_non_clump} fail={fail}"
        , rows.len()
    );
    eprintln!(
        "  multi_geometry={multi_geometry} multi_material={multi_material} geom_without_positions={geometry_without_positions} geom_with_normals={geometry_with_normals}"
    );
    eprintln!(
        "  totals: vertices={vertices} triangles={triangles} materials={materials} elapsed_ms={}",
        started.elapsed().as_millis()
    );
    for f in &failures {
        eprintln!("  FAIL {f}");
    }
    assert!(ok > 1000, "expected most DFFs to parse");
    assert_eq!(fail, 0);
}

/// Validates the TXD decoder against every TXD in the real archive.
#[test]
#[ignore]
fn runtime_txd_decode_corpus() {
    let conn = open_real_conn();
    let mut file = std::fs::File::open(IMG_PATH).expect("open real img");
    let rows = rows_with_ext(&conn, "txd");

    let mut ok = 0usize;
    let mut fail = 0usize;
    let mut textures_total = 0usize;
    let mut rasters_total = 0usize;
    let mut decoded_ok = 0usize;
    let mut unsupported = 0usize;
    let mut decode_fail = 0usize;
    let mut formats: std::collections::BTreeMap<String, usize> = Default::default();
    let mut failures: Vec<String> = Vec::new();
    let started = std::time::Instant::now();

    for (name, offset, size) in &rows {
        let Some(buf) = read_payload(&mut file, *offset, *size) else {
            fail += 1;
            continue;
        };
        match crate::assets::txd::parse(&buf) {
            Ok(txd) => {
                ok += 1;
                textures_total += txd.textures.len();
                for tex in &txd.textures {
                    for raster in &tex.rasters {
                        rasters_total += 1;
                        let status = crate::assets::txd::format_status(raster);
                        *formats.entry(status.to_string()).or_insert(0) += 1;
                        let raw = &buf[raster.pixels_offset..raster.pixels_offset + raster.pixels_len];
                        match crate::assets::txd::decode_rgba8(raster, raw) {
                            Ok(Some(pixels)) => {
                                let expect = raster.width as usize * raster.height as usize * 4;
                                if pixels.len() == expect {
                                    decoded_ok += 1;
                                } else {
                                    decode_fail += 1;
                                }
                            }
                            Ok(None) => unsupported += 1,
                            Err(err) => {
                                decode_fail += 1;
                                if failures.len() < 10 {
                                    failures.push(format!("{name} [{}]: {err}", raster.name));
                                }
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

    eprintln!(
        "TXD CORPUS: files={} ok={ok} fail={fail} textures={textures_total} rasters={rasters_total} decoded={decoded_ok} unsupported={unsupported} decode_fail={decode_fail} elapsed_ms={}",
        rows.len(),
        started.elapsed().as_millis()
    );
    for (fmt, count) in &formats {
        eprintln!("  format {fmt}: {count}");
    }
    for f in &failures {
        eprintln!("  FAIL {f}");
    }
    assert!(ok > 0);
    assert_eq!(fail, 0);
    assert!(decoded_ok > 0);
}

/// Validates the COL parser against every .col in the real archive.
#[test]
#[ignore]
fn runtime_col_parse_corpus() {
    let conn = open_real_conn();
    let mut file = std::fs::File::open(IMG_PATH).expect("open real img");
    let rows = rows_with_ext(&conn, "col");

    let mut ok = 0usize;
    let mut fail = 0usize;
    let mut models = 0usize;
    let mut with_body = 0usize;
    let mut failures: Vec<String> = Vec::new();
    let started = std::time::Instant::now();

    for (name, offset, size) in &rows {
        let Some(buf) = read_payload(&mut file, *offset, *size) else {
            fail += 1;
            continue;
        };
        match crate::assets::col::parse(&buf) {
            Ok(archive) => {
                ok += 1;
                models += archive.models.len();
                for m in &archive.models {
                    if m.body_bytes > 0 {
                        with_body += 1;
                    }
                }
            }
            Err(err) => {
                fail += 1;
                if failures.len() < 12 {
                    failures.push(format!("{name}: {err}"));
                }
            }
        }
    }

    eprintln!(
        "COL CORPUS: files={} ok={ok} fail={fail} models={models} entries_with_body_not_decoded={with_body} elapsed_ms={}",
        rows.len(),
        started.elapsed().as_millis()
    );
    for f in &failures {
        eprintln!("  FAIL {f}");
    }
    assert!(ok > 0);
    assert_eq!(fail, 0);
}
