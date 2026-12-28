//! P7-1b regression tests: TXD content fallback, explorer read paths,
//! and the GLB cache all follow the resolver winner.
//!
//! Fixture: two archives hold the six known Phase 6 conflict names
//! (`barrier.txd`, `changeme.txd`, `kbmiscfrn1.txd`, `lawest1.txd`,
//! `coach.dff`, `coach.txd`) with different bytes. `gta.dat` declares
//! `zzz_winner.img` first, so it is the resolver winner even though
//! its path sorts last and the loser was imported first. Winner TXD
//! pixels decode to RGBA [30, 20, 10, 255], loser pixels to
//! [50, 100, 200, 255]; winner `coach.dff` spans x=1, loser x=9.
//! All fixtures are synthetic; no GTA SA file is opened.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use crate::assets::{convert, explorer, store, txd};
use crate::db::open_in_memory;

const WINNER_RGBA: [u8; 4] = [30, 20, 10, 255];
const LOSER_RGBA: [u8; 4] = [50, 100, 200, 255];
const SIX: [&str; 6] = [
    "barrier.txd",
    "changeme.txd",
    "kbmiscfrn1.txd",
    "lawest1.txd",
    "coach.dff",
    "coach.txd",
];

fn temp_dir(tag: &str) -> PathBuf {
    static SEQ: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "object-explorer-p7-1b-{}-{tag}-{}",
        std::process::id(),
        SEQ.fetch_add(1, Ordering::SeqCst)
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn chunk(kind: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + payload.len());
    out.extend_from_slice(&kind.to_le_bytes());
    out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    out.extend_from_slice(&0x1803_FFFFu32.to_le_bytes());
    out.extend_from_slice(payload);
    out
}

fn le32(v: u32) -> [u8; 4] {
    v.to_le_bytes()
}

fn lef(v: f32) -> [u8; 4] {
    v.to_le_bytes()
}

/// Minimal valid DFF (1 geometry, 1 triangle, 1 textured material),
/// with the second vertex at x=`x_marker` so winner/loser geometry is
/// distinguishable by bounding box.
fn build_dff(texture_name: &str, x_marker: f32) -> Vec<u8> {
    let mut g = Vec::new();
    g.extend_from_slice(&0x0037u16.to_le_bytes());
    g.extend_from_slice(&1u16.to_le_bytes());
    g.extend_from_slice(&le32(1));
    g.extend_from_slice(&le32(3));
    g.extend_from_slice(&le32(1));
    for i in 0..3 {
        g.extend_from_slice(&lef(i as f32 * 0.5));
        g.extend_from_slice(&lef(1.0 - i as f32 * 0.5));
    }
    g.extend_from_slice(&0u16.to_le_bytes());
    g.extend_from_slice(&1u16.to_le_bytes());
    g.extend_from_slice(&0u16.to_le_bytes());
    g.extend_from_slice(&2u16.to_le_bytes());
    g.extend_from_slice(&lef(0.0));
    g.extend_from_slice(&lef(0.0));
    g.extend_from_slice(&lef(0.0));
    g.extend_from_slice(&lef(1.0));
    g.extend_from_slice(&le32(1));
    g.extend_from_slice(&le32(1));
    for p in [[0.0f32, 0.0, 0.0], [x_marker, 0.0, 0.0], [0.0, 1.0, 0.0]] {
        for v in p {
            g.extend_from_slice(&lef(v));
        }
    }
    for _ in 0..3 {
        for v in [0.0f32, 0.0, 1.0] {
            g.extend_from_slice(&lef(v));
        }
    }

    let mut mat_struct = Vec::new();
    mat_struct.extend_from_slice(&le32(0));
    mat_struct.extend_from_slice(&[255, 255, 255, 255]);
    mat_struct.extend_from_slice(&le32(0));
    mat_struct.extend_from_slice(&le32(1));
    mat_struct.extend_from_slice(&lef(0.5));
    mat_struct.extend_from_slice(&lef(1.0));
    mat_struct.extend_from_slice(&lef(1.0));
    let mat = {
        let mut inner = chunk(0x01, &mat_struct);
        let tex_name = format!("{texture_name}\0");
        let tex = chunk(0x02, tex_name.as_bytes());
        let texture = chunk(
            0x06,
            &chunk(0x01, &[1, 0, 0, 0])
                .into_iter()
                .chain(tex)
                .collect::<Vec<_>>(),
        );
        inner.extend_from_slice(&texture);
        chunk(0x07, &inner)
    };
    let material_list = chunk(0x08, &mat);
    let geom_payload = {
        let mut v = chunk(0x01, &g);
        v.extend_from_slice(&material_list);
        v
    };
    let geometry = chunk(0x0F, &geom_payload);
    let mut gl = chunk(0x01, &le32(1));
    gl.extend_from_slice(&geometry);
    let geometry_list = chunk(0x1A, &gl);

    let mut fl_struct = Vec::new();
    fl_struct.extend_from_slice(&le32(1));
    for row in [[1.0f32, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]] {
        for v in row {
            fl_struct.extend_from_slice(&lef(v));
        }
    }
    for v in [0.0f32, 0.0, 0.0] {
        fl_struct.extend_from_slice(&lef(v));
    }
    fl_struct.extend_from_slice(&le32(0xFFFF_FFFF));
    fl_struct.extend_from_slice(&le32(0));
    let mut fl = chunk(0x01, &fl_struct);
    fl.extend_from_slice(&chunk(0x03, b"root\0"));
    let frame_list = chunk(0x0E, &fl);

    let atom_struct = {
        let mut v = Vec::new();
        v.extend_from_slice(&le32(0));
        v.extend_from_slice(&le32(0));
        v.extend_from_slice(&le32(4));
        v.extend_from_slice(&le32(0));
        v
    };
    let atomic = chunk(0x14, &chunk(0x01, &atom_struct));

    let mut root = Vec::new();
    root.extend_from_slice(&chunk(0x01, &le32(0).repeat(3)));
    root.extend_from_slice(&frame_list);
    root.extend_from_slice(&geometry_list);
    root.extend_from_slice(&atomic);
    chunk(0x10, &root)
}

