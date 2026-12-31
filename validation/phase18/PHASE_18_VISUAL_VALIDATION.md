# Phase 18 — Visual Validation

Status: **MANUAL WebView2 pending** (belum ada bukti visual baru).

Yang terverifikasi struktural (TS + Rust, tanpa GUI):
- Asset Browser: routing biner YDR/YTD/YBN/YDD/YMAP/YTYP ke decoder
  (`gta5/browser.rs`), counts nyata termasuk `rooms`/`portals`
  (`Gta5Counts` di `src/lib/types.ts`, ditampilkan `countsText`),
  preview geometri dari deep-parse biner dengan cap IPC jujur
  (`preview_too_large` menahan array, counts tetap eksak).
- Panel interior: hierarchy room/portal/entity dari archetype biner
  (`src/lib/interior.ts`, test-interior 13 passed), MloPreview hook
  + stats, analyze/export convert16 kini menerima folder biner.
- Teks UI diperbarui agar tidak lagi mengklaim biner metadata-only.
- `test-manual-visual` 43 checks LULUS (regresi temuan Bent).

Belum terbukti: tampilan nyata di WebView2 Windows (counts/preview
bengkel di browser + panel interior), dan in-game 0.3.DL untuk
export bengkel (newid -2010..-2019, /p16). Keduanya butuh Bent di
Windows; langkah pasang ada di output convert-bengkel-mlo --run.
