# PHASE_7_REPORT.md — Korektnes Indeks, Material, Pagar

> Laporan hasil Phase 7, 27–28 Desember 2026. Branch
> `phase7-planning`; laporan ini dibuat atas keputusan Bent sebelum
> merge ke `main`. Angka Windows dari run Bent dengan aset GTA asli,
> WebView2, pawncc, dan server terisolasi; hasil sintetis/headless
> Linux dilabeli terpisah dan tidak dihitung sebagai bukti aset
> nyata. Rencana: `PHASE_7_PLAN.md`; laporan per item:
> `PHASE_7_P7_1A_1D_REPORT.md`, `PHASE_7_P7_1B_REPORT.md`,
> `PHASE_7_P7_1C_REPORT.md`, `PHASE_7_P7_2_REPORT.md`,
> `PHASE_7_P7_3_REPORT.md`, `PHASE_7_P7_4_REPORT.md`,
> `PHASE_7_P7_6_REPORT.md`.

## Ringkasan eksekutif

Phase 7 menutup 5 dari 6 item; P7-5 open.mp tetap belum terbukti
karena qawno tidak ada, dinyatakan apa adanya, bukan dianggap lulus.
Urutan Bent: korektnes indeks dulu, material sesudahnya, lingkup
material penuh (tekstur, warna, teks, preview).

Hasil terbesarnya: angka link COL kini jujur — pasangan
(body-valid, header-saja) = **(10.742, 0) + malformed 0** dari
16.161 definisi keadaan DB Bent saat validasi, keenam nama bentrok
antar-arsip terbukti membaca bytes winner, dan batch IDE subset
tidak lagi membersihkan stale kategori lain. Material menjadi fitur
penuh: slot 0–15 per objek (tekstur + warna ARGB, atau teks),
inspector, ekspor empat target dengan handle capture, dan preview
viewport — terkompilasi pawncc asli, terbaca balik lewat getter
streamer, dan lane visual in-game dinyatakan **cocok** oleh Bent.
Pagar produksi diseragamkan ke semua script dengan kanonikalisasi
path, temp runtime acak milik proses sendiri, input Pawn ekstrem
dibatasi representasi 32-bit, dan README diperbarui ke keadaan
Phase 7 sebenarnya.

Aturan keamanan Bent ditegakkan sepanjang phase: aset GTA asli
hanya dibaca, `D:\SERVER_SAMP_CEF` dan produksi tidak disentuh
(termasuk tidak mengeksekusi binary dari sana), tidak ada unduhan
dependensi/aset, tidak ada Model ID atau aset karangan, duplikat
dan yang kalah resolver tidak dihapus, migrasi aditif (`0010`
status COL, `0011` stale per kategori, `0012` material scene,
`0013` material-text), dan setiap perubahan punya tes regresi.

## Hasil per item

