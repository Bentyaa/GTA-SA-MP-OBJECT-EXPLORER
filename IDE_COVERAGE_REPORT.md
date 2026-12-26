# IDE_COVERAGE_REPORT.md — Cakupan katalog IDE (Phase 5)

> Status: **BELUM dijalankan** terhadap instalasi GTA Bent.
>
> Laporan ini ditulis dari workspace Linux, tempat aplikasi Tauri/WebView2 dan
> instalasi GTA (`D:\GTA\GTA SAMP ORI`) tidak tersedia. Belum ada run
> `ide_discover` / `import_ide_file` / `ide_coverage` yang menghasilkan angka
> coverage, jadi **tidak ada angka hasil pengukuran di file ini**. File ini akan
> ditimpa oleh `scripts/ide-coverage-report.mjs` pada run Windows pertama.

## Yang diketahui dari PHASE_5_PLAN.md (fakta rencana, bukan hasil run ini)

Angka berikut dikutip dari inspeksi yang dicatat di `PHASE_5_PLAN.md` §0 —
itu konteks rencana Phase 5, **bukan** output script laporan ini:

- `D:\GTA\GTA SAMP ORI\data\gta.dat` berisi 54 baris `IDE`, semuanya ada di
  `data\maps\**`, total 14.258 definisi model, ID 615…18630, 0 duplikat internal.
- `data\default.ide` 86 definisi (sudah diimpor pada phase sebelumnya);
  DB saat inspeksi baru berisi 86 baris `ide_models` dari file itu.
- `vehicles.ide` dan `peds.ide` ada tetapi tidak direferensikan `gta.dat`.
- `SAMP\SAMP.ide` 1.436 definisi (ID 1242…19999, 1 overlap dengan map IDE);
  kategori `samp` bersifat opt-in (`--include-samp`).

Belum terverifikasi oleh script ini: file ditemukan per kategori, definisi
ter-parse setelah impor, Model ID unik, duplikat lintas file, missing
DFF/TXD/COL, DFF tanpa IDE (unresolved), dan breakdown per-source.

## Cara menjalankan (Windows)

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
# jalankan aplikasi Tauri (DB sudah ter-scan gta3.img), lalu dari root repo:
node scripts/ide-coverage-report.mjs
# atau: npm run report:ide-coverage
```

Opsi:

- `--gta-dat <path>` — default `D:\GTA\GTA SAMP ORI\data\gta.dat` (env `GTA_DAT`).
- `--include-samp` — ikut mengimpor kategori `samp` (`SAMP\SAMP.ide`).
- `--include-unreferenced` — ikut mengimpor file `.ide` kategori `unreferenced`.
- `--no-import` — hanya discovery + coverage dari DB saat ini.

Tanpa flag tambahan, yang diimpor adalah file yang ada di disk dari kategori
`map`, `core`, dan `gameplay`; kegagalan impor satu file dicatat dan proses
lanjut ke file berikutnya. Aset GTA hanya dibaca.

## File hasil

- `IDE_COVERAGE_REPORT.md` (file ini, ditimpa): discovery, hasil impor
  per-file, coverage (definisi, ID unik, duplikat, missing DFF/TXD/COL,
  unresolved, per-source) beserta provenance run.
- `validation/ide-coverage.json`: data mentah yang sama dalam JSON.

Exit code: `0` bersih, `1` ada import error, `2` prasyarat tidak terpenuhi
(mis. CDP tidak terjangkau — dalam kasus itu tidak ada laporan yang ditulis).
