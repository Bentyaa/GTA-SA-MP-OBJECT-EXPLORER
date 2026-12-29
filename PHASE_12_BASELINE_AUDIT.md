# PHASE 12 BASELINE AUDIT — Blender Workspace (P12-0)

Tanggal: 29 Desember 2026 · Baseline: main `82aad73` + Phase 11 lokal
(belum push) · Audit sebelum perubahan P12-1.

## Kondisi komponen

| Komponen | Kondisi baseline | Temuan |
|---|---|---|
| Header menu File/Edit/Add/Object/Select/View | B1, semua item memanggil command lama | Tidak ada status checked/disabled; label statis (count clipboard/RB, label undo tidak tampil); tanpa aria-haspopup/expanded, Esc, hover-switch |
| Toolbar lama | 5 baris `control-row` di atas viewport (~170px) | **Redundan**: hampir semua tombolnya duplikat menu header, tool rail, atau shortcut; memakan area viewport |
| Tool rail kiri | 8 tombol (Box, Circle, Cursor, Move, Rotate, Scale, Transform, Measure) | Tanpa indikator tool aktif; tombol "Transform" duplikat persis Move |
| Outliner | Hierarchy + filter Visible/Locked + search | Sehat; tinggi stabil sejak fix Phase 10 |
| Properties | 5 tab ikon (Object/Transform/Material/Scene/Export) | Sehat; tab aktif terindikasi |
| Add Asset | Panel kiri, bisa dilipat | Kebutuhan khusus SA-MP, dipertahankan; filter 6 select memakan tinggi saat tab Objects |
| Status bar | Objek/dipilih/locked/RB/undo, status simpan, draw/tri/RAM | Sehat, statistik nyata |
| Viewport | Three.js, grid shader endless, pan kanan, orbit tengah | Sehat (B3) |
| Modal transform G/R/S | B2, axis/plane lock, input angka | Pivot multi = origin masing-masing (P12-2), snap tidak berlaku (P12-3) |
| Context menu | B4, klik kanan tanpa drag | Sehat |
| Pie menu Q/`~` | B5 | Sehat |
| Circle select | B3+B5, radius persisten | Sehat |
| Navigasi | Numpad, ortho nyata, frame/focus | Preset kamera Back/Left/Bottom/Iso hanya ada di toolbar lama, belum di menu View |
| Shortcut registry | Satu registry `src/studio/shortcuts.ts` (~56 definisi) | Sehat, tidak ada daftar kedua |

## Redundansi terukur (toolbar lama)

- Baris 1: Gizmo Move/Rotate/Scale = tool rail + W/E/R; Space, Snap
  on/off, nilai POS/ROT/SCL belum ada di menu.
- Baris 2: Grid/Axes = menu View; SIZE/STEP belum di menu; preset
  kamera 7 arah sebagian belum di menu; Fit = menu View + F.
- Baris 3: Undo/Redo/Duplikat/Salin/Tempel/Tempel Kamera/Template/
  Box/Circle/Ukur/Group/Ungroup/Hapus/Kunci/Pintasan/Scenes/Baru/
  Simpan/Save As/Import/RB/Penanda RB/Cek Scene/Export — semua sudah
  ada di menu header, kecuali label dinamis (count Tempel/RB, label
  undo/redo, disabled undo/redo) dan tombol Riwayat terpisah.
- Baris 4: Align/Distribute/Mirror/Array/Turunkan = menu Object;
  select sumbu/mode align + Snap Permukaan belum di menu.
- Baris 5: Bookmark select + 3 tombol, field Lompat XYZ + tombol,
  Grid Ikuti Kamera, Autosave on/off, status draft — belum di menu.

## Konflik & risiko

- Gesture: klik kanan context menu vs pan kanan sudah dipisah ambang
  drag (B4); tidak ada konflik baru.
- Shortcut: tidak ada konflik registry; input angka strip harus tetap
  tidak tertangkap shortcut global (perilaku lama dipertahankan).
- Panel besar: Add Asset 286px + Properties/Outliner 356px; breakpoint
  1280px ada, di bawah itu viewport menyempit — perlu breakpoint kecil.
- Performa: chunk `three-core` 602.511 B warning (P12-5); rebuild
  toolbar lama membuat ulang 5 baris DOM tiap refresh.
- A11y keyboard: menu header belum bisa Esc/arrow; tool rail tanpa
  aria-pressed; fokus menu item tidak terlihat khusus.

## Rencana P12

P12-1 toolbar/header (stage ini) → P12-2 pivot Median Point →
P12-3 modal snap → P12-4 navigasi → P12-5 performa/bundle →
P12-6 workflow/a11y → P12-7 validasi final. MANUAL REVIEW PENDING
untuk penilaian visual Bent.
