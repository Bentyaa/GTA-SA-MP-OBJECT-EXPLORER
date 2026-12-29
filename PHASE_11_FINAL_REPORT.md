# Phase 11 — Laporan Final (P11-8 Validasi Headless)

Tanggal: 29 Desember 2026 · Branch: `phase11-asset-engine`
Status: **headless selesai; validasi Windows/WebView2 pending di
mesin Bent; MANUAL REVIEW PENDING.** Laporan ini tidak mengklaim
validasi Windows atau pemeriksaan manual sudah dilakukan.
Tanpa commit/push (push di akhir rangkaian per instruksi Bent).

Laporan per tahap: `PHASE_11_BASELINE_AUDIT.md`,
`PHASE_11_DFF_REPORT.md`, `PHASE_11_TXD_REPORT.md`,
`PHASE_11_MATERIAL_REPORT.md`, `PHASE_11_COLLISION_REPORT.md`,
`PHASE_11_GLB_REPORT.md`, `PHASE_11_RESOLVER_REPORT.md`,
`PHASE_11_VALIDATION_PERFORMANCE_REPORT.md`.

## Fitur P11-0 s.d. P11-7

- **P11-0 Baseline audit**: inventaris format
  Fully/Partial/Header-only/Unsupported/Malformed/Unverified dari
  bukti repo (IMG 6 archive, IDE 16.161 definisi, DFF 12.964
  terindeks, TXD 2.759, COL 10.155 body-valid), batas parser,
  risiko, area perbaikan. Baseline JS 2.072 passed/30 suite.
- **P11-1 DFF reader advanced**: semua morph target dipertahankan
  (+diagnostic >1), material-list reference slot diresolusi,
  skin plugin 0x0116 diparsing defensif (layout tak tervalidasi =
  diagnostic, bukan karangan), extension 2DFX/HAnim/dll dicatat
  dengan lokasi+ukuran dan dilewati aman, nama mask + filtering
  terbaca, hardening cap payload 64 MiB/geometri/material/atomic/
  morph/bone/children chunk + diagnostic referensi/non-finite.
- **P11-2 TXD/texture**: bug alpha DXT5 cabang a0≤a1 diperbaiki
  (rumus BC3, fixture pixel-exact kedua cabang); decoder 16-bit
  R5G6B5/X1R5G5B5/A1R5G5B5/A4R4G4B4 + A8 baru; mask composition
  `alpha = min(diffuse, mask)` hanya untuk material yang menyebut
  mask, mismatch/tidak ditemukan = diagnostic bernama, tanpa
  resize/substitusi diam-diam; texture inspector membawa txdName,
  maskName, dataSize, decoderStatus. Mipmap: hanya level 0
  didekode, level lain dilaporkan, tidak diklaim.
- **P11-3 Material reconstruction**: dedup material kini mencakup
  warna/flags/mask/textured (tidak lagi tergabung diam-diam),
  alpha blending dari alpha warna/piksel tekstur/mask nyata,
  prelit vertex colour diemisikan sebagai `COLOR_0`, diagnostic
  tekstur hilang per geometri+slot. Preview aproksimasi Three.js,
  bukan shader GTA SA identik. Ekspor material Pawn tidak diubah.
- **P11-4 Collision advanced**: cap model per archive, diagnostic
  face/shadow degenerat, flag surface box, face tak tercakup/
  tercakup ganda face group; viewer: layer face-group, toggle
  primitif terpisah, klik memilih face/sphere/box/face-group,
  highlight, readout ukuran + panel elemen terpilih. Collision
  tetap layer terpisah dari visual mesh.
- **P11-5 GLB pipeline**: `validate_glb_model` menolak geometri/
  primitive kosong, indeks di luar rentang, atribut tak sejajar,
  NaN, payload tekstur rusak — tidak ada yang dibuang/diremap
  diam-diam; `validate_glb` validator byte (chunk, referensi,
  count atribut, min/max vs data, provenance); converter memakai
  frame dari atomic, mencatat geometri kosong/clamp slot, dan
  memvalidasi ulang setiap GLB dari byte-nya sebelum masuk cache.
