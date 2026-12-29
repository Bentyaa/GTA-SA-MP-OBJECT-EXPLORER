# Phase 12 — Laporan Final (P12-6 Workflow/A11y + P12-7 Validasi)

Tanggal: 29 Desember 2026 · Status: **headless selesai; validasi
Windows/WebView2 pending di mesin Bent; MANUAL REVIEW PENDING.**
Belum commit/push/merge (push sekali di akhir rangkaian per
instruksi Bent, setelah validasi Windows).

Laporan per tahap: `PHASE_12_BASELINE_AUDIT.md`,
`PHASE_12_TOOLBAR_REPORT.md`, `PHASE_12_PIVOT_REPORT.md`,
`PHASE_12_SNAP_REPORT.md`, `PHASE_12_NAVIGATION_REPORT.md`,
`PHASE_12_PERFORMANCE_REPORT.md`.

## P12-1 s.d. P12-5 (ringkas, detail di laporan tahap)

- **P12-1 Toolbar/header**: toolbar lama lima baris dihapus;
  header File/Edit/Add/Object/Select/View jadi pusat command
  (checked/disabled/label dinamis), tool rail berstatus aktif,
  satu strip pengaturan ramping ±34px, Add Asset dipertahankan.
- **P12-2 Pivot**: Median Point (bawaan) + Individual Origins
  untuk rotate/scale modal multi; terkunci tidak menarik pivot
  dan tidak berubah; satu undo; batal persis; tanpa migrasi.
- **P12-3 Modal snap**: snap grid mengikuti toggle/nilai gizmo
  (bawaan mati), Ctrl men-toggle per modal (registry tunggal
  `modal-snap`), angka ketik tidak pernah ter-snap, snap
  permukaan scene/grid untuk grab horizontal — bukan tanah GTA.
- **P12-4 Navigasi**: fit sadar aspect, arah kamera dipertahankan
  saat focus/frame, clip plane mengikuti jarak, transisi
  persp↔ortho tanpa sentakan skala, maxDistance 20.000.
- **P12-5 Performa**: initial bundle 70.631 B (three lazy),
  satu instance three terbukti, disposal listener/WebGL context
  diperbaiki; warning chunk three-core 602.511 B tetap dicatat
  jujur, tidak dipecah sembarangan. Benchmark headless matrix
  sync 500/1.000/5.000 objek: 0,401/0,629/2,914 ms (bukan FPS).

## P12-6 Workflow & accessibility (tahap ini)

Gap terbukti yang diperbaiki:

1. **Modal bertumpuk**: sebelumnya satu Esc menutup *semua* modal
   bertumpuk (tiap modal punya listener capture sendiri). Kini
   hanya modal teratas yang menjawab Esc/Tab. Fokus masuk dialog
   saat dibuka, Tab berputar di dalam dialog (Esc selalu keluar,
   tidak ada keyboard trap), fokus kembali ke pembuka saat tutup,
   `aria-labelledby` ke judul, tombol tutup ber-`aria-label`.
   Dialog danger mulai fokus di **Batal** (Enter tidak
   mengonfirmasi destruktif tanpa sengaja); prompt punya
   label terhubung + `aria-invalid`/`role=alert` untuk error.
   Enter hanya mengonfirmasi lewat tombol/input yang fokus,
   tidak pernah global.
2. **Menu header**: ArrowDown dari tombol membuka + fokus item
   pertama; ArrowUp/Down/Home/End berpindah antar item (disabled
   dilewati, wrap); ArrowLeft/Right pindah menu saudara; Esc
   menutup + fokus kembali ke tombol header dan **tidak** jatuh
   ke shortcut global escape-clear-selection; Tab menutup menu.
3. **Menu konteks**: ter-clamp empat sisi viewport (termasuk menu
   lebih besar dari viewport) lewat helper murni, `aria-label`,
   tooltip per item (label + shortcut), fokus item pertama,
   navigasi panah/Home/End, Esc menutup tanpa menghapus seleksi.
4. **Pie menu**: pusat ter-clamp agar item radial tidak tumpah
   keluar layar di tepi; `aria-label`.
5. **Live region & status**: toast `role=status`/`alert` +
   overlay `aria-live=polite`; status bar ber-`aria-label`,
   status tengah `role=status`, tooltip tiga segmen status;
   bar transform modal `role=status` + `aria-live` (feedback
   input angka/sumbu/snap terbaca).
