//! Phase 2 automated tests. All fixtures are synthetic and written to the
//! system temp directory; no GTA SA file is ever opened for writing.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use rusqlite::Connection;

use crate::assets::{img, ide, query, store};
use crate::db::open_in_memory;

static COUNTER: AtomicUsize = AtomicUsize::new(0);

fn temp_dir() -> PathBuf {
    let n = COUNTER.fetch_add(1, Ordering::SeqCst);
    let dir = std::env::temp_dir().join(format!(
        "object-explorer-p2-{}-{}",
        std::process::id(),
        n
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

fn write_temp(dir: &PathBuf, name: &str, bytes: &[u8]) -> PathBuf {
    let path = dir.join(name);
    std::fs::write(&path, bytes).expect("write temp file");
    path
}

/// Builds a synthetic VER2 IMG archive: header + directory in sector 0,
/// payload sectors after it. Directory entries are 32 bytes each.
fn build_img(entries: &[(u32, u32, &str)], declared: Option<u32>, total_sectors: u64) -> Vec<u8> {
    let mut buf = vec![0u8; (total_sectors * 2048) as usize];
    buf[0..4].copy_from_slice(b"VER2");
    let count = declared.unwrap_or(entries.len() as u32);
    buf[4..8].copy_from_slice(&count.to_le_bytes());
    for (i, (off, size, name)) in entries.iter().enumerate() {
        let base = 8 + i * 32;
        buf[base..base + 4].copy_from_slice(&off.to_le_bytes());
        buf[base + 4..base + 8].copy_from_slice(&size.to_le_bytes());
        let nb = name.as_bytes();
        let n = nb.len().min(24);
        buf[base + 8..base + 8 + n].copy_from_slice(&nb[..n]);
    }
    buf
}

fn sample_img() -> Vec<u8> {
    let mut buf = build_img(
        &[
            (1, 1, "tree1.dff"),
            (2, 1, "tree1.txd"),
            (3, 1, "tree1.col"),
            (4, 1, "other.dff"),
        ],
        None,
        5,
    );
    // tree1.col payload (sector 3): a body-valid empty COL3 model named
    // tree1, header ID 100 (P7-1a: a zero payload is malformed and would
    // no longer count as a resolved COL link).
    let at = 3 * 2048;
    buf[at..at + 4].copy_from_slice(b"COL3");
    buf[at + 4..at + 8].copy_from_slice(&((0x78 - 8) as u32).to_le_bytes());
    buf[at + 8..at + 13].copy_from_slice(b"tree1");
    buf[at + 0x1e..at + 0x20].copy_from_slice(&100u16.to_le_bytes());
    buf
}

// ------------------------------------------------------------------ IMG parser

#[test]
fn img_valid_archive_parses_entries_and_bounds() {
    let dir = temp_dir();
    let path = write_temp(&dir, "gta3.img", &sample_img());

    let header = img::read_header(&path).expect("header");
    assert_eq!(header.declared_entries, 4);
    assert_eq!(header.file_bytes, 5 * 2048);

    let mut seen = Vec::new();
    let summary = img::scan_with(&path, &AtomicBool::new(false), |entry| {
        seen.push(entry.clone());
        Ok(())
    })
    .expect("scan");

    assert_eq!(summary.entries_scanned, 4);
    assert_eq!(summary.entries_emitted, 4);
    assert_eq!(summary.duplicates, 0);
    assert_eq!(summary.out_of_bounds, 0);
    assert!(!summary.cancelled);
    assert!(!summary.truncated);

    let first = &seen[0];
    assert_eq!(first.name, "tree1.dff");
    assert_eq!(first.extension, "dff");
    assert_eq!(first.offset_sector, 1);
    assert_eq!(first.offset_bytes, 2048);
    assert_eq!(first.size_bytes, 2048);
    assert!(first.bounds_ok);
    assert!(!first.is_duplicate);
}

#[test]
fn img_wrong_magic_is_rejected() {
    let dir = temp_dir();
    let mut bytes = sample_img();
    bytes[0..4].copy_from_slice(b"VER1");
    let path = write_temp(&dir, "bad.img", &bytes);

    let err = img::read_header(&path).expect_err("magic must be rejected");
    assert!(err.to_string().contains("VER1"), "error was: {err}");
}

#[test]
fn img_too_small_is_rejected() {
    let dir = temp_dir();
    let path = write_temp(&dir, "tiny.img", b"VER2");
    assert!(img::read_header(&path).is_err());
}

#[test]
fn img_out_of_bounds_offset_is_flagged_not_accepted() {
    let dir = temp_dir();
    // 3 sectors total; entry claims sector 99 -> outside the file.
    let bytes = build_img(&[(99, 1, "ghost.dff"), (1, 1, "real.dff")], None, 3);
    let path = write_temp(&dir, "oob.img", &bytes);

    let mut entries = Vec::new();
    let summary = img::scan_with(&path, &AtomicBool::new(false), |entry| {
        entries.push(entry.clone());
        Ok(())
    })
    .expect("scan");

    assert_eq!(summary.entries_scanned, 2);
    assert_eq!(summary.out_of_bounds, 1);
    assert!(!entries[0].bounds_ok);
    assert!(entries[1].bounds_ok);
}

#[test]
fn img_zero_size_and_empty_slot_are_handled() {
    let dir = temp_dir();
    let bytes = build_img(
        &[
            (1, 0, "zero.dff"),
            (0, 0, ""),
            (1, 1, "good.dff"),
        ],
        None,
        3,
    );
    let path = write_temp(&dir, "zero.img", &bytes);

    let mut entries = Vec::new();
    let summary = img::scan_with(&path, &AtomicBool::new(false), |entry| {
        entries.push(entry.clone());
        Ok(())
    })
    .expect("scan");

    assert_eq!(summary.entries_scanned, 3);
    assert_eq!(summary.entries_skipped, 1, "empty name slot is skipped");
    assert_eq!(summary.entries_emitted, 2);
    assert!(!entries[0].bounds_ok, "zero-size payload is not valid");
    assert!(entries[1].bounds_ok);
}

#[test]
fn img_duplicate_names_are_detected_case_insensitively() {
    let dir = temp_dir();
    let bytes = build_img(
        &[(1, 1, "Dup.dff"), (2, 1, "dup.dff"), (3, 1, "unique.dff")],
        None,
        4,
    );
    let path = write_temp(&dir, "dup.img", &bytes);

    let mut entries = Vec::new();
    let summary = img::scan_with(&path, &AtomicBool::new(false), |entry| {
        entries.push(entry.clone());
        Ok(())
    })
    .expect("scan");

    assert_eq!(summary.duplicates, 1);
    assert!(!entries[0].is_duplicate);
    assert!(entries[1].is_duplicate);
    assert!(!entries[2].is_duplicate);
}

#[test]
fn img_directory_larger_than_file_is_truncated() {
    let dir = temp_dir();
    // 1 sector file fits (2048-8)/32 = 63 entries; header declares 100.
    let bytes = build_img(&[(1, 1, "a.dff")], Some(100), 1);
    let path = write_temp(&dir, "trunc.img", &bytes);

    let summary = img::scan_with(&path, &AtomicBool::new(false), |_| Ok(())).expect("scan");
    assert!(summary.truncated);
    assert_eq!(summary.entries_scanned, 63);
    assert!(summary.warnings.iter().any(|w| w.contains("only fits 63")));
}

#[test]
fn img_scan_can_be_cancelled() {
    let dir = temp_dir();
    let path = write_temp(&dir, "cancel.img", &sample_img());
    let cancel = AtomicBool::new(true);

    let summary = img::scan_with(&path, &cancel, |_| Ok(())).expect("scan");
    assert!(summary.cancelled);
    assert_eq!(summary.entries_emitted, 0);
}

// ---------------------------------------------------------------- IDE parser

const SAMPLE_IDE: &str = "\
# header comment
objs
# a full-line comment
100, tree1, tree1, 50, 0
101, tree2, tree2, 60, 0 # inline comment
end

weap
200, gun1, gun1, colt45, 30, 0
end

veh
400, car1, car1, 1, 100, 0
end

peds
7, cop, cop, 1, 100, 0
end
";

#[test]
fn ide_valid_file_parses_all_model_sections() {
    let result = ide::parse_str(SAMPLE_IDE);
    assert!(result.errors.is_empty(), "errors: {:?}", result.errors);
    assert_eq!(result.models.len(), 5);
    assert_eq!(result.duplicate_model_ids, 0);

    let first = &result.models[0];
    assert_eq!(first.section, "objs");
    assert_eq!(first.model_id, 100);
    assert_eq!(first.model_name, "tree1");
    assert_eq!(first.txd_name, "tree1");
    assert_eq!(first.draw_distance, Some(50.0));
    assert_eq!(first.flags, Some(0));

    let weapon = result.models.iter().find(|m| m.section == "weap").unwrap();
    assert_eq!(weapon.model_id, 200);
    assert_eq!(weapon.draw_distance, Some(30.0));

    let vehicle = result.models.iter().find(|m| m.section == "veh").unwrap();
    assert_eq!(vehicle.model_id, 400);
    assert!(result.sections_seen.contains(&"veh".to_string()));
}

#[test]
fn ide_comments_and_blank_lines_are_ignored() {
    let text = "# only comments\n\n# another\nobjs\n# inner\n1, a, a, 10, 0 # trailing\nend\n";
    let result = ide::parse_str(text);
    assert_eq!(result.models.len(), 1);
    assert_eq!(result.models[0].model_id, 1);
    assert!(result.errors.is_empty());
}

#[test]
fn ide_invalid_lines_are_reported_and_skipped() {
    let text = "\
objs
not_a_number, model, txd, 10, 0
42, only_two
-5, negative, negative, 10, 0
43, , empty_name, 10, 0
44, good, good, 10, 0
end
";
    let result = ide::parse_str(text);
    assert_eq!(result.models.len(), 1);
    assert_eq!(result.models[0].model_id, 44);
    assert_eq!(result.errors.len(), 4, "errors: {:?}", result.errors);
    assert!(result.errors.iter().any(|e| e.reason.contains("not an integer")));
    assert!(result.errors.iter().any(|e| e.reason.contains("at least 3 fields")));
    assert!(result.errors.iter().any(|e| e.reason.contains("negative model id")));
    assert!(result.errors.iter().any(|e| e.reason.contains("empty model name")));
}

#[test]
fn ide_duplicate_model_ids_are_flagged() {
    let text = "objs\n10, first, first, 10, 0\n10, second, second, 10, 0\nend\n";
    let result = ide::parse_str(text);
    assert_eq!(result.models.len(), 2);
    assert_eq!(result.duplicate_model_ids, 1);
    assert!(!result.models[0].is_duplicate);
    assert!(result.models[1].is_duplicate);
}

#[test]
fn ide_unknown_section_warns_but_continues() {
    let text = "mystery\n10, a, b\nend\nobjs\n20, c, c, 5, 0\nend\n";
    let result = ide::parse_str(text);
    assert!(result.warnings.iter().any(|w| w.contains("unknown section")));
    assert_eq!(result.models.len(), 1);
    assert_eq!(result.models[0].model_id, 20);
}

#[test]
fn ide_non_model_section_is_skipped() {
    let text = "txdp\nfoo, bar\nend\nobjs\n1, a, a, 10, 0\nend\n";
    let result = ide::parse_str(text);
    assert_eq!(result.models.len(), 1);
    assert!(result.errors.is_empty());
}

#[test]
fn ide_row_outside_section_is_an_error() {
    let result = ide::parse_str("5, stray, stray, 10, 0\n");
    assert_eq!(result.models.len(), 0);
    assert_eq!(result.errors.len(), 1);
    assert!(result.errors[0].reason.contains("outside any section"));
}

// ------------------------------------------------------------- Store / DB flow

#[test]
fn import_img_stores_entries_and_is_idempotent() {
    let dir = temp_dir();
    let img_path = write_temp(&dir, "gta3.img", &sample_img());
    let mut conn = open_in_memory().expect("db");

    let first = store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("import");
    assert_eq!(first.status, "completed");
    assert_eq!(first.entries_accepted, 4);

    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM img_entries", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 4);

    // Repeated import replaces rows instead of duplicating them.
    let second = store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("reimport");
    assert_eq!(second.status, "completed");
    let count_after: i64 = conn
        .query_row("SELECT COUNT(*) FROM img_entries", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count_after, 4);

    let runs: i64 = conn
        .query_row("SELECT COUNT(*) FROM scan_runs WHERE kind = 'img'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(runs, 2, "scan history keeps both runs");
}

#[test]
fn import_img_rejects_corrupt_archive_and_records_failed_run() {
    let dir = temp_dir();
    let path = write_temp(&dir, "broken.img", b"NOT_AN_IMG_FILE_AT_ALL");
    let mut conn = open_in_memory().expect("db");

    assert!(store::import_img(&mut conn, &path, &AtomicBool::new(false)).is_err());

    let failed: i64 = conn
        .query_row("SELECT COUNT(*) FROM scan_runs WHERE status = 'failed'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(failed, 1);
    let logs: i64 = conn
        .query_row("SELECT COUNT(*) FROM import_logs WHERE level = 'error'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(logs, 1);
}

#[test]
fn import_img_respects_cancellation() {
    let dir = temp_dir();
    let path = write_temp(&dir, "cancel.img", &sample_img());
    let mut conn = open_in_memory().expect("db");

    let summary = store::import_img(&mut conn, &path, &AtomicBool::new(true)).expect("import");
    assert_eq!(summary.status, "cancelled");
    let stored: i64 = conn
        .query_row("SELECT COUNT(*) FROM img_entries", [], |r| r.get(0))
        .unwrap();
    assert_eq!(stored, 0);
}

#[test]
fn import_ide_links_dff_txd_col_to_img_entries() {
    let dir = temp_dir();
    let img_path = write_temp(&dir, "gta3.img", &sample_img());
    let ide_path = write_temp(
        &dir,
        "default.ide",
        b"objs\n100, tree1, tree1, 50, 0\n101, missing, missing, 50, 0\nend\n",
    );
    let mut conn = open_in_memory().expect("db");

    store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("img");
    let summary =
        store::import_ide(&mut conn, &ide_path, &AtomicBool::new(false)).expect("ide");

    assert_eq!(summary.status, "completed");
    assert_eq!(summary.models_imported, 2);
    // tree1 has dff + txd + col in the archive; "missing" has none.
    assert_eq!(summary.dff_linked, 1);
    assert_eq!(summary.txd_linked, 1);
    assert_eq!(summary.col_linked, 1);

    let page = query::list_ide_models(
        &conn,
        &crate::assets::models::IdeModelQuery::default(),
    )
    .expect("page");
    assert_eq!(page.total, 2);
    let tree = page.items.iter().find(|m| m.model_id == 100).unwrap();
    assert!(tree.dff_resolved && tree.txd_resolved && tree.col_resolved);
    let missing = page.items.iter().find(|m| m.model_id == 101).unwrap();
    assert!(!missing.dff_resolved && !missing.txd_resolved && !missing.col_resolved);
}

#[test]
fn import_ide_cancelled_before_parse_stores_nothing() {
    let dir = temp_dir();
    let ide_path = write_temp(&dir, "c.ide", b"objs\n1, a, a, 1, 0\nend\n");
    let mut conn = open_in_memory().expect("db");

    let summary =
        store::import_ide(&mut conn, &ide_path, &AtomicBool::new(true)).expect("ide");
    assert_eq!(summary.status, "cancelled");
    assert_eq!(summary.models_imported, 0);
    let models: i64 = conn
        .query_row("SELECT COUNT(*) FROM ide_models", [], |r| r.get(0))
        .unwrap();
    assert_eq!(models, 0);
}

#[test]
fn overview_reports_counts_and_logs() {
    let dir = temp_dir();
    let img_path = write_temp(&dir, "gta3.img", &sample_img());
    let ide_path = write_temp(&dir, "default.ide", b"objs\n100, tree1, tree1, 50, 0\nend\n");
    let mut conn = open_in_memory().expect("db");

    store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("img");
    store::import_ide(&mut conn, &ide_path, &AtomicBool::new(false)).expect("ide");

    let overview = query::overview(&conn).expect("overview");
    assert_eq!(overview.img_sources, 1);
    assert_eq!(overview.ide_sources, 1);
    assert_eq!(overview.img_entries, 4);
    assert_eq!(overview.ide_models, 1);
    assert_eq!(overview.dff_total, 1);
    assert_eq!(overview.dff_resolved, 1);
    assert!(!overview.scans.is_empty());
    assert!(!overview.logs.is_empty());
}

#[test]
fn stale_running_scans_are_marked_failed() {
    let conn = open_in_memory().expect("db");
    conn.execute(
        "INSERT INTO asset_sources (path, kind) VALUES ('x.img', 'img')",
        [],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO scan_runs (source_id, kind, status) VALUES (1, 'img', 'running')",
        [],
    )
    .unwrap();

    let updated = store::fail_stale_runs(&conn).expect("cleanup");
    assert_eq!(updated, 1);
    let status: String = conn
        .query_row("SELECT status FROM scan_runs WHERE id = 1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(status, "failed");
}

// ------------------------------------------------------- Migration upgrade path

#[test]
fn migration_v1_to_v2_preserves_existing_objects() {
    let mut conn = Connection::open_in_memory().expect("db");
    // Simulate a Phase 1 database: only migration 1 applied.
    conn.execute_batch(crate::db::migrations::MIGRATIONS[0].sql)
        .expect("apply v1 sql");
    conn.pragma_update(None, "user_version", 1).expect("set version");
    conn.execute(
        "INSERT INTO objects (model_id, name, category) VALUES (1337, 'kept', 'test')",
        [],
    )
    .expect("seed phase 1 row");

    let version = crate::db::migrations::apply(&mut conn).expect("upgrade");
    assert_eq!(version, crate::db::migrations::LATEST_VERSION);

    let name: String = conn
        .query_row("SELECT name FROM objects WHERE model_id = 1337", [], |r| r.get(0))
        .expect("phase 1 row must survive");
    assert_eq!(name, "kept");

    let tables: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN
             ('asset_sources','scan_runs','img_entries','ide_models','model_assets','import_logs')",
            [],
            |r| r.get(0),
        )
        .expect("count tables");
    assert_eq!(tables, 6);
}

// ---------------------------------------------------------------- RW header probe

/// Dumps the chunk tree of a real DFF and TXD from gta3.img so chunk IDs are
/// verified from data rather than assumed.
#[test]
#[ignore]
fn dump_real_chunk_trees() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = r"D:\GTA\GTA SAMP ORI\models\gta3.img";
    let mut file = std::fs::File::open(img_path).expect("open real img");
    let mut dump = |sector: u64, sectors: u64, label: &str, hex: bool| {
        let start = sector * 2048;
        let len = sectors * 2048;
        file.seek(SeekFrom::Start(start)).expect("seek");
        let mut buf = vec![0u8; len as usize];
        file.read_exact(&mut buf).expect("read payload");
        if hex {
            for (i, b) in buf[..160.min(buf.len())].iter().enumerate() {
                if i % 16 == 0 {
                    eprint!("\n{i:04X}  ");
                }
                eprint!("{b:02X} ");
            }
            eprintln!();
        }
        let mut out = String::new();
        crate::assets::chunk::dump_tree(&buf, 0, 0, crate::assets::chunk::ChunkMode::PayloadOnly, &mut out);
        eprintln!("=== {label} (sector {sector}, {sectors} sectors) ===\n{out}");
    };
    dump(255, 5, "bbb_lr_slv1.dff", true);
    dump(3389, 866, "bistro.txd", false);
}

/// Analyzes a real DFF geometry struct: header fields, vertex range, and tail
/// (bounding sphere + box) so offsets are derived from data.
#[test]
#[ignore]
fn analyze_real_dff_geometry() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = r"D:\GTA\GTA SAMP ORI\models\gta3.img";
    let mut file = std::fs::File::open(img_path).expect("open real img");
    file.seek(SeekFrom::Start(255 * 2048)).expect("seek");
    let mut buf = vec![0u8; 5 * 2048];
    file.read_exact(&mut buf).expect("read");

    let mode = crate::assets::chunk::ChunkMode::PayloadOnly;
    let root = crate::assets::chunk::read_chunk(&buf, 0, mode).expect("root");
    let kids = crate::assets::chunk::read_children(&buf, &root, mode).expect("kids");
    let geom_list = kids.iter().find(|k| k.kind == 0x1A).expect("geom list");
    let gl_kids = crate::assets::chunk::read_children(&buf, geom_list, mode).expect("gl kids");
    let geom = gl_kids.iter().find(|k| k.kind == 0x0F).expect("geom");
    let g_kids = crate::assets::chunk::read_children(&buf, geom, mode).expect("g kids");
    let st = g_kids.iter().find(|k| k.kind == 0x01).expect("geom struct");
    let d = st.data(&buf);
    eprintln!("struct_len={}", d.len());

    let flags = u16::from_le_bytes([d[0], d[1]]);
    let a = u16::from_le_bytes([d[2], d[3]]);
    let b = u16::from_le_bytes([d[4], d[5]]);
    let c = u16::from_le_bytes([d[6], d[7]]);
    let u8_ = u32::from_le_bytes([d[8], d[9], d[10], d[11]]);
    let u12 = u32::from_le_bytes([d[12], d[13], d[14], d[15]]);
    eprintln!("flags=0x{flags:04X} u16@2={a} u16@4={b} u16@6={c} u32@8={u8_} u32@12={u12}");

    // Try interpreting positions at offset 16 for `b` vertices.
    let nverts = b as usize;
    let mut min = [f32::MAX; 3];
    let mut max = [f32::MIN; 3];
    let mut sane = 0usize;
    for i in 0..nverts {
        let base = 16 + i * 12;
        if base + 12 > d.len() {
            break;
        }
        for axis in 0..3 {
            let v = f32::from_le_bytes([
                d[base + axis * 4],
                d[base + axis * 4 + 1],
                d[base + axis * 4 + 2],
                d[base + axis * 4 + 3],
            ]);
            if v.is_finite() && v.abs() < 100000.0 {
                sane += 1;
                if v < min[axis] { min[axis] = v; }
                if v > max[axis] { max[axis] = v; }
            }
        }
    }
    eprintln!("pos@16 for {nverts} verts: sane={}/{} min={:?} max={:?}", sane, nverts * 3, min, max);

    // Check what follows the position block: try reading as normals (unit length).
    let norm_base = 16 + nverts * 12;
    if norm_base + 12 <= d.len() {
        let mut unit = 0usize;
        for i in 0..nverts.min(8) {
            let base = norm_base + i * 12;
            let x = f32::from_le_bytes([d[base], d[base + 1], d[base + 2], d[base + 3]]);
            let y = f32::from_le_bytes([d[base + 4], d[base + 5], d[base + 6], d[base + 7]]);
            let z = f32::from_le_bytes([d[base + 8], d[base + 9], d[base + 10], d[base + 11]]);
            let len = (x * x + y * y + z * z).sqrt();
            if (len - 1.0).abs() < 0.05 {
                unit += 1;
            }
        }
        eprintln!("normals@{norm_base}: unit_count(first 8)={unit}");
    }

    // Tail: bounding sphere (4 floats) + box (6 floats) = 40 bytes.
    if d.len() >= 40 {
        let tail = &d[d.len() - 40..];
        let mut vals = Vec::new();
        for i in 0..10 {
            let v = f32::from_le_bytes([tail[i * 4], tail[i * 4 + 1], tail[i * 4 + 2], tail[i * 4 + 3]]);
            vals.push(v);
        }
        eprintln!("tail40 as floats: {vals:?}");
    }
    // Tail: maybe sphere(16) + box(24) only.
    eprintln!("len-40={} len-16={} len-24={}", d.len() - 40, d.len() - 16, d.len() - 24);

    // Search for a bbox-like pattern: 6 floats within vertex range.
    let mut found = 0;
    for off in (16..d.len().saturating_sub(24)).step_by(4) {
        let f = |k: usize| f32::from_le_bytes([d[off + k * 4], d[off + k * 4 + 1], d[off + k * 4 + 2], d[off + k * 4 + 3]]);
        let (x1, y1, z1, x2, y2, z2) = (f(0), f(1), f(2), f(3), f(4), f(5));
        let ok = [x1, y1, z1, x2, y2, z2].iter().all(|v| v.is_finite() && v.abs() < 100000.0);
        if ok && x1 <= x2 && y1 <= y2 && z1 <= z2 && (x2 - x1) > 0.01 && (y2 - y1) > 0.01 {
            eprintln!("bbox candidate @{off}: min=({x1:.3},{y1:.3},{z1:.3}) max=({x2:.3},{y2:.3},{z2:.3})");
            found += 1;
            if found >= 4 { break; }
        }
    }
}

/// Dumps geometry / material / texture struct layouts from a real DFF so the
/// parser is written against verified offsets.
#[test]
#[ignore]
fn dump_real_dff_structs() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = r"D:\GTA\GTA SAMP ORI\models\gta3.img";
    let mut file = std::fs::File::open(img_path).expect("open real img");
    file.seek(SeekFrom::Start(255 * 2048)).expect("seek");
    let mut buf = vec![0u8; 5 * 2048];
    file.read_exact(&mut buf).expect("read");

    let mode = crate::assets::chunk::ChunkMode::PayloadOnly;
    let root = crate::assets::chunk::read_chunk(&buf, 0, mode).expect("root");
    let kids = crate::assets::chunk::read_children(&buf, &root, mode).expect("kids");
    let geom_list = kids.iter().find(|k| k.kind == 0x1A).expect("geom list");
    let gl_kids = crate::assets::chunk::read_children(&buf, geom_list, mode).expect("gl kids");
    let geom = gl_kids.iter().find(|k| k.kind == 0x0F).expect("geom");
    let g_kids = crate::assets::chunk::read_children(&buf, geom, mode).expect("g kids");

    if let Some(st) = g_kids.iter().find(|k| k.kind == 0x01) {
        let d = st.data(&buf);
        let flags = u16::from_le_bytes([d[0], d[1]]);
        let tris = u16::from_le_bytes([d[2], d[3]]);
        let verts = u16::from_le_bytes([d[4], d[5]]);
        let morphs = u16::from_le_bytes([d[6], d[7]]);
        eprintln!(
            "GEOM struct len={} flags=0x{flags:04X} tris={tris} verts={verts} morphs={morphs}",
            d.len()
        );
        // Expected size with RW 3.6 layout: header 8 + morphs*(pos+norm+uv+prelit) + tris*6 + sphere 16 + box 24
        let per_vert = 12.0 * (verts as f64);
        eprintln!(
            "  expect: header8 + pos={:.0} + norm={:.0} + uv={:.0} + tris={} + tail={}",
            per_vert,
            per_vert,
            per_vert * 2.0 / 3.0,
            tris * 6,
            d.len() as i64 - 8 - (verts as i64) * 24 - (tris as i64) * 6
        );
        for (i, b) in d[..64.min(d.len())].iter().enumerate() {
            if i % 16 == 0 {
                eprint!("\n  {i:04X}  ");
            }
            eprint!("{b:02X} ");
        }
        eprintln!();
    }

    if let Some(ml) = g_kids.iter().find(|k| k.kind == 0x08) {
        let mk = crate::assets::chunk::read_children(&buf, ml, mode).expect("ml kids");
        eprintln!("MATERIAL LIST children={}", mk.len());
        if let Some(mat) = mk.iter().find(|k| k.kind == 0x07) {
            let mat_kids = crate::assets::chunk::read_children(&buf, mat, mode).expect("mat kids");
            for k in &mat_kids {
                eprintln!("  material child 0x{:02X} size={}", k.kind, k.size);
            }
            if let Some(ms) = mat_kids.iter().find(|k| k.kind == 0x01) {
                let d = ms.data(&buf);
                eprintln!("  material struct len={}", d.len());
                for (i, b) in d[..96.min(d.len())].iter().enumerate() {
                    if i % 16 == 0 {
                        eprint!("\n    {i:04X}  ");
                    }
                    eprint!("{b:02X} ");
                }
                eprintln!();
                eprintln!(
                    "  fields: flags=0x{:X} color=({},{},{},{}) textured={} ambient=0x{:X} specular=0x{:X} diffuse=0x{:X}",
                    u32::from_le_bytes([d[0], d[1], d[2], d[3]]),
                    d[4], d[5], d[6], d[7],
                    u32::from_le_bytes([d[8], d[9], d[10], d[11]]),
                    u32::from_le_bytes([d[12], d[13], d[14], d[15]]),
                    u32::from_le_bytes([d[16], d[17], d[18], d[19]]),
                    u32::from_le_bytes([d[20], d[21], d[22], d[23]]),
                );
            }
            if let Some(tx) = mat_kids.iter().find(|k| k.kind == 0x06) {
                let tx_kids = crate::assets::chunk::read_children(&buf, tx, mode).expect("tx kids");
                for k in &tx_kids {
                    eprintln!("  texture child 0x{:02X} size={}", k.kind, k.size);
                }
                if let Some(ts) = tx_kids.iter().find(|k| k.kind == 0x01) {
                    let d = ts.data(&buf);
                    eprintln!("  texture struct len={} first64={:02X?}", d.len(), &d[..64.min(d.len())]);
                    let name = String::from_utf8_lossy(&d[32..64.min(d.len())]).trim_end_matches('\0').to_string();
                    eprintln!("  texture name={name:?}");
                }
            }
        }
    }

    if let Some(atom) = kids.iter().find(|k| k.kind == 0x14) {
        let ak = crate::assets::chunk::read_children(&buf, atom, mode).expect("atom kids");
        for k in &ak {
            eprintln!("ATOMIC child 0x{:02X} size={}", k.kind, k.size);
            if k.kind == 0x01 {
                let d = k.data(&buf);
                eprintln!("  atomic struct len={} first32={:02X?}", d.len(), &d[..32.min(d.len())]);
            }
        }
    }
    if let Some(fl) = kids.iter().find(|k| k.kind == 0x0E) {
        let fk = crate::assets::chunk::read_children(&buf, fl, mode).expect("fl kids");
        for k in &fk {
            eprintln!("FRAMELIST child 0x{:02X} size={}", k.kind, k.size);
            if k.kind == 0x01 {
                let d = k.data(&buf);
                eprintln!("  framelist struct len={} first32={:02X?}", d.len(), &d[..32.min(d.len())]);
            }
            if k.kind == 0x03 {
                let d = k.data(&buf);
                eprintln!("  frame name len={} name={:?}", d.len(), String::from_utf8_lossy(&d[..d.len().min(24)]));
            }
        }
    }
    if let Some(clump) = kids.iter().find(|k| k.kind == 0x01) {
        let d = clump.data(&buf);
        eprintln!("CLUMP struct len={} first32={:02X?}", d.len(), &d[..32.min(d.len())]);
    }
}

/// Dumps header fields of every TextureNative in a real TXD to confirm the
/// field offsets and the set of compression formats in the wild.
#[test]
#[ignore]
fn dump_real_txd_texture_headers() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = r"D:\GTA\GTA SAMP ORI\models\gta3.img";
    let mut file = std::fs::File::open(img_path).expect("open real img");
    file.seek(SeekFrom::Start(3389 * 2048)).expect("seek");
    let mut head = [0u8; 12];
    file.read_exact(&mut head).expect("read root header");
    let root_size = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    let mut buf = vec![0u8; 12 + root_size];
    buf[..12].copy_from_slice(&head);
    file.read_exact(&mut buf[12..]).expect("read txd payload");

    let mode = crate::assets::chunk::ChunkMode::PayloadOnly;
    let root = crate::assets::chunk::read_chunk(&buf, 0, mode).expect("root");
    let kids = crate::assets::chunk::read_children(&buf, &root, mode).expect("kids");

    let mut shown = 0;
    for tex in kids.iter().filter(|k| k.kind == 0x15) {
        let tkids = crate::assets::chunk::read_children(&buf, tex, mode).expect("tkids");
        if let Some(st) = tkids.iter().find(|k| k.kind == 0x01) {
            let d = st.data(&buf);
            if d.len() < 92 {
                continue;
            }
            let platform = u32::from_le_bytes([d[0], d[1], d[2], d[3]]);
            let flags = u32::from_le_bytes([d[4], d[5], d[6], d[7]]);
            let name = String::from_utf8_lossy(&d[8..40]).trim_end_matches('\0').to_string();
            let mask = String::from_utf8_lossy(&d[40..72]).trim_end_matches('\0').to_string();
            let raster_fmt = u32::from_le_bytes([d[72], d[73], d[74], d[75]]);
            let d3d_fmt = u32::from_le_bytes([d[76], d[77], d[78], d[79]]);
            let w = u16::from_le_bytes([d[80], d[81]]);
            let h = u16::from_le_bytes([d[82], d[83]]);
            let depth = d[84];
            let levels = d[85];
            let rtype = d[86];
            let comp = d[87];
            let size = u32::from_le_bytes([d[88], d[89], d[90], d[91]]);
            eprintln!(
                "TEX name={name:?} mask={mask:?} platform={platform} flags=0x{flags:X} rfmt=0x{raster_fmt:X} d3d=0x{d3d_fmt:X} {w}x{h} depth={depth} levels={levels} rtype={rtype} comp={comp} data={size} struct={}",
                d.len()
            );
            shown += 1;
            if shown >= 30 {
                break;
            }
        }
    }
    eprintln!("total texture natives={}", kids.iter().filter(|k| k.kind == 0x15).count());
}

/// Dumps the raw raster struct fields of the first raster in a real TXD so the
/// exact field layout and format codes are read from data, not assumed.
#[test]
#[ignore]
fn dump_real_txd_raster_fields() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = r"D:\GTA\GTA SAMP ORI\models\gta3.img";
    let mut file = std::fs::File::open(img_path).expect("open real img");
    file.seek(SeekFrom::Start(3389 * 2048)).expect("seek");
    let mut head = [0u8; 12];
    file.read_exact(&mut head).expect("read root header");
    let root_size = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    let mut buf = vec![0u8; 12 + root_size];
    buf[..12].copy_from_slice(&head);
    file.read_exact(&mut buf[12..]).expect("read txd payload");

    let mode = crate::assets::chunk::ChunkMode::PayloadOnly;
    let root = crate::assets::chunk::read_chunk(&buf, 0, mode).expect("root");
    let kids = crate::assets::chunk::read_children(&buf, &root, mode).expect("kids");
    eprintln!("TXD root 0x{:02X} children={}", root.kind, kids.len());
    for (i, k) in kids.iter().enumerate().take(4) {
        eprintln!("  child[{i}] kind=0x{:02X} size={}", k.kind, k.size);
    }
    // Find first Raster (0x15)
    if let Some(raster) = kids.iter().find(|k| k.kind == 0x15) {
        let rkids = crate::assets::chunk::read_children(&buf, raster, mode).expect("rkids");
        for k in &rkids {
            eprintln!("    raster child 0x{:02X} size={}", k.kind, k.size);
        }
        if let Some(st) = rkids.iter().find(|k| k.kind == 0x01) {
            let data = st.data(&buf);
            eprintln!("    struct len={}", data.len());
            let mut off = 0usize;
            while off + 4 <= data.len().min(96) {
                let v = u32::from_le_bytes([data[off], data[off + 1], data[off + 2], data[off + 3]]);
                eprintln!("      [{off:3}] = {v} (0x{v:08X})");
                off += 4;
            }
        }
        // Also dump the name string chunk if present (0x03 extension).
        if let Some(ext) = rkids.iter().find(|k| k.kind == 0x03) {
            let d = ext.data(&buf);
            eprintln!("    extension len={} first32={:?}", d.len(), &d[..d.len().min(32)]);
        }
    }
}

/// Validates which chunk size convention holds across a corpus of real DFF and
/// TXD payloads. Both conventions are tested; the counts are printed.
#[test]
#[ignore]
fn verify_chunk_convention_corpus() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = r"D:\GTA\GTA SAMP ORI\models\gta3.img";
    let mut file = std::fs::File::open(img_path).expect("open real img");
    let mut conn = Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    let img_path_buf = PathBuf::from(img_path);
    store::import_img(&mut conn, &img_path_buf, &AtomicBool::new(false)).expect("img");

    let mut stmt = conn
        .prepare(
            "SELECT name, offset_bytes, size_bytes FROM img_entries
             WHERE extension IN ('dff','txd') AND bounds_ok = 1
             ORDER BY id LIMIT 300",
        )
        .expect("prepare");
    let rows: Vec<(String, i64, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("collect");

    let mut payload_ok = 0usize;
    let mut header_ok = 0usize;
    let mut both_fail = 0usize;
    let mut samples: Vec<String> = Vec::new();

    for (name, offset, size) in &rows {
        let len = (*size).min(2 * 1024 * 1024) as usize; // cap read for speed
        file.seek(SeekFrom::Start(*offset as u64)).expect("seek");
        let mut buf = vec![0u8; len];
        file.read_exact(&mut buf).expect("read");

        let p = crate::assets::chunk::validate_tree(&buf, 0, crate::assets::chunk::ChunkMode::PayloadOnly, 0);
        let h = crate::assets::chunk::validate_tree(&buf, 0, crate::assets::chunk::ChunkMode::IncludeHeader, 0);
        if p.is_ok() {
            payload_ok += 1;
        }
        if h.is_ok() {
            header_ok += 1;
        }
        if p.is_err() && h.is_err() {
            both_fail += 1;
            if samples.len() < 8 {
                samples.push(format!("{name}: payload={:?} header={:?}", p.err(), h.err()));
            }
        }
    }

    eprintln!(
        "CONVENTION CORPUS: files={} payload_only_ok={} include_header_ok={} both_fail={}",
        rows.len(),
        payload_ok,
        header_ok,
        both_fail
    );
    for s in &samples {
        eprintln!("  FAIL {s}");
    }
}

/// Runtime validation against a real GTA SA installation. Ignored by default:
/// run with `cargo test runtime_scan_real -- --ignored --nocapture`.
/// The archive and IDE file are opened read-only; nothing is modified.
#[test]
#[ignore]
fn runtime_scan_real_gta_archive() {
    use std::time::Instant;

    let img_path = std::env::var("OBJECT_EXPLORER_REAL_IMG")
        .unwrap_or_else(|_| r"D:\GTA\GTA SAMP ORI\models\gta3.img".to_string());
    let ide_path = std::env::var("OBJECT_EXPLORER_REAL_IDE")
        .unwrap_or_else(|_| r"D:\GTA\GTA SAMP ORI\data\default.ide".to_string());
    let img_path = PathBuf::from(img_path);
    let ide_path = PathBuf::from(ide_path);

    if !img_path.exists() {
        eprintln!("SKIP: real IMG not found at {}", img_path.display());
        return;
    }

    let dir = temp_dir();
    let db_path = dir.join("runtime.sqlite3");
    let mut conn = Connection::open(&db_path).expect("open temp db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");

    let started = Instant::now();
    let summary = store::import_img(&mut conn, &img_path, &AtomicBool::new(false))
        .expect("import real img");
    let elapsed = started.elapsed();

    eprintln!(
        "REAL IMG: {} | status={} | entries_seen={} accepted={} skipped={} duplicates={} out_of_bounds={} | bytes={} | scan_ms={} | wall_ms={}",
        img_path.display(),
        summary.status,
        summary.entries_seen,
        summary.entries_accepted,
        summary.entries_skipped,
        summary.duplicates,
        summary.out_of_bounds,
        summary.bytes_total,
        summary.duration_ms,
        elapsed.as_millis()
    );

    // Memory footprint of this process after the scan.
    let pid = std::process::id();
    if let Ok(output) = std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            &format!(
                "$p=Get-Process -Id {pid}; 'peak_ws_bytes=' + $p.PeakWorkingSet64; 'ws_bytes=' + $p.WorkingSet64"
            ),
        ])
        .output()
    {
        eprintln!("MEMORY: {}", String::from_utf8_lossy(&output.stdout).trim());
    }

    // Sample a few real entries and probe their headers.
    let sample: Vec<(String, i64, i64)> = {
        let mut stmt = conn
            .prepare(
                "SELECT name, source_id, offset_bytes FROM img_entries
                 WHERE extension IN ('dff','txd','col') AND bounds_ok = 1
                 GROUP BY extension ORDER BY id LIMIT 6",
            )
            .expect("prepare sample");
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .expect("query sample")
            .collect::<Result<Vec<_>, _>>()
            .expect("collect");
        rows
    };
    for (name, source_id, offset) in &sample {
        let _ = source_id;
        let probe = img::probe_rw(&img_path, *offset as u64).expect("probe");
        eprintln!(
            "PROBE {name}: kind={} chunk=0x{:X?} size={:?} version=0x{:X?} col={:?}",
            probe.kind, probe.chunk_type, probe.chunk_size, probe.chunk_version, probe.col_version
        );
    }

    if ide_path.exists() {
        let ide_started = Instant::now();
        let ide_summary = store::import_ide(&mut conn, &ide_path, &AtomicBool::new(false))
            .expect("import real ide");
        eprintln!(
            "REAL IDE: {} | status={} | lines={} models={} invalid={} dup_ids={} | dff_linked={} txd_linked={} col_linked={} | ms={}",
            ide_path.display(),
            ide_summary.status,
            ide_summary.lines_total,
            ide_summary.models_imported,
            ide_summary.invalid_lines,
            ide_summary.duplicate_model_ids,
            ide_summary.dff_linked,
            ide_summary.txd_linked,
            ide_summary.col_linked,
            ide_started.elapsed().as_millis()
        );
    } else {
        eprintln!("SKIP IDE: not found at {}", ide_path.display());
    }

    let overview = query::overview(&conn).expect("overview");
    eprintln!(
        "OVERVIEW: img_entries={} oob={} dup={} ide_models={} dff={}/{} txd={}/{} col={}/{}",
        overview.img_entries,
        overview.img_entries_out_of_bounds,
        overview.img_duplicates,
        overview.ide_models,
        overview.dff_resolved,
        overview.dff_total,
        overview.txd_resolved,
        overview.txd_total,
        overview.col_resolved,
        overview.col_total
    );

    assert_eq!(summary.status, "completed");
    assert!(summary.entries_accepted > 1000, "real gta3.img has thousands of entries");

    drop(conn);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn probe_identifies_dff_txd_col_and_unknown() {
    let dir = temp_dir();
    let mut bytes = vec![0u8; 4096];

    // offset 0: DFF clump chunk (0x10, size, version 0x1803FFFF)
    bytes[0..4].copy_from_slice(&0x10u32.to_le_bytes());
    bytes[4..8].copy_from_slice(&0x2207u32.to_le_bytes());
    bytes[8..12].copy_from_slice(&0x1803_FFFFu32.to_le_bytes());

    // offset 1024: TXD chunk (0x16, ...)
    let t = 1024;
    bytes[t..t + 4].copy_from_slice(&0x16u32.to_le_bytes());
    bytes[t + 4..t + 8].copy_from_slice(&0x1B0D1Cu32.to_le_bytes());
    bytes[t + 8..t + 12].copy_from_slice(&0x1803_FFFFu32.to_le_bytes());

    // offset 2048: COL3 magic
    bytes[2048..2052].copy_from_slice(b"COL3");

    let path = write_temp(&dir, "probe.bin", &bytes);

    let dff = img::probe_rw(&path, 0).expect("probe dff");
    assert_eq!(dff.kind, "dff");
    assert_eq!(dff.chunk_type, Some(0x10));
    assert_eq!(dff.chunk_version, Some(0x1803_FFFF));

    let txd = img::probe_rw(&path, t as u64).expect("probe txd");
    assert_eq!(txd.kind, "txd");

    let col = img::probe_rw(&path, 2048).expect("probe col");
    assert_eq!(col.kind, "col");
    assert_eq!(col.col_version.as_deref(), Some("COL3"));

    let unknown = img::probe_rw(&path, 4096 + 10).expect("probe past end");
    assert_eq!(unknown.kind, "unknown");
}

