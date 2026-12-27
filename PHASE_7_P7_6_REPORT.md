# Phase 7 P7-6 — Pagar, validasi, dan dokumentasi (laporan)

> Status: **implementasi selesai** di branch `phase7-planning`, menunggu
> validasi Windows Bent. Basis: `PHASE_7_PLAN.md` P7-6 dan
> `PHASE_6_FINAL_AUDIT.md` risiko rendah 8–11 (khususnya risiko 10: drift
> dokumentasi). Keadaan yang dirujuk: P7-1 s.d. P7-4 tervalidasi Windows
> (material visual cocok), P7-5 open.mp belum terbukti.

## Dokumentasi (selesai)

### README diperbarui ke keadaan Phase 7 sebenarnya

`README.md` (redesign Bent dipertahankan strukturnya; tidak ada info berguna
yang dihapus, tabel validasi Phase 5 tetap ada sebagai riwayat) tidak lagi
menyatakan keadaan Phase 5. Perubahan isinya:

- **Status**: badge dan catatan pembuka — Phase 1–6 selesai/divalidasi
  Windows/ter-merge; Phase 7 di branch `phase7-planning` belum ter-merge,
  P7-1 s.d. P7-4 tervalidasi Windows, P7-5 belum terbukti, P7-6 berjalan.
  Tabel Project Status dan Roadmap diselaraskan (Phase 6 bukan lagi
  "perencanaan"; sisa roadmap hanya P7-5 bersyarat perkakas dan P7-6).
- **Korektnes indeks P7-1** masuk Features: pasangan status COL
  body-valid/header-saja/malformed (resolved hanya body-valid, angka link
  dilaporkan sebagai pasangan), TXD dan cache GLB mengikuti resolver winner
  (kunci identitas arsip + hash isi, nama file `<entry>.<hash>.glb`, cache
  bukan-winner dilaporkan basi), dan coverage stale per kategori (batch
  subset tidak membersihkan kategori lain, report memfilter kategori).
- **Material lengkap** masuk Features: slot tekstur/warna/alpha dan
  material-text di inspector Studio (slot 0–15, batas 2048 karakter/byte dan
  fontSize 255 ditolak tercatat), preview viewport (tekstur exact-match TXD
  winner, tint, teks canvas, status per slot), dan ekspor
  `Set…Material`/`Set…MaterialText` keempat target dengan handle capture
  hanya untuk objek bermaterial. Hierarchy virtual dan parser `COLL` v1 yang
  sudah ada sejak Phase 6 juga kini dinyatakan (sebelumnya README masih
  menyebut keduanya belum ada).
- **Angka terbukti Windows** di Validation Results, tanpa melebihi bukti:
  DFF missing 1.974 → 73 dan TXD 2.025 → 129 (P6-1); link COL
  0 → 10.662/14.706 hitungan header (P6-2/P6-3) lalu **body-valid
  10.742/16.161 pada keadaan database saat validasi P7-1 itu** — penyebut
  berubah karena IDE opt-in ikut terimpor, dinyatakan tidak dibandingkan
  langsung dengan 14.706, dan header-saja/malformed disebut dilaporkan
  terpisah (angka header-saja final tidak ditulis karena tidak ada di
  laporan repo); enam nama bentrok membaca bytes winner; batch subset tidak
  membersihkan stale; `COLL` 30/36 + 6 known-corrupt, `COL4` 0 di 6/6
  arsip; hierarchy 5.000 objek 248,8 → 1,0 ms / DOM 40.001 → 154; ekspor
  material + material-text **keempat target** terkompilasi pawncc asli;
  runtime streamer/streamer-ex lulus dengan **baca-balik getter material**,
  samp/player observasi tanpa getter; lane visual material dinyatakan cocok.
- **Known Limitations jujur**, menggantikan daftar Phase 5 yang sudah salah
  (287 DFF, link COL 0, `COLL`/`COL4` unsupported, hierarchy belum virtual):
  open.mp/qawno belum terbukti (*prerequisite-missing*, bukan lulus); `COL4`
  tanpa sampel tetap unsupported; 6 `COLL` known-corrupt `peds.col` tetap
  malformed tanpa geometri; preview aproksimasi (slot tak terpetakan
  berlabel dan tidak diterapkan, teks canvas, flatten multi-geometry belum
  terbukti, konflik dedup slot tertinggi berlabel, tekstur preview maks
  1024px/sisi); target player Studio literal (bukan variabel `playerid`);
  material samp/player observasi tanpa getter; sisa 73 DFF/129 TXD dan 86
  duplikat baris identik `default.ide`; keberadaan tekstur di server tidak
  diverifikasi aplikasi.
