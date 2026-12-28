# Phase 10 — Laporan Pekerjaan, Hasil Test, dan Rencana Restruktur ala Blender

Project: GTA SA-MP Object Explorer / Mapping Studio
Tanggal: 29 Desember 2026
Branch: `phase10` (head `7ecede5` + bukti validasi Bent `1fe270b`)
Main: `02d085a` (belum merge — menunggu keputusan Bent setelah cek manual)

---

## 1. Yang sudah dikerjakan (Phase 10, Stage 1–9)

Semua item yang dipilih Bent selesai diimplementasikan. P10-9
thumbnail/koleksi dilewati atas keputusan Bent.

| Stage | Item | Hasil |
|---|---|---|
| 1 | P10-1 Recovery saat startup | Modal Pulihkan/Buang/Nanti muncul di dashboard sebelum masuk Studio; gate per draft per sesi; kegagalan IPC ditampilkan jujur |
| 2 | P10-2 Copy-paste antar-scene | Clipboard internal satu model data; Ctrl+V paste in place, Tempel di Kamera; material + grup ikut; satu undo |
| 2 | P10-3 Box select | Mode toolbar khusus; kriteria pivot terproyeksi di dalam kotak; Shift menambah; terkunci/tak terlihat dilewati |
| 3 | P10-4 Preset + riwayat ekspor | Preset per scene + global; riwayat tercatat hanya setelah file tertulis; migrasi 0017 |
| 3 | P10-5 Penanda 3D RemoveBuilding | Bola tembus pandang skala = radius, 1 draw call, klik membuka daftar terfokus; objek selalu menang picking |
| 4 | P10-6 Pencarian asset lanjutan | Filter kategori/section IDE + status DFF/TXD/COL atas pemenang resolver, facets, urutan stabil, queryMs |
| 4 | P10-7 Shortcut + panel bantuan + riwayat undo | Registry tunggal membangkitkan handler dan panel; baru H, L, Ctrl+Shift+V, `?`; lompat riwayat |
| 5 | P10-8 Drop to surface + snap permukaan | Turun ke mesh scene/grid (bukan tanah GTA asli); snap gizmo toggle bawaan mati; terkunci dilewati terhitung |
| 6 | P10-10 Nested groups | Jalur grup bersarang maks 8 tingkat; semua aksi rekursif satu undo; scene datar lama identik; migrasi 0018 |
| 7 | P10-11 Template/prefab grup | Payload persis clipboard P10-2, persisten global, validasi backend; migrasi 0019 |
| 8 | P10-12 Measurement tool | Klik A→B permukaan/grid, label jarak + delta persis, Esc bersih, eksklusif mode lain |
| 9 | P10-13 Housekeeping + folder ekspor | Folder ekspor pilihan pengguna + guard `SERVER_SAMP_CEF` termasuk junction; code-splitting; migrasi 0020 |

Jaminan yang dipertahankan: isi/format ekspor Pawn byte-identik
(golden hash), player export tetap literal, perlindungan timpa +
fingerprint, objek terkunci tidak termutasi jalur apa pun, draft
autosave tidak pernah menimpa simpan manual, migrasi hanya additive
(0017–0020), scene lama tetap terbuka, tanpa dependensi/CDN baru,
aset GTA asli dan `D:\SERVER_SAMP_CEF` tidak disentuh.

Angka headless Linux: JS **1.776 passed / 26 suite** (baseline 1.251),
Rust **195 passed** (stub linking; 1 test khusus Unix), build lulus
(chunk awal 1.073.249 B → 22.812 B; satu chunk vendor three-core
602.511 B masih memicu warning — dicatat jujur, belum hilang).

## 2. Yang sudah di-test di Windows Bent (28–29 Des 2026)

- **Cargo Windows: 194 passed, 0 failed, 26 ignored, tanpa warning.**
  Selisih 1 dari Linux adalah test symlink khusus Unix; padanan
  Windows (junction) terbukti di script export-folder.
- **9/9 script validasi LULUS exit 0, total 167 cek:**
  recovery-startup 15, clipboard-box 16, export-preset-markers 15,
  asset-search-shortcuts 27, surface 14, nested-groups 26,
  templates 21, measurement 17, export-folder 16.
- Bukti JSON + screenshot ter-commit Bent: `1fe270b`
  "Phase 10 Windows validation pass" (34 file).

Kegagalan selama validasi dan perbaikannya (semua di branch phase10):

1. Push pertama melewatkan 2 file test `ExplorerQuery` yang tidak
   tercatat di laporan stage — cargo gagal compile, diperbaiki.
2. Box select batal bila drag melewati tepi canvas — produk
   diperbaiki dengan pointer capture.
3. Modal draft lain setelah Nanti (draft "Uji Recovery" Bent) —
   assertion script diluruskan, draft tidak disentuh.
4. Klik penanda tertutup objek + objek uji tanpa Model ID —
   scene script diperbaiki, produk benar.
5. Snap di bawah grid tidak menaikkan objek — ekspektasi script
   diluruskan ke kontrak produk.
6. Subgrup template butuh minimal 2 anggota — script diperbaiki.
7. Cek manual Bent (29 Des): panel Scene Hierarchy terjepit nol
   tinggi oleh inspector — diperbaiki (tinggi tetap); klik objek
   terkunci kini menampilkan petunjuk + men-scroll ke barisnya
   untuk tombol 🔒; toast pengingat H untuk memunculkan lagi.