| Item | Hasil | Bukti Windows |
|---|---|---|
| P7-1 Korektnes indeks | Status COL body-valid/header-saja/malformed; resolved hanya dari body-valid, sibling kosong/corrupt dan COLL known-corrupt tidak lagi terhitung. TXD fallback dan cache GLB mengikuti resolver winner (cache berkunci winner + hash isi). Coverage stale per kategori; batch subset tidak membersihkan kategori lain. Satu header COL corrupt menjadi malformed per-model, batas 64 MiB disamakan, backfill per entry. | LULUS exit 0: backfill 10.155 model dari 251/251 entry `.col` (body-valid 10.155, header-saja 0, malformed 0, gagal 0); relink 10.742/16.161; 6/6 nama bentrok winner `gta3.img` (decode cocok tabel tekstur winner, kecuali `changeme.txd` yang fingerprint-nya tidak tersedia dan asal byte dibuktikan hash + provenance); GLB `coach.dff.958d9d8b15fd9998c3720b61569ede7b.glb`, cache legacy 35 entri/36.321.640 byte tidak berubah; batch subset menyisakan stale gameplay, map, samp, unreferenced, pemulihan 60 IDE mengembalikan stale tidak ada. `PHASE_7_P7_1_VALIDATION_REPORT.md`, `validation/p7-1-validation.json` (commit `7c8e404`) |
| P7-2 Material tekstur + warna | Slot 0–15 unik per objek: model sumber tekstur (0 alpha, −1 warna saja), TXD, nama tekstur, warna ARGB. Migrasi aditif `0012`; scene lama termuat tanpa material. Inspector editor slot + katalog TXD + color picker. Handle capture hanya objek bermaterial di empat target; objek tanpa material byte-identik kecuali satu baris header yang diganti benar. | Bagian dari validasi material gabungan di bawah |
| P7-3 Material-text | Slot teks: teks maks 2048 karakter dan byte, `materialSize`, font, `fontSize` maks 255, bold, warna font/latar ARGB, alignment; batas dilanggar ditolak tercatat, tidak terpotong. Migrasi aditif `0013`, scene P7-2 termuat sebagai slot tekstur. Urutan parameter dynamic berbeda ditangani; escaping Pawn teruji. Bug laten serialisasi ARGB P7-2 ditemukan dan diperbaiki. | Bagian dari validasi material gabungan di bawah |
| P7-4 Preview viewport | GLB membawa provenance slot DFF eksak; basis pemetaan dinyatakan di inspector (single-geometry terbukti, flatten multi-geometry berlabel belum terbukti, slot tak terpetakan tidak mengubah preview). Tekstur pengganti dari TXD winner resolver; tidak ada di indeks berarti tekstur asli + tint berlabel, tidak dikarang. Material-text dirender canvas berlabel aproksimasi. Item bermaterial keluar dari InstancedMesh, item polos tetap instanced. | Preview Studio ok: basis `dff-single-geometry`, drawCalls1000=18, materialModel=2, probe slot 2 tak terpetakan berlabel; screenshot `validation/material-preview-studio.png` |
| P7-2+P7-3+P7-4 gabungan | Ekspor material + teks empat target (samp/player/streamer/streamer-ex). | Compile 4/4 target exit 0, warnings 2, errors 0 (amx 890/934/1028/1133). Runtime streamer dan streamer-ex `passed-with-getter-readback` (getter `GetDynamicObjectMaterial`/`GetDynamicObjectMaterialText` ada di include Bent); samp `passed-objects-only-material-observed-no-getter` dan player `observed-player-without-client` — observasi, bukan lulus material. Visual in-game lane `/m1` `/m2` `/m3` `/pos`: objek oranye dan teks EVOSTATE tampil, Bent menyatakan **cocok**. `validation/material-validation.json` (`889044a`) + video Bent |
| P7-5 open.mp | Belum terbukti: qawno/binary tidak tersedia, tidak diunduh tanpa persetujuan. Script siap; hasil tetap skipped/prerequisite-missing. | `validate:pawn-compile -- --samp-only`: open.mp `skipped-by-flag`, tidak dikompilasi |
| P7-6 Pagar, validasi, dokumentasi | Guard produksi bersama `lib-guard.mjs`: kanonikalisasi path (separator/case, `.`/`..`, prefix `\\?\`/UNC, junction/symlink ke produksi ditolak), hanya segmen persis `SERVER_SAMP_CEF` ditolak, exit 2 sebelum apa pun jalan; diterapkan semua script berflag/env path termasuk pawn-compile. Temp `mkdtempSync` acak, penghapusan hanya direktori buatan proses sendiri. Float dibatasi representasi Pawn 32-bit (`1e308` tidak lagi `Infinity.000`), integer dibatasi cell 32-bit, modelId besar dalam cell tetap diekspor karena batas API belum terverifikasi. Kontrak window hierarchy eksak. README ke keadaan Phase 7; `esbuild` dideklarasikan dari lockfile tanpa unduhan. | `test:guard` 96 lulus, `test:pawn` 253 lulus; pawn-compile 20 file terkompilasi pawncc SA-MP (negative test gagal seperti diharapkan); runtime samp/streamer/streamer-ex passed, player observed, `fixture: false`, 12 probe; hierarchy 5.000 objek render virtual 1,0 ms, DOM 154, seleksi 2,9 ms, undo 3,5 ms, draw call 13; studio checks 9, failures 0; COLL 30/36 tiling exact, 6 known-corrupt, 0 malformed lain, COL4 0 entry di 6/6 arsip. Bukti `validation/` (`e4fa773`) |

Catatan angka P7-1: definisi 16.161 adalah keadaan DB Bent setelah
run validasi pertama mengimpor IDE opt-in yang sebelumnya belum
terimpor (dari 14.706); itu perubahan data tercatat, bukan
kehilangan data, dan script pemulihan sesudahnya hanya mengimpor
ulang source yang sebelumnya terimpor completed. Selisih link COL
terhadap baseline Phase 6 10.662 adalah +80 dari definisi tambahan
itu; tidak ada link header-saja atau malformed yang ikut terhitung.

## Angka sebelum / sesudah

| Metrik | Akhir Phase 6 | Akhir Phase 7 |
|---|---|---|
| Link COL | 10.662/14.706 (header terbaca) | (10.742 body-valid, 0 header-saja) + 0 malformed /16.161 |
| Nama bentrok antar-arsip | 6 berkeputusan, jalur baca belum tentu winner | 6/6 terbukti membaca bytes winner |
| Coverage stale | bisa dibersihkan batch subset | per kategori, subset tidak membersihkan yang lain |
| Material | belum didukung, peringatan ekspor | tekstur + warna + teks + preview, 4 target |
| Test ekspor Pawn | 126 check | 253 check, 20 file terkompilasi asli |
| Guard produksi | merata hanya di runtime, substring | semua script, kanonikalisasi + junction |
| Temp runtime | nama tetap `gtoe-runtime-<pid>` | `mkdtempSync` acak, kepemilikan diperiksa |
| README | keadaan Phase 5 | keadaan Phase 7 sebenarnya |

Angka Linux (sintetis/headless, bukan bukti aset nyata): build
lulus; test JS guard 96, pawn 253, runtime 170, hierarchy 59,
material 74, material-preview 75, coords 21, phase5 42;
`cargo test --lib` 164 lulus/0 gagal/26 ignored dengan stub
library Tauri hanya untuk linking.

## Keputusan Bent yang membentuk hasil

1. **Korektnes indeks dulu, lalu material** — urutan rekomendasi
   audit, alternatif material-didahulukan tidak diambil.
2. **Lingkup material penuh** — tekstur, warna, teks, dan preview
   sekaligus, bukan berhenti di tekstur + warna.
3. **Laporan lalu merge** — Phase 7 ditutup dengan laporan ini
   sebelum merge ke `main`.

## Kegagalan yang dicatat jujur

- **Scene uji preview material** menuntut slot 2 dan 3 diterapkan
  pada model yang hanya punya 2 material; preview berlabel tidak
  menerapkannya dan itu perilaku benar. Scene uji diperbaiki
  (slot di dalam daftar + satu probe tak terpetakan yang
  diasersikan sebagai perilaku berlabel), asersi diperketat, bukan
  dilonggarkan.
- **Gamemode visual material** gagal kompilasi error 021: handle
  `obj_1..obj_5` terdeklarasi dua kali antar-lane. Handle kini
  bernama per lane; sekalian ditemukan dan diperbaiki bug laten
  lane player yang membuat objek untuk literal player 0, bukan
  player yang connect.
- **Eval CDP pawn-compile** SyntaxError sejak P7-3: newline teks
  material terkirim mentah ke ekspresi eval. Nilai kini lewat
  `JSON.stringify` dengan regression test.
- **Asersi validate-studio usang**: potongan teks inspector 500
  karakter berhenti di bagian Material sebelum baris Model ID, dan
  drag gizmo memakai probe legacy. Asersi kini membaca fakta
  terstruktur dan kontrak probe Phase 5.

## Yang belum terbukti / sisa pekerjaan

- **P7-5 open.mp**: kompilasi dan runtime belum terbukti, qawno
  tidak ada. Status skipped/prerequisite-missing dipertahankan
  sampai run asli lulus; tidak diunduh tanpa persetujuan Bent.
- **COL4**: nol sampel di 6/6 arsip, tetap unsupported jujur.
  Enam COLL known-corrupt adalah korupsi asli `peds.col`,
  identitasnya kini ditegaskan script.
- **Preview aproksimasi**: flatten multi-geometry berlabel belum
  terbukti; material-text canvas adalah aproksimasi font/wrap,
  hasil game bisa berbeda; slot di luar daftar material model
  tidak diubah preview (ekspor tetap menulisnya apa adanya).
- **Material samp/player**: tanpa getter di include, statusnya
  observasi, bukan lulus baca-balik seperti streamer.
- **Keputusan terbuka**: target player Studio tetap literal
  (bukan variabel `playerid`), eksposur `skipInvisible` di UI,
  camera-collision — tidak diubah diam-diam.
- **Sisa kecil P7-6**: komentar migrasi `0008` yang drift tidak
  diubah (konvensi migrasi lama; usulan teks di laporan P7-6,
  keputusan Bent) dan ekspor resolver yang menimpa file senama
  dilaporkan dengan rekomendasi, kode Rust belum diubah.
- Di luar lingkup yang disengaja: IPL/placement, TXD parent
  penuh, skinned mesh, ekspor selain GLB/Pawn, packaging,
  automasi client GTA.

## Rekomendasi berikutnya

1. Merge `phase7-planning` ke `main` (keputusan Bent sudah
   diambil; laporan ini langkah sebelumnya).
2. P7-5 open.mp begitu qawno/binary tersedia di mesin Bent atau
   Bent menyetujui unduhannya: kompilasi termasuk material +
   runtime terisolasi dengan pagar yang sama.
3. Keputusan player literal vs `playerid` dan `skipInvisible`
   bila Bent ingin bentuk ekspor player berubah; keduanya kecil
   dan tidak menghalangi pemakaian sekarang.
4. Fitur berikutnya di luar Phase 7 menunggu arahan Bent;
   kandidat dari sisa audit hanya dua butir kecil di atas.

## Status branch

`phase7-planning` memuat seluruh Phase 7 (rencana, implementasi
P7-1..P7-4 dan P7-6, perbaikan dari run Windows, dan commit bukti
Bent `7c8e404`, `889044a`, `e4fa773`). Tidak ada dependensi baru
selama Phase 7; `esbuild` hanya dideklarasikan dari versi yang
sudah terkunci.
