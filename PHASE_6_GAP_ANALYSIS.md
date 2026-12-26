# PHASE_6_GAP_ANALYSIS.md — Asset Intelligence & Mapping Compatibility

> Tahap perencanaan Phase 6 (27 Desember 2026). Dokumen ini hasil
> pemeriksaan arsitektur, database, parser, asset resolver, Pawn exporter,
> Mapping Studio, script validasi, dan laporan Phase 1–5. **Tidak ada kode
> yang diubah pada tahap ini.**
>
> Label bukti dipakai konsisten di seluruh dokumen Phase 6:
> **[Terbukti]** = bisa ditunjuk ke file/baris kode atau laporan;
> **[Hipotesis]** = simpulan yang masuk akal tetapi baru bisa dibuktikan
> dengan data di Windows Bent; **[Belum diketahui]** = belum ada bukti.
>
> Angka Phase 5 dikutip dari `PHASE_5_REPORT.md` (run Windows 26 Des 2026).
> `IDE_COVERAGE_REPORT.md` di clone ini masih versi placeholder; versi hasil
> run nyata ada di `main` GitHub (commit bukti `db001aa`).

## 0. Kondisi proyek saat ini

- Phase 1–5 selesai; Phase 5 tervalidasi Windows (aset GTA asli, WebView2,
  pawncc, runtime SA-MP terisolasi) dan ter-merge ke `main`
  (`PHASE_5_REPORT.md` header). **[Terbukti]**
- Stack terkunci: Rust + Tauri 2 + TypeScript vanilla DOM + SQLite bundled
  (WAL), Three.js 0.188 dari `node_modules`, 100% offline, CSP
  `default-src 'self'`, capability Tauri hanya `core:default` tanpa plugin
  fs/shell/network/dialog. **[Terbukti]** (`README.md`, `PHASE_4_PLAN.md` §0)
- Kebijakan data terkunci: tidak ada fabrikasi; Model ID hanya dari IDE;
  DFF tanpa IDE = `modelId null` dan dilewati exporter dengan warning;
  duplikat ditandai bukan ditimpa diam-diam; format tak terverifikasi =
  unsupported eksplisit; migrasi aditif forward-only via
  `PRAGMA user_version` (sekarang 6); scene menyimpan referensi, bukan
  salinan GLB. **[Terbukti]** (`DEVELOPMENT_PLAN.md` §0,
  `ASSET_ENGINE_PLAN.md` §2, `PHASE_5_REPORT.md` §11)
- Koordinat: dokumen menyimpan derajat GTA/SA-MP, rotasi intrinsik ZXY,
  `src/lib/coords.ts` sumber tunggal kebenaran; scale preview-only karena
  tidak ada native scale di SA-MP/open.mp/streamer. **[Terbukti]**
  (`PHASE_4_PLAN.md` §2–3)
- Catatan basi yang tidak boleh dijadikan dasar: `README.md` masih status
  Phase 3; `PHASE_5_REPORT.md` §11.8/9/11 dan `COL_FORMAT_RESEARCH.md` §6
  sebagian sudah disusul koreksi di dokumen yang sama. **[Terbukti]**

### Skema dan relasi yang ada

Migrasi `0001`–`0006` (`src-tauri/migrations/`):

| Tabel | Isi dan provenance |
|---|---|
| `asset_sources` (0002:4) | Satu baris per path file, `kind` teks bebas |
| `scan_runs` (0002:13) | Riwayat scan per source + statistik + error |
| `img_entries` (0002:31) | Entry arsip: source, scan, index, offset/ukuran, `bounds_ok`, `is_duplicate` |
| `ide_models` (0002:50) | Definisi IDE: file, section, `line_no`, `model_id`, nama, `txd_name`, draw distance, flags, `extra`, `is_duplicate`. **Tidak ada UNIQUE pada `model_id`** |
| `model_assets` (0002:69) | Tepat 3 baris per definisi (dff/txd/col): nama file yang diharapkan, `img_entry_id` bila ketemu **saat impor**, flag `resolved` |
| `ide_discoveries` (0006) | Snapshot discovery JSON saja |
| `objects` (0001) | Katalog Phase 1, PK `model_id`, **terputus total** dari `ide_models`/`img_entries` |

