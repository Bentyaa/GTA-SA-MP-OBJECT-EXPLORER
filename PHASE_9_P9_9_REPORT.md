# Phase 9 P9-9 — Scene Validation

Status: selesai di workspace, belum di-commit/push, menunggu validasi
Windows Bent. Rust tidak berubah; tanpa migrasi/dependensi baru.
Item terakhir urutan Phase 9 yang disetujui Bent (P9-7 dilewati).

## Yang dibuat

- **Modul murni baru `src/studio/scene-check.ts`** (`checkScene`).
  Memeriksa objek dalam cakupan ekspor dan mengembalikan temuan
  ber-severity (`error`/`warning`/`info`) beserta `instanceIds`
  pemiliknya, plus prediksi `wouldExport`/`wouldSkip` yang meniru
  perilaku exporter Pawn persis. Pemeriksaan **tidak pernah
  memblokir ekspor** — temuan dilaporkan, Bent yang memutuskan.
- **Model tidak dikenal/invalid.** Model ID kosong (null/bukan
  bilangan bulat) = error (exporter melewatinya); Model ID 0,
  negatif, atau melewati cell Pawn 32-bit = error; penanda import
  P9-8 (`unknown-<id>.dff` / "(tidak dikenal)") = peringatan, tetap
  diekspor apa adanya. Pemanggil yang sudah mengecek indeks bisa
  memberi `knownModelIds` untuk menandai ID yang absen dari indeks;
  tanpa itu ID numerik polos tidak pernah dinyatakan tidak dikenal
  dari ketiadaan bukti.
- **Koordinat di luar batas.** Non-finite / melewati Float Pawn =
  error (dilewati exporter). `|x|` atau `|y|` di atas ±3000 =
  peringatan batas map normal (perilaku camera-collision berubah),
  sama seperti peringatan exporter. Rotasi di luar 0–360 = info
  dinormalisasi.
- **Material invalid.** Slot invalid menurut `validateMaterials`
  (duplikat, di luar 0–15, txd/texture kosong, teks/fontSize lewat
  batas, modelId sumber melewati cell Pawn) = error: objek diekspor
  tanpa baris materialnya. Slot pada/di atas jumlah material model
  yang diketahui = peringatan (preview tidak memetakannya, perilaku
  di game belum terbukti — lingkup P2-2). Jumlah material model
  diambil hanya dari template yang sudah termuat / cache detail;
  bila belum terbaca, dinyatakan jujur sebagai satu info agregat,
  bukan dianggap terverifikasi.
- **Duplikat persis.** Model ID + posisi + rotasi identik persis
  digrupkan jadi satu temuan per set duplikat (semua id-nya),
  peringatan z-fighting. `instanceId` ganda juga dilaporkan error.
- **Tak terlihat / terkunci dalam cakupan.** Objek invisible
  dilaporkan dua arah: `skipInvisible` aktif = tidak ikut
  terekspor, mati = ikut terekspor dan muncul di game. Objek
  terkunci = info tetap terekspor (lock hanya melindungi dari edit).
- **Batas jumlah objek target.** Target samp/player di atas
  `MAX_OBJECTS` 1000 (dihitung dari yang benar-benar akan
  terekspor, yang dilewati tidak dihitung) = error dengan jumlah
  kelebihannya; ekspor tetap boleh. Target streamer tidak diberi
  batas karangan (`targetLimit: null`).
- **Skala** bukan 1 / non-finite = peringatan preview-only.
- **Panel masalah bisa diklik menuju objek.** Dialog **Cek Scene…**
  baru di toolbar (scope, target, checkbox skipInvisible) dan
  bagian pemeriksaan yang sama di dialog **Export Pawn** (di atas
  ringkasan ekspor, ikut berubah saat scope/target/skipInvisible
  diganti). Klik temuan menutup dialog, memilih objeknya (hierarchy
  me-reveal seleksi tunggal), dan mem-frame kamera; temuan yang
  hanya berisi objek terkunci mengarahkan target kamera ke posisinya
  dengan toast penjelasan (locked tidak bisa dipilih, P9-1).
  Tampilan dibatasi 100 temuan pertama + catatan sisanya.
- **`skipInvisible` diekspos di UI** (keputusan lama yang terbuka):
  checkbox di dialog Export dan Cek Scene, default aktif sehingga
  perilaku ekspor sebelum P9-9 tidak berubah; mematikannya benar-
  benar mengekspor objek tak terlihat.
- Debug hook: `sceneCheck`, `openSceneCheckDialog`,
  `gotoSceneIssue`.

## Angka (Linux headless/sintetis, bukan bukti Windows)

- `test:scene-check` **35 passed, 0 failed** (baru,
  `scripts/test-scene-check.mjs`): scene bersih, scope kosong,
  model null/0/negatif/desimal/placeholder/lewat cell,
  `knownModelIds`, batas tepat 3000 vs di atasnya, koordinat
  NaN/Infinity/1e39, rotasi dinormalisasi, material slot melebihi
  model / duplikat / slot 16 / txd kosong / modelId sumber lewat
  cell / jumlah material tak diketahui teragregat, duplikat persis
  berpasangan dan bertiga, instanceId ganda, invisible dua arah
  skipInvisible, locked, skala, batas samp/player 1001 vs tepat
  1000 vs streamer tanpa batas, invisible yang dilewati tidak
  dihitung ke batas, dan prediksi `wouldExport`/`wouldSkip` cocok
  dengan `exportPawn` nyata untuk skipInvisible aktif maupun mati.
- Seluruh JS **1.191 passed, 0 failed** (coords 21, pawn 253,
  material 74, phase5 42, hierarchy 154, runtime 170, guard 96,
  material-preview 79, export 5, transform 57, arrange 61,
  placement 35, environment 54, pawn-import 55, scene-check 35).
- Build (`tsc --noEmit && vite build`) lulus; peringatan chunk
  >500 kB yang sudah ada tetap sama.
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0, tanpa CDP exit 2 tanpa laporan.
- Rust tidak berubah, cargo tidak dijalankan ulang.

## Validasi Windows Bent

Aplikasi berjalan port 9222, scene sekali pakai (scene terbuka
dibersihkan script, tidak disimpan):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase9
git pull
npm run validate:scene-check
```

Yang diharapkan LULUS exit 0: temuan duplikat/luar batas/tak
terlihat/terkunci/model tidak dikenal/slot material ditemukan,
prediksi cocok exporter dua arah skipInvisible, batas samp
dilaporkan dan streamer tanpa batas karangan, klik temuan di dialog
Cek Scene memilih kedua duplikat, dialog Export menampilkan temuan
dan tombol Export .pwn tetap aktif, mematikan skipInvisible menambah
satu panggilan objek tak terlihat di pratinjau. Bukti:
`validation/scene-check-validation.json` +
`validation/scene-check.png`.

## Belum terbukti / batas jujur

- Belum ada bukti WebView2 apa pun sebelum run Windows di atas.
- Model ID numerik yang absen dari indeks tetapi tanpa penanda
  placeholder import tidak terdeteksi dari dialog (tidak ada cek
  indeks async di jalur ekspor); yang terdeteksi adalah Model ID
  kosong/invalid dan penanda tidak dikenal dari import P9-8.
- Slot material hanya diverifikasi terhadap jumlah material model
  bila template/detail model itu sudah terbaca; selain itu info
  agregat menyatakan belum terverifikasi.
- Perilaku server untuk model tidak dikenal, slot melebihi material
  model, dan koordinat di luar ±3000 tetap belum terverifikasi —
  itu sebabnya semuanya peringatan, bukan blokir.
