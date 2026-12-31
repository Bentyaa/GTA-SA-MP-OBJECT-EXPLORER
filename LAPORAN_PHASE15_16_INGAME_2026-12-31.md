# Laporan Phase 15 + Phase 16 + Uji In-Game

Project: GTA SA-MP Object Explorer / Mapping Studio
Tanggal: 30–31 Desember 2026
Merge Phase 15/16: **PR #13 `09ecea4`** (branch `phase15-mlo`)
Validasi Windows Bent: cargo 266 passed, kedua script LULUS
Uji in-game interior sintetis: **terbukti 31 Desember 2026**

Status jujur: Phase 15 **PARTIAL**, Phase 16 **PARTIAL**.
Archetype MLO asli UNVERIFIED; interior in-game terbukti untuk
fixture sintetis, bukan MLO nyata.

## Phase 15 — MLO Interior Reconstruction

Audit sampel: MLO *instance* nyata ada di workspace
(`test_mlo.ymap.xml`, archetype `test_interior`, 6 exit portal),
tetapi export XML *archetype* MLO nyata tidak ada. Struktur field
dibuktikan dari skema CodeWalker szio/Sollumz di workspace
(`CMloArchetypeDef`, `CMloRoomDef`, `CMloPortalDef`, entitySets,
pintu = entity ber-extension `CExtensionDefDoor`); parser archetype
teruji fixture mengikuti skema persis, status UNVERIFIED terhadap
export archetype nyata. Biner YTYP/YMAP tetap PARTIAL.

Yang dibangun (`src-tauri/src/gta5/mlo.rs`, `src/lib/interior.ts`,
`src/three/mlo-preview.ts`):

- Reader archetype/instance dengan provenance dan diagnostics.
- Rekonstruksi hierarki Interior > Room > Entities/Portals/Doors;
  keanggotaan room/portal **hanya** dari `attachedObjects` sumber,
  tidak pernah ditebak dari posisi.
- Collision association per room/entity dari bounds terdeklarasi,
  dengan diagnostic untuk yang unresolved/duplicate/tanpa collision.
- Command `gta5_mlo_load` read-only, state interior JSON
  round-trip tanpa migrasi; scene Mapping Studio tidak dimutasi.
- Preview interior: room bound boxes, portal quads, marker
  entity/door, collision boxes; kontrol hide/isolate room,
  toggle portal/collision/door, reset, inspector.
- Validation UI severity error/warning/info, klik-untuk-pilih.
- `PHASE_15_REPORT.md`, `docs/PHASE_15_MLO_FORMAT_INVENTORY.md`,
  `validation/phase15/results.json`,
  script `npm run validate:phase15-mlo`.

Bukti: Rust Linux stub 260 passed, JS interior 13, tsc bersih,
build ok. Windows Bent: `validate:phase15-mlo` LULUS exit 0
dengan peringatan collision geometry unverified.

## Phase 16 — Interior Conversion & SA-MP Integration

Modul `src-tauri/src/convert16/` memakai Common Interior IR dari
Phase 15 dan converter Phase 14; exporter DFF DL dan ekspor Pawn
Mapping Studio tidak diubah.

- Compatibility analyzer per properti
  EXACT/APPROXIMATED/CONVERTED_WITH_LOSS/UNSUPPORTED/BLOCKED:
  room = grup logis editor (CONVERTED_WITH_LOSS), portal =
  metadata editor (UNSUPPORTED di engine SA), pintu =
  metadata/transition, timecycle UNSUPPORTED. Tidak ada klaim
  streaming/visibility MLO palsu di SA.
- Geometry per entity via IR Phase 14; **split >65.536 vertex
  diimplementasikan** (`split_submesh` per segitiga, lossless,
  teruji 90k vertex).
- Texture dedup + TXD grouping plan; tekstur tanpa piksel masuk
  `missing_pixels`, tidak ditulis palsu.
