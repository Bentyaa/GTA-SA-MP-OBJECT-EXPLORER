# Phase 9 — P9-5 Placement Tools

Status: implementasi selesai di workspace, **belum di-commit/push**,
menunggu validasi Windows Bent. Urutan Bent: P9-1 → P9-2 → P9-3 →
P9-4 → **P9-5** → P9-6 → P9-8 → P9-9 (P9-7 dilewati).

## Yang dibuat

- **Click-to-place dari library** (`src/views/studio.ts`,
  `src/three/studio.ts`): klik baris Object Library masuk mode letak
  (klik baris yang sama lagi = batal; **Shift+klik** tetap spawn
  spiral lama). Banner mode letak tampil di atas viewport berisi
  entry, titik ghost, permukaan/grid, snap, rotasi, dan jumlah
  terletak, plus tombol Selesai. Baris library aktif ditandai.
- **Ghost preview**: clone template tembus pandang (opacity 0,55,
  depthWrite mati) mengikuti raycast; placeholder wireframe selama
  template dimuat. Ghost bukan item scene: tidak bisa dipilih, tidak
  ikut raycast permukaan, tidak terekspor, dan memegang ref template
  agar tidak ter-dispose eviction LRU. Selama mode letak, orbit
  klik-kiri dan gizmo dimatikan (pan klik-kanan dan zoom tetap
  jalan) agar klik tidak pernah memutar kamera/menarik handle.
- **Permukaan/grid**: raycast ke permukaan objek scene yang visible
  (termasuk instanced dan terkunci — permukaan fisik), pivot objek
  baru persis di titik hit; tanpa hit, jatuh ke bidang grid z = 0.
  Objek invisible tidak jadi permukaan.
- **Place mode berulang**: klik menaruh satu objek dan mode tetap
  aktif; tiap klik `AddItemsCommand` sendiri = **satu undo per
  penempatan**. **Esc**/Selesai keluar tanpa menambah apa pun.
- **Rotasi saat menempatkan**: **R** +15°, **Shift+R** −15° (rz,
  wrap 0–360), sesuai rencana.
- **Snap**: bila snap translate aktif, x/y titik letak ter-snap ke
  langkah konfigurasi; **z tidak pernah di-snap** sehingga tinggi
  permukaan tetap persis. Mengubah snap di tengah mode langsung
  berlaku ke ghost.
- **Drag library → viewport**: baris library draggable; dragover
  menggerakkan ghost, drop menaruh sekali lalu keluar mode, drag
  batal (tanpa drop) keluar mode tanpa menambah.
- **Replace model** (inspector tunggal/multi + modal cari katalog):
  transform, nama instance, grup, visibility, dan lock dipertahankan
  persis; slot material hanya dipertahankan bila indeks slot ada di
  model baru (`slot < materialCount` dari template, fallback data
  DB), slot yang dibuang **dilaporkan** di toast; bila jumlah
  material model baru tidak terbaca, semua slot dibuang dan
  dilaporkan (validitas tidak bisa dibuktikan). Batch multi-select
  satu `ReplaceModelCommand` = satu undo. Objek terkunci ditolak di
  perencana murni dan lagi di command (P9-1).
- Modul murni baru `src/studio/placement.ts` (snap, rotasi,
  perencana replace) dipakai view, lapisan Three, dan test.
- Debug hook: `placementInfo`, `startPlacement`, `cancelPlacement`,
  `rotatePlacement`, `placementPointAt`, `updatePlacementAt`,
  `clientPointForGta`, `setSnap`, `replaceModel`,
  `openReplaceModelDialog`.

Tanpa migrasi, tanpa dependensi baru, Rust tidak berubah. Scene
dibuka/dibuat/dibersihkan membatalkan mode letak.

## Angka (Linux headless/sintetis, bukan bukti Windows)

- `test:placement` **35 passed, 0 failed** (baru): snap x/y z persis,
  rotasi wrap, rencana replace (slot valid dibuang dilaporkan,
  count tak dikenal, terkunci/sama/kosong ditolak), command batch
  transform tetap + satu undo/redo + guard locked.
- Seluruh JS **1.047 passed, 0 failed**
  (21+253+74+42+154+170+96+79+5+57+61+35).
- Build lulus (peringatan chunk lama).
- Script validasi: syntax/`--help`/`--structural-only` exit 0,
  tanpa CDP exit 2 tanpa laporan.

## Validasi Windows Bent

