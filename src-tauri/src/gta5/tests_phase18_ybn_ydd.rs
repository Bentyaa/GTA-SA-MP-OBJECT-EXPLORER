//! Phase 18 stage 2 tests: binary YBN v43 + YDD v165 decoders.
//! Synthetic fixtures are built byte-by-byte from the layout proven
//! on the szio ground-truth pairs and the bengkel/ls_hills/manz01
//! corpora; real-corpus probes are ignored and env-gated.

use super::model::ParsedResource;
use super::rsc7bin::joaat;
use super::ybnbin::{parse_ybn_binary, parse_ybn_binary_detailed};
use super::yddbin::{parse_ydd_binary, parse_ydd_binary_detailed};
use super::SupportStatus;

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

fn rsc7(version: u32, system: &[u8]) -> Vec<u8> {
    assert_eq!(system.len(), 8192);
    let mut data = Vec::new();
    data.extend_from_slice(b"RSC7");
    data.extend_from_slice(&version.to_le_bytes());
    data.extend_from_slice(&0x0800_0004u32.to_le_bytes()); // system 8192
    data.extend_from_slice(&0xb000_0000u32.to_le_bytes()); // graphics 0
    data.extend_from_slice(&deflate_stored(system));
    data
}

fn put_u32(sys: &mut [u8], off: usize, v: u32) {
    sys[off..off + 4].copy_from_slice(&v.to_le_bytes());
}
fn put_u16(sys: &mut [u8], off: usize, v: u16) {
    sys[off..off + 2].copy_from_slice(&v.to_le_bytes());
}
fn put_f32(sys: &mut [u8], off: usize, v: f32) {
    put_u32(sys, off, v.to_bits());
}
fn put_ptr(sys: &mut [u8], off: usize, target: usize) {
    put_u32(sys, off, 0x5000_0000 + target as u32);
}
fn put_vec3(sys: &mut [u8], off: usize, v: [f32; 3]) {
    for (i, c) in v.iter().enumerate() {
        put_f32(sys, off + i * 4, *c);
    }
}

fn bound_base(sys: &mut [u8], base: usize, type_raw: u32) {
    put_u32(sys, base + 0x10, type_raw);
    put_f32(sys, base + 0x14, 1.732);
    put_vec3(sys, base + 0x20, [1.0, 1.0, 1.0]);
    put_f32(sys, base + 0x2C, 0.04); // margin
    put_vec3(sys, base + 0x30, [-1.0, -1.0, -1.0]);
    put_u32(sys, base + 0x3C, 1);
    put_vec3(sys, base + 0x60, [1.0, 1.0, 1.0]);
    put_f32(sys, base + 0x6C, 1.0);
}

