# Phase 13 — GTA V Format Inventory (P13-0)

Tanggal audit: 29 Desember 2026. Modul terpisah `src-tauri/src/gta5/`;
reader GTA SA (`src-tauri/src/assets/`) tidak disentuh. Semua aset
GTA V read-only. Status berasal dari kemampuan parser + bukti
sampel/test, bukan asumsi.

## Sampel nyata yang ditemukan di workspace Bent

| Lokasi | Isi |
|---|---|
| `ls_hills_house/ls_hills_house/stream/` | 23 YDR, 19 YMAP, 6 YTD, 1 YTYP, 1 YBN, 1 YMF (`_manifest.ymf`) — MLO rumah nyata |
| `work/manz01-ped-conversion/input/.../stream/` | 15 YDD, 15 YTD, 1 YFT — ped FiveM nyata |
| Sollumz test assets | 4 YDR, 10 YFT, 2 YTD, 26 CodeWalker XML |
| szio test data | 2 YDR, 2 YDD, 8 YFT, 1 YBN, 7 CodeWalker XML (gen8 + gen9) |
| RPF | **tidak ada sampel .rpf sama sekali** |

Cross-check Python zlib: **110/110 file RSC7** (semua lokasi di
atas) header valid dan payload raw-DEFLATE ter-inflate persis.
Probe Rust yang sama tersedia sebagai test `#[ignore]`
`probe_real_rsc7_samples` (env `GTA5_SAMPLE_DIR`).

## Struktur yang terbukti dari sampel

- Resource (YDR/YDD/YFT/YTD/YBN/YMAP/YTYP) = kontainer **RSC7**:
  magic `RSC7`, version u32 LE, system flags u32, graphics flags
  u32 (header 16 byte), lalu raw DEFLATE (RFC 1951) berisi segmen
  system+graphics terpaginasi.
- Versi teramati: YDR/YDD 165 (gen8) dan 159 (gen9 test asset),
  YFT 162 dan 171, YTD 13, YBN 43, YMAP/YTYP 2.
- `_manifest.ymf` **bukan RSC7** — magic `PSIN`.
- Encoding jumlah halaman di flags word **belum terbukti**; ukuran
  total hasil inflate eksak, split system/graphics dilaporkan
  belum diketahui (diagnostic `segment_split_unproven`), tidak
  ditebak.
- Tidak ada dependency kompresi di `Cargo.toml` (hanya tauri,
  serde, serde_json, rusqlite, thiserror), jadi decoder DEFLATE
  ditulis internal (`gta5/inflate.rs`, stored/fixed/dynamic
  Huffman, cap output) — tanpa dependency baru.

## Status per format (stage 1)

| Format | Fungsi | Reader stage 1 | Sampel | Status | Limitasi |
|---|---|---|---|---|---|
| RPF7 | Arsip GTA V | Header, TOC entry (dir/file/resource), names, bounds/overflow, ekstraksi file polos stored/DEFLATE, guard traversal + cap | 0 (fixture sintetis) | **UNVERIFIED** | Layout dari struktur terdokumentasi; arsip retail terenkripsi AES/NG = UNSUPPORTED (kunci tidak ada, tidak dipalsukan); flags resource di TOC belum terdekode penuh |
| YDR | Drawable | Kontainer RSC7 + inflate eksak, identifikasi versi | 29 | PARTIALLY_SUPPORTED | Geometri/material/bounds di dalam segmen belum diparse (stage berikutnya) |
| YDD | Drawable dictionary | Sama | 17 | PARTIALLY_SUPPORTED | Isi dictionary belum diparse |
| YFT | Fragment | Sama | 19 | PARTIALLY_SUPPORTED | Fragment/cloth/physics belum diparse |
| YTD | Texture dictionary | Sama | 23 | PARTIALLY_SUPPORTED | Tekstur di dalam belum diparse |
| YBN | Bounds/collision | Sama | 2 | PARTIALLY_SUPPORTED | Struktur bounds belum diparse |
| YMAP | Map/entity placement | Sama | 19 | PARTIALLY_SUPPORTED | Entity/MLO belum diparse |
| YTYP | Archetype definitions | Sama | 1 | PARTIALLY_SUPPORTED | Archetype belum diparse |
| YMF | Manifest | Magic PSIN teridentifikasi | 1 | HEADER_ONLY | Struktur PSIN belum diparse |
| CodeWalker/Sollumz XML (`.ydr.xml` dll) | Interchange MLO Bent | Parsing mendalam: Drawable (geometri vertex/normal/colour/UV/index, material+texture ref, bounds), TextureDictionary, BoundsFile (children/vertices/polygons), CMapData entities, CMapTypes archetypes | 33 | PARTIALLY_SUPPORTED | Fragment XML belum deep-parse; atribut vertex tak dikenal = diagnostic, data tidak didekode |

## Keamanan parser

Cap input 512 MiB, cap hasil dekompresi 1 GiB, cap entry RPF
1.000.000, cap names table 64 MiB, validasi offset/ukuran dengan
checked arithmetic, nama entry lolos guard path-traversal sebelum
ekstraksi, satu file rusak menghasilkan diagnostic — tidak
menghentikan pemindaian lain, tidak ada penulisan ke file sumber.

## Stage 2 (P13-2 deep readers + P13-4 dependency graph)

- XML deep parse (`gta5/cwxml.rs` + model `gta5/model.rs` siap
  diangkat ke IR Phase 14): geometri GTAV1 (Position/Normal/
  Colour/TexCoord, stride dari Layout), material/shader parameter
  texture ref, embedded texture dictionary, bounds tree
  (Composite/GeometryBVH, vertices, polygons Triangle/Capsule/dll),
  entity CMapData (archetype/position/rotation/scale/guid),
  archetype CMapTypes (txd/drawable/physics dictionary).
- Binary RSC7 (`gta5/segment.rs`): introspeksi segmen yang
  terbukti saja — header, inflate eksak, kelipatan halaman 8 KiB,
  ekstraksi name-string ASCII (terbukti: nama archetype/txd di
  YTYP ls_hills_house, nama map di YMAP, nama tekstur di YTD).
  Split system/graphics + struktur pointer/geometri biner belum
  terbukti: status PARTIAL + diagnostic `segment_inner_unproven`,
  geometri biner tidak pernah dikarang.
- Dependency graph (`gta5/graph.rs`): edge hanya dari referensi
  eksplisit (entity→archetype, archetype→txd/drawable/physics,
  drawable→texture, ymap→parent), diagnostic missing/unresolved/
  circular, provenance per node.

## Berikutnya (stage 3+)

Asset Browser UI + preview dari hasil parse XML; split segmen
system/graphics dari flags; decode struktur biner per format;
verifikasi RPF menunggu sampel .rpf nyata dari Bent (arsip retail
terenkripsi tetap UNSUPPORTED tanpa kunci).
