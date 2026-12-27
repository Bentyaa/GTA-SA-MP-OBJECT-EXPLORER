# PHASE 9 — Mapping Studio Advanced

Status: **selesai, tervalidasi Windows, merge ke `main` menyusul.**
Urutan Bent: P9-1 → P9-2 → P9-3 → P9-4 → P9-5 → P9-6 → P9-8 → P9-9;
**P9-7 (thumbnail library + koleksi) dilewati** atas keputusan Bent.
Fokus Phase 9 bukan lagi fondasi, melainkan kemampuan editor mapping
mendekati workflow FiveM, di atas fondasi Phase 5–8 yang sudah
ter-merge ke `main` (Phase 8: `5be9593`). Rencana dan audit gap ada di
[`PHASE_9_PLAN.md`](PHASE_9_PLAN.md).

## Hasil per item

| Item | Hasil | Validasi Windows |
|---|---|---|
| P9-1 Hierarchy Safety | Lock objek/grup (tidak bisa dipilih/diubah/diduplikat/dihapus lewat jalur mana pun, tetap terekspor) + pencarian/filter hierarchy (nama/model/grup/Model ID persis, visible saja, locked saja). Migrasi aditif 0014. | 25 cek, 0 gagal, exit 0; 5.000 objek filter 9,8 ms, render 3,1 ms, DOM 173; Rust 167 passed |
| P9-2 Advanced Transform | Inspector multi-select (nilai sama tampil, campuran “—”, hanya field diubah yang diterapkan, mode relatif Δ), nudge keyboard langkah snap (Shift ×10, Alt ×0,1), reset posisi/rotasi/skala, uniform-scale lock, peringatan skala tidak terekspor. Satu undo per batch. | 22 cek, 0 gagal, exit 0; batch 100 objek 10,7 ms satu undo |
| P9-3 Arrangement Tools | Align per sumbu (min/tengah/max, pivot bukan bbox), distribute merata, mirror bidang centroid (R′ = F·R·F, tanda skala dibalik), array linear (maks 2.000 salinan, ditolak utuh). Locked tidak berubah dan tidak jadi acuan. | 20 cek, 0 gagal, exit 0 |
| P9-4 Advanced Groups | Rename grup (tanpa penggabungan diam-diam), collapse/expand (state tampilan), aksi per grup (pilih/visibility/duplicate/ungroup/delete/lock), drag reorder objek dan blok grup di hierarchy virtual. Satu undo per operasi. | 34 cek, 0 gagal, exit 0; collapse 5.000 objek render 7,5 ms, DOM 12 |
| P9-5 Placement Tools | Click-to-place dari library dengan ghost preview di permukaan objek/grid, place mode berulang (satu undo per penempatan), R/Shift+R rotasi 15°, snap x/y tanpa mengubah z permukaan, drag library→viewport, replace model mempertahankan transform (slot material tak valid dibuang dan dilaporkan). | 27 cek, 0 gagal, exit 0; titik letak persis raycast piksel |
| P9-6 Environment | Bookmark kamera per scene, jump-to-coordinate, grid mengikuti target kamera ter-snap ke kelipatan dunia, autosave draft terpisah yang tidak pernah menimpa simpan manual + modal recovery Pulihkan/Buang/Nanti. Migrasi aditif 0015. | 21 cek, 0 gagal, exit 0; Rust 172 passed |
| P9-8 Pawn Import | Parser CreateObject/CreatePlayerObject/CreateDynamicObject/Ex + material terhubung handle, hanya literal (variabel/ekspresi dilewati beralasan), baris tak dikenal dilaporkan bernomor baris, model tidak dikenal tetap diimpor berlabel, dialog tempel/file dengan pratinjau, satu undo per import. | 18 cek, 0 gagal, exit 0; round-trip ekspor→import→ekspor baris panggilan identik |
| P9-9 Scene Validation | Pemeriksaan sebelum ekspor (model tidak dikenal/invalid, koordinat luar batas, material invalid/slot melebihi model, duplikat persis, tak terlihat/terkunci, batas MAX_OBJECTS 1000 target samp/player) dengan temuan bisa diklik menuju objek; tidak pernah memblokir ekspor. `skipInvisible` kini checkbox UI. | 16 cek, 0 gagal, exit 0 |