/// Composite root -> one GeometryBVH child: 8 vertices, 5 polygons
/// (Triangle/Box/Capsule/Sphere/Cylinder), 2 materials.
fn synthetic_ybn_system() -> Vec<u8> {
    let mut sys = vec![0u8; 8192];
    // Root composite @0x00, child geometry @0x100.
    bound_base(&mut sys, 0x00, 10);
    put_f32(&mut sys, 0x2C, 0.0);
    put_ptr(&mut sys, 0x70, 0x400); // children array
    put_ptr(&mut sys, 0x78, 0x420); // transforms
    put_ptr(&mut sys, 0x80, 0x420);
    put_ptr(&mut sys, 0x88, 0x380); // aux boxes (undecoded)
    put_ptr(&mut sys, 0x90, 0x460); // flags pairs
    put_ptr(&mut sys, 0x98, 0x460);
    put_u16(&mut sys, 0xA0, 1);
    put_u16(&mut sys, 0xA2, 1);
    put_ptr(&mut sys, 0x400, 0x100); // child[0]
    // Identity transform @0x420.
    for i in 0..4 {
        put_f32(&mut sys, 0x420 + i * 16 + i * 4, 1.0);
    }
    put_u32(&mut sys, 0x460, 0x3c); // type flags
    put_u32(&mut sys, 0x464, 0x07f3_bec0); // include flags

    // GeometryBVH child @0x100.
    let g = 0x100;
    bound_base(&mut sys, g, 8);
    put_u32(&mut sys, g + 0x84, 8); // vertex count duplicate
    put_ptr(&mut sys, g + 0x88, 0x480); // polygons
    put_vec3(&mut sys, g + 0x90, [0.001, 0.001, 0.001]); // quant scale
    put_vec3(&mut sys, g + 0xA0, [0.0, 0.0, 0.0]); // geometry center
    put_ptr(&mut sys, g + 0xB0, 0x500); // vertices
    put_u32(&mut sys, g + 0xD0, 8);
    put_u32(&mut sys, g + 0xD4, 5);
    put_ptr(&mut sys, g + 0x118, 0x540); // material index bytes
    put_u32(&mut sys, g + 0x120, 2);

    // Vertices i16 xyz stride 6 @0x500: unit cube corners * 1000.
    let corners: [[i16; 3]; 8] = [
        [0, 0, 0],
        [1000, 0, 0],
        [0, 1000, 0],
        [1000, 1000, 0],
        [0, 0, 1000],
        [0, 0, -1000],
        [500, 500, 500],
        [500, 500, -500],
    ];
    for (i, c) in corners.iter().enumerate() {
        for (axis, v) in c.iter().enumerate() {
            sys[0x500 + i * 6 + axis * 2..0x500 + i * 6 + axis * 2 + 2]
                .copy_from_slice(&v.to_le_bytes());
        }
    }
    // Material index per polygon @0x540.
    sys[0x540..0x545].copy_from_slice(&[0, 1, 0, 1, 0]);

    // Polygons @0x480, 16 bytes each.
    let p = 0x480;
    // Triangle: area 0.5, v 0/1/2 (v2 carries bit-15 flag), edges -,1,-
    put_f32(&mut sys, p, 0.5);
    put_u16(&mut sys, p + 4, 0);
    put_u16(&mut sys, p + 6, 1);
    put_u16(&mut sys, p + 8, 0x8002);
    put_u16(&mut sys, p + 10, 0xFFFF);
    put_u16(&mut sys, p + 12, 1);
    put_u16(&mut sys, p + 14, 0xFFFF);
    // Box: v 0/1/3/2
    put_u32(&mut sys, p + 16, 0xcdcd_cdcb);
    for (i, v) in [0u16, 1, 3, 2].iter().enumerate() {
        put_u16(&mut sys, p + 16 + 4 + i * 2, *v);
    }
    put_u16(&mut sys, p + 16 + 12, 0xFFFF);
    put_u16(&mut sys, p + 16 + 14, 0xFFFF);
    // Capsule: v1=4 (+2), radius 0.25 (+4), v2=5 (+8)
    put_u32(&mut sys, p + 32, 0x0004_cdca);
    put_f32(&mut sys, p + 32 + 4, 0.25);
    put_u16(&mut sys, p + 32 + 8, 5);
    // Sphere: v=6, radius 0.5
    put_u32(&mut sys, p + 48, 0x0006_cdc9);
    put_f32(&mut sys, p + 48 + 4, 0.5);
    // Cylinder: v1=6, radius 0.1, v2=7
    put_u32(&mut sys, p + 64, 0x0006_cdcc);
    put_f32(&mut sys, p + 64 + 4, 0.1);
    put_u16(&mut sys, p + 64 + 8, 7);
    sys
}