/// Minimal valid TXD: one 2x2 32-bit BGRA raster of a solid colour.
fn build_txd(raster_name: &str, bgra: [u8; 4]) -> Vec<u8> {
    let mut raster_struct = Vec::new();
    raster_struct.extend_from_slice(&le32(9));
    raster_struct.extend_from_slice(&le32(0x1101));
    let mut name = [0u8; 32];
    name[..raster_name.len()].copy_from_slice(raster_name.as_bytes());
    raster_struct.extend_from_slice(&name);
    raster_struct.extend_from_slice(&[0u8; 32]);
    raster_struct.extend_from_slice(&le32(0x600));
    raster_struct.extend_from_slice(&le32(0x15));
    raster_struct.extend_from_slice(&2u16.to_le_bytes());
    raster_struct.extend_from_slice(&2u16.to_le_bytes());
    raster_struct.push(32);
    raster_struct.push(1);
    raster_struct.push(4);
    raster_struct.push(0);
    let pixels: Vec<u8> = bgra.repeat(4);
    raster_struct.extend_from_slice(&(pixels.len() as u32).to_le_bytes());
    raster_struct.extend_from_slice(&pixels);

    let mut inner = Vec::new();
    inner.extend_from_slice(&chunk(0x01, &[1, 0, 0, 0]));
    let tex_name = format!("{raster_name}\0");
    inner.extend_from_slice(&chunk(0x02, tex_name.as_bytes()));
    inner.extend_from_slice(&chunk(0x01, &raster_struct));
    let native = chunk(0x15, &inner);
    let mut root = chunk(0x01, &[1u8, 0, 0, 0]);
    root.extend_from_slice(&native);
    chunk(0x16, &root)
}

fn winner_txd(raster: &str) -> Vec<u8> {
    build_txd(raster, [10, 20, 30, 255]) // BGRA -> RGBA WINNER_RGBA
}

fn loser_txd(raster: &str) -> Vec<u8> {
    build_txd(raster, [200, 100, 50, 255]) // BGRA -> RGBA LOSER_RGBA
}

/// Writes a VER2 IMG with one 2048-byte sector per entry; returns the
/// sector-padded payload per entry name (what a payload read returns).
fn write_img(path: &Path, entries: &[(&str, Vec<u8>)]) -> HashMap<String, Vec<u8>> {
    let mut buf = vec![0u8; 2048 * (entries.len() + 1)];
    buf[0..4].copy_from_slice(b"VER2");
    buf[4..8].copy_from_slice(&(entries.len() as u32).to_le_bytes());
    let mut padded = HashMap::new();
    for (i, (name, payload)) in entries.iter().enumerate() {
        assert!(payload.len() <= 2048, "{name} payload fits one sector");
        let base = 8 + i * 32;
        buf[base..base + 4].copy_from_slice(&((i + 1) as u32).to_le_bytes());
        buf[base + 4..base + 8].copy_from_slice(&1u32.to_le_bytes());
        buf[base + 8..base + 8 + name.len()].copy_from_slice(name.as_bytes());
        let at = 2048 * (i + 1);
        buf[at..at + payload.len()].copy_from_slice(payload);
        let mut sector = vec![0u8; 2048];
        sector[..payload.len()].copy_from_slice(payload);
        padded.insert(name.to_string(), sector);
    }
    std::fs::write(path, buf).expect("write img");
    padded
}