Aplikasi berjalan port 9222, scene sekali pakai (script membersihkan
scene terbuka; preferensi snap dipulihkan):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase9
git pull
npm run validate:placement
```

Script membuktikan: klik baris library masuk mode letak + banner,
ghost template termuat mengikuti grid, klik menaruh persis di titik
ghost dan mode berulang, satu undo per penempatan, R/Shift+R
rotasi 15° terpasang di objek, permukaan objek persis titik hit,
snap x/y dengan z permukaan persis, Esc tanpa menambah, drag
library sekali letak lalu keluar, replace model transform tetap +
slot 5 dibuang dilaporkan + satu undo, objek terkunci menolak
diganti. Hasil `validation\placement-validation.json` + screenshot
ghost `validation\placement.png`.

## Koreksi run Windows pertama (2026-12-28)

Run pertama Bent: 21 cek ok, 5 FAIL (`ghostOnGrid`,
`clickPlacesExact`, `ghostOnObjectSurface`, `snapGridXY`,
`dragDropPlacesOnce`), exit 1; `surfacePlacementExact` dan
`snapKeepsSurfaceZ` ok dengan titik permukaan
`[1.576139,-1.575703,1.261048]`. Diagnosis: bug desain scene
script, bukan produk — titik tetap `[9,9]`, `[5.3,-7.7]`, dan
`[-9,-9]` sinar kameranya menembus permukaan bistrobar/duplikatnya
sehingga hit-nya `object`, bukan `grid`, dan permukaan base diuji
setelah duplikat terpasang di depannya sehingga `hitId` bukan base.
Perbaikan script: permukaan diuji sebelum duplikat terpasang, dan
titik grid/snap/drag dipilih dari probe `placementPointAt` nyata
(di dalam canvas, jauh dari item, hit `grid` persis di target)
dengan target/hit dicatat di notes. Asersi tidak dilonggarkan:
toleransi tetap 0,05 xy / 0,001 z. Pemeriksaan Linux: syntax,
`--structural-only` exit 0, `test:placement` 35 passed, tanpa CDP
exit 2 tanpa laporan. Run ulang Windows menunggu Bent.

## Koreksi run Windows kedua (2026-12-28)

Run kedua Bent: semua cek ok kecuali `dragDropPlacesOnce`; target
drag `[-5.176,19.319,0]` hit grid persis, tetapi dropped
`[-5.407696,19.510786,0]` (meleset sekitar −0,23/+0,19). Diagnosis:
script melewati dragstart, sehingga drop handler menjalankan
`await startPlacement(entry)` dulu — render library/bar dan muat
ghost — baru raycast memakai koordinat client drop yang sudah basi
terhadap layout/kamera yang bergeser selama await. Alur nyata tidak
begitu: dragstart memulai placement sebelum dragover. Perbaikan
produk: hit ditangkap pada saat event drop, sebelum await apa pun
(snap disegarkan dari prefs dulu agar tidak memakai snap basi),
lalu placement dimulai dan hit itu yang di-commit. Perbaikan
script: meniru alur nyata (startPlacement sebelum probe titik drag)
dan mencatat rect canvas sebelum/sesudah start serta hit dragover
di notes sebagai bukti. Toleransi tidak dilonggarkan (tetap
0,05 xy / 0,001 z). Run ulang Windows menunggu Bent.

## Koreksi run Windows ketiga (2026-12-28)

Run ketiga Bent: `dragDropPlacesOnce` masih gagal dengan angka
dropped yang persis sama `[-5.407696,19.510786,0]`, rect canvas
identik sebelum/sesudah start `[518,338.25,486,491.75]`, dan hit
dragover sama dengan dropped. Jadi bukan layout bergeser dan bukan
koordinat basi: `clientX/clientY` pada MouseEvent/DragEvent
bertipe integer, sehingga koordinat subpiksel hasil
`clientPointForGta` terpotong ke piksel bulat saat script
mengirim DragEvent, sedangkan probe `placementPointAt` memakai
koordinat subpiksel persis. Di titik drag yang jauh dari kamera,
1 piksel pada bidang tanah miring bernilai sekitar 0,3 unit
dunia, persis sebesar melesetnya. Klik grid lulus karena titiknya
lebih dekat sehingga nilai pikselnya lebih kecil dari toleransi.
Produk benar: drag nyata pun berkoordinat client integer.
Perbaikan script: titik drop dibulatkan ke piksel integer dulu,
di-probe ulang pada piksel itu, dan target asersi adalah hit
raycast piksel tersebut; koordinat client, subpiksel, dan hit
piksel dicatat di notes. Toleransi tidak berubah (0,05 xy /
0,001 z) dan kini membandingkan dua raycast pada piksel yang sama.
Run ulang Windows menunggu Bent.

## Belum terbukti

- Run ulang WebView2/Windows P9-5 setelah koreksi script di atas.
- Klik/drag mouse fisik dan rasa ghost saat orbit manual Bent
  (script memakai PointerEvent/DragEvent sintetis lewat handler
  yang sama).
- Pivot objek baru berada di titik klik; model yang origin-nya
  bukan di dasar akan menembus permukaan sebagian — perilaku pivot
  standar, bukan snap-to-ground (itu wilayah P9-6 bila diinginkan).
