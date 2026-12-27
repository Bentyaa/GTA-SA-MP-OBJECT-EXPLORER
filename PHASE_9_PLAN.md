# PHASE 9 — Mapping Studio Advanced

Status: **selesai 2026-12-28, semua item tervalidasi Windows, merge ke
`main` menyusul** — lihat [`PHASE_9_REPORT.md`](PHASE_9_REPORT.md).
P9-1 lock + pencarian, P9-2 transform, P9-3 arrangement, P9-4 grup,
P9-5 placement, P9-6 environment, P9-8 import Pawn, dan P9-9 validasi
scene semuanya lulus script validasi Windows exit 0; P9-7 dilewati.
Urutan final Bent: P9-1 Hierarchy Safety → P9-2 Advanced Transform →
P9-3 Arrangement Tools → P9-4 Advanced Groups → P9-5 Placement Tools →
P9-6 Environment → P9-8 Pawn Import → P9-9 Scene Validation.
**P9-7 (thumbnail library + koleksi) dilewati** atas keputusan Bent,
tidak dikerjakan di Phase 9.
Fondasi Phase 5–8 (indeks aset, resolver, material, ekspor aman, benchmark)
sudah ter-merge ke `main`; Phase 9 menaikkan kemampuan editor mapping-nya,
mendekati workflow mapping FiveM, tanpa mengorbankan pagar yang sudah ada:
tanpa CDN/API eksternal, tanpa mengubah aset GTA asli, tanpa menyentuh
`D:\SERVER_SAMP_CEF`, migrasi aditif saja, regression test tiap perubahan,
dan klaim selesai hanya dengan validasi Windows nyata.

Audit di bawah dari kode saat ini (`src/views/studio.ts` 3.011 baris,
`src/three/studio.ts`, `src/studio/*`) dan laporan Phase 5–8.

## 1. Gap analysis per area

### 1.1 Advanced Object Transform

**Sudah ada**

- Gizmo translate/rotate/scale (TransformControls) world/local, snap
  translate/rotate/scale yang bisa diatur, shortcut W/E/R, F frame selection
  (`src/three/studio.ts`, `onKeyDown` di `src/views/studio.ts`).
- Multi-select: klik viewport, hierarchy, Ctrl+A; gizmo multi-select berjangkar
  di centroid seleksi; helper seleksi dibatasi 100.
- Inspector numerik X/Y/Z, RX/RY/RZ, SX/SY/SZ per objek; semua mutasi lewat
  command undo/redo (`src/studio/commands.ts`, `history.ts`).
- Duplicate (Ctrl+D, material deep-copy), delete, instancing untuk duplikat
  ≥64 (draw calls tetap 13 di 5.000 objek, benchmark P1-3).

**Sebagian**

- Inspector hanya mengedit satu objek; multi-select tidak punya field
  bersama (mis. samakan Z semua, geser relatif Δ) — harus satu-satu.
- Pivot multi-select selalu centroid; belum bisa pivot di objek aktif/pertama
  atau pivot kustom, sehingga rotasi kelompok besar terasa tidak terkendali.
- Scale per sumbu ada, tetapi tidak ada kunci proporsi (uniform lock) di
  inspector dan tidak ada peringatan bahwa scale tidak diekspor ke Pawn
  (preview saja) saat mengedit.

**Belum ada**

- Copy/paste objek (termasuk antar-scene), paste in place.
- Box/lasso select di viewport.
- Align (rata kiri/tengah/kanan, atas/bawah per sumbu), distribute
  (jarak merata), mirror, dan array/linear duplicate (N salinan berjarak
  tetap) — alat inti workflow mapping berulang (pagar, lampu, dinding).
- Nudge keyboard per sumbu (panah/PageUp/PageDown dengan langkah snap).
- Reset transform per bagian (posisi/rotasi/scale) dan "snap to ground"
  (lihat 1.3).

### 1.2 Advanced Hierarchy

