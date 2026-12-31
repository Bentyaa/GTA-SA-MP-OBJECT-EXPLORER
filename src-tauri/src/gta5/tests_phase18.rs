//! Phase 18 stage 1 tests: RSC7 segment-size formula, bounded reader,
//! binary YTD decoder. Synthetic fixtures are built byte-by-byte from
//! the layout proven on bengkel_free2; the real-corpus probe is
//! ignored and env-gated like the Phase 17 harness.

use super::model::ParsedResource;
use super::resource::{decompress_rsc7, Rsc7Header};
use super::rsc7bin::{joaat, segment_size, Reader, Segment, Segments, VirtualPtr};
use super::ytdbin::{parse_ytd_binary, parse_ytd_binary_detailed, PixelRefStatus};
use super::SupportStatus;

#[test]
fn segment_size_matches_bengkel_flags() {
    // (flags, proven size) pairs read from real bengkel headers.
    let cases: [(u32, u64); 10] = [
        (0x0008_0001, 65_536),     // ytd system
        (0xd120_0008, 34_603_008), // ytd graphics
        (0xa004_0080, 49_152),     // door ydr system
        (0x5000_00c3, 1_310_720),  // door ydr graphics
        (0xa204_0001, 36_864),     // lamp ydr system (not 8 KiB multiple)
        (0x2002_0800, 24_576),     // noyagarage ybn system
        (0xb000_0000, 0),          // ybn graphics (empty)
        (0x0800_0004, 8_192),      // noyagarage ymap system
        (0x0c00_0005, 49_152),     // strm ymap system
        (0xa306_0013, 1_294_336),  // shell ydr system
    ];
    for (flags, size) in cases {
        assert_eq!(segment_size(flags), size, "flags 0x{flags:08x}");
    }
    // Bits 28..31 do not affect the size.
    assert_eq!(segment_size(0x0800_0004), segment_size(0xf800_0004));
}

#[test]
fn split_rejects_size_mismatch() {
    let header = Rsc7Header { version: 2, system_flags: 0x0800_0004, graphics_flags: 0x2000_0000 };
    assert!(Segments::split(&header, &[0u8; 8192]).is_ok());
    let err = Segments::split(&header, &[0u8; 100]).unwrap_err();
    assert_eq!(err.code, "rsc7_segment_size_mismatch");
}

#[test]
fn reader_bounds_pointers_and_strings() {
    let system = {
        let mut s = vec![0u8; 256];
        s[0x40..0x44].copy_from_slice(&0x5000_0080u32.to_le_bytes()); // -> sys 0x80
        s[0x48..0x4c].copy_from_slice(&0x6000_0010u32.to_le_bytes()); // -> gfx 0x10
        s[0x50..0x54].copy_from_slice(&0x7000_0000u32.to_le_bytes()); // bad tag
        s[0x58..0x5c].copy_from_slice(&0x5000_0100u32.to_le_bytes()); // oob (=len)
        s[0x60..0x64].copy_from_slice(&0x5000_0080u32.to_le_bytes());
        s[0x64..0x68].copy_from_slice(&1u32.to_le_bytes()); // high nonzero
        s[0x80..0x86].copy_from_slice(b"hello\0");
        s[0x90..0x94].copy_from_slice(&[0xff, 0xfe, 0, 0]); // not utf8
        s
    };
    let graphics = vec![0u8; 64];
    let reader = Reader::new(Segments { system: &system, graphics: &graphics });

    let p = reader.ptr(Segment::System, 0x40, Segment::System, "t.ptr").unwrap();
    assert_eq!(p, VirtualPtr { segment: Segment::System, offset: 0x80 });
    assert_eq!(reader.cstring(p, "t.name").unwrap(), "hello");
    assert_eq!(
        reader.ptr(Segment::System, 0x48, Segment::System, "t.ptr").unwrap_err().code,
        "rsc7_pointer_wrong_segment"
    );
    assert_eq!(
        reader.ptr(Segment::System, 0x50, Segment::System, "t.ptr").unwrap_err().code,
        "rsc7_pointer_bad_tag"
    );
    assert_eq!(
        reader.ptr(Segment::System, 0x58, Segment::System, "t.ptr").unwrap_err().code,
        "rsc7_pointer_out_of_bounds"
    );
    assert_eq!(
        reader.ptr(Segment::System, 0x60, Segment::System, "t.ptr").unwrap_err().code,
        "rsc7_pointer_high_nonzero"
    );
    assert_eq!(reader.u32(Segment::System, 254, "t.u32").unwrap_err().code, "rsc7_out_of_bounds");
    assert_eq!(reader.bytes(Segment::Graphics, 60, 8, "t.bytes").unwrap_err().code, "rsc7_out_of_bounds");
    let bad = VirtualPtr { segment: Segment::System, offset: 0x90 };
    assert_eq!(reader.cstring(bad, "t.name").unwrap_err().code, "rsc7_string_not_utf8");
    // Unterminated: no NUL before segment end / cap.
    let tail = VirtualPtr { segment: Segment::System, offset: 0x86 };
    let mut sys2 = system.clone();
    for b in &mut sys2[0x86..] {
        *b = b'a';
    }
    let reader2 = Reader::new(Segments { system: &sys2, graphics: &graphics });
    assert_eq!(reader2.cstring(tail, "t.name").unwrap_err().code, "rsc7_string_unterminated");
}

#[test]
fn reader_array_header_caps() {
    let mut system = vec![0u8; 256];
    // header at 0x20: ptr -> 0x80, count 5, capacity 3 (invalid)
    system[0x20..0x24].copy_from_slice(&0x5000_0080u32.to_le_bytes());
    system[0x28..0x2a].copy_from_slice(&5u16.to_le_bytes());
    system[0x2a..0x2c].copy_from_slice(&3u16.to_le_bytes());
    // header at 0x40: ptr -> 0x80, count 100, capacity 100, cap 10
    system[0x40..0x44].copy_from_slice(&0x5000_0080u32.to_le_bytes());
    system[0x48..0x4a].copy_from_slice(&100u16.to_le_bytes());
    system[0x4a..0x4c].copy_from_slice(&100u16.to_le_bytes());
    let graphics: Vec<u8> = Vec::new();
    let reader = Reader::new(Segments { system: &system, graphics: &graphics });
    assert_eq!(
        reader.array_header(Segment::System, 0x20, Segment::System, 1000, "t.arr").unwrap_err().code,
        "rsc7_array_count_over_capacity"
    );
    assert_eq!(
        reader.array_header(Segment::System, 0x40, Segment::System, 10, "t.arr").unwrap_err().code,
        "rsc7_array_too_large"
    );
    let ok = reader.array_header(Segment::System, 0x40, Segment::System, 1000, "t.arr").unwrap();
    assert_eq!(ok.count, 100);
    // 100 * 8 bytes from 0x80 exceeds the 256-byte segment.
    assert_eq!(reader.check_array_bounds(&ok, 8, "t.arr").unwrap_err().code, "rsc7_out_of_bounds");
}

