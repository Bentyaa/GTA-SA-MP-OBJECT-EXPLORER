# B3 — Shortcut Seleksi & View ala Blender: Laporan

Tanggal: 29 Desember 2026 · Branch: `blender-workspace`
Status: implementasi + headless selesai; **validasi Windows pending**
(`npm run validate:blender-shortcuts`, CDP 9222). Belum commit/push
oleh tahap ini; parent yang mempublikasikan.

## Tujuan

Shortcut seleksi dan navigasi view ala Blender di atas registry
P10-7 yang sama, tanpa membongkar fondasi: lock, undo, box select
P10-3, modal transform B2, placement, measure, ekspor Pawn
byte-identik (`pawn.ts` tidak disentuh), tanpa dependensi/migrasi/
format scene baru.

## Implementasi

### Seleksi

- **A** pilih semua tidak terkunci; **Alt+A** batal semua seleksi.
  Ctrl+A lama tetap bekerja. Shift+A sengaja belum diklaim (menu Add
  B4).
- **B** masuk/keluar mode Box Select yang sudah ada (P10-3).
- **C** mode Circle Select baru: lingkaran oranye mengikuti kursor,
  klik/seret kiri menambah objek yang **pivot terproyeksinya** di
  dalam radius (kriteria sama jujurnya dengan box select, bukan
  bounding box), **Shift+seret mengurangi**, **roda mouse** mengubah
  radius 5–400 px (bawaan 60) tanpa zoom kamera, **Esc/klik kanan**
  keluar mode. Sapuan yang sedang berjalan dibatalkan ke seleksi
  awal sapuan bila Esc/klik kanan; seleksi sapuan yang sudah selesai
  tetap (pola Blender). Objek terkunci dan tak terlihat dilewati.
  Eksklusif dengan mode letak/box/ukur/modal transform; pan kanan
  dan orbit tengah tetap. Kriteria murni di
  `src/studio/circle-select.ts`.
- **H** sembunyi/tampilkan seleksi (lama, kini shift-exact agar
  tidak bertabrakan), **Alt+H** tampilkan semua tersembunyi,
  **Shift+H** sembunyikan yang tidak dipilih. Masing-masing satu
  `VisibilityCommand` = satu undo; objek terkunci tidak pernah
  diubah (terkunci+tersembunyi tetap tersembunyi dan terhitung di
  toast Alt+H). Hide tidak menghapus dan tidak mengubah semantik
  ekspor visibility yang sudah ada.
- Menu Select dan tool rail mendapat entri Circle Select; toolbar
  mendapat tombol Circle Select; status bar menjelaskan mode.

### View

- **Numpad 1/3/7** Front/Right/Top dalam koordinat GTA: Front kamera
  di selatan target melihat ke utara, Right kamera di timur melihat
  ke barat, Top dari atas dengan epsilon kecil agar orbit stabil.
  Target dan jarak kamera dipertahankan. Entri registry membawa
  `code` (Numpad1/3/7/5/NumpadDecimal) sehingga digit baris atas
  tidak memicu preset.
- **Numpad 5** toggle ortografik/perspektif **nyata**:
  `THREE.OrthographicCamera` kedua, posisi/arah/target dipertahankan,
  frustum ortho dipilih agar tinggi dunia terlihat di target sama
  seperti perspektif; OrbitControls dan TransformControls diarahkan
  ke kamera aktif (keduanya mendukung ortho di Three 0.188).
  Framing (`fitToBox`) menyesuaikan frustum saat ortho.
- **Numpad .** fokus seleksi saja (toast bila tidak ada seleksi);
  **Home** frame all objek terlihat; F lama tetap.
- Menu View berisi semua preset + ortho + fokus + frame all dengan
  label shortcut sebagai alternatif tanpa numpad.

### Mouse

- **Tengah-drag orbit**, **Shift+tengah pan** (perilaku bawaan
  OrbitControls untuk tombol ROTATE), **kanan-drag pan
  dipertahankan**, roda mouse zoom (kecuali radius saat circle
  mode). Berlaku juga di mode letak/box/circle/ukur: kiri milik
  mode, tengah orbit, kanan pan. Aturan murni di
  `src/studio/viewport.ts` (`orbitMouseButtons` kini menerima
  `circleSelecting`).