#[test]
fn ybn_binary_synthetic_decode() {
    let data = rsc7(43, &synthetic_ybn_system());
    let detailed = parse_ybn_binary_detailed("synthetic.ybn", &data);
    let root = detailed.root.as_ref().expect("root");
    assert_eq!(root.node_type, "Composite");
    assert_eq!(root.count_nodes(), 2);
    assert_eq!(root.count_vertices(), 8);
    assert_eq!(root.count_polygons(), 5);
    assert_eq!(root.children.len(), 1);
    assert_eq!(root.children[0].type_flags, 0x3c);
    assert_eq!(root.children[0].include_flags, 0x07f3_bec0);
    let child = root.children[0].node.as_ref().unwrap();
    assert_eq!(child.node_type, "GeometryBVH");
    assert_eq!(child.margin, 0.04);
    let geom = child.geometry.as_ref().unwrap();
    assert_eq!(geom.material_count, 2);
    assert_eq!(geom.vertices[1], [1.0, 0.0, 0.0]);
    assert_eq!(geom.vertices[5], [0.0, 0.0, -1.0]);
    let kinds: Vec<&str> = geom.polygons.iter().map(|p| p.kind.as_str()).collect();
    assert_eq!(kinds, ["Triangle", "Box", "Capsule", "Sphere", "Cylinder"]);
    let tri = &geom.polygons[0];
    assert_eq!(tri.vertex_indices, [0, 1, 2]);
    assert_eq!(tri.vertex_flags, [false, false, true]);
    assert_eq!(tri.edge_indices, [None, Some(1), None]);
    assert_eq!(tri.area, Some(0.5));
    assert_eq!(tri.material_index, Some(0));
    assert_eq!(geom.polygons[1].vertex_indices, [0, 1, 3, 2]);
    assert_eq!(geom.polygons[1].material_index, Some(1));
    assert_eq!(geom.polygons[2].vertex_indices, [4, 5]);
    assert_eq!(geom.polygons[2].radius, Some(0.25));
    assert_eq!(geom.polygons[3].vertex_indices, [6]);
    assert_eq!(geom.polygons[3].radius, Some(0.5));
    assert_eq!(geom.polygons[4].vertex_indices, [6, 7]);
    assert_eq!(geom.polygons[4].radius, Some(0.1));

    let deep = parse_ybn_binary("synthetic.ybn", &data);
    assert_eq!(deep.status, SupportStatus::PartiallySupported);
    match &deep.resource {
        ParsedResource::Bounds { root } => {
            assert_eq!(root.node_type, "Composite");
            assert_eq!(root.children.len(), 1);
            assert_eq!(root.children[0].vertices.len(), 8);
            assert_eq!(root.children[0].polygons.len(), 5);
            assert_eq!(root.children[0].polygons[2].kind, "Capsule");
        }
        other => panic!("expected bounds, got {other:?}"),
    }
}

#[test]
fn ybn_binary_primitive_root_and_unknown_type() {
    // Box root (type 3, proven from YFT pairs): base fields only.
    let mut sys = vec![0u8; 8192];
    bound_base(&mut sys, 0, 3);
    let d = parse_ybn_binary_detailed("box.ybn", &rsc7(43, &sys));
    let root = d.root.unwrap();
    assert_eq!(root.node_type, "Box");
    assert!(root.geometry.is_none() && root.children.is_empty());

    // Unknown type: labelled, diagnostic, no invented structure.
    let mut sys = vec![0u8; 8192];
    bound_base(&mut sys, 0, 7);
    let d = parse_ybn_binary_detailed("unk.ybn", &rsc7(43, &sys));
    assert_eq!(d.root.unwrap().node_type, "Unknown(7)");
    assert!(d.diagnostics.iter().any(|x| x.code == "ybn_bound_type_unproven"));
}

