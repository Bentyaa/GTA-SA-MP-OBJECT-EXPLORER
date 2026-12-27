# PHASE_7_PLAN.md — Rencana Phase 7

> Rencana, 27 Desember 2026. Basis: `main` = `e92fe4a` (Phase 6
> ter-merge lewat PR #3 setelah cancel-safety tervalidasi Windows).
> Status 28 Desember 2026: **Phase 7 ditutup dengan
> `PHASE_7_REPORT.md` atas keputusan Bent (laporan lalu merge).
> P7-1, P7-2, P7-3, P7-4, dan P7-6 terimplementasi di branch
> `phase7-planning` dan tervalidasi Windows Bent** (termasuk
> visual material yang dinyatakan cocok dan bukti P7-6 `e4fa773`);
> P7-5 open.mp tetap belum terbukti karena qawno tidak ada,
> dinyatakan apa adanya. Keputusan urutan Bent tercatat:
> **korektnes indeks dulu (urutan rekomendasi audit), material
> sesudahnya** — alternatif material-didahulukan tidak diambil.
> Sumber: `PHASE_6_FINAL_AUDIT.md` (risiko sedang 2–7, rendah 8–11,
> rekomendasi Phase 7), `PHASE_6_REPORT.md`,
> `PAWN_COMPATIBILITY_AUDIT.md` §5, dan pembacaan kode `main` saat
> rencana ini ditulis.

## Tujuan

Phase 6 membuktikan aset bisa ditemukan, dihubungkan, dan diekspor
dengan benar. Phase 7 menutup dua hal yang Phase 6 sengaja tunda:

1. **Kejujuran indeks** — angka yang ditampilkan aplikasi harus
   membedakan "header terbaca" dari "body valid", dan setiap jalur
   baca aset harus mengikuti resolver winner yang sama.
2. **Material/retexture sebagai fitur** — mapper bisa memberi tekstur
   dan warna custom per slot objek di Studio dan mengekspornya,
   bukan lagi menambah `SetObjectMaterial` manual di luar aplikasi.

Di sekelilingnya: open.mp dibuktikan bila perkakasnya tersedia, dan
pagar keamanan/validasi yang audit temukan belum merata disamakan.

## Temuan yang dibawa dari audit

Sudah tertutup setelah audit, **tidak** masuk Phase 7: risiko tinggi
cancel-rescan/re-import (staging + swap satu transaksi, tervalidasi
Windows, snapshot identik setelah cancel) dan merge three-dot dengan
README redesign utuh.

Yang dibawa masuk, sesuai peringkat audit:

| # | Temuan | Dampak |
|---|---|---|
| Sedang 2 | COL corrupt tetap dihitung resolved; `header_index` (`col.rs:424-481`) tidak pernah `malformed`, sibling `<model>.col` kosong/corrupt juga resolved | Angka link COL 10.662 mencampur header terbaca dan body valid; 6 COLL known-corrupt ikut terhitung |
| Sedang 3 | TXD content fallback dan cache GLB tidak mengikuti resolver winner (`convert.rs:101-176,203-208,552-603`; `explorer.rs:837-870`; `commands.rs:595-605`) | Bytes TXD/GLB dari arsip yang kalah bisa terbaca/tertampil untuk nama yang bentrok (6 nama bentrok diketahui) |
| Sedang 4 | Coverage stale bisa dibersihkan batch IDE subset; report discovery tidak memfilter kategori; entry parsial cancelled bisa tampil completed (`img_discovery.rs:457-664`); completeness resolver memakai relasi frozen yang bisa stale | Angka coverage bisa menyatakan "segar" padahal sebagian IDE belum diimpor ulang |
| Sedang 5 | Guard `SERVER_SAMP_CEF` hanya merata di `validate-runtime`; `validate-pawn-compile` bisa mengeksekusi pawncc dari path produksi; guard substring tanpa kanonikalisasi (`lib-runtime.mjs:47`) | Pagar "produksi tidak disentuh" dilanggar harfiah; junction/symlink lolos |
| Sedang 6 | Temp runtime `gtoe-runtime-<pid>` dapat ditebak + `rmSync` rekursif | Junction yang ditanam di `%TEMP%` berisiko menyasar targetnya |
| Sedang 7 | Satu header COL2/COL3 corrupt menggagalkan seluruh archive parse; batas ukuran parser 16 MiB vs index/script 64 MiB; backfill menahan payload penuh semua entry di memori | Entry besar terindeks resolved tetapi gagal dibuka; memori backfill tak terbatas per arsip |
| Rendah 8 | Pawn: finite ekstrem menjadi literal `Infinity.000`, integer tanpa batas cell 32-bit, stream `-0.0001` ter-rounding ke `0.000` diam-diam, header selalu `OnGameModeInit` + `<a_samp>` | Literal tidak valid pada input ekstrem; header menyesatkan untuk mode playerid/open.mp |
| Rendah 9–11 | Assertion hierarchy dilemahkan, visual partial sync belum diperiksa script, drift komentar migrasi `0008`, `esbuild` tak terdeklarasi, ekspor resolver menimpa file senama, known-corrupt script tanpa assertion identitas | Validasi lebih lemah dari yang terlihat; drift dokumentasi |
| — | Material/retexture/material-text belum fitur; return value ekspor tidak ditangkap; `SceneItem` (`src/studio/model.ts:9-26`) tanpa field material | Retexture harus dikerjakan manual di luar aplikasi |
| — | Kompilasi/runtime open.mp belum terbukti (qawno/binary tidak ditemukan); COL4 nol sampel; keputusan player literal vs `playerid` dan eksposur `skipInvisible` terbuka | Klaim open.mp tetap skipped, bukan lulus |
| — | README `main` basi: Known Limitations dan Roadmap masih keadaan Phase 5 (287 DFF, link COL 0, COLL/COL4 unsupported, hierarchy belum virtual, "Phase 6 perencanaan") | Pengguna membaca batasan yang sudah tidak benar |

## Aturan yang tetap berlaku

- Tanpa dependensi atau unduhan baru tanpa persetujuan Bent
  (termasuk qawno/open.mp server — tidak diunduh diam-diam).
- Aset GTA asli hanya dibaca; `D:\SERVER_SAMP_CEF` dan produksi
  tidak disentuh, termasuk tidak mengeksekusi binary dari sana.
- Migrasi aditif saja (berikutnya `0010`); scene dan database lama
  tetap terbaca; tidak ada backfill senyap.
- Setiap perubahan punya regression test; angka sintetis/headless
  dilabeli terpisah dari bukti Windows.
- Klaim selesai hanya dengan bukti Windows Bent (aset asli,
  WebView2, pawncc, server terisolasi) per item.
- Duplikat tidak dihapus tanpa provenance; yang kalah tetap terlihat.
- Kerja per item di branch, merge ke `main` hanya atas keputusan
  Bent, seperti Phase 5 dan 6.

## Item berurutan (urutan rekomendasi audit)

### P7-1. Korektnes indeks

Empat sub-item, boleh dikerjakan sebagai satu item atau dipecah;
urutan di dalamnya dari yang paling memengaruhi angka yang dilihat
pengguna.

**P7-1a. Status COL body-valid vs header-indexed vs malformed.**
`header_index` dan relink membedakan tiga keadaan: body terparse
valid, header terbaca tetapi body belum/tidak valid, dan malformed
(termasuk sibling kosong/corrupt dan 6 COLL known-corrupt).
Resolved dihitung dari body-valid; dua keadaan lain dilaporkan
terpisah di report dan UI, tidak disembunyikan. Angka link COL
dilaporkan sebagai pasangan (body-valid, header-saja) supaya
perubahan dari 10.662 dapat dijelaskan, bukan terlihat sebagai
regresi senyap.

**P7-1b. TXD dan cache GLB mengikuti resolver winner.**
`find_txd_by_content`, jalur baca explorer, dan cache GLB memakai
winner yang sama dengan resolver: cache key memuat arsip sumber
(atau hash isi), file output tidak lagi hanya `<entry>.glb` yang
saling menimpa, dan `read_glb_bytes` memilih cache winner saat ini,
bukan yang terbaru per nama. Enam nama bentrok Phase 6
(`barrier.txd`, `changeme.txd`, `kbmiscfrn1.txd`, `lawest1.txd`,
`coach.dff`, `coach.txd`) menjadi kasus uji bernama.

**P7-1c. Coverage stale dan report per kategori.**
Stale hanya dibersihkan bila semua IDE terdampak benar-benar
diimpor ulang dalam batch; report discovery memfilter hitungan
sesuai kategori yang dipilih, entry parsial/cancelled tidak tampil
completed, dan completeness resolver menandai relasi frozen yang
stale alih-alih memakainya diam-diam.

**P7-1d. Ketahanan parse arsip COL.**
Satu header COL2/COL3 corrupt menjadi model malformed per-model
seperti COLL, bukan menggagalkan seluruh arsip; batas ukuran
parser/index/script disamakan dan dinyatakan; backfill memproses
per entry tanpa menahan payload penuh satu arsip di memori.

- **Selesai bila:** report COL memisahkan body-valid/header-saja/
  malformed dengan total yang cocok terhadap populasi; keenam nama
  bentrok terbukti membaca bytes winner; batch IDE subset tidak
  membersihkan stale; arsip dengan satu header corrupt tetap
  mengindeks model lain. Semua dengan regression test fixture.
- **Validasi Windows:** script report baru/perluasan yang ada
  dijalankan Bent terhadap instalasi aslinya — angka body-valid
  vs 10.662 dijelaskan selisihnya, keenam nama bentrok diperiksa
  asal arsipnya, dan satu rescan parsial dibuktikan tidak
  membersihkan stale. Bukti JSON + Markdown masuk repo.
- **Estimasi:** 3–5 hari efektif (1a dan 1b bagian terbesar).
- **Status 27 Desember 2026: terimplementasi; validasi Windows pertama
  (bukti `fcad307`) membuktikan pasangan COL (10.662, 0), enam winner,
  dan stale batch subset, lalu gagal pada tiga hal yang sudah
  diperbaiki: ekspektasi nama GLB script (`coach.dff.<32 hex>.glb`
  memang desain cache), pemulihan yang mengimpor IDE opt-in belum
  terimpor (definisi DB Bent kini 16.161, bukan 14.706; pemulihan
  sekarang hanya source yang sebelumnya terimpor completed), dan
  kategori core yang tidak pernah bersih karena duplikat sumber
  `default.ide` ejaan path berbeda (pembersihan stale kini memakai
  kesetaraan path ternormalisasi). Run ulang Windows lulus exit 0, bukti `7c8e404`.**
  Urutan Bent: korektnes dulu. 1a+1d `280df34`
  (`PHASE_7_P7_1A_1D_REPORT.md`), 1b `8420bcf`
  (`PHASE_7_P7_1B_REPORT.md`), 1c `801cc6c`
  (`PHASE_7_P7_1C_REPORT.md`) — semua angka sintetis/fixture
  (cargo test 152 lulus, JS 333 lulus, build 42 modul), belum bukti
  korpus. Script validasi Windows `scripts/validate-p7-1.mjs` satu
  perintah membuktikan ketiganya di instalasi asli: (1) pasangan
  (body-valid, header-saja) + malformed terhadap 10.662 sesudah
  backfill+relink dengan selisih teruraikan; (2) enam nama bentrok
  membaca arsip winner (hash tiap salinan, fingerprint decode,
  provenance coach, cache GLB berkunci winner); (3) rescan arsip
  terkecil + re-impor IDE satu kategori (batch subset) tidak
  membersihkan stale kategori lain, lalu batch pemulihan source yang
  sebelumnya terimpor completed mengembalikan stale sedekat mungkin
  (unknown tetap stale
  jujur bila berdefinisi). Hasil `validation/p7-1-validation.json` +
  `PHASE_7_P7_1_VALIDATION_REPORT.md`, exit 0/1/2. P7-1 baru
  **selesai**: run Bent lulus dan buktinya masuk repo
  (`7c8e404`); merge ke `main` keputusan Bent, diambil
  28 Desember 2026 sesudah laporan Phase 7.

### P7-2. Material tekstur + warna (fitur utama)

Sesuai desain audit Pawn §5.2, tanpa material-text dan tanpa
preview viewport dulu:

1. **Model scene**: `materials: MaterialSlot[]` per `SceneItem` —
   slot 0–15 unik, `modelId` sumber tekstur, `txdName`,
   `textureName`, `colorARGB`. Clone/duplicate/undo/redo/
   multi-select ikut membawa material.
2. **Persistence**: migrasi aditif `0012` (0010/0011 terpakai P7-1; tabel
   `scene_object_materials` atau kolom JSON — diputuskan saat
   implementasi dengan alasan tercatat); scene lama terbaca
   tanpa material, tidak ada yang hilang.
3. **Inspector**: editor slot per objek — tambah/hapus slot,
   pilih tekstur dari katalog TXD yang sudah dimiliki aplikasi,
   color picker ARGB. Validasi slot unik 0–15, warna ARGB,
   model sumber tekstur ada di indeks.
4. **Handle capture di exporter**: objek bermaterial menjadi
   `new obj_<n> = Create…(…);` diikuti `Set…Material(obj_<n>, …)`
   per slot, nama variabel unik dan aman, pemetaan fungsi per
   target termasuk `playerid` untuk target player, escaping
   string Pawn. Objek tanpa material menghasilkan output yang
   sama seperti sekarang (tidak ada perubahan format senyap).
5. Peringatan "material belum didukung" di header/dialog/viewer
   diganti pernyataan yang benar per target.

- **Selesai bila:** scene bermaterial tersimpan dan termuat ulang
  utuh; ekspor keempat target benar bentuknya di test-pawn
  (termasuk urutan parameter streamer yang berbeda); objek tanpa
  material byte-identik dengan output sebelum fitur.
- **Validasi Windows:** ekspor bermaterial terkompilasi pawncc
  asli (perluasan `validate-pawn-compile`), lalu lane visual
  protokol in-game terisolasi membuktikan tekstur/warna tampil
  pada objek samp, streamer, dan player. Screenshot Bent masuk
  repo sebagai bukti, bukan hanya chat.
- **Estimasi:** 3–5 hari efektif (estimasi audit P6-4).
- **Status 27 Desember 2026: terimplementasi** di branch
  `phase7-planning` (ter-push ke branch, belum merge): model slot 0–15 + modelId
  0 alpha/-1 warna saja, migrasi aditif `0012`
  (`scene_object_materials`; scene lama termuat tanpa material),
  inspector editor slot + katalog TXD, handle capture hanya objek
  bermaterial di keempat target, objek tanpa material byte-identik
  kecuali satu baris header yang diganti benar. Detail + angka test di
  `PHASE_7_P7_2_REPORT.md`. **Tervalidasi Windows** lewat validasi
  material gabungan (compile 4 target, getter readback streamer,
  visual cocok; bukti `889044a`).

### P7-3. Material-text (gerbang keputusan)

Slot jenis `text`: teks ≤2048, `materialSize`, font, `fontSize`
≤255, bold, warna font/latar ARGB, alignment. Perhatikan urutan
parameter `SetDynamicObjectMaterialText` yang berbeda dari versi
bawaan. Editor inspector diperluas; escaping teks Pawn diuji.

- **Selesai bila:** seperti P7-2 untuk slot teks di keempat
  target, termasuk batas 2048/255 ditolak tercatat, bukan
  terpotong diam-diam.
- **Validasi Windows:** kompilasi pawncc + lane visual teks
  tampil in-game.
- **Estimasi:** +2–3 hari efektif di atas P7-2.
- **Status 27 Desember 2026: terimplementasi** di branch
  `phase7-planning` di atas P7-2 (ter-push ke branch, belum merge): slot jenis
  `text` (teks ≤2048 karakter dan byte UTF-8, `materialSize`
  OBJECT_MATERIAL_SIZE_*, font, `fontSize` 0–255, bold, warna
  font/latar ARGB, alignment 0/1/2; batas dilanggar ditolak
  tercatat, tidak terpotong), migrasi aditif `0013` (kolom baru di
  `scene_object_materials`; scene P7-2 termuat sebagai slot
  tekstur), inspector editor slot teks + ganti jenis slot,
  exporter keempat target dengan urutan parameter dynamic yang
  berbeda (`materialindex` sebelum teks), escaping Pawn teruji,
  objek tanpa material byte-identik (kecuali baris header yang
  diganti benar), `validate-pawn-compile` varian `material-text`.
  Detail + angka test di `PHASE_7_P7_3_REPORT.md`. **Tervalidasi
  Windows** lewat validasi material gabungan (bukti `889044a`,
  visual teks cocok).

### P7-4. Preview material di viewport (gerbang keputusan)

Swap tekstur/warna slot langsung terlihat di Three.js Studio.
Bagian paling berisiko: pemetaan slot material DFF ke mesh,
tekstur dari TXD sumber lain, dan performa scene besar.

- **Selesai bila:** objek bermaterial tampil sesuai ekspor di
  viewport tanpa menurunkan scale benchmark Phase 5/6 secara
  berarti (draw call dan FPS dilaporkan sebelum/sesudah).
- **Validasi Windows:** screenshot Studio Bent + scale/hierarchy
  validation tetap lulus.
- **Estimasi:** +2–4 hari efektif.
- **Status 27 Desember 2026: terimplementasi** di branch
  `phase7-planning` di atas P7-3 (ter-push ke branch, belum merge): provenance slot
  DFF eksplisit di GLB `extras.gtoe` (geometry + indeks material yang
  ter-dedup; cache GLB format `|glb:p7-4-v1` memaksa konversi ulang),
  pemetaan slot dinyatakan per basis (single-geometry terbukti dari
  provenance; multi-geometry asumsi flatten berlabel belum terbukti;
  GLB tanpa provenance urutan material berlabel; slot di luar daftar
  tidak terpetakan dan tidak diubah), preview tekstur TXD full-res
  (exact-match, winner resolver), warna/alpha, dan material-text
  canvas di viewport, override material berbagi per signature, item
  bermaterial keluar dari InstancedMesh (item polos tetap instanced,
  profil draw call scene polos tidak berubah), undo/redo/seleksi
  lewat partial sync yang sama, status preview per slot di inspector.
  Script satu perintah `scripts/validate-material.mjs` menutup
  validasi Windows P7-2+P7-3+P7-4 sekaligus: preview CDP +
  screenshot Studio + scale 1000, kompilasi ekspor material+teks
  keempat target dengan pawncc Bent, runtime terisolasi dengan
  baca-balik getter hanya bila deklarasinya ada di include Bent
  (tanpa getter = observasi, bukan lulus), dan lane visual
  `--prepare-visual` (protokol §6). Detail + angka test di
  `PHASE_7_P7_4_REPORT.md`. **Tervalidasi Windows**: preview Studio
  ok (probe slot tak terpetakan berlabel), bukti `889044a`.

### P7-5. open.mp terbukti (bersyarat perkakas)

Hanya bila qawno dan/atau binary open.mp tersedia di mesin Bent
(tidak diunduh tanpa persetujuan eksplisit). Kompilasi ekspor
termasuk material dengan qawno, runtime terisolasi open.mp
dengan pagar yang sama seperti SA-MP, header ekspor menyesuaikan
target open.mp bila memang berbeda.

- **Selesai bila:** hasil open.mp berstatus passed dengan bukti,
  atau tetap prerequisite-missing yang dinyatakan apa adanya —
  tidak ada jalan tengah "dianggap lulus".
- **Validasi Windows:** `validate-pawn-compile` dan
  `validate-runtime` mode open.mp dijalankan Bent, bukti masuk
  repo.
- **Estimasi:** 1–3 hari efektif bila perkakas ada; nol bila
  tidak ada (item ditunda tercatat).
- **Status 28 Desember 2026: belum terbukti, ditunda tercatat.**
  qawno tidak ditemukan; hasil tetap skipped/prerequisite-missing,
  bukan lulus. Dikerjakan begitu perkakas tersedia atau Bent
  menyetujui unduhan.

### P7-6. Pagar, validasi, dan dokumentasi

Kecil-kecil tetapi menutup temuan audit yang tersisa:

- Guard `SERVER_SAMP_CEF` merata ke semua script yang menerima
  path (termasuk `validate-pawn-compile`), dengan kanonikalisasi
  path (junction/symlink tidak lolos), diuji negatif.
- Temp runtime memakai `mkdtempSync` acak; penghapusan rekursif
  hanya pada direktori yang script buat sendiri.
- Pawn input ekstrem: finite besar tidak menjadi `Infinity`,
  integer dibatasi cell 32-bit, stream distance yang ter-rounding
  ke 0 diperingatkan, header ekspor sesuai mode target.
- Assertion hierarchy diperkuat kembali dan visual partial sync
  item non-rendered diperiksa script; bukti visual disimpan ke
  repo.
- README diperbarui ke keadaan Phase 6/7 yang sebenarnya
  (Known Limitations, Roadmap, angka), komentar migrasi `0008`
  diluruskan, `esbuild` dideklarasikan atau impornya dihilangkan,
  ekspor resolver tidak menimpa file senama diam-diam,
  known-corrupt script menegaskan identitas file.

- **Selesai bila:** test negatif guard lulus untuk semua script,
  tidak ada temp bernama tetap, test-pawn menutup input ekstrem,
  README tidak lagi memuat batasan Phase 5 yang sudah salah.
- **Validasi Windows:** script validasi yang disentuh dijalankan
  ulang Bent (runtime terisolasi + pawn-compile) dengan hasil
  sama seperti sebelumnya.
- **Estimasi:** 1–2 hari efektif.
- **Status 28 Desember 2026: selesai, tervalidasi Windows**
  (bukti `e4fa773`): guard kanonik semua script (`test:guard` 96
  lulus), temp `mkdtempSync`, Pawn ekstrem (`test:pawn` 253
  lulus, 20 file terkompilasi pawncc), hierarchy/studio/runtime/
  coll-col4 lulus ulang, README keadaan Phase 7, `esbuild`
  dideklarasikan dari lockfile. Sisa terbuka dinyatakan: komentar
  migrasi `0008` (keputusan Bent) dan ekspor resolver menimpa file
  senama (rekomendasi di laporan). Detail di
  `PHASE_7_P7_6_REPORT.md`.

## Estimasi total

Hari efektif kerja implementasi, **di luar** waktu validasi
Windows Bent, bukan janji kalender:

| Lingkup | Estimasi |
|---|---|
| Inti: P7-1 + P7-2 + P7-6 | 7–12 hari |
| Penuh: inti + P7-3 + P7-4 + P7-5 (bila perkakas ada) | 12–22 hari |

Phase 6 selesai jauh lebih cepat dari estimasi rencananya karena
dikerjakan maraton; angka di atas sengaja tidak mengasumsikan
maraton berikutnya.

## Urutan alternatif: material didahulukan

Bila Bent ingin fitur terlihat lebih dulu: P7-2 (material) →
P7-6 sebagian (guard/temp, murah) → P7-1 → sisanya sama.
Konsekuensinya dinyatakan apa adanya:

- Fitur material berdiri di atas indeks yang angkanya masih
  mencampur header/body dan TXD yang belum tentu winner — pilihan
  tekstur di inspector bisa menunjuk bytes arsip yang kalah untuk
  nama bentrok, dan memperbaikinya sesudahnya berarti menguji
  ulang editor material.
- Angka link COL berubah di tengah phase (setelah P7-1a), bukan
  di awal, sehingga laporan material tidak bisa memakai angka
  akhir sebagai basis.
- Keuntungannya nyata juga: nilai pakai sampai ke Bent lebih
  cepat, dan korektnes indeks tidak menghalangi mapping
  bertekstur.

Rekomendasi tetap urutan audit (korektnes dulu), tetapi alternatif
ini sah dan tidak ada pekerjaan yang terbuang, hanya pengujian
ulang editor material setelah P7-1b.

## Risiko regresi dan mitigasi

1. **Angka COL berubah terlihat seperti regresi** (P7-1a).
   Mitigasi: laporkan pasangan body-valid/header-saja dan
   jelaskan selisih terhadap 10.662 di report yang sama.
2. **Cache GLB lama tidak valid** (P7-1b). Mitigasi: cache key
   baru membuat entri lama yatim, bukan salah baca; pembersihan
   cache lama dinyatakan, tidak menghapus diam-diam di luar
   direktori cache aplikasi.
3. **Format ekspor berubah** (P7-2). Mitigasi: hanya objek
   bermaterial yang berubah bentuk; objek tanpa material
   byte-identik, dibuktikan test pembanding.
4. **Scene lama rusak oleh migrasi material** (P7-2). Mitigasi:
   migrasi aditif, scene Phase 4–6 dimuat di test, downgrade
   mengabaikan tabel baru.
5. **Preview menurunkan performa** (P7-4). Mitigasi: ukur
   sebelum/sesudah dengan scale validation; preview bisa
   dimatikan per objek bila perlu.
6. **Guard kanonikalisasi menolak path sah** (P7-6). Mitigasi:
   test positif path instalasi Bent yang sebenarnya, pesan
   penolakan menyebut path hasil kanonikalisasi.
7. **Klaim open.mp melebihi bukti** (P7-5). Mitigasi: status
   prerequisite-missing dipertahankan sampai run asli lulus.

## Yang sengaja tidak dikerjakan di Phase 7

- COL4 parser tanpa sampel nyata (tetap unsupported jujur).
- IPL/placement import, TXD parent penuh, skinned mesh.
- Ekspor selain GLB/Pawn; target ekspor baru.
- Packaging/auto-update, FTS5, automasi client GTA in-game.
- Menghapus/menggabungkan definisi duplikat; memberi Model ID ke
  DFF tanpa IDE.
- Camera-collision toggle sebagai fitur tersendiri (nilai kecil,
  hanya di luar map; hanya bila Bent memintanya sekalian P7-2,
  +0,5–1 hari).
- Dependensi baru apa pun tanpa persetujuan Bent.

## Keputusan yang perlu Bent ambil sebelum implementasi

Satu per satu, tidak diasumsikan rencana ini:

1. ~~**Urutan**~~ **Diputuskan Bent (27 Desember 2026): korektnes
   indeks dulu** (rekomendasi audit); P7-1 dikerjakan dan
   terimplementasi sebelum material, alternatif material-didahulukan
   tidak diambil.
2. ~~**Lingkup material**~~ **Diputuskan Bent: penuh** — tekstur,
   warna, teks, dan preview (P7-2+P7-3+P7-4), tervalidasi Windows.
3. **Target player**: Studio tetap literal, beralih ke variabel
   `playerid`, atau pilihan di dialog ekspor? (Menentukan bentuk
   handle capture P7-2.)
4. **`skipInvisible`**: diekspos di UI dialog ekspor atau tetap
   perilaku bawaan?
5. **open.mp**: qawno/binary akan disediakan Bent, diunduh dengan
   persetujuan, atau P7-5 ditunda tercatat?
6. **Camera-collision**: sekalian saat handle capture ada, atau
   tidak sama sekali?
7. ~~**README**~~ **Selesai di P7-6**, diperbarui ke keadaan
   Phase 7 sebenarnya dan tervalidasi bersama item itu.
