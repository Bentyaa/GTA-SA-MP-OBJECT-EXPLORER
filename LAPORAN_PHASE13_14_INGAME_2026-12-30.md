# Laporan Phase 13 + Phase 14 + Uji In-Game

Project: GTA SA-MP Object Explorer / Mapping Studio
Tanggal: 29–30 Desember 2026
Baseline main: `61645fb` · Merge Phase 13/14: **PR #11 `2cbf75d`**
Bukti validasi Windows: `bd8e711` · Fix DFF DL: **PR #12 `e267f97`**

## Ringkasan

Phase 13 membangun GTA V Asset Reader terpisah, Phase 14 membangun
conversion engine GTA V → IR → GTA SA. Keduanya dikerjakan otonom
per subphase, divalidasi Windows oleh Bent, di-merge, lalu dibuktikan
in-game di server SA-MP 0.3.DL-R1 lokal: kubus hasil konversi muncul
bertekstur dan collision-nya bekerja di semua sisi.

Status jujur: Phase 13 **PARTIAL**, Phase 14 **PARTIAL**,
Phase 15 readiness **PARTIAL**.

## Phase 13 — GTA V Asset Format Reader

Sampel nyata yang ditemukan dan dipakai: ls_hills_house
(23 YDR, 19 YMAP, 6 YTD, 1 YTYP, 1 YBN, 1 YMF), manz01
(15 YDD, 15 YTD, 1 YFT), aset Sollumz/szio + 33 XML CodeWalker.
**110/110 file RSC7 ter-inflate persis** terbukti dua jalur.

| Item | Hasil |
|---|---|
| P13-0 | Inventaris format `docs/PHASE_13_FORMAT_INVENTORY.md` |
| P13-1 | RPF7 reader: TOC/names/bounds/traversal guard; terenkripsi AES/NG = UNSUPPORTED, nol sampel nyata = UNVERIFIED |
| P13-2 | Framework resource RSC7/PSIN/XML; deep parse XML Drawable/TextureDictionary/BoundsFile/CMapData/CMapTypes; biner RSC7 metadata + name-string provenance, geometri biner tidak difabrikasi |
| P13-3 | GTA V Asset Browser terpisah (`#/gta5`): filter, inspector, diagnostic, provenance |
| P13-4 | Dependency graph dari referensi eksplisit + diagnostic missing/unresolved/circular |
| P13-5 | Preview Three geometri XML nyata + bounds; biner tanpa model palsu |
| P13-6 | Cache parse berversi fingerprint SHA-256, tanpa migrasi |

Status format: YDR/YDD/YTD/YBN/YMAP/YTYP/YFT
PARTIALLY_SUPPORTED, YMF HEADER_ONLY, RPF UNVERIFIED.

## Phase 14 — Conversion Engine

Arsitektur: Reader `gta5/` ≠ Converter `convert14/` ≠ Exporter
`assets/`. GTA SA engine dan ekspor Pawn tidak disentuh
(byte-identik, player literal).

| Item | Hasil |
|---|---|
| P14-1 | IR lengkap + status per properti + field Phase 15 (room/portal/door) |
| P14-2 | Geometry: GTA V & SA sama Z-up RH → mapping identitas teruji, diagnostic degenerate/NaN/missing |
| P14-3 | Texture: XML metadata saja, piksel sidecar DDS DXT1/3/5+BGRA terdekode, BC7 Unsupported |
| P14-4 | Material mapping Exact/Approximate/Unsupported, fallback terdokumentasi |
| P14-5 | Collision: triangle/sphere/box exact, capsule→rantai sphere Approximated, metrik sumber vs hasil |
| P14-6 | Compatibility report per aset + exporter DFF/TXD/COL round-trip reader SA; di luar batas = BLOCKED |
| P14-7 | Panel konversi: analisis, opsi, ekspor folder, preview hasil, warning, riwayat |
| P14-8 | Batch queue cancel/retry, isolasi per item |
| P14-9 | Round-trip fixture matrix |
| P14-10 | Benchmark sintetis 1.000 resource 636 ms headless, 374 ms di Windows Bent |
| P14-11 | Regression penuh + `PHASE_14_REPORT.md` + `docs/PHASE_15_READINESS.md` |

Validasi Windows Bent: cargo **253 passed**, script
`validate:phase13-gta5-browser` dan `validate:phase14-conversion`
LULUS exit 0. JS penuh 2.276 passed.

## Uji in-game (30 Desember 2026)

Paket uji: kubus 2 m dari `sollumz_cube.ydr.xml` + tekstur
`sollumz_icon.dds` (DXT1 64×64 berpiksel nyata), collision box
±1 m dari sampel bounds. Diekspor jadi `p14test.dff/.txd/.col`.

Perjalanan temuan, semuanya dari bukti Bent:

1. Server GM_MAPPING ternyata **0.3.7-R2** — custom model hanya
   ada di 0.3.DL/open.mp, kubus tidak mungkin muncul.
2. Paket server **0.3.DL-R1** resmi disiapkan; dari contoh bawaan
   `wallzzz` terbukti newid objek custom **negatif** (-2001).
3. Filterscript awal memakai `OnGameModeInit` — diperbaiki ke
   `OnFilterScriptInit`, `/p14` bekerja.
4. Client DL menolak DFF pertama:
   `Could not validate ... Error(44007:0x6) Deleting..`,
   kubus jadi placeholder tanda tanya.
5. Diff chunk-by-chunk melawan `wallzzz.dff` resmi menemukan
   6 perbedaan: chunk tekstur cacat, frame extension mentah,
   geometry extension kosong (tanpa BinMesh PLG), atomic flags 0,
   geometry tanpa bit LIGHT, dan clump tanpa collision tertanam.
   **Collision DL ditanam di dalam DFF** (chunk COL3 `0x253F2FF`),
   bukan file .col terpisah.
6. Exporter diperbaiki menyamai referensi, DFF diregenerasi
   1.483 → 1.901 B dengan COL3 tertanam, regression test baru,
   Rust 255 passed, merge PR #12 `e267f97`.

Hasil akhir in-game yang dilaporkan Bent: kubus merah muda muncul
bertekstur, tidak ada peringatan validasi, pemain tertahan saat
menabrak sisi depan dan semua sisi lain, dan berhasil memanjat
serta berdiri di atas kubus.

Kesimpulan: jalur **XML GTA V → IR → DFF/TXD/COL → client DL**
terbukti ujung-ke-ujung, termasuk collision.

## Masih terbuka (jujur)

- Geometri biner RSC7 belum terdekode; konversi biner UNSUPPORTED.
- RPF terenkripsi UNSUPPORTED; RPF tak terenkripsi UNVERIFIED.
- Tekstur ls_hills_house tanpa sidecar DDS = metadata saja.
- Skala ekspor belum diterapkan ke collision tertanam.
- Splitting geometri >65.536 vertex dan desimasi collision belum ada.
- Phase 15 MLO belum dimulai; butuh sampel XML MLO
  (archetype MLO + ymap interior) untuk rekonstruksi room/portal.
- Manual review visual workspace Phase 11/12 masih pending.