Rincian tiap item: [`PHASE_9_P9_1_REPORT.md`](PHASE_9_P9_1_REPORT.md),
[`PHASE_9_P9_2_REPORT.md`](PHASE_9_P9_2_REPORT.md),
[`PHASE_9_P9_3_REPORT.md`](PHASE_9_P9_3_REPORT.md),
[`PHASE_9_P9_4_REPORT.md`](PHASE_9_P9_4_REPORT.md),
[`PHASE_9_P9_5_REPORT.md`](PHASE_9_P9_5_REPORT.md),
[`PHASE_9_P9_6_REPORT.md`](PHASE_9_P9_6_REPORT.md),
[`PHASE_9_P9_8_REPORT.md`](PHASE_9_P9_8_REPORT.md),
[`PHASE_9_P9_9_REPORT.md`](PHASE_9_P9_9_REPORT.md).

## Angka akhir

- Seluruh test JS headless **1.191 passed, 0 failed**; build lulus.
  Angka headless Linux adalah bukti logika, bukan bukti Windows —
  bukti Windows adalah script validasi per item di atas, semuanya
  exit 0 di mesin Bent dengan scene sekali pakai.
- Rust Windows `cargo test --lib`: **172 passed, 0 failed, 26 ignored**
  (satu peringatan unused import lama di `tests_glb.rs`, tidak
  memblokir).
- Migrasi aditif baru: **0014** (lock objek) dan **0015** (bookmark +
  draft). Scene lama terbuka utuh. Tanpa dependensi baru, tanpa
  CDN/API eksternal, aset GTA tidak diubah, `D:\SERVER_SAMP_CEF`
  tidak disentuh.
- Beberapa run validasi pertama gagal karena bug script validasi
  (bukan produk) — asersi id bookmark, sisa bookmark antar-run,
  grup satu anggota, tunggu tetap dialog, koordinat drag subpiksel —
  semuanya didiagnosis, diperbaiki tanpa melonggarkan asersi, dan
  dicatat di laporan item masing-masing.

## Belum terbukti / batas jujur

- **open.mp belum terbukti** — qawno/include/server belum tersedia;
  statusnya prerequisite-missing, bukan lulus. Bukan bagian Phase 9.
- **COL4 belum didukung** — nol sampel nyata di arsip ter-scan;
  tetap dilaporkan eksplisit unsupported. Bukan bagian Phase 9.
- **Recovery setelah tutup paksa nyata** belum diuji: draft,
  penawaran recovery, dan simpan manual terbukti lewat script
  validasi, tetapi menutup paksa aplikasi di tengah edit lalu
  membuka lagi belum dilakukan Bent.
- **Import file mapping nyata Bent** belum diuji: parser terbukti
  pada fixture, ekspor aplikasi sendiri (round-trip identik), dan
  teks berantakan buatan script; file gamemode/mapping asli dengan
  variasi formatnya belum pernah diimpor.
- Mirror: skala hanya preview dan tidak diekspor ke Pawn, jadi
  kiralitas cermin tidak tereproduksi di game dari rotasi ekspor saja.
- Align berdasarkan pivot, bukan bounding box. Snap penempatan hanya
  ke grid dan permukaan objek scene, bukan tanah GTA asli.
- Keputusan lama yang masih terbuka: player literal vs `playerid`,
  nested group. `skipInvisible` selesai di P9-9.
- P9-7 thumbnail/koleksi dilewati keputusan Bent, bukan dikerjakan
  diam-diam.

## Rekomendasi berikutnya

Merge `phase9` ke `main` setelah Bent menyetujui, lalu validasi
singkat di `main`. Pekerjaan berikutnya yang bersyarat tetap sama:
open.mp menunggu perkakas, COL4 menunggu sampel nyata. Di luar itu,
kandidat alami berikutnya adalah uji import file mapping nyata Bent
dan uji recovery tutup paksa, karena keduanya menutup batas jujur
di atas tanpa fitur baru.
