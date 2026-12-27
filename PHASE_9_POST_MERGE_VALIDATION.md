# Phase 9 — Validasi Ulang Setelah Merge ke Main

Status: disiapkan, **belum dijalankan di Windows pada main `9e8d26a`**.
Bukti Linux di bawah hanya syntax/structural, bukan bukti WebView2.

## Satu perintah

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout main
git pull
npm run validate:post-merge
```

Prasyarat sama seperti validasi Phase 9 lain: aplikasi Tauri berjalan
dari main dengan CDP port 9222, dan scene Studio yang terbuka adalah
scene sekali pakai / scene tersimpan yang bersih (tidak dirty).
Terminal aplikasi bila belum berjalan:

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
npm run tauri dev
```

Rangkaian berurutan: hierarchy-safety (P9-1), advanced-transform
(P9-2), arrangement (P9-3), advanced-groups (P9-4), placement (P9-5),
environment (P9-6), pawn-import (P9-8), scene-check (P9-9). P9-7
dilewati keputusan Bent. Perkiraan beberapa menit; scene besar 5.000
objek ada di P9-1 dan P9-4.

Exit code: `0` semua lulus · `1` ada script gagal (rangkaian tetap
jalan sampai selesai, semua hasil diringkas; `--fail-fast` untuk
berhenti pada kegagalan pertama) · `2` prasyarat tidak ada (branch
bukan main, CDP mati, scene dirty, hook Phase 9 tidak ada) dan
rangkaian berhenti tanpa laporan ringkasan. Ringkasan rangkaian:
`validation/post-merge-validation.json`, di samping laporan JSON/PNG
masing-masing script yang namanya sudah berbeda-beda.

## Keamanan menjalankan berurutan

Diperiksa dari kode tiap script sebelum rangkaian dibuat:

- Tiap script membersihkan scene Studio di awal dan di `finally`,
  memulihkan preferensi yang diubahnya (snap placement, uniform-scale
  transform, grid environment), dan scene uji simpan/muat P9-1/P9-6
  dibuat bernama unik lalu dihapus script itu sendiri.
- Runner menolak jalan (exit 2) bila scene terbuka berstatus dirty,
  jadi perubahan Bent yang belum tersimpan tidak ikut dibersihkan.
- Prompt recovery yang sudah tampil hanya dijawab **Nanti**; draft
  Bent tidak dibuang dan tidak diterapkan diam-diam.
- Autosave dimatikan selama rangkaian agar edit scene uji tidak
  menulis draft atas scene Bent. Script environment menyalakan
  autosave sendiri untuk cek draft-nya (scene uji unik, dihapus) lalu
  memulihkannya ke mati. Di akhir runner membuka ulang scene awal
  Bent (atau simpan-hapus scene kosong sementara bila awalnya tidak
  ada scene tersimpan terbuka) sebelum memulihkan preferensi autosave,
  supaya pemulihan itu tidak menjadwalkan draft scene uji. Hasil
  pemulihan tercetak di ringkasan; bila autosave belum kembali seperti
  awal, runner mencetak peringatan eksplisit.
- Branch git bukan `main` ditolak (exit 2) kecuali `--allow-non-main`,
  agar yang divalidasi benar kode hasil merge. Branch dan HEAD
  tercatat di laporan ringkasan.
- `--only hierarchy-safety,placement` menjalankan subset dengan urutan
  suite dipertahankan; `--structural-only` menjalankan structural tiap
  script tanpa CDP dan tanpa menulis file.

Batas jujur: bookmark di memori tidak dibersihkan `clearScene`
(perilaku lama P9-6); membuka ulang scene awal di akhir memuat bookmark
scene itu dari database. Bila awalnya tidak ada scene tersimpan
terbuka, bookmark uji environment bisa tertinggal di memori sampai
scene lain dibuka — tidak tersimpan ke scene Bent mana pun.

## Bukti Linux saat disiapkan (bukan bukti Windows)

- `node --check scripts/validate-post-merge.mjs` lulus, `package.json`
  JSON valid.