#[test]
fn ybn_binary_malformed_inputs() {
    let d = parse_ybn_binary_detailed("x.ybn", b"NOPE");
    assert!(d.root.is_none() && !d.diagnostics.is_empty());

    let mut v44 = rsc7(43, &synthetic_ybn_system());
    v44[4..8].copy_from_slice(&44u32.to_le_bytes());
    let d = parse_ybn_binary_detailed("x.ybn", &v44);
    assert!(d.root.is_none());
    assert!(d.diagnostics.iter().any(|x| x.code == "ybn_version_unproven"));

    let full = rsc7(43, &synthetic_ybn_system());
    let d = parse_ybn_binary_detailed("x.ybn", &full[..full.len() / 2]);
    assert!(d.root.is_none() && !d.diagnostics.is_empty());

    let mut lying = rsc7(43, &synthetic_ybn_system());
    lying[8..12].copy_from_slice(&0x0400_0004u32.to_le_bytes());
    let d = parse_ybn_binary_detailed("x.ybn", &lying);
    assert!(d.root.is_none());
    assert!(d.diagnostics.iter().any(|x| x.code == "rsc7_segment_size_mismatch"));

    // Child pointer outside the system segment.
    let mut sys = synthetic_ybn_system();
    put_ptr(&mut sys, 0x400, 0x9000);
    let d = parse_ybn_binary_detailed("x.ybn", &rsc7(43, &sys));
    assert!(d.diagnostics.iter().any(|x| x.code == "rsc7_pointer_out_of_bounds"));

    // Cycle: child points back at the root.
    let mut sys = synthetic_ybn_system();
    put_ptr(&mut sys, 0x400, 0);
    let d = parse_ybn_binary_detailed("x.ybn", &rsc7(43, &sys));
    assert!(d.diagnostics.iter().any(|x| x.code == "ybn_node_cycle"));

    // Polygon vertex index out of range + unknown polygon type.
    let mut sys = synthetic_ybn_system();
    put_u16(&mut sys, 0x480 + 4, 99);
    put_u32(&mut sys, 0x480 + 16, 0xcdcd_cdcd); // type 5
    let d = parse_ybn_binary_detailed("x.ybn", &rsc7(43, &sys));
    assert!(d.diagnostics.iter().any(|x| x.code == "ybn_polygon_vertex_out_of_range"));
    assert!(d.diagnostics.iter().any(|x| x.code == "ybn_polygon_type_unknown"));

    // Vertex count over cap.
    let mut sys = synthetic_ybn_system();
    put_u32(&mut sys, 0x100 + 0xD0, 999_999);
    let d = parse_ybn_binary_detailed("x.ybn", &rsc7(43, &sys));
    assert!(d.diagnostics.iter().any(|x| x.code == "ybn_geometry_count_over_cap"));

    // Null child slot is kept as None, not invented.
    let mut sys = synthetic_ybn_system();
    put_u32(&mut sys, 0x400, 0);
    let d = parse_ybn_binary_detailed("x.ybn", &rsc7(43, &sys));
    let root = d.root.unwrap();
    assert!(root.children[0].node.is_none());
    assert_eq!(root.count_nodes(), 1);
}

/// Two drawables in hash order, names at drawable+0xA8.
fn synthetic_ydd_system() -> Vec<u8> {
    let mut sys = vec![0u8; 8192];
    let mut names = ["test_object_a_lod", "test_object_b_lod"];
    names.sort_by_key(|n| joaat(n));
    put_ptr(&mut sys, 0x20, 0x80); // hashes
    put_u16(&mut sys, 0x28, 2);
    put_u16(&mut sys, 0x2A, 2);
    put_ptr(&mut sys, 0x30, 0x60); // drawable pointers
    put_u16(&mut sys, 0x38, 2);
    put_u16(&mut sys, 0x3A, 2);
    for (i, name) in names.iter().enumerate() {
        let drawable = 0x100 + i * 0xD0;
        let name_off = 0x400 + i * 0x40;
        put_ptr(&mut sys, 0x60 + i * 8, drawable);
        put_u32(&mut sys, 0x80 + i * 4, joaat(name));
        put_ptr(&mut sys, drawable + 0xA8, name_off);
        sys[name_off..name_off + name.len()].copy_from_slice(name.as_bytes());
    }
    sys
}

