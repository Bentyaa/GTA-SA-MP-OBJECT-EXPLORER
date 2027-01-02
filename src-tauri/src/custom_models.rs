//! Folder model custom (SA-MP 0.3.DL / open.mp) untuk Mapping Studio:
//! scan DFF/TXD + `AddSimpleModel`, payload geometry+tekstur untuk
//! render, dan editor collision mesh (COL3 tertanam di DFF).
//!
//! Kontrak IPC (nama command persis):
//! - `custom_models_scan(folder, pawn_path)`
//! - `custom_model_payload(folder, name)`
//! - `custom_collision_load(folder, name)`
//! - `custom_collision_save(folder, name, vertices, faces)`
//!
//! Parser/writer yang dipakai ulang, bukan duplikasi:
//! `assets::dff` (geometry/material), `assets::txd::decode_rgba8`
//! (raster -> RGBA), `assets::glb::encode_png_rgba` (PNG data URL),
//! `assets::col` (body COL2/COL3), dan `convert14::export::write_col`
//! (COL3 yang sudah terbukti round-trip + diterima client DL).
//!
//! Collision yang diedit adalah mesh (vertices/faces) saja. Sphere,
//! box, dan shadow mesh COL lama tidak dipertahankan saat save:
//! editor tidak menampilkan primitif itu, jadi mempertahankannya
//! akan menyisakan invisible wall yang tidak bisa dihapus user.

use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::assets::chunk::{read_children, read_chunk, Chunk, ChunkMode};
use crate::assets::{col, dff, glb, txd};
use crate::convert14::collision::{SaCollision, SaFace};
use crate::convert14::export::{write_col, ColVersion};
use crate::convert14::ir::IrBounds;
use crate::error::{AppError, AppResult};

const MODE: ChunkMode = ChunkMode::PayloadOnly;
const CHUNK_EXTENSION: u32 = 0x03;
const CHUNK_CLUMP: u32 = 0x10;
/// Embedded collision plugin chunk (COL3 payload), layout wallzzz /
/// ekspor bengkel Phase 18: clump extension `0x03` > `0x253F2FF`.
const CHUNK_EMBEDDED_COL: u32 = 0x0253_F2FF;
/// SA model-name field width; nama lebih panjang ditolak validator DL
/// (terbukti di bengkel room1, Phase 18 _v5).
const MAX_MODEL_NAME: usize = 24;

// ------------------------------------------------------------------ types

#[derive(Debug, Clone, Serialize)]
pub struct CustomModelInfo {
    pub new_id: Option<i32>,
    pub name: String,
    pub dff_file: String,
    pub txd_file: Option<String>,
    pub geometry_count: usize,
    pub vertex_count: usize,
    pub triangle_count: usize,
    /// `"embedded"` | `"col_file"` | `"none"`.
    pub collision_source: String,
    pub collision_faces: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomModelsScan {
    pub folder: String,
    pub models: Vec<CustomModelInfo>,
    pub diagnostics: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PayloadGroup {
    pub start: usize,
    pub count: usize,
    pub texture: Option<String>,
    pub color: [u8; 4],
}

#[derive(Debug, Clone, Serialize)]
pub struct PayloadTexture {
    pub name: String,
    pub data_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomModelPayload {
    pub name: String,
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub uvs: Vec<f32>,
    pub indices: Vec<u32>,
    pub groups: Vec<PayloadGroup>,
    pub textures: Vec<PayloadTexture>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomCollision {
    pub name: String,
    /// `"embedded"` | `"col_file"` | `"none"`.
    pub source: String,
    pub vertices: Vec<[f32; 3]>,
    pub faces: Vec<[u32; 3]>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CustomCollisionSaved {
    pub saved_path: String,
    pub backup_path: String,
    pub faces: usize,
}

// ---------------------------------------------------------------- helpers

fn invalid(msg: impl Into<String>) -> AppError {
    AppError::InvalidInput(msg.into())
}

fn folder_path(folder: &str) -> AppResult<PathBuf> {
    let trimmed = folder.trim();
    if trimmed.is_empty() {
        return Err(invalid("folder kosong"));
    }
    let path = PathBuf::from(trimmed);
    if !path.is_dir() {
        return Err(invalid(format!(
            "folder tidak ditemukan / bukan direktori: {}",
            path.display()
        )));
    }
    Ok(path)
}

/// Nama model -> stem aman. Menerima `foo` atau `foo.dff`; menolak
/// separator path / traversal supaya tidak pernah keluar folder.
fn model_stem(name: &str) -> AppResult<String> {
    let trimmed = name.trim();
    let stem = if trimmed.len() > 4 && trimmed[trimmed.len() - 4..].eq_ignore_ascii_case(".dff") {
        &trimmed[..trimmed.len() - 4]
    } else {
        trimmed
    };
    if stem.is_empty()
        || stem == "."
        || stem == ".."
        || stem.chars().any(|c| matches!(c, '/' | '\\' | ':') || c.is_control())
    {
        return Err(invalid(format!("nama model tidak valid: '{name}'")));
    }
    Ok(stem.to_string())
}

fn file_stem_lower(file_name: &str) -> String {
    match file_name.rfind('.') {
        Some(i) => file_name[..i].to_ascii_lowercase(),
        None => file_name.to_ascii_lowercase(),
    }
}

fn has_ext(file_name: &str, ext: &str) -> bool {
    file_name
        .rsplit('.')
        .next()
        .map(|e| e.eq_ignore_ascii_case(ext))
        .unwrap_or(false)
        && file_name.contains('.')
}

/// Isi folder (non-rekursif), terurut nama lowercase. Folder `models/`
/// server DL memang flat; subfolder tidak dijelajahi diam-diam.
fn list_files(folder: &Path) -> AppResult<Vec<(String, PathBuf)>> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        if entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            out.push((entry.file_name().to_string_lossy().into_owned(), entry.path()));
        }
    }
    out.sort_by(|a, b| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()));
    Ok(out)
}

/// Cari `<stem>.<ext>` case-insensitive; match persis case didahulukan.
fn find_file(folder: &Path, stem: &str, ext: &str) -> Option<(String, PathBuf)> {
    let files = list_files(folder).ok()?;
    let want = format!("{stem}.{ext}");
    files
        .iter()
        .find(|(n, _)| n == &want)
        .or_else(|| {
            files.iter().find(|(n, _)| {
                has_ext(n, ext) && file_stem_lower(n) == stem.to_ascii_lowercase()
            })
        })
        .cloned()
}

fn resolve_dff(folder: &Path, name: &str) -> AppResult<(String, String, PathBuf)> {
    let stem = model_stem(name)?;
    let (file_name, path) = find_file(folder, &stem, "dff").ok_or_else(|| {
        invalid(format!(
            "model '{stem}.dff' tidak ditemukan di {}",
            folder.display()
        ))
    })?;
    // Stem kanonis dari nama file asli (case dipertahankan).
    let real_stem = file_name[..file_name.len() - 4].to_string();
    Ok((real_stem, file_name, path))
}

// ------------------------------------------------------------ Pawn parsing

#[derive(Debug, Clone)]
struct PawnModel {
    new_id: i32,
    dff_file: String,
    txd_file: Option<String>,
}

/// Hapus komentar `//` dan `/* */` di luar string literal.
fn strip_pawn_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let mut out = String::with_capacity(src.len());
    let mut i = 0;
    let mut in_string = false;
    while i < bytes.len() {
        let c = bytes[i] as char;
        if in_string {
            // Salin char UTF-8 utuh (nama file non-ASCII tidak rusak).
            let ch_len = src[i..].chars().next().map(|ch| ch.len_utf8()).unwrap_or(1);
            out.push_str(&src[i..i + ch_len]);
            if c == '\\' && i + 1 < bytes.len() {
                let next_len = src[i + 1..]
                    .chars()
                    .next()
                    .map(|ch| ch.len_utf8())
                    .unwrap_or(1);
                out.push_str(&src[i + 1..i + 1 + next_len]);
                i += 1 + next_len;
                continue;
            }
            if c == '"' {
                in_string = false;
            }
            i += ch_len;
        } else if c == '"' {
            in_string = true;
            out.push(c);
            i += 1;
        } else if c == '/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
        } else if c == '/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                if bytes[i] == b'\n' {
                    out.push('\n');
                }
                i += 1;
            }
            i = (i + 2).min(bytes.len());
        } else {
            // Byte non-ASCII di luar string: salin apa adanya per byte
            // lewat char latin-1 tidak aman; pakai potongan UTF-8 asli.
            let ch_len = src[i..].chars().next().map(|ch| ch.len_utf8()).unwrap_or(1);
            out.push_str(&src[i..i + ch_len]);
            i += ch_len;
        }
    }
    out
}