- **P11-6 Resolver diagnostic**: `model_diagnostic` per model —
  keputusan IDE/DFF/TXD lengkap dengan yang kalah dan faktor
  penentu, COL name-first, `missing[]`/`conflicts[]`/
  `unsupported[]`/`notes[]`; panel di inspector viewer. Urutan
  precedence dan pemenang tidak diubah, duplikat tidak dihapus.
- **P11-7 Corpus validation & performance**: `corpus_report`
  read-only agregat index (definisi, entry IMG, kelas COL,
  dependensi hilang, status konversi; kegagalan preview = `null`
  jujur), batch 500 baris, tanpa membaca byte aset;
  `synthetic_benchmark` 100/500/1.000 keputusan resolver asli.
  Bukan klaim performa library besar.

## Matriks kompatibilitas

| Format/fitur | Status | Bukti / catatan |
|---|---|---|
| IMG VER2, IDE | Supported | 6 archive; 16.161 definisi DB Bent |
| DFF Clump (multi-geometry/material, morph, reference slot) | Supported | Fixture + `a51_radar_scan.dff` nyata; korpus Windows pending |
| DFF non-Clump (2DFX/PLG root) | Unsupported (dicatat) | 11 file korpus lama; bukan model |
| Skin plugin | Partial | Data dipertahankan + diagnostic; **preview belum skinning** |
| Morph animation, efek 2DFX | Partial | Data dicatat/dipertahankan, tidak dirender |
| TXD DXT1/DXT3, A8R8G8B8/X8R8G8B8 | Supported | Decoder + fixture + korpus terindeks |
| TXD DXT5 | **Unverified (korpus)** | Decoder diperbaiki + fixture pixel-exact; sampel korpus nyata belum terbukti, menunggu sensus Windows |
| TXD 16-bit (R5G6B5/X1R5G5B5/A1R5G5B5/A4R4G4B4), A8 | Supported (fixture) | Fixture sintetis pixel-exact; keberadaan di korpus menunggu sensus |
| TXD palette (P8) | **Unsupported** | Layout palette belum terbukti dari sampel, tidak ditebak |
| Texture mask composition | Partial | Konvensi grayscale/alpha, dimensi harus sama; bukti korpus pending |
| Mipmap level >0 | Partial | Dilaporkan, hanya level 0 didekode |
| COL2/COL3 | Supported | 10.155 body-valid, tiling exact |
| COLL v1 | Partial | 30/36 tiling exact, 6 known-corrupt `peds.col` malformed |
| COL4 | **Unsupported — no verified sample** | 0 sampel di 6 archive; format tidak ditebak |
| GLB output + validator | Supported | Fixture variasi + validasi ulang byte; sampel nyata pending |
| Material slot 0–15 | Supported | Preview + compile + in-game cocok (sebelumnya); materialindex multi-geometry fixture + 1 model, bukan universal |
| UV set ke-2 dst. | Partial | Hanya TEXCOORD_0 dari UV set pertama |
| Pawn import | Partial | Fixture + ekspor sendiri + 1 file Texture Studio 351 objek; bukan semua gamemode |
| open.mp compile | **BLOCKED** | qawno/include/server tidak tersedia; tidak diunduh otomatis |

## Hasil validasi headless final (dijalankan ulang tahap ini)

- **JS penuh: 2.085 passed, 0 failed, 31 suite** (seluruh
  `test:*` kecuali `test:rust-linux`; baseline 2.072/30 +
  `test:collision-inspect` 13). Rincian: coords 21, pawn 253,
  material 74, phase5 42, hierarchy 154, runtime 170, guard 96,
  material-preview 79, export 5, transform 57, arrange 61,
  placement 35, environment 65, pawn-import 55, scene-check 35,
  remove-building 32, remove-building-markers 22, viewport 31,
  clipboard-box 38, export-preset 44, shortcuts-history 390,
  surface 34, nested-groups 48, templates 33, measurement 27,
  export-folder 31, modal-transform 69, circle-select 21,
  context-menu 24, pie-menu 26, collision-inspect 13.