// ------------------------------------------------- Cancel-safety (audit 1)
//
// Final-audit risk 1: a cancelled IMG rescan / IDE re-import must never
// destroy the previous completed index. These tests snapshot the active
// rows (entries, COL index, definitions, relations) before a cancelled
// re-run and require byte-identical rows afterwards.

fn dump_rows(conn: &Connection, sql: &str) -> Vec<String> {
    let mut stmt = conn.prepare(sql).expect("prepare dump");
    let cols = stmt.column_count();
    let rows = stmt
        .query_map([], |row| {
            let mut parts = Vec::new();
            for i in 0..cols {
                let value: rusqlite::types::Value = row.get(i)?;
                parts.push(format!("{value:?}"));
            }
            Ok(parts.join("|"))
        })
        .expect("dump query");
    rows.collect::<Result<Vec<_>, _>>().expect("dump rows")
}

fn active_index_snapshot(conn: &Connection) -> Vec<String> {
    let mut out = dump_rows(
        conn,
        "SELECT id, scan_id, source_id, index_no, name, name_lower, extension,
                offset_sector, size_sector, offset_bytes, size_bytes, bounds_ok, is_duplicate
         FROM img_entries ORDER BY id",
    );
    out.extend(dump_rows(
        conn,
        "SELECT id, img_entry_id, source_id, scan_id, col_entry_name, model_name,
                header_model_id, magic, body_status, offset_in_entry, size_bytes
         FROM col_models ORDER BY id",
    ));
    out.extend(dump_rows(
        conn,
        "SELECT id, scan_id, source_id, file_name, section, line_no, model_id,
                model_name, txd_name, draw_distance, flags, extra, is_duplicate,
                category, discovery_order
         FROM ide_models ORDER BY id",
    ));
    out.extend(dump_rows(
        conn,
        "SELECT id, ide_model_id, asset_kind, img_entry_id, img_entry_name,
                resolved, resolution, provenance, col_model_id
         FROM model_assets ORDER BY id",
    ));
    out
}