fn split_pawn_args(inner: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut cur = String::new();
    let mut depth = 0i32;
    let mut in_string = false;
    let mut chars = inner.chars().peekable();
    while let Some(c) = chars.next() {
        if in_string {
            cur.push(c);
            if c == '\\' {
                if let Some(n) = chars.next() {
                    cur.push(n);
                }
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        match c {
            '"' => {
                in_string = true;
                cur.push(c);
            }
            '(' | '[' => {
                depth += 1;
                cur.push(c);
            }
            ')' | ']' => {
                depth -= 1;
                cur.push(c);
            }
            ',' if depth == 0 => {
                args.push(cur.trim().to_string());
                cur = String::new();
            }
            _ => cur.push(c),
        }
    }
    if !cur.trim().is_empty() || !args.is_empty() {
        args.push(cur.trim().to_string());
    }
    args
}

fn parse_pawn_int(arg: &str) -> Option<i32> {
    let t = arg.trim();
    let (sign, rest) = if let Some(r) = t.strip_prefix('-') {
        (-1i64, r.trim())
    } else if let Some(r) = t.strip_prefix('+') {
        (1i64, r.trim())
    } else {
        (1i64, t)
    };
    let value = if let Some(hex) = rest.strip_prefix("0x").or_else(|| rest.strip_prefix("0X")) {
        i64::from_str_radix(hex, 16).ok()?
    } else {
        rest.parse::<i64>().ok()?
    };
    i32::try_from(sign * value).ok()
}

fn parse_pawn_string(arg: &str) -> Option<String> {
    let t = arg.trim();
    let inner = t.strip_prefix('"')?.strip_suffix('"')?;
    let mut out = String::with_capacity(inner.len());
    let mut chars = inner.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some(other) => out.push(other),
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    Some(out)
}

/// Parse `AddSimpleModel(virtualworld, baseid, newid, "dff", "txd")`
/// dan `AddSimpleModelTimed(..., timeon, timeoff)`.
fn parse_pawn_models(src: &str, source_label: &str, diagnostics: &mut Vec<String>) -> Vec<PawnModel> {
    let clean = strip_pawn_comments(src);
    let mut out = Vec::new();
    for func in ["AddSimpleModelTimed", "AddSimpleModel"] {
        let mut search_from = 0usize;
        while let Some(rel) = clean[search_from..].find(func) {
            let start = search_from + rel;
            let after = start + func.len();
            search_from = after;
            // Batas kata: bukan bagian identifier lain (mis. MyAddSimpleModel),
            // dan AddSimpleModel tidak boleh menangkap AddSimpleModelTimed.
            let prev_ok = start == 0
                || !clean.as_bytes()[start - 1].is_ascii_alphanumeric()
                    && clean.as_bytes()[start - 1] != b'_';
            let next_ok = clean[after..]
                .chars()
                .next()
                .map(|c| !(c.is_ascii_alphanumeric() || c == '_'))
                .unwrap_or(true);
            if !prev_ok || !next_ok {
                continue;
            }
            let rest = clean[after..].trim_start();
            let Some(inner_start_rel) = clean[after..].find('(') else {
                continue;
            };
            if !rest.starts_with('(') {
                continue;
            }
            let inner_start = after + inner_start_rel + 1;
            // Kurung tutup pasangan, sadar string.
            let mut depth = 1i32;
            let mut in_string = false;
            let mut end = None;
            let mut idx = inner_start;
            let bytes = clean.as_bytes();
            while idx < bytes.len() {
                let c = bytes[idx] as char;
                if in_string {
                    if c == '\\' {
                        idx += 1;
                    } else if c == '"' {
                        in_string = false;
                    }
                } else if c == '"' {
                    in_string = true;
                } else if c == '(' {
                    depth += 1;
                } else if c == ')' {
                    depth -= 1;
                    if depth == 0 {
                        end = Some(idx);
                        break;
                    }
                }
                idx += 1;
            }
            let Some(end) = end else {
                diagnostics.push(format!("{source_label}: {func}( tanpa kurung tutup"));
                continue;
            };
            let args = split_pawn_args(&clean[inner_start..end]);
            if args.len() < 5 {
                diagnostics.push(format!(
                    "{source_label}: {func} dengan {} argumen (perlu minimal 5), dilewati",
                    args.len()
                ));
                continue;
            }
            let Some(new_id) = parse_pawn_int(&args[2]) else {
                diagnostics.push(format!(
                    "{source_label}: {func} newid '{}' bukan angka literal, dilewati",
                    args[2]
                ));
                continue;
            };
            let Some(dff_file) = parse_pawn_string(&args[3]) else {
                diagnostics.push(format!(
                    "{source_label}: {func} argumen dff '{}' bukan string literal, dilewati",
                    args[3]
                ));
                continue;
            };
            let txd_file = parse_pawn_string(&args[4]);
            if new_id >= 0 {
                diagnostics.push(format!(
                    "{source_label}: {func} newid {new_id} untuk '{dff_file}' tidak negatif; \
                     model custom DL/open.mp memakai newid negatif"
                ));
            }
            out.push(PawnModel { new_id, dff_file, txd_file });
        }
    }
    out
}

// ------------------------------------------------------- collision reading

fn is_container(kind: u32) -> bool {
    matches!(
        kind,
        0x10 | 0x1A | 0x0F | 0x14 | 0x0E | 0x08 | 0x07 | 0x06 | CHUNK_EXTENSION
    )
}

/// Payload chunk `0x253F2FF` pertama di pohon chunk DFF, bila ada.
fn embedded_col_bytes(buf: &[u8]) -> Option<Vec<u8>> {
    fn walk(buf: &[u8], chunk: &Chunk) -> Option<Vec<u8>> {
        if chunk.kind == CHUNK_EMBEDDED_COL {
            return Some(chunk.data(buf).to_vec());
        }
        if !is_container(chunk.kind) {
            return None;
        }
        for child in read_children(buf, chunk, MODE).ok()? {
            if let Some(found) = walk(buf, &child) {
                return Some(found);
            }
        }
        None
    }
    let root = read_chunk(buf, 0, MODE).ok()?;
    walk(buf, &root)
}

/// Mesh (vertices/faces) dari bytes COL; model bernama sama dengan
/// stem didahulukan, selain itu model pertama yang body-nya valid.
fn col_mesh(bytes: &[u8], stem: &str) -> Option<(Vec<[f32; 3]>, Vec<[u32; 3]>)> {
    let archive = col::parse(bytes).ok()?;
    let pick = archive
        .models
        .iter()
        .find(|m| m.name.eq_ignore_ascii_case(stem) && m.body.is_some())
        .or_else(|| archive.models.iter().find(|m| m.body.is_some()))?;
    let body = pick.body.as_ref()?;
    let faces = body
        .faces
        .iter()
        .map(|f| [f.indices[0] as u32, f.indices[1] as u32, f.indices[2] as u32])
        .collect();
    Some((body.vertices.clone(), faces))
}

/// (source, faces) untuk scan; `diagnostics` diisi bila collision ada
/// tapi tidak terbaca.
fn collision_summary(
    folder: &Path,
    stem: &str,
    dff_bytes: &[u8],
    diagnostics: &mut Vec<String>,
) -> (String, usize) {
    if let Some(col_bytes) = embedded_col_bytes(dff_bytes) {
        if let Some((_, faces)) = col_mesh(&col_bytes, stem) {
            return ("embedded".to_string(), faces.len());
        }
        diagnostics.push(format!(
            "{stem}.dff: COL tertanam ada tapi tidak terbaca, mencoba file .col pasangan"
        ));
    }
    if let Some((col_name, col_path)) = find_file(folder, stem, "col") {
        match std::fs::read(&col_path) {
            Ok(bytes) => {
                if let Some((_, faces)) = col_mesh(&bytes, stem) {
                    return ("col_file".to_string(), faces.len());
                }
                diagnostics.push(format!("{col_name}: tidak ada model COL yang terbaca"));
            }
            Err(e) => diagnostics.push(format!("{col_name}: gagal dibaca: {e}")),
        }
    }
    ("none".to_string(), 0)
}

// ------------------------------------------------------------------- scan

pub fn scan_folder(folder: &str, pawn_path: Option<&str>) -> AppResult<CustomModelsScan> {
    let folder_buf = folder_path(folder)?;
    let mut diagnostics = Vec::new();

    // Sumber Pawn: file eksplisit, atau semua *.pwn di folder.
    let mut pawn_models: Vec<PawnModel> = Vec::new();
    match pawn_path.map(str::trim).filter(|p| !p.is_empty()) {
        Some(pawn) => {
            let pawn_buf = PathBuf::from(pawn);
            if !pawn_buf.is_file() {
                return Err(invalid(format!("file Pawn tidak ditemukan: {pawn}")));
            }
            let src = std::fs::read_to_string(&pawn_buf)?;
            let label = pawn_buf
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| pawn.to_string());
            pawn_models = parse_pawn_models(&src, &label, &mut diagnostics);
        }
        None => {
            for (name, path) in list_files(&folder_buf)? {
                if has_ext(&name, "pwn") {
                    match std::fs::read_to_string(&path) {
                        Ok(src) => {
                            pawn_models.extend(parse_pawn_models(&src, &name, &mut diagnostics))
                        }
                        Err(e) => diagnostics.push(format!("{name}: gagal dibaca: {e}")),
                    }
                }
            }
        }
    }

    // Peta stem DFF (lowercase) -> entri Pawn pertama; duplikat dilaporkan.
    let mut by_stem: HashMap<String, PawnModel> = HashMap::new();
    let mut seen_ids: HashMap<i32, String> = HashMap::new();
    for pm in pawn_models {
        let stem = file_stem_lower(
            Path::new(&pm.dff_file)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .as_deref()
                .unwrap_or(&pm.dff_file),
        );
        if let Some(prev) = seen_ids.get(&pm.new_id) {
            diagnostics.push(format!(
                "newid {} dipakai dua model: '{prev}' dan '{}'",
                pm.new_id, pm.dff_file
            ));
        } else {
            seen_ids.insert(pm.new_id, pm.dff_file.clone());
        }
        if by_stem.contains_key(&stem) {
            diagnostics.push(format!(
                "AddSimpleModel ganda untuk '{stem}.dff'; entri pertama dipakai"
            ));
        } else {
            by_stem.insert(stem, pm);
        }
    }

    let mut models = Vec::new();
    let mut found_stems: HashSet<String> = HashSet::new();
    for (file_name, path) in list_files(&folder_buf)? {
        if !has_ext(&file_name, "dff") {
            continue;
        }
        let stem = file_name[..file_name.len() - 4].to_string();
        let stem_lower = stem.to_ascii_lowercase();
        found_stems.insert(stem_lower.clone());
        let pawn = by_stem.get(&stem_lower);

        let (geometry_count, vertex_count, triangle_count, collision_source, collision_faces) =
            match std::fs::read(&path) {
                Ok(bytes) => {
                    let (source, faces) =
                        collision_summary(&folder_buf, &stem, &bytes, &mut diagnostics);
                    match dff::parse(&bytes) {
                        Ok(parsed) => (
                            parsed.geometries.len(),
                            parsed.geometries.iter().map(|g| g.positions.len()).sum(),
                            parsed.geometries.iter().map(|g| g.triangles.len()).sum(),
                            source,
                            faces,
                        ),
                        Err(e) => {
                            diagnostics.push(format!("{file_name}: DFF tidak terbaca: {e}"));
                            (0, 0, 0, source, faces)
                        }
                    }
                }
                Err(e) => {
                    diagnostics.push(format!("{file_name}: gagal dibaca: {e}"));
                    (0, 0, 0, "none".to_string(), 0)
                }
            };

        // TXD: yang disebut Pawn bila file-nya ada, selain itu pasangan stem.
        let mut txd_file = None;
        if let Some(pm) = pawn {
            if let Some(txd_name) = &pm.txd_file {
                let base = Path::new(txd_name)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| txd_name.clone());
                let txd_stem = file_stem_lower(&base);
                if let Some((found, _)) = find_file(&folder_buf, &txd_stem, "txd") {
                    txd_file = Some(found);
                } else {
                    diagnostics.push(format!(
                        "{stem}: TXD '{txd_name}' dari Pawn tidak ada di folder"
                    ));
                }
            }
        }
        if txd_file.is_none() {
            txd_file = find_file(&folder_buf, &stem, "txd").map(|(n, _)| n);
        }
        if stem.chars().count() > MAX_MODEL_NAME {
            diagnostics.push(format!(
                "{file_name}: nama model {} karakter, melebihi batas {MAX_MODEL_NAME} SA/DL",
                stem.chars().count()
            ));
        }

        models.push(CustomModelInfo {
            new_id: pawn.map(|pm| pm.new_id),
            name: stem,
            dff_file: file_name,
            txd_file,
            geometry_count,
            vertex_count,
            triangle_count,
            collision_source,
            collision_faces,
        });
    }

    for (stem, pm) in &by_stem {
        if !found_stems.contains(stem) {
            diagnostics.push(format!(
                "Pawn mendaftarkan '{}' (newid {}) tapi file DFF tidak ada di folder",
                pm.dff_file, pm.new_id
            ));
        }
    }
    diagnostics.sort();
    diagnostics.dedup();

    Ok(CustomModelsScan {
        folder: folder.trim().to_string(),
        models,
        diagnostics,
    })
}

