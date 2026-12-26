//! Probe: do Bistro map DFF texture names resolve inside bistro.txd?
//!
//! Run with `cargo test probe_texture_match -- --ignored --nocapture`.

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

#[test]
#[ignore]
fn probe_texture_match() {
    for dff_name in ["bistrobar.dff", "bistro_blok.dff", "airport_front.dff"] {
        let Some(dff_bytes) = load(dff_name) else { continue };
        let dff = crate::assets::dff::parse(&dff_bytes).expect("dff parse");
        let mut wanted: Vec<String> = Vec::new();
        for g in &dff.geometries {
            for m in &g.materials {
                if let Some(n) = &m.texture_name {
                    let l = n.to_ascii_lowercase();
                    if !wanted.contains(&l) {
                        wanted.push(l);
                    }
                }
            }
        }
        eprintln!("{dff_name}: wants {} textures: {:?}", wanted.len(), &wanted[..wanted.len().min(8)]);

        for txd_name in ["bistro.txd", "bistro_alpha.txd", "bistro_plants.txd", "airport_front.txd"] {
            let Some(txd_bytes) = load(txd_name) else { continue };
            let Ok(txd) = crate::assets::txd::parse(&txd_bytes) else { continue };
            let names: Vec<String> = txd
                .textures
                .iter()
                .map(|t| t.name.to_ascii_lowercase())
                .collect();
            let matches: Vec<&String> = wanted.iter().filter(|w| names.contains(w)).collect();
            eprintln!(
                "   {txd_name}: contains {} of {} wanted ({} textures in dict) -> {:?}",
                matches.len(),
                wanted.len(),
                names.len(),
                &matches[..matches.len().min(5)]
            );
        }
    }
}
