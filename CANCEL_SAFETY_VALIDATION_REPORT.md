# CANCEL_SAFETY_VALIDATION_REPORT.md — Validasi cancel-safety Phase 6

> Dijalankan 2026-12-27T05:41:42.185Z lewat CDP (aplikasi Tauri di Windows). Hasil: **LULUS**. Aset GTA hanya dibaca; script bekerja pada database aplikasi yang berjalan — run yang dibatalkan tidak boleh mengubah data terindeks, dan itulah yang dibandingkan. Baris run/log cancelled memang bertambah dan dikecualikan dari snapshot, begitu pula metadata run per sumber (`coverage.sources[].lastStatus` dan `lastScanAt`: status run terakhir memang berubah menjadi cancelled). Counts, definisi, link, dan keputusan resolver tetap dituntut identik.

## Snapshot awal

- Entry IMG terindeks: 20481
- Definisi IDE: 14706 (duplikat 0)
- Link COL: 10662/14706, indeks COL 10155 model
- Keputusan duplikat resolver: 86/86

## IMG rescan: `D:\\GTA\\GTA SAMP ORI\\models\\gta3.img`

- Dibatalkan di tengah: **ya** (1 percobaan: cancelled)
- Snapshot sesudah identik dengan sebelum: **ya**

## IDE re-import: `D:\GTA\GTA SAMP ORI\DATA/MAPS/vegas/vegasE.IDE`

- Dibatalkan di tengah: **ya** (1 percobaan: cancelled)
- Snapshot sesudah identik dengan sebelum: **ya**

## Arti hasil

Pembatalan nyata lewat jalur aplikasi terbukti mempertahankan indeks lama secara utuh untuk IMG rescan dan IDE re-import.

Hasil mentah: `validation/cancel-safety-validation.json`.