### Registry & konflik

Semua kunci lewat registry P10-7; panel `?` mengikuti otomatis.
Tidak ada klaim ganda dalam konteks sama: C polos vs Ctrl+C salin
(mod wajib false di C), A vs Ctrl+A vs Alt+A vs Shift+A kosong,
H/Alt+H/Shift+H tiga id berbeda, Esc circle mendahului Esc umum
seperti Esc box/ukur/letak. Guard mengetik/modal lama berlaku
untuk semua entri baru.

Debug hooks baru (menggerakkan handler asli): `circleSelectInfo`,
`setCircleSelectMode`, `setCircleRadius`, `applyCircleAt`,
`cameraInfo`, `setViewPreset`, `setOrthographic`, `frameAll`,
`focusSelected`, `pressKey` (termasuk `code` numpad).

## File dibuat/diubah

Baru: `src/studio/circle-select.ts`, `scripts/test-circle-select.mjs`,
`scripts/validate-blender-shortcuts.mjs`, laporan ini.
Diubah: `src/studio/shortcuts.ts`, `src/studio/viewport.ts`,
`src/three/studio.ts`, `src/views/studio.ts`, `package.json`
(`test:circle-select`, `validate:blender-shortcuts`),
`scripts/test-shortcuts-history.mjs`, `scripts/test-viewport.mjs`,
`scripts/test-clipboard-box.mjs`, `scripts/test-measurement.mjs`,
`scripts/validate-grid-pan.mjs` (ekspektasi tombol tengah dolly →
rotate sesuai B3), `BLENDER_WORKSPACE_PLAN.md`.

## Test headless (Linux, 29 Des 2026)

- `test:circle-select` **17 passed** (kriteria radius, terkunci/
  tersembunyi/belakang kamera dilewati, clamp, roda mouse,
  add/remove).
- `test:shortcuts-history` **343 passed** (registry persis, sintetis
  per entri termasuk code numpad, guard mengetik/modal, konflik B3).
- `test:viewport` **31**, `test:hierarchy` **154**,
  `test:clipboard-box` **38**, `test:modal-transform` **69**,
  `test:placement` **35**, `test:measurement` **27** — semua 0 gagal.
- Seluruh suite JS: **1.971 passed, 0 failed** (28 suite).
- `npx tsc --noEmit` bersih; `npm run build` lulus (warning chunk
  three-core lama tetap, bukan dari B3); `git diff --check` bersih
  pada file tahap ini.
- Script validasi: `node --check` lulus, `--structural-only` exit 0.

Rust tidak berubah di B3 (tanpa backend/migrasi), cargo tidak
dijalankan ulang tahap ini.

## Validasi Windows (pending, jujur)

`npm run validate:blender-shortcuts` dengan aplikasi berjalan CDP
9222 dan scene sekali pakai: A/Alt+A terkunci dilewati, B+Esc,
H/Alt+H/Shift+H + satu undo, preset numpad 1/3/7 dari posisi kamera
nyata, digit baris atas diabaikan, ortho toggle + target utuh +
kembali perspektif, Numpad . fokus, Home frame all, seret mouse
asli circle menambah a+b tanpa terkunci, Shift+seret mengurangi,
Esc/klik kanan keluar, tengah-drag orbit target tetap,
Shift+tengah pan, kanan-drag pan, screenshot
`validation/blender-shortcuts.png`, JSON
`validation/blender-shortcuts-validation.json`, scene uji dihapus.
Exit 0/1/2; exit 2 bukan lulus.

## Batasan / risiko tersisa

- Circle select memakai pivot terproyeksi, bukan bounding box —
  sama seperti box select, dinyatakan di UI/toast.
- Esc setelah sapuan selesai mempertahankan seleksi (Blender);
  hanya sapuan berjalan yang dibatalkan.
- Top memakai epsilon 0,1% jarak agar orbit tidak flip; bukan
  tegak lurus matematis persis.
- Rasa radius roda mouse, ortho + gizmo di WebView2, dan
  tengah-drag di mouse Bent belum terbukti sampai validasi Windows.
- Shift+klik kanan kini memutar kamera (perilaku bawaan
  OrbitControls untuk tombol PAN + shift, sudah ada sebelum B3).