Belum terbukti / masih jujur terbuka: open.mp (menunggu qawno dari
Bent), COL4 (nol sampel), penilaian rasa gestur sebagian poin cek
manual, warning chunk three-core.

## 3. Rencana restruktur Mapping Studio ala Blender

Tujuan Bent (29 Des 2026): struktur fitur Mapping Studio dibuat
mirip Blender. Prinsip: **kulit UI dan gestur ala Blender, fondasi
tervalidasi tidak dibongkar** — lock, undo/redo, material, nested
groups, template, ekspor Pawn byte-identik, dan semua proteksi
tetap persis. Restruktur dikerjakan di branch baru setelah Phase 10
merge, bertahap, tiap tahap script validasi Windows seperti biasa.

### 3.1 Layout ala Blender

- **Header atas ramping**: menu File/Edit/Add/Object/Select/View
  (dropdown ala Blender) menggantikan deretan tombol toolbar yang
  sekarang bertumpuk 5 baris; nama scene + status simpan di kanan.
- **Toolbar kiri vertikal** di tepi viewport: Select Box, Cursor,
  Move, Rotate, Scale, Transform, Annotate/Measure — ikon + tooltip
  shortcut, persis pola T-panel Blender.
- **Outliner kanan atas**: Scene Hierarchy sekarang menjadi
  Outliner — pohon Collections (nested groups), ikon mata (◉/○),
  kunci, dan filter, dengan tinggi tetap seperti perbaikan 29 Des.
- **Properties kanan bawah**: inspector menjadi tab Properties ala
  Blender (Object, Transform, Material, Scene/Export) dengan ikon
  tab vertikal di tepi kanan.
- **Object Library** menjadi panel Add Asset yang bisa dilipat di
  kiri (tetap ada; Blender tidak punya padanannya, ini kebutuhan
  mapping SA-MP).
- **Status bar bawah** ala Blender: objek terpilih, undo terakhir,
  koordinat kursor, statistik scene.
- Tema warna gelap Blender (#232323/#2d2d2d, aksen oranye Blender
  #e87d0d untuk seleksi) menggantikan tema sekarang — keputusan
  Bent: tema penuh Blender atau aksen EVOSTATE dipertahankan.

### 3.2 Gestur dan shortcut ala Blender

- **Modal transform**: `G` grab/move, `R` rotate, `S` scale;
  selama modal: `X/Y/Z` kunci sumbu (Shift+X/Y/Z kunci bidang),
  ketik angka = nilai persis, klik kiri/Enter konfirmasi,
  klik kanan/Esc batal mengembalikan posisi awal. Satu undo.
- **View**: numpad 1 Front, 3 Right, 7 Top, 5 ortho/perspektif,
  `.` (numpad) fokus objek terpilih, `Home` frame all, roda mouse
  zoom, tengah mouse orbit, Shift+tengah pan (tetap sediakan
  kanan-drag pan yang sudah cocok untuk Bent sebagai opsi).
- **Seleksi**: `A` pilih semua, `Alt+A` batal pilih, `B` box
  select, `C` circle select (baru), `H` sembunyi, `Alt+H`
  tampilkan semua (menjawab pertanyaan Bent 29 Des), `Shift+H`
  sembunyi selain terpilih.
- **Objek**: `Shift+D` duplikat (dan langsung grab), `X`/`Delete`
  hapus dengan konfirmasi, `M` pindah ke Collection (grup),
  `Shift+A` menu Add (dari library), `F2` rename, `Ctrl+J`
  gabung grup, `P` pisah grup.
- **Menu klik kanan** kontekstual ala Blender + pie menu `~`/`Q`
  untuk aksi cepat (opsional tahap akhir).
- Shortcut lama yang bentrok (W/E/R gizmo, L kunci) dipetakan ulang
  lewat registry P10-7 yang sama — panel bantuan `?` otomatis
  mengikuti, tidak ada dua daftar yang bisa berbeda.

### 3.3 Yang sengaja tidak ditiru

Edit Mode mesh, modifier, shader/geometry nodes, animasi,
rendering — di luar kebutuhan mapping SA-MP dan akan membahayakan
fondasi tervalidasi. Collections = nested groups yang sudah ada;
tidak ada format data baru, tidak ada migrasi baru untuk restruktur
UI ini.

### 3.4 Tahapan usulan

| Tahap | Isi | Risiko |
|---|---|---|
| B1 | Layout: header menu, toolbar kiri, Outliner, Properties bertab, status bar, tema | Sedang — CSS/DOM besar, logika tidak berubah |
| B2 | Modal transform G/R/S + kunci sumbu + input angka | Tinggi — gestur inti, wajib script CDP drag + angka |
| B3 | Shortcut seleksi/view ala Blender (A, Alt+A, B, H/Alt+H, numpad, `.`) | Rendah — registry yang sama |
| B4 | Menu klik kanan + Shift+A Add menu + M Collection | Sedang |
| B5 | Circle select + pie menu (opsional) | Rendah |

Estimasi kasar: B1 2–3 hari efektif, B2 2–3, B3 1, B4 1–2, B5 1.
Setiap tahap: test headless + script validasi Windows + cek manual
Bent sebelum lanjut. Merge Phase 10 ke main tetap lebih dulu agar
restruktur berangkat dari fondasi yang sudah resmi.

Keputusan yang dibutuhkan dari Bent sebelum B1: tema warna penuh
Blender atau pertahankan aksen sekarang; kanan-drag pan tetap atau
pindah penuh ke tengah-drag ala Blender; urutan tahap di atas atau
gestur (B2) lebih dulu daripada layout (B1).