/// IMG with `count` entries: house.dff, house.txd, objs.col (COL3 header
/// for house/100 in its payload sector), then filler entries. Directory
/// may span several sectors; payloads start after it.
fn cancel_fixture_img(count: usize, filler_prefix: &str) -> Vec<u8> {
    let dir_sectors = ((8 + count * 32) as u64).div_ceil(2048);
    let total_sectors = dir_sectors + count as u64 + 1;
    let mut buf = vec![0u8; (total_sectors * 2048) as usize];
    buf[0..4].copy_from_slice(b"VER2");
    buf[4..8].copy_from_slice(&(count as u32).to_le_bytes());
    for i in 0..count {
        let name = match i {
            0 => "house.dff".to_string(),
            1 => "house.txd".to_string(),
            2 => "objs.col".to_string(),
            _ => format!("{filler_prefix}{i:04}.dff"),
        };
        let sector = dir_sectors + i as u64;
        let base = 8 + i * 32;
        buf[base..base + 4].copy_from_slice(&(sector as u32).to_le_bytes());
        buf[base + 4..base + 8].copy_from_slice(&1u32.to_le_bytes());
        buf[base + 8..base + 8 + name.len()].copy_from_slice(name.as_bytes());
        if i == 2 {
            // COL3 header for house/100 at the objs.col payload sector.
            let at = (sector * 2048) as usize;
            buf[at..at + 4].copy_from_slice(b"COL3");
            buf[at + 4..at + 8].copy_from_slice(&(0x78u32 - 8).to_le_bytes());
            buf[at + 8..at + 13].copy_from_slice(b"house");
            buf[at + 0x1e..at + 0x20].copy_from_slice(&100u16.to_le_bytes());
        }
    }
    buf
}

