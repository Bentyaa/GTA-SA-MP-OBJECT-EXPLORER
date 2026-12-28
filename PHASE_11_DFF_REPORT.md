# Phase 11 — P11-1 DFF Reader Advanced

Tanggal: 29 Desember 2026. Branch `phase11-asset-engine`.
Audit baseline: `PHASE_11_BASELINE_AUDIT.md`.

## Yang dikerjakan

Parser DFF (`src-tauri/src/assets/dff.rs`) diperkuat tanpa mengubah
perilaku model yang sudah valid; field geometry-level lama tetap
mencerminkan morph target 0, GLB untuk model lama tidak berubah.

1. **Semua morph target dibaca dan dipertahankan**
   (`Geometry.morph_targets`): sphere, hasPositions/hasNormals,
   posisi, normal per target. Sebelumnya hanya target pertama yang
   dibaca dan sisanya hilang diam-diam. Diagnostic bila >1 target
   dan bila ada trailing bytes tak dikenal di struct.
2. **Material list reference diresolusi**: struct material list
   (count + indeks i32 per slot) kini dibaca; indeks negatif =
   material chunk berikutnya, indeks ≥0 = referensi slot sebelumnya
   (instancing RenderWare). Indeks material segitiga tetap sejajar
   dengan `materials`. Referensi rusak = error jelas.
3. **Skin plugin (0x0116) diparsing defensif**: jumlah bone, bone
   terpakai, maks weight, indeks bone + weight per vertex, jumlah
   inverse bind matrix — hanya bila layout tervalidasi persis.
   Layout tidak cocok = diagnostic, bukan data karangan. Preview
   belum melakukan skinning, dinyatakan jujur di warning.
4. **Extension dicatat dan dilewati aman**: 2DFX (0x0253F2F3),
   skin, HAnim, node name, extra vertex colours, collision/
   reflection/specular plugin, dan unknown — dengan lokasi
   (clump/atomic N/geometry) dan ukuran, masuk `Dff.extensions`
   dan warning.
5. **Nama mask tekstur + filtering word** kini terbaca dari texture
   chunk (`texture_mask_name`, `texture_filtering`) untuk P11-2.
6. **Hardening**: cap payload `parse` 64 MiB, geometri maks 4.096,
   material maks 4.096, atomic maks 100.000, morph maks 256, bone
   maks 1.024, children chunk maks 100.000 (`chunk.rs`). Validasi
   diagnostic: referensi material segitiga di luar slot, komponen
   posisi/normal non-finite, parent frame invalid, atomic menunjuk
   frame/geometri yang tidak ada. Satu DFF rusak tetap error
   per-entry, tidak menghentikan scan library.

## Test

Fixture sintetis baru `src-tauri/src/assets/tests_dff_p11.rs`
(8 test): multi-geometry + multi-material + mask name, material
reference slot, referensi rusak ditolak, 3 morph target utuh,
skin plugin utuh, layout skin rusak = diagnostic bukan fatal,
2DFX tercatat, malformed hardening (truncated, morph overflow,
payload oversized, nesting extension 200 tingkat).

- Rust Linux (stub linking, bukan bukti GUI/WebView2):
  **203 passed, 0 failed, 26 ignored** — naik dari baseline
  Windows Phase 10 194 + 1 test Unix + 8 test P11-1.
- JS baseline penuh: **2.072 passed, 0 failed, 30 suite**.
- `tsc --noEmit` bersih, build lulus, `git diff --check` bersih.
- Script validasi Windows `scripts/validate-phase11-dff.mjs`
  (`npm run validate:phase11-dff`): sampel nyata bistrobar,
  a51_radar_scan (multi-geometry), bar_gatebar01, coach via
  loadTemplate + penempatan objek, JSON+screenshot, exit 0/1/2.
  `--structural-only` exit 0. **Validasi Windows pending** di
  mesin Bent, belum diklaim lulus.

## Keterbatasan jujur

- Preview belum skinning; data skin dipertahankan + diagnostic.
- Morph animation tidak ditampilkan; semua target dipertahankan.
- 2DFX dicatat, efeknya tidak dirender.
- Komposisi texture mask belum diimplementasikan (P11-2).
- DFF non-Clump tetap unsupported dan dicatat, bukan model.

## File

Dibuat: `PHASE_11_BASELINE_AUDIT.md`, `PHASE_11_DFF_REPORT.md`,
`src-tauri/src/assets/tests_dff_p11.rs`,
`scripts/validate-phase11-dff.mjs`.
Diubah: `src-tauri/src/assets/dff.rs`,
`src-tauri/src/assets/chunk.rs`,
`src-tauri/src/assets/mod.rs`, `package.json`.
Tidak disentuh: ekspor Pawn, Rust di luar assets, migrasi,
format scene, dependensi.