Relasi yang **tidak ada**: entitas model kanonik; tabel isi arsip COL;
TXD parent (`txdp` di-skip parser IDE); IPL/placement; hash/mtime file
sumber (file berubah di disk tidak terdeteksi). **[Terbukti]**

## 1. Asset discovery — 1.974 DFF dan 2.025 TXD interior hilang

### Fakta

- Backend **sudah multi-IMG**: `scan_img_archive` menerima path apa pun
  (`commands.rs:88`), `import_img` generik per path dengan replace hanya
  untuk source itu (`store.rs:109`), dan `img_name_lookup`
  (`store.rs:265-283`) menggabungkan scan completed terbaru dari **setiap**
  arsip. Tidak ada hardcode `gta3.img` di kode produksi, hanya di probe
  test dan label UI. **[Terbukti]**
- Yang tidak ada adalah discovery IMG otomatis: `ide_catalog` hanya
  mengekstrak baris `IDE` dari `gta.dat` dan mengabaikan baris `IMG`
  (`ide_catalog.rs:78-100`); tidak ada pemindaian `models/*.img`. Scan IMG
  murni manual, satu path per command. **[Terbukti]**
- Pola missing adalah file interior (`int_*`, `gen_int*`, `props`,
  `props2`) dan diukur terhadap DB `gta3.img` ter-scan saja
  (`PHASE_5_REPORT.md` §1). **[Terbukti]**
- Sejak `ASSET_ENGINE_PLAN.md` §1.5 instalasi lokal diketahui punya
  `gta3.img`, `gta_int.img`, dan `player.img`. **[Terbukti dari dokumen]**

### Root cause

**[Hipotesis kuat]** Aset interior tidak hilang dari instalasi Bent;
aset itu berada di `gta_int.img` (dan mungkin arsip lain) yang tidak
pernah di-scan, karena tidak ada discovery IMG dan scan manual hanya
pernah diarahkan ke `gta3.img`. Menambahkannya **tidak butuh ubah
skema**. Yang belum terbukti: apakah seluruh 1.974/2.025 ada di
`gta_int.img` saja, sebagian di arsip lain (`player.img`, `samp.img`,
direktori lepas), atau sebagian memang tidak ada di instalasi Bent
(mis. definisi IDE menunjuk aset yang tidak disertakan).

### Caveat yang terbukti dari kode

1. `model_assets.resolved` dibekukan saat impor IDE (`store.rs:339`,
   `388-406`). Menambah IMG sesudahnya membuat coverage tetap "missing"
   sampai IDE di-re-impor, walau daftar explorer langsung benar karena
   join live per nama. Urutan operasi menentukan kebenaran angka.
2. Re-scan IMG menghapus entry lama; `img_entry_id` menjadi NULL (FK
   `SET NULL`) tetapi flag `resolved` tetap 1 — status basi.
3. Bentrok nama antar-arsip belum punya kebijakan precedence, dan
   perilakunya saat ini **tidak konsisten**: `img_name_lookup` memakai
   `or_insert` tanpa `ORDER BY` (pemenang tidak deterministik),
   pembacaan runtime memakai `ORDER BY id DESC` (terakhir menang),
   daftar explorer `GROUP BY name_lower` (baris arbitrer). **[Terbukti]**
4. Kategori IDE `samp`/`unreferenced` bersifat opt-in dan tidak ikut run
   Phase 5; coverage bisa terlihat lebih baik dari keadaan penuh.
   **[Terbukti]** (`ide-coverage-report.mjs`)

### Risiko regresi