**Sudah ada**

- Hierarchy tervirtualisasi (5.000 objek: render ±2 ms, DOM 154), grup
  sebagai tag string dengan header, group/ungroup (Ctrl+G / Ctrl+Shift+G),
  rename instance, visibility toggle, duplicate, delete, seleksi tunggal
  ter-reveal otomatis (`src/studio/hierarchy.ts`, P6-5).

**Sebagian**

- Grup datar satu level, nama otomatis `Group N`; belum bisa rename grup,
  collapse/expand grup, seleksi/visibility/duplicate/delete per grup, atau
  drag objek antar-grup.
- Urutan objek mengikuti urutan dokumen; belum ada reorder drag di hierarchy
  (`SceneDoc.moveTo` ada tetapi belum terhubung ke UI).

**Belum ada**

- **Lock** per objek/grup (tidak bisa terpilih/tergeser/terhapus) — belum ada
  field-nya di `SceneItem` sama sekali.
- **Pencarian/filter hierarchy** (nama, Model ID, grup, hanya visible/locked).
- Sort hierarchy (nama/model/grup) dan multi-select rentang Shift-klik.
- Nested group (grup di dalam grup) — butuh perubahan model data, keputusan
  Bent (lihat §4).

### 1.3 Mapping Environment

**Sudah ada**

- Grid + axes yang bisa diatur ukuran/langkah, snap gizmo, preset kamera
  (front/back/left/right/top/bottom/iso), frame selection, status bar
  draw/tri/heap, ekspor per scope all/selected dengan world/interior/area/
  stream/draw distance (`openExportDialog`).
- Scene tersimpan di SQLite: baru, simpan, Save As, scene manager, scene
  terakhir diingat.

**Sebagian**

- Grid berpusat di origin dunia; saat mapping jauh dari origin grid tidak
  mengikuti kamera/seleksi, dan tidak ada penanda koordinat GTA pada grid.
- Spawn objek baru spiral di sekitar target kamera (`nextSpawn`) — posisi
  awal tidak bisa dikendalikan presisi.
- World/interior/area hanya parameter ekspor global, bukan properti scene
  atau per-objek, sehingga satu scene campuran interior harus diekspor
  berkali-kali manual.

**Belum ada**

- **Click-to-place**: klik permukaan/grid untuk menempatkan objek, ghost
  preview mengikuti kursor, rotasi sebelum letak.
- **Snap to surface/ground**: jatuhkan objek ke permukaan objek lain atau
  bidang Z tertentu; tanpa data tanah GTA asli, hanya permukaan scene dan
  bidang datar yang jujur bisa ditawarkan (lihat §5).
- Bookmark area/kamera (simpan titik pandang + nama, lompat antar-area),
  jump-to-coordinate (ketik X/Y/Z kamera pindah).
- Pengukuran jarak antar-objek (measure tool) dan penanda batas stream area.
- Autosave/recovery scene (crash kehilangan perubahan belum tersimpan),
  duplicate/rename scene dari manager, thumbnail scene.

### 1.4 Asset Workflow

**Sudah ada**

- Library berpaginasi dengan pencarian Model ID/nama/DFF, tab Favorites dan
  Recent (12 terakhir), hand-off "Add to Mapping Studio" dari Explorer,
  preview material/text di viewport, inspector Model Information, material
  per slot dengan katalog TXD (P7-2/3/4).
- Resolver winner DFF/TXD/COL dan provenance; model tanpa Model ID ditandai
  jujur, tidak dikarang.

**Sebagian**

- Baris library teks saja, tanpa thumbnail/preview mini; memilih model yang
  mirip namanya harus bolak-balik ke Explorer/viewer.
- Preview hanya setelah objek masuk scene; tidak ada hover preview library.
- Kategori library mengikuti section IDE; belum ada koleksi/tag buatan
  pengguna (mis. "pagar", "interior bar") selain Favorites global.

**Belum ada**

