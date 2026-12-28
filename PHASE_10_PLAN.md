# PHASE 10 — Mapping Workflow & Editor Refinement

Status: **Stage 1–9 selesai diimplementasikan di working tree** atas
otorisasi otonom Bent, belum di-commit/push/merge; validasi Windows dan
penilaian manual Bent pending — lihat `PHASE_10_FINAL_REPORT.md`.
Keputusan Bent terkunci (Bagian 1) diikuti persis. Audit dari kode `main`
`02d085a` (`src/views/studio.ts`, `src/three/studio.ts`, `src/studio/*`,
`src/lib/scenes.ts`, `src/main.ts`).

Baseline terbukti sebelum Phase 10: Phase 1–9 terintegrasi di `main`,
Phase 9 Mapping Studio Advanced ter-merge dan divalidasi ulang setelah
merge (8/8), import file asli Texture Studio 351 objek lulus, RemoveBuilding
terdukung (migrasi 0016), recovery tutup paksa terbukti lewat Pulihkan
draft, grid shader tanpa ujung + pan tanah "cocok" menurut Bent.
**JS 1.251 passed, Rust Windows 175 passed, migrasi sampai 0016,
main `02d085a`.**

Catatan working tree saat Stage 0 (clone Muse): branch lokal
`phase7-planning` dengan banyak file termodifikasi/tak terlacak adalah sisa
pola snapshot-push Phase 8/9/RemoveBuilding/grid-pan — isi file sama dengan
`main` di GitHub, riwayat lokalnya yang berbeda. Itu bukan perubahan
Stage 0. Satu-satunya file yang dibuat/diubah pada Stage 0 adalah dokumen
ini; tidak ada source code, database, migrasi, scene, atau konfigurasi
proyek yang diubah, dan tidak ada commit/push/merge.

## 1. Keputusan final Bent (terkunci, tidak diminta pilih ulang)

### Item inti — semuanya diambil

1. P10-1 Recovery saat startup aplikasi.
2. P10-2 Copy-paste objek antar scene.
3. P10-3 Box select melalui mode khusus toolbar.
4. P10-4 Preset ekspor per scene dan riwayat ekspor.
5. P10-5 Penanda 3D RemoveBuilding.
6. P10-6 Pencarian asset lanjutan.
7. P10-7 Shortcut, panel bantuan, dan undo/redo history.
8. P10-8 Drop to surface dan snap permukaan saat gizmo.

### Item opsional

Diambil:

- P10-10 Nested groups.
- P10-11 Template/prefab grup.
- P10-12 Measurement Tool (alat ukur jarak).
- P10-13 Housekeeping dan folder ekspor.

Dilewati atas keputusan Bent:

- P10-9 Thumbnail library dan koleksi — **tidak dikerjakan di Phase 10**
  (sama seperti P9-7 yang dulu dilewati).

### Keputusan desain terkunci

- **Ctrl+V default = Paste in Place.** Paste at Camera tetap tersedia
  sebagai perintah alternatif.
- **Box select memakai tombol mode khusus toolbar**, bukan Shift+drag
  sebagai mekanisme utama.
- **Player export tetap memakai literal** seperti perilaku saat ini;
  tidak diganti variabel `playerid`.
- **Folder ekspor dapat dipilih pengguna** (masuk P10-13).
- Semua proteksi ekspor yang sudah ada wajib dipertahankan.

## 2. Urutan implementasi dan stage

Urutan item: **P10-1, P10-2, P10-3, P10-4, P10-5, P10-6, P10-7, P10-8,
P10-10, P10-11, P10-12, P10-13** (P10-9 dilewati).

| Stage | Isi | Gerbang |
|---|---|---|
| 0 | Finalisasi rencana ini | Selesai di dokumen ini; berhenti, tunggu persetujuan Bent |
| 1 | P10-1 Recovery startup | Selesai + diuji + dilaporkan, tunggu persetujuan |
| 2 | P10-2 Copy-paste + P10-3 Box select | idem |
| 3 | P10-4 Preset/riwayat ekspor + P10-5 Penanda 3D RemoveBuilding | idem |
| 4 | P10-6 Pencarian asset + P10-7 Shortcut/panel/riwayat undo | idem |
| 5 | P10-8 Drop to surface + snap permukaan gizmo | idem |
| 6 | P10-10 Nested groups | idem |
| 7 | P10-11 Template/prefab grup | idem |
| 8 | P10-12 Measurement Tool | idem |
| 9 | P10-13 Housekeeping + folder ekspor | idem |