Mengaktifkan multi-IMG menyentuh jalur yang sudah tervalidasi: coverage
angka berubah (itu tujuan), tetapi precedence nama yang tidak
deterministik bisa membuat model yang kemarin benar hari ini mengambil
TXD dari arsip lain tanpa ada yang menyadari. Ini risiko senyap terbesar
di area ini.

## 2. Model ID resolver — 86 ID duplikat

### Fakta

- Duplikat **tidak hilang**: `ide_models` tanpa UNIQUE pada `model_id`,
  semua definisi tersimpan dengan provenance file/section/baris.
  **[Terbukti]** (0002:50)
- Deteksi duplikat saat impor hanya **dalam satu file** (`seen_ids`,
  `ide.rs:191`): baris pertama `is_duplicate=0`, berikutnya `=1`.
  Duplikat lintas file tidak ditandai saat impor; baru dihitung di
  coverage (`ide_catalog.rs:591-624`). **[Terbukti]**
- Tidak ada aturan precedence/kanonik: pertanyaan "definisi mana yang
  dipakai untuk Model ID X" saat ini dijawab implisit oleh query yang
  kebetulan jalan (join/group arbitrer), bukan oleh keputusan tercatat.
  **[Terbukti]**
- UI IDE menampilkan sample duplikat maks 60 entri dengan
  file/section/nama/TXD, tanpa pagination/ekspor (`src/views/ide.ts`).
  **[Terbukti]**
- Satu overlap SAMP-vs-map sudah diketahui sejak `PHASE_5_PLAN.md` §0 dan
  belum diputuskan. **[Terbukti dari dokumen]**

### Root cause

86 duplikat bukan bug impor; itu sifat data IDE GTA/SA-MP (definisi yang
sama muncul di beberapa file/kategori). Yang kurang adalah lapisan
resolusi: prioritas sumber, alasan pemilihan, dan cara menampilkan
konflik tanpa menghapus definisi mana pun. **[Terbukti dari kode]**

### Risiko regresi

Resolver yang memilih diam-diam akan mengubah perilaku explorer, studio,
dan exporter sekaligus. Pemilihan harus deterministik, tercatat, dan bisa
diaudit; definisi yang kalah tetap tersimpan dan terlihat.

## 3. Asset relationship — Model ID → IDE → DFF → TXD → COL

### Fakta

- Relasi saat ini berbasis nama dan dibekukan saat impor:
  `<model>.dff`, `<txd>.txd`, `<model>.col` dicocokkan ke `img_entries`
  lalu disimpan di `model_assets` (`store.rs:380-406`). **[Terbukti]**
- **Link COL 0 terbukti root cause-nya**: kunci `<model>.col` dicari
  sebagai nama entry IMG (`store.rs:382-386`), padahal COL GTA tergrup
  per arsip (`objs.col`, `barriers.col`, …) sehingga entry senama model
  praktis tidak pernah ada. Coverage hanya menghitung
  `model_assets WHERE asset_kind='col' AND resolved=1`
  (`ide_catalog.rs:564`), hasilnya 0. **[Terbukti]**
- Kemampuan menemukan COL yang benar sudah ada sejak fix Phase 5:
  `find_col_archive` (`explorer.rs:267-299`) memindai header semua arsip
  COL via `col::model_index` (`col.rs:283-318`) sampai nama/Model ID
  cocok. Tetapi hasil itu tidak pernah dipersist dan tidak dipakai
  coverage. Biayanya O(total byte semua arsip COL) per panggilan
  `model_details`, tanpa cache/indeks, dan sibling LIKE prefix yang
  dicoba lebih dulu berpotensi false-positive (`house` cocok
  `house2.col`). **[Terbukti]**
- Resolusi TXD runtime punya 3 tingkat (IDE → basename → content scan
  parse DFF lalu baca semua TXD ≤8 MB), mahal dan tanpa cache, dan belum
  menyatu dengan `model_assets`. **[Terbukti]** (`explorer.rs:521-618`)