- Drag dari library ke viewport (drop di titik klik) dan penempatan berulang
  (place mode: klik berkali-kali menaruh model sama).
- Replace model: ganti model objek terpilih mempertahankan transform/material.
- Import Pawn yang sudah ada (CreateObject/CreateDynamicObject) menjadi
  scene untuk diedit ulang — workflow mapping yang sangat umum.
- Validasi scene sebelum ekspor: objek di luar batas ±3000, Model ID kosong,
  duplikat posisi persis, material slot di luar jumlah material model.

## 2. Item Phase 9 (berurutan dependensi)

Estimasi = hari efektif implementasi + test headless di workspace Muse;
validasi Windows Bent tidak dihitung. Total urutan Bent
P9-1…P9-6 + P9-8 + P9-9: **15–23 hari** (P9-7 dilewati).

### P9-1 Hierarchy Safety — lock objek + pencarian hierarchy (fondasi)

- **Tujuan:** objek/grup bisa dikunci (tidak terpilih via viewport, tidak
  tergeser, tidak terhapus, tetap terekspor), dan hierarchy bisa dicari/
  difilter (nama/Model ID/grup, visible saja, locked saja) tanpa merusak
  virtualisasi.
- **File terdampak:** `src/studio/model.ts` (field `locked`),
  `src/studio/commands.ts` (LockCommand), `src/studio/hierarchy.ts`
  (filter murni), `src/views/studio.ts`, `src/three/studio.ts` (picking
  melewati locked), migrasi aditif `0014` (kolom `locked` default 0),
  `src/lib/types.ts`, test hierarchy baru.
- **Risiko regresi:** sedang — field baru menyentuh simpan/muat scene lama
  (harus default false), picking, dan semua jalur hapus/transform harus
  menghormati lock, termasuk multi-select campuran.
- **Kriteria penerimaan:** scene lama terbuka utuh; objek locked tidak
  bisa dipilih dan tidak berubah oleh gizmo, inspector, rename, grup,
  visibility, material, delete, maupun duplicate;
  filter 5.000 objek tetap DOM < 200 dan render < 5 ms; undo/redo lock.
- **Validasi Windows:** script CDP satu perintah (scene sekali pakai):
  kunci, coba geser/hapus, filter, benchmark hierarchy; screenshot.
- **Estimasi:** 2–3 hari.

### P9-2 Advanced Transform — multi-edit, nudge, reset, uniform scale

- **Tujuan:** field bersama multi-select (nilai sama tampil, berbeda tampil
  "—", edit menerapkan ke semua; mode relatif Δ untuk posisi), nudge
  keyboard mengikuti langkah snap, reset posisi/rotasi/scale per bagian,
  uniform-scale lock, peringatan scale tidak terekspor.
- **File terdampak:** `src/views/studio.ts` (inspector + shortcut),
  `src/studio/commands.ts` (transform batch satu langkah undo).
- **Risiko regresi:** rendah-sedang — satu command batch harus atomik untuk
  undo; jangan sampai edit multi memicu sinkronisasi visual per objek.
- **Kriteria penerimaan:** edit 100 objek satu langkah undo; nilai campuran
  tidak menimpa diam-diam; nudge persis langkah snap; benchmark tidak turun.
- **Validasi Windows:** script CDP + screenshot inspector multi.
- **Estimasi:** 2–3 hari. Bergantung P9-1 (locked dikecualikan dari batch).

### P9-3 Arrangement Tools — align, distribute, mirror, array

- **Tujuan:** alat penataan kelompok: align per sumbu (min/tengah/max
  berdasarkan posisi, opsi bounding box), distribute merata, mirror terhadap
  bidang X/Y/Z melalui centroid, array linear N salinan dengan offset
  posisi/rotasi.
- **File terdampak:** modul murni baru `src/studio/arrange.ts` + test,
  `src/studio/commands.ts`, toolbar/menu di `src/views/studio.ts`.
