use super::inflate::{inflate, InflateError};
use super::resource::{decompress_rsc7, inspect_resource, ResourceKind};
use super::rpf::{extract_file_entry, is_safe_entry_name, parse_rpf, RpfEntryKind, ENCRYPTION_OPEN};
use super::SupportStatus;

fn hex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

#[test]
fn inflate_dynamic_huffman_known_stream() {
    // zlib raw-deflate of b"Hello GTA V resource framework! " * 20.
    let stream = hex("f348cdc9c957700f71540853284a2dce2f2d4a4e55482b4acc4d2dcf2fca5654f018951f95a7a13c00");
    let out = inflate(&stream, 1 << 20).unwrap();
    assert_eq!(out, b"Hello GTA V resource framework! ".repeat(20));
}

#[test]
fn inflate_stored_block_and_cap_and_truncation() {
    // Final stored block: 0x01, LEN=5, NLEN, "hello".
    let stream = [1u8, 5, 0, 0xfa, 0xff, b'h', b'e', b'l', b'l', b'o'];
    assert_eq!(inflate(&stream, 100).unwrap(), b"hello");
    assert_eq!(inflate(&stream, 4), Err(InflateError::OutputTooLarge(4)));
    assert_eq!(inflate(&stream[..7], 100), Err(InflateError::Truncated));
    let bad_nlen = [1u8, 5, 0, 0, 0, b'h', b'e', b'l', b'l', b'o'];
    assert_eq!(inflate(&bad_nlen, 100), Err(InflateError::BadStoredLength));
}

fn rsc7(version: u32, payload_deflate: &[u8]) -> Vec<u8> {
    let mut v = Vec::new();
    v.extend_from_slice(b"RSC7");
    v.extend_from_slice(&version.to_le_bytes());
    v.extend_from_slice(&0x0800_0004u32.to_le_bytes());
    v.extend_from_slice(&0x2000_0000u32.to_le_bytes());
    v.extend_from_slice(payload_deflate);
    v
}

#[test]
fn rsc7_container_inspect_and_decompress() {
    let stream = [1u8, 5, 0, 0xfa, 0xff, b'h', b'e', b'l', b'l', b'o'];
    let data = rsc7(165, &stream);
    let info = inspect_resource("model.ydr", &data);
    assert_eq!(info.kind, ResourceKind::Drawable);
    assert_eq!(info.status, SupportStatus::PartiallySupported);
    assert_eq!(info.header.unwrap().version, 165);
    assert_eq!(info.decompressed_bytes, Some(5));
    let (header, payload) = decompress_rsc7(&data).unwrap();
    assert_eq!(header.version, 165);
    assert_eq!(payload, b"hello");
}

#[test]
fn resource_bad_magic_psin_and_cwxml() {
    assert_eq!(inspect_resource("x.ydr", b"NOPE123456789012").status, SupportStatus::Malformed);
    let psin = inspect_resource("_manifest.ymf", b"PSIN\0\0\x04\x10rest");
    assert_eq!(psin.kind, ResourceKind::Manifest);
    assert_eq!(psin.status, SupportStatus::HeaderOnly);
    let xml = inspect_resource("model.ydr.xml", b"<?xml version=\"1.0\"?>\n<Drawable><Name>x</Name></Drawable>");
    assert_eq!(xml.kind, ResourceKind::Drawable);
    assert_eq!(xml.status, SupportStatus::PartiallySupported);
    let ymap = inspect_resource("a.ymap.xml", b"<CMapData><name>a</name></CMapData>");
    assert_eq!(ymap.kind, ResourceKind::MapData);
    assert_eq!(ResourceKind::from_extension("a.YTYP"), ResourceKind::MapTypes);
}

/// Build a synthetic unencrypted RPF7: root dir + stored file +
/// deflated file + resource entry + traversal-named file.
fn synthetic_rpf(encryption: u32) -> Vec<u8> {
    let names: &[u8] = b"root\0hello.txt\0packed.bin\0model.ydr\0../evil.txt\0";
    let name_off = |needle: &[u8]| names.windows(needle.len()).position(|w| w == needle).unwrap() as u32;
    let hello = b"hello rpf";
    let packed_plain = b"Hello GTA V resource framework! ".repeat(20);
    let packed = hex("f348cdc9c957700f71540853284a2dce2f2d4a4e55482b4acc4d2dcf2fca5654f018951f95a7a13c00");
    let entries: [(u32, u32, u32, u32); 5] = [
        (name_off(b"root"), 0x7FFF_FF00, 1, 4), // directory, children 1..5
        (name_off(b"hello.txt"), hello.len() as u32, 2, hello.len() as u32), // data at 1024
        (name_off(b"packed.bin"), packed.len() as u32, 3, packed_plain.len() as u32), // at 1536
        (name_off(b"model.ydr"), 0x8000_0000 | 100, 4, 0), // resource at 2048
        (name_off(b"../evil.txt"), 4, 5, 4),    // traversal name at 2560
    ];
    let mut v = Vec::new();
    v.extend_from_slice(b"RPF7");
    v.extend_from_slice(&(entries.len() as u32).to_le_bytes());
    v.extend_from_slice(&(names.len() as u32).to_le_bytes());
    v.extend_from_slice(&encryption.to_le_bytes());
    for e in entries {
        for w in [e.0, e.1, e.2, e.3] {
            v.extend_from_slice(&w.to_le_bytes());
        }
    }
    v.extend_from_slice(names);
    v.resize(1024, 0);
    v.extend_from_slice(hello);
    v.resize(1536, 0);
    v.extend_from_slice(&packed);
    v.resize(2048, 0);
    v.resize(2148, 0xAB);
    v.resize(2560, 0);
    v.extend_from_slice(b"evil");
    v
}

