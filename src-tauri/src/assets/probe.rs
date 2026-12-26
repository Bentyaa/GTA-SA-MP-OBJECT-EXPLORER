//! Test-only, data-driven layout probes for real GTA SA assets.
//!
//! Diagnostic: dumps the geometry struct header of a failing DFF so the
//! differing triangle layout can be identified from data.
//!
//! Run with `cargo test probe_ -- --ignored --nocapture`.
//!
//! NOTE: alongside the layout probes this module also hosts the corpus-level
//! runtime validators for the DFF/TXD/COL parsers (see `runtime_*` tests).
//!
//! Offsets verified here feed `chunk.rs`, `dff.rs`, `txd.rs` and `col.rs`:
//! - IMG VER2, 32-byte directory entries, 2048-byte sectors
//! - RW chunk `size` is payload-only (header excluded)
//! - Geometry: 16B header, UV sets (nv*8), triangles (nt*8: v1,v2,mat,v3),
//!   morph header 24B, positions (nv*12), normals (nv*12), no bbox
//! - Material struct 28B; texture name in the following string/extension chunk
//! - TXD raster struct 92B header; DXT1/DXT3/uncompressed observed
//!
//! These probes derive field offsets from the bytes themselves (unit-length
//! normals, bounded positions, valid indices) instead of assuming a layout.
//! They are `#[ignore]` and run manually against a local installation.

use std::io::{Read, Seek, SeekFrom};

use crate::assets::chunk::{read_children, read_chunk, Chunk, ChunkMode};

const IMG_PATH: &str = r"D:\GTA\GTA SAMP ORI\models\gta3.img";
const MODE: ChunkMode = ChunkMode::PayloadOnly;

fn read_payload(sector: u64, sectors: u64) -> Vec<u8> {
    let mut file = std::fs::File::open(IMG_PATH).expect("open real img");
    file.seek(SeekFrom::Start(sector * 2048)).expect("seek");
    let mut buf = vec![0u8; (sectors * 2048) as usize];
    file.read_exact(&mut buf).expect("read payload");
    buf
}

fn f32_at(d: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([d[off], d[off + 1], d[off + 2], d[off + 3]])
}

fn u16_at(d: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([d[off], d[off + 1]])
}

/// Finds runs of unit-length 12-byte vectors (normals).
fn find_normals(d: &[u8], start: usize, end: usize) -> Vec<(usize, usize)> {
    let mut hits = Vec::new();
    let mut off = start;
    while off + 12 * 8 <= end {
        let mut unit = 0;
        for i in 0..8 {
            let b = off + i * 12;
            let (x, y, z) = (f32_at(d, b), f32_at(d, b + 4), f32_at(d, b + 8));
            let len = (x * x + y * y + z * z).sqrt();
            if len.is_finite() && (len - 1.0).abs() < 0.05 {
                unit += 1;
            }
        }
        if unit >= 7 {
            hits.push((off, unit));
            off += 12 * 8;
        } else {
            off += 4;
        }
    }
    hits
}

/// Finds runs of 12-byte finite vectors with plausible coordinates.
fn find_positions(d: &[u8], start: usize, end: usize) -> Vec<(usize, usize)> {
    let mut hits = Vec::new();
    let mut off = start;
    while off + 12 * 8 <= end {
        let mut ok = 0;
        let mut spread = 0.0f32;
        for i in 0..8 {
            let b = off + i * 12;
            let (x, y, z) = (f32_at(d, b), f32_at(d, b + 4), f32_at(d, b + 8));
            let finite = x.is_finite() && y.is_finite() && z.is_finite();
            let small = x.abs() < 10000.0 && y.abs() < 10000.0 && z.abs() < 10000.0;
            let nonzero = x.abs() + y.abs() + z.abs() > 1e-3;
            if finite && small && nonzero {
                ok += 1;
                spread = spread.max(x.abs()).max(y.abs()).max(z.abs());
            }
        }
        if ok >= 7 && spread > 0.05 {
            hits.push((off, ok));
            off += 12 * 8;
        } else {
            off += 4;
        }
    }
    hits
}