/// Stored-block DEFLATE wrapper for synthetic payloads.
fn deflate_stored(payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut chunks = payload.chunks(65_535).peekable();
    while let Some(chunk) = chunks.next() {
        out.push(if chunks.peek().is_none() { 1 } else { 0 });
        out.extend_from_slice(&(chunk.len() as u16).to_le_bytes());
        out.extend_from_slice(&(!(chunk.len() as u16)).to_le_bytes());
        out.extend_from_slice(chunk);
    }
    if payload.is_empty() {
        out.extend_from_slice(&[1, 0, 0, 0xff, 0xff]);
    }
    out
}

/// Synthetic binary YTD v13: system 8192 + graphics 8192, two
/// textures (DXT1 decodable, BC7 unsupported) in hash order.
fn synthetic_ytd() -> Vec<u8> {
    let mut sys = vec![0u8; 8192];
    let gfx = vec![0xABu8; 8192];
    let mut entries: Vec<(&str, u32, u16, u16, u16, u8, u32)> = vec![
        // name, format, w, h, stride, mips, data offset
        ("test_diff", 0x3154_5844, 64, 64, 32, 5, 0),
        ("test_bc7", 0x0037_4342, 64, 64, 64, 1, 4096), // "BC7\0"
    ];
    entries.sort_by_key(|e| joaat(e.0));
    // root array headers: hashes +0x20 -> 0x60, textures +0x30 -> 0x40
    sys[0x20..0x24].copy_from_slice(&0x5000_0060u32.to_le_bytes());
    sys[0x28..0x2a].copy_from_slice(&2u16.to_le_bytes());
    sys[0x2a..0x2c].copy_from_slice(&2u16.to_le_bytes());
    sys[0x30..0x34].copy_from_slice(&0x5000_0040u32.to_le_bytes());
    sys[0x38..0x3a].copy_from_slice(&2u16.to_le_bytes());
    sys[0x3a..0x3c].copy_from_slice(&2u16.to_le_bytes());
    for (i, (name, format, w, h, stride, mips, data_off)) in entries.iter().enumerate() {
        let struct_off = 0x80 + i * 0x90;
        let name_off = 0x200 + i * 0x20;
        sys[0x40 + i * 8..0x44 + i * 8]
            .copy_from_slice(&(0x5000_0000u32 + struct_off as u32).to_le_bytes());
        sys[0x60 + i * 4..0x64 + i * 4].copy_from_slice(&joaat(name).to_le_bytes());
        sys[name_off..name_off + name.len()].copy_from_slice(name.as_bytes());
        let b = struct_off;
        sys[b + 0x28..b + 0x2c].copy_from_slice(&(0x5000_0000u32 + name_off as u32).to_le_bytes());
        sys[b + 0x50..b + 0x52].copy_from_slice(&w.to_le_bytes());
        sys[b + 0x52..b + 0x54].copy_from_slice(&h.to_le_bytes());
        sys[b + 0x54..b + 0x56].copy_from_slice(&1u16.to_le_bytes());
        sys[b + 0x56..b + 0x58].copy_from_slice(&stride.to_le_bytes());
        sys[b + 0x58..b + 0x5c].copy_from_slice(&format.to_le_bytes());
        sys[b + 0x5d] = *mips;
        sys[b + 0x70..b + 0x74].copy_from_slice(&(0x6000_0000u32 + data_off).to_le_bytes());
    }
    let mut payload = sys;
    payload.extend_from_slice(&gfx);
    let mut data = Vec::new();
    data.extend_from_slice(b"RSC7");
    data.extend_from_slice(&13u32.to_le_bytes());
    data.extend_from_slice(&0x0800_0004u32.to_le_bytes()); // system 8192
    data.extend_from_slice(&0x0800_0004u32.to_le_bytes()); // graphics 8192
    data.extend_from_slice(&deflate_stored(&payload));
    data
}

#[test]
fn ytd_binary_synthetic_decode() {
    let data = synthetic_ytd();
    let detailed = parse_ytd_binary_detailed("synthetic.ytd", &data);
    assert_eq!(detailed.system_bytes, 8192);
    assert_eq!(detailed.graphics_bytes, 8192);
    assert_eq!(detailed.textures.len(), 2, "{:?}", detailed.diagnostics);
    let diff = detailed.textures.iter().find(|t| t.name == "test_diff").unwrap();
    assert_eq!((diff.width, diff.height, diff.mip_levels), (64, 64, 5));
    assert_eq!(diff.format_label, "DXT1");
    assert_eq!(diff.pixel_status, PixelRefStatus::Decodable);
    assert_eq!(diff.data_offset, Some(0));
    assert_eq!(diff.level0_bytes, 2048);
    let bc7 = detailed.textures.iter().find(|t| t.name == "test_bc7").unwrap();
    assert_eq!(bc7.pixel_status, PixelRefStatus::UnsupportedFormat);
    assert!(detailed.diagnostics.iter().any(|d| d.code == "ytd_texture_format_unsupported"));

    let deep = parse_ytd_binary("synthetic.ytd", &data);
    assert_eq!(deep.status, SupportStatus::PartiallySupported);
    match &deep.resource {
        ParsedResource::TextureDictionary { textures } => assert_eq!(textures.len(), 2),
        other => panic!("expected texture dictionary, got {other:?}"),
    }
}

#[test]
fn ytd_binary_malformed_inputs() {
    // Not RSC7 at all.
    let d = parse_ytd_binary_detailed("x.ytd", b"NOPE");
    assert!(d.textures.is_empty() && !d.diagnostics.is_empty());
    // Unproven version: reported, not force-parsed.
    let mut v99 = synthetic_ytd();
    v99[4..8].copy_from_slice(&99u32.to_le_bytes());
    let d = parse_ytd_binary_detailed("x.ytd", &v99);
    assert!(d.textures.is_empty());
    assert!(d.diagnostics.iter().any(|x| x.code == "ytd_version_unproven"));
    // Truncated payload: inflate or split must fail honestly.
    let full = synthetic_ytd();
    let d = parse_ytd_binary_detailed("x.ytd", &full[..full.len() / 2]);
    assert!(d.textures.is_empty() && !d.diagnostics.is_empty());
    // Corrupt a texture pointer to point outside the system segment:
    // rebuild with the first pointer slot patched after inflation is
    // not possible on compressed bytes, so patch via a fresh build
    // is covered by reader tests; here a flags lie (system size
    // doubled) must fail the exact split.
    let mut lying = synthetic_ytd();
    lying[8..12].copy_from_slice(&0x0400_0004u32.to_le_bytes()); // system 16384
    let d = parse_ytd_binary_detailed("x.ytd", &lying);
    assert!(d.textures.is_empty());
    assert!(d.diagnostics.iter().any(|x| x.code == "rsc7_segment_size_mismatch"));
}

