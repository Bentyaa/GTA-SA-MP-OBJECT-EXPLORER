# PHASE 9 — P9-3 Arrangement Tools

Status: selesai di workspace, **belum di-commit/push, belum validasi
Windows**. Urutan Phase 9 Bent: P9-1 → P9-2 → **P9-3** → P9-4 →
P9-5 → P9-6 → P9-8 → P9-9 (P9-7 dilewati).

## Yang dibuat

Modul murni baru `src/studio/arrange.ts` (DOM-free, matematika GTA:
X timur, Y utara, Z atas; rotasi derajat ZXY) + baris toolbar
**Tata** di `src/views/studio.ts` (pemilih sumbu X/Y/Z, mode align
Min/Tengah/Max, tombol Align / Distribute / Mirror / Array…).

- **Align per sumbu** — posisi seleksi diratakan ke minimum / tengah
  (rata-rata dua ekstrem) / maksimum pada sumbu terpilih. Hanya
  koordinat sumbu itu yang berubah. Minimal 2 objek tidak terkunci.
  Berdasarkan **posisi (pivot), bukan bounding box** — dokumen tidak
  punya bbox per item yang andal; dinyatakan di tooltip, bukan
  disembunyikan.
- **Distribute merata** — diurutkan per koordinat sumbu (urutan
  dokumen untuk seri), dua ujung tetap, yang di tengah berjarak sama.
  Minimal 3 objek tidak terkunci.
- **Mirror terhadap bidang** — bidang tegak lurus sumbu terpilih
  melalui centroid (rata-rata posisi) objek tidak terkunci. Posisi
  dicerminkan, rotasi menjadi **R′ = F·R·F** (F matriks refleksi,
  konvensi GTA ZXY, dihitung lewat matriks `src/lib/coords.ts`), dan
  **tanda skala sumbu cermin dibalik** supaya mesh preview benar-benar
  tercermin termasuk kiralitasnya. Satu objek mirror di tempat.
  Mirror dua kali mengembalikan transform asal (terkunci test).
  **Jujur:** skala hanya preview dan tidak diekspor ke Pawn, jadi
  rotasi hasil ekspor saja tidak bisa mereproduksi kiralitas cermin
  di SA-MP — dinyatakan di tooltip dan laporan ini.
- **Array linear** — prompt jumlah salinan per objek (1–500), offset
  posisi `dx,dy,dz`, offset rotasi `drx,dry,drz`. Salinan ke-k di
  `sumber + k·offset`, rotasi terkomposisi `q_langkah^k · q_sumber`
  (bukan penjumlahan Euler), skala/material (deep-copy)/grup/
  visibility mengikuti sumber, salinan menjadi seleksi. Batas keras
  total 2.000 salinan; permintaan tidak valid/ditolak **utuh**, tidak
  pernah sebagian.
- **Locked (P9-1)** — objek terkunci tidak berubah **dan tidak jadi
  acuan**: tidak masuk target align, ujung distribute, centroid
  mirror, maupun sumber array. Jumlah yang dilewati dilaporkan
  (toast + hasil builder). Seleksi memang tidak pernah berisi objek
  terkunci; builder murni menegakkannya lagi untuk input eksplisit.
- **Satu undo per operasi** — align/distribute/mirror satu
  `TransformCommand`, array satu `AddItemsCommand`, berapa pun jumlah
  objeknya. Operasi tanpa perubahan tidak membuat langkah undo.
- Debug hook baru: `arrangeInfo`, `setArrangeAxis`, `setAlignMode`,
  `alignSelected`, `distributeSelected`, `mirrorSelected`,
  `arraySelected`, `arrangePreview` (builder eksplisit termasuk input
  terkunci, untuk membuktikan locked bukan acuan).

Tanpa migrasi, tanpa dependensi baru, Rust tidak berubah.

## Angka (Linux headless/sintetis, bukan bukti Windows)

- `test:arrange` **61 passed, 0 failed** (baru,
  `scripts/test-arrange.mjs`): align min/center/max eksak, distribute
  ujung tetap + seri stabil, mirror X/Y/Z (matriks rotasi Y diverifikasi
  sebagai F·R·F, bukan Euler tebakan), mirror dua kali pulih, array
  posisi/rotasi komposisi/penolakan utuh, locked bukan acuan di semua
  operasi, satu undo per operasi lewat command + History asli.
- Seluruh JS **968 passed, 0 failed**
  (21+253+74+42+110+170+96+79+5+57+61).
- Build lulus (peringatan chunk lama).
- Script validasi: syntax/`--help`/`--structural-only` exit 0, tanpa
  CDP exit 2 tanpa laporan.

## Validasi Windows Bent

Aplikasi berjalan port 9222, scene sekali pakai:

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase9
git pull
npm run validate:arrangement
```

Dengan cek ekspor streamer array (Model ID nyata):

```powershell
npm run validate:arrangement -- --model-id 966
```

Script membuktikan align min/center/max, distribute ujung tetap,
mirror posisi/rotasi/skala + dua kali pulih, locked bukan acuan lewat
`arrangePreview` eksplisit, array pagar 5 salinan jarak 6 dengan
rz +15° per langkah, satu undo per operasi; hasil
`validation\arrangement-validation.json` + screenshot
`validation\arrangement.png`. Tanpa `--model-id` cek ekspor dilewati
berlabel.

## Belum terbukti

- Bukti WebView2/Windows apa pun untuk P9-3 (menunggu run Bent).
- Klik manual toolbar/prompt array oleh Bent.
- Kompilasi pawncc ekspor array (tercakup `validate:pawn-compile`
  yang sudah ada; script ini hanya menghitung baris ekspor streamer
  bila `--model-id` diberikan).
- Align/distribute berbasis bounding box (sengaja pivot saja).
- Kiralitas mirror di SA-MP: skala tidak diekspor, jadi hasil in-game
  mirror hanya rotasi R′ — perlu penilaian visual Bent bila dipakai
  untuk objek asimetris.

## File snapshot push

`src/studio/arrange.ts`, `src/views/studio.ts`, `package.json`,
`scripts/test-arrange.mjs`, `scripts/validate-arrangement.mjs`,
`PHASE_9_P9_3_REPORT.md`.