struct Fixture {
    root: PathBuf,
    winner_img: PathBuf,
    loser_img: PathBuf,
    out_dir: PathBuf,
    winner_payloads: HashMap<String, Vec<u8>>,
    loser_payloads: HashMap<String, Vec<u8>>,
    conn: rusqlite::Connection,
}

fn conflict_fixture(tag: &str) -> Fixture {
    let root = temp_dir(tag);
    std::fs::create_dir_all(root.join("data")).unwrap();
    std::fs::create_dir_all(root.join("models")).unwrap();
    std::fs::write(
        root.join("data/gta.dat"),
        "IMG MODELS\\ZZZ_WINNER.IMG\nIMG MODELS\\AAA_LOSER.IMG\n",
    )
    .unwrap();

    let winner_entries: Vec<(&str, Vec<u8>)> = vec![
        ("barrier.txd", winner_txd("barriertex")),
        ("changeme.txd", winner_txd("changetex")),
        ("kbmiscfrn1.txd", winner_txd("kbtex")),
        ("lawest1.txd", winner_txd("lawesttex")),
        ("coach.dff", build_dff("coachtex", 1.0)),
        ("coach.txd", winner_txd("coachtex")),
        ("use_barrier.dff", build_dff("barriertex", 1.0)),
        ("use_changeme.dff", build_dff("changetex", 1.0)),
        ("use_kbmiscfrn1.dff", build_dff("kbtex", 1.0)),
        ("use_lawest1.dff", build_dff("lawesttex", 1.0)),
        ("coach2.dff", build_dff("barriertex", 1.0)),
    ];
    let loser_entries: Vec<(&str, Vec<u8>)> = vec![
        ("barrier.txd", loser_txd("barriertex")),
        ("changeme.txd", loser_txd("changetex")),
        ("kbmiscfrn1.txd", loser_txd("kbtex")),
        ("lawest1.txd", loser_txd("lawesttex")),
        ("coach.dff", build_dff("coachtex", 9.0)),
        ("coach.txd", loser_txd("coachtex")),
    ];
    let winner_img = root.join("models/zzz_winner.img");
    let loser_img = root.join("models/aaa_loser.img");
    let winner_payloads = write_img(&winner_img, &winner_entries);
    let loser_payloads = write_img(&loser_img, &loser_entries);

    let mut conn = open_in_memory().expect("db");
    let cancel = AtomicBool::new(false);
    // Loser imported first: import/scan order must not decide.
    store::import_img(&mut conn, &loser_img, &cancel).expect("import loser");
    store::import_img(&mut conn, &winner_img, &cancel).expect("import winner");
    crate::ide_catalog::discover(&conn, &root.join("data/gta.dat")).expect("discover");

    let out_dir = root.join("glb_cache");
    Fixture {
        root,
        winner_img,
        loser_img,
        out_dir,
        winner_payloads,
        loser_payloads,
        conn,
    }
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

fn base64_decode(text: &str) -> Vec<u8> {
    let mut vals = Vec::new();
    for c in text.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            _ => continue,
        };
        vals.push(v);
    }
    let mut out = Vec::new();
    for group in vals.chunks(4) {
        let n = group.iter().fold(0u32, |acc, v| (acc << 6) | *v as u32) << (6 * (4 - group.len()));
        out.push((n >> 16) as u8);
        if group.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if group.len() > 3 {
            out.push(n as u8);
        }
    }
    out
}

fn convert_coach(fx: &Fixture) -> convert::ConvertResult {
    convert::convert_entry(
        &fx.conn,
        &fx.winner_img,
        "coach.dff",
        &fx.out_dir,
        &AtomicBool::new(false),
    )
    .expect("convert coach")
}