/// Real-corpus probe (ignored): PHASE18_SRC=<bengkel stream dir>.
/// Asserts the segment formula on every RSC7 file and the full YTD
/// decode (271 textures) against the real data, read-only.
#[test]
#[ignore]
fn phase18_real_bengkel_probe() {
    let src = std::env::var("PHASE18_SRC").expect("PHASE18_SRC");
    let mut names: Vec<_> = std::fs::read_dir(&src).unwrap().flatten().map(|e| e.path()).collect();
    names.sort();
    let mut rsc7 = 0;
    for path in &names {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let data = std::fs::read(path).unwrap();
        if &data[0..4] != b"RSC7" {
            continue;
        }
        rsc7 += 1;
        let (header, payload) = decompress_rsc7(&data).unwrap();
        let segments = Segments::split(&header, &payload)
            .unwrap_or_else(|e| panic!("{name}: {}", e.message));
        println!(
            "{name} v{} sys={} gfx={}",
            header.version,
            segments.system.len(),
            segments.graphics.len()
        );
    }
    assert_eq!(rsc7, 34);

    let ytd = std::fs::read(format!("{src}/bengkelgratisnew.ytd")).unwrap();
    let detailed = parse_ytd_binary_detailed("bengkelgratisnew.ytd", &ytd);
    assert_eq!(detailed.system_bytes, 65_536);
    assert_eq!(detailed.graphics_bytes, 34_603_008);
    assert_eq!(detailed.textures.len(), 271, "{:?}", detailed.diagnostics);
    let count = |label: &str| detailed.textures.iter().filter(|t| t.format_label == label).count();
    assert_eq!(count("DXT1"), 201);
    assert_eq!(count("DXT5"), 63);
    assert_eq!(count("A8R8G8B8"), 7);
    assert!(detailed.textures.iter().all(|t| t.pixel_status == PixelRefStatus::Decodable));
    assert!(detailed.diagnostics.is_empty(), "{:?}", detailed.diagnostics);
    println!("ytd textures={} first={}", detailed.textures.len(), detailed.textures[0].name);
}

#[test]
fn ytd_level0_pixel_decode_bc1_and_bc7() {
    use crate::convert14::ir::PropStatus;
    use crate::convert14::texture::decode_ytd_level0;
    use super::ytdbin::YtdTexture;
    // One BC1 block: color0 = pure red (RGB565 0xF800), all indices 0.
    let graphics: Vec<u8> = vec![0x00, 0xF8, 0x00, 0x00, 0, 0, 0, 0];
    let tex = YtdTexture {
        name: "red".into(),
        hash: joaat("red"),
        width: 4,
        height: 4,
        depth: 1,
        stride: 2,
        format_raw: 0x3154_5844,
        format_label: "DXT1".into(),
        mip_levels: 1,
        data_offset: Some(0),
        level0_bytes: 8,
        pixel_status: PixelRefStatus::Decodable,
    };
    let mut diags = Vec::new();
    let out = decode_ytd_level0(&tex, &graphics, &mut diags);
    assert_eq!(out.pixel_status, PropStatus::Converted, "{diags:?}");
    let rgba = out.rgba8.unwrap();
    assert_eq!(rgba.len(), 4 * 4 * 4);
    assert!(rgba.chunks_exact(4).all(|p| p == [255, 0, 0, 255]), "{rgba:?}");

    let mut bc7 = tex.clone();
    bc7.format_raw = 0x0037_4342;
    bc7.format_label = "BC7".into();
    bc7.pixel_status = PixelRefStatus::UnsupportedFormat;
    let mut diags = Vec::new();
    let out = decode_ytd_level0(&bc7, &graphics, &mut diags);
    assert_eq!(out.pixel_status, PropStatus::Unsupported);
    assert!(out.rgba8.is_none());
    assert!(diags.iter().any(|d| d.code == "texture_format_unsupported"));
}

// ---- Phase 18 stage 2: binary YDR v165 ----

use super::ydrbin::{parse_ydr_binary, parse_ydr_binary_detailed};

fn put_u32(sys: &mut [u8], off: usize, v: u32) {
    sys[off..off + 4].copy_from_slice(&v.to_le_bytes());
}
fn put_ptr(sys: &mut [u8], off: usize, target: usize) {
    put_u32(sys, off, 0x5000_0000 + target as u32);
}
fn put_f32(sys: &mut [u8], off: usize, v: f32) {
    put_u32(sys, off, v.to_bits());
}
fn put_str(sys: &mut [u8], off: usize, s: &str) {
    sys[off..off + s.len()].copy_from_slice(s.as_bytes());
}