// ---------------------------------------------------------------- payload

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for triple in data.chunks(3) {
        let b = [triple[0], *triple.get(1).unwrap_or(&0), *triple.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if triple.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if triple.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

/// Normal halus dari segitiga, hanya bila geometry tidak membawa normal.
fn compute_normals(positions: &[[f32; 3]], triangles: &[[u32; 3]]) -> Vec<[f32; 3]> {
    let mut normals = vec![[0.0f32; 3]; positions.len()];
    for tri in triangles {
        let (a, b, c) = (
            positions[tri[0] as usize],
            positions[tri[1] as usize],
            positions[tri[2] as usize],
        );
        let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let n = [
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
        ];
        for &i in tri {
            for k in 0..3 {
                normals[i as usize][k] += n[k];
            }
        }
    }
    for n in &mut normals {
        let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        if len > 0.0 {
            for k in 0..3 {
                n[k] /= len;
            }
        } else {
            *n = [0.0, 0.0, 1.0];
        }
    }
    normals
}

pub fn model_payload(folder: &str, name: &str) -> AppResult<CustomModelPayload> {
    let folder_buf = folder_path(folder)?;
    let (stem, _file_name, dff_path) = resolve_dff(&folder_buf, name)?;
    let bytes = std::fs::read(&dff_path)?;
    let parsed = dff::parse(&bytes)?;

    let mut positions: Vec<f32> = Vec::new();
    let mut normals: Vec<f32> = Vec::new();
    let mut uvs: Vec<f32> = Vec::new();
    let mut indices: Vec<u32> = Vec::new();
    let mut groups: Vec<PayloadGroup> = Vec::new();
    let mut referenced: Vec<String> = Vec::new();

    for geom in &parsed.geometries {
        let vertex_offset = (positions.len() / 3) as u32;
        for p in &geom.positions {
            positions.extend_from_slice(p);
        }
        let geom_normals = if geom.normals.len() == geom.positions.len() {
            geom.normals.clone()
        } else {
            compute_normals(&geom.positions, &geom.triangles)
        };
        for n in &geom_normals {
            normals.extend_from_slice(n);
        }
        match geom.uvs.first() {
            Some(set) if set.len() == geom.positions.len() => {
                for uv in set {
                    uvs.extend_from_slice(uv);
                }
            }
            _ => uvs.resize(uvs.len() + geom.positions.len() * 2, 0.0),
        }

        // Kelompokkan segitiga per material (urutan material asli);
        // segitiga yang menunjuk material di luar daftar masuk grup
        // tanpa tekstur di akhir geometry ini.
        let mut buckets: Vec<Vec<[u32; 3]>> = vec![Vec::new(); geom.materials.len() + 1];
        for (tri, &mat) in geom.triangles.iter().zip(&geom.triangle_materials) {
            let bucket = if (mat as usize) < geom.materials.len() {
                mat as usize
            } else {
                geom.materials.len()
            };
            buckets[bucket].push(*tri);
        }
        for (mat_idx, bucket) in buckets.into_iter().enumerate() {
            if bucket.is_empty() {
                continue;
            }
            let (texture, color) = match geom.materials.get(mat_idx) {
                Some(material) => (material.texture_name.clone(), material.color),
                None => (None, [255, 255, 255, 255]),
            };
            if let Some(tex) = &texture {
                if !referenced.iter().any(|r| r.eq_ignore_ascii_case(tex)) {
                    referenced.push(tex.clone());
                }
            }
            let start = indices.len();
            for tri in &bucket {
                indices.extend(tri.iter().map(|i| i + vertex_offset));
            }
            groups.push(PayloadGroup {
                start,
                count: indices.len() - start,
                texture,
                color,
            });
        }
    }

    // Tekstur dari TXD pasangan stem, hanya yang direferensikan
    // material. Nama di hasil memakai nama referensi material supaya
    // frontend bisa join persis dengan groups[].texture.
    let mut textures = Vec::new();
    if let Some((_, txd_path)) = find_file(&folder_buf, &stem, "txd") {
        if let Ok(txd_bytes) = std::fs::read(&txd_path) {
            if let Ok(dict) = txd::parse(&txd_bytes) {
                for wanted in &referenced {
                    let Some(tex) = dict
                        .textures
                        .iter()
                        .find(|t| t.name.eq_ignore_ascii_case(wanted))
                    else {
                        continue;
                    };
                    let Some(raster) = tex.rasters.first() else { continue };
                    let end = raster.pixels_offset.saturating_add(raster.pixels_len);
                    if end > txd_bytes.len() {
                        continue;
                    }
                    let raw = &txd_bytes[raster.pixels_offset..end];
                    if let Ok(Some(rgba)) = txd::decode_rgba8(raster, raw) {
                        let png = glb::encode_png_rgba(raster.width, raster.height, &rgba);
                        textures.push(PayloadTexture {
                            name: wanted.clone(),
                            data_url: format!("data:image/png;base64,{}", base64_encode(&png)),
                        });
                    }
                }
            }
        }
    }

    Ok(CustomModelPayload {
        name: stem,
        positions,
        normals,
        uvs,
        indices,
        groups,
        textures,
    })
}

// ------------------------------------------------------------- load / save

pub fn collision_load(folder: &str, name: &str) -> AppResult<CustomCollision> {
    let folder_buf = folder_path(folder)?;
    let (stem, _file_name, dff_path) = resolve_dff(&folder_buf, name)?;
    let bytes = std::fs::read(&dff_path)?;

    if let Some(col_bytes) = embedded_col_bytes(&bytes) {
        if let Some((vertices, faces)) = col_mesh(&col_bytes, &stem) {
            return Ok(CustomCollision {
                name: stem,
                source: "embedded".to_string(),
                vertices,
                faces,
            });
        }
    }
    if let Some((_, col_path)) = find_file(&folder_buf, &stem, "col") {
        if let Ok(col_bytes) = std::fs::read(&col_path) {
            if let Some((vertices, faces)) = col_mesh(&col_bytes, &stem) {
                return Ok(CustomCollision {
                    name: stem,
                    source: "col_file".to_string(),
                    vertices,
                    faces,
                });
            }
        }
    }
    Ok(CustomCollision {
        name: stem,
        source: "none".to_string(),
        vertices: Vec::new(),
        faces: Vec::new(),
    })
}

fn chunk_bytes(kind: u32, version: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + payload.len());
    out.extend(kind.to_le_bytes());
    out.extend((payload.len() as u32).to_le_bytes());
    out.extend(version.to_le_bytes());
    out.extend(payload);
    out
}

/// Buang chunk COL tertanam di bawah `chunk` (rekursif), chunk lain
/// dipertahankan byte-wise; container hanya dibangun ulang bila ada
/// yang benar-benar berubah di dalamnya.
fn strip_embedded_col(buf: &[u8], chunk: &Chunk) -> Vec<u8> {
    let raw = &buf[chunk.start..chunk.data_end];
    if !is_container(chunk.kind) {
        return raw.to_vec();
    }
    let Ok(children) = read_children(buf, chunk, MODE) else {
        return raw.to_vec();
    };
    let mut changed = false;
    let mut payload = Vec::new();
    for child in &children {
        if child.kind == CHUNK_EMBEDDED_COL {
            changed = true;
            continue;
        }
        let rebuilt = strip_embedded_col(buf, child);
        if rebuilt.as_slice() != &buf[child.start..child.data_end] {
            changed = true;
        }
        payload.extend(rebuilt);
    }
    if changed {
        chunk_bytes(chunk.kind, chunk.version, &payload)
    } else {
        raw.to_vec()
    }
}

/// Tulis ulang DFF: ganti/sisipkan COL3 tertanam di clump extension,
/// semua chunk lain byte-wise sama, trailing bytes sesudah root
/// dipertahankan.
fn rewrite_dff_with_col(original: &[u8], col_bytes: &[u8]) -> AppResult<Vec<u8>> {
    let root = read_chunk(original, 0, MODE)?;
    if root.kind != CHUNK_CLUMP {
        return Err(AppError::Format(format!(
            "root chunk DFF 0x{:X}, bukan Clump 0x10",
            root.kind
        )));
    }
    let children = read_children(original, &root, MODE)?;

    // Clump extension tujuan: yang sudah memuat COL, selain itu
    // extension pertama, selain itu dibuat baru di akhir clump.
    let ext_has_col = |ext: &Chunk| {
        read_children(original, ext, MODE)
            .map(|kids| kids.iter().any(|k| k.kind == CHUNK_EMBEDDED_COL))
            .unwrap_or(false)
    };
    let target_ext = children
        .iter()
        .position(|c| c.kind == CHUNK_EXTENSION && ext_has_col(c))
        .or_else(|| children.iter().position(|c| c.kind == CHUNK_EXTENSION));

    let mut payload = Vec::new();
    for (i, child) in children.iter().enumerate() {
        if Some(i) == target_ext {
            let inner = read_children(original, child, MODE)?;
            let mut inner_payload = Vec::new();
            let mut replaced = false;
            for kid in &inner {
                if kid.kind == CHUNK_EMBEDDED_COL {
                    if !replaced {
                        inner_payload.extend(chunk_bytes(
                            CHUNK_EMBEDDED_COL,
                            kid.version,
                            col_bytes,
                        ));
                        replaced = true;
                    }
                    // COL tertanam ganda dibuang: hanya satu yang sah.
                    continue;
                }
                inner_payload.extend(&original[kid.start..kid.data_end]);
            }
            if !replaced {
                inner_payload.extend(chunk_bytes(CHUNK_EMBEDDED_COL, root.version, col_bytes));
            }
            payload.extend(chunk_bytes(CHUNK_EXTENSION, child.version, &inner_payload));
        } else {
            payload.extend(strip_embedded_col(original, child));
        }
    }
    if target_ext.is_none() {
        let ext_payload = chunk_bytes(CHUNK_EMBEDDED_COL, root.version, col_bytes);
        payload.extend(chunk_bytes(CHUNK_EXTENSION, root.version, &ext_payload));
    }

    let mut out = chunk_bytes(CHUNK_CLUMP, root.version, &payload);
    out.extend(&original[root.data_end..]);
    Ok(out)
}

fn is_production_path(path: &Path) -> bool {
    let normalized = path.to_string_lossy().replace('\\', "/").to_ascii_uppercase();
    normalized.contains("SERVER_SAMP_CEF")
}

pub fn collision_save(
    folder: &str,
    name: &str,
    vertices: Vec<[f32; 3]>,
    faces: Vec<[u32; 3]>,
) -> AppResult<CustomCollisionSaved> {
    let folder_buf = folder_path(folder)?;
    // Production ditolak dari path apa adanya maupun hasil canonical
    // (symlink ke production tetap tertangkap).
    if is_production_path(&folder_buf)
        || folder_buf
            .canonicalize()
            .map(|p| is_production_path(&p))
            .unwrap_or(false)
    {
        return Err(invalid(
            "folder berada di SERVER_SAMP_CEF (production); penulisan ditolak",
        ));
    }
    let stem_input = model_stem(name)?;
    if stem_input.chars().count() > MAX_MODEL_NAME {
        return Err(invalid(format!(
            "nama model '{stem_input}' {} karakter, melebihi batas {MAX_MODEL_NAME} SA/DL",
            stem_input.chars().count()
        )));
    }
    let (stem, file_name, dff_path) = resolve_dff(&folder_buf, name)?;

    // Tolak menulis di luar folder: file hasil canonical harus tetap
    // langsung di dalam folder hasil canonical (symlink keluar ditolak).
    let canonical_folder = folder_buf.canonicalize()?;
    let canonical_file = dff_path.canonicalize()?;
    if canonical_file.parent() != Some(canonical_folder.as_path()) {
        return Err(invalid(format!(
            "file {} berada di luar folder {}; penulisan ditolak",
            canonical_file.display(),
            canonical_folder.display()
        )));
    }

    if faces.is_empty() {
        return Err(invalid(
            "collision kosong (0 face) tidak ditulis; DL mewajibkan COL3 tertanam",
        ));
    }
    if vertices.is_empty() {
        return Err(invalid("collision tanpa vertex tidak ditulis"));
    }
    for (i, face) in faces.iter().enumerate() {
        if face.iter().any(|&v| v as usize >= vertices.len()) {
            return Err(invalid(format!(
                "face {i} menunjuk vertex di luar daftar ({} vertex)",
                vertices.len()
            )));
        }
    }

    let original = std::fs::read(&canonical_file)?;
    let parsed = dff::parse(&original)?;
    if parsed.geometries.len() != 1 {
        return Err(invalid(format!(
            "{file_name} punya {} geometry; model custom DL harus single geometry",
            parsed.geometries.len()
        )));
    }

    let sa = SaCollision {
        vertices: vertices.clone(),
        faces: faces
            .iter()
            .map(|indices| SaFace { indices: *indices, material: 0, light: 0 })
            .collect(),
        bounds: IrBounds::from_positions(&vertices),
        ..Default::default()
    };
    let (col_bytes, _report) = write_col(&sa, &stem, 0, ColVersion::Col3)
        .map_err(|d| invalid(format!("COL3 tidak bisa ditulis: {}", d.message)))?;

    let rewritten = rewrite_dff_with_col(&original, &col_bytes)?;

    // Verifikasi sebelum menyentuh disk: geometry/tekstur utuh dan
    // collision baru terbaca kembali persis sejumlah face masukan.
    let reparsed = dff::parse(&rewritten)?;
    let (before, after) = (&parsed.geometries[0], &reparsed.geometries[0]);
    let texture_names = |g: &dff::Geometry| {
        g.materials
            .iter()
            .map(|m| m.texture_name.clone())
            .collect::<Vec<_>>()
    };
    if reparsed.geometries.len() != 1
        || before.positions != after.positions
        || before.triangles != after.triangles
        || texture_names(before) != texture_names(after)
    {
        return Err(AppError::Format(
            "verifikasi tulis ulang DFF gagal: geometry/tekstur berubah".to_string(),
        ));
    }
    let verified_faces = embedded_col_bytes(&rewritten)
        .and_then(|b| col_mesh(&b, &stem))
        .map(|(_, f)| f.len());
    if verified_faces != Some(faces.len()) {
        return Err(AppError::Format(format!(
            "verifikasi COL3 tertanam gagal: terbaca {verified_faces:?} face, diharapkan {}",
            faces.len()
        )));
    }

    // Backup asli, tidak pernah menimpa backup lama.
    let backup_path = {
        let mut candidate = canonical_folder.join(format!("{file_name}.bak"));
        let mut suffix = 0u32;
        loop {
            match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&candidate)
            {
                Ok(mut file) => {
                    file.write_all(&original)?;
                    file.sync_all()?;
                    break candidate;
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    suffix += 1;
                    candidate = canonical_folder.join(format!("{file_name}.bak.{suffix}"));
                }
                Err(e) => return Err(e.into()),
            }
        }
    };

    // Tulis atomik: temp di folder yang sama lalu rename.
    let temp_path = canonical_folder.join(format!(
        ".{file_name}.tmp-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let write_result = (|| -> AppResult<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(&rewritten)?;
        file.sync_all()?;
        drop(file);
        if let Ok(meta) = std::fs::metadata(&canonical_file) {
            let _ = std::fs::set_permissions(&temp_path, meta.permissions());
        }
        std::fs::rename(&temp_path, &canonical_file)?;
        Ok(())
    })();
    if let Err(e) = write_result {
        let _ = std::fs::remove_file(&temp_path);
        return Err(e);
    }

    Ok(CustomCollisionSaved {
        saved_path: canonical_file.to_string_lossy().into_owned(),
        backup_path: backup_path.to_string_lossy().into_owned(),
        faces: faces.len(),
    })
}