- Daftar test/validasi dan tabel Documentation dilengkapi
  (`test:material`, `test:material-preview`, `validate:p7-1`,
  `validate:material`, laporan Phase 6 dan P7-1 s.d. P7-4, draf laporan
  ini). `PHASE_6_FINAL_AUDIT.md` sengaja **tidak** ditautkan dari README
  karena file itu belum ter-commit di branch ini.

### Komentar migrasi `0008`: diperiksa, file TIDAK diubah

Drift-nya nyata: komentar `src-tauri/migrations/0008_phase6_col_index.sql`
masih menyatakan baris `COLL`/`COL4` berstatus `"unsupported: ..."` dan
`body_status` hanya `header-indexed`/`unsupported`. Sejak P6-7 `COLL`
diindeks dan body-nya terparse, dan sejak P7-1a nilai `body_status` adalah
`ok` (body-valid), `malformed: …`, `unsupported: COL4`, dengan baris lama
pra-P7-1a tetap `header-indexed` sampai rescan/backfill.

Runner diperiksa dulu (`src-tauri/src/db/migrations.rs`, fungsi `apply`):
migrasi dilewati semata berdasarkan `PRAGMA user_version`
(`version <= applied` → skip), dijalankan per migrasi dalam satu transaksi,
dan **tidak ada checksum/hash isi migrasi** yang disimpan atau diverifikasi.
Jadi secara teknis mengubah komentar saja tidak akan memengaruhi database
Bent yang sudah terapply (migrasi 8 tidak pernah dijalankan ulang) maupun
skema database baru (komentar tidak mengubah SQL).