/// Synthetic binary YDR v165 built byte-by-byte from the layout
/// proven on the ground-truth pairs: one High model, one geometry
/// (4 vertices / 6 indices, Position/Normal/Colour0/TexCoord0),
/// one `default` shader (DiffuseSampler -> embedded `test_image`
/// 4x4 DXT1 + matMaterialColorScale vector), embedded Box bounds.
fn synthetic_ydr_sys() -> Vec<u8> {
    let mut sys = vec![0u8; 8192];
    // Root (0xD0): shader group 0x310, sphere/box, High models
    // array header 0x2F0, lod dist, name 0x600, bounds 0x540.
    put_ptr(&mut sys, 0x10, 0x310);
    for (i, v) in [0.0f32, 0.0, 0.0, 1.5].iter().enumerate() {
        put_f32(&mut sys, 0x20 + i * 4, *v);
    }
    for (i, v) in [-1.0f32, -1.0, 0.0].iter().enumerate() {
        put_f32(&mut sys, 0x30 + i * 4, *v);
        put_f32(&mut sys, 0x40 + i * 4, v.abs());
    }
    put_ptr(&mut sys, 0x50, 0x2F0);
    put_f32(&mut sys, 0x70, 100.0);
    for i in 1..4 {
        put_f32(&mut sys, 0x70 + i * 4, 9998.0);
    }
    put_ptr(&mut sys, 0xA8, 0x600);
    put_ptr(&mut sys, 0xC8, 0x540);
    put_str(&mut sys, 0x600, "synthetic_ydr");
    put_str(&mut sys, 0x620, "test_image");

    // Vertex data 0xD0: quad, stride 36.
    let verts: [([f32; 3], [f32; 2]); 4] = [
        ([-1.0, -1.0, 0.0], [0.0, 1.0]),
        ([1.0, -1.0, 0.0], [1.0, 1.0]),
        ([1.0, 1.0, 0.0], [1.0, 0.0]),
        ([-1.0, 1.0, 0.0], [0.0, 0.0]),
    ];
    for (v, (pos, uv)) in verts.iter().enumerate() {
        let b = 0xD0 + v * 36;
        for (i, c) in pos.iter().enumerate() {
            put_f32(&mut sys, b + i * 4, *c);
        }
        put_f32(&mut sys, b + 20, 1.0); // normal +Z
        sys[b + 24..b + 28].copy_from_slice(&[255, 128, 0, 255]);
        put_f32(&mut sys, b + 28, uv[0]);
        put_f32(&mut sys, b + 32, uv[1]);
    }
    // Indices 0x160.
    for (i, idx) in [0u16, 1, 2, 2, 3, 0].iter().enumerate() {
        sys[0x160 + i * 2..0x162 + i * 2].copy_from_slice(&idx.to_le_bytes());
    }
    // Declaration 0x180: flags 0x59, stride 36, 4 attrs, types.
    put_u32(&mut sys, 0x180, 0x59);
    sys[0x184] = 36;
    sys[0x187] = 4;
    sys[0x188..0x190].copy_from_slice(&0x7755_5555_5599_6996u64.to_le_bytes());
    // Vertex buffer 0x190.
    put_u32(&mut sys, 0x198, 36);
    put_ptr(&mut sys, 0x1A0, 0xD0);
    put_u32(&mut sys, 0x1A8, 4);
    put_ptr(&mut sys, 0x1B0, 0xD0);
    put_ptr(&mut sys, 0x1C0, 0x180);
    // Index buffer 0x1D0.
    put_u32(&mut sys, 0x1D8, 6);
    put_ptr(&mut sys, 0x1E0, 0x160);
    // Geometry 0x210.
    put_ptr(&mut sys, 0x228, 0x190);
    put_ptr(&mut sys, 0x248, 0x1D0);
    put_u32(&mut sys, 0x268, 6); // index count
    put_u32(&mut sys, 0x26C, 2); // triangles
    sys[0x270..0x272].copy_from_slice(&4u16.to_le_bytes()); // vertices
    sys[0x272] = 3;
    put_u32(&mut sys, 0x280, 36); // stride
    put_ptr(&mut sys, 0x288, 0xD0);
    // Model 0x290: geometries array header +0x08 -> 0x2E0,
    // bbox ptr +0x18 -> 0x2C0, shader-index array ptr +0x20 ->
    // 0x2E8 ([0], like the ground-truth pairs), tail +0x2C.
    put_ptr(&mut sys, 0x298, 0x2E0);
    sys[0x2A0..0x2A2].copy_from_slice(&1u16.to_le_bytes());
    sys[0x2A2..0x2A4].copy_from_slice(&1u16.to_le_bytes());
    put_ptr(&mut sys, 0x2A8, 0x2C0);
    put_ptr(&mut sys, 0x2B0, 0x2E8);
    sys[0x2E8..0x2EA].copy_from_slice(&0u16.to_le_bytes());
    put_u32(&mut sys, 0x2BC, 0x0001_00FF);
    for (i, v) in [-1.0f32, -1.0, 0.0, -1.0].iter().enumerate() {
        put_f32(&mut sys, 0x2C0 + i * 4, *v);
        put_f32(&mut sys, 0x2D0 + i * 4, v.abs());
    }
    put_ptr(&mut sys, 0x2E0, 0x210); // geometry pointer array
    // High models array header 0x2F0 -> pointer array 0x300.
    put_ptr(&mut sys, 0x2F0, 0x300);
    sys[0x2F8..0x2FA].copy_from_slice(&1u16.to_le_bytes());
    sys[0x2FA..0x2FC].copy_from_slice(&1u16.to_le_bytes());
    put_ptr(&mut sys, 0x300, 0x290);
    // Shader group 0x310: texdict 0x440, shaders array -> 0x330.
    put_ptr(&mut sys, 0x318, 0x440);
    put_ptr(&mut sys, 0x320, 0x330);
    sys[0x328..0x32A].copy_from_slice(&1u16.to_le_bytes());
    sys[0x32A..0x32C].copy_from_slice(&1u16.to_le_bytes());
    put_ptr(&mut sys, 0x330, 0x340);
    // Shader 0x340: params 0x370, name/file hashes, count 2,
    // hash offset = 2*16 + 1*16 = 48.
    put_ptr(&mut sys, 0x340, 0x370);
    put_u32(&mut sys, 0x348, joaat("default"));
    put_u32(&mut sys, 0x350, 0x8000_0002);
    put_u32(&mut sys, 0x354, (80u32 << 16) | 48);
    put_u32(&mut sys, 0x358, joaat("default.sps"));
    // Params 0x370: [texture -> embedded tex struct 0x4A0,
    // vector -> 0x390], hashes at 0x370+48 = 0x3A0.
    sys[0x370] = 0;
    put_ptr(&mut sys, 0x378, 0x4A0);
    sys[0x380] = 1;
    put_ptr(&mut sys, 0x388, 0x390);
    for (i, v) in [1.0f32, 0.5, 0.25, 1.0].iter().enumerate() {
        put_f32(&mut sys, 0x390 + i * 4, *v);
    }
    put_u32(&mut sys, 0x3A0, joaat("DiffuseSampler"));
    put_u32(&mut sys, 0x3A4, joaat("matMaterialColorScale"));
    // Embedded texture dictionary 0x440 (YTD root layout):
    // hashes +0x20 -> 0x480, textures +0x30 -> 0x490.
    put_ptr(&mut sys, 0x460, 0x480);
    sys[0x468..0x46A].copy_from_slice(&1u16.to_le_bytes());
    sys[0x46A..0x46C].copy_from_slice(&1u16.to_le_bytes());
    put_ptr(&mut sys, 0x470, 0x490);
    sys[0x478..0x47A].copy_from_slice(&1u16.to_le_bytes());
    sys[0x47A..0x47C].copy_from_slice(&1u16.to_le_bytes());
    put_u32(&mut sys, 0x480, joaat("test_image"));
    put_ptr(&mut sys, 0x490, 0x4A0);
    // Embedded texture struct 0x4A0: 4x4 DXT1, mip 1, gfx data 0.
    put_ptr(&mut sys, 0x4C8, 0x620);
    sys[0x4F0..0x4F2].copy_from_slice(&4u16.to_le_bytes());
    sys[0x4F2..0x4F4].copy_from_slice(&4u16.to_le_bytes());
    sys[0x4F4..0x4F6].copy_from_slice(&1u16.to_le_bytes());
    sys[0x4F6..0x4F8].copy_from_slice(&2u16.to_le_bytes()); // stride
    put_u32(&mut sys, 0x4F8, 0x3154_5844); // DXT1
    sys[0x4FD] = 1; // mips
    put_u32(&mut sys, 0x510, 0x6000_0000); // graphics offset 0
    // Embedded Box bounds 0x540.
    put_u32(&mut sys, 0x550, 3);
    put_f32(&mut sys, 0x554, 1.5);
    for (i, v) in [1.0f32, 1.0, 1.0].iter().enumerate() {
        put_f32(&mut sys, 0x560 + i * 4, *v);
        put_f32(&mut sys, 0x570 + i * 4, -*v);
    }
    put_f32(&mut sys, 0x56C, 0.04);
    put_f32(&mut sys, 0x588, 5.0); // box centre z
    sys[0x58C] = 104; // material index
    put_f32(&mut sys, 0x598, 5.0); // sphere centre z
    sys
}

