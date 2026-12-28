# Phase 10 Stage 9 — P10-13 Housekeeping + Folder Ekspor Pilihan

Status: implementasi + test headless selesai di workspace. Validasi
Windows/WebView2 **pending Bent** — angka di bawah adalah headless
Linux (JS) dan Rust stub-linking, bukan bukti Windows. Tanpa
dependensi baru, tanpa commit/push/merge. Ini stage terakhir Phase 10;
P10-9 tetap dilewati sesuai keputusan Bent.

## Yang dibuat

### Folder ekspor pilihan pengguna

- **Dialog Export Pawn** (`src/views/studio.ts`): baris **Folder
  ekspor** menampilkan folder efektif, input path absolut, tombol
  **Pakai folder ini** dan **Folder default**, plus status jujur
  (pilihan pengguna persisten / default Documents / folder pilihan
  bermasalah). Mengetik folder lain lalu menekan **Export .pwn**
  menerapkannya dulu; penolakan menghentikan ekspor — tidak ada
  penulisan diam-diam ke folder lama/default. Tanpa plugin dialog
  baru (tidak ada dependensi baru): path diketik/ditempel, tanda
  kutip di sekelilingnya dibersihkan.
- **Backend** (`src-tauri/src/commands.rs`): perintah
  `export_folder_get/set/reset`. Set memvalidasi path absolut,
  membuat folder bila belum ada, membuktikan bisa ditulis dengan
  file probe yang dihapus lagi, lalu menyimpan path kanonik.
  Pengaturan persisten di tabel baru `app_settings` (migrasi aditif
  **0020**, kunci `export_folder`); tanpa baris = default
  `Documents/GTA SA-MP Object Explorer/exports`, dan **Folder
  default** menghapus baris itu. Ekspor Pawn **dan** laporan
  resolver memakai folder efektif yang sama.