// ------------------------------------------------------------- Tauri IPC

#[tauri::command]
pub fn custom_models_scan(
    folder: String,
    pawn_path: Option<String>,
) -> AppResult<CustomModelsScan> {
    scan_folder(&folder, pawn_path.as_deref())
}

#[tauri::command]
pub fn custom_model_payload(folder: String, name: String) -> AppResult<CustomModelPayload> {
    model_payload(&folder, &name)
}

#[tauri::command]
pub fn custom_collision_load(folder: String, name: String) -> AppResult<CustomCollision> {
    collision_load(&folder, &name)
}

#[tauri::command]
pub fn custom_collision_save(
    folder: String,
    name: String,
    vertices: Vec<[f32; 3]>,
    faces: Vec<[u32; 3]>,
) -> AppResult<CustomCollisionSaved> {
    collision_save(&folder, &name, vertices, faces)
}

// ------------------------------------------------------------------ tests

#[cfg(test)]
mod tests {
    use super::*;

    /// Part kecil ekspor bengkel Phase 18 (6.5 KB DFF, ada TXD + COL).
    const BENGKEL_PART: &str = "n_s_v15_s05_05j";

    fn bengkel_export_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("validation")
            .join("phase18")
            .join("export")
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "custom-models-test-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    /// Salin part bengkel ke folder temp dengan nama baru; `None`
    /// (test dilewati) bila ekspor bengkel tidak ada di checkout ini.
    fn copy_bengkel_part(dir: &Path, new_stem: &str) -> Option<()> {
        let src = bengkel_export_dir();
        if !src.join(format!("{BENGKEL_PART}.dff")).is_file() {
            eprintln!("dilewati: ekspor bengkel tidak ada di {}", src.display());
            return None;
        }
        for ext in ["dff", "txd"] {
            std::fs::copy(
                src.join(format!("{BENGKEL_PART}.{ext}")),
                dir.join(format!("{new_stem}.{ext}")),
            )
            .expect("copy bengkel part");
        }
        Some(())
    }

