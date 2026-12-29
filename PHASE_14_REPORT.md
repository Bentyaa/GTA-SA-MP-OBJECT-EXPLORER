# Phase 14 Report — Geometry, Texture, Material & Collision Converter

Tanggal: 29 Desember 2026. Baseline main `9517c2e` (Phase 11/12),
Phase 13 reader terpisah di `src-tauri/src/gta5/`. Converter adalah
modul top-level terpisah `src-tauri/src/convert14/`
(**Reader ≠ Converter ≠ Exporter**); engine GTA SA hanya dipakai
ulang sebagai decoder DXT terbukti dan pembaca round-trip. Ekspor
Pawn, scene format, dan migrasi database tidak diubah (tanpa
migrasi baru). Semua sumber GTA V read-only, tanpa
dependency/CDN/API eksternal baru. Arsitektur:
`docs/PHASE_14_ARCHITECTURE.md`, kesiapan MLO:
`docs/PHASE_15_READINESS.md`.

## Yang diimplementasikan

- **P14-0/P14-1 Arsitektur + Common IR** (`convert14::ir`):
  submesh (posisi/normal/tangent/UV/vertex colour/index/material
  ref/bounds), material (base colour, diffuse + semua slot,
  alpha, blend, flags, properti tak terdukung dipertahankan),
  tekstur (dimensi/format/mip/alpha/piksel RGBA8/provenance),
  collision tree + primitif + `room_id`, entity + transform,
  `InteriorExtension` Phase 15. Tiap grup properti berstatus
  Native/Converted/Approximated/Unsupported/Missing — kehilangan
  eksplisit, tidak diam-diam.
- **P14-2 Geometry converter**: sumbu GTA V = GTA SA (X timur,
  Y utara, Z atas, meter) → identitas, winding dipertahankan;
  UV tanpa V-flip untuk target SA (opsi flip untuk GLB), skala
  uniform opsional, normal direnormalisasi, segitiga
  degenerate/invalid/non-finite dibuang terhitung dengan
  diagnostic, multi-geometry/multi-material/LOD dipertahankan.
- **P14-3 Texture converter**: metadata CW-XML + decode sidecar
  `.dds` (DXT1/3/5 + BGRA memakai decoder TXD Phase 11,
  pixel-exact fixture); BC7/ATI = Unsupported; sidecar hilang =
  diagnostic `texture_sidecar_missing`, piksel tidak dikarang;
  duplikat terdeteksi; alpha dipertahankan.
- **P14-4 Material converter**: tabel pemetaan diffuse/tint/
  alpha/blend ke padanan SA; bump/specular/emissive tanpa padanan
  dipertahankan sebagai metadata + warning, fallback diffuse+tint.
- **P14-5 Collision converter**: tree → model datar SA;
  triangle/sphere/box exact, capsule/cylinder → rantai sphere
  (Approximated terhitung), box polygon → AABB, material index
  hanya bila ada (absen = 0/Missing, >255 clamp + diagnostic),
  metrik sumber vs hasil (counts, bounds, volume, luas mesh).
- **P14-6 Compatibility + exporter SA**: laporan per aset vs
  batas format terbukti (DFF u16 index, TXD nama 32 B/dimensi
  ≤8192, COL u16 counts + i16/128 ±255,992 m) dengan status
  CONVERTED_EXACT/APPROXIMATED/WITH_LOSS/PARTIALLY_CONVERTED/
  BLOCKED/UNSUPPORTED. Writer DFF/TXD/COL2/COL3 dibuktikan dengan
  dibaca ulang reader SA lama (`round_trip`); perilaku in-game
  **tidak** diklaim. Splitting >65.536 vertex dan desimasi
  collision belum ada (BLOCKED jujur).
- **P14-7 Conversion UI + pipeline** (`convert14::pipeline`,
  panel "Konversi GTA V → GTA SA" di view GTA V): pilih resource
  → preview sumber → analisis kompatibilitas (status, cek per
  batas, diagnostic, material/tekstur) → opsi (skala, UV flip,
  format DFF/TXD/COL, format TXD, versi COL, model ID) →
  konversi+ekspor ke folder pilihan pengguna → preview hasil IR
  Three.js + perbandingan hitungan sumber vs hasil + round-trip
  counts + warning. Ekspor semantik Phase 8: konflik atomik tanpa
  overwrite, timpa hanya dengan fingerprint yang dilihat
  pengguna (tombol muncul saat konflik), temp+rename, basename
  disanitasi, folder di dalam `SERVER_SAMP_CEF` ditolak, format
  tak terpilih tidak pernah ditulis. Riwayat konversi sesi
  ditampilkan. Command: `gta5_convert_inspect`,
  `gta5_convert_export`.