#[test]
fn ydd_binary_synthetic_decode() {
    let data = rsc7(165, &synthetic_ydd_system());
    let detailed = parse_ydd_binary_detailed("synthetic.ydd", &data);
    assert_eq!(detailed.entries.len(), 2, "{:?}", detailed.diagnostics);
    assert!(detailed.diagnostics.is_empty(), "{:?}", detailed.diagnostics);
    let names: Vec<&str> = detailed.entries.iter().map(|e| e.name.as_str()).collect();
    assert!(names.contains(&"test_object_a_lod") && names.contains(&"test_object_b_lod"));
    for e in &detailed.entries {
        assert_eq!(joaat(&e.name), e.hash);
        assert!(e.drawable_offset >= 0x100);
    }
    let deep = parse_ydd_binary("synthetic.ydd", &data);
    assert_eq!(deep.status, SupportStatus::PartiallySupported);
    match &deep.resource {
        ParsedResource::DrawableDictionary { drawables, .. } => {
            assert_eq!(drawables.len(), 2);
            assert!(drawables.iter().all(|d| d.name.is_some() && d.models.is_empty()));
        }
        other => panic!("expected drawable dictionary, got {other:?}"),
    }
}

#[test]
fn ydd_binary_malformed_inputs() {
    let d = parse_ydd_binary_detailed("x.ydd", b"NOPE");
    assert!(d.entries.is_empty() && !d.diagnostics.is_empty());

    // Gen9 v159: reported, not force-parsed.
    let mut v159 = rsc7(165, &synthetic_ydd_system());
    v159[4..8].copy_from_slice(&159u32.to_le_bytes());
    let d = parse_ydd_binary_detailed("x.ydd", &v159);
    assert!(d.entries.is_empty());
    assert!(d.diagnostics.iter().any(|x| x.code == "ydd_version_unproven"));

    let full = rsc7(165, &synthetic_ydd_system());
    let d = parse_ydd_binary_detailed("x.ydd", &full[..full.len() / 2]);
    assert!(d.entries.is_empty() && !d.diagnostics.is_empty());

    // Drawable pointer outside the system segment.
    let mut sys = synthetic_ydd_system();
    put_ptr(&mut sys, 0x60, 0x9000);
    let d = parse_ydd_binary_detailed("x.ydd", &rsc7(165, &sys));
    assert_eq!(d.entries.len(), 1);
    assert!(d.diagnostics.iter().any(|x| x.code == "rsc7_pointer_out_of_bounds"));

    // Name/hash mismatch is reported, entry kept with its real name.
    let mut sys = synthetic_ydd_system();
    put_u32(&mut sys, 0x80, 0xDEAD_BEEF);
    let d = parse_ydd_binary_detailed("x.ydd", &rsc7(165, &sys));
    assert!(d.diagnostics.iter().any(|x| x.code == "ydd_hash_name_mismatch"));

    // Count over cap.
    let mut sys = synthetic_ydd_system();
    put_u16(&mut sys, 0x28, 20_000);
    put_u16(&mut sys, 0x2A, 20_000);
    let d = parse_ydd_binary_detailed("x.ydd", &rsc7(165, &sys));
    assert!(d.entries.is_empty());
    assert!(d.diagnostics.iter().any(|x| x.code == "rsc7_array_too_large"));
}

