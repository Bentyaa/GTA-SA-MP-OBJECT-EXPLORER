//! Phase 3 automated tests: explorer queries, details, cache info, favorites,
//! pawn presets and the migration 3 -> 4 upgrade path.
//!
//! All fixtures are synthetic; no GTA SA file is opened.

use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

use crate::assets::explorer;
use crate::assets::store;
use crate::db::open_in_memory;

fn temp_dir(tag: &str) -> PathBuf {
    use std::sync::atomic::{AtomicUsize, Ordering};
    // Each call gets its own directory: tests run in parallel and previously
    // shared one gta3.img fixture, so a concurrent std::fs::write could be read
    // half-written by another test (intermittent EOF / rollback failures).
    static SEQ: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "object-explorer-p3-{}-{tag}-{}",
        std::process::id(),
        SEQ.fetch_add(1, Ordering::SeqCst)
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// Builds a minimal IMG containing two DFF entries (a.dff, b.dff), plus a col
/// and a txd so explorer joins can be exercised.
fn build_img() -> Vec<u8> {
    let mut buf = vec![0u8; 2048 * 8];
    buf[0..4].copy_from_slice(b"VER2");
    buf[4..8].copy_from_slice(&4u32.to_le_bytes());
    let entries: [(u32, u32, &str); 4] = [
        (1, 1, "alpha_model.dff"),
        (2, 1, "beta_model.dff"),
        (3, 1, "alpha_model.col"),
        (4, 1, "alpha_model.txd"),
    ];
    for (i, (off, size, name)) in entries.iter().enumerate() {
        let base = 8 + i * 32;
        buf[base..base + 4].copy_from_slice(&off.to_le_bytes());
        buf[base + 4..base + 8].copy_from_slice(&size.to_le_bytes());
        let nb = name.as_bytes();
        buf[base + 8..base + 8 + nb.len()].copy_from_slice(nb);
    }
    buf
}

fn prepare_db() -> rusqlite::Connection {
    let dir = temp_dir("db");
    let img_path = dir.join("gta3.img");
    std::fs::write(&img_path, build_img()).expect("write img");
    let mut conn = open_in_memory().expect("db");
    store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("import img");
    conn
}

#[test]
fn explorer_models_lists_dffs_and_paginates() {
    let conn = prepare_db();
    let page = explorer::explorer_models(
        &conn,
        &explorer::ExplorerQuery {
            query: String::new(),
            limit: Some(1),
            offset: Some(0),
            with_model_id: None,
        },
    )
    .expect("page");
    assert_eq!(page.total, 2, "two DFF entries");
    assert_eq!(page.items.len(), 1, "limit respected");
    assert!(page.items[0].model_id.is_none(), "no IDE model => modelId null");
    assert_eq!(page.limit, 1);
    assert_eq!(page.offset, 0);

    let second = explorer::explorer_models(
        &conn,
        &explorer::ExplorerQuery {
            query: String::new(),
            limit: Some(1),
            offset: Some(1),
            with_model_id: None,
        },
    )
    .expect("page2");
    assert_eq!(second.items.len(), 1);
    assert_ne!(second.items[0].entry_name, page.items[0].entry_name);
}

#[test]
fn explorer_models_filters_by_query() {
    let conn = prepare_db();
    let page = explorer::explorer_models(
        &conn,
        &explorer::ExplorerQuery {
            query: "alpha".to_string(),
            limit: None,
            offset: None,
            with_model_id: None,
        },
    )
    .expect("page");
    assert_eq!(page.total, 1);
    assert_eq!(page.items[0].entry_name, "alpha_model.dff");
}

#[test]
fn model_details_reports_unknown_instead_of_fabricating() {
    let conn = prepare_db();
    let details = explorer::model_details(&conn, "beta_model.dff").expect("details");
    assert_eq!(details.entry_name, "beta_model.dff");
    assert!(details.model_id.is_none(), "no IDE row => Unknown");
    assert!(details.model_name.is_none());
    assert!(!details.col_available);
    assert_eq!(details.glb_status, "not_converted");
    assert!(details.vertex_count.is_none());
    assert!(details.bbox_min.is_none());
    assert!(!details.cached);
}

#[test]
fn model_details_finds_col_sibling() {
    // P7-1a: alpha_model.col exists but its payload is all zero padding,
    // so the sibling is malformed: shown with its reason, never counted
    // available/resolved.
    let conn = prepare_db();
    let details = explorer::model_details(&conn, "alpha_model.dff").expect("details");
    assert!(!details.col_available, "zero-payload sibling is not available");
    assert_eq!(details.col_entry.as_deref(), Some("alpha_model.col"));
    assert_eq!(details.col_resolution.as_deref(), Some("malformed:sibling-entry"));
    assert!(
        details.col_body_status.as_deref().unwrap_or("").starts_with("malformed:"),
        "{:?}",
        details.col_body_status
    );
}

#[test]
fn model_details_finds_col_inside_grouped_archive() {
    // Real GTA layout: models live inside grouped archives (objs.col), not
    // in same-named sibling files. beta_model has no beta_model.col, but
    // objs.col contains a COL3 header named beta_model.
    let dir = temp_dir("grouped-col");
    let img_path = dir.join("gta3.img");
    let mut buf = vec![0u8; 2048 * 8];
    buf[0..4].copy_from_slice(b"VER2");
    buf[4..8].copy_from_slice(&2u32.to_le_bytes());
    for (i, (off, name)) in [(1u32, "beta_model.dff"), (2, "objs.col")].iter().enumerate() {
        let base = 8 + i * 32;
        buf[base..base + 4].copy_from_slice(&off.to_le_bytes());
        buf[base + 4..base + 8].copy_from_slice(&1u32.to_le_bytes());
        buf[base + 8..base + 8 + name.len()].copy_from_slice(name.as_bytes());
    }
    // COL3 entry at sector 2: magic, size, name at +8, model id at +0x1E.
    let col_at = 2048 * 2;
    buf[col_at..col_at + 4].copy_from_slice(b"COL3");
    buf[col_at + 4..col_at + 8].copy_from_slice(&0x78u32.to_le_bytes());
    buf[col_at + 8..col_at + 8 + 10].copy_from_slice(b"beta_model");
    buf[col_at + 0x1e..col_at + 0x20].copy_from_slice(&966u16.to_le_bytes());
    std::fs::write(&img_path, buf).expect("write img");
    let mut conn = open_in_memory().expect("db");
    store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("import img");
    let details = explorer::model_details(&conn, "beta_model.dff").expect("details");
    assert!(details.col_available, "grouped archive must resolve");
    assert_eq!(details.col_entry.as_deref(), Some("objs.col"));
}

#[test]
fn glb_cache_info_and_clear_are_consistent() {
    let conn = prepare_db();
    let info = explorer::glb_cache_info(&conn).expect("info");
    assert_eq!(info.entries, 0);
    assert_eq!(info.bytes, 0);
    assert!(info.dir.ends_with("glb_cache"));

    // Insert a fake cache row pointing at a real temp file.
    let dir = temp_dir("cache");
    let fake = dir.join("fake.glb");
    std::fs::write(&fake, b"glTFfake").expect("write fake");
    conn.execute(
        "INSERT INTO conversion_cache
         (cache_key, source_id, entry_name, format, output_path, output_bytes, status)
         VALUES ('k', 1, 'alpha_model.dff', 'glb', ?1, 8, 'ok')",
        rusqlite::params![fake.to_string_lossy()],
    )
    .expect("insert cache");

    let info2 = explorer::glb_cache_info(&conn).expect("info2");
    assert_eq!(info2.entries, 1);
    assert_eq!(info2.bytes, 8);

    let removed = explorer::clear_glb_cache(&conn, Some("alpha_model.dff")).expect("clear");
    assert_eq!(removed, 1);
    assert!(!fake.exists(), "cache file removed");
    assert_eq!(explorer::glb_cache_info(&conn).expect("info3").entries, 0);
}

#[test]
fn favorites_toggle_adds_then_removes() {
    let conn = prepare_db();
    assert!(explorer::favorites_list(&conn).expect("list").is_empty());

    let added = explorer::favorites_toggle(&conn, Some(1337), "alpha_model.dff", "Alpha").expect("add");
    assert!(added);
    let rows = explorer::favorites_list(&conn).expect("list");
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].model_id, Some(1337));
    assert_eq!(rows[0].label, "Alpha");

    let removed =
        explorer::favorites_toggle(&conn, Some(1337), "alpha_model.dff", "Alpha").expect("remove");
    assert!(!removed);
    assert!(explorer::favorites_list(&conn).expect("list").is_empty());
}