Keputusan: **file migrasi tetap tidak diubah** pada pekerjaan dokumentasi
ini. Alasannya konvensi proyek yang dinyatakan sendiri di README ("migrasi
lama tidak pernah diubah") dan pagar Bent menjaga migrasi/DB; meluruskan
komentar file yang sudah terapply adalah keputusan Bent, bukan pekerja
dokumentasi. Drift-nya dicatat di sini sebagai gantinya. Bila Bent
menyetujui koreksi komentar-saja, teks pengganti yang diusulkan untuk blok
`body_status` di `0008`:

```sql
-- body_status is honest about what was checked. As written by P6-2 it was
-- "header-indexed" (header walked, body NOT decoded) or "unsupported: ..."
-- for COLL/COL4. Since P6-7 COLL bodies are parsed, and since P7-1a the
-- indexer validates every body: "ok" = body-valid, "malformed: ..." =
-- corrupt header/body (incl. the 6 known-corrupt peds.col COLL entries),
-- "unsupported: COL4" = header-only, and pre-P7-1a rows stay
-- "header-indexed" until a rescan/backfill rewrites them.
```

### `esbuild` dideklarasikan (tanpa unduhan baru)

Pemeriksaan: `esbuild` diimpor langsung oleh tujuh script test/bench
(`test-coords`, `test-pawn`, `test-phase5`, `test-hierarchy`,
`bench-hierarchy`, `test-material`, `test-material-preview`) tetapi tidak
terdeklarasi di `package.json`; ia hanya ada sebagai dependensi transitif
vite (`^0.25.0`) dan sudah terkunci di `package-lock.json` sebagai
`node_modules/esbuild` versi **0.25.12** (`dev: true`, lengkap dengan paket
platform `@esbuild/*`).

Perubahan: `"esbuild": "^0.25.0"` ditambahkan ke `devDependencies`
`package.json` (rentang sama dengan yang diminta vite, terpenuhi oleh
0.25.12 yang sudah terkunci), dan entri root `packages[""].devDependencies`
di `package-lock.json` disamakan persis agar `npm ci` tetap sinkron.
**Tidak ada `npm install` dan tidak ada unduhan**: tidak ada versi baru,
tidak ada entri paket baru di lockfile. Verifikasi yang dijalankan:
perbandingan JSON `package.json` vs entri root lockfile (dependencies dan
devDependencies identik) dan `npm run test:coords` lulus 21/21 memakai
impor esbuild yang sudah terpasang. `npm ci` penuh tidak dijalankan di sini
(itu menginstal ulang); bila Bent menjalankan `npm ci` di Windows, hasilnya
diharapkan sama seperti sebelumnya karena himpunan paket terkunci tidak
berubah.

### Ekspor resolver menimpa file senama: dilaporkan saja, kode Rust tidak diubah

Temuan audit risiko 10 masih berlaku apa adanya di
`src-tauri/src/commands.rs`: `export_resolver_report` selalu menulis ke
nama tetap `Documents/GTA SA-MP Object Explorer/exports/resolver-report.json`
dengan `std::fs::write`, yang menimpa file senama yang sudah ada **tanpa
konfirmasi, tanpa stempel waktu, dan tanpa pemberitahuan** bahwa laporan
sebelumnya tertimpa. (Mekanisme yang sama dipakai `export_pawn_file` untuk
file `.pwn`, tetapi di sana namanya berasal dari pengguna; yang disorot
audit adalah nama tetap resolver.)

Ini di luar bagian dokumentasi, jadi **tidak ada kode Rust yang diubah**
pada pekerjaan ini. Rekomendasi untuk pekerja pagar/pawn atau tindak lanjut
atas keputusan Bent: beri nama unik berstempel waktu
(`resolver-report-<timestamp>.json`), atau kembalikan status "file sudah
ada" agar UI meminta konfirmasi sebelum menimpa; sertakan regression test
untuk perilaku yang dipilih. Sampai itu dikerjakan, pengguna yang ingin
menyimpan laporan resolver lama perlu memindahkan/mengganti nama file itu
sendiri sebelum ekspor berikutnya.

## Pagar/guard dan temp (selesai)

- Helper bersama `scripts/lib-guard.mjs`: kanonikalisasi leksikal
  (separator/case, `.`/`..` dilipat, prefix `\?\`/UNC/drive-relative,
  titik/spasi akhir segmen Windows), hanya segmen persis `SERVER_SAMP_CEF`
  ditolak (`SERVER_SAMP_CEF_BACKUP` diterima), realpath ancestor terdekat
  sehingga junction/symlink ke produksi ditolak termasuk ekor belum-ada,
  pesan menyebut path kanonik. Exit 2 sebelum CDP/stat/baca/spawn.
- Diterapkan ke semua script berflag/env path: validate-pawn-compile
  (pawncc/include/qawno tidak dieksekusi/dibaca dari produksi, termasuk
  kandidat turunan dan mode structural), validate-runtime, validate-material,
  validate-p7-1, validate-cancel-safety (guard lama exit 1 kini exit 2),
  empat report script, validate-coll-col4, validate-col, col-research,
  validate-viewer.
- Temp validate-runtime dan validate-material kini `mkdtempSync` acak;
  penghapusan hanya direktori buatan proses sendiri (registry kepemilikan +
  parent tmpdir + prefix + lstat bukan symlink), selain itu throw. Tidak ada
  lagi nama tetap `gtoe-runtime-<pid>`.
- Known-corrupt: klasifikasi menuntut sumber persis `models/coll/peds.col`;
  identitas terbukti ditegaskan (1 file, 21.477 byte, 30 entry, tepat 6
  identitas cop/playert/mwat/male01/fatmale02/b_wom1 masing-masing 1);
  duplikat/ekstra/file beda gagal exit 1 dengan laporan tetap ditulis.
- Batasan: ADS NTFS tidak tertutup; ejaan Windows dari POSIX hanya leksikal.

## Pawn input ekstrem dan hierarchy (selesai)

- Float: batas representasi Pawn Float 32-bit (`3.4028234663852886e38`);
  `1e308` tidak lagi `Infinity.000` — per-objek dilewati dengan alasan
  tercatat, parameter global ditolak, formatter throw. Nilai besar terwakili
  (mis. `1e30`) tetap diekspor + warning; tidak ada batas API karangan.
- Integer cell 32-bit −2147483648..2147483647: parameter global di luar cell
  ditolak, modelId di luar cell dilewati tercatat, tepat di batas verbatim.
  ModelId besar dalam cell tetap diekspor (batas API belum terverifikasi);
  modelId negatif/0 dan drawdistance negatif perilaku existing kini ter-cover.
- Stream/draw distance ter-rounding ke `0.000` diperingatkan khusus, tidak
  lagi diklaim static; 0 eksak tetap warning belum-terverifikasi.
- Header per target: samp/player menyatakan `<a_samp>` SA-MP dan open.mp
  harus mengganti include (belum terverifikasi, tidak diklaim);
  player-variabel → OnPlayerConnect, bukan OnGameModeInit. Baris panggilan
  objek normal byte-identik empat target; header streamer tidak berubah.
- Hierarchy: asersi validate-studio menjadi kontrak window eksak;
  validate-hierarchy memeriksa visual partial sync item non-rendered
  (transform/undo/redo/delete) lewat readBack + stats; matriks slot instanced
  dibuktikan test-hierarchy headless.

## Validasi Windows — menunggu Bent

Perintah verbatim ada di laporan akhir ke Bent: test guard, pawn-compile,
runtime terisolasi, coll-col4, hierarchy/studio. Hasil dicatat di sini
setelah run.

## Status P7-6

Implementasi guard, temp, Pawn ekstrem, hierarchy, dan dokumentasi selesai
dengan regression test; P7-6 ditutup setelah validasi Windows Bent lulus.
Sisa terbuka yang dinyatakan: komentar migrasi 0008 (keputusan Bent) dan
ekspor resolver menimpa file senama (rekomendasi di atas).