#[test]
#[ignore]
fn probe_geometry_layout() {
    let buf = read_payload(255, 5);
    let root = read_chunk(&buf, 0, MODE).expect("root");
    let kids = read_children(&buf, &root, MODE).expect("kids");
    let geom_list = kids.iter().find(|k| k.kind == 0x1A).expect("geom list");
    let gl_kids = read_children(&buf, geom_list, MODE).expect("gl kids");
    let geom = gl_kids.iter().find(|k| k.kind == 0x0F).expect("geom");
    let g_kids = read_children(&buf, geom, MODE).expect("g kids");
    let st = g_kids.iter().find(|k| k.kind == 0x01).expect("geom struct");
    let d = st.data(&buf);

    eprintln!("struct_len={}", d.len());
    eprintln!(
        "header: flags=0x{:04X} u16@2={} u16@4={} u16@6={} u32@8={} u32@12={}",
        u16_at(d, 0),
        u16_at(d, 2),
        u16_at(d, 4),
        u16_at(d, 6),
        u32::from_le_bytes([d[8], d[9], d[10], d[11]]),
        u32::from_le_bytes([d[12], d[13], d[14], d[15]])
    );

    let normals = find_normals(d, 8, d.len());
    eprintln!("normals runs (offset, unit_count): {:?}", &normals[..normals.len().min(6)]);

    let positions = find_positions(d, 8, d.len());
    eprintln!("positions runs (offset, ok_count): {:?}", &positions[..positions.len().min(6)]);

    // UV block check: pairs in [-1, 2] starting at a candidate offset.
    for cand in [8usize, 16] {
        let mut ok = 0;
        let mut total = 0;
        for i in 0..168 {
            let b = cand + i * 8;
            if b + 8 > d.len() {
                break;
            }
            let (u, v) = (f32_at(d, b), f32_at(d, b + 4));
            total += 1;
            if u.is_finite() && v.is_finite() && u >= -1.0 && u <= 2.0 && v >= -1.0 && v <= 2.0 {
                ok += 1;
            }
        }
        eprintln!("uv@ {cand}: ok {ok}/{total}");
    }

    // Index block: u16 pairs whose values all stay below 168.
    let mut idx_runs = Vec::new();
    let mut off = 8usize;
    while off + 6 * 16 <= d.len() {
        let mut good = 0;
        for i in 0..16 {
            let b = off + i * 6;
            let (a, c, e) = (u16_at(d, b), u16_at(d, b + 2), u16_at(d, b + 4));
            if a < 168 && c < 168 && e < 168 {
                good += 1;
            }
        }
        if good >= 15 {
            idx_runs.push(off);
            off += 6 * 16;
        } else {
            off += 2;
        }
    }
    eprintln!("index-like runs: {:?}", &idx_runs[..idx_runs.len().min(6)]);
}

/// Dumps the atomic + frame list structs so their field order is confirmed.
#[test]
#[ignore]
fn probe_atomic_and_frames() {
    let buf = read_payload(255, 5);
    let root = read_chunk(&buf, 0, MODE).expect("root");
    let kids = read_children(&buf, &root, MODE).expect("kids");

    if let Some(atom) = kids.iter().find(|k| k.kind == 0x14) {
        let ak = read_children(&buf, atom, MODE).expect("atom kids");
        for k in &ak {
            eprintln!("ATOMIC child 0x{:02X} size={}", k.kind, k.size);
            if k.kind == 0x01 {
                let d = k.data(&buf);
                let mut off = 0;
                while off + 4 <= d.len().min(48) {
                    eprintln!("   [{off:2}] u32={} f32={}", u32::from_le_bytes([d[off], d[off + 1], d[off + 2], d[off + 3]]), f32_at(d, off));
                    off += 4;
                }
            }
        }
    }
    if let Some(fl) = kids.iter().find(|k| k.kind == 0x0E) {
        let fk = read_children(&buf, fl, MODE).expect("fl kids");
        for k in &fk {
            eprintln!("FRAMELIST child 0x{:02X} size={}", k.kind, k.size);
            if k.kind == 0x01 {
                let d = k.data(&buf);
                eprintln!("   struct first16={:02X?}", &d[..16.min(d.len())]);
            }
            if k.kind == 0x03 {
                let d = k.data(&buf);
                eprintln!("   name={:?}", String::from_utf8_lossy(&d[..d.len().min(32)]));
            }
        }
    }
    if let Some(clump) = kids.iter().find(|k| k.kind == 0x01) {
        let d = clump.data(&buf);
        eprintln!("CLUMP struct len={} first16={:02X?}", d.len(), &d[..16.min(d.len())]);
    }
    let _: Option<Chunk> = None;
}