- `--help` exit 0; `--structural-only` menjalankan 8/8 script
  structural, semua exit 0, tanpa laporan ringkasan ditulis.
- Tanpa `--allow-non-main` di clone Linux (branch bukan main): exit 2,
  tidak ada yang dijalankan. Dengan `--allow-non-main` dan CDP mati:
  exit 2, tanpa laporan. `--only` tidak dikenal: exit 2.

## Setelah lulus di Windows

```powershell
git add validation/post-merge-validation.json validation/hierarchy-safety-validation.json validation/advanced-transform-validation.json validation/arrangement-validation.json validation/advanced-groups-validation.json validation/placement-validation.json validation/environment-validation.json validation/pawn-import-validation.json validation/scene-check-validation.json
git commit -m "Phase 9 post-merge validation pass on main"
git push
```

Tempel output lengkap rangkaian untuk dinilai sebelum Phase 10.

## Protokol uji recovery tutup paksa (manual, prioritas tinggi)

Pakai scene sementara, bukan scene produksi:

1. Buat scene baru, taruh 1 objek, simpan manual dengan nama
   `Uji Recovery` (catat posisi objeknya).
2. Geser objek itu jauh (mis. +50 X) dan **jangan** simpan manual.
   Tunggu minimal 40 detik tanpa menyentuh apa pun (autosave debounce
   8 detik, maks 30 detik, jadi draft pasti tertulis).
3. Tutup paksa aplikasi lewat Task Manager → End Task (bukan tutup
   normal), lalu jalankan aplikasi lagi seperti biasa.
4. Diharapkan: modal **"Pulihkan draft autosave?"** tampil saat
   startup. Screenshot modalnya. Pilih **Pulihkan draft**.
5. Diharapkan: objek berada di posisi hasil geser (draft), scene
   berstatus belum tersimpan (dirty), dan simpan manual lama belum
   tertimpa — buktikan dengan menutup aplikasi normal tanpa menyimpan,
   membuka lagi, dan memilih **Buang draft** bila ditawarkan; objek
   harus kembali ke posisi simpan manual langkah 1.
6. Laporkan: modal tampil/tidak, posisi setelah Pulihkan, posisi
   setelah Buang draft, screenshot. Hapus scene `Uji Recovery`
   sesudahnya.

Catatan: memilih **Nanti** harus menawarkan draft yang sama pada
startup berikutnya; itu boleh diuji sekalian di langkah 4 sebelum
memilih Pulihkan pada startup berikutnya.

## Protokol uji import file mapping asli (manual, prioritas tinggi)

Pakai **salinan** file mapping, bukan file produksi, dan scene
sementara:

1. Salin file mapping asli ke folder uji (mis. `D:\uji-import\`),
   jangan edit salinan itu.
2. Di aplikasi: scene baru kosong (sekali pakai), buka dialog
   **Import Pawn…**, pilih salinan file tersebut.
3. Catat dari pratinjau dialog: jumlah objek, material, baris
   dilewati, dan peringatan. Screenshot pratinjaunya.
4. Import mode tambah. Catat: objek yang masuk, Model ID tidak
   dikenal yang berlabel `(tidak dikenal)`, dan kategori alasan baris
   dilewati (variabel/ekspresi, panggilan tak dikenal, preprocessor).
5. Ekspor ulang streamer dari scene hasil import dan bandingkan jumlah
   baris panggilan objek dengan jumlah objek pratinjau; selisih harus
   bisa dijelaskan dari baris dilewati/peringatan, bukan hilang diam.
6. Laporkan angka pratinjau, kategori baris dilewati beserta contoh
   barisnya, dan screenshot hasil import. Scene uji boleh dihapus
   sesudahnya; salinan file tidak berubah.

Batas klaim tetap: parser Pawn terbukti pada fixture, hasil ekspor
aplikasi sendiri, dan format pengujian yang sudah disebutkan — belum
terbukti kompatibel dengan semua gamemode. Hasil protokol ini yang
menentukan celah parser berikutnya, bukan asumsi.
