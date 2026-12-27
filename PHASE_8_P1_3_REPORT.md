# PHASE_8_P1_3_REPORT.md — Benchmark Windows pasca-merge

Status: script siap, menunggu run Windows Bent. Belum di-commit/push oleh
laporan ini.

## Yang dibuat

- `scripts/benchmark-windows.mjs` + npm script `benchmark:windows`.
- Satu perintah lewat CDP port 9222 mengukur scene 500/1.000/5.000 objek
  (`bistrobar.dff`, sama dengan benchmark hierarchy sebelumnya):
  hierarchy render dan DOM ter-render (virtualisasi aktif), selection,
  undo dan redo terpisah, viewport render time, draw calls, fps, dan
  memory heap JS. Semua median pengulangan di WebView2 nyata.
- Perbandingan otomatis per metrik terhadap benchmark repo sebelumnya
  (`validation/hierarchy-validation.json`, generatedAt
  2026-12-26T21:33:23.875Z): nilai lama, nilai baru, delta persen, di
  konsol dan di `validation/benchmark-windows.json`.
- Perbandingan bersifat informasional karena mesin dan beban latar bisa
  berbeda. Kegagalan hanya dari asersi struktural: jumlah logis benar,
  baris ter-render < 200, draw calls < 200.
- Exit 0 lulus, 1 asersi gagal (laporan tetap ditulis), 2 prasyarat tidak
  ada (tanpa laporan). Guard `SERVER_SAMP_CEF` diterapkan ke folder
  validation. Scene Studio yang terbuka dibersihkan tanpa disimpan;
  peringatan dicetak sebelum apa pun berjalan.

## Baseline repo (untuk dibandingkan)

| Objek | Hierarchy render | DOM | Select | Undo | Draw calls | FPS |
|---|---|---|---|---|---|---|
| 500 | 1,5 ms | 154 | 3,7 ms | 5,1 ms | 13 | 96 |
| 1.000 | 0,8 ms | 154 | 1,9 ms | 2,8 ms | 13 | 72 |
| 5.000 | 1,0 ms | 154 | 2,5 ms | 3,1 ms | 13 | 28 |

Catatan jujur: benchmark lama mengukur undo/redo gabungan per operasi,
jadi delta redo tidak tersedia dan ditandai null, bukan dikarang.
`studio-validation.json` repo lebih lama dari run studio terakhir Bent,
jadi tidak dipakai sebagai baseline angka.

## Pemeriksaan Linux

- `node --check` lulus, `--help` exit 0.
- `--structural-only` exit 0: rencana dan baseline terbaca benar untuk
  500/1.000/5.000.
- Tanpa CDP exit 2 tanpa laporan.

Angka benchmark sebenarnya belum ada sampai run Windows Bent.

## Validasi Windows untuk Bent

Aplikasi berjalan dengan port 9222 dan scene sekali pakai terbuka
(script membersihkan scene tanpa menyimpan):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase8
git pull
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
npm run tauri dev
```

Terminal kedua:

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
npm run benchmark:windows
```

Yang diharapkan: tiga baris `ok` untuk 500/1.000/5.000 dengan delta
terhadap benchmark repo, `LULUS (exit 0)`. Bukti kirim balik: output
lengkap dan `validation\benchmark-windows.json`, lalu commit bukti itu
ke branch phase8.