- **Risiko regresi:** rendah bila matematika murni terpisah dan terkunci
  test; mirror rotasi harus benar di konvensi GTA (ZXY) — titik rawan.
- **Kriteria penerimaan:** fixture koordinat eksak untuk tiap operasi
  termasuk rotasi; satu langkah undo per operasi; material ikut tersalin
  pada array; locked tidak bergerak (align memakai yang tidak locked saja,
  dilaporkan).
- **Validasi Windows:** script CDP membuat pagar array + align, screenshot,
  ekspor streamer ter-compile.
- **Estimasi:** 2–4 hari. Bergantung P9-1/P9-2.

### P9-4 Advanced Groups — rename, collapse, aksi grup, drag reorder

- **Tujuan:** rename grup, collapse/expand (state tampilan saja), seleksi/
  visibility/lock/duplicate/delete per grup dari header, drag objek antar
  grup dan reorder dalam hierarchy.
- **File terdampak:** `src/studio/hierarchy.ts`, `src/views/studio.ts`,
  `src/studio/commands.ts` (rename grup = GroupCommand massal).
- **Risiko regresi:** sedang — drag di daftar tervirtualisasi rawan; collapse
  tidak boleh mengubah urutan dokumen/ekspor.
- **Kriteria penerimaan:** collapse 5.000 objek tetap virtual; drag tidak
  kehilangan seleksi; undo mengembalikan grup+urutan; ekspor tidak berubah
  oleh collapse.
- **Validasi Windows:** script CDP + interaksi mouse nyata di WebView2.
- **Estimasi:** 2–3 hari. Bergantung P9-1 (lock per grup).

### P9-5 Placement Tools — click-to-place, ghost preview, place mode, replace model

- **Tujuan:** pilih model di library lalu klik grid/permukaan objek scene
  untuk menaruh (ghost preview, R rotasi 15°, Esc batal), place mode
  berulang, drag library→viewport, dan replace model objek terpilih
  mempertahankan transform (material dipertahankan hanya bila slot valid,
  selain itu dilaporkan).
- **File terdampak:** `src/three/studio.ts` (raycast permukaan, ghost),
  `src/views/studio.ts`, `src/studio/library.ts`.
- **Risiko regresi:** sedang-tinggi — raycast terhadap instanced mesh dan
  objek material; konflik dengan orbit/gizmo harus dipisah mode-nya.
- **Kriteria penerimaan:** titik letak persis di permukaan terklik (fixture
  CDP), Esc tidak menambah apa pun, satu undo per letak (atau per sesi place
  mode, keputusan Bent), spawn spiral lama tetap tersedia.
- **Validasi Windows:** script CDP klik nyata + screenshot ghost; uji manual
  Bent menaruh beberapa objek.
- **Estimasi:** 3–4 hari.

### P9-6 Environment — bookmark, koordinat, grid, autosave, recovery

- **Tujuan:** bookmark kamera bernama per scene, lompat ke koordinat,
  grid mengikuti target kamera (snap ke langkah), autosave draft dengan
  recovery saat aplikasi dibuka lagi, duplicate/rename scene.
- **File terdampak:** `src/views/studio.ts`, `src/three/studio.ts`,
  migrasi aditif `0015` (bookmark + draft) atau localStorage untuk draft,
  `src/lib/scenes.ts`.
- **Risiko regresi:** sedang — autosave tidak boleh menimpa scene tersimpan;
  draft harus terpisah dan jelas labelnya.
- **Kriteria penerimaan:** crash simulasi memulihkan draft, scene asli tidak
  berubah; bookmark persis posisi kamera; grid tidak bergeser relatif snap.
- **Validasi Windows:** script CDP + tutup paksa aplikasi oleh Bent.
- **Estimasi:** 2–3 hari.

### P9-7 Thumbnail library + koleksi pengguna — DILEWATI (keputusan Bent)