/// Dumps specific regions of the geometry struct to pin down block order.
#[test]
#[ignore]
fn probe_geometry_regions() {
    let buf = read_payload(255, 5);
    let root = read_chunk(&buf, 0, MODE).expect("root");
    let kids = read_children(&buf, &root, MODE).expect("kids");
    let geom_list = kids.iter().find(|k| k.kind == 0x1A).expect("geom list");
    let gl_kids = read_children(&buf, geom_list, MODE).expect("gl kids");
    let geom = gl_kids.iter().find(|k| k.kind == 0x0F).expect("geom");
    let g_kids = read_children(&buf, geom, MODE).expect("g kids");
    let st = g_kids.iter().find(|k| k.kind == 0x01).expect("geom struct");
    let d = st.data(&buf);
    let n = d.len();

    let show = |label: &str, from: usize, to: usize| {
        let to = to.min(n);
        if from >= to {
            return;
        }
        eprint!("\n{label} [{from}..{to}]:");
        for (i, b) in d[from..to].iter().enumerate() {
            if i % 16 == 0 {
                eprint!("\n  {:04X}  ", from + i);
            }
            eprint!("{b:02X} ");
        }
        eprintln!();
    };
    show("head", 0, 48);
    show("uv-tail", 1344, 1400);
    show("mid", 2700, 2760);
    show("norm-start", 4712, 4760);
    show("tail", n.saturating_sub(48), n);

    let region = |label: &str, off: usize, count: usize| {
        eprintln!("\n{label} @{off}:");
        for i in 0..count.min(4) {
            let b = off + i * 12;
            if b + 12 > n {
                break;
            }
            let (x, y, z) = (f32_at(d, b), f32_at(d, b + 4), f32_at(d, b + 8));
            let len = (x * x + y * y + z * z).sqrt();
            eprintln!("  vec3[{i}] = ({x:.4}, {y:.4}, {z:.4}) len={len:.4}");
        }
    };
    region("as-vec3", 2716, 4);
    region("as-vec3", 4732, 4);

    eprintln!("\nindices @1360:");
    for i in 0..6 {
        let b = 1360 + i * 6;
        if b + 6 > n {
            break;
        }
        eprintln!(
            "  tri[{i}] = ({}, {}, {})",
            u16_at(d, b),
            u16_at(d, b + 2),
            u16_at(d, b + 4)
        );
    }
}

/// Computes the unexplained slack of the geometry struct across many real DFFs
/// under the candidate layout so the exact block set can be derived.
#[test]
#[ignore]
fn probe_geometry_slack() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = IMG_PATH;
    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    crate::assets::store::import_img(
        &mut conn,
        std::path::Path::new(img_path),
        &std::sync::atomic::AtomicBool::new(false),
    )
    .expect("import img");

    let mut stmt = conn
        .prepare(
            "SELECT name, offset_bytes, size_bytes FROM img_entries
             WHERE extension = 'dff' AND bounds_ok = 1 ORDER BY id LIMIT 40",
        )
        .expect("prepare");
    let rows: Vec<(String, i64, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("collect");

    for (name, offset, size) in &rows {
        let mut file = std::fs::File::open(img_path).expect("open");
        file.seek(SeekFrom::Start(*offset as u64)).expect("seek");
        let mut buf = vec![0u8; *size as usize];
        if file.read_exact(&mut buf).is_err() {
            eprintln!("{name}: short read");
            continue;
        }
        let Ok(root) = read_chunk(&buf, 0, MODE) else {
            eprintln!("{name}: bad root");
            continue;
        };
        let Ok(kids) = read_children(&buf, &root, MODE) else {
            eprintln!("{name}: bad kids");
            continue;
        };
        let Some(geom_list) = kids.iter().find(|k| k.kind == 0x1A) else {
            eprintln!("{name}: no geom list");
            continue;
        };
        let Ok(gl_kids) = read_children(&buf, geom_list, MODE) else {
            eprintln!("{name}: bad geom list");
            continue;
        };
        let Some(geom) = gl_kids.iter().find(|k| k.kind == 0x0F) else {
            eprintln!("{name}: no geom");
            continue;
        };
        let Ok(g_kids) = read_children(&buf, geom, MODE) else {
            eprintln!("{name}: bad geom");
            continue;
        };
        let Some(st) = g_kids.iter().find(|k| k.kind == 0x01) else {
            eprintln!("{name}: no geom struct");
            continue;
        };
        let d = st.data(&buf);
        if d.len() < 16 {
            eprintln!("{name}: struct too small");
            continue;
        }
        let flags = u16::from_le_bytes([d[0], d[1]]);
        let num_tex = u16::from_le_bytes([d[2], d[3]]);
        let nt = u32::from_le_bytes([d[4], d[5], d[6], d[7]]) as usize;
        let nv = u32::from_le_bytes([d[8], d[9], d[10], d[11]]) as usize;
        let nm = u32::from_le_bytes([d[12], d[13], d[14], d[15]]) as usize;
        let base = 16 + nv * 8 + nt * 6 + nv * 12 * 2;
        let slack = d.len() as i64 - base as i64;
        eprintln!(
            "{name}: flags=0x{flags:04X} tex={num_tex} nt={nt} nv={nv} nm={nm} len={} base={base} slack={slack}",
            d.len()
        );
    }
}

