# PHASE_7_P7_1_VALIDATION_REPORT.md — Validasi Windows P7-1

> Dijalankan 2026-12-27T06:51:16.698Z lewat CDP (aplikasi Tauri di Windows) terhadap `D:\GTA\GTA SAMP ORI\data\gta.dat`. Hasil: **GAGAL**. Aset GTA hanya dibaca; database aplikasi berubah sesuai urutan yang dinyatakan di kepala script (backfill+relink, cache GLB coach, rescan 1 arsip + re-impor IDE 1 kategori, lalu batch pemulihan semua kategori). Scene tidak disentuh, tidak ada yang dihapus/diunduh.

- **Masalah:** cache GLB coach bukan nama berkunci winner coach.<32 hex>.glb: C:\Users\Pongo\AppData\Roaming\com.databyte.gtasamp.objectexplorer\glb_cache\coach.dff.958d9d8b15fd9998c3720b61569ede7b.glb
- **Masalah:** pemulihan: kategori core tetap stale padahal semua IDE-nya diimpor ulang completed
- **Masalah:** pemulihan mengubah hitungan data: {"definitions":14706,"colPair":{"bodyValid":10662,"headerOnly":0,"malformed":0,"baseline":10662,"bodyValidDelta":0,"pairDelta":0},"indexModels":10155,"entryConflicts":6} -> {"definitions":16161,"colPair":{"bodyValid":10742,"headerOnly":0,"malformed":0,"baseline":10662,"bodyValidDelta":80,"pairDelta":80},"indexModels":10155,"entryConflicts":6}

## (1) Pasangan link COL terhadap baseline 10.662

- Sebelum: (body-valid, header-saja) = (0, 10662) + malformed 0; indeks 10155 model (body-valid 0, header-saja 10155, malformed 0).
- Backfill: 10155 model dari 251/251 entry .col (body-valid 10155, header-saja 0, malformed 0), gagal 0, status entry ok 251, 873 ms.
- Relink: body-valid 10662 → 10662/14706 definisi (header-saja 0, malformed 0, konflik 0).
- Sesudah: **(body-valid, header-saja) = (10662, 0) + malformed 0** dari 14706 definisi; resolved tersimpan 10662; populasi indeks 10155 + 0 + 0 = 10155 (indexModels 10155); per magic COL3 9270 · COL2 885; tingkat name+id 5890 · name 4265 · not-in-index 4044 · id 507.
- Penjelasan selisih: Baseline Phase 6 10662 menghitung link dari header saja. Sekarang pasangan (body-valid, header-saja) = (10662, 0) + malformed 0: selisih pasangan +0 adalah perubahan jumlah link yang headernya terbaca; selisih body-valid +0 = selisih pasangan dikurangi 0 link header-saja yang body-nya belum/tidak tervalidasi (termasuk unsupported COL4 0 model terindeks). 0 link menunjuk model malformed (header/body korup, termasuk COLL known-corrupt bila ter-link) dan tidak lagi dihitung resolved.

## (2) Enam nama bentrok membaca winner

| Entry | Winner (arsip asal byte) | Loser | Faktor | SHA-256 winner | Isi loser = winner? | Verdict jalur baca aplikasi |
| --- | --- | --- | --- | --- | --- | --- |
| barrier.txd | gta3.img (D:\\GTA\\GTA SAMP ORI\\models\\gta3.img) | gta_int.img | arsip-index | 2618693769e4273a… | false | decode aplikasi cocok persis tabel tekstur winner dan berbeda dari loser |
| changeme.txd | gta3.img (D:\\GTA\\GTA SAMP ORI\\models\\gta3.img) | gta_int.img | arsip-index | 8481d8c05d831877… | false | fingerprint tidak tersedia untuk semua salinan; asal byte dibuktikan hash + provenance saja |
| kbmiscfrn1.txd | gta3.img (D:\\GTA\\GTA SAMP ORI\\models\\gta3.img) | gta_int.img | arsip-index | 4e7802cb4762073a… | false | decode aplikasi cocok persis tabel tekstur winner dan berbeda dari loser |
| lawest1.txd | gta3.img (D:\\GTA\\GTA SAMP ORI\\models\\gta3.img) | gta_int.img | arsip-index | 0398edc1302370ea… | false | decode aplikasi cocok persis tabel tekstur winner dan berbeda dari loser |
| coach.dff | gta3.img (D:\\GTA\\GTA SAMP ORI\\models\\gta3.img) | player.img | arsip-index | 29bf312e2cdada60… | false | decode ok |
| coach.txd | gta3.img (D:\\GTA\\GTA SAMP ORI\\models\\gta3.img) | player.img | arsip-index | dae5c27799de1f84… | false | decode aplikasi cocok persis tabel tekstur winner dan berbeda dari loser |

- coach.dff provenance: DFF di gta3.img (D:\\GTA\\GTA SAMP ORI\\models\\gta3.img), TXD coach.txd di gta3.img (tier basename), COL not-in-index.
- Cache GLB coach: `coach.dff.958d9d8b15fd9998c3720b61569ede7b.glb` (berkunci winner: false); cache legacy pra-P7-1b 35 entri/36321640 byte sebelum, 35/36321640 sesudah (tidak dihapus; hanya clear eksplisit yang menghapus).

## (3) Batch subset tidak membersihkan stale kategori lain

- Rescan arsip terkecil yang sudah ter-scan: `D:\GTA\GTA SAMP ORI\DATA/SCRIPT/SCRIPT.IMG` (581632 byte); re-impor hanya 1 file IDE kategori core.
- Definisi per kategori: map 14258 · gameplay 276 · core 172.
- Stale sebelum: tidak ada; sesudah batch subset: **core, gameplay, map** (wajib tetap stale: map, gameplay).
- Pemulihan: re-impor 60 IDE semua kategori; kategori terimpor penuh map, core, gameplay, samp, unreferenced; stale sesudah pemulihan: core; yang baru stale vs sebelum run (unknown tidak bisa dipilih flag batch): core. Hitungan data subset→pemulihan tidak berubah (diperiksa script).

## Cara menjalankan ulang

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
# jalankan aplikasi Tauri (build branch phase7-planning), lalu dari root repo:
node scripts/validate-p7-1.mjs
```

Hasil mentah: `validation/p7-1-validation.json`.