fn wrap_ydr(sys: &[u8], version: u32) -> Vec<u8> {
    let mut payload = sys.to_vec();
    // Graphics: one red BC1 block + padding to 8192.
    let mut gfx = vec![0u8; 8192];
    gfx[0..8].copy_from_slice(&[0x00, 0xF8, 0x00, 0x00, 0, 0, 0, 0]);
    payload.extend_from_slice(&gfx);
    let mut data = Vec::new();
    data.extend_from_slice(b"RSC7");
    data.extend_from_slice(&version.to_le_bytes());
    data.extend_from_slice(&0x0800_0004u32.to_le_bytes()); // system 8192
    data.extend_from_slice(&0x0800_0004u32.to_le_bytes()); // graphics 8192
    data.extend_from_slice(&deflate_stored(&payload));
    data
}

fn synthetic_ydr() -> Vec<u8> {
    wrap_ydr(&synthetic_ydr_sys(), 165)
}

#[test]
fn ydr_binary_synthetic_decode() {
    let data = synthetic_ydr();
    let detailed = parse_ydr_binary_detailed("synthetic.ydr", &data);
    assert_eq!(detailed.total_vertices, 4, "{:?}", detailed.diagnostics);
    assert_eq!(detailed.total_indices, 6);
    assert_eq!(detailed.lod_distances[0], 100.0);
    let drawable = detailed.drawable.as_ref().expect("drawable");
    assert_eq!(drawable.name.as_deref(), Some("synthetic_ydr"));
    assert_eq!(drawable.bounds.box_min, Some([-1.0, -1.0, 0.0]));
    assert_eq!(drawable.models.len(), 1);
    assert_eq!(drawable.models[0].lod, "High");
    let geo = &drawable.models[0].geometries[0];
    assert_eq!(geo.shader_index, Some(0));
    assert_eq!(geo.positions[2], [1.0, 1.0, 0.0]);
    assert_eq!(geo.normals[0], [0.0, 0.0, 1.0]);
    assert_eq!(geo.colours0[0], [255, 128, 0, 255]);
    assert_eq!(geo.texcoords0[1], [1.0, 1.0]);
    assert_eq!(geo.indices, vec![0, 1, 2, 2, 3, 0]);
    assert_eq!(geo.attributes, vec!["Position", "Normal", "Colour0", "TexCoord0"]);
    // Material: hashes resolved to the proven names.
    assert_eq!(drawable.materials.len(), 1);
    let mat = &drawable.materials[0];
    assert_eq!(mat.name, "default");
    assert_eq!(mat.shader_file.as_deref(), Some("default.sps"));
    assert_eq!(mat.parameters[0].name, "DiffuseSampler");
    assert_eq!(mat.parameters[0].texture_name.as_deref(), Some("test_image"));
    assert_eq!(mat.parameters[1].name, "matMaterialColorScale");
    assert_eq!(mat.parameters[1].vector, Some([1.0, 0.5, 0.25, 1.0]));
    // Embedded texture + Box bounds.
    assert_eq!(detailed.embedded_textures.len(), 1);
    assert_eq!(detailed.embedded_textures[0].name, "test_image");
    assert_eq!(drawable.embedded_textures[0].format.as_deref(), Some("DXT1"));
    let bounds = detailed.bounds_ref.as_ref().expect("bounds ref");
    assert_eq!(bounds.type_raw, 3);
    assert_eq!(bounds.material_index, 104);
    let node = drawable.bounds_node.as_ref().expect("box node");
    assert_eq!(node.node_type, "Box");
    assert_eq!(node.bounds.sphere_center, Some([0.0, 0.0, 5.0]));

    let deep = parse_ydr_binary("synthetic.ydr", &data);
    assert_eq!(deep.status, SupportStatus::PartiallySupported);
    assert!(matches!(deep.resource, ParsedResource::Drawable(_)));
    assert!(deep.diagnostics.iter().any(|d| d.code == "ydr_binary_decoded"));
}

#[test]
fn ydr_binary_to_convert14_ir() {
    use crate::convert14::geometry::GeometryOptions;
    use crate::convert14::ir::PropStatus;
    use crate::convert14::texture::decode_ytd_level0;
    use crate::convert14::convert_resource;
    use crate::gta5::Provenance;

    let data = synthetic_ydr();
    let detailed = parse_ydr_binary_detailed("synthetic.ydr", &data);
    let resource = ParsedResource::Drawable(detailed.drawable.clone().unwrap());
    let assets = convert_resource(
        &resource,
        Provenance::file("synthetic.ydr (binary)", data.len()),
        GeometryOptions::default(),
    );
    assert_eq!(assets.len(), 1);
    let asset = &assets[0];
    assert_eq!(asset.submeshes.len(), 1);
    assert_eq!(asset.submeshes[0].positions.len(), 4);
    assert_eq!(asset.submeshes[0].indices.len(), 6);
    assert_eq!(asset.submeshes[0].material_index, Some(0));
    assert_eq!(asset.materials[0].diffuse_texture.as_deref(), Some("test_image"));
    assert_eq!(asset.textures.len(), 1);
    assert!(asset.collision.is_some(), "Box bounds -> IR collision");
    // Embedded pixels decode from the graphics segment.
    let mut diags = Vec::new();
    let tex = decode_ytd_level0(&detailed.embedded_textures[0], &detailed.graphics, &mut diags);
    assert_eq!(tex.pixel_status, PropStatus::Converted, "{diags:?}");
    assert!(tex.rgba8.unwrap().chunks_exact(4).all(|p| p == [255, 0, 0, 255]));
}