- **Guard diperkuat, tidak dilonggarkan**: segmen `SERVER_SAMP_CEF`
  ditolak di ejaan apa pun (huruf besar/kecil, pemisah `/` atau `\`,
  titik/spasi akhir yang dibuang Windows, UNC). Folder dinilai juga
  sesudah kanonikalisasi ancestor terdekat yang ada, jadi
  **symlink/junction** ke pohon produksi ditolak walau namanya polos
  — saat set **dan** ulang saat menulis (tautan yang ditukar sesudah
  folder dipilih tetap tertolak, tidak ada file yang mendarat).
  Path relatif, kosong, berkarakter kontrol, menunjuk file, atau
  tidak bisa dibuat/ditulis = error jujur; pengaturan lama tidak
  berubah oleh penolakan, dan folder tersimpan yang kemudian rusak
  membuat ekspor gagal jujur, bukan diam-diam pindah ke default.
- **Proteksi timpa + fingerprint P10-4/P0-1 utuh** di folder mana
  pun: konflik → Timpa/Simpan dengan nama baru/Batal, Batal tidak
  mengubah apa pun dan tidak mencatat riwayat; preset per scene dan
  riwayat mencatat path folder pilihan apa adanya.
- Modul murni `src/lib/export-folder.ts` (normalisasi, cek awal,
  kesamaan folder) hanya untuk umpan balik instan; backend adalah
  otoritas akhir.

### Housekeeping

- **Code-splitting**: tiap view dimuat malas per rute
  (`src/main.ts`, cache renderer, token anti-balapan navigasi,
  kegagalan muat chunk ditampilkan dengan tombol Coba lagi), dan
  `vite.config.ts` memisah chunk vendor `three-core`,
  `three-examples`, `tauri-api`. Batas warning **tidak** dinaikkan.
  Angka chunk di bawah.
- **Komentar migrasi 0008** diluruskan (teks usulan laporan P7-6).
  Mekanisme migrasi diperiksa dulu: runner rusqlite melewati versi
  terpasang semata lewat `PRAGMA user_version`, **tanpa checksum**
  isi migrasi, jadi perubahan komentar-saja tidak bisa memicu
  mismatch di database Bent dan SQL-nya tidak berubah satu huruf
  pun (diff hanya baris komentar). Konvensi README diperbarui
  menyebut pengecualian komentar-saja ini.
- **Warning unused import `tests_glb.rs`** dihapus: yang tak
  terpakai adalah `Ordering`, bukan `std::io::Write` (dipakai
  `writeln!` ke File — percobaan pertama menghapusnya gagal
  kompilasi dan dikembalikan). Kompilasi test Rust sekarang tanpa
  baris `warning:` sama sekali.

## Bukti byte-identik ekspor

Isi/format Pawn tidak disentuh (`src/studio/pawn.ts` tidak diubah
stage ini). Metode jujur dua lapis:

1. **Golden hash pra-perubahan**: sebelum perubahan Stage 9 apa pun,
   ekspor scene tetap (1 objek + 1 RemoveBuilding, playerId 7) untuk
   target streamer/player/samp di-hash SHA-256 dari working tree
   saat itu (`d63c4c52…`, `9347a619…`, `3bda20c1…`). Test baru
   `test:export-folder` membangkitkan ekspor yang sama sesudah
   perubahan dan menuntut hash persis sama untuk ketiganya —
   termasuk `CreatePlayerObject(7, 325, …)` literal yang tetap.
2. **Backend dua folder**: test Rust menulis konten yang sama
   (CRLF + non-ASCII) ke dua folder berbeda dan menuntut byte file
   identik dan persis sama dengan input.

Perbandingan byte folder pilihan vs default di aplikasi nyata ada di
script validasi Windows (pending).

## Angka chunk (build produksi, sebelum → sesudah)

| Chunk | Sebelum | Sesudah |
|---|---|---|
| `index` (muat awal) | 1.073.249 B | **22.812 B** |
| Chunk terbesar | 1.073.249 B (index) | 602.511 B (`three-core`) |
| `studio` | (di dalam index) | 234.821 B |
| `three-examples` | (di dalam index) | 89.872 B |
| `viewer` | (di dalam index) | 35.141 B |
| `dashboard` | (di dalam index) | 2.831 B |

Jujur: warning chunk >500 kB **menurun drastis tapi belum hilang** —
satu chunk vendor `three-core` 602.511 B masih di atas 500 kB
(three.js inti satu modul; memecahnya per subdirektori `three/src`
dicoba dan menghasilkan circular-chunk warning + risiko urutan
inisialisasi, jadi ditolak). Kriteria rencana "tanpa warning lama"
dengan demikian **belum terpenuhi penuh** untuk chunk vendor itu;
muat awal aplikasi turun dari 1.073.249 B ke 22.812 B dan three.js
hanya dimuat saat masuk viewer/studio.

## File dibuat/diubah

- Baru: `src/lib/export-folder.ts`,
  `src-tauri/migrations/0020_app_settings.sql`,
  `scripts/test-export-folder.mjs`,
  `scripts/validate-export-folder.mjs`, laporan ini.
- Diubah: `src/views/studio.ts` (baris folder dialog + hook
  `exportFolder/setExportFolder/resetExportFolder`),
  `src/lib/scenes.ts` + `src/lib/export-file.ts` (wrapper + tipe),
  `src/main.ts` (lazy view), `vite.config.ts` (manualChunks),
  `src/styles/theme.css`, `src-tauri/src/commands.rs` (validasi/
  guard/pengaturan/perintah), `src-tauri/src/lib.rs` (registrasi),
  `src-tauri/src/db/migrations.rs` (0020, LATEST 20),
  `src-tauri/migrations/0008_phase6_col_index.sql` (komentar saja),
  `src-tauri/src/assets/tests_glb.rs` (unused import),
  `package.json` (`test:export-folder`, `validate:export-folder`),
  `README.md`.
- Migrasi: **0020 aditif** (`app_settings` kosong = perilaku lama
  persis; scene lama tidak disentuh, terbukti test migrasi
  0019→0020). Format Pawn: tidak berubah.

## Test (dipisah per bukti)

- **JS headless Linux**: `test:export-folder` **31 passed, 0
  failed** (normalisasi, terima/tolak folder termasuk ejaan
  produksi, kesamaan folder, 3 golden hash byte-identik + literal
  player). Seluruh JS: **1.776 passed, 0 failed** (26 suite; Stage 8
  1.745 + 31 baru), termasuk regression `test:export` 5,
  `test:export-preset` 44, `test:pawn` 253, `test:guard` 96.
- **Build**: `npm run build` lulus; angka chunk di atas, satu
  warning >500 kB tersisa untuk `three-core`.
- **Rust Linux stub-linking** (`npm run test:rust-linux`, bukan
  bukti Windows): **195 passed, 0 failed, 26 ignored** (Stage 7
  191 + 4 baru: validasi/guard folder, symlink ke produksi ditolak,
  byte identik dua folder + roundtrip pengaturan, migrasi
  0019→0020), tanpa warning kompilasi.
- **Script validasi**: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0, tanpa CDP exit 2 tanpa laporan.

## Validasi Windows (pending Bent)

Backend berubah — restart aplikasi dulu dari kode ini, aplikasi
jalan dengan port 9222, scene sekali pakai bersih (script
membersihkan scene terbuka, membuat scene uji unik lalu
menghapusnya, prompt recovery dijawab Nanti, autosave dan
pengaturan folder ekspor awal dipulihkan, folder uji sementara
dihapus script):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
npm run validate:export-folder
cargo test --manifest-path src-tauri\Cargo.toml
```

Diharapkan LULUS exit 0 (16 cek): guard produksi/junction palsu
(folder bernama SERVER_SAMP_CEF buatan script di temp, produksi
tidak disentuh)/relatif/file ditolak tanpa mengubah pengaturan,
folder uji dipakai lewat dialog + tampil di dialog, riwayat
mencatat path folder pilihan, file tertulis, Batal dan Timpa di
folder pilihan, reset ke default, byte identik folder pilihan vs
default, scene uji dihapus. Laporan
`validation/export-folder-validation.json`, screenshot
`validation/export-folder.png`. Catatan: bila file ekspor senama
sudah ada di folder default, script membatalkan ekspor default
(tidak menimpa file bukan buatannya) dan cek byte dinyatakan gagal
dengan catatan — hapus/rename file itu lalu ulangi. Cargo Windows
diharapkan 195 passed (test symlink khusus Unix tidak jalan di
Windows; junction dibuktikan script CDP).

## Regression ditemukan/diperbaiki

- Menghapus `use std::io::Write` di `tests_glb.rs` (dugaan awal
  unused) gagal kompilasi — import itu dipakai `writeln!`; yang
  benar-benar unused adalah `Ordering`. Diperbaiki, warning hilang.
- Code-splitting `three/src` per subdirektori menghasilkan
  circular-chunk warning; ditolak demi keamanan runtime, chunk
  vendor utuh dipertahankan (lihat angka chunk).
- Tidak ada regression test lama yang gagal (1.776/1.776 JS,
  195/195 Rust stub).

## Keterbatasan dan pengujian manual pending

- Bukti WebView2 apa pun belum ada: dialog folder, junction nyata,
  dan byte identik di aplikasi menunggu run
  `validate:export-folder` Bent di Windows. Lazy-loading view juga
  baru terbukti build + test headless; rasa navigasi antar-rute
  (termasuk masuk Studio pertama kali) penilaian manual Bent.
- Folder dipilih dengan mengetik/menempel path (tanpa pemilih
  folder grafis) karena tidak ada plugin dialog dan dependensi baru
  dilarang; path kanonik hasil validasi ditampilkan kembali di
  dialog.
- Warning chunk `three-core` 602.511 B tersisa (di atas).
- Penilaian manual Bent pending: folder pilihan pribadinya sendiri
  (mis. folder mapping proyeknya di luar produksi), dan apakah
  ekspor laporan resolver ikut folder pilihan memang diinginkan.