- Provenance per model tidak sampai UI: `ModelDetails` tidak membawa
  arsip IMG asal, file/baris IDE, atau timestamp (`src/lib/types.ts:434`);
  viewer hanya menampilkan nama file. Tidak ada navigasi silang
  COL→model, IDE missing→viewer, objects→viewer. **[Terbukti]**
- 287 DFF unresolved adalah definisi coverage: DFF di IMG ter-scan yang
  namanya tidak punya definisi IDE (`ide_catalog.rs:699-728`).
  **[Terbukti]** Komposisinya **[Belum diketahui]**; **[Hipotesis]**
  sebagian besar memang tanpa IDE dan jumlahnya bisa **naik** setelah
  `gta_int.img` masuk bila IDE interior belum lengkap — bukan otomatis
  turun.

### Root cause

Relasi dibangun di atas asumsi "satu model = satu file senama", yang
patah untuk COL dan rapuh untuk TXD. Tidak ada indeks isi arsip COL,
tidak ada confidence/provenance per relasi, dan status `resolved` basi
setelah re-scan (lihat §1 caveat 2).

### Risiko regresi

Mengubah cara relasi dihitung mengubah angka coverage dan perilaku
viewer/explorer/studio bersamaan. Migrasi harus aditif dan hasil lama
harus bisa dibandingkan (baseline vs akhir), bukan ditimpa tanpa jejak.

## 4. Mapping compatibility — audit ekspor Pawn

### Fakta

- Empat target: `samp`, `player`, `streamer`, `streamer-ex`
  (`src/studio/pawn.ts:21`); signatur diverifikasi dari sumber resmi,
  output CRLF deterministik, presisi 0–6, skip invisible/modelId tidak
  valid dengan alasan tercatat, skala ≠1 diekspor tanpa skala + warning.
  **[Terbukti]**
- Kompilasi nyata lulus di pawncc SA-MP lokal + `streamer.inc` v2.9.4,
  padahal signatur diverifikasi terhadap streamer 2.9.6; kompilasi
  open.mp (`qawno\pawncc.exe`) disebut sebagai cadangan di rencana tetapi
  tidak tercatat pernah dijalankan. **[Terbukti dari dokumen]**
- **Material/material-text/collision tidak diekspor dan tidak ada di
  model sama sekali**: `SceneItem` tidak punya field material/text/
  warna/collision (`src/studio/model.ts:9-26`), tidak ada
  `SetObjectMaterial`/`RemoveBuilding` di `src/`, dan return value call
  tidak ditangkap sehingga material tidak bisa ditambahkan manual dari
  hasil ekspor tanpa mengubah kode. **[Terbukti]**
- Validasi rentang hampir tidak ada: modelId hanya integer ≥0, koordinat
  non-finite diam-diam jadi 0, rotasi tidak dinormalisasi saat ekspor,
  world/interior/player/area/priority tanpa range check, jarak negatif
  lolos dari API exporter. **[Terbukti]** (`pawn.ts:92-180`)
- Parameter ekspor bersifat global, bukan per-objek; Ex selalu array
  singleton sehingga multi-world/interior tidak bisa diekspresikan;
  header grup mengikuti urutan dokumen, bukan urutan hierarchy tergrup,
  sehingga grup interleaved menghasilkan header berulang dan belum
  teruji. **[Terbukti]**
- Ada generator Pawn kedua yang duplikat di viewer: 3 target, presisi
  tetap 3, `playerid` literal, drawdistance streamer 300.0 berbeda dari
  exporter Studio 0.0 (`src/views/viewer.ts:921-973`). **[Terbukti]**
- `test-pawn.mjs` 39 check lulus; celahnya: Ex area/priority
  non-default, grup interleaved, modelId 0, koordinat non-finite,
  drawDistance negatif. **[Terbukti]**

### Root cause

Exporter Phase 4–5 dioptimalkan untuk "kompilasi lulus dan transform
akurat", bukan untuk audit kompatibilitas penuh. Batasan API nyata
(material, batas objek, RemoveBuilding, perbedaan SA-MP vs open.mp)
belum pernah dipetakan terhadap apa yang aplikasi hasilkan.

