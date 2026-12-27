# PHASE_8_REPORT.md — Laporan hasil Phase 8

Phase 8 berangkat dari audit pasca-merge Phase 7. Item yang disetujui
Bent selesai dan tervalidasi di Windows; merge Phase 8 ke `main`
menyusul setelah laporan ini ditinjau. Item yang prasyaratnya belum ada
tetap dinyatakan belum terbukti, bukan dianggap selesai.

## Ringkasan

Audit awal menemukan satu risiko P0: ekspor `.pwn` dan
`resolver-report.json` dapat menimpa file senama secara senyap. Regresi
headless saat audit hijau (**790 cek JS lulus, 0 gagal**, build lulus),
tetapi backend Rust belum dapat diverifikasi ulang di Linux dan README
masih memuat status Phase 7 yang usang. Phase 8 menutup temuan tersebut,
memperbarui dokumentasi, mengukur ulang performa di Windows, dan
memvalidasi preview material model multi-geometry nyata.

## Hasil per item

### P0-1 — Perlindungan overwrite ekspor

Ekspor `.pwn` Studio dan `resolver-report.json` kini langsung tertulis
bila file tujuan belum ada. Bila sudah ada, pengguna memilih **Timpa**,
**Simpan dengan nama baru**, atau **Batal**; tidak ada nama berstempel
waktu sebagai perilaku default. Penulisan biasa memakai `create_new`
atomik. Timpa hanya berjalan setelah konfirmasi eksplisit dan bila
fingerprint file masih sama dengan yang ditampilkan dialog. Batal tidak
mengubah file lama maupun file lain. Sanitasi nama, batas 8 MB, dan
guard path dipertahankan.

Validasi Windows otomatis menggerakkan dialog sebenarnya dan memeriksa
isi file di disk: **12 cek, 0 gagal, exit 0**. Rincian:
[`PHASE_8_P0_1_REPORT.md`](PHASE_8_P0_1_REPORT.md).

### P1-2 — README

README diselaraskan dengan keadaan Phase 7 yang sudah ter-merge dan
hasil Phase 8: status proyek, fitur perlindungan overwrite, hasil
validasi, Known Limitations, roadmap, dan tautan laporan. Batasan yang
belum terbukti tetap ditulis apa adanya.

### P1-1 — Verifikasi backend Rust berulang

`npm run test:rust-linux` membangun stub pkg-config dan shared library
untuk pustaka sistem Tauri dari nol di direktori sementara, lalu
menjalankan `cargo test --lib` tanpa unduhan dan tanpa mengubah
perilaku aplikasi. Hasil Linux dari keadaan bersih: **165 passed,
0 failed, 26 ignored**. Itu bukti test unit dengan linking stub, bukan
bukti GUI/WebView2/GTK berjalan.

Bukti utama di Windows Bent juga **165 passed, 0 failed, 26 ignored**.
Satu warning import tak terpakai tercatat dan tidak menghalangi hasil.
Rincian: [`PHASE_8_P1_1_REPORT.md`](PHASE_8_P1_1_REPORT.md).

### P1-3 — Benchmark Windows pasca-merge

Satu perintah `npm run benchmark:windows` mengukur scene 500, 1.000,
dan 5.000 objek di WebView2 nyata: hierarchy, DOM, selection,
undo/redo, render viewport, draw calls, fps, dan heap, lalu
membandingkannya dengan baseline repository.

Run Windows lulus **exit 0**. Pada 5.000 objek: hierarchy **2,0 ms**,
DOM **154 elemen**, draw calls **13**, dan **28 fps**. DOM dan draw
calls tetap sama seperti baseline; selisih milidetik kecil pada metrik
waktu tidak menunjukkan regresi struktural. Rincian:
[`PHASE_8_P1_3_REPORT.md`](PHASE_8_P1_3_REPORT.md).

### P2-2 — Material multi-geometry

Fixture DFF multi-geometry sintetis mengunci provenance konverter dan
urutan slot flatten, termasuk nama tekstur yang sama di geometry
berbeda dan duplikat material dalam satu geometry. Setelah fixture itu
ditambahkan, test Rust Linux menjadi **166 passed, 0 failed,
26 ignored** dengan linking stub; test material-preview **79 lulus**.

Validasi Windows memilih model nyata `a51_radar_scan.dff`
(Model ID 16782, 2 geometry, 3 material). Preview flatten lulus, lalu
lane visual in-game model yang sama dinyatakan **cocok dengan preview**
oleh Bent. Bukti ini menutup kasus model tersebut; ia bukan klaim bahwa
setiap model multi-geometry pasti berperilaku sama. Rincian:
[`PHASE_8_P2_2_REPORT.md`](PHASE_8_P2_2_REPORT.md).

## Belum terbukti / ditunda

- **P2-1 open.mp:** compile qawno dan runtime open.mp belum dijalankan
  karena qawno, include, dan server open.mp belum tersedia. Statusnya
  tetap *prerequisite-missing* / belum terbukti; target `CreateObject`
  yang sama dengan SA-MP bukan bukti open.mp.
- **P2-3 COL4:** belum didukung karena tidak ada sampel COL4 nyata;
  hasil pencarian sebelumnya 0 entry di 6/6 arsip ter-scan. Parser tidak
  dibuat tanpa sampel, dan statusnya tetap *unsupported* eksplisit.
- **P3 ditunda:** folder tujuan ekspor pilihan pengguna (P3-1),
  code-splitting chunk JS (P3-2), dan keputusan lama yang perlu ditinjau
  satu per satu (P3-3), termasuk player literal vs `playerid`,
  eksposur `skipInvisible`, dan komentar migrasi 0008.
- Preview material tetap aproksimasi pada aspek lain, terutama
  material-text canvas dan slot di luar daftar material model. Getter
  readback material baru terbukti untuk streamer/streamer-ex;
  samp/player tetap observasi runtime.

## Rekomendasi

1. Tinjau laporan ini, lalu merge branch `phase8` ke `main`.
2. Kerjakan open.mp hanya setelah Bent menyediakan qawno/include/server
   atau menyetujui unduhan perkakasnya; validasi compile dan runtime
   terisolasi sebelum statusnya diubah.
3. Kerjakan COL4 hanya bila sampel nyata ditemukan, dengan validasi
   tiling pada korpus sampel.
4. Putuskan item P3 satu per satu berdasarkan kebutuhan penggunaan,
   bukan sebagai paket otomatis.