Setiap stage harus selesai, diuji, dilaporkan, dan menunggu persetujuan
Bent sebelum stage berikutnya dimulai. Tidak ada commit, push, merge, atau
perubahan branch utama tanpa persetujuan eksplisit Bent.

## 3. Dependency map

- **P10-11 → P10-2**: template/prefab harus memakai dan mempertahankan
  model data clipboard P10-2 (format objek + material + susunan relatif
  yang sama), bukan format kedua yang menyimpang.
- **P10-7 → P10-2**: pintasan Ctrl+C/Ctrl+V yang didaftarkan di panel
  bantuan berasal dari perintah copy-paste P10-2; panel dibangkitkan dari
  daftar pintasan yang sama dengan handler.
- **P10-10 → fondasi P9-1/P9-4**: nested groups harus mempertahankan
  kompatibilitas scene lama yang memakai flat `groupName` (grup lama
  menjadi grup tingkat atas), dan seluruh fitur hierarchy, lock,
  undo/redo, duplicate, visibility, drag reorder, dan export harus bekerja
  rekursif setelahnya. Item sesudah P10-10 (P10-11 template) harus memakai
  model grup bersarang, bukan menghidupkan kembali tag datar.
- **P10-13 → P10-4**: folder ekspor yang bisa dipilih mengubah tujuan
  file, bukan isi; preset/riwayat P10-4 harus tetap benar untuk folder
  mana pun, dan P10-13 tidak boleh mengubah isi atau format Pawn export
  yang telah tervalidasi.
- **P10-3, P10-5, P10-8, P10-12 → viewport**: semuanya menyentuh gestur/
  raycast/picking di `src/three/studio.ts`; urutan stage memastikan satu
  permukaan gestur diubah pada satu waktu dan regresi rotate klik kiri /
  pan klik kanan / gizmo / place mode diperiksa tiap stage.
- **P10-1 berdiri sendiri** dan sengaja pertama: menutup celah terbukti
  tanpa menyentuh format data/ekspor.

## 4. Pagar keselamatan global (semua item)

1. Jangan mengubah aset GTA San Andreas asli.
2. Jangan menyentuh `D:\SERVER_SAMP_CEF` atau server produksi; jangan
   mengakses/mengubah folder produksi sebagai bagian pengujian.
3. Tanpa CDN atau API eksternal di aplikasi.
4. Tanpa download/install dependensi tanpa persetujuan eksplisit Bent.
5. Migrasi database hanya aditif; scene lama harus tetap dapat dibuka.
6. Jangan menghapus atau mereset data scene pengguna.
7. Objek terkunci tidak boleh dimutasi melalui jalur UI, keyboard,
   toolbar, command, import, drag/drop, group operation, atau tool
   lainnya.
8. Autosave draft tidak pernah menimpa manual save dan tidak pernah
   diterapkan diam-diam.
9. Ekspor hanya boleh menimpa file setelah konfirmasi eksplisit;
   pemeriksaan konflik (fingerprint) tetap berlaku; Batal mengubah apa
   pun tidak.
10. Jangan mengubah format Pawn export tanpa persetujuan eksplisit; tanpa
    fitur/entry baru hasil ekspor byte-identik seperti sebelumnya.
11. Jangan mengklaim validasi Windows berdasarkan test headless Linux;
    angka headless, Rust, Windows native, manual Bent, dan in-game
    dilaporkan terpisah.
12. Setiap item: regression tests + script validasi Windows satu perintah,
    scene uji sementara beridentitas unik, script hanya membersihkan data
    buatannya sendiri.
13. Jangan commit, push, merge, atau mengubah branch utama tanpa
    persetujuan eksplisit Bent.

## 5. Standar validasi per item

