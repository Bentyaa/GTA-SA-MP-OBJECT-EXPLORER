# Phase 10 Stage 3 — P10-4 Preset/Riwayat Ekspor + P10-5 Penanda 3D RemoveBuilding

Status: implementasi selesai di workspace, belum di-commit/push/merge.
Validasi Windows/WebView2 dan cargo Windows **pending Bent** — angka di
bawah adalah headless Linux, bukan bukti Windows.

## P10-4 Preset ekspor per scene + riwayat ekspor

- Dialog Export Pawn membuka dari preset scene tersimpan (target,
  scope, precision, komentar, player literal, draw/stream distance,
  world/interior/player streamer, area, priority, skipInvisible).
  Scene tanpa preset memakai pengaturan terakhir global; belum ada
  keduanya memakai default lama persis (termasuk scope "selected"
  bila ada seleksi pada buka pertama). Scope tersimpan "selected"
  dengan seleksi kosong jatuh ke "all" untuk buka itu saja tanpa
  menulis ulang preset.
- Setiap perubahan kontrol langsung menyimpan preset scene +
  global terakhir. Preset hanya mengisi kontrol yang tampil; isi
  ekspor persis dari kontrol itu — format/isi Pawn, player literal,
  perlindungan timpa + fingerprint + guard folder tidak berubah.
- Riwayat per scene tampil di dialog (10 terakhir): waktu, target,
  jumlah objek, nama file, path. Tercatat **hanya** setelah file
  .pwn benar-benar tertulis; Batal pada dialog timpa tidak
  tercatat. Scene belum tersimpan tidak punya riwayat (dinyatakan
  di dialog). Riwayat dipangkas 50 terbaru per scene di backend,
  dimuat 20 terbaru.
- Migrasi aditif **0017** (`0017_export_presets_history.sql`): tabel
  `scene_export_presets`, `export_global_preset` (singleton),
  `scene_export_history`, semua cascade hapus scene. Scene lama
  terbuka dengan preset None + riwayat kosong. Duplikat scene
  menyalin preset, tidak menyalin riwayat. Preset divalidasi Rust
  (enum target/scope, precision 0–6, integer i32, jarak Float
  finite) dan disanitasi per-field di frontend dari data tak
  tepercaya.
- Save As membawa preset yang sedang aktif ke scene baru.

## P10-5 Penanda 3D RemoveBuilding

- Setiap entry digambar bola tembus pandang oranye-merah
  (opacity 0,28, depthWrite mati) di posisi GTA-nya, skala =
  radius persis; radius < 0,1 digambar 0,1 sebagai lantai visual
  saja (data/ekspor tidak berubah). Satu InstancedMesh = 1 draw
  call untuk semua entry; entry invalid (non-finite/radius ≤ 0)
  dilewati dan dihitung di info penanda.
- Toggle toolbar **Penanda RB** (preferensi persisten, default
  tampil). Klik penanda membuka daftar RemoveBuilding dengan
  entry itu ditandai ▶; Lihat/Hapus dari daftar seperti sebelumnya,
  hapus satu undo dan penanda ikut sinkron pada undo/redo/import/
  load/clear.
- Aturan picking dinyatakan: **objek selalu menang** — penanda
  hanya di-raycast bila tidak ada objek terklik, jadi penanda tidak
  pernah menutup picking objek, tidak ikut seleksi objek, tidak
  masuk placement/box-select, dan bukan objek scene (tidak ikut
  ekspor sebagai objek; baris RemoveBuildingForPlayer tetap persis
  seperti sebelumnya).

## File dibuat/diubah

- Baru: `src-tauri/migrations/0017_export_presets_history.sql`,
  `src/studio/export-preset.ts`,
  `src/studio/remove-building-markers.ts`,
  `scripts/test-export-preset.mjs`,
  `scripts/test-remove-building-markers.mjs`,
  `scripts/validate-export-preset-markers.mjs`, laporan ini.
- Diubah: `src-tauri/src/scenes.rs`, `src-tauri/src/commands.rs`,
  `src-tauri/src/lib.rs`, `src-tauri/src/db/migrations.rs`,
  `src/lib/types.ts`, `src/lib/scenes.ts`, `src/views/studio.ts`,
  `src/three/studio.ts`, `package.json`
  (`test:export-preset`, `test:remove-building-markers`,
  `validate:export-preset-markers`).

## Test (Linux headless, bukan bukti Windows)

- `test:export-preset` **44 passed**; `test:remove-building-markers`
  **22 passed**.
- Seluruh JS: **1.366 passed, 0 failed** (Stage 2: 1.300 + 66 baru;
  coords 21, pawn 253, material 74, phase5 42, hierarchy 154,
  runtime 170, guard 96, material-preview 79, export 5, transform
  57, arrange 61, placement 35, environment 65, pawn-import 55,
  scene-check 35, remove-building 32, viewport 28,
  clipboard-box 38, export-preset 44, remove-building-markers 22).
- `npx tsc --noEmit` bersih; `npm run build` lulus (peringatan
  chunk >500 kB lama, wilayah P10-13).
- Rust Linux **179 passed, 0 failed, 26 ignored** (stub linking
  Tauri; +4 test preset/riwayat/migrasi 0016→0017). Cargo Windows
  pending Bent.
- Harness headless penanda (Three asli): info/draw call, matriks
  slot persis, objek menang picking, toggle tidak ter-raycast,
  dispose saat replace — 20/20.
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0 tanpa menulis file, tanpa CDP exit 2
  tanpa laporan.

## Validasi Windows (siap, hasil pending)

Backend Rust berubah (migrasi 0017) — restart aplikasi dulu.
Aplikasi jalan port 9222, scene sekali pakai bersih (script
membersihkan scene terbuka, membuat+menghapus scene uji unik dan
file ekspor ujinya sendiri, prompt recovery dijawab Nanti, autosave
dipulihkan; preset global terakhir berubah mengikuti pilihan uji):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
npm run validate:export-preset-markers
cd src-tauri
cargo test --lib
```

16 cek diharapkan LULUS exit 0: penanda tampil 1 draw call, entry
706 terimpor, toggle, klik penanda membuka daftar terfokus, preset
tersimpan + tutup-buka dialog sama, riwayat tercatat setelah file
tertulis, Batal timpa tidak tercatat, preset+riwayat+penanda
bertahan reload scene, baris ekspor RemoveBuilding utuh, hapus
penanda satu undo, data uji dihapus. Cargo diharapkan 179 passed.
Bukti: `validation/export-preset-markers-validation.json` +
`validation/export-preset-markers.png`.

## Regression ditemukan/diperbaiki

- Integrasi awal sempat menandai `presetDirty` di helper dialog Cek
  Scene (nama helper sama) — ketahuan `tsc`, dipindah ke helper
  dialog ekspor yang benar; tsc bersih sesudahnya.
- Tidak ada regression test lama lain yang gagal (1.366/1.366 JS,
  179/179 Rust Linux stub).

## Keterbatasan dan pengujian manual pending

- **Pending Windows**: hasil `validate:export-preset-markers` +
  cargo Windows di mesin Bent belum ada; stage ini belum dinyatakan
  tervalidasi Windows.
- **Pending manual Bent**: penilaian visual bola penanda (warna,
  opacity, radius besar menutupi pandangan) dan rasa klik penanda.
- Riwayat hanya untuk ekspor .pwn scene tersimpan; Copy Pawn code
  dan ekspor scene belum tersimpan tidak tercatat — disengaja dan
  dinyatakan di dialog.
- Radius sangat kecil digambar minimum 0,1 agar terlihat; radius
  tersimpan/terekspor tetap nilai aslinya.