#[test]
fn ydr_binary_malformed_inputs() {
    // Not RSC7.
    let d = parse_ydr_binary_detailed("x.ydr", b"NOPE");
    assert!(d.drawable.is_none() && !d.diagnostics.is_empty());
    // Gen9 version: reported, not force-parsed.
    let d = parse_ydr_binary_detailed("x.ydr", &wrap_ydr(&synthetic_ydr_sys(), 159));
    assert!(d.drawable.is_none());
    assert!(d.diagnostics.iter().any(|x| x.code == "ydr_version_unproven"));
    // Truncated.
    let full = synthetic_ydr();
    let d = parse_ydr_binary_detailed("x.ydr", &full[..full.len() / 2]);
    assert_eq!(d.total_vertices, 0);
    assert!(!d.diagnostics.is_empty());
    // Flags lie: exact split must fail.
    let mut lying = synthetic_ydr();
    lying[8..12].copy_from_slice(&0x0400_0004u32.to_le_bytes());
    let d = parse_ydr_binary_detailed("x.ydr", &lying);
    assert!(d.drawable.is_none());
    assert!(d.diagnostics.iter().any(|x| x.code == "rsc7_segment_size_mismatch"));
    // Unknown declaration type: geometry kept, vertices not invented.
    let mut sys = synthetic_ydr_sys();
    sys[0x189] = 0x19; // Normal type nibble 6 -> 1 (unproven)
    let d = parse_ydr_binary_detailed("x.ydr", &wrap_ydr(&sys, 165));
    assert_eq!(d.total_vertices, 0, "{:?}", d.diagnostics);
    assert_eq!(d.total_indices, 6);
    assert!(d.diagnostics.iter().any(|x| x.code == "ydr_vertex_declaration_unsupported"));
    // Index out of range: diagnostic, indices kept as stored.
    let mut sys = synthetic_ydr_sys();
    sys[0x160..0x162].copy_from_slice(&99u16.to_le_bytes());
    let d = parse_ydr_binary_detailed("x.ydr", &wrap_ydr(&sys, 165));
    assert_eq!(d.total_vertices, 4);
    assert!(d.diagnostics.iter().any(|x| x.code == "ydr_index_out_of_range"));
    // Shader-group pointer into nowhere: diagnostic, no panic.
    let mut sys = synthetic_ydr_sys();
    put_u32(&mut sys, 0x10, 0x5000_0000 + 8192);
    let d = parse_ydr_binary_detailed("x.ydr", &wrap_ydr(&sys, 165));
    assert!(!d.diagnostics.is_empty());
    // Vertex data pointer with a bad tag.
    let mut sys = synthetic_ydr_sys();
    put_u32(&mut sys, 0x1B0, 0x7000_00D0);
    let d = parse_ydr_binary_detailed("x.ydr", &wrap_ydr(&sys, 165));
    assert_eq!(d.total_vertices, 0);
    assert!(d.diagnostics.iter().any(|x| x.code == "rsc7_pointer_bad_tag"));
}

/// Shader-index regression: the model's +0x20 u16 array is the
/// association, not geometry order. Two models, three shaders,
/// indices [2,0] and [1] — order-based guessing would give
/// [0,1] and [0].
#[test]
fn ydr_shader_index_from_model_array() {
    let mut sys = synthetic_ydr_sys();
    // Three shaders: array at 0x700 -> [0x340 default, 0x720
    // normal, 0x750 glass] (param-less structs).
    put_ptr(&mut sys, 0x320, 0x700);
    sys[0x328..0x32A].copy_from_slice(&3u16.to_le_bytes());
    sys[0x32A..0x32C].copy_from_slice(&3u16.to_le_bytes());
    put_ptr(&mut sys, 0x700, 0x340);
    put_ptr(&mut sys, 0x708, 0x720);
    put_ptr(&mut sys, 0x710, 0x750);
    put_u32(&mut sys, 0x728, joaat("normal"));
    put_u32(&mut sys, 0x738, joaat("normal.sps"));
    put_u32(&mut sys, 0x758, joaat("glass"));
    put_u32(&mut sys, 0x768, joaat("glass.sps"));
    // Two High models: pointer array 0x780 -> [0x290, 0x790].
    put_ptr(&mut sys, 0x2F0, 0x780);
    sys[0x2F8..0x2FA].copy_from_slice(&2u16.to_le_bytes());
    sys[0x2FA..0x2FC].copy_from_slice(&2u16.to_le_bytes());
    put_ptr(&mut sys, 0x780, 0x290);
    put_ptr(&mut sys, 0x788, 0x790);
    // Model 0: two geometries [0x210, clone at 0x7C0], indices [2,0].
    let geo_clone: Vec<u8> = sys[0x210..0x290].to_vec();
    sys[0x7C0..0x840].copy_from_slice(&geo_clone);
    put_ptr(&mut sys, 0x298, 0x850);
    sys[0x2A0..0x2A2].copy_from_slice(&2u16.to_le_bytes());
    sys[0x2A2..0x2A4].copy_from_slice(&2u16.to_le_bytes());
    put_ptr(&mut sys, 0x850, 0x210);
    put_ptr(&mut sys, 0x858, 0x7C0);
    put_ptr(&mut sys, 0x2B0, 0x860);
    sys[0x860..0x862].copy_from_slice(&2u16.to_le_bytes());
    sys[0x862..0x864].copy_from_slice(&0u16.to_le_bytes());
    put_u32(&mut sys, 0x2BC, 0x0002_00FF);
    // Model 1 at 0x790: one geometry (reuse 0x210), index [1].
    put_ptr(&mut sys, 0x798, 0x868);
    sys[0x7A0..0x7A2].copy_from_slice(&1u16.to_le_bytes());
    sys[0x7A2..0x7A4].copy_from_slice(&1u16.to_le_bytes());
    put_ptr(&mut sys, 0x868, 0x210);
    put_ptr(&mut sys, 0x7A8, 0x2C0); // bbox
    put_ptr(&mut sys, 0x7B0, 0x870); // shader indices
    sys[0x870..0x872].copy_from_slice(&1u16.to_le_bytes());
    put_u32(&mut sys, 0x7BC, 0x0001_00FF);

    let d = parse_ydr_binary_detailed("synthetic.ydr", &wrap_ydr(&sys, 165));
    let drawable = d.drawable.as_ref().expect("drawable");
    let names: Vec<&str> = drawable.materials.iter().map(|m| m.name.as_str()).collect();
    assert_eq!(names, vec!["default", "normal", "glass"], "{:?}", d.diagnostics);
    assert_eq!(drawable.models.len(), 2);
    let idx = |mi: usize| -> Vec<Option<u32>> {
        drawable.models[mi].geometries.iter().map(|g| g.shader_index).collect()
    };
    assert_eq!(idx(0), vec![Some(2), Some(0)]);
    assert_eq!(idx(1), vec![Some(1)]);
    assert!(
        !d.diagnostics.iter().any(|x| x.code.contains("shader_index")),
        "{:?}",
        d.diagnostics
    );
}