/// Dumps every material chunk of bbb_lr_slv1 with printable-string extraction
/// so the texture name location is confirmed from data.
#[test]
#[ignore]
fn probe_material_texture_names() {
    fn printable_runs(d: &[u8]) -> Vec<String> {
        let mut out = Vec::new();
        let mut cur = String::new();
        for b in d {
            if (0x20..=0x7e).contains(b) {
                cur.push(*b as char);
            } else if cur.len() >= 3 {
                out.push(std::mem::take(&mut cur));
            } else {
                cur.clear();
            }
        }
        if cur.len() >= 3 {
            out.push(cur);
        }
        out
    }

    let buf = read_payload(255, 5);
    let root = read_chunk(&buf, 0, MODE).expect("root");
    let kids = read_children(&buf, &root, MODE).expect("kids");
    let geom_list = kids.iter().find(|k| k.kind == 0x1A).expect("geom list");
    let gl_kids = read_children(&buf, geom_list, MODE).expect("gl kids");
    let geom = gl_kids.iter().find(|k| k.kind == 0x0F).expect("geom");
    let g_kids = read_children(&buf, geom, MODE).expect("g kids");
    let ml = g_kids.iter().find(|k| k.kind == 0x08).expect("mat list");
    let mk = read_children(&buf, ml, MODE).expect("mk");
    for mat in mk.iter().filter(|k| k.kind == 0x07) {
        let mat_kids = read_children(&buf, mat, MODE).expect("mat kids");
        for c in &mat_kids {
            eprintln!("MAT child 0x{:02X} size={}", c.kind, c.size);
            let d = c.data(&buf);
            if c.kind == 0x01 {
                eprintln!("   struct len={}", d.len());
            } else {
                eprintln!("   strings={:?}", printable_runs(d));
                eprintln!("   first16={:02X?}", &d[..16.min(d.len())]);
            }
            if c.kind == 0x06 {
                let tk = read_children(&buf, c, MODE).expect("tk");
                for t in &tk {
                    let td = t.data(&buf);
                    eprintln!("   TEX child 0x{:02X} size={} first16={:02X?} strings={:?}", t.kind, t.size, &td[..16.min(td.len())], printable_runs(td));
                }
            }
            if c.kind == 0x03 {
                eprintln!("   EXT strings={:?}", printable_runs(d));
            }
        }
    }
}

/// Confirms the triangle material-index array and the atomic/frame extension
/// chunk layout from a real DFF.
#[test]
#[ignore]
fn probe_tri_material_and_extensions() {
    let buf = read_payload(255, 5);
    let root = read_chunk(&buf, 0, MODE).expect("root");
    let kids = read_children(&buf, &root, MODE).expect("kids");
    let geom_list = kids.iter().find(|k| k.kind == 0x1A).expect("geom list");
    let gl_kids = read_children(&buf, geom_list, MODE).expect("gl kids");
    let geom = gl_kids.iter().find(|k| k.kind == 0x0F).expect("geom");
    let g_kids = read_children(&buf, geom, MODE).expect("g kids");
    let st = g_kids.iter().find(|k| k.kind == 0x01).expect("geom struct");
    let d = st.data(&buf);
    let nv = u32::from_le_bytes([d[8], d[9], d[10], d[11]]) as usize;
    let nt = u32::from_le_bytes([d[4], d[5], d[6], d[7]]) as usize;
    let ntex = u16::from_le_bytes([d[2], d[3]]) as usize;
    let uv_end = 16 + nv * 8 * ntex;
    let idx_end = uv_end + nt * 6;
    let mat_end = idx_end + nt * 2;
    eprintln!(
        "nv={nv} nt={nt} ntex={ntex} uv_end={uv_end} idx_end={idx_end} mat_end={mat_end} len={}",
        d.len()
    );
    eprintln!(
        "tri0 = ({}, {}, {})",
        u16_at(d, uv_end),
        u16_at(d, uv_end + 2),
        u16_at(d, uv_end + 4)
    );
    eprintln!(
        "tri1 = ({}, {}, {})",
        u16_at(d, uv_end + 6),
        u16_at(d, uv_end + 8),
        u16_at(d, uv_end + 10)
    );
    let mat_indices: Vec<u16> = (0..nt.min(16)).map(|i| u16_at(d, idx_end + i * 2)).collect();
    eprintln!("material indices first16 = {mat_indices:?}");
    let all_mat_zero = (0..nt).all(|i| u16_at(d, idx_end + i * 2) == 0);
    eprintln!("all material indices zero = {all_mat_zero}");

    let sphere = [
        f32_at(d, mat_end),
        f32_at(d, mat_end + 4),
        f32_at(d, mat_end + 8),
        f32_at(d, mat_end + 12),
    ];
    eprintln!("sphere @{mat_end} = {sphere:?}");
    eprintln!(
        "hasPos={} hasNorm={}",
        u32::from_le_bytes([d[mat_end + 16], d[mat_end + 17], d[mat_end + 18], d[mat_end + 19]]),
        u32::from_le_bytes([d[mat_end + 20], d[mat_end + 21], d[mat_end + 22], d[mat_end + 23]])
    );
    let pos_start = mat_end + 24;
    eprintln!(
        "pos start={pos_start} first pos=({:.4},{:.4},{:.4})",
        f32_at(d, pos_start),
        f32_at(d, pos_start + 4),
        f32_at(d, pos_start + 8)
    );
    let norm_start = pos_start + nv * 12;
    eprintln!(
        "norm start={norm_start} first norm=({:.4},{:.4},{:.4})",
        f32_at(d, norm_start),
        f32_at(d, norm_start + 4),
        f32_at(d, norm_start + 8)
    );
    eprintln!("norm end = {} (struct len {})", norm_start + nv * 12, d.len());

    if let Some(atom) = kids.iter().find(|k| k.kind == 0x14) {
        let ak = read_children(&buf, atom, MODE).expect("ak");
        for c in &ak {
            eprintln!("ATOM child 0x{:02X} size={}", c.kind, c.size);
            if c.kind == 0x03 {
                let mut out = String::new();
                crate::assets::chunk::dump_tree(&buf, c.data_start, 0, MODE, &mut out);
                eprintln!("  atomic ext tree:\n{out}");
                let raw = c.data(&buf);
                eprintln!("  atomic ext first32={:02X?}", &raw[..32.min(raw.len())]);
            }
        }
    }
    if let Some(fl) = kids.iter().find(|k| k.kind == 0x0E) {
        let fk = read_children(&buf, fl, MODE).expect("fk");
        for c in &fk {
            if c.kind == 0x03 {
                let mut out = String::new();
                crate::assets::chunk::dump_tree(&buf, c.data_start, 0, MODE, &mut out);
                eprintln!("frame-name ext tree:\n{out}");
            }
            if c.kind == 0x01 {
                let raw = c.data(&buf);
                eprintln!("framelist struct len={} (expect 4+52*n)", raw.len());
                for i in 0..(raw.len() / 4).min(16) {
                    let v = f32::from_le_bytes([
                        raw[i * 4],
                        raw[i * 4 + 1],
                        raw[i * 4 + 2],
                        raw[i * 4 + 3],
                    ]);
                    eprintln!(
                        "   [{i:2}] f32={v:.4} u32={}",
                        u32::from_le_bytes([
                            raw[i * 4],
                            raw[i * 4 + 1],
                            raw[i * 4 + 2],
                            raw[i * 4 + 3]
                        ])
                    );
                }
            }
        }
    }
}