6. **Indikator & tooltip**: tool rail `aria-pressed` sejak awal
   render; tab Add Asset `aria-pressed` mengikuti tab aktif +
   tooltip; empty state library/hierarchy `role=status`;
   outline `:focus-visible` oranye untuk item konteks/pie,
   tombol tutup modal, baris riwayat, seg.
7. **Registry tunggal dipertahankan**: bantuan pintasan tetap
   digenerate dari `SHORTCUTS` yang sama dengan dispatcher;
   tidak ada daftar shortcut kedua. Aturan typing target kini
   helper murni teruji (`isTypingTag`): input teks/angka/select/
   contenteditable tidak pernah tertangkap shortcut global.

Modul baru `src/studio/workflow-a11y.ts` (murni, tanpa DOM):
`clampMenuPosition`, `clampPieCenter`, `nextMenuIndex`,
`trapTabIndex`, `isTypingTag`. Test baru
`scripts/test-workflow-a11y.mjs`: **32 passed, 0 failed**.

## P12-7 Validasi final headless (dijalankan ulang tahap ini)

- **JS penuh: 2.276 passed, 0 failed, 35 suite** (seluruh
  `scripts/test-*.mjs`, termasuk regresi B1–B5: modal-transform
  69, circle-select 21, context-menu 24, pie-menu 26;
  Phase 9/10: hierarchy 154, nested-groups 48, templates 33,
  clipboard-box 38, export-preset 44, measurement 27,
  surface 34, shortcuts-history 394; Phase 11:
  collision-inspect 13; Phase 12: toolbar-inventory 81,
  pivot-snap 43, navigation 31, workflow-a11y 32).
- **`npx tsc --noEmit`: bersih.**
- **`npm run build`: lulus**; initial index 24,81 kB + CSS
  47,97 kB; lazy studio 279,68 kB, three-core 602,51 kB
  (gzip 151,46 kB, warning >500 kB tetap), three-examples
  89,87 kB.
- **Rust `npm run test:rust-linux`: 219 passed, 0 failed, 26 ignored** (stub linking
  Linux — bukan bukti GUI/WebView2/Windows).
- **`git diff --check`: bersih.**
- **Pawn**: `test:pawn` 253 passed termasuk byte-identical dan
  player literal; format ekspor tidak diubah Phase 12.
- Keenam script Windows Phase 12 `--structural-only`: exit 0
  semua (hanya membuktikan script terparse, bukan validasi
  Windows).

## Validasi Windows pending (di mesin Bent)

Prasyarat: aplikasi berjalan dengan
`$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'`
dan `npm run tauri dev`, lalu dari folder project:

```powershell
npm run validate:phase12-toolbar
npm run validate:phase12-pivot
npm run validate:phase12-snap
npm run validate:phase12-navigation
npm run validate:phase12-performance
npm run validate:phase12-workflow
```

`validate:phase12-workflow` (baru tahap ini) membuktikan di
WebView2 nyata: tooltip, bantuan dari registry (id baris ==
id registry), tool aktif, status bar, modal aria + Tab trap +
Esc, navigasi keyboard menu header/konteks, clamp menu konteks
di pojok, input typing tidak tertangkap, feedback + batal
persis transform modal, empty state; JSON + screenshot,
exit 0/1/2, scene uji unik dihapus, recovery dijawab Nanti.

**MANUAL REVIEW PENDING** — rasa workflow/visual (toolbar
ramping, pivot, snap, navigasi, a11y) menunggu penilaian Bent.

## Risiko tersisa

1. Fokus awal menu konteks/dialog mengubah aliran keyboard;
   script B4 lama dan kebiasaan Bent perlu bukti Windows.
2. Warning chunk three-core belum hilang (keputusan sadar,
   risiko duplikasi instance lebih buruk).
3. Performa FPS/draw call nyata menunggu
   `validate:phase12-performance` di Windows.
4. COL4 unsupported, open.mp BLOCKED (lihat laporan gabungan).

## File tahap ini

Dibuat: `src/studio/workflow-a11y.ts`,
`scripts/test-workflow-a11y.mjs`,
`scripts/validate-phase12-workflow.mjs`,
`PHASE_12_FINAL_REPORT.md`, `PHASE_11_12_FINAL_REPORT.md`.
Diubah: `src/ui/modal.ts`, `src/views/studio.ts`,
`src/styles/theme.css`, `package.json` (script
`test:workflow-a11y`, `validate:phase12-workflow`).
Tanpa migrasi baru (terakhir 0020), tanpa dependensi/CDN/API
baru, ekspor Pawn tidak disentuh.