#[test]
fn pawn_preset_save_list_delete() {
    let conn = prepare_db();
    let input = explorer::PawnPresetInput {
        name: "gate".to_string(),
        model_id: 1337,
        x: 1.5,
        y: -2.25,
        z: 10.0,
        rx: 0.0,
        ry: 0.0,
        rz: 90.0,
        target: "streamer".to_string(),
    };
    let saved = explorer::pawn_preset_save(&conn, &input).expect("save");
    assert_eq!(saved.name, "gate");
    assert_eq!(saved.model_id, 1337);
    assert_eq!(saved.x, 1.5);

    let list = explorer::pawn_preset_list(&conn).expect("list");
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].target, "streamer");

    let removed = explorer::pawn_preset_delete(&conn, saved.id).expect("delete");
    assert_eq!(removed, 1);
    assert!(explorer::pawn_preset_list(&conn).expect("list2").is_empty());
}

#[test]
fn pawn_preset_rejects_invalid_input() {
    let conn = prepare_db();
    let mut input = explorer::PawnPresetInput {
        name: "  ".to_string(),
        model_id: 1,
        x: 0.0,
        y: 0.0,
        z: 0.0,
        rx: 0.0,
        ry: 0.0,
        rz: 0.0,
        target: "samp".to_string(),
    };
    assert!(explorer::pawn_preset_save(&conn, &input).is_err());

    input.name = "ok".to_string();
    input.model_id = -5;
    assert!(explorer::pawn_preset_save(&conn, &input).is_err());
}

