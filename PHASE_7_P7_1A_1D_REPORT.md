# PHASE_7_P7_1A_1D_REPORT.md — Status COL + ketahanan parse arsip

> Implementasi P7-1a + P7-1d, 27 Desember 2026, branch `phase7-planning`.
> Basis: `PHASE_7_PLAN.md` P7-1 dan `PHASE_6_FINAL_AUDIT.md` risiko
> sedang 2 & 7. Angka di laporan ini sintetis/headless (fixture) kecuali
> baseline Phase 6; klaim korpus menunggu validasi Windows Bent.

## Desain

### P7-1a — body-valid / header-saja / malformed

- Pengindeksan (`header_index`/`header_index_detailed`) sekarang
  memvalidasi body setiap model dengan parser penuh; geometri dibuang,
  statusnya disimpan di `col_models.body_status`: `ok` = body-valid,
  `malformed: …` = header/body korup (termasuk 6 COLL known-corrupt
  `peds.col` dan header COL2/COL3 korup), `unsupported: COL4` =
  header-saja. Baris lama pra-P7-1a tetap `header-indexed`
  (header-saja, body belum divalidasi) sampai rescan/backfill
  menulis ulang — migrasi tidak mem-backfill diam-diam.
- Resolved hanya dihitung dari body-valid, di semua jalur: relasi
  `model_assets` (impor IDE + relink), ringkasan impor IDE
  (`colLinked` vs `colHeaderOnly`/`colMalformed`), `model_details`
  (`colAvailable` hanya body-valid), dan ringkasan live resolver.
  Keadaan lain berstatus `header-only:<tier>`, `malformed:<tier>`, atau
  `unsupported:<tier>` dengan provenance jelas; nama-dulu P6-3 tetap:
  match malformed/header-saja tidak dilewati demi match ID. Di antara
  duplikat senama, body-valid menang atas header-saja, header-saja atas
  malformed; yang kalah tetap bernama di provenance.
- Sibling persis `<model>.col` tanpa baris indeks diklasifikasi dari
  status entry tercatat (migrasi aditif `0010`, tabel
  `col_entry_status`: ok/partial/malformed/unreadable + detail +
  hitungan per state, termasuk entry nol-model): kosong/nol/korup/
  melebihi batas → `malformed:sibling-entry`; belum terindeks/tidak
  terbaca → `header-only:sibling-entry`. Keduanya tidak resolved
  (klaim `sibling-entry` resolved Phase 5/6 pensiun).
- Angka link dilaporkan sebagai pasangan (body-valid, header-saja)
  + malformed terhadap baseline Phase 6 **10.662** (hitungan header di
  instalasi Bent), di ringkasan relink, laporan link COL, ringkasan
  live resolver, panel Indeks COL UI, dan script
  `col-index-report.mjs`/`resolver-report.mjs`. Selisih pasangan
  terhadap baseline menunjukkan link yang masih berheader terbaca;
  selisih body-valid menunjukkan yang benar-benar ter-decode.
  Populasi indeks per state (body-valid + header-saja + malformed =
  total model terindeks) dan status entry juga dilaporkan per arsip.

### P7-1d — ketahanan parse arsip

- Satu header COL2/COL3 korup (bounding non-finite, radius tidak
  valid, ukuran deklarasi di bawah header, melebihi batas, atau
  melewati buffer) menjadi model `malformed: …` per-model seperti
  COLL; arsip tidak gagal seluruhnya dan tetangga yang valid tetap
  terparse/terindeks. Walk hanya berhenti di titik yang memang tidak
  bisa dilanjutkan tanpa mengarang byte, selalu dengan warning
  tercatat (resync, entry terpotong, sisa terpotong, magic tak dikenal,
  payload kosong/semua nol).
- Batas ukuran tunggal **64 MiB**, dinyatakan sekali di
  `col::MAX_ENTRY_BYTES` dan dipakai parser per model, indeks per
  entry `.col` (`MAX_COL_ENTRY_BYTES`), pembaca payload entry
  (`convert::MAX_PAYLOAD`, sebelumnya 32 MiB), dan script validasi
  (`validate-coll-col4.mjs`). Sebelumnya 16/64/32/64 MiB: entry bisa
  terindeks resolved tetapi gagal dibuka.
- Backfill memproses per entry: satu payload (≤64 MiB) di memori pada
  satu waktu di dalam satu transaksi, bukan payload semua entry satu
  arsip sekaligus. Kegagalan baca per entry mempertahankan baris
  indeks + status lama entry itu dan dilaporkan; kegagalan database
  me-rollback seluruh backfill.

## Angka sintetis (fixture, bukan korpus)

- `cargo check --tests`: lulus, 1 warning warisan (`tests_glb.rs`).
- `cargo test --lib`: **135 lulus, 0 gagal, 26 ignored** (baseline
  sebelum perubahan 125/0/26; +10 test regresi P7-1a/1d dan migrasi).
  Linking Linux memakai stub kosong di `/tmp/stublibs` + stub `.pc` di
  `/tmp/stubpc` hanya untuk library sistem Tauri/GTK yang tidak ada;
  hasil membuktikan logika Rust + fixture sintetis, bukan
  Tauri/WebView2 dan bukan perilaku Windows.
- `npm run build`: lulus, 42 modul, peringatan chunk warisan.
- Test JS: coords 21 + pawn 126 + phase5 41 + hierarchy 45 + runtime
  100 = **333 lulus, 0 gagal**.
- Fixture kunci: arsip campuran 4 model (2 body-valid, 1 COLL
  known-corrupt-style, 1 header COL3 NaN) → indeks (2, 0, 2), link
  (2, 0) + malformed 2, status entry `partial`; baris legacy
  `header-indexed` → header-saja belum resolved, sesudah backfill +
  relink body-valid resolved; sibling nol → malformed, belum
  terindeks → header-saja, 0 byte → malformed; entry backfill
  >64 MiB gagal tercatat dan indeks lama utuh.

## Batasan dan yang belum terbukti

- Belum ada bukti korpus Windows: pasangan (body-valid, header-saja)
  + malformed terhadap 10.662 di instalasi Bent, termasuk apakah 6
  COLL known-corrupt ter-link ke definisi IDE mana pun, menunggu
  `node scripts/col-index-report.mjs` (backfill + relink) dan
  `node scripts/resolver-report.mjs` dijalankan Bent. Sesudah upgrade,
  angka resolved tersimpan masih klaim lama sampai backfill + relink
  (atau re-impor IDE) dijalankan; pasangan live di laporan/panel
  sudah jujur sebelum itu.
- Validasi body saat pengindeksan menambah kerja scan/backfill
  (geometri per model dialokasi lalu dibuang, dibatasi cap
  vertex/face/sphere/box yang sudah ada); dampak durasi di korpus
  asli belum diukur.
- COL4 tetap unsupported/header-saja tanpa sampel; batas 64 MiB
  adalah batas payload entry dan deklarasi per model, bukan jaminan
  payload viewer (cap face IPC tetap berlaku terpisah).
- P7-1b (TXD/GLB winner) dan P7-1c (coverage stale) tidak disentuh
  item ini.