Untuk setiap item disiapkan: unit tests logika baru, regression tests
fitur lama terdampak, build verification, script validasi Windows satu
perintah (CDP 9222, scene uji unik dibuat/dihapus script, prompt recovery
dijawab Nanti agar draft Bent tidak tersentuh, exit 0/1/2, laporan JSON +
screenshot UI/viewport), dan daftar keterbatasan/hal yang belum terbukti.
Item tidak dinyatakan selesai sebelum kriteria penerimaannya terpenuhi
dengan bukti Windows nyata; uji manual Bent dan validasi in-game SA-MP
ditambah bila relevan dan dinyatakan terpisah.

## 6. Hasil audit gap (ringkas, dari kode `main` `02d085a`)

Sudah kuat, tidak dikerjakan ulang: transform gizmo world/local + snap,
multi-select inspector, nudge, align/distribute/mirror/array, duplicate
Ctrl+D dengan material deep-copy; hierarchy virtual 5.000 objek, lock,
pencarian/filter, grup datar rename/collapse/aksi/drag; placement ghost +
place mode + replace model; bookmark, jump-to-coordinate, grid shader
koordinat dunia, pan tanah klik kanan, autosave draft terpisah; import
Pawn literal-only termasuk RemoveBuilding, ekspor 4 target berperlindungan
timpa, scene validation, material texture/colour/text + preview; scene
CRUD + duplikat membawa bookmark/RemoveBuilding; library search terpaginasi
+ Favorites/Recent; pintasan dasar Ctrl+S/Z/Y/D/G/A, W/E/R, F, nudge.

Kurang/mengganggu, terbukti dari kode:

1. Recovery hanya dicek saat masuk Mapping Studio (`checkRecovery` di init
   view Studio; rute awal dashboard), kegagalan IPC ditelan diam-diam,
   bukti Buang draft belum pernah dijalankan → P10-1.
2. Tidak ada copy-paste objek antar scene → P10-2.
3. Tidak ada box select viewport → P10-3.
4. Dialog ekspor reset ke default tiap dibuka, tidak ada preset per scene
   / riwayat ekspor → P10-4.
5. RemoveBuilding tanpa penanda 3D → P10-5.
6. Pencarian asset tanpa filter kategori/status resolve/urutan → P10-6.
7. Pintasan belum lengkap, tanpa panel bantuan dan riwayat undo terlihat
   → P10-7.
8. Snap hanya saat placement; tidak ada drop to surface / snap permukaan
   gizmo (dan tetap bukan tanah GTA asli) → P10-8.
9. Grup datar `groupName`, tidak bersarang → P10-10.
10. Tidak ada template/prefab grup → P10-11.
11. Tidak ada alat ukur jarak → P10-12.
12. Folder ekspor tetap, code-splitting tertunda, komentar migrasi 0008,
    warning unused import `tests_glb.rs` → P10-13.
13. Baris library tanpa thumbnail model → P10-9, **dilewati** keputusan
    Bent.
14. Pivot multi-select selalu centroid — dicatat, tidak masuk item
    Phase 10 yang diambil; jangan diklaim selesai.

## 7. Item, file terdampak, risiko, kriteria, validasi, estimasi

### P10-1 Recovery saat startup + bukti Buang draft (Stage 1)

- **Tujuan**: modal "Pulihkan draft autosave?" ditawarkan sejak aplikasi
  dibuka (dashboard), bukan hanya saat masuk Mapping Studio; kegagalan
  membaca draft tidak lagi diam.
- **Ruang lingkup**: naikkan pemanggilan `checkRecovery` ke bootstrap
  aplikasi dengan perilaku sama (Pulihkan/Buang/Nanti, tidak pernah
  diterapkan diam-diam, draft tidak menimpa simpan manual); Pulihkan dari
  dashboard membuka Studio dengan draft termuat dirty; kegagalan IPC
  menampilkan peringatan jujur, bukan `[]` senyap. Sekalian protokol uji
  Buang draft dijalankan Bent menutup separuh bukti yang belum ada.
- **File terdampak**: `src/main.ts`, `src/views/studio.ts`, mungkin modul
  bersama di `src/studio/environment.ts`; script validasi baru +
  `package.json`.
- **Risiko regresi**: modal muncul ganda (startup + masuk Studio),
  mengganggu rute lain, atau draft Bent yang menunggu terbuang/terapkan
  oleh perubahan ini. Risiko rendah; format data tidak disentuh.