fn cancel_fixture_db() -> (PathBuf, PathBuf, Connection) {
    let dir = temp_dir();
    let img_path = write_temp(&dir, "gta3.img", &cancel_fixture_img(3000, "old"));
    let ide_path = write_temp(
        &dir,
        "default.ide",
        b"objs\n100, house, house, 50, 0\n100, house, house, 50, 0\n101, old0003, old0003, 50, 0\nend\n",
    );
    let mut conn = open_in_memory().expect("db");
    let img = store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("img");
    assert_eq!(img.status, "completed");
    assert_eq!(img.col_models_indexed, 1);
    let ide = store::import_ide(&mut conn, &ide_path, &AtomicBool::new(false)).expect("ide");
    assert_eq!(ide.status, "completed");
    assert_eq!(ide.models_imported, 3, "duplicate definition kept");
    (img_path, ide_path, conn)
}

#[test]
fn img_cancel_at_any_stage_keeps_previous_scan_intact() {
    // Early, mid-directory (after some blocks), and near completion.
    for cancel_at in [1usize, 1500, 2999] {
        let (img_path, _ide_path, mut conn) = cancel_fixture_db();
        let before = active_index_snapshot(&conn);
        // A different archive content at the same path: if any staged row
        // leaked, names would change from old#### to new####.
        std::fs::write(&img_path, cancel_fixture_img(3000, "new")).expect("rewrite img");

        let cancel = AtomicBool::new(false);
        let summary = store::import_img_hooked(&mut conn, &img_path, &cancel, &mut |staged| {
            if staged >= cancel_at {
                cancel.store(true, Ordering::SeqCst);
            }
        })
        .expect("cancelled rescan returns summary");
        assert_eq!(summary.status, "cancelled", "cancel_at={cancel_at}");
        assert_eq!(summary.entries_accepted, 0, "nothing stored on cancel");
        assert_eq!(
            active_index_snapshot(&conn),
            before,
            "entries + COL index + definitions + relations intact (cancel_at={cancel_at})"
        );
        // The cancelled run is recorded as cancelled, never completed,
        // and no partial entry carries its scan id.
        let (status, partial): (String, i64) = conn
            .query_row(
                "SELECT status, (SELECT COUNT(*) FROM img_entries WHERE scan_id = scan_runs.id)
                 FROM scan_runs WHERE id = ?1",
                [summary.scan_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(status, "cancelled");
        assert_eq!(partial, 0);
        // Resolver and COL index still resolve against the old scan.
        let ctx = crate::resolver::ResolverContext::load(&conn).expect("ctx");
        let decision = crate::resolver::resolve_entry(&conn, &ctx, "house.dff")
            .expect("resolve")
            .expect("house.dff still resolves");
        assert_eq!(decision.chosen.entry_name, "house.dff");
        let col_models: i64 = conn
            .query_row("SELECT COUNT(*) FROM col_models WHERE model_name = 'house'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(col_models, 1, "COL index not cascade-deleted");
    }
}

#[test]
fn img_cancel_before_start_keeps_previous_scan_intact() {
    let (img_path, _ide_path, mut conn) = cancel_fixture_db();
    let before = active_index_snapshot(&conn);
    let summary = store::import_img(&mut conn, &img_path, &AtomicBool::new(true)).expect("import");
    assert_eq!(summary.status, "cancelled");
    assert_eq!(active_index_snapshot(&conn), before);
}

#[test]
fn img_corrupt_or_truncated_rescan_keeps_previous_scan_intact() {
    let (img_path, _ide_path, mut conn) = cancel_fixture_db();
    let before = active_index_snapshot(&conn);

    // Corrupt header: hard error, old index intact, failed run recorded.
    std::fs::write(&img_path, b"NOT_AN_IMG_FILE_AT_ALL").expect("corrupt");
    assert!(store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).is_err());
    assert_eq!(active_index_snapshot(&conn), before);

    // Truncated directory (declared far beyond file size): partial
    // result must not replace the completed scan.
    let mut truncated = cancel_fixture_img(10, "new");
    truncated[4..8].copy_from_slice(&999_999u32.to_le_bytes());
    std::fs::write(&img_path, truncated).expect("truncate");
    let summary = store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("import");
    assert_eq!(summary.status, "failed");
    assert_eq!(summary.entries_accepted, 0);
    assert_eq!(active_index_snapshot(&conn), before);
}

#[test]
fn img_completed_rescan_replaces_previous_scan() {
    let (img_path, _ide_path, mut conn) = cancel_fixture_db();
    std::fs::write(&img_path, cancel_fixture_img(3000, "new")).expect("rewrite img");
    let summary = store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("rescan");
    assert_eq!(summary.status, "completed");
    assert_eq!(summary.entries_accepted, 3000);
    let (old_names, new_names, total, col_models): (i64, i64, i64, i64) = conn
        .query_row(
            "SELECT (SELECT COUNT(*) FROM img_entries WHERE name LIKE 'old%'),
                    (SELECT COUNT(*) FROM img_entries WHERE name LIKE 'new%'),
                    (SELECT COUNT(*) FROM img_entries),
                    (SELECT COUNT(*) FROM col_models)",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!(old_names, 0);
    assert_eq!(new_names, 2997);
    assert_eq!(total, 3000, "replaced, not duplicated");
    assert_eq!(col_models, 1, "COL index rebuilt for the new scan");
}

#[test]
fn ide_cancel_at_any_stage_keeps_previous_definitions_intact() {
    for cancel_at in [1usize, 15, 29] {
        let (_img_path, ide_path, mut conn) = cancel_fixture_db();
        let before = active_index_snapshot(&conn);
        // New content with different names/ids; any leaked staged row
        // would change the snapshot.
        let mut text = String::from("objs\n");
        for i in 0..30 {
            text.push_str(&format!("{}, new{i:04}, new{i:04}, 50, 0\n", 500 + i));
        }
        text.push_str("end\n");
        std::fs::write(&ide_path, text).expect("rewrite ide");

        let cancel = AtomicBool::new(false);
        let summary = store::import_ide_hooked(&mut conn, &ide_path, &cancel, &mut |staged| {
            if staged >= cancel_at {
                cancel.store(true, Ordering::SeqCst);
            }
        })
        .expect("cancelled re-import returns summary");
        assert_eq!(summary.status, "cancelled", "cancel_at={cancel_at}");
        assert_eq!(summary.models_imported, 0, "nothing stored on cancel");
        assert_eq!(
            active_index_snapshot(&conn),
            before,
            "winner + duplicate definitions, relations, provenance intact (cancel_at={cancel_at})"
        );
        let (status, partial): (String, i64) = conn
            .query_row(
                "SELECT status, (SELECT COUNT(*) FROM ide_models WHERE scan_id = scan_runs.id)
                 FROM scan_runs WHERE id = ?1",
                [summary.scan_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(status, "cancelled");
        assert_eq!(partial, 0, "no partial definition marked with cancelled run");
    }
}

#[test]
fn ide_completed_reimport_replaces_previous_definitions() {
    let (_img_path, ide_path, mut conn) = cancel_fixture_db();
    std::fs::write(
        &ide_path,
        b"objs\n200, house, house, 50, 0\n201, tree, tree, 50, 0\nend\n",
    )
    .expect("rewrite ide");
    let summary = store::import_ide(&mut conn, &ide_path, &AtomicBool::new(false)).expect("reimport");
    assert_eq!(summary.status, "completed");
    assert_eq!(summary.models_imported, 2);
    let names = dump_rows(&conn, "SELECT model_id, model_name FROM ide_models ORDER BY model_id");
    assert_eq!(names.len(), 2);
    assert!(names[0].contains("200") && names[0].contains("house"));
    assert!(names[1].contains("201") && names[1].contains("tree"));
    let assets: i64 = conn
        .query_row("SELECT COUNT(*) FROM model_assets", [], |r| r.get(0))
        .unwrap();
    assert_eq!(assets, 6, "relations rebuilt, not duplicated");
}
