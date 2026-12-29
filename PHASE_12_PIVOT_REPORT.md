# PHASE 12 PIVOT REPORT — P12-2 Transform Pivot System

Tanggal: 29 Desember 2026 · Baseline: Phase 11 + P12-1 lokal
(belum push) · MANUAL REVIEW PENDING (visual Bent).

## Masalah baseline

Rotate/scale modal multi-seleksi (B2) berputar di origin
masing-masing objek, bukan mengelilingi titik tengah seleksi
seperti workflow Blender.

## Implementasi

- Dua mode pivot: **Median Point (bawaan)** dan **Individual
  Origins**, tersimpan di prefs studio (`pivotMode`, localStorage
  yang sama dengan snap/grid; tanpa migrasi/format scene baru).
- Selector terlihat di strip pengaturan (tombol Median/Individual
  dengan status aktif + aria-pressed) dan menu Object
  (Pivot: Median Point / Individual Origins, checked mengikuti).
  Indikator modal menyebut mode pivot aktif.
- Median Point = rata-rata posisi origin objek terpilih yang
  **tidak terkunci**, dihitung sekali dari snapshot saat modal
  mulai (tetap selama modal, termasuk ganti mode G/R/S di tengah).
  Objek terkunci tidak ikut seleksi modal, tidak menarik pivot,
  dan tidak pernah berubah.
- Rotate median: posisi objek mengorbit pivot memakai kuaternion
  Euler GTA ZXY yang sama dengan renderer (`gtaEulerToQuat`);
  rotasi objek sendiri bertambah derajat yang sama seperti mode
  Individual. Scale median: offset posisi dari pivot dikali
  faktor per sumbu, skala objek sendiri dikali faktor yang sama.
  Grab identik di kedua mode. Satu objek: pivot = originnya,
  Median persis sama dengan Individual.
- Faktor skala tetap di-clamp ≥ 0,01: angka negatif tidak bisa
  membalik/menolkan objek; skala negatif yang sudah ada
  mempertahankan tandanya.
- Konfirmasi tetap satu `TransformCommand` = satu undo; batal
  (Esc/klik kanan) memulihkan snapshot persis tanpa undo entry.
  Hasil tersimpan di scene seperti transform biasa (roundtrip
  row terbukti di test). Ekspor Pawn tidak disentuh.

## Bukti headless

- `scripts/test-pivot-snap.mjs` (**43 passed**): median
  kosong/2/banyak, rotate 90° dua objek (posisi orbit + centroid
  tetap), rotate sumbu X orbit YZ, individual posisi tetap,
  satu objek median=individual, scale median + scale sumbu,
  rotasi/skala berbeda antar-objek, grab sama, negatif aman,
  terkunci dikeluarkan dari pivot, satu undo/redo, batal persis,
  roundtrip simpan/muat.
- Full JS: **2.213 passed / 33 suite, 0 failed**; tsc bersih;
  build lulus (warning chunk three-core lama tetap, P12-5).

## Validasi Windows (pending Bent)

`npm run validate:phase12-pivot` — CDP WebView2: selector
strip/menu, median rotate/scale multi, individual, terkunci,
satu undo/redo, batal persis, simpan+muat ulang, screenshot
indikator, scene uji dihapus, prefs dipulihkan. Exit 0/1/2,
JSON + PNG di `validation/`. Structural-only exit 0 terverifikasi
headless; hasil Windows belum diklaim.