- **Regresi ditemukan dan diperbaiki tahap ini**:
  `test:phase5` crash karena stub `Object.create` belum memuat
  field baru P11-4 (`collisionFaceGroups`, `collisionHighlight`,
  `collisionSelection`); stub diperbarui di
  `scripts/test-phase5.mjs` tanpa melonggarkan assertion,
  rerun 42 passed. Produk tidak diubah (constructor nyata selalu
  menginisialisasi field tersebut).
- **Rust `npm run test:rust-linux`: 219 passed, 0 failed,
  26 ignored** (stub linking Linux — bukan bukti GUI/WebView2/
  Windows; baseline Windows Phase 10 cargo 194 passed).
- **`npx tsc --noEmit`: bersih (exit 0).**
- **`npm run build`: lulus (exit 0)**; warning chunk lama tetap:
  `three-core` 602,51 kB (gzip 151,46 kB).
- **`git diff --check`: bersih (exit 0).**
- **Pawn**: suite `test:pawn` 253 passed, termasuk cek
  byte-identical call line tanpa material terhadap exporter
  pra-P7-2 dan player export literal (`playerid ditulis sebagai
  literal 4`, Studio literal 0) — ekspor Pawn byte-identik,
  player tetap literal. Format ekspor tidak diubah Phase 11.
- Keempat script Windows `--structural-only`: exit 0 semua
  (hanya membuktikan script terparse/rencana tercetak, bukan
  validasi Windows).

## Validasi Windows pending (di mesin Bent)

Prasyarat sama seperti sebelumnya: aplikasi berjalan dengan
`$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'`
dan `npm run tauri dev`, lalu dari folder project:

```powershell
npm run validate:phase11-dff
npm run validate:phase11-txd-material
npm run validate:phase11-collision-glb
npm run validate:phase11-resolver-corpus
```

- `validate:phase11-dff` — sampel nyata bistrobar,
  a51_radar_scan (multi-geometry), bar_gatebar01, coach;
  JSON+screenshot, exit 0/1/2.
- `validate:phase11-txd-material` — sensus format raster TXD
  nyata (menentukan status DXT5/16-bit/palette di korpus),
  field inspector, thumbnail, preview material.
- `validate:phase11-collision-glb` — collision payload `.col`
  nyata, toggle/measurement/select viewer, GLB sampel nyata.
- `validate:phase11-resolver-corpus` — read-only: corpus nyata,
  benchmark 100/500/1.000, diagnostic sampel nyata, pemenang
  diagnostic == `model_details`.

**MANUAL REVIEW PENDING** — penilaian visual Bent (preview
material/mask, collision viewer, inspector) belum dilakukan dan
tidak diklaim.

## Risiko tersisa

1. DXT5/16-bit/palette/mask di korpus nyata belum terbukti sampai
   sensus Windows; status di matriks mengikuti hasil itu.
2. Skin/morph/2DFX hanya data+diagnostic, preview belum
   menampilkannya; model ped tampil bind pose apa adanya.
3. Materialindex multi-geometry dan double-sided per material
   belum terbukti universal.
4. Cache GLB lama (sebelum segmen `p11-v1`) tidak divalidasi
   ulang; hanya konversi baru yang melewati validator byte.
5. Angka corpus mengikuti relasi tersimpan; kategori stale
   (P7-1c) butuh impor ulang untuk bukti segar.
6. COL4 unsupported dan open.mp BLOCKED sampai sampel/toolchain
   nyata tersedia.
7. Warning chunk three-core 602,51 kB belum hilang (target
   Phase 12).

## File tahap ini

Dibuat: `PHASE_11_FINAL_REPORT.md` (laporan ini).
Diubah: `scripts/test-phase5.mjs` (stub field P11-4, perbaikan
regresi test saja). Tidak ada perubahan produk, migrasi,
dependensi, atau format ekspor pada tahap P11-8.
