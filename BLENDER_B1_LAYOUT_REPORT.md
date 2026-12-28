# B1 — Blender Workspace Layout: Laporan

Tanggal: 29 Desember 2026 · Branch: `blender-workspace` (publikasi oleh parent)
Status: implementasi + test headless selesai; **validasi Windows/WebView2
masih pending** (script siap, belum dijalankan di mesin Bent).

## Tujuan

Layout Mapping Studio ala Blender tanpa membongkar fondasi tervalidasi:
header menu, tool rail kiri, Outliner kanan atas, Properties bertab
kanan bawah, panel Add Asset yang bisa dilipat, status bar, tema
Blender Dark + aksen oranye `#e87d0d`.

## Implementasi

- **Tema Blender** ter-scope `.blender-shell`: bg `#232323`, panel
  `#2d2d2d`, panel bertingkat abu-abu, seleksi/fokus oranye
  `#e87d0d`, teks abu-abu terang/redup. Variabel CSS lama dipakai
  ulang (override di scope shell), bukan sistem warna kedua.
- **Header menu** File/Edit/Add/Object/Select/View: dropdown nyata,
  klik luar menutup, setiap item memanggil command lama yang sama
  (new/open/save/import/export, undo/redo/copy/paste/duplicate/
  delete, template/RemoveBuilding, group/ungroup/lock/arrange/
  drop/check, box/measure, fit/grid/axes/marker/panel). Nama scene
  + indikator tersimpan/belum di kanan header (sinkron dengan label
  Outliner lama). Baris toolbar lama **tidak dihapus** — tidak ada
  command yang hilang; menu adalah pintu masuk ala Blender ke
  handler yang sama.
- **Tool rail kiri vertikal**: Select Box, Cursor (keluar mode
  Box/Ukur), Move, Rotate, Scale, Transform, Annotate/Measure —
  ikon + tooltip, terhubung ke `setBoxSelectMode`, `setMeasureMode`,
  `setMode` yang sudah ada.
- **Outliner**: Scene Hierarchy lama berganti judul Outliner; nested
  groups, mata ◉/○, kunci 🔒, search/filter, drag reorder tetap;
  tinggi tetap `min(320px,40vh)` min 170px (perbaikan cek manual
  29 Des dipertahankan, tidak bisa nol).
- **Properties bertab**: rel ikon vertikal Object/Transform/
  Material/Scene/Export. Section inspector lama ditandai
  `data-prop-tab` (header+model=Object, transform=Transform,
  material=Material); tab Scene/Export baru berisi hitungan nyata
  (objek/terkunci/RemoveBuilding/bookmark, preset + jumlah riwayat)
  dan tombol command lama. Ganti tab hanya toggle visibilitas;
  handler edit tidak berubah.
- **Add Asset**: Object Library lama berganti judul, bisa dilipat
  dari menu Add/View (`setAddAssetCollapsed`); search, filter
  P10-6, drag, click-to-place tetap.
- **Status bar**: footer lama dipertahankan (objek, terpilih,
  terkunci, RemoveBuilding, undo terakhir, status simpan/draft,
  draw/tri/RAM nyata dari renderer).
- **Responsif**: grid `286px 44px 1fr 356px`, di bawah 1280px
  `230px 40px 1fr 300px`; panel lipat menjadi kolom 0.
- **Hook validasi baru**: `blenderLayout()`, `setPropTab()`,
  `setAddAssetCollapsed()`, `openBlenderMenu()`; `viewportInfo()`
  kini melaporkan `gizmoMode`. Hook lama tidak berubah.

Tidak ada dependensi/CDN baru, tidak ada migrasi, tidak ada format
scene baru, `pawn.ts` tidak disentuh (ekspor byte-identik), lock/
undo/autosave/recovery tidak diubah perilakunya.

## File dibuat/diubah

Baru: `scripts/validate-blender-layout.mjs`,
`BLENDER_B1_LAYOUT_REPORT.md`, `BLENDER_WORKSPACE_PLAN.md`.
Diubah: `src/views/studio.ts`, `src/three/studio.ts`
(`viewportInfo.gizmoMode`), `src/styles/theme.css`, `package.json`
(script `validate:blender-layout`).

## Test headless (Linux, 29 Des 2026)

- `npx tsc --noEmit`: bersih.
- `npm run build`: lulus (warning chunk three-core lama tetap ada).
- `test:hierarchy` 154 passed, `test:viewport` 28 passed,
  `test:shortcuts-history` 237 passed, `test:placement` 35 passed,
  semua 0 failed.
- `validate-blender-layout.mjs`: `--structural-only` exit 0,
  `--help` exit 0, `node --check` lulus, `git diff --check` bersih.

## Validasi Windows (pending, jujur)

Belum dijalankan. Bent menjalankan setelah pull branch
`blender-workspace`, aplikasi port 9222, scene sekali pakai:

```powershell
npm run validate:blender-layout
```

12 cek diharapkan LULUS exit 0: scene unik, menu lengkap, tool rail,
tinggi Outliner > 100 + baris, tab Properties lengkap, menu buka/
tutup klik luar, tab berganti, edit transform bekerja, mode tool
rail translate/rotate/scale, Add Asset lipat/buka, status bar,
scene uji dihapus. Bukti `validation/blender-layout-validation.json`
+ `blender-layout.png`.

## Keterbatasan

- Baris toolbar lama masih tampil di atas viewport (menu header
  adalah pintu tambahan); perampingan toolbar menyusul bila Bent
  setuju setelah melihat layout B1 — disengaja agar tidak ada
  command yang hilang di tahap layout.
- Ikon tool/tab memakai glyph teks, bukan ikon vektor Blender.
- Rasa layout, kepadatan, dan warna adalah penilaian manual Bent;
  script hanya membuktikan struktur dan interaksi.
