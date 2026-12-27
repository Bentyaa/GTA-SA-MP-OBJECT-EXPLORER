# PHASE 9 P9-2 — Advanced Transform

Status: **selesai di workspace, belum di-commit/push, menunggu validasi
Windows Bent**. Branch tujuan `phase9` (clone lokal Muse masih di
`phase7-planning` dengan snapshot Phase 8/9 belum ter-commit, pola
seperti item sebelumnya; parent yang mendorong snapshot ke `phase9`).

## Yang dibuat

### Inspector multi-select (`src/views/studio.ts`)

- Seleksi banyak kini punya section **Transform bersama**: sembilan
  field X/Y/Z, RX/RY/RZ, SX/SY/SZ yang sama dengan inspector tunggal
  (satu builder bersama, jalur commit yang sama).
- Nilai sama di semua objek tampil apa adanya; nilai berbeda tampil
  sebagai field kosong ber-placeholder **“—”** dengan border putus-putus
  (`.studio-num--mixed`), tooltip menjelaskan perilakunya.
- **Hanya field yang diubah yang diterapkan** ke semua objek terpilih;
  field lain mempertahankan nilai masing-masing objek. Commit kosong
  atau tidak valid bukan edit sama sekali — field campuran yang
  dibiarkan tidak pernah menimpa nilai apa pun diam-diam.
- **Mode relatif Δ posisi** (toggle, khusus multi): field X/Y/Z
  ber-placeholder “Δ”, nilai yang diketik ditambahkan ke posisi
  masing-masing objek. Mode ini state tampilan saja dan mati sendiri
  saat seleksi menjadi tunggal/kosong.
- Seluruh batch adalah satu `TransformCommand` = **satu langkah undo**
  berapa pun jumlah objeknya (terbukti headless untuk 100 objek).

### Nudge keyboard

- Panah kiri/kanan = X−/X+, panah atas/bawah = Y+/Y− (Y GTA ke utara),
  PageUp/PageDown = Z+/Z−.
- Langkah dasar = langkah snap translate yang terkonfigurasi
  (`prefs.snapTranslate`, default 1) baik snap gizmo aktif maupun
  tidak — nudge selalu butuh langkah terdefinisi, dan itu langkah yang
  sudah diatur mapper. **Shift ×10** (kasar), **Alt ×0,1** (halus),
  keduanya bersamaan saling meniadakan. Ctrl/Meta+panah tidak diambil
  (tetap milik OS/browser), dan nudge tidak jalan saat mengetik di
  input/modal.
- Menahan tombol menggabungkan nudge berurutan pada seleksi yang sama
  menjadi satu langkah undo (`mergeKey` + `absorb` yang sudah ada).

### Reset per bagian

- Tombol **Reset posisi** (0,0,0), **Reset rotasi** (0,0,0), dan
  **Reset skala** (1,1,1) di inspector tunggal maupun multi; satu
  undo per operasi, objek yang sudah ter-reset tidak menghasilkan
  perubahan. Reset posisi baru di P9-2 (sebelumnya hanya rotasi/skala
  tunggal).

### Uniform-scale lock

- Toggle **Uniform scale** di inspector (tersimpan di prefs studio):
  mengubah satu sumbu skala mengubah dua sumbu lain **secara
  proporsional per objek** (faktor dari sumbu yang diedit), sehingga
  proporsi tiap objek terjaga walau skala awalnya tidak seragam.
  Berlaku di inspector tunggal dan multi. Lantai skala lama tetap:
  |skala| minimum 0,001.
- Peringatan yang sudah ada dipertahankan dan diperjelas di kedua
  inspector: skala hanya preview, **tidak diekspor ke Pawn**.

### Lock P9-1 dihormati

- Objek terkunci tidak bisa terpilih, dan semua jalur baru menyaringnya
  lagi: builder batch murni melewati item `locked`, dan
  `TransformCommand` sendiri juga melewatinya di execute/undo.
  Batch, nudge, dan reset tidak mengubah objek terkunci.

### Modul murni baru

- `src/studio/transform-edit.ts`: `commonTransformValues`,
  `parseTransformInput`, `buildBatchTransformChanges` (absolut/relatif/
  uniform), `buildResetChanges`, `nudgeDelta`/`buildNudgeChanges`.
  Tanpa DOM, supaya angka persisnya terkunci test headless.

## Angka (Linux headless/sintetis, bukan bukti Windows)

- `test:transform` **57 passed, 0 failed** (baru): nilai campuran/
  bersama/epsilon, parse kosong/invalid, hanya-field-diubah, locked
  dilewati di batch/reset/nudge, relatif Δ, uniform proporsional
  termasuk multi per-objek dan sumbu negatif, lantai skala, reset per
  bagian, nudge semua arah + modifier, batch 100 objek satu undo,
  nudge ×3 tergabung satu undo dengan total persis.
- Seluruh JS **907 passed, 0 failed** (coords 21, pawn 253, material
  74, phase5 42, hierarchy 110, runtime 170, guard 96,
  material-preview 79, export 5, transform 57).
- `npm run build` lulus (peringatan chunk >500 kB lama, tidak berubah).
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0, tanpa CDP exit 2 tanpa laporan.
- Rust tidak berubah di P9-2, jadi cargo tidak dijalankan ulang.

## File berubah

- `src/studio/transform-edit.ts` (baru)
- `src/views/studio.ts` (inspector bersama, nudge, debug hook
  `transformInfo`/`setRelativePosMode`/`setUniformScale`/
  `commitTransformField`/`resetTransformPart`/`nudge`)
- `src/styles/theme.css` (`.studio-num--mixed`)
- `scripts/test-transform.mjs` (baru), `scripts/validate-advanced-transform.mjs` (baru)
- `package.json` (`test:transform`, `validate:advanced-transform`)

Tidak ada migrasi baru, tidak ada dependensi baru, format scene dan
ekspor Pawn tidak berubah.

## Belum terbukti

- Bukti WebView2/Windows apa pun untuk P9-2 — menunggu run Bent di
  bawah (inspector multi ter-render, commit lewat input nyata,
  KeyboardEvent nudge, batch 100, screenshot).
- Ketik manual di inspector dan rasa memegang tombol nudge tetap bukti
  manual Bent; penggabungan undo-nya tercakup headless.

## Validasi Windows Bent

Setelah parent push ke `phase9`; aplikasi berjalan port 9222, scene
sekali pakai (scene terbuka dibersihkan script, tidak disimpan;
preferensi uniform-scale dipulihkan script di akhir):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase9
git pull
npm run validate:advanced-transform
```

Yang diharapkan semua cek `ok` dan `LULUS (exit 0)`, laporan di
`validation\advanced-transform-validation.json` + screenshot
`validation\advanced-transform.png`. Tempel output lengkapnya.