- **Kriteria penerimaan**: restart setelah tutup paksa menampilkan modal di
  dashboard; Pulihkan memuat draft dirty di Studio; Buang membuktikan
  simpan manual lama utuh; Nanti tidak mengubah apa pun dan modal tidak
  muncul berulang dalam sesi yang sama.
- **Validasi Windows**: script satu perintah memeriksa jalur recovery dari
  dashboard dengan scene uji unik (prompt draft Bent dijawab Nanti),
  ditambah uji manual tutup paksa Bent untuk modal startup + Buang,
  screenshot bukti.
- **Estimasi**: 0,5–1 hari efektif.

### P10-2 Copy-paste objek antar scene (Stage 2)

- **Tujuan**: Ctrl+C menyalin seleksi, Ctrl+V menempel — termasuk setelah
  berganti scene.
- **Ruang lingkup**: clipboard internal aplikasi berisi objek terpilih
  lengkap dengan material, grup, visibility; **Ctrl+V = Paste in Place**
  (keputusan terkunci), Paste at Camera perintah alternatif; paste membuat
  instance baru (nama unik, tidak terkunci), satu undo per paste; objek
  terkunci tidak ikut tersalin; RemoveBuilding tidak ikut copy-paste objek
  (data scene, dinyatakan eksplisit). Model data clipboard ini menjadi
  fondasi P10-11 dan wajib dipertahankan.
- **File terdampak**: modul murni baru `src/studio/clipboard.ts`,
  `src/views/studio.ts`, `src/studio/commands.ts`, test + script validasi
  baru, `package.json`.
- **Risiko regresi**: nama instance bentrok, material tidak deep-copy,
  model tak dikenal harus tetap berlabel jujur.
- **Kriteria penerimaan**: salin di scene A, tempel di scene B, objek +
  material + grup utuh; paste in place persis; paste at camera di target
  kamera; satu undo membatalkan seluruh paste; clipboard kosong = toast
  jujur.
- **Validasi Windows**: script satu perintah via CDP, dua scene uji unik,
  asersi jumlah/material/posisi/undo, JSON + PNG.
- **Estimasi**: 1–2 hari efektif.

### P10-3 Box select mode toolbar (Stage 2)

- **Tujuan**: memilih banyak objek dengan kotak seret di viewport.
- **Ruang lingkup**: **tombol mode khusus toolbar** (keputusan terkunci,
  bukan Shift+drag utama) yang tidak bertabrakan dengan rotate klik kiri
  dan pan klik kanan; objek terkunci dan tak terlihat tidak ikut terpilih
  (aturan dinyatakan di UI); menambah/mengganti seleksi dinyatakan jelas;
  kotak tergambar di layar; Esc membatalkan. Kriteria "di dalam kotak"
  memakai proyeksi pivot objek, dinyatakan jujur bukan bounding box penuh.
- **File terdampak**: `src/three/studio.ts`, `src/views/studio.ts`, modul
  murni seleksi + test, script validasi, `package.json`.
- **Risiko regresi**: gestur bentrok gizmo/place mode/rotate; performa
  proyeksi 5.000 objek.
- **Kriteria penerimaan**: kotak memilih tepat objek yang pivotnya di
  dalam; terkunci/tak terlihat terlewati; rotate/pan/gizmo/place mode
  tidak regresi; seleksi tidak masuk undo.
- **Validasi Windows**: script drag mouse CDP sungguhan di scene uji,
  asersi himpunan terpilih + objek tidak berubah, screenshot.
- **Estimasi**: 1,5–2,5 hari efektif.

### P10-4 Preset ekspor per scene + riwayat ekspor (Stage 3)

- **Tujuan**: dialog Export Pawn mengingat pilihan terakhir per scene dan
  menunjukkan riwayat ekspor.
- **Ruang lingkup**: simpan pengaturan ekspor (target, scope bawaan,
  stream/draw distance, world/interior/player literal, precision,
  komentar, skipInvisible) per scene di SQLite migrasi aditif; scene baru
  memakai pengaturan terakhir global sebagai awal; riwayat per scene
  (waktu, target, jumlah objek, nama file, path) dibatasi jumlahnya;
  perlindungan timpa dan isi/format file ekspor tidak berubah.
