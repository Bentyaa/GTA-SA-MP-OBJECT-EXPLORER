# B2 — Blender Modal Transform: Laporan Tahap

Tanggal: 29 Desember 2026 · Branch: `blender-workspace`
(head sebelum B2: `b0b8599`) · Status: implementasi + headless
selesai; **validasi Windows/WebView2 pending** —
`npm run validate:blender-transform` di mesin Bent.

## Tujuan

Transform modal ala Blender: `G` grab/geser, `R` rotate/putar,
`S` scale/skala. Selama modal: `X/Y/Z` kunci sumbu,
`Shift+X/Y/Z` kunci bidang, ketik angka untuk nilai persis,
Enter/klik kiri konfirmasi, Esc/klik kanan batal. Fondasi
tervalidasi tidak dibongkar: konfirmasi adalah satu
`TransformCommand` yang sama dengan gizmo/inspector, batal
mengembalikan snapshot persis tanpa undo entry.

## Implementasi

- **Modul murni baru `src/studio/modal-transform.ts`**: state
  machine (`createModalState`, `feedModalKey`), parsing angka
  (`parseModalNumber`, menolak `""`, `"-"`, `"."`, `"1.2.3"`,
  `"1e3"`, dsb.), matematika kendala sumbu/bidang (`modalDelta`),
  penerapan ke snapshot (`applyModalDelta`), teks indikator.
  `G/R/S` di tengah modal mengganti mode (perilaku Blender),
  minus men-toggle tanda, titik kedua ditolak tanpa mengubah
  state, sumbu/bidang yang sama ditekan lagi = lepas kendala.
- **Semantik nilai (terdokumentasi, deterministik)**:
  - Grab angka = unit dunia sepanjang sumbu terkunci; tanpa
    sumbu = X; bidang = kedua sumbu bidang sama besar.
  - Rotate angka = derajat ditambahkan ke `rz` (tanpa sumbu),
    `rx/ry/rz` (sumbu), atau kedua sumbu bidang.
  - Scale angka = faktor (2 = dua kali) semua sumbu (tanpa
    sumbu), sumbu terkunci saja (semua sumbu bila uniform-scale
    lock P9-2 menyala), atau kedua sumbu bidang. Faktor negatif/
    nol di-clamp minimum 0,01 agar tidak membalik objek.
  - Preview mouse (tanpa angka): grab memetakan dx layar ke +X
    dan atas layar ke +Y pada 0,05 unit/px (sumbu Z memakai atas
    layar), rotate 0,5°/px horizontal, scale `1 + dx*0,005`.
    Angka yang diketik mengalahkan mouse; angka antara (`"-"`)
    kembali ke preview mouse.
- **Integrasi view (`src/views/studio.ts`)**: snapshot transform
  seleksi tidak terkunci saat modal mulai; preview menerapkan
  delta ke snapshot (susunan relatif multi-select utuh);
  konfirmasi `history.pushApplied(TransformCommand)` = satu
  undo; batal menerapkan ulang snapshot persis, tanpa undo
  entry, tanpa perubahan parsial, dirty/autosave tidak disentuh
  selama preview. Objek terkunci tidak pernah masuk snapshot;
  seleksi hanya terkunci/kosong = toast jujur, modal tidak mulai.
  Mode letak/box select/ukur aktif = modal ditolak dengan toast.
  Indikator oranye Blender di viewport + status bar menampilkan
  mode, sumbu/bidang, dan nilai ketik. Pointer capture-phase:
  klik kiri konfirmasi, klik kanan batal, pointerup pasangan
  ditelan agar picking viewport tidak mengubah seleksi, menu
  konteks dicegah selama modal. Gizmo mouse tidak berubah.
- **Registry P10-7 (`src/studio/shortcuts.ts`)**: entri baru
  `modal-grab/rotate/scale` (konteks `modal-ready`: ada seleksi
  tidak terkunci dan tidak ada mode letak/box/ukur),
  `escape-modal`, `modal-axis`, `modal-numeric`, `modal-confirm`
  (konteks `modal`). Panel bantuan `?` mengikuti otomatis.
  Preseden konteks: R saat mode letak = putar ghost; R dengan
  seleksi = modal rotate; R tanpa seleksi = gizmo skala lama;
  Ctrl+G grup dan Ctrl+S simpan tidak berubah; Esc selama modal
  membatalkan modal, bukan membersihkan seleksi. Tidak ada
  tombol yang menjalankan dua perintah dalam konteks sama
  (dibuktikan test konflik registry, termasuk konteks baru).