- **Tujuan:** thumbnail GLB mini per baris library (cache yang sudah ada),
  koleksi/tag buatan pengguna selain Favorites.
- **File terdampak:** `src/views/studio.ts`, `src/studio/library.ts`,
  migrasi aditif koleksi, cache thumbnail.
- **Risiko:** sedang — 14 ribu thumbnail tidak boleh dibuat massal; hanya
  yang terlihat, lazy, dengan batas cache.
- **Kriteria:** scroll library tetap mulus, thumbnail hanya dari model asli,
  model gagal konversi tampil placeholder jujur.
- **Validasi Windows:** screenshot library + ukur waktu muat halaman.
- **Estimasi:** 2–4 hari.

### P9-8 Pawn Import — import dan konversi script Pawn menjadi scene

- **Tujuan:** tempel/buka `.pwn` berisi CreateObject/CreateDynamicObject
  (dan material) menjadi scene yang bisa diedit; baris tak dikenal
  dilaporkan, tidak dibuang diam-diam.
- **File terdampak:** modul parser murni `src/studio/pawn-import.ts` + test,
  dialog di `src/views/studio.ts`.
- **Risiko:** sedang — variasi format gamemode nyata; parser harus menolak
  jujur, bukan menebak.
- **Kriteria:** round-trip ekspor→import→ekspor identik untuk fixture empat
  target; file contoh Bent terimpor dengan laporan baris dilewati.
- **Validasi Windows:** impor ekspor Phase 7/8 + satu file mapping Bent.
- **Estimasi:** 3–4 hari.

### P9-9 Scene Validation — pemeriksaan sebelum ekspor

- **Tujuan:** panel masalah scene: di luar ±3000, Model ID kosong, posisi
  duplikat persis, slot material melebihi material model, objek invisible
  ikut terekspor (menjawab keputusan lama `skipInvisible`).
- **File terdampak:** modul murni `src/studio/scene-check.ts`, dialog ekspor.
- **Risiko:** rendah. **Estimasi:** 1–2 hari.

## 3. Urutan yang disetujui Bent

**P9-1 → P9-2 → P9-3 → P9-4 → P9-5 → P9-6 → P9-8 → P9-9.**
P9-1 duluan karena lock adalah prasyarat aman untuk semua alat
kelompok berikutnya (align/array/place tidak boleh menggeser yang
sudah final), pencarian hierarchy paling terasa di scene besar, dan
keduanya menyentuh model data sekali di awal (migrasi 0014) sehingga
item berikutnya tidak bolak-balik mengubah format scene. P9-7
dilewati; P9-8 dan P9-9 masuk urutan, bukan opsional lagi.

## 4. Keputusan Bent yang dibutuhkan

1. ~~Urutan~~ — diputuskan Bent: urutan §3, P9-7 dilewati.
2. Nested group: perlu, atau grup datar + koleksi cukup? (Nested mengubah
   model data dan hierarchy cukup dalam.)
3. Place mode: satu undo per objek, atau satu undo per sesi penempatan?
4. Autosave draft: simpan di database aplikasi atau file terpisah?
5. ~~Import Pawn / thumbnail~~ — diputuskan Bent: P9-8 masuk, P9-7 dilewati.
6. Keputusan lama yang masih terbuka dan bersinggungan: player literal vs
   `playerid`, `skipInvisible` di UI (diusulkan selesai di P9-9).

## 5. Sengaja tidak dikerjakan di Phase 9

- Tanah/permukaan GTA asli (IPL/heightmap): belum ada data jujurnya di
  indeks; snap hanya ke grid dan permukaan objek scene.
- COL4 dan open.mp: tetap menunggu sampel/toolchain, bukan bagian Phase 9.
- Multiplayer/collaborative editing, plugin system, scripting editor.
- Packaging/installer dan code-splitting (P3 lama) kecuali Bent minta.
- Mengubah format ekspor Pawn yang sudah tervalidasi, selain tambahan yang
  disetujui eksplisit.