- **File terdampak**: `src/views/studio.ts`, `src/lib/scenes.ts`,
  `src-tauri/src/scenes.rs`, `src-tauri/src/commands.rs`,
  `src-tauri/src/db/migrations.rs`, migrasi aditif baru (0017), test +
  script validasi, `package.json`.
- **Risiko regresi**: migrasi harus aditif, scene lama terbuka dengan
  default lama; preset tersimpan tidak boleh diam-diam mengubah isi ekspor
  dibanding pilihan yang tampil.
- **Kriteria penerimaan**: ubah pilihan, tutup-buka dialog, pilihan sama;
  ganti scene, preset scene itu tampil; riwayat bertambah hanya setelah
  ekspor benar-benar tertulis (batal timpa tidak tercatat).
- **Validasi Windows**: script scene uji unik, ekspor file uji unik yang
  dibersihkan script, asersi preset bertahan setelah reload + riwayat
  benar; cargo Windows karena backend berubah.
- **Estimasi**: 1,5–2,5 hari efektif.

### P10-5 Penanda 3D RemoveBuilding (Stage 3)

- **Tujuan**: entry RemoveBuilding terlihat sebagai bola radius tembus
  pandang di posisinya, bisa diklik untuk Lihat/Hapus.
- **Ruang lingkup**: render penanda per entry (satu draw call gabungan
  bila memungkinkan), toggle tampil/sembunyi toolbar, klik penanda membuka
  daftar entry itu; penanda bukan objek scene — tidak ikut ekspor sebagai
  objek, tidak ikut seleksi objek, aturan picking dinyatakan.
- **File terdampak**: `src/three/studio.ts`, `src/views/studio.ts`, test
  bila logika murni diekstrak, script validasi, `package.json`.
- **Risiko regresi**: picking objek tertutup penanda; performa entry
  banyak; radius besar menutupi pandangan.
- **Kriteria penerimaan**: entry contoh (model 706, radius 0,25) terlihat
  di posisi benar; toggle menyembunyikan; hapus dari penanda satu undo;
  ekspor tetap memuat baris RemoveBuilding persis seperti sekarang.
- **Validasi Windows**: script scene uji entry unik, screenshot penanda +
  asersi toggle/hapus/undo/ekspor.
- **Estimasi**: 1–1,5 hari efektif.

### P10-6 Pencarian asset lanjutan (Stage 4)

- **Tujuan**: menemukan model lebih cepat dari katalog belasan ribu
  definisi.
- **Ruang lingkup**: filter kategori/section IDE, saringan status resolve
  DFF/TXD/COL, urutan nama/Model ID/ukuran file, gabungan dengan query
  teks; hasil terpaginasi server-side mengikuti resolver winner yang sama;
  jumlah hasil jujur. Thumbnail model tidak termasuk (P10-9 dilewati).
- **File terdampak**: `src/studio/library.ts`, `src/views/studio.ts`,
  query backend explorer bila perlu (`src-tauri/src/` terkait, tanpa
  migrasi bila kolom sudah ada), test + script validasi, `package.json`.
- **Risiko regresi**: query lambat pada indeks besar; filter tidak boleh
  menyembunyikan duplikat/kalah resolver secara diam-diam.
- **Kriteria penerimaan**: filter + query menghasilkan himpunan yang bisa
  diverifikasi terhadap indeks; urutan stabil; Favorites/Recent tidak
  regresi; place mode dari hasil filter bekerja.
- **Validasi Windows**: script terhadap indeks asli Bent, asersi jumlah
  contoh filter yang diketahui + screenshot library.
- **Estimasi**: 1,5–2,5 hari efektif.

### P10-7 Shortcut lengkap + panel bantuan + riwayat undo (Stage 4)

- **Tujuan**: workflow keyboard utuh dan bisa ditemukan tanpa menebak.
- **Ruang lingkup**: pintasan aman yang belum ada (H sembunyi/tampil
  seleksi, lock seleksi, Ctrl+C/Ctrl+V P10-2 terdaftar), panel bantuan
  (tombol `?`) dibangkitkan dari daftar pintasan yang sama dengan handler,
  daftar riwayat undo/redo dari label `history.ts`; tidak menimpa pintasan
  OS/browser, tidak berjalan saat mengetik/modal.
