# Phase 13 Report — GTA V Asset Format Reader

Tanggal: 29 Desember 2026. Baseline main `9517c2e` (Phase 11/12
merge, bukti Windows `ce147fc`). Modul terpisah
`src-tauri/src/gta5/`; engine GTA SA, ekspor Pawn, dan Mapping
Studio tidak diubah perilakunya. Semua aset GTA V read-only.
Status format jujur dari bukti parser+sampel, bukan asumsi.
Detail inventaris: `docs/PHASE_13_FORMAT_INVENTORY.md`.

## Yang diimplementasikan

- **P13-0 Audit/inventaris**: sampel nyata ls_hills_house (23 YDR,
  19 YMAP, 6 YTD, 1 YTYP, 1 YBN, 1 YMF), manz01 (15 YDD, 15 YTD,
  1 YFT), Sollumz/szio test assets; 110/110 RSC7 ter-inflate
  persis (cross-check zlib). Tidak ada sampel .rpf.
- **P13-1 RPF7 reader**: header/TOC/names, entry dir/file/resource,
  bounds/overflow/cap, ekstraksi file polos stored/DEFLATE ke
  memori, guard path-traversal. Retail terenkripsi AES/NG =
  UNSUPPORTED (kunci tidak ada, tidak dipalsukan). Status
  UNVERIFIED (tanpa sampel retail).
- **P13-2 Resource framework + deep parse**: kontainer RSC7
  (header 16B + raw DEFLATE internal, tanpa dependency baru),
  identifikasi versi, segment introspection (nama string ASCII,
  page-multiple 8192), dan deep parse CodeWalker/Sollumz XML:
  Drawable (geometri posisi/normal/colour/UV/index, material +
  texture ref, LOD, bounds, embedded textures), DrawableDictionary,
  TextureDictionary, BoundsFile (children/vertices/polygons,
  room_id), CMapData (entities + extents), CMapTypes (archetypes).
  Binary RSC7 inner geometry **belum** diparse — diagnostic
  eksplisit, tidak ada geometri karangan.
- **P13-3 GTA V Asset Browser UI**: route `#/gta5` terpisah di
  sidebar (seksi "GTA V (Phase 13)"), buka file/folder/RPF dari
  path pilihan pengguna (pola input path yang sama dengan Asset
  Importer; tidak ada plugin dialog di proyek), daftar resource +
  filter nama/tipe, inspector metadata/status/diagnostic/
  provenance/dependency, empty/error state, tanpa tombol mati.
  Folder scan rekursif cap kedalaman 8 / 5.000 file / parse
  ≤64 MiB per file, symlink tidak diikuti.
- **P13-4 Dependency graph**: edge hanya dari referensi eksplisit
  (entity→archetype, archetype→texture/drawable/physics
  dictionary, drawable→texture, map parent, dictionary→texture),
  resolved hanya bila target benar-benar ada, diagnostic
  missing/unresolved/circular.
- **P13-5 Preview**: geometri drawable CW-XML dirender Three.js
  (sumbu Z-up→Y-up `(x,z,-y)`, warna material per shader index,
  vertex colour, bounds box oranye, orbit, disposal penuh).
  Binary RSC7: metadata + nama string + diagnostic partial,
  tanpa model palsu. Cap preview 1.000.000 vertex di IPC.
- **P13-6 Cache/regression**: cache parse in-memory berversi
  (v1), kunci path kanonis+entry, fingerprint
  size+mtime+SHA-256 byte terparse; fingerprint berubah = parse
  ulang (stale tidak pernah disajikan), provenance tersimpan.
  Tanpa migrasi database.

## Status format

| Format | Status | Bukti |
|---|---|---|
| RPF7 | UNVERIFIED (retail terenkripsi UNSUPPORTED) | fixture sintetis, 0 sampel |
| YDR/YDD/YFT/YTD/YBN/YMAP/YTYP binary RSC7 | PARTIALLY_SUPPORTED | 110 sampel nyata: header+inflate eksak+nama string |
| YMF (PSIN) | HEADER_ONLY | 1 sampel |
| CW-XML drawable/dictionary/texture/bounds/ymap/ytyp | PARTIALLY_SUPPORTED | deep parse + fixture + sampel XML |
| CW-XML Fragment | HEADER_ONLY | root dikenali, belum deep-parse |

## Pengujian

- Rust `test:rust-linux` (stub linking Linux, bukan bukti
  Windows): **236 passed, 0 failed, 29 ignored** (termasuk 3 test
  browser baru: folder+cache+invalidasi, path hilang, RSC7
  metadata-only).
- JS penuh 35 suite: **2.276 passed, 0 failed** (pawn 253
  byte-identik termasuk). `tsc --noEmit` bersih. Build lulus (chunk `gta5`
  11,22 kB lazy; warning three-core lama tetap).
- Validasi Windows disiapkan, **pending Bent**:
  `npm run validate:phase13-gta5-browser` (fixture temp atau
  `--sample <path>` nyata; JSON+screenshot, exit 0/1/2,
  structural-only exit 0 terverifikasi). MANUAL REVIEW PENDING.

## Limitasi jujur

- Geometri/material/tekstur/collision di dalam binary RSC7 belum
  terdekode (split segmen system/graphics dari flags belum
  terbukti); jalur geometri nyata saat ini CW-XML.
- RPF retail terenkripsi tidak dapat dibaca; resource entry RPF
  hanya metadata TOC.
- Tekstur GTA V belum didekode pikselnya (nama/dimensi/format
  saja); preview material warna datar per shader.
- Fragment (YFT) binary maupun XML belum deep-parse.

## File stage 3

Dibuat: `src-tauri/src/gta5/browser.rs`, `src/views/gta5.ts`,
`src/three/gta5-preview.ts`,
`scripts/validate-phase13-gta5-browser.mjs`, `PHASE_13_REPORT.md`.
Diubah: `src-tauri/src/gta5/mod.rs`, `src-tauri/src/commands.rs`
(2 command), `src-tauri/src/lib.rs`, `src/lib/types.ts`,
`src/lib/api.ts`, `src/lib/context.ts`, `src/main.ts`,
`src/ui/shell.ts`, `package.json`.