/// Checks 8-byte triangle records (a,b,c,d) to find which u16 is the material
/// index, using models with 1 and 2 materials.
#[test]
#[ignore]
fn probe_triangle_record_layout() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = IMG_PATH;
    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    crate::assets::store::import_img(
        &mut conn,
        std::path::Path::new(img_path),
        &std::sync::atomic::AtomicBool::new(false),
    )
    .expect("import img");

    for want in ["bntl_b_ov.dff", "bnt_b_sc_l.dff", "bbb_lr_slv1.dff"] {
        let row: Option<(i64, i64)> = conn
            .query_row(
                "SELECT offset_bytes, size_bytes FROM img_entries WHERE name = ?1",
                [want],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .ok();
        let Some((offset, size)) = row else { continue };
        let mut file = std::fs::File::open(img_path).expect("open");
        file.seek(SeekFrom::Start(offset as u64)).expect("seek");
        let mut buf = vec![0u8; size as usize];
        if file.read_exact(&mut buf).is_err() {
            continue;
        }
        let Ok(root) = read_chunk(&buf, 0, MODE) else { continue };
        let Ok(kids) = read_children(&buf, &root, MODE) else { continue };
        let Some(geom_list) = kids.iter().find(|k| k.kind == 0x1A) else { continue };
        let Ok(gl_kids) = read_children(&buf, geom_list, MODE) else { continue };
        let Some(geom) = gl_kids.iter().find(|k| k.kind == 0x0F) else { continue };
        let Ok(g_kids) = read_children(&buf, geom, MODE) else { continue };
        let Some(st) = g_kids.iter().find(|k| k.kind == 0x01) else { continue };
        let d = st.data(&buf);

        let ntex = u16::from_le_bytes([d[2], d[3]]) as usize;
        let nt = u32::from_le_bytes([d[4], d[5], d[6], d[7]]) as usize;
        let nv = u32::from_le_bytes([d[8], d[9], d[10], d[11]]) as usize;
        let mat_count = g_kids
            .iter()
            .find(|k| k.kind == 0x08)
            .and_then(|ml| read_children(&buf, ml, MODE).ok())
            .map(|mk| mk.iter().filter(|k| k.kind == 0x07).count())
            .unwrap_or(0);
        let tri_start = 16 + nv * 8 * ntex;

        let mut a_bad = 0;
        let mut b_bad = 0;
        let mut c_bad = 0;
        let mut d_bad = 0;
        let mut d_max = 0u16;
        let mut a_max = 0u16;
        let mut c_max = 0u16;
        for i in 0..nt {
            let base = tri_start + i * 8;
            let (a, b, c, dd) = (
                u16_at(d, base),
                u16_at(d, base + 2),
                u16_at(d, base + 4),
                u16_at(d, base + 6),
            );
            if a as usize >= nv { a_bad += 1; }
            if b as usize >= nv { b_bad += 1; }
            if c as usize >= nv { c_bad += 1; }
            if dd as usize >= mat_count { d_bad += 1; }
            d_max = d_max.max(dd);
            a_max = a_max.max(a);
            c_max = c_max.max(c);
        }
        eprintln!(
            "{want}: nv={nv} nt={nt} materials={mat_count} tri_start={tri_start}"
        );
        eprintln!(
            "  a_max={a_max} a_bad={a_bad} | b_bad={b_bad} | c_max={c_max} c_bad={c_bad} | d_max={d_max} d_bad_vs_materials={d_bad}"
        );
        let first: Vec<(u16, u16, u16, u16)> = (0..3)
            .map(|i| {
                let base = tri_start + i * 8;
                (
                    u16_at(d, base),
                    u16_at(d, base + 2),
                    u16_at(d, base + 4),
                    u16_at(d, base + 6),
                )
            })
            .collect();
        eprintln!("  first3 records = {first:?}");
    }
}