- **File terdampak**: `src/views/studio.ts`, `src/studio/history.ts`
  (baca label), modul daftar pintasan murni + test, script validasi,
  `package.json`.
- **Risiko regresi**: bentrok nudge/mode gizmo/place mode; H dan lock
  wajib menghormati objek terkunci.
- **Kriteria penerimaan**: tiap pintasan di panel terbukti bekerja lewat
  script; panel dan handler tidak bisa berbeda isi; riwayat label benar
  setelah operasi + undo/redo.
- **Validasi Windows**: script key event CDP + pemeriksaan efek dan isi
  panel, screenshot.
- **Estimasi**: 1–1,5 hari efektif.

### P10-8 Drop to surface + snap permukaan gizmo (Stage 5)

- **Tujuan**: objek melayang diturunkan tepat ke permukaan di bawahnya
  satu perintah; gizmo translate bisa menempel ke permukaan.
- **Ruang lingkup**: perintah "Turunkan ke permukaan" untuk seleksi
  (raycast ke bawah dari pivot: permukaan objek terlihat termasuk
  terkunci, atau grid z=0; satu undo; yang sudah menempel tidak berubah);
  opsi snap permukaan saat gizmo translate, toggle bawaan mati. UI
  menyatakan jujur: permukaan geometri scene/grid, bukan tanah GTA asli.
- **File terdampak**: `src/three/studio.ts`, `src/studio/placement.ts`
  atau modul murni baru, `src/views/studio.ts`, test + script validasi,
  `package.json`.
- **Risiko regresi**: raycast mengenai diri sendiri/teman seleksi;
  performa scene besar; snap mengubah rasa drag yang sudah "cocok" —
  karena itu toggle bawaan mati.
- **Kriteria penerimaan**: objek di atas bangunan turun tepat ke atapnya;
  tanpa bangunan turun ke z=0; perilaku multi-seleksi dinyatakan dan
  terbukti; satu undo; terkunci terlewati dan dilaporkan.
- **Validasi Windows**: script scene uji bertumpuk, asersi Z akhir persis +
  undo, screenshot.
- **Estimasi**: 1,5–2,5 hari efektif.

### P10-10 Nested groups (Stage 6)

- **Tujuan**: grup bersarang menggantikan tag datar `groupName`.
- **Ruang lingkup**: migrasi aditif memetakan grup lama menjadi grup
  tingkat atas; semua alat grup P9-4 (rename/collapse/aksi grup/drag
  reorder/lock/visibility/duplicate/delete/ungroup) bekerja rekursif;
  hierarchy, commands, undo/redo, dan komentar grup ekspor menyatakan
  jalur grup; scene lama flat `groupName` tetap terbuka utuh.
- **File terdampak**: `src/studio/model.ts`, `src/studio/hierarchy.ts`,
  `src/studio/commands.ts`, `src/views/studio.ts`, `src/lib/types.ts`,
  `src/lib/scenes.ts`, backend `src-tauri/src/scenes.rs` +
  `db/migrations.rs`, migrasi aditif baru, test besar + script validasi,
  `package.json`.
- **Risiko regresi**: **tertinggi di Phase 10** — menyentuh model data,
  hierarchy virtual, lock, drag, ekspor. Mitigasi: migrasi aditif +
  pemetaan lama teruji, regression suite hierarchy/group/lock/export
  dijalankan penuh, scene lama fixture dibuka dalam script.
- **Kriteria penerimaan**: grup dalam grup dibuat/dipindah/di-rename/
  di-collapse/dikunci/diduplikat/dihapus rekursif satu undo per operasi;
  objek terkunci di subgrup tidak termutasi jalur apa pun; scene lama
  terbuka dengan grup tingkat atas identik; ekspor komentar grup benar.
- **Validasi Windows**: script scene uji bertingkat + scene lama, asersi
  rekursif + undo + ekspor, screenshot hierarchy; cargo Windows.
- **Estimasi**: 3–5 hari efektif.

