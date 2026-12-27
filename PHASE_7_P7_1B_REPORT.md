# PHASE_7_P7_1B_REPORT.md — TXD dan cache GLB mengikuti resolver winner

> Implementasi P7-1b, 27 Desember 2026, branch `phase7-planning`.
> Basis: `PHASE_7_PLAN.md` P7-1b dan `PHASE_6_FINAL_AUDIT.md` risiko
> sedang 3. Angka di laporan ini sintetis/headless (fixture) kecuali
> disebut lain; klaim korpus menunggu validasi Windows Bent.

## Desain

- **Content fallback winner-only.** `find_txd_by_content` sekarang
  satu implementasi bersama (konversi + explorer) yang hanya memindai
  salinan resolver-winner dari tiap nama TXD, urutan tetap terkecil
  dulu lalu nama. Baseline memindai semua baris: di konversi kamus
  arsip yang kalah bisa menang, di explorer offset/size baris loser
  dibaca dari path arsip winner. Tier IDE dan basename tetap memakai
  winner, dan konversi membaca byte dari arsip winner (parameter
  arsip pemanggil tidak lagi otoritatif; baseline membaca
  offset/size winner dari arsip pemanggil).
- **Cache key versi + hash isi.** Kunci baru
  `p7-1b-v1|dff:<entry>|archive:<arsip>|off:<n>|size:<n>|sha:<sha256 DFF>|txd:<entry|->|txdarchive:<arsip|->|txdoff:<n|->|txdsize:<n|->|txdsha:<sha256 TXD|unreadable|->`.
  SHA-256 diimplementasikan lokal (tanpa dependensi baru, terverifikasi
  vektor standar). TXD yang tidak terbaca tercatat `txdsha:unreadable`
  sehingga TXD yang kemudian terbaca menghasilkan kunci lain dan
  konversi ulang. `img_entry_id`/`source_id` baris cache kini diisi
  winner. Tanpa migrasi: skema lama cukup, baris lama tidak diubah.
- **Nama file tidak saling menimpa.** Output
  `<entry>.<32 hex hash kunci>.glb`, bukan lagi `<entry>.glb`.
  Entry senama dari arsip berbeda, winner yang berganti, atau isi
  TXD yang berubah menghasilkan file berbeda; file lama tidak
  ditimpa dan tidak dihapus.
- **Baca cache = winner saat ini.** `read_glb_bytes`,
  `model_details`, badge cache daftar explorer, dan cache-hit
  konversi memilih baris winner saat ini: cocok persis identitas +
  hash isi. Bukan baris terbaru per nama. File cache yang hilang/
  terpotong (ukuran tidak cocok) atau magic bukan `glTF` adalah
  stale, tidak disajikan. Satu pengecualian dinyatakan: bila payload
  sumber winner tidak terbaca saat ini (arsip offline/berpindah) dan
  tepat satu baris berversi cocok dengan identitas winner di
  database, baris itu dipakai dengan peringatan pada jalur konversi;
  bila ambigu (>1 kandidat) hasilnya stale, bukan terbaru-menang.
- **Cache lama jujur.** Baris pra-P7-1b (kunci tak berversi, file
  `<entry>.glb`) dan thumbnail lama tidak pernah dibaca sebagai
  winner: detail model melaporkan `stale_cache`, `read_glb_bytes`
  error menyebut cache basi dan remedy konversi, badge explorer
  mati, dan Settings menampilkan hitungan legacy terpisah
  (`legacyEntries`/`legacyBytes`). Tidak ada penghapusan diam-diam;
  hanya tombol clear-cache eksplisit yang menghapus (dan file yang
  masih dirujuk baris lain dipertahankan).
- **Thumbnail winner.** Kunci `texture_thumb_cache` memuat identitas
  TXD winner + hash isinya; baris lama yatim, tidak dibaca/dihapus.

## Angka sintetis (fixture, bukan korpus)

- `cargo check --tests`: lulus, 1 warning warisan (`tests_glb.rs`).
- `cargo test --lib`: **146 lulus, 0 gagal, 26 ignored** (baseline
  sebelum perubahan 135/0/26; +11 test regresi P7-1b). Linking Linux
  memakai stub kosong di `/tmp/stublibs` + stub `.pc` di `/tmp/stubpc`
  hanya untuk library sistem Tauri/GTK yang tidak ada; hasil
  membuktikan logika Rust + fixture sintetis, bukan Tauri/WebView2
  dan bukan perilaku Windows.
- `npm run build`: lulus, 42 modul, peringatan chunk warisan.
- Test JS: coords 21 + pawn 126 + phase5 41 + hierarchy 45 + runtime
  100 = **333 lulus, 0 gagal**.
- Fixture dua arsip memuat enam nama bentrok persis
  (`barrier.txd`, `changeme.txd`, `kbmiscfrn1.txd`, `lawest1.txd`,
  `coach.dff`, `coach.txd`) dengan byte berbeda; winner dinyatakan
  duluan di `gta.dat` tetapi path-nya sort belakangan dan loser
  diimpor duluan. Terbukti byte winner terbaca di resolver,
  `read_at_entry`, texture browser, thumbnail, detail model, daftar
  explorer, tier IDE/basename/content, konversi GLB (piksel winner,
  geometri winner), dan `read_glb_bytes`. Kasus lain: baris legacy +
  baris loser terbaru diabaikan, flip winner membuat cache lama
  stale lalu konversi ke file baru tanpa menimpa file lama (flip
  balik exact lagi), perubahan isi TXD pada identitas sama
  menginvalidasi lewat hash, fallback identitas unik vs ambigu,
  file cache terpotong stale lalu pulih, cancel tidak pernah
  melaporkan cached, clear mempertahankan file berreferensi ganda.

## Batasan dan yang belum terbukti

- Belum ada bukti korpus Windows. Validasi Bent yang diminta:
  buka Settings (hitungan cache lama pra-P7-1b), konversi ulang
  `coach.dff` dan model yang memakai `barrier.txd`/`changeme.txd`/
  `kbmiscfrn1.txd`/`lawest1.txd`/`coach.txd`, periksa arsip asal di
  provenance detail model sama dengan winner resolver, dan pastikan
  file GLB baru bernama `<entry>.<hash>.glb` di direktori cache
  sementara file `<entry>.glb` lama tetap ada sampai clear eksplisit.
- Lookup exact membaca payload DFF+TXD winner untuk hash bila baris
  berversi ada (tanpa baris berversi tidak ada baca/scan); tier
  content dapat memindai TXD winner seperti konversi, dan
  `model_details` bisa mengulang scan itu untuk provenance TXD.
  Dampak durasi di korpus asli belum diukur.
- Fallback identitas saat sumber offline mempercayai identitas di
  database tanpa verifikasi hash; ambigu selalu stale. Ini pilihan
  ketersediaan yang dinyatakan, bukan bukti byte.
- P7-1c (coverage stale) tidak disentuh item ini.
