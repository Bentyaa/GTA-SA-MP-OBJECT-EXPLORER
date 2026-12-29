# Phase 11 — P11-3 Material Reconstruction

Tanggal: 29 Desember 2026. Branch `phase11-asset-engine`.
Preview adalah aproksimasi Three.js, bukan shader GTA SA identik.
Ekspor material Pawn tidak diubah.

## Bug ditemukan dan diperbaiki

1. **Dedup material terlalu agresif**: kunci dedup hanya nama
   tekstur + geometri, sehingga material se-tekstur dengan warna/
   flags/mask berbeda tergabung diam-diam. Kunci kini mencakup
   warna, flags, mask, textured. Provenance slot P7-4 tetap utuh.
2. **Alpha blending tidak melihat tekstur**: `alpha_blend` hanya
   dari warna material dan bit flags tak terdokumentasi. Kini dari
   alpha warna (0<α<255), piksel tekstur terdekode yang benar-benar
   transparan, atau mask terkomposisi. Bit flags lama dibuang
   karena semantiknya tidak terbukti.
3. **Vertex colour prelit hilang**: geometri prelit diparsing
   sejak lama tetapi tidak pernah masuk GLB. Kini diemisikan
   sebagai `COLOR_0` VEC4 dan dicatat di warning konversi.

## Diagnostic baru

- Material yang teksturnya tidak terdekode (hilang/unsupported)
  disebut per geometri+slot; warna diffuse dipakai, tidak ada
  substitusi tekstur mirip.
- Mask terkomposisi / tidak ditemukan / dimensi mismatch disebut
  bernama (P11-2).
- Prelit vertex colour disebut jumlahnya per geometri.

## Audit yang dipertahankan

Urutan material dan indeks segitiga sejajar daftar DFF (termasuk
material reference P11-1), pemetaan multi-geometry dengan
provenance `extras.gtoe`, UV set pertama + V-flip, diffuse colour
(α=0 diperlakukan opaque seperti sebelumnya), double-sided semua
material (konvensi preview lama, dicatat apa adanya), slot
material SA-MP 0–15 dan material text tidak disentuh.
Cache GLB dibump ke segmen `p11-v1` agar GLB lama tidak disajikan
sebagai hasil rekonstruksi baru; file lama tidak dihapus diam-diam.

## Test

Fixture GLB COLOR_0 + alphaMode BLEND di `tests_txd_p11.rs`;
suite material/material-preview/pawn JS dijalankan ulang.
Angka persis di ringkasan tahap. Script Windows bersama P11-2:
`npm run validate:phase11-txd-material` — **pending** di mesin
Bent, belum diklaim lulus. Keterbatasan: materialindex
multi-geometry tetap terbukti fixture + 1 model nyata, bukan
universal; double-sided belum dibedakan per material karena
flag sumbernya belum terbukti.