### P10-11 Template/prefab grup (Stage 7)

- **Tujuan**: seleksi/grup disimpan sebagai template bernama dan
  disisipkan ke scene mana pun.
- **Ruang lingkup**: memakai dan mempertahankan model data clipboard
  P10-2; template menyimpan objek + material + susunan relatif + struktur
  grup bersarang P10-10; sisipkan di target kamera, nama instance unik,
  tidak terkunci, satu undo; daftar template bisa di-rename/hapus.
- **File terdampak**: modul template baru di `src/studio/`,
  `src/studio/clipboard.ts`, `src/views/studio.ts`, backend scenes +
  migrasi aditif, test + script validasi, `package.json`.
- **Risiko regresi**: format menyimpang dari clipboard; susunan relatif/
  material tidak utuh; template lama setelah perubahan model data.
- **Kriteria penerimaan**: simpan template dari scene uji, sisipkan ke
  scene uji lain, susunan relatif + material + grup utuh, satu undo.
- **Validasi Windows**: script dua scene uji unik, asersi relatif/material/
  undo, screenshot; cargo Windows bila backend berubah.
- **Estimasi**: 2–3 hari efektif.

### P10-12 Measurement Tool (Stage 8)

- **Tujuan**: mengukur jarak antar dua titik/objek di viewport.
- **Ruang lingkup**: klik dua titik (permukaan objek/grid) menampilkan
  jarak 3D dan selisih per sumbu; garis ukur sementara, Esc menghapus;
  tidak masuk scene/ekspor/undo; tidak mengganggu picking/gizmo/place mode.
- **File terdampak**: `src/three/studio.ts`, `src/views/studio.ts`, modul
  hitung murni + test, script validasi, `package.json`.
- **Risiko regresi**: gestur klik bentrok seleksi/place mode; titik ukur
  menempel ke penanda RemoveBuilding/grid secara keliru.
- **Kriteria penerimaan**: dua titik diketahui menghasilkan jarak dan
  selisih sumbu persis; Esc membersihkan; scene/ekspor tidak berubah.
- **Validasi Windows**: script dua klik CDP titik diketahui, asersi jarak,
  screenshot garis ukur.
- **Estimasi**: 0,5–1 hari efektif.

### P10-13 Housekeeping + folder ekspor (Stage 9)

- **Tujuan**: beres-beres keputusan lama dan folder ekspor bisa dipilih.
- **Ruang lingkup**: folder ekspor dipilih pengguna dengan guard
  `SERVER_SAMP_CEF` yang sama, perlindungan timpa + cek konflik tetap,
  preset/riwayat P10-4 tetap benar; code-splitting bundle; komentar
  migrasi 0008; hapus warning unused import `tests_glb.rs`. Player export
  tetap literal (keputusan terkunci). **Tidak mengubah isi/format Pawn
  export tervalidasi.**
- **File terdampak**: `src/views/studio.ts`, `src/lib/export-file.ts`,
  backend commands ekspor, konfigurasi build frontend, komentar migrasi,
  `src-tauri/src/assets/tests_glb.rs`, test + script validasi,
  `package.json`.
- **Risiko regresi**: folder pilihan membuka jalur tulis berbahaya bila
  guard longgar; code-splitting mengubah pemuatan awal; keduanya diuji
  dengan guard test dan build + smoke Windows.
- **Kriteria penerimaan**: ekspor ke folder pilihan Bent berhasil dengan
  dialog timpa yang sama; folder produksi/`SERVER_SAMP_CEF` ditolak;
  isi file ekspor byte-identik untuk scene yang sama; build lulus tanpa
  warning lama.
- **Validasi Windows**: script ekspor folder uji unik yang dibersihkan
  script + penolakan guard + perbandingan byte, screenshot; cargo Windows.
- **Estimasi**: 0,5–1 hari efektif.

### Total estimasi

- Inti P10-1 s.d. P10-8: **10–16 hari efektif**.
- Opsional diambil P10-10/11/12/13: **6–10 hari efektif**.
- **Total Phase 10 yang diambil: 16–26 hari efektif.**
- P10-9 thumbnail/koleksi (3–5 hari) dilewati, tidak termasuk total.

