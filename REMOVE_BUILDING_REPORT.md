# RemoveBuilding — Laporan Implementasi

Dukungan `RemoveBuildingForPlayer` sebagai data scene tersendiri,
menyusul uji import file mapping asli Bent (`HOUSE_BENT.txt`, ekspor
Texture Studio) yang 1 baris RemoveBuilding-nya (baris 19, model 706)
sebelumnya dilewati import.

## Yang dibuat

- **Parser** (`src/studio/pawn-import.ts`): `RemoveBuildingForPlayer`
  dibaca sebagai `removeBuildings` (model, x, y, z, radius, nomor
  baris), bukan objek scene. Hanya literal; `playerid` variabel atau
  literal (literal diperingatkan: tidak disimpan, ekspor ulang memakai
  variabel `playerid`). Model ≤ 0 / melewati cell Pawn, koordinat
  bukan literal, radius negatif, jumlah argumen salah, dan bentuk
  ber-handle dilewati dengan alasan tercatat, tidak ditebak.
- **Persistensi** (migrasi aditif **0016**): tabel
  `scene_remove_buildings` (cascade saat scene dihapus, ikut duplikat
  scene) + kolom `scene_drafts.remove_buildings_json` ber-default
  `'[]'`. Scene dan draft lama terbuka dengan daftar kosong. Simpan
  manual menulis entry lewat `scene_remove_buildings_save`; draft
  autosave membawanya tanpa menimpa simpan manual; recovery
  memulihkannya sebagai dirty. Validasi backend sama dengan parser
  (model 1..cell Pawn, Float finite, radius ≥ 0, maks 20.000/scene).
- **Import UI**: pratinjau dialog menghitung dan mendaftar entry
  (baris, model, koordinat, radius); import yang hanya berisi
  RemoveBuilding tetap bisa jalan. Mode tambah menambahkan entry,
  mode ganti mengganti entry scene (objek terkunci tetap
  dipertahankan seperti sebelumnya). Satu import = satu undo untuk
  objek + entry sekaligus.
- **Lihat/hapus UI**: tombol toolbar `RemoveBuilding (n)` membuka
  daftar entry dengan tombol Lihat (kamera lompat ke titiknya) dan
  Hapus (satu undo). Jumlah entry tampil di status bar.
- **Ekspor** (`src/studio/pawn.ts`): entry diekspor untuk **semua
  target** (samp/player/streamer/streamer-ex) di bagian tersendiri
  "Bagian 3" dengan catatan jujur: native SA-MP per-player, bukan
  streamer, tempel di `OnPlayerConnect` memakai variabel `playerid`,
  jangan di `OnGameModeInit`. Hanya pada scope semua objek; scope
  objek terpilih tidak membawanya diam-diam. Entry invalid
  diperingatkan dan tidak diekspor. Tanpa entry, hasil ekspor
  byte-identik dengan sebelumnya (tidak ada bagian/catatan baru).

## Round-trip file Bent (headless, parser sungguhan)

`HOUSE_BENT.txt`: **351 objek + 306 material + 1 remove building**
terimpor, baris dilewati tinggal 1 (`new tmpobjid;`), peringatan 0.
Ekspor ulang streamer: 351 objek, 1 entry, **658 baris panggilan**
(351 create + 306 material + 1 RemoveBuilding), memuat persis
`RemoveBuildingForPlayer(playerid, 706, 485.078, -172.141, 32.070, 0.250);`.
Impor ulang hasil ekspor: 351 objek, 306 material, 1 entry, 0 baris
RemoveBuilding dilewati. Selisih lama tetap terjelaskan (handle
`obj_N`, normalisasi rotasi, presisi 3 desimal maks 0,0005 unit).

## Angka (Linux headless, bukan bukti Windows)

- `test:remove-building` **32 passed** (parser Texture Studio,
  invalid beralasan, ekspor 4 target + bagian OnPlayerConnect,
  round-trip ekspor→import, tanpa-entry byte bersih, command
  append/replace/delete satu undo).
- Seluruh JS **1.223 passed, 0 failed** (1.191 sebelumnya + 32).
- Build lulus (peringatan chunk lama tetap).
- Rust Linux **175 passed, 0 failed, 26 ignored** (stub linking;
  +3 test: migrasi 0015→0016, roundtrip/duplikat/draft/cascade,
  invalid).
- Script validasi syntax/help/structural exit 0.

## Validasi Windows

Backend Rust berubah (migrasi 0016), jadi aplikasi harus di-restart
dari branch ini dulu. Aplikasi port 9222, scene sekali pakai bersih;
scene uji unik dibuat lalu dihapus script, prompt recovery dijawab
Nanti:

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout main
git pull
npm run validate:remove-building
cd src-tauri
cargo test --lib
```

Diharapkan LULUS exit 0 (15 cek) dan cargo 175 passed.

## Belum terbukti / batas jujur

- Bukti WebView2 apa pun: menunggu run Windows di atas.
- Perilaku in-game native-nya tidak diuji; ini native SA-MP
  per-player standar, diekspor apa adanya.
- Klaim parser tetap terbatas: fixture, ekspor aplikasi sendiri,
  dan satu file Texture Studio nyata Bent.
- Entry tidak dirender sebagai penanda 3D di viewport; dilihat lewat
  daftar + lompat kamera.