### Risiko regresi

Mengubah output exporter mematahkan kebiasaan user dan test yang sudah
lulus; setiap perubahan format harus disertai test pembanding dan
dinyatakan sebagai perubahan perilaku, bukan diam-diam.

## 5. In-game validation

### Fakta

- Runtime Phase 5 membuktikan penerimaan/penyimpanan objek sisi server
  (`GetObjectPos`/`GetObjectRot`, toleransi 1e-3) dari salinan server di
  `%TEMP%`, port 7911, `announce 0`, menolak `SERVER_SAMP_CEF`.
  Rendering visual client secara eksplisit tidak diautomasi
  (`validate-runtime.mjs:16-18`, `PHASE_5_REPORT.md` §7). **[Terbukti]**
- Belum pernah diuji di runtime: target streamer/player/Ex, server
  open.mp, material/text, collision in-game, perilaku stream/draw
  distance, batas jumlah objek, model invalid. **[Terbukti]**
- Tidak ada rencana client-side di dokumen mana pun sebelum Phase 6.
  **[Terbukti dari dokumen]**

### Root cause

Bukan kekurangan teknis semata: bukti visual membutuhkan client GTA +
server + pengamatan, yang tidak bisa diautomasi penuh dari workspace
Muse dan tidak boleh menyentuh server produksi Bent. Desainnya harus
memisahkan yang bisa diautomasi (server salinan, log, screenshot manual
terstruktur) dari yang tetap manual.

### Risiko regresi

Risiko terbesar bukan kode, melainkan keselamatan lingkungan: skrip
yang salah sasaran bisa menyentuh server produksi. Pola Phase 5
(salinan `%TEMP%`, penolakan path, port uji, `announce 0`) adalah
pagar yang wajib dipertahankan dan diperluas, bukan dilonggarkan.

## 6. UI performance — virtualisasi hierarchy

### Fakta

- Hierarchy adalah DOM penuh per baris tanpa virtualisasi/pagination/
  collapse/search: `refreshHierarchy()` membangun ulang seluruh tree
  setiap dipanggil (`src/views/studio.ts:803-839`); per baris 8 elemen +
  6 handler closure (`studio.ts:740-801`); 2.000 objek ≈ 16.000 elemen.
  **[Terbukti]**
- Rebuild penuh dipicu setiap seleksi, picking viewport, dan mutasi
  history (`refreshAll()` = toolbar + hierarchy + inspector + status).
  Duplicate/delete per baris memicu dua rebuild. **[Terbukti]**
- Selection adalah `Set<string>`; Shift/Ctrl = toggle per item, bukan
  range-select; header grup tidak interaktif; grouping hanya string tag
  datar. Undo/redo command-based limit 250; inspector dibangun ulang
  total kecuali saat gizmo drag (update in-place). **[Terbukti]**
- Benchmark Phase 5: draw call tetap 13 dan 50 FPS di 2.000 objek,
  tetapi hierarchy DOM dan seleksi/undo pada skala itu **tidak diukur**;
  `validate-scale` hanya render/save. **[Terbukti]**
- Kontrak "semua baris ada di DOM" diasertasi validasi yang ada:
  `validate-studio.mjs:210` mengharapkan `dom.rows === dom.objectCount`.
  **[Terbukti]**
- Jalur lain ikut O(n) per mutasi: `syncVisuals()` iterasi semua item,
  flush rebuild instanced memindai seluruh `items` per entry kotor —
  berpotensi O(entry × item). **[Terbukti dari kode; besarnya belum
  diukur]**

### Root cause

Hierarchy ditulis untuk scene kecil dan tidak pernah diukur pada skala
ribuan; bottleneck sebenarnya (DOM vs `syncVisuals` vs rebuild
instanced) **[Belum diketahui]** karena belum ada pengukuran yang
memisahkannya. Memvirtualisasi tanpa mengukur bisa menyelesaikan
masalah yang salah.