/// Real-corpus probe (ignored, env-gated, read-only):
/// PHASE18_GT_YBN / PHASE18_GT_YDD = szio ground-truth pair files,
/// PHASE18_BENGKEL_DIR = bengkel stream dir,
/// PHASE18_LSHH_YBN = water_col_lshh.ybn,
/// PHASE18_MANZ01_DIR = manz01 stream dir.
#[test]
#[ignore]
fn phase18_real_ybn_ydd_probe() {
    if let Ok(path) = std::env::var("PHASE18_GT_YBN") {
        let data = std::fs::read(&path).unwrap();
        let d = parse_ybn_binary_detailed("test_bounds.ybn", &data);
        let root = d.root.as_ref().unwrap();
        assert_eq!(root.node_type, "Composite");
        assert_eq!(root.children.len(), 1);
        assert_eq!(root.children[0].type_flags, 0x3c);
        assert_eq!(root.children[0].include_flags, 0x07f3_bec0);
        let child = root.children[0].node.as_ref().unwrap();
        assert_eq!(child.node_type, "GeometryBVH");
        let geom = child.geometry.as_ref().unwrap();
        assert_eq!(geom.vertices.len(), 2);
        assert_eq!(geom.polygons.len(), 1);
        assert_eq!(geom.polygons[0].kind, "Capsule");
        assert_eq!(geom.polygons[0].radius, Some(0.25));
        assert_eq!(geom.polygons[0].material_index, Some(0));
        assert_eq!(geom.material_count, 1);
        // Vertex set equals the XML pair {(0,0,0.5),(0,0,-0.5)}
        // (order differs: binary stores -0.5 first).
        let mut zs: Vec<f32> = geom.vertices.iter().map(|v| v[2]).collect();
        zs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        assert!((zs[0] + 0.5).abs() < 1e-4 && (zs[1] - 0.5).abs() < 1e-4, "{zs:?}");
        println!("gt ybn ok diagnostics={:?}", d.diagnostics);
    }
    if let Ok(path) = std::env::var("PHASE18_GT_YDD") {
        let data = std::fs::read(&path).unwrap();
        let d = parse_ydd_binary_detailed("test_drawable_dictionary.ydd", &data);
        assert_eq!(d.entries.len(), 2, "{:?}", d.diagnostics);
        assert!(d.diagnostics.is_empty(), "{:?}", d.diagnostics);
        let names: Vec<&str> = d.entries.iter().map(|e| e.name.as_str()).collect();
        assert!(names.contains(&"test_object_a_lod") && names.contains(&"test_object_b_lod"));
        println!("gt ydd entries={names:?}");
    }
    if let Ok(dir) = std::env::var("PHASE18_BENGKEL_DIR") {
        // (file, nodes, vertices, polygons) counted on the corpus.
        let expected = [
            ("dt1_25_0.ybn", 3usize, 3413usize, 3102usize),
            ("dt1_rd1_8.ybn", 10, 14302, 16987),
            ("hi@dt1_25_0.ybn", 2, 6348, 3616),
            ("hi@dt1_rd1_9.ybn", 5, 21653, 13192),
            ("noyagarage.ybn", 2, 296, 558),
        ];
        for (name, nodes, verts, polys) in expected {
            let data = std::fs::read(format!("{dir}/{name}")).unwrap();
            let d = parse_ybn_binary_detailed(name, &data);
            let root = d.root.as_ref().unwrap_or_else(|| panic!("{name}: {:?}", d.diagnostics));
            assert_eq!(root.node_type, "Composite", "{name}");
            assert_eq!(
                (root.count_nodes(), root.count_vertices(), root.count_polygons()),
                (nodes, verts, polys),
                "{name}"
            );
            let bad: Vec<_> = d
                .diagnostics
                .iter()
                .filter(|x| !matches!(x.code, "ybn_bvh_tree_undecoded" | "ybn_geometry_aux_undecoded"))
                .collect();
            assert!(bad.is_empty(), "{name}: {bad:?}");
            println!("{name} nodes={nodes} verts={verts} polys={polys}");
        }
    }
    if let Ok(path) = std::env::var("PHASE18_LSHH_YBN") {
        let data = std::fs::read(&path).unwrap();
        let d = parse_ybn_binary_detailed("water_col_lshh.ybn", &data);
        let root = d.root.as_ref().unwrap();
        assert_eq!((root.count_nodes(), root.count_vertices(), root.count_polygons()), (2, 92, 80));
        println!("water_col_lshh ok");
    }
    if let Ok(dir) = std::env::var("PHASE18_MANZ01_DIR") {
        let mut total = 0usize;
        let mut files = 0usize;
        for entry in std::fs::read_dir(&dir).unwrap().flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.to_ascii_lowercase().ends_with(".ydd") {
                continue;
            }
            files += 1;
            let data = std::fs::read(entry.path()).unwrap();
            let d = parse_ydd_binary_detailed(&name, &data);
            assert_eq!(d.entries.len(), 1, "{name}: {:?}", d.diagnostics);
            assert!(d.diagnostics.is_empty(), "{name}: {:?}", d.diagnostics);
            total += d.entries.len();
            println!("{name} -> {}", d.entries[0].name);
        }
        assert_eq!((files, total), (15, 15));
    }
}