    #[test]
    fn custom_scan_parses_add_simple_model_and_timed() {
        let dir = temp_dir("scan");
        if copy_bengkel_part(&dir, "alpha").is_none() {
            return;
        }
        copy_bengkel_part(&dir, "beta");
        std::fs::write(
            dir.join("models.pwn"),
            "// AddSimpleModel(-1, 19379, -9999, \"ghost.dff\", \"ghost.txd\");\n\
             public OnFilterScriptInit() {\n\
             \x20   AddSimpleModel(-1, 19379, -2001, \"alpha.dff\", \"alpha.txd\");\n\
             \x20   AddSimpleModelTimed(-1, 19379, -2002, \"beta.dff\", \"beta.txd\", 6, 18);\n\
             \x20   AddSimpleModel(-1, 19379, -2003, \"missing.dff\", \"missing.txd\");\n\
             }\n",
        )
        .unwrap();

        // pawn_path kosong -> *.pwn di folder ditemukan sendiri.
        let scan = scan_folder(dir.to_str().unwrap(), None).expect("scan");
        assert_eq!(scan.models.len(), 2, "diagnostics: {:?}", scan.diagnostics);
        let alpha = &scan.models[0];
        assert_eq!(alpha.name, "alpha");
        assert_eq!(alpha.new_id, Some(-2001));
        assert_eq!(alpha.dff_file, "alpha.dff");
        assert_eq!(alpha.txd_file.as_deref(), Some("alpha.txd"));
        assert_eq!(alpha.geometry_count, 1);
        assert!(alpha.vertex_count > 0 && alpha.triangle_count > 0);
        assert_eq!(alpha.collision_source, "embedded");
        assert!(alpha.collision_faces > 0);
        assert_eq!(scan.models[1].new_id, Some(-2002), "AddSimpleModelTimed");
        assert!(
            scan.diagnostics.iter().any(|d| d.contains("missing.dff")),
            "model Pawn tanpa file dilaporkan: {:?}",
            scan.diagnostics
        );
        assert!(
            !scan.diagnostics.iter().any(|d| d.contains("ghost")),
            "baris komentar tidak diparse: {:?}",
            scan.diagnostics
        );

        // pawn_path eksplisit juga bekerja.
        let pawn = dir.join("models.pwn");
        let scan2 = scan_folder(dir.to_str().unwrap(), Some(pawn.to_str().unwrap()))
            .expect("scan pawn eksplisit");
        assert_eq!(scan2.models[0].new_id, Some(-2001));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn custom_payload_has_geometry_groups_and_textures() {
        let dir = temp_dir("payload");
        if copy_bengkel_part(&dir, "alpha").is_none() {
            return;
        }
        let payload = model_payload(dir.to_str().unwrap(), "alpha").expect("payload");
        assert_eq!(payload.name, "alpha");
        assert!(!payload.positions.is_empty());
        assert_eq!(payload.positions.len() % 3, 0);
        assert_eq!(payload.normals.len(), payload.positions.len());
        assert_eq!(payload.uvs.len(), payload.positions.len() / 3 * 2);
        assert!(!payload.indices.is_empty());
        let grouped: usize = payload.groups.iter().map(|g| g.count).sum();
        assert_eq!(grouped, payload.indices.len(), "semua index masuk grup");
        let vertex_count = (payload.positions.len() / 3) as u32;
        assert!(payload.indices.iter().all(|&i| i < vertex_count));
        assert!(
            !payload.textures.is_empty(),
            "tekstur TXD pasangan harus ter-decode"
        );
        for tex in &payload.textures {
            assert!(tex.data_url.starts_with("data:image/png;base64,"), "{}", tex.name);
            assert!(tex.data_url.len() > 100);
        }
        // Setiap grup bertekstur yang ter-decode bisa di-join persis.
        for group in &payload.groups {
            if let Some(tex) = &group.texture {
                assert!(
                    payload.textures.iter().any(|t| &t.name == tex)
                        || payload.textures.iter().any(|t| t.name.eq_ignore_ascii_case(tex)),
                    "grup tekstur '{tex}' tanpa payload tekstur"
                );
            }
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn custom_collision_load_from_bengkel_export() {
        let dir = bengkel_export_dir();
        if !dir.join(format!("{BENGKEL_PART}.dff")).is_file() {
            eprintln!("dilewati: ekspor bengkel tidak ada di {}", dir.display());
            return;
        }
        let loaded = collision_load(dir.to_str().unwrap(), BENGKEL_PART).expect("load bengkel");
        assert_eq!(loaded.source, "embedded");
        assert!(!loaded.vertices.is_empty());
        assert!(!loaded.faces.is_empty());
        assert!(loaded
            .faces
            .iter()
            .all(|f| f.iter().all(|&v| (v as usize) < loaded.vertices.len())));
    }

    #[test]
    fn custom_collision_load_falls_back_to_col_file() {
        let dir = temp_dir("colfile");
        if copy_bengkel_part(&dir, "alpha").is_none() {
            return;
        }
        // Buang clump extension (COL tertanam) dari salinan DFF.
        let original = std::fs::read(dir.join("alpha.dff")).unwrap();
        let root = read_chunk(&original, 0, MODE).unwrap();
        let mut payload = Vec::new();
        for child in read_children(&original, &root, MODE).unwrap() {
            if child.kind != CHUNK_EXTENSION {
                payload.extend(&original[child.start..child.data_end]);
            }
        }
        std::fs::write(
            dir.join("alpha.dff"),
            chunk_bytes(CHUNK_CLUMP, root.version, &payload),
        )
        .unwrap();
        // File .col pasangan dengan mesh segitiga tunggal.
        let sa = SaCollision {
            vertices: vec![[0.0, 0.0, 0.0], [2.0, 0.0, 0.0], [0.0, 2.0, 0.0]],
            faces: vec![SaFace { indices: [0, 1, 2], material: 0, light: 0 }],
            bounds: IrBounds::from_positions(&[[0.0, 0.0, 0.0], [2.0, 2.0, 0.0]]),
            ..Default::default()
        };
        let (col_bytes, _) = write_col(&sa, "alpha", 0, ColVersion::Col3).unwrap();
        std::fs::write(dir.join("alpha.col"), col_bytes).unwrap();

        let loaded = collision_load(dir.to_str().unwrap(), "alpha").expect("load col_file");
        assert_eq!(loaded.source, "col_file");
        assert_eq!(loaded.faces, vec![[0, 1, 2]]);
        assert_eq!(loaded.vertices.len(), 3);

        let scan = scan_folder(dir.to_str().unwrap(), None).expect("scan col_file");
        assert_eq!(scan.models[0].collision_source, "col_file");
        assert_eq!(scan.models[0].collision_faces, 1);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn custom_collision_save_round_trip_preserves_geometry_and_texture() {
        let dir = temp_dir("save");
        if copy_bengkel_part(&dir, "alpha").is_none() {
            return;
        }
        let original_dff = std::fs::read(dir.join("alpha.dff")).unwrap();
        let original_txd = std::fs::read(dir.join("alpha.txd")).unwrap();
        let before = model_payload(dir.to_str().unwrap(), "alpha").expect("payload sebelum");

        // Box 1x1x1 sebagai collision baru.
        let vertices = vec![
            [0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0], [0.0, 1.0, 0.0],
            [0.0, 0.0, 1.0], [1.0, 0.0, 1.0], [1.0, 1.0, 1.0], [0.0, 1.0, 1.0],
        ];
        let faces = vec![
            [0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6],
            [0, 4, 5], [0, 5, 1], [1, 5, 6], [1, 6, 2],
            [2, 6, 7], [2, 7, 3], [3, 7, 4], [3, 4, 0],
        ];
        let saved = collision_save(
            dir.to_str().unwrap(),
            "alpha",
            vertices.clone(),
            faces.clone(),
        )
        .expect("save");
        assert_eq!(saved.faces, 12);
        assert_eq!(
            std::fs::read(&saved.backup_path).unwrap(),
            original_dff,
            "backup = file asli persis"
        );
        assert_eq!(
            std::fs::read(dir.join("alpha.txd")).unwrap(),
            original_txd,
            "TXD tidak disentuh"
        );

        // Geometry + tekstur utuh, collision berubah sesuai masukan.
        let after = model_payload(dir.to_str().unwrap(), "alpha").expect("payload sesudah");
        assert_eq!(before.positions, after.positions);
        assert_eq!(before.indices, after.indices);
        assert_eq!(before.textures.len(), after.textures.len());
        let loaded = collision_load(dir.to_str().unwrap(), "alpha").expect("load sesudah");
        assert_eq!(loaded.source, "embedded");
        assert_eq!(loaded.faces, faces);
        assert_eq!(loaded.vertices, vertices);

        // Save kedua: backup lama tidak ditimpa, sufiks angka dipakai.
        let saved2 = collision_save(
            dir.to_str().unwrap(),
            "alpha.dff",
            vertices,
            vec![[0, 1, 2]],
        )
        .expect("save kedua");
        assert!(saved2.backup_path.ends_with("alpha.dff.bak.1"), "{}", saved2.backup_path);
        assert_eq!(
            std::fs::read(dir.join("alpha.dff.bak")).unwrap(),
            original_dff,
            "backup pertama tetap utuh"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn custom_collision_save_rejects_production_and_bad_names() {
        let dir = temp_dir("prod");
        let prod = dir.join("SERVER_SAMP_CEF").join("models");
        std::fs::create_dir_all(&prod).unwrap();
        if copy_bengkel_part(&prod, "alpha").is_none() {
            return;
        }
        let before = std::fs::read(prod.join("alpha.dff")).unwrap();
        let err = collision_save(
            prod.to_str().unwrap(),
            "alpha",
            vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
            vec![[0, 1, 2]],
        )
        .expect_err("production harus ditolak");
        assert!(err.to_string().contains("SERVER_SAMP_CEF"), "{err}");
        assert_eq!(std::fs::read(prod.join("alpha.dff")).unwrap(), before);
        assert!(!prod.join("alpha.dff.bak").exists(), "tidak ada backup di production");

        // Nama > 24 dan traversal ditolak sebelum menulis apa pun.
        let ok_dir = temp_dir("badname");
        copy_bengkel_part(&ok_dir, "alpha");
        let tri_v = vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]];
        assert!(collision_save(
            ok_dir.to_str().unwrap(),
            "nama_model_yang_jauh_lebih_dari_24_karakter",
            tri_v.clone(),
            vec![[0, 1, 2]],
        )
        .is_err());
        assert!(collision_save(
            ok_dir.to_str().unwrap(),
            "../alpha",
            tri_v,
            vec![[0, 1, 2]],
        )
        .is_err());
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&ok_dir).ok();
    }
}