- **P14-8 Batch**: antrean UI (tambah terpilih/semua/kosongkan),
  core `batch_convert` teruji headless: isolasi output per item
  `<folder>/<stem>/`, satu gagal tidak merusak item lain, cap
  1.000 item, cancel dicek sebelum tiap item (item belum mulai
  tidak menulis apa pun; item berjalan menyelesaikan tulis atomik
  per file), retry hanya item gagal, laporan per item +
  ringkasan. Progress batch adalah status berjalan/selesai +
  tombol batal (satu IPC), bukan persen per item — jujur.
  Command: `gta5_convert_batch`, `gta5_convert_cancel`.
- **P14-9 Round-trip validation**: fixture single/multi geometry,
  multi-material, textured, alpha, collision mesh+primitif,
  missing dependency (sidecar + diffuse tak dikenal), unsupported
  property, malformed bytes — metrik geometri/material/tekstur/
  collision dibandingkan setelah dibaca ulang reader SA.
- **P14-10 Benchmark sintetis** (CW-XML 81 vertex/128 segitiga per
  resource, parse+convert+compat+export DFF/COL in-memory,
  Linux stub build; bukan library nyata, memori = estimasi IR):
  
  | Resource | Parse | Convert | Export | Total | /detik | Output | IR ~ |
  |---|---|---|---|---|---|---|---|
  | 1 | 0,51 ms | 0,14 ms | 0,28 ms | 0,93 ms | 1.071 | 4.603 B | 4.452 B |
  | 100 | 31,31 ms | 4,01 ms | 13,98 ms | 49,30 ms | 2.029 | 460.390 B | 445.200 B |
  | 500 | 168,19 ms | 21,82 ms | 74,51 ms | 264,51 ms | 1.890 | 2.302.390 B | 2.226.000 B |
  | 1.000 | 382,56 ms | 60,91 ms | 192,86 ms | 636,33 ms | 1.572 | 4.604.890 B | 4.452.000 B |
  
  Kegagalan 0 di semua ukuran. Command `gta5_convert_benchmark`
  + tombol Benchmark di UI.
- **P14-11 Regression**: di bawah.

## Pengujian (eksak)

- Rust `test:rust-linux` (stub linking Linux, bukan bukti
  Windows/WebView2): **254 passed, 0 failed, 30 ignored**
  (termasuk 5 test stage 3: pipeline inspect/export+konflik+
  seleksi format, batch cancel/retry/isolation, matriks
  round-trip, benchmark 1/100/500/1000).
- JS penuh 35 suite: **2.276 passed, 0 failed** (pawn 253
  byte-identik termasuk — ekspor Pawn tidak berubah).
- `tsc --noEmit` bersih. Build lulus (chunk `gta5` 21,29 kB
  lazy; warning three-core 602,51 kB lama tetap).
  `git diff --check` bersih.
- Validasi Windows disiapkan, **pending Bent**:
  `npm run validate:phase14-conversion` (fixture CW-XML+DDS temp
  atau `--sample <path>` nyata; open→inspect→analisis→preview
  hasil→ekspor→konflik→batch→benchmark, JSON+screenshot,
  exit 0/1/2, structural-only exit 0 terverifikasi).
  MANUAL REVIEW PENDING.

## Limitasi jujur

- Jalur geometri nyata adalah CW-XML; binary RSC7 inner belum
  terdekode (Phase 13) → konversi binary = UNSUPPORTED
  diagnostic, bukan model palsu. RPF retail terenkripsi tetap
  tidak terbaca.
- Tekstur tanpa sidecar `.dds` hanya metadata; TXD ekspor untuk
  tekstur tanpa piksel dilaporkan blocked/loss, tidak dikarang.
  BC7/ATI unsupported. Mipmap ekspor level 0 saja.
- DFF ekspor 1 geometri per submesh LOD terpilih, 1 material per
  geometri; COL3 tanpa shadow mesh; tangent tidak diekstrak.
- In-game SA-MP/open.mp belum diuji; validitas struktural per
  reader SA lama adalah yang terbukti.
- Progress batch bukan persen per item; cancel berlaku antar
  item.

## File stage 3

Dibuat: `src-tauri/src/convert14/pipeline.rs`,
`src-tauri/src/convert14/tests_stage3.rs`,
`scripts/validate-phase14-conversion.mjs`, `PHASE_14_REPORT.md`,
`docs/PHASE_15_READINESS.md`.
Diubah: `src-tauri/src/convert14/mod.rs`,
`src-tauri/src/convert14/export.rs` (seleksi format),
`src-tauri/src/commands.rs` (5 command), `src-tauri/src/lib.rs`,
`src/lib/types.ts`, `src/lib/api.ts`, `src/views/gta5.ts`
(panel konversi), `package.json`.