/// Disambiguates the two blocks before the morph target using a multi-material
/// model: the triangle block references vertices, the material block indexes
/// materials.
#[test]
#[ignore]
fn probe_tri_vs_material_blocks() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = IMG_PATH;
    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    crate::assets::store::import_img(
        &mut conn,
        std::path::Path::new(img_path),
        &std::sync::atomic::AtomicBool::new(false),
    )
    .expect("import img");

    for want in ["bntl_b_ov.dff", "bnt_b_sc_l.dff", "bbb_lr_slv1.dff"] {
        let row: Option<(i64, i64)> = conn
            .query_row(
                "SELECT offset_bytes, size_bytes FROM img_entries WHERE name = ?1",
                [want],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .ok();
        let Some((offset, size)) = row else {
            eprintln!("{want}: not found");
            continue;
        };
        let mut file = std::fs::File::open(img_path).expect("open");
        file.seek(SeekFrom::Start(offset as u64)).expect("seek");
        let mut buf = vec![0u8; size as usize];
        if file.read_exact(&mut buf).is_err() {
            continue;
        }
        let Ok(root) = read_chunk(&buf, 0, MODE) else { continue };
        let Ok(kids) = read_children(&buf, &root, MODE) else { continue };
        let Some(geom_list) = kids.iter().find(|k| k.kind == 0x1A) else { continue };
        let Ok(gl_kids) = read_children(&buf, geom_list, MODE) else { continue };
        let Some(geom) = gl_kids.iter().find(|k| k.kind == 0x0F) else { continue };
        let Ok(g_kids) = read_children(&buf, geom, MODE) else { continue };
        let Some(st) = g_kids.iter().find(|k| k.kind == 0x01) else { continue };
        let d = st.data(&buf);

        let flags = u16::from_le_bytes([d[0], d[1]]);
        let ntex = u16::from_le_bytes([d[2], d[3]]) as usize;
        let nt = u32::from_le_bytes([d[4], d[5], d[6], d[7]]) as usize;
        let nv = u32::from_le_bytes([d[8], d[9], d[10], d[11]]) as usize;
        let nm = u32::from_le_bytes([d[12], d[13], d[14], d[15]]) as usize;

        // Count materials in the material list.
        let mat_count = g_kids
            .iter()
            .find(|k| k.kind == 0x08)
            .and_then(|ml| read_children(&buf, ml, MODE).ok())
            .map(|mk| mk.iter().filter(|k| k.kind == 0x07).count())
            .unwrap_or(0);

        let uv_end = 16 + nv * 8 * ntex;
        let block_a = uv_end;
        let block_a_len = nt * 6;
        let block_b = block_a + block_a_len;
        let block_b_len = nt * 2;

        let a_max = (0..nt * 3)
            .map(|i| u16_at(d, block_a + i * 2))
            .max()
            .unwrap_or(0);
        let mut degenerate = 0;
        for i in 0..nt {
            let (x, y, z) = (
                u16_at(d, block_a + i * 6),
                u16_at(d, block_a + i * 6 + 2),
                u16_at(d, block_a + i * 6 + 4),
            );
            if x == y || y == z || x == z {
                degenerate += 1;
            }
        }
        let b_vals: Vec<u16> = (0..nt.min(24)).map(|i| u16_at(d, block_b + i * 2)).collect();
        let b_max = (0..nt).map(|i| u16_at(d, block_b + i * 2)).max().unwrap_or(0);
        let mut b_distinct = std::collections::BTreeSet::new();
        for i in 0..nt {
            b_distinct.insert(u16_at(d, block_b + i * 2));
        }
        eprintln!(
            "{want}: flags=0x{flags:04X} ntex={ntex} nt={nt} nv={nv} nm={nm} materials={mat_count} len={}",
            d.len()
        );
        eprintln!(
            "  blockA@{block_a} (nt*6={block_a_len}): max_index={a_max} (nv={nv}) degenerate={degenerate}/{nt}"
        );
        eprintln!(
            "  blockB@{block_b} (nt*2={block_b_len}): max={b_max} distinct={} sample={b_vals:?}",
            b_distinct.len()
        );
        // Verify morph target placement at block_b + block_b_len.
        let morph = block_b + block_b_len;
        eprintln!(
            "  morph@{morph}: sphere=({:.3},{:.3},{:.3},r={:.3}) hasPos={} hasNorm={}",
            f32_at(d, morph),
            f32_at(d, morph + 4),
            f32_at(d, morph + 8),
            f32_at(d, morph + 12),
            u32::from_le_bytes([d[morph + 16], d[morph + 17], d[morph + 18], d[morph + 19]]),
            u32::from_le_bytes([d[morph + 20], d[morph + 21], d[morph + 22], d[morph + 23]])
        );
        eprintln!(
            "  expected end = {} (len {})",
            morph + 24 + nv * 12 * 2,
            d.len()
        );
    }
}