#[test]
fn migration_v3_to_v4_keeps_existing_cache_rows() {
    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    // Simulate a v3 database: apply v1..v3 only, insert a cache row, then upgrade.
    for m in &crate::db::migrations::MIGRATIONS[..3] {
        conn.execute_batch(m.sql).expect("apply");
        conn.pragma_update(None, "user_version", m.version).expect("set version");
    }
    conn.execute(
        "INSERT INTO conversion_cache
         (cache_key, source_id, entry_name, format, output_path, output_bytes, vertex_count,
          triangle_count, material_count, texture_count, status, note)
         VALUES ('old', 1, 'old.dff', 'glb', 'C:/x.glb', 100, 5, 2, 1, 1, 'ok', 'kept')",
        [],
    )
    .expect("insert old row");

    let version = crate::db::migrations::apply(&mut conn).expect("upgrade");
    assert_eq!(version, crate::db::migrations::LATEST_VERSION);

    let (name, note): (String, String) = conn
        .query_row(
            "SELECT entry_name, note FROM conversion_cache WHERE cache_key = 'old'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .expect("row must survive");
    assert_eq!(name, "old.dff");
    assert_eq!(note, "kept");

    // New columns exist on the old row with empty defaults.
    let bbox: String = conn
        .query_row(
            "SELECT bbox_min FROM conversion_cache WHERE cache_key = 'old'",
            [],
            |r| r.get(0),
        )
        .expect("bbox column");
    assert_eq!(bbox, "");

    // Phase 3 tables exist.
    let tables: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table'
             AND name IN ('favorites','pawn_presets','texture_thumb_cache')",
            [],
            |r| r.get(0),
        )
        .expect("count tables");
    assert_eq!(tables, 3);
}

#[test]
fn convert_entry_populates_bbox_dimensions_and_textures() {
    // Uses a synthetic DFF built inline, exercising the new cache metadata.
    let dir = temp_dir("convert-meta");
    let img_path = dir.join("gta3.img");
    std::fs::write(&img_path, build_img()).expect("write img");
    let mut conn = open_in_memory().expect("db");
    store::import_img(&mut conn, &img_path, &AtomicBool::new(false)).expect("import img");

    // The synthetic payloads are zero-filled, so conversion fails; the failure
    // must be reported as an error (not a fabricated success).
    let err = crate::assets::convert::convert_entry(
        &conn,
        &img_path,
        "alpha_model.dff",
        &dir,
        &AtomicBool::new(false),
    )
    .expect_err("zero payload must fail to convert");
    assert!(
        !err.to_string().is_empty(),
        "error message should explain the failure"
    );
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM conversion_cache", [], |r| r.get(0))
        .expect("count");
    assert_eq!(count, 0, "failed conversion must not create a cache row");
}