#[test]
fn sha256_matches_standard_vectors() {
    assert_eq!(
        convert::sha256_hex(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        convert::sha256_hex(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(
        convert::sha256_hex(&vec![b'a'; 1_000_000]),
        "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"
    );
}

#[test]
fn six_conflict_names_read_winner_bytes_on_every_path() {
    let fx = conflict_fixture("six");
    let ctx = crate::resolver::ResolverContext::load(&fx.conn).unwrap();

    for name in SIX {
        let decision = crate::resolver::resolve_entry(&fx.conn, &ctx, name)
            .unwrap()
            .unwrap_or_else(|| panic!("{name} resolves"));
        assert_eq!(decision.chosen.archive_label, "zzz_winner.img", "{name}");
        assert_eq!(decision.losers.len(), 1, "{name} loser kept");
        assert_eq!(decision.losers[0].archive_label, "aaa_loser.img", "{name}");

        let bytes = convert::read_at_entry(&fx.conn, name).unwrap();
        assert_eq!(bytes, fx.winner_payloads[name], "{name} winner bytes");
        assert_ne!(bytes, fx.loser_payloads[name], "{name} not loser bytes");
    }

    // TXD read paths: texture browser + thumbnail decode winner pixels.
    for (txd_name, raster) in [
        ("barrier.txd", "barriertex"),
        ("changeme.txd", "changetex"),
        ("kbmiscfrn1.txd", "kbtex"),
        ("lawest1.txd", "lawesttex"),
        ("coach.txd", "coachtex"),
    ] {
        let page = explorer::glb_texture_info(&fx.conn, txd_name, "", None, None).unwrap();
        assert_eq!(page.total, 1, "{txd_name}");
        assert_eq!(page.items[0].name, raster, "{txd_name}");

        // A legacy pre-P7-1b thumbnail row must not be served.
        fx.conn
            .execute(
                "INSERT OR REPLACE INTO texture_thumb_cache (texture_key, png_b64, width, height)
                 VALUES (?1, 'bGVnYWN5', 2, 2)",
                rusqlite::params![format!("{txd_name}|{raster}")],
            )
            .unwrap();
        let thumb = explorer::texture_thumbnail(&fx.conn, txd_name, raster).unwrap();
        let png = base64_decode(thumb.strip_prefix("data:image/png;base64,").unwrap());
        assert!(contains(&png, &WINNER_RGBA), "{txd_name} winner pixel");
        assert!(!contains(&png, &LOSER_RGBA), "{txd_name} not loser pixel");
        let legacy_kept: i64 = fx
            .conn
            .query_row(
                "SELECT COUNT(*) FROM texture_thumb_cache WHERE texture_key = ?1",
                rusqlite::params![format!("{txd_name}|{raster}")],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(
            legacy_kept, 1,
            "{txd_name} legacy thumb orphaned, not deleted"
        );
    }

    // Explorer list + details name the winner archives.
    let page = explorer::explorer_models(
        &fx.conn,
        &explorer::ExplorerQuery {
            query: "coach".into(),
            limit: None,
            offset: None,
            with_model_id: None,
            ..Default::default()
        },
    )
    .unwrap();
    let coach = page
        .items
        .iter()
        .find(|i| i.entry_name == "coach.dff")
        .expect("coach listed");
    assert!(!coach.glb_cached, "no cache yet");
    let details = explorer::model_details(&fx.conn, "coach.dff").unwrap();
    assert_eq!(details.dff_archive_label.as_deref(), Some("zzz_winner.img"));
    assert_eq!(details.txd_archive_label.as_deref(), Some("zzz_winner.img"));
    assert_eq!(details.txd_resolution.as_deref(), Some("basename"));
    assert_eq!(details.glb_status, "not_converted");
    assert!(!details.cached);
}

#[test]
fn content_fallback_scans_only_winner_txds() {
    let fx = conflict_fixture("content");
    let ctx = crate::resolver::ResolverContext::load(&fx.conn).unwrap();

    for (dff_name, txd_name, raster) in [
        ("use_barrier.dff", "barrier.txd", "barriertex"),
        ("use_changeme.dff", "changeme.txd", "changetex"),
        ("use_kbmiscfrn1.dff", "kbmiscfrn1.txd", "kbtex"),
        ("use_lawest1.dff", "lawest1.txd", "lawesttex"),
    ] {
        // Direct content search: winner candidate + winner bytes.
        let (candidate, bytes, dict) =
            convert::find_txd_by_content(&fx.conn, &ctx, &[raster.to_string()])
                .unwrap()
                .unwrap_or_else(|| panic!("{raster} found by content"));
        assert_eq!(candidate.entry_name, txd_name);
        assert_eq!(candidate.archive_label, "zzz_winner.img", "{txd_name}");
        assert_eq!(bytes, fx.winner_payloads[txd_name], "{txd_name} bytes");
        let tex = &dict.textures[0];
        let r = &tex.rasters[0];
        let rgba = txd::decode_rgba8(r, &bytes[r.pixels_offset..r.pixels_offset + r.pixels_len])
            .unwrap()
            .unwrap();
        assert_eq!(&rgba[0..4], &WINNER_RGBA, "{txd_name} winner pixel");

        // Explorer resolution records the content tier + winner archive.
        assert_eq!(
            explorer::resolve_txd_entry_name(&fx.conn, dff_name)
                .unwrap()
                .as_deref(),
            Some(txd_name)
        );
        let details = explorer::model_details(&fx.conn, dff_name).unwrap();
        assert_eq!(
            details.txd_resolution.as_deref(),
            Some("content"),
            "{dff_name}"
        );
        assert_eq!(
            details.txd_archive_label.as_deref(),
            Some("zzz_winner.img"),
            "{dff_name}"
        );

        // Conversion embeds winner pixels, never loser pixels.
        let result = convert::convert_entry(
            &fx.conn,
            &fx.winner_img,
            dff_name,
            &fx.out_dir,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(result.texture_status, "decoded", "{dff_name}");
        assert_eq!(result.texture_names, vec![raster.to_string()], "{dff_name}");
        let glb = std::fs::read(&result.glb_path).unwrap();
        assert!(contains(&glb, &WINNER_RGBA), "{dff_name} GLB winner pixel");
        assert!(
            !contains(&glb, &LOSER_RGBA),
            "{dff_name} GLB not loser pixel"
        );
    }
}

#[test]
fn ide_tier_txd_also_follows_winner() {
    let mut fx = conflict_fixture("ide-tier");
    let ide_path = fx.root.join("coach2.ide");
    std::fs::write(&ide_path, "objs\n500, coach2, barrier, 100, 0\nend\n").unwrap();
    store::import_ide(&mut fx.conn, &ide_path, &AtomicBool::new(false)).unwrap();

    let details = explorer::model_details(&fx.conn, "coach2.dff").unwrap();
    assert_eq!(details.txd_resolution.as_deref(), Some("ide"));
    assert_eq!(details.txd_archive_label.as_deref(), Some("zzz_winner.img"));

    let result = convert::convert_entry(
        &fx.conn,
        &fx.winner_img,
        "coach2.dff",
        &fx.out_dir,
        &AtomicBool::new(false),
    )
    .unwrap();
    assert_eq!(result.texture_status, "decoded");
    let glb = std::fs::read(&result.glb_path).unwrap();
    assert!(contains(&glb, &WINNER_RGBA));
    assert!(!contains(&glb, &LOSER_RGBA));
}

#[test]
fn glb_cache_key_filename_and_read_follow_winner_not_newest_or_legacy() {
    let fx = conflict_fixture("cache");
    std::fs::create_dir_all(&fx.out_dir).unwrap();

    // Legacy pre-P7-1b row + plain `<entry>.glb` file with loser bytes.
    let legacy_path = fx.out_dir.join("coach.dff.glb");
    let legacy_bytes = b"glTFlegacy-loser-bytes".to_vec();
    std::fs::write(&legacy_path, &legacy_bytes).unwrap();
    fx.conn
        .execute(
            "INSERT INTO conversion_cache
             (cache_key, source_id, entry_name, format, output_path, output_bytes, status)
             VALUES (?1, 1, 'coach.dff', 'glb', ?2, ?3, 'ok')",
            rusqlite::params![
                format!("{}|coach.dff|2048", fx.loser_img.to_string_lossy()),
                legacy_path.to_string_lossy(),
                legacy_bytes.len() as i64
            ],
        )
        .unwrap();

    // Legacy is stale: not read, not shown cached, not deleted.
    let err = convert::read_winner_glb(&fx.conn, "coach.dff").unwrap_err();
    assert!(err.contains("basi"), "{err}");
    let details = explorer::model_details(&fx.conn, "coach.dff").unwrap();
    assert_eq!(details.glb_status, "stale_cache");
    assert!(!details.cached);
    assert!(legacy_path.exists(), "legacy file untouched");
    let info = explorer::glb_cache_info(&fx.conn).unwrap();
    assert_eq!(info.legacy_entries, 1);
    assert_eq!(info.legacy_bytes, legacy_bytes.len() as i64);

    // Convert, deliberately passing the loser archive: winner bytes win.
    let result = convert::convert_entry(
        &fx.conn,
        &fx.loser_img,
        "coach.dff",
        &fx.out_dir,
        &AtomicBool::new(false),
    )
    .unwrap();
    assert!(!result.cached);
    assert_eq!(result.dimensions, [1.0, 1.0, 0.0], "winner geometry");
    let file_name = Path::new(&result.glb_path)
        .file_name()
        .unwrap()
        .to_string_lossy()
        .to_string();
    assert_ne!(file_name, "coach.dff.glb", "not the legacy plain name");
    assert!(
        file_name.starts_with("coach.dff.") && file_name.ends_with(".glb"),
        "{file_name}"
    );
    let hash_part = file_name
        .strip_prefix("coach.dff.")
        .and_then(|s| s.strip_suffix(".glb"))
        .unwrap();
    assert_eq!(hash_part.len(), 32, "key hash in file name: {file_name}");
    assert!(hash_part.chars().all(|c| c.is_ascii_hexdigit()));
    let glb = std::fs::read(&result.glb_path).unwrap();
    assert!(contains(&glb, &WINNER_RGBA));
    assert!(!contains(&glb, &LOSER_RGBA));
    assert!(legacy_path.exists(), "conversion does not delete legacy");
    assert_eq!(
        std::fs::read(&legacy_path).unwrap(),
        legacy_bytes,
        "legacy file not overwritten"
    );

    // Cache key carries winner identities + both content hashes.
    let (key, img_entry_id): (String, Option<i64>) = fx
        .conn
        .query_row(
            "SELECT cache_key, img_entry_id FROM conversion_cache
             WHERE cache_key LIKE 'p7-1b-v1|%' AND entry_name = 'coach.dff'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert!(key.contains("dff:coach.dff"), "{key}");
    assert!(key.contains("zzz_winner.img"), "{key}");
    assert!(key.contains("txd:coach.txd"), "{key}");
    assert!(key.contains("sha:"), "{key}");
    assert!(key.contains("txdsha:"), "{key}");
    assert!(img_entry_id.is_some(), "winner entry id recorded");

    // Second conversion is an exact cache hit; read returns its bytes.
    let again = convert_coach(&fx);
    assert!(again.cached);
    assert_eq!(again.glb_path, result.glb_path);
    assert_eq!(
        convert::read_winner_glb(&fx.conn, "coach.dff").unwrap(),
        glb
    );
    let details = explorer::model_details(&fx.conn, "coach.dff").unwrap();
    assert_eq!(details.glb_status, "ok");
    assert!(details.cached);
    assert_eq!(details.glb_path, result.glb_path);

    // A newer row for the loser identity must not become the read:
    // selection is by current winner, never by recency.
    let loser_glb_path = fx.out_dir.join("coach.dff.loserfake.glb");
    let loser_glb = b"glTFnewest-loser-row".to_vec();
    std::fs::write(&loser_glb_path, &loser_glb).unwrap();
    fx.conn
        .execute(
            "INSERT INTO conversion_cache
             (cache_key, source_id, entry_name, format, output_path, output_bytes, status)
             VALUES (?1, 1, 'coach.dff', 'glb', ?2, ?3, 'ok')",
            rusqlite::params![
                "p7-1b-v1|dff:coach.dff|archive:/x/aaa_loser.img|off:10240|size:2048|\
                 sha:0000|txd:coach.txd|txdarchive:/x/aaa_loser.img|txdoff:12288|\
                 txdsize:2048|txdsha:0000",
                loser_glb_path.to_string_lossy(),
                loser_glb.len() as i64
            ],
        )
        .unwrap();
    assert_eq!(
        convert::read_winner_glb(&fx.conn, "coach.dff").unwrap(),
        glb,
        "newest loser row ignored"
    );

    // Explicit clear is the only deletion path; it removes every row
    // of the name (winner + legacy + loser) and their files.
    let removed = explorer::clear_glb_cache(&fx.conn, Some("coach.dff")).unwrap();
    assert_eq!(removed, 3);
    assert!(!legacy_path.exists());
    assert!(!Path::new(&result.glb_path).exists());
    assert!(!loser_glb_path.exists());
    assert_eq!(explorer::glb_cache_info(&fx.conn).unwrap().entries, 0);
}

#[test]
fn winner_flip_makes_old_cache_stale_and_reconversion_does_not_overwrite() {
    let fx = conflict_fixture("flip");
    let winner_result = convert_coach(&fx);
    let winner_glb = std::fs::read(&winner_result.glb_path).unwrap();

    // Flip discovery order: the loser archive becomes the winner.
    std::fs::write(
        fx.root.join("data/gta.dat"),
        "IMG MODELS\\AAA_LOSER.IMG\nIMG MODELS\\ZZZ_WINNER.IMG\n",
    )
    .unwrap();
    crate::ide_catalog::discover(&fx.conn, &fx.root.join("data/gta.dat")).unwrap();

    let err = convert::read_winner_glb(&fx.conn, "coach.dff").unwrap_err();
    assert!(err.contains("basi"), "{err}");
    let details = explorer::model_details(&fx.conn, "coach.dff").unwrap();
    assert_eq!(details.dff_archive_label.as_deref(), Some("aaa_loser.img"));
    assert_eq!(details.glb_status, "stale_cache");
    assert!(!details.cached);
    let page = explorer::explorer_models(
        &fx.conn,
        &explorer::ExplorerQuery {
            query: "coach".into(),
            limit: None,
            offset: None,
            with_model_id: None,
            ..Default::default()
        },
    )
    .unwrap();
    let coach = page
        .items
        .iter()
        .find(|i| i.entry_name == "coach.dff")
        .unwrap();
    assert!(
        !coach.glb_cached,
        "old winner cache does not badge new winner"
    );

    let loser_result = convert_coach(&fx);
    assert!(!loser_result.cached);
    assert_eq!(
        loser_result.dimensions,
        [9.0, 1.0, 0.0],
        "new winner geometry"
    );
    assert_ne!(loser_result.glb_path, winner_result.glb_path);
    let loser_glb = std::fs::read(&loser_result.glb_path).unwrap();
    assert!(contains(&loser_glb, &LOSER_RGBA));
    assert_eq!(
        std::fs::read(&winner_result.glb_path).unwrap(),
        winner_glb,
        "previous winner file not overwritten or deleted"
    );
    assert_eq!(
        convert::read_winner_glb(&fx.conn, "coach.dff").unwrap(),
        loser_glb
    );

    // Flip back: the original winner cache is exact again.
    std::fs::write(
        fx.root.join("data/gta.dat"),
        "IMG MODELS\\ZZZ_WINNER.IMG\nIMG MODELS\\AAA_LOSER.IMG\n",
    )
    .unwrap();
    crate::ide_catalog::discover(&fx.conn, &fx.root.join("data/gta.dat")).unwrap();
    assert_eq!(
        convert::read_winner_glb(&fx.conn, "coach.dff").unwrap(),
        winner_glb
    );
    let back = convert_coach(&fx);
    assert!(back.cached);
    assert_eq!(back.glb_path, winner_result.glb_path);
}

#[test]
fn txd_content_change_same_identity_invalidates_cache_by_hash() {
    let fx = conflict_fixture("txd-change");
    let first = convert_coach(&fx);
    let first_glb = std::fs::read(&first.glb_path).unwrap();
    assert!(contains(&first_glb, &WINNER_RGBA));

    // Rewrite the winner archive with different coach.txd pixels at the
    // same offset/size (database identity unchanged, content changed).
    let entries: Vec<(&str, Vec<u8>)> = vec![
        ("barrier.txd", winner_txd("barriertex")),
        ("changeme.txd", winner_txd("changetex")),
        ("kbmiscfrn1.txd", winner_txd("kbtex")),
        ("lawest1.txd", winner_txd("lawesttex")),
        ("coach.dff", build_dff("coachtex", 1.0)),
        ("coach.txd", build_txd("coachtex", [1, 2, 3, 255])), // RGBA [3,2,1,255]
        ("use_barrier.dff", build_dff("barriertex", 1.0)),
        ("use_changeme.dff", build_dff("changetex", 1.0)),
        ("use_kbmiscfrn1.dff", build_dff("kbtex", 1.0)),
        ("use_lawest1.dff", build_dff("lawesttex", 1.0)),
        ("coach2.dff", build_dff("barriertex", 1.0)),
    ];
    write_img(&fx.winner_img, &entries);

    let err = convert::read_winner_glb(&fx.conn, "coach.dff").unwrap_err();
    assert!(err.contains("basi"), "hash mismatch is stale: {err}");
    let second = convert_coach(&fx);
    assert!(!second.cached, "changed TXD reconverts");
    assert_ne!(second.glb_path, first.glb_path);
    let second_glb = std::fs::read(&second.glb_path).unwrap();
    assert!(contains(&second_glb, &[3, 2, 1, 255]), "new TXD pixels");
    assert!(!contains(&second_glb, &WINNER_RGBA), "old TXD pixels gone");
    assert_eq!(
        std::fs::read(&first.glb_path).unwrap(),
        first_glb,
        "old cache file left untouched"
    );
    assert_eq!(
        convert::read_winner_glb(&fx.conn, "coach.dff").unwrap(),
        second_glb
    );
}

#[test]
fn identity_fallback_only_when_source_unreadable_and_unambiguous() {
    let fx = conflict_fixture("identity");
    let result = convert_coach(&fx);
    let glb = std::fs::read(&result.glb_path).unwrap();

    // Source archive offline: unique identity row is served, with a
    // warning on the conversion path.
    let moved = fx.root.join("models/zzz_winner.img.offline");
    std::fs::rename(&fx.winner_img, &moved).unwrap();
    assert_eq!(
        convert::read_winner_glb(&fx.conn, "coach.dff").unwrap(),
        glb,
        "unique identity fallback"
    );
    let cached = convert_coach(&fx);
    assert!(cached.cached);
    assert!(
        cached.warnings.iter().any(|w| w.contains("tidak terbaca")),
        "{:?}",
        cached.warnings
    );

    // A second row with the same winner identity but a different TXD
    // hash makes the fallback ambiguous: stale, never newest-wins.
    let real_key: String = fx
        .conn
        .query_row(
            "SELECT cache_key FROM conversion_cache WHERE entry_name = 'coach.dff'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let ambiguous_key = format!(
        "{}txdsha:{}",
        &real_key[..real_key.rfind("txdsha:").unwrap()],
        "0".repeat(64)
    );
    let other_path = fx.out_dir.join("coach.dff.ambiguous.glb");
    let other_bytes = b"glTFambiguous-other".to_vec();
    std::fs::write(&other_path, &other_bytes).unwrap();
    fx.conn
        .execute(
            "INSERT INTO conversion_cache
             (cache_key, source_id, entry_name, format, output_path, output_bytes, status)
             VALUES (?1, 1, 'coach.dff', 'glb', ?2, ?3, 'ok')",
            rusqlite::params![
                ambiguous_key,
                other_path.to_string_lossy(),
                other_bytes.len() as i64
            ],
        )
        .unwrap();
    let err = convert::read_winner_glb(&fx.conn, "coach.dff").unwrap_err();
    assert!(err.contains("basi"), "ambiguous identity is stale: {err}");

    // Source back online: exact hash selection resolves the ambiguity.
    std::fs::rename(&moved, &fx.winner_img).unwrap();
    assert_eq!(
        convert::read_winner_glb(&fx.conn, "coach.dff").unwrap(),
        glb
    );
}

#[test]
fn truncated_cache_file_is_stale_and_reconversion_restores_it() {
    let fx = conflict_fixture("truncated");
    let result = convert_coach(&fx);
    let glb = std::fs::read(&result.glb_path).unwrap();
    std::fs::write(&result.glb_path, &glb[..glb.len() / 2]).unwrap();

    let err = convert::read_winner_glb(&fx.conn, "coach.dff").unwrap_err();
    assert!(err.contains("basi"), "{err}");
    let details = explorer::model_details(&fx.conn, "coach.dff").unwrap();
    assert_eq!(details.glb_status, "stale_cache");

    let restored = convert_coach(&fx);
    assert!(!restored.cached);
    assert_eq!(restored.glb_path, result.glb_path, "same key, same file");
    assert_eq!(std::fs::read(&restored.glb_path).unwrap(), glb);
    assert_eq!(
        convert::read_winner_glb(&fx.conn, "coach.dff").unwrap(),
        glb
    );
}

#[test]
fn cancelled_conversion_never_reports_cached() {
    let fx = conflict_fixture("cancel");
    let _ = convert_coach(&fx);
    let cancelled = convert::convert_entry(
        &fx.conn,
        &fx.winner_img,
        "coach.dff",
        &fx.out_dir,
        &AtomicBool::new(true),
    )
    .unwrap();
    assert_eq!(cancelled.status, "cancelled");
    assert!(!cancelled.cached);
}

#[test]
fn clear_cache_keeps_file_still_referenced_by_another_row() {
    let fx = conflict_fixture("clear-shared");
    std::fs::create_dir_all(&fx.out_dir).unwrap();
    let shared = fx.out_dir.join("shared.glb");
    std::fs::write(&shared, b"glTFshared").unwrap();
    for (key, entry) in [("k1", "one.dff"), ("k2", "two.dff")] {
        fx.conn
            .execute(
                "INSERT INTO conversion_cache
                 (cache_key, source_id, entry_name, format, output_path, output_bytes, status)
                 VALUES (?1, 1, ?2, 'glb', ?3, 10, 'ok')",
                rusqlite::params![key, entry, shared.to_string_lossy()],
            )
            .unwrap();
    }
    assert_eq!(
        explorer::clear_glb_cache(&fx.conn, Some("one.dff")).unwrap(),
        1
    );
    assert!(shared.exists(), "still referenced by two.dff row");
    assert_eq!(
        explorer::clear_glb_cache(&fx.conn, Some("two.dff")).unwrap(),
        1
    );
    assert!(!shared.exists(), "last reference cleared");
}