- **Hook validasi**: `startModalTransform(mode)`,
  `modalTransformInfo()`, `feedModalKey(key, {shiftKey})`
  (mengirim `KeyboardEvent` asli ke handler keydown),
  `confirmModalTransform()`, `cancelModalTransform()` — semua
  menjalankan handler nyata, bukan jalur paralel.
- **Script validasi `scripts/validate-blender-transform.mjs`**
  (CDP 9222, exit 0/1/2, scene uji unik dibuat/dihapus, prompt
  recovery dijawab Nanti, JSON + screenshot): G sumbu X/Y/Z
  persis, G tanpa sumbu + berulang, R 90, S 2, bidang Shift+X,
  negatif desimal −2,5, input invalid `1.2.3` ditolak,
  indikator tampil, preview sebelum konfirmasi, Esc batal
  persis + tanpa undo entry, multi-select satu undo, terkunci
  tidak berubah + seleksi terkunci tidak memulai modal, preview
  mouse CDP asli (+100px = +5 unit), klik kiri konfirmasi
  (seleksi utuh), klik kanan batal persis. Total 22 cek.
  `--structural-only`/`--help` exit 0 tanpa aplikasi; tanpa CDP
  exit 2 tanpa laporan.

## File dibuat/diubah

- Baru: `src/studio/modal-transform.ts`,
  `scripts/test-modal-transform.mjs`,
  `scripts/validate-blender-transform.mjs`,
  `BLENDER_B2_TRANSFORM_REPORT.md`
- Diubah: `src/studio/shortcuts.ts`, `src/views/studio.ts`,
  `src/styles/theme.css` (indikator modal oranye),
  `scripts/test-shortcuts-history.mjs` (id + konteks registry
  baru), `package.json` (`test:modal-transform`,
  `validate:blender-transform`), `BLENDER_WORKSPACE_PLAN.md`
  (status B2)
- Tidak disentuh: `pawn.ts` (ekspor byte-identik), backend Rust,
  migrasi, format scene, dependensi.

## Test headless (Linux, 29 Des 2026)

- `test:modal-transform` **69 passed, 0 failed** (parsing,
  penolakan invalid, toggle sumbu/bidang, semantik delta,
  preview mouse, uniform lock, registry).
- Regression: `test:hierarchy` 154, `test:viewport` 28,
  `test:shortcuts-history` 271 (naik dari 237 karena entri
  registry B2 membangkitkan cek sintetis/konteks baru),
  `test:transform` 57, `test:placement` 35 — semua 0 failed.
- `npx tsc --noEmit` bersih; `npm run build` lulus (warning
  chunk three-core lama tetap, bukan dari B2);
  `git diff --check` bersih pada file B2.
- Script validasi: `--help`/`--structural-only` exit 0, tanpa
  CDP exit 2 tanpa laporan. **Belum** dijalankan di Windows —
  tidak diklaim lulus.

## Keterbatasan / belum terbukti

- Validasi Windows/WebView2 (22 cek script) dan rasa gestur
  manual Bent masih pending.
- Rotate/scale multi-select bekerja di pivot masing-masing
  objek, bukan pivot centroid bersama seperti Blender (editor
  belum punya transform pivot centroid; susunan relatif posisi
  tetap utuh untuk grab).
- Kecepatan preview mouse tetap (0,05 unit/px, 0,5°/px), belum
  mengikuti jarak kamera.
- Grab angka tanpa sumbu = sumbu X (Blender tidak menerapkan
  angka tanpa kendala; dipilih deterministik dan terdokumentasi).
- Snap permukaan/gizmo tidak berlaku selama modal.

## Langkah berikut

Bent: `git pull` di branch `blender-workspace`, jalankan aplikasi
dengan CDP 9222, scene sekali pakai, lalu
`npm run validate:blender-transform`. Setelah B2 terbukti di
Windows, lanjut B3 shortcut seleksi/view sesuai rencana.
