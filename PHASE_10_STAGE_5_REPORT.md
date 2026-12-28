# Phase 10 Stage 5 — P10-8 Drop to Surface + Snap Permukaan Gizmo

Status: implementasi selesai di workspace, belum di-commit/push/merge.
Validasi Windows/WebView2 **pending Bent** — angka di bawah adalah
headless Linux, bukan bukti Windows. Backend/Rust tidak berubah,
jadi cargo tidak dijalankan di stage ini.

## Yang dibuat

- Modul murni baru `src/studio/surface.ts`: pilihan permukaan drop
  (`chooseDropSurface`), perencanaan batch (`buildDropPlan`),
  keputusan snap gizmo (`shouldSurfaceSnap`, `snappedAnchorZ`).
  Permukaan dinyatakan jujur di UI dan kode: mesh objek scene
  terlihat (termasuk terkunci — mereka fisik) atau grid z=0,
  **bukan tanah GTA asli**.
- **Turunkan ke Permukaan** (tombol toolbar baris Tata): tiap objek
  terpilih turun sendiri-sendiri, pivot menempel ke permukaan
  tertinggi pada/di bawah pivot (toleransi menempel 0,001) atau grid
  z=0 bila tidak ada bangunan di bawah dan pivot di atas grid.
  Sesama seleksi dikecualikan sebagai permukaan (tumpukan seleksi
  tidak mendarat di dirinya/temannya), objek yang sudah menempel
  tidak berubah, objek di bawah grid tanpa permukaan tidak pernah
  dinaikkan, objek terkunci dilewati dan terhitung di toast
  (TransformCommand juga melewatinya lagi). Hanya Z yang berubah;
  X/Y/rotasi/skala persis. Seluruh batch satu undo.
- **Snap Permukaan On/Off** (toggle toolbar, preferensi persisten,
  **bawaan mati** agar rasa drag yang sudah "cocok" tidak berubah):
  saat gizmo Move diseret pada sumbu horizontal, pivot jangkar
  menempel ke permukaan di bawahnya (multi-seleksi bergeser sebagai
  satu, tinggi relatif utuh). Seret sumbu vertikal (Three Y = GTA Z,
  termasuk bidang XY/YZ/XYZ) tidak pernah menempel, jadi objek
  selalu bisa diangkat dari permukaan dulu. Mode rotate/scale tidak
  menempel. Target raycast di-cache per drag (seleksi dikecualikan)
  agar tidak dibangun ulang tiap mousemove.
- Raycast turun di `src/three/studio.ts` (`surfaceHitsBelow`)
  memakai target yang sama seperti placement — hanya dari peta
  items/instanced — sehingga grid shader, sumbu, ghost placement,
  gizmo, dan penanda RemoveBuilding tidak bisa kena. Objek tak
  terlihat bukan permukaan. Instanced dan terkunci termasuk.
- Debug hook validasi: `surfaceInfo`, `setSurfaceSnap`,
  `dropToSurface`, `dropItemsToSurface` (varian ids untuk membuktikan
  lewati-terkunci), `surfaceHitsBelow`; `viewportInfo` kini memuat
  `surfaceSnap`.

## File dibuat/diubah

- Baru: `src/studio/surface.ts`, `scripts/test-surface.mjs`,
  `scripts/validate-surface.mjs`, laporan ini.
- Diubah: `src/three/studio.ts` (raycast turun, snap live di
  applyDrag, cache target per drag, viewportInfo),
  `src/views/studio.ts` (preferensi `surfaceSnapEnabled` bawaan
  mati, perintah drop satu undo + toast terhitung, tombol toolbar,
  debug hook), `package.json` (`test:surface`, `validate:surface`).
- Tanpa migrasi, tanpa dependensi baru, format Pawn tidak berubah,
  scene lama tetap terbuka (preferensi baru default mati).

## Test (headless Linux, bukan bukti Windows)

- `test:surface` **34 passed, 0 failed**: atap di bawah terpilih,
  tertinggi di bawah menang, atap di atas pivot diabaikan (drop
  tidak menaikkan), fallback grid z=0, di bawah grid tanpa
  permukaan tidak dinaikkan, menempel tidak berubah, terkunci
  dilewati terhitung, multi turun sendiri-sendiri, batch satu
  undo/redo lewat History + TransformCommand sungguhan, terkunci
  tidak termutasi command, keputusan snap per sumbu/mode/toggle,
  jangkar menempel atap/grid dan tidak naik ke atap di atasnya.
- Seluruh JS: **1.632 passed, 0 failed** (22 suite; Stage 4
  1.598 + 34 baru). Regression placement/viewport/arrange/
  hierarchy/material/pawn termasuk di dalamnya, semua hijau.
- Build (`tsc --noEmit && vite build`) lulus; peringatan chunk
  >500 kB lama tetap ada (urusan P10-13).
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0 tanpa menulis file, tanpa CDP exit 2
  tanpa laporan.
- Rust: tidak berubah di stage ini, cargo tidak dijalankan.

## Validasi Windows (pending Bent)

Satu perintah, aplikasi jalan port 9222, scene sekali pakai bersih
(script membersihkan scene terbuka, membuat scene uji unik lalu
menghapusnya, prompt recovery dijawab Nanti, preferensi
autosave/snap permukaan dipulihkan):

```powershell
npm run validate:surface
```

Diharapkan LULUS exit 0, 15 cek: scene unik tersimpan, atap
terprobe, tombol toolbar ada, toggle snap mati, drop ke atap Z
persis (hitId objek dasar), drop menempel tidak berubah, undo/redo,
drop grid z=0, multi satu undo, terkunci dilewati tidak berubah,
drag gizmo horizontal snap on menempel permukaan posisi akhir,
snap off Z melayang tetap, scene uji terhapus. Bukti:
`validation/surface-validation.json` + `validation/surface.png`.

## Regression ditemukan/diperbaiki

- Tidak ada regression test lama yang gagal (1.632/1.632 JS).
- Keputusan desain yang dinyatakan: snap hanya sumbu horizontal
  agar angkat vertikal selalu bisa; permukaan di atas pivot tidak
  pernah jadi tujuan drop/snap (tidak menaikkan objek ke atap di
  atasnya — angkat dulu dengan sumbu vertikal, lalu seret
  horizontal).

## Keterbatasan dan pengujian manual pending

- **Pending Windows**: hasil `validate:surface` di mesin Bent belum
  ada; stage ini belum dinyatakan tervalidasi Windows. Raycast
  terhadap mesh instanced/terkunci dan drag gizmo sungguhan baru
  terbukti dari run itu.
- **Pending manual Bent**: rasa snap permukaan saat menyeret di
  atas bangunan bertingkat (termasuk multi-seleksi dan bangunan
  jauh lebih tinggi dari pivot — snap tidak memanjatnya).
- Permukaan adalah mesh scene + grid, bukan tanah GTA: objek di
  atas area tanpa objek scene turun ke z=0 walaupun tanah GTA
  aslinya lebih tinggi/rendah. Dinyatakan di tooltip tombol.
- Pivot yang menempel adalah titik pivot objek, bukan dasar
  bounding box: model yang pivotnya di tengah badan akan setengah
  tenggelam di permukaan, sama seperti placement P9-5.
- Scene sangat besar: raycast snap per mousemove mengenai semua
  mesh terlihat di luar seleksi (target di-cache per drag, tapi
  interseksi tetap per gerakan). Belum diukur di 5.000 objek.