/// Null / unreadable / out-of-range shader-index array: diagnostic
/// + None, geometry still decoded, order never guessed.
#[test]
fn ydr_shader_index_array_invalid() {
    // Null array pointer.
    let mut sys = synthetic_ydr_sys();
    put_u32(&mut sys, 0x2B0, 0);
    let d = parse_ydr_binary_detailed("x.ydr", &wrap_ydr(&sys, 165));
    assert_eq!(d.total_vertices, 4, "{:?}", d.diagnostics);
    assert_eq!(d.drawable.as_ref().unwrap().models[0].geometries[0].shader_index, None);
    assert!(d.diagnostics.iter().any(|x| x.code == "ydr_model_shader_index_array_missing"));
    // Stored index beyond the shader list (1 shader, index 7).
    let mut sys = synthetic_ydr_sys();
    sys[0x2E8..0x2EA].copy_from_slice(&7u16.to_le_bytes());
    let d = parse_ydr_binary_detailed("x.ydr", &wrap_ydr(&sys, 165));
    assert_eq!(d.drawable.as_ref().unwrap().models[0].geometries[0].shader_index, None);
    assert!(d.diagnostics.iter().any(|x| x.code == "ydr_geometry_shader_index_out_of_range"));
    // Array pointer with a bad tag.
    let mut sys = synthetic_ydr_sys();
    put_u32(&mut sys, 0x2B0, 0x7000_02E8);
    let d = parse_ydr_binary_detailed("x.ydr", &wrap_ydr(&sys, 165));
    assert_eq!(d.drawable.as_ref().unwrap().models[0].geometries[0].shader_index, None);
    assert!(d.diagnostics.iter().any(|x| x.code == "ydr_model_shader_index_array_unreadable"));
    // Array running past the system segment end.
    let mut sys = synthetic_ydr_sys();
    put_ptr(&mut sys, 0x2B0, 8191);
    let d = parse_ydr_binary_detailed("x.ydr", &wrap_ydr(&sys, 165));
    assert_eq!(d.drawable.as_ref().unwrap().models[0].geometries[0].shader_index, None);
    assert!(d.diagnostics.iter().any(|x| x.code == "ydr_model_shader_index_array_unreadable"));
}

/// Every added known-hash name is pinned to the exact hash seen in
/// the bengkel_free2 corpus (shader name / preset file / parameter
/// name). `diffuseSampler` shares the `DiffuseSampler` hash
/// (joaat lowercases); bare `cutout`/`alpha` do not occur in
/// bengkel, only their `.sps` preset files do.
#[test]
fn ydr_known_hash_names_match_bengkel_corpus() {
    use super::ydrbin::known_hash_name;
    let cases: &[(&str, u32)] = &[
        ("diffuseSampler", 0xf1fe_2b71),
        ("bumpSampler", 0x46b7_c64f),
        ("specSampler", 0x6087_99c6),
        ("environmentSampler", 0xc5bb_ae28),
        ("tintPaletteSampler", 0xf648_a067),
        ("normal", 0x4f48_5502),
        ("normal.sps", 0xafbd_2c9d),
        ("normal_spec", 0x38dd_00df),
        ("normal_spec.sps", 0x14a7_80fd),
        ("spec", 0x7204_a391),
        ("spec.sps", 0x85f5_0be9),
        ("default_spec", 0x2f4b_79d0),
        ("default_spec.sps", 0x70c1_d1b6),
        ("glass", 0xd9f8_c9bf),
        ("glass.sps", 0xea2c_1235),
        ("glass_env", 0x85ab_a20b),
        ("glass_env.sps", 0x4b48_c1e2),
        ("cutout.sps", 0x5b38_0b60),
        ("decal", 0xf087_29d4),
        ("decal.sps", 0xbb29_3696),
        ("alpha.sps", 0x11c7_0430),
        ("spec_reflect", 0xed86_862a),
        ("spec_reflect.sps", 0x340d_48a7),
        ("reflect", 0x98bc_393e),
        ("reflect.sps", 0xd8a6_1719),
    ];
    for (name, hash) in cases {
        assert_eq!(joaat(name), *hash, "{name}");
        let resolved = known_hash_name(*hash).unwrap_or_else(|| panic!("{name} unresolved"));
        assert_eq!(joaat(resolved), *hash, "{name} resolved as {resolved}");
    }
    // Unknown hashes stay unknown.
    assert_eq!(known_hash_name(0x1c1c_2570), None);
}