## 8. Test matrix

| Item | Unit/headless baru | Regression wajib | Windows satu perintah | Manual/in-game |
|---|---|---|---|---|
| P10-1 | logika recoverable/modal sekali per sesi | environment, scene-check | recovery dari dashboard, scene uji unik | tutup paksa + Buang oleh Bent, screenshot |
| P10-2 | clipboard serialize/paste/undo | transform, material, hierarchy, pawn-import | dua scene uji, paste in place + camera | — |
| P10-3 | proyeksi/kriteria kotak murni | viewport grid-pan, hierarchy-safety, placement | drag CDP, himpunan terpilih | rasa gestur oleh Bent |
| P10-4 | preset/riwayat murni + migrasi Rust | export overwrite, pawn, scene-check | preset reload + riwayat + file uji | — |
| P10-5 | geometri/toggle penanda bila diekstrak | remove-building, placement picking | toggle/hapus/undo/ekspor + PNG | penilaian visual Bent |
| P10-6 | filter/urutan query | library Favorites/Recent, resolver report | indeks asli Bent, jumlah contoh | — |
| P10-7 | daftar pintasan = handler | nudge, gizmo mode, lock | key event CDP + panel | — |
| P10-8 | raycast turun/snap murni | placement, viewport, arrange | Z akhir persis + undo | rasa snap oleh Bent |
| P10-10 | model grup rekursif + migrasi | hierarchy, advanced-groups, lock, export, pawn | bertingkat + scene lama + ekspor | — |
| P10-11 | template = model clipboard | clipboard P10-2, material, nested groups | simpan/sisip antar scene uji | — |
| P10-12 | hitung jarak/selisih sumbu | viewport picking, placement | dua klik titik diketahui | — |
| P10-13 | guard folder + byte-identik ekspor | export overwrite, guard, pawn | folder uji + penolakan produksi | folder pilihan Bent |

Semua stage juga menjalankan: seluruh JS test, build, dan cargo Windows
bila backend/migrasi berubah. Hasil headless Linux dan bukti Windows
dilaporkan terpisah; tidak ada klaim selesai tanpa script Windows lulus.

## 9. Yang TIDAK dikerjakan / belum boleh dilakukan

- **Stage 1 belum boleh dimulai** sebelum Bent menyetujui Stage 0 ini
  secara eksplisit. Berlaku sama untuk tiap stage berikutnya.
- P10-9 thumbnail library + koleksi: dilewati keputusan Bent.
- open.mp: tetap belum tervalidasi sampai Bent menyediakan
  qawno/include/server atau menyetujui download toolchain; tidak ada
  download otomatis.
- COL4: tetap unsupported sampai ada sampel asli; tidak mengarang dukungan.
- MLO/GTA V: mulai Phase 13 modul terpisah memakai asset engine dan
  Mapping Studio; Phase 10 tidak menyentuhnya dan tidak boleh merusak
  fondasi Mapping Studio tervalidasi.
- Packaging/rilis 1.0: wilayah Phase 12.
- materialindex multi-geometry in-game: tetap belum terbukti universal,
  tidak diklaim tanpa bukti in-game baru.
- Player export tidak diganti `playerid`; format Pawn export tidak diubah
  tanpa persetujuan eksplisit.
- Pivot multi-select di objek aktif: dicatat di audit, bukan item yang
  diambil Phase 10.
- Tidak ada commit/push/merge/perubahan branch utama tanpa persetujuan
  eksplisit Bent, di stage mana pun.

## 10. Rekomendasi kesiapan Stage 1

**Stage 1 (P10-1) siap dimulai begitu Bent menyetujui Stage 0 ini.**
Alasannya: keputusan desain sudah terkunci semua, baseline jujur
(`02d085a`, JS 1.251, Rust Windows 175, migrasi 0016), P10-1 adalah
satu-satunya celah yang sudah terbukti mengganggu di pemakaian nyata Bent,
kecil (0,5–1 hari), berisiko rendah, tidak menyentuh format data/ekspor,
dan sekalian menutup bukti Buang draft. Tidak ada prasyarat teknis yang
kurang; yang kurang hanya persetujuan eksplisit Bent untuk memulai
Stage 1.