### Risiko regresi

Virtualisasi menyentuh kontrak DOM-penuh, scroll position, fokus
keyboard, urutan tergrup vs urutan dokumen, dan asersi validasi.
Selection/grouping/undo/inspector harus tetap benar untuk item yang
sedang tidak ter-render.

## 7. COLL/COL4 research

### Fakta

- Parser saat ini: COL2/COL3 dibaca penuh dan tervalidasi korpus
  8.255/8.255. COLL v1 dan COL4 tidak didecode: hanya nama (+ Model ID
  COLL di offset `0x1E`) dibaca, `body=None`, status unsupported
  eksplisit, bbox/sphere nol dan tidak digambar. **[Terbukti]**
  (`col.rs`, `PHASE_5_REPORT.md` §3, §11.2)
- `COL_FORMAT_RESEARCH.md` adalah riset COL2/COL3 saja. Dataset 219 file
  (216 entry `gta3.img` + `models/coll/{peds,vehicles,weapons}.col`),
  8.269 entry: **COLL v1 = 14** (di file legacy), COL2 = 762,
  COL3 = 7.493. Layout header/body v1 dinyatakan out of scope dan belum
  terverifikasi sama sekali. **[Terbukti dari dokumen]**
- **COL4 tidak disebut sama sekali** di dokumen riset: tidak ada hitungan
  korpus, tidak ada layout, dan run korpus Windows Phase 5 menemukan 0
  unsupported dari 216 entry `gta3.img` — artinya belum ada sampel COL4
  teridentifikasi di korpus yang tercatat. **[Terbukti]**
- Yang terverifikasi untuk semua versi: container
  `[FourCC][size u32][payload]`, walking `8+size` mendarat tepat di
  FourCC berikutnya di semua 8.269 entry; versi campuran boleh dalam
  satu file. **[Terbukti dari dokumen]**
- Bukti per-entry tersedia di `validation/col-research.json`
  (±10,6 MB), dihasilkan `scripts/col-research.mjs`. **[Terbukti]**

### Root cause

Bukan parser yang tertinggal, melainkan bukti format yang belum ada:
sampel COLL hanya 14 entry legacy, sampel COL4 belum teridentifikasi.
Mengimplementasikan decoder sekarang berarti menebak layout — melanggar
kebijakan unsupported-eksplisit proyek.

### Risiko regresi

Decoder tebakan yang "kelihatan jalan" lebih berbahaya daripada status
unsupported yang jujur: geometri salah akan tampil sebagai fakta.
Riset harus mendahului parser, dengan standar bukti yang sama seperti
COL2/COL3 (tiling exact atas seluruh populasi sampel).

## 8. Ringkasan gap per tujuan

| # | Tujuan | Gap inti | Bukti |
|---|---|---|---|
| 1 | Asset discovery | Tidak ada discovery IMG; hanya `gta3.img` yang pernah di-scan | Terbukti kode; komposisi missing = hipotesis |
| 2 | Model ID resolver | Duplikat tersimpan, tetapi tidak ada precedence/keputusan tercatat | Terbukti |
| 3 | Asset relationship | Relasi nama-saja dibekukan saat impor; COL 0; tanpa indeks isi COL; provenance tidak sampai UI | Terbukti |
| 4 | Mapping compatibility | Material/collision tidak ada di model; validasi rentang minim; open.mp belum terkompilasi; generator duplikat | Terbukti |
| 5 | In-game validation | Baru sisi server; visual/streamer/open.mp belum | Terbukti |
| 6 | UI performance | Hierarchy DOM penuh + rebuild total; bottleneck belum diukur | Terbukti; pembagian biaya belum diketahui |
| 7 | COLL/COL4 | Sampel COLL 14 entry, COL4 belum ada sampel; layout belum terverifikasi | Terbukti |