/// Dumps COL3 structures from a real .col payload in gta3.img so the parser is
/// written against verified offsets.
#[test]
#[ignore]
fn probe_col3_layout() {
    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    crate::assets::store::import_img(
        &mut conn,
        std::path::Path::new(IMG_PATH),
        &std::sync::atomic::AtomicBool::new(false),
    )
    .expect("import img");

    let mut stmt = conn
        .prepare(
            "SELECT name, offset_bytes, size_bytes FROM img_entries
             WHERE extension = 'col' AND bounds_ok = 1 ORDER BY size_bytes DESC LIMIT 3",
        )
        .expect("prepare");
    let rows: Vec<(String, i64, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("collect");

    for (name, offset, size) in rows {
        use std::io::{Read, Seek, SeekFrom};
        let mut file = std::fs::File::open(IMG_PATH).expect("open");
        file.seek(SeekFrom::Start(offset as u64)).expect("seek");
        let mut buf = vec![0u8; size as usize];
        if file.read_exact(&mut buf).is_err() {
            continue;
        }
        eprintln!("COL {name}: size={size}");
        eprint!("  magic={:?} ", String::from_utf8_lossy(&buf[..4]));
        // COL3 header after 4-byte magic: u32 size? Let's dump first 64 bytes.
        for (i, b) in buf[..64.min(buf.len())].iter().enumerate() {
            if i % 16 == 0 {
                eprint!("\n  {:04X}  ", i);
            }
            eprint!("{b:02X} ");
        }
        eprintln!();
        let u32_at = |off: usize| u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]);
        let u16_at = |off: usize| u16::from_le_bytes([buf[off], buf[off + 1]]);
        eprintln!(
            "  u32@4={} u32@8={} u32@12={} u16@16={} u16@18={} u32@20={}",
            u32_at(4), u32_at(8), u32_at(12), u16_at(16), u16_at(18), u32_at(20)
        );
    }
}