/// Ground-truth pairs (ignored): PHASE18_GT_ROOT=<~/workspace>.
/// Binary decode must match the XML counts/positions/indices/UVs;
/// test_drawable normals differ in the binary itself (documented).
#[test]
#[ignore]
fn phase18_ydr_ground_truth_probe() {
    use super::cwxml::parse_cwxml;
    let root = std::env::var("PHASE18_GT_ROOT").expect("PHASE18_GT_ROOT");
    let pairs = [
        ("work/manz01-ped-conversion/tools/szio/tests/data/gta5/gen8/test_drawable.ydr",
         "work/manz01-ped-conversion/tools/szio/tests/data/gta5/test_drawable.ydr.xml", 8, 12),
        ("work/manz01-ped-conversion/tools/Sollumz/tests/assets/gen8/model_with_simple_bounds.ydr",
         "work/manz01-ped-conversion/tools/Sollumz/tests/assets/cwxml/model_with_simple_bounds.ydr.xml", 48, 72),
        ("work/manz01-ped-conversion/tools/Sollumz/tests/assets/gen8/model_with_embedded_textures.ydr",
         "work/manz01-ped-conversion/tools/Sollumz/tests/assets/cwxml/model_with_embedded_textures.ydr.xml", 24, 36),
    ];
    for (bin_rel, xml_rel, want_v, want_i) in pairs {
        let bin = std::fs::read(format!("{root}/{bin_rel}")).unwrap();
        let name = bin_rel.rsplit('/').next().unwrap();
        let detailed = parse_ydr_binary_detailed(name, &bin);
        assert_eq!(detailed.total_vertices, want_v, "{name} {:?}", detailed.diagnostics);
        assert_eq!(detailed.total_indices, want_i, "{name}");
        let xml = std::fs::read(format!("{root}/{xml_rel}")).unwrap();
        let parsed = parse_cwxml(name, &xml);
        let ParsedResource::Drawable(xml_drawable) = &parsed.resource else {
            panic!("{name}: XML did not parse as drawable");
        };
        let drawable = detailed.drawable.as_ref().unwrap();
        assert_eq!(drawable.name, xml_drawable.name, "{name}");
        let bin_geos: Vec<_> = drawable.models.iter().flat_map(|m| &m.geometries).collect();
        let xml_geos: Vec<_> = xml_drawable.models.iter().flat_map(|m| &m.geometries).collect();
        assert_eq!(bin_geos.len(), xml_geos.len(), "{name} geometry count");
        for (bg, xg) in bin_geos.iter().zip(&xml_geos) {
            assert_eq!(bg.shader_index, Some(0), "{name} shader index");
            assert_eq!(bg.positions, xg.positions, "{name} positions");
            assert_eq!(bg.indices, xg.indices, "{name} indices");
            assert_eq!(bg.texcoords0, xg.texcoords0, "{name} uvs");
            assert_eq!(bg.colours0, xg.colours0, "{name} colours");
            if name != "test_drawable.ydr" {
                assert_eq!(bg.normals, xg.normals, "{name} normals");
            }
        }
        println!("{name}: {want_v}v/{want_i}i binary == XML (positions/indices/uv/colour)");
    }
}

/// Real-corpus YDR probe (ignored): PHASE18_SRC=<bengkel stream>,
/// PHASE18_LSHH=<ls_hills stream>. Per-file counts must match the
/// Python probe (validation/phase18/probe_ydr.py).
#[test]
#[ignore]
fn phase18_ydr_corpus_probe() {
    for (env, want_files, want_v, want_i) in [
        ("PHASE18_SRC", 16usize, 293_866usize, 576_402usize),
        ("PHASE18_LSHH", 23usize, 456_941usize, 457_089usize),
    ] {
        let src = std::env::var(env).unwrap_or_else(|_| panic!("{env}"));
        let mut names: Vec<_> = std::fs::read_dir(&src)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|e| e == "ydr"))
            .collect();
        names.sort();
        assert_eq!(names.len(), want_files, "{env}");
        let (mut tv, mut ti) = (0usize, 0usize);
        for path in &names {
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            let data = std::fs::read(path).unwrap();
            let detailed = parse_ydr_binary_detailed(&name, &data);
            assert!(detailed.total_vertices > 0, "{name}: {:?}", detailed.diagnostics);
            let codes: Vec<&str> = detailed.diagnostics.iter().map(|d| d.code).collect();
            println!(
                "{name}: v={} i={} shaders={} embedded={} bounds_type={:?} diags={codes:?}",
                detailed.total_vertices,
                detailed.total_indices,
                detailed.shaders.len(),
                detailed.embedded_textures.len(),
                detailed.bounds_ref.as_ref().map(|b| b.type_raw),
            );
            tv += detailed.total_vertices;
            ti += detailed.total_indices;
        }
        assert_eq!((tv, ti), (want_v, want_i), "{env} totals");
        println!("{env}: {want_files} files, {tv} vertices, {ti} indices");
    }
}

/// Real-corpus shader-index probe (ignored):
/// PHASE18_SRC=<bengkel stream>. Every geometry's stored index
/// (model+0x20 array) must resolve inside the shader list, with
/// the audit-proven arrays for room1/room2/room5/bg_doorthird.
#[test]
#[ignore]
fn phase18_ydr_shader_index_corpus_probe() {
    let src = std::env::var("PHASE18_SRC").expect("PHASE18_SRC");
    let expected: &[(&str, &[&[u32]])] = &[
        ("bg_doorthird.ydr", &[&[0, 2]]),
        (
            "int_noyagarage_room1.ydr",
            &[
                &[0, 1, 2, 3, 4, 5, 6, 7, 21, 22, 23, 24, 25, 26, 29, 30, 31, 35, 37, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60],
                &[8, 27],
                &[10, 12, 14, 15, 28, 33, 38],
                &[9, 16],
                &[9, 17, 18, 34, 36, 39],
                &[19],
                &[10, 20],
            ],
        ),
        (
            "int_noyagarage_room2.ydr",
            &[
                &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 19, 20, 21, 22, 23, 24, 29, 30, 31, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43],
                &[14],
                &[15, 16, 17, 18, 25, 26, 27, 28, 32, 33],
            ],
        ),
        (
            "int_noyagarage_room5.ydr",
            &[
                &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 17, 19],
                &[14, 16, 18, 20],
                &[21, 22],
            ],
        ),
    ];
    let mut names: Vec<_> = std::fs::read_dir(&src)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "ydr"))
        .collect();
    names.sort();
    assert_eq!(names.len(), 16);
    let mut seen = 0usize;
    for path in &names {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let data = std::fs::read(path).unwrap();
        let detailed = parse_ydr_binary_detailed(&name, &data);
        assert!(
            !detailed.diagnostics.iter().any(|d| d.code.contains("shader_index")),
            "{name}: {:?}",
            detailed.diagnostics
        );
        let drawable = detailed.drawable.as_ref().unwrap();
        let models: Vec<Vec<u32>> = drawable
            .models
            .iter()
            .map(|m| {
                m.geometries
                    .iter()
                    .map(|g| {
                        let idx = g.shader_index.unwrap_or_else(|| panic!("{name}: geometry without shader index"));
                        assert!((idx as usize) < drawable.materials.len(), "{name}: index {idx} out of range");
                        idx
                    })
                    .collect()
            })
            .collect();
        println!("{name}: shader_indices={models:?}");
        if let Some((_, want)) = expected.iter().find(|(n, _)| *n == name) {
            seen += 1;
            let want: Vec<Vec<u32>> = want.iter().map(|m| m.to_vec()).collect();
            assert_eq!(models, want, "{name}");
        }
    }
    assert_eq!(seen, expected.len());
}