- Collision: skala efektif diterapkan konsisten ke geometri,
  pohon collision, dan COL3 tertanam — menutup gap skala
  Phase 14 di jalur interior tanpa menyentuh writer terbukti.
- Object budget manager (objek/vertex/triangle/tekstur/grup TXD/
  collision, per-room count, warning budget editor).
- Door/transition: destination room hanya dari portal
  terdeklarasi, tidak ditebak; metadata saja.
- UI panel Konversi Interior: seleksi room, compatibility,
  budget, door inspector, ringkasan ekspor, batch + retry,
  cancel, benchmark.
- Export pipeline: folder pilihan user, guard produksi
  `SERVER_SAMP_CEF`, no-silent-overwrite + atomic rename,
  DFF/TXD/COL per model (COL3 tertanam), manifest JSON
  sumber→output, laporan compatibility, filterscript Pawn
  terpisah (`AddSimpleModel` newid negatif, `CreateObject`,
  `OnFilterScriptInit`).
- Batch isolasi per interior, round-trip re-read DFF/TXD/COL.
- Benchmark sintetis: 1 room/100 entity 2,64 ms;
  5/500 11,16 ms; 10/1.000 80,47 ms; 25/1.000 20,74 ms.
- `PHASE_16_REPORT.md`, `docs/PHASE_16_COMPATIBILITY_MATRIX.md`,
  `docs/INTERIOR_CONVERSION_ARCHITECTURE.md`,
  script `npm run validate:phase16-interior`.

Bukti: Rust Linux stub 267 passed, JS 2.289/36 suites, tsc +
build bersih. Windows Bent: cargo **266 passed** (selisih satu
dari Linux, tercatat apa adanya), `validate:phase16-interior`
LULUS exit 0 pada fixture sintetis dengan overallStatus BLOCKED
untuk fixture tersebut.

## Uji in-game (31 Desember 2026)

Paket: interior sintetis 2 room (`test_interior`: living +
kitchen, 1 portal, 2 entity `shell`, 1 entity unresolved
sengaja tidak diekspor), diekspor pipeline Phase 16 menjadi
`shell.dff/txd/col` + filterscript `p16test.pwn` (`/p16`).

Perjalanan temuan:

1. Paket v1 memakai newid -2001 yang tabrakan dengan p14test
   di server DL Bent, dan shell pertama tertutup kubus Phase 14
   serta rata apron. Paket v2: newid **-2002**, posisi
   (1510,-2593) dan (1513,-2593) z13.8, model tidak diubah.
2. Compile pertama gagal fatal error 100 karena `p16test.pwn`
   masih di root server sehingga `a_samp` tidak ditemukan;
   dipindah ke `filterscripts\`.
3. `/p16` unknown karena `.amx` belum ada dan `server.cfg`
   belum memuat p16test; pawncc menaruh `.amx` di folder kerja,
   dipindah ke `filterscripts\`.
4. Script v1 di server Bent diperbaiki di tempat
   (-2001→-2002, posisi +10 X, z13.8), compile ulang, restart.

Hasil akhir dari screenshot Bent: `/p16` bekerja, dua bidang
shell merah/merah muda muncul **tanpa peringatan validasi**,
pemain berdiri di atasnya — collision lantai tertanam menahan.
Kubus Phase 14 tetap terlihat dan berfungsi bersamaan.

Kesimpulan: jalur **MLO sintetis → rekonstruksi → konversi
Phase 16 → DFF/TXD + COL3 tertanam → client 0.3.DL** terbukti
in-game, termasuk collision.

## Masih terbuka (jujur)

- Archetype MLO asli UNVERIFIED — butuh export XML MLO nyata
  dari Windows Bent untuk verifikasi parser dan konversi
  interior sungguhan.
- Manual review visual Phase 11–16 masih pending.
- Collision di atas cap COL tetap BLOCKED; desimasi belum ada.
- Room/portal tidak punya perilaku engine di SA — grup editor
  dan metadata saja, sesuai desain.
- open.mp compile, COL4, DXT5 korpus nyata, palette: belum.