/// Scans TXD rasters across a corpus to see which compression/format values
/// occur and whether dataSize matches the expected byte size.
#[test]
#[ignore]
fn probe_txd_formats_corpus() {
    use std::io::{Read, Seek, SeekFrom};

    let img_path = IMG_PATH;
    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    crate::assets::store::import_img(
        &mut conn,
        std::path::Path::new(img_path),
        &std::sync::atomic::AtomicBool::new(false),
    )
    .expect("import img");

    let mut stmt = conn
        .prepare(
            "SELECT name, offset_bytes, size_bytes FROM img_entries
             WHERE extension = 'txd' AND bounds_ok = 1 ORDER BY id LIMIT 60",
        )
        .expect("prepare");
    let rows: Vec<(String, i64, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("collect");

    let mut seen: std::collections::BTreeMap<(u32, u32, u8, u8, u8), (usize, bool)> =
        Default::default();
    let mut total_textures = 0usize;

    for (_name, offset, size) in &rows {
        let mut file = std::fs::File::open(img_path).expect("open");
        file.seek(SeekFrom::Start(*offset as u64)).expect("seek");
        let mut buf = vec![0u8; *size as usize];
        if file.read_exact(&mut buf).is_err() {
            continue;
        }
        let Ok(root) = read_chunk(&buf, 0, MODE) else { continue };
        let Ok(kids) = read_children(&buf, &root, MODE) else { continue };
        for tex in kids.iter().filter(|k| k.kind == 0x15) {
            let Ok(tk) = read_children(&buf, tex, MODE) else { continue };
            let Some(st) = tk.iter().find(|k| k.kind == 0x01) else { continue };
            let d = st.data(&buf);
            if d.len() < 92 {
                continue;
            }
            let rfmt = u32::from_le_bytes([d[72], d[73], d[74], d[75]]);
            let d3d = u32::from_le_bytes([d[76], d[77], d[78], d[79]]);
            let w = u16::from_le_bytes([d[80], d[81]]) as usize;
            let h = u16::from_le_bytes([d[82], d[83]]) as usize;
            let depth = d[84];
            let _levels = d[85];
            let rtype = d[86];
            let comp = d[87];
            let data_size = u32::from_le_bytes([d[88], d[89], d[90], d[91]]) as usize;
            let expected_raw = w * h * (depth as usize / 8);
            let entry = seen.entry((rfmt, d3d, depth, rtype, comp)).or_insert((0, true));
            entry.0 += 1;
            if data_size != expected_raw {
                entry.1 = false;
            }
            total_textures += 1;
        }
    }
    eprintln!("TXD corpus: textures={total_textures}");
    for ((rfmt, d3d, depth, rtype, comp), (count, matches_raw)) in seen {
        eprintln!(
            "  rfmt=0x{rfmt:X} d3d=0x{d3d:X} depth={depth} rtype={rtype} comp={comp} count={count} dataSize==w*h*depth/8: {matches_raw}"
        );
    }
}

/// Validates the DFF parser against every DFF in the real archive: counts
/// successes/failures and reports geometry totals and the first failures.
#[test]
#[ignore]
fn runtime_dff_parse_corpus() {
    use std::collections::BTreeMap;
    use std::io::{Read, Seek, SeekFrom};

    let img_path = IMG_PATH;
    let mut file = std::fs::File::open(img_path).expect("open real img");
    let mut conn = rusqlite::Connection::open_in_memory().expect("db");
    crate::db::configure(&conn).expect("configure");
    crate::db::migrations::apply(&mut conn).expect("migrate");
    crate::assets::store::import_img(
        &mut conn,
        std::path::Path::new(img_path),
        &std::sync::atomic::AtomicBool::new(false),
    )
    .expect("import img");

    let mut stmt = conn
        .prepare(
            "SELECT name, offset_bytes, size_bytes FROM img_entries
             WHERE extension = 'dff' AND bounds_ok = 1 ORDER BY id",
        )
        .expect("prepare");
    let rows: Vec<(String, i64, i64)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("collect");

    let mut ok = 0usize;
    let mut fail = 0usize;
    let mut empty_geom = 0usize;
    let mut total_verts = 0usize;
    let mut total_tris = 0usize;
    let mut total_mats = 0usize;
    let mut multi_geom = 0usize;
    let mut multi_mat = 0usize;
    let mut warnings: BTreeMap<String, usize> = BTreeMap::new();
    let mut failures: Vec<String> = Vec::new();
    let started = std::time::Instant::now();

    for (name, offset, size) in &rows {
        if *size <= 0 || *size > 16 * 1024 * 1024 {
            fail += 1;
            if failures.len() < 10 {
                failures.push(format!("{name}: implausible entry size {size}"));
            }
            continue;
        }
        file.seek(SeekFrom::Start(*offset as u64)).expect("seek");
        let mut buf = vec![0u8; *size as usize];
        if file.read_exact(&mut buf).is_err() {
            fail += 1;
            continue;
        }
        match crate::assets::dff::parse(&buf) {
            Ok(dff) => {
                ok += 1;
                if dff.geometries.is_empty() {
                    empty_geom += 1;
                }
                if dff.geometries.len() > 1 {
                    multi_geom += 1;
                }
                for g in &dff.geometries {
                    total_verts += g.positions.len();
                    total_tris += g.triangles.len();
                    total_mats += g.materials.len();
                    if g.materials.len() > 1 {
                        multi_mat += 1;
                    }
                    if g.positions.is_empty() {
                        empty_geom += 1;
                    }
                    // Bounds sanity: every index must be in range (parser checks
                    // this already, so here we only verify non-degenerate counts).
                    if g.triangles.len() != g.triangle_materials.len() {
                        fail += 1;
                    }
                }
                for w in &dff.warnings {
                    *warnings.entry(w.clone()).or_insert(0) += 1;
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
        "DFF CORPUS: total={} ok={} fail={} empty_geometry={} multi_geometry={} multi_material={}",
        rows.len(),
        ok,
        fail,
        empty_geom,
        multi_geom,
        multi_mat
    );
    eprintln!("  totals: vertices={total_verts} triangles={total_tris} materials={total_mats} elapsed_ms={}", started.elapsed().as_millis());
    for (w, count) in &warnings {
        eprintln!("  warn x{count}: {w}");
    }
    for f in &failures {
        eprintln!("  FAIL {f}");
    }
    assert!(ok > 0, "expected at least one DFF to parse");
    assert_eq!(fail, 0, "all real DFFs should parse; see failures above");
}