#[test]
fn rpf_synthetic_toc_and_extraction() {
    let data = synthetic_rpf(ENCRYPTION_OPEN);
    let archive = parse_rpf(&data);
    assert_eq!(archive.status, SupportStatus::Unverified); // no real sample yet
    assert_eq!(archive.entries.len(), 5);
    assert_eq!(archive.entries[0].kind, RpfEntryKind::Directory);
    assert_eq!(archive.entries[0].entries_count, 4);
    assert_eq!(archive.entries[1].name, "hello.txt");
    assert_eq!(extract_file_entry(&data, &archive.entries[1]).unwrap(), b"hello rpf");
    assert_eq!(
        extract_file_entry(&data, &archive.entries[2]).unwrap(),
        b"Hello GTA V resource framework! ".repeat(20)
    );
    assert_eq!(archive.entries[3].kind, RpfEntryKind::Resource);
    assert!(extract_file_entry(&data, &archive.entries[3]).is_err());
    // Traversal name: flagged in TOC and extraction refused.
    assert!(archive.entries[4].diagnostics.iter().any(|d| d.code == "unsafe_entry_name"));
    assert!(extract_file_entry(&data, &archive.entries[4]).is_err());
    assert!(!is_safe_entry_name("../evil.txt"));
    assert!(is_safe_entry_name("stream/model.ydr"));
}

#[test]
fn rpf_encrypted_bad_magic_truncated_oversized() {
    let encrypted = parse_rpf(&synthetic_rpf(0x0FEF_FFFF));
    assert_eq!(encrypted.status, SupportStatus::Unsupported);
    assert!(encrypted.entries.is_empty());
    assert_eq!(parse_rpf(b"RPF6................").status, SupportStatus::Malformed);
    let mut truncated = synthetic_rpf(ENCRYPTION_OPEN);
    truncated.truncate(40);
    assert_eq!(parse_rpf(&truncated).status, SupportStatus::Malformed);
    let mut huge = synthetic_rpf(ENCRYPTION_OPEN);
    huge[4..8].copy_from_slice(&u32::MAX.to_le_bytes());
    assert_eq!(parse_rpf(&huge).status, SupportStatus::Malformed);
    // Entry pointing past EOF is flagged, not trusted.
    let mut oob = synthetic_rpf(ENCRYPTION_OPEN);
    oob[16 + 16 + 8..16 + 16 + 12].copy_from_slice(&999_999u32.to_le_bytes());
    let archive = parse_rpf(&oob);
    assert!(archive.entries[1].diagnostics.iter().any(|d| d.code == "entry_out_of_bounds"));
    assert!(extract_file_entry(&oob, &archive.entries[1]).is_err());
}

/// Real-sample probe: set GTA5_SAMPLE_DIR to a folder of GTA V stream
/// files (read-only) and run with --ignored. Every RSC7 file found
/// must container-parse and inflate exactly.
#[test]
#[ignore]
fn probe_real_rsc7_samples() {
    let dir = std::env::var("GTA5_SAMPLE_DIR").expect("set GTA5_SAMPLE_DIR");
    let mut checked = 0;
    let mut stack = vec![std::path::PathBuf::from(dir)];
    while let Some(p) = stack.pop() {
        for entry in std::fs::read_dir(&p).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().map_or(false, |e| {
                matches!(e.to_str(), Some("ydr" | "ydd" | "ytd" | "yft" | "ybn" | "ymap" | "ytyp"))
            }) {
                let data = std::fs::read(&path).unwrap();
                let name = path.file_name().unwrap().to_string_lossy().into_owned();
                let info = inspect_resource(&name, &data);
                assert_eq!(info.status, SupportStatus::PartiallySupported, "{name}: {:?}", info.diagnostics);
                assert!(info.decompressed_bytes.unwrap() > 0);
                checked += 1;
            }
        }
    }
    assert!(checked > 0, "no RSC7 samples found");
    println!("RSC7 samples inflated exactly: {checked}");
}
