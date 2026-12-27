# Phase 9 P9-8 — Pawn Import

Status: selesai di workspace, belum di-commit/push, menunggu validasi
Windows Bent. Rust tidak berubah; tanpa migrasi/dependensi baru.

## Yang dibuat

- **Parser murni baru `src/studio/pawn-import.ts`.** Mendukung
  `CreateObject`, `CreatePlayerObject`, `CreateDynamicObject`, dan
  `CreateDynamicObjectEx`, beserta `SetObjectMaterial[Text]`,
  `SetPlayerObjectMaterial[Text]`, dan
  `SetDynamicObjectMaterial[Text]` yang terhubung lewat handle hasil
  tangkapan (`new obj = Create…`, `obj[1] = Create…`, atau bare).
- **Hanya literal.** Angka (desimal/hex/binary), string dengan escape
  Pawn, array `{…}` untuk Ex, konstanta `OBJECT_MATERIAL_SIZE_*` dan
  `STREAMER_OBJECT_SD/DD`, serta variabel `playerid` untuk target
  player. Variabel/ekspresi lain membuat baris itu dilewati dengan
  alasan tercatat — nilai tidak pernah ditebak.
- **Baris tak dikenal dilaporkan.** Setiap statement yang bukan
  panggilan objek/material dikenal masuk daftar dilewati dengan nomor
  baris dan alasan (termasuk `#include`, header fungsi, `return`).
  Komentar dihitung; komentar `// Group:` dan nama instance dari
  ekspor Studio dibaca kembali sehingga round-trip mempertahankan
  grup dan nama.
- **Material jujur.** Urutan argumen teks built-in vs streamer
  dibedakan, parameter opsional memakai default terdokumentasi, slot
  yang ditimpa panggilan berikutnya diganti seperti perilaku server
  dan diperingatkan, material invalid (slot di luar 0–15, txd kosong,
  teks/fontSize lewat batas) ditolak dengan alasan, bukan dipotong.
- **Parameter per objek.** World/interior/player/distance/area/
  priority disimpan di hasil parse; bila seragam dikembalikan sebagai
  `suggestedExport` untuk ekspor ulang, bila berbeda diperingatkan
  (scene tidak menyimpan parameter per objek). Array multi-nilai Ex
  dipertahankan di hasil parse dan diperingatkan.
- **Dialog Import Pawn…** di toolbar: tempel teks atau buka file
  `.pwn`/`.inc`/`.txt` (maks 8 MB), pratinjau langsung menghitung
  objek/material/baris dilewati/peringatan, mode **Tambah ke scene**
  atau **Ganti isi scene**. Mode ganti mempertahankan objek terkunci
  (P9-1) dan melaporkannya.
- **Model tidak dikenal tetap diimpor.** Model ID dicari persis ke
  indeks lokal; yang tidak ditemukan diimpor berlabel
  `Model <id> (tidak dikenal)` dengan entry placeholder
  `unknown-<id>.dff` (tanpa preview model), supaya data mapping tidak
  hilang diam-diam dan bisa diganti lewat Replace Model (P9-5).
  Model ID dengan beberapa entry memakai entry pertama dan
  diperingatkan.
- **Satu undo per import** (`ImportItemsCommand`): tambah maupun
  ganti isi scene adalah satu langkah undo/redo yang memulihkan
  daftar objek dan seleksi persis.
- Debug hook: `parsePawnImport`, `importPawnText`,
  `openImportDialog`.

## Angka (Linux headless/sintetis, bukan bukti Windows)

- `test:pawn-import` **55 passed, 0 failed** (baru,
  `scripts/test-pawn-import.mjs`), termasuk round-trip
  ekspor→import→ekspor dengan baris panggilan identik untuk empat
  target (samp/player/streamer/streamer-ex) pada fixture bermaterial
  tekstur+teks bergrup.
- Seluruh JS **1.156 passed, 0 failed**
  (21+253+74+42+154+170+96+79+5+57+61+35+54+55).
- Build lulus (peringatan chunk lama). Script validasi:
  syntax/`--help`/`--structural-only` exit 0, tanpa CDP exit 2 tanpa
  laporan. Rust tidak berubah, cargo tidak dijalankan ulang.

## Validasi Windows Bent

Setelah parent push ke branch `phase9`; aplikasi berjalan dengan
port 9222 dan scene sekali pakai:

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase9
git pull
npm run validate:pawn-import
```

Script membuktikan round-trip ekspor streamer→import→ekspor identik
(material, nama, grup), baris tak dikenal/variabel dilaporkan, model
tidak dikenal berlabel, satu undo per import, mode ganti
mempertahankan locked, dan dialog import ter-render serta
benar-benar mengimpor. Hasil:
`validation\pawn-import-validation.json` + `validation\pawn-import.png`.

Selain itu, uji manual yang disarankan: buka dialog **Import Pawn…**
dan impor satu file mapping Bent sendiri; periksa laporan baris
dilewati di pratinjau sebelum menekan Import.

## Koreksi run Windows pertama (2026-12-28)

Run pertama Bent: 16 cek ok, `roundTripCallLinesIdentical` ok, FAIL
`roundTripFields` (catatan `grup=` kosong) dan `dialogImported`.
Keduanya bug script validasi, bukan produk:

- `groupSelection()` menolak grup berisi kurang dari 2 objek, tetapi
  script hanya memilih 1 objek sebelum `groupSelected()` — grup tidak
  pernah terbentuk, ekspor jujur menulis `// Group: (tanpa grup)`, dan
  import mengembalikan grup kosong. Script kini menambah anggota
  kedua, menuntut 2 anggota `Group 1` sebelum ekspor dan sesudah
  import (asersi diperketat dari `groupName !== ""` menjadi persis
  `Group 1` untuk semua objek hasil round-trip).
- Klik tombol Import menjalankan pencarian indeks per Model ID lewat
  IPC sebelum objek ditambah; script hanya menunggu tetap 600 ms lalu
  membaca scene, sehingga kalah cepat dari pencarian itu di mesin
  Bent. Script kini polling keadaan selesai sebenarnya (objek
  bertambah dan modal tertutup) maks 15 detik, mencatat durasi nyata
  dan toast di notes. Asersi `dialogImported` tidak berubah.

Pemeriksaan Linux setelah koreksi: `node --check` lulus,
`--structural-only` exit 0, `test:pawn-import` 55 passed 0 failed,
`git diff --check` bersih. Run ulang Windows masih menunggu.

## Belum terbukti

- Run Windows penuh hijau untuk P9-8 (run pertama 16 ok, 2 FAIL
  script di atas; run ulang menunggu).
- File mapping nyata Bent (variasi gamemode di luar fixture).
- Klik/file-picker manual di dialog.

## File snapshot push

`src/studio/pawn-import.ts`, `src/studio/commands.ts`,
`src/views/studio.ts`, `src/styles/theme.css`, `package.json`,
`scripts/test-pawn-import.mjs`, `scripts/validate-pawn-import.mjs`,
`PHASE_9_P9_8_REPORT.md`.
