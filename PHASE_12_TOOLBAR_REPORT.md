# PHASE 12 TOOLBAR REPORT — P12-1 Toolbar & Header Finalization

Tanggal: 29 Desember 2026 · Status: headless lulus, validasi Windows
pending (`npm run validate:phase12-toolbar`), MANUAL REVIEW PENDING.
Tidak commit/push (push sekali di akhir rangkaian).

## Yang berubah

Toolbar lama lima baris di atas viewport **dihapus**. Penggantinya:

1. **Header menu sebagai pusat command** — File/Edit/Add/Object/
   Select/View, kini dengan status dinamis: item toggle bercentang
   ✓ (`menuitemcheckbox` + `aria-checked`), label dinamis (count
   Tempel, count RemoveBuilding, label Undo/Redo), Undo/Redo
   disabled saat kosong, `aria-haspopup`/`aria-expanded`, Esc
   menutup + fokus kembali, ArrowDown masuk ke item, hover pindah
   menu saat satu menu terbuka (perilaku Blender).
2. **Tool rail dengan status aktif** — Box/Circle/Cursor/Move/
   Rotate/Scale/Measure menyala (aksen oranye + `aria-pressed`)
   mengikuti mode nyata. Tombol duplikat "Transform" menjadi
   **Grab (G)** modal move; jumlah tombol tetap 8 (script B1 tetap
   valid).
3. **Satu strip pengaturan ramping** (satu baris, scroll horizontal
   bila sempit) hanya untuk field stateful: nilai Snap POS/ROT/SCL,
   Grid SIZE/STEP, sumbu + mode Tata, bookmark kamera + tombolnya,
   field Lompat XYZ + tombol, status draft autosave. Tinggi strip
   ±34px menggantikan ±170px lima baris — viewport bertambah luas.
4. **Add Asset panel dipertahankan** apa adanya, bisa dilipat dari
   Add/View menu.
5. Breakpoint ≤900px: panel menyempit, label scene header disembunyikan.

## Inventaris command lama → rumah baru

| Baris lama | Command | Rumah baru |
|---|---|---|
| 1 | Move/Rotate/Scale gizmo | Tool rail + Object menu ✓ + W/E/R |
| 1 | Space World/Local | Object menu ✓ |
| 1 | Snap on/off | Object > Snap Gizmo ✓ |
| 1 | Nilai POS/ROT/SCL | Strip pengaturan |
| 2 | Grid on/off, Axes | View menu ✓ |
| 2 | Grid SIZE/STEP | Strip pengaturan |
| 2 | Kamera Front/Right/Top | View menu (Numpad 1/3/7) |
| 2 | Kamera Back/Left/Bottom/Iso | View menu (baru) |
| 2 | Fit | View menu + F |
| 3 | Undo/Redo (+label, disabled) | Edit menu dinamis + Ctrl+Z/Y |
| 3 | Duplikat/Salin/Tempel(+count)/Tempel Kamera | Edit menu + shortcut |
| 3 | Template | Add menu |
| 3 | Box/Circle/Ukur | Select menu ✓ + tool rail + B/C |
| 3 | Group/Ungroup/Hapus/Kunci | Object/Edit menu + shortcut |
| 3 | Pintasan, Riwayat | Edit menu (dua item) + ? |
| 3 | Scenes/Baru/Simpan/Save As/Import/Export | File menu + Ctrl+S |
| 3 | RemoveBuilding (+count) | Add menu dinamis |
| 3 | Penanda RB | View menu ✓ |
| 3 | Cek Scene | Object menu |
| 4 | Sumbu Tata, mode Align | Strip pengaturan |
| 4 | Align/Distribute/Mirror/Array/Turunkan | Object menu |
| 4 | Snap Permukaan | Object menu ✓ |
| 5 | Bookmark select + Ke/+/Hapus | Strip pengaturan |
| 5 | Lompat XYZ + tombol | Strip pengaturan |
| 5 | Grid Ikuti Kamera | View menu ✓ |
| 5 | Autosave on/off | File > Autosave draft ✓ |
| 5 | Status draft | Strip pengaturan (kanan) |

Tidak ada fungsi hilang: inventaris diuji headless
`test:toolbar-inventory` **81 passed** (setiap command lama punya
marker rumah baru, lima baris lama tidak ada, registry shortcut
tetap tunggal) dan di Windows oleh `validate:phase12-toolbar`
(strip ramping ≤64px, inventaris id menu, toggle Grid/Snap nyata
lewat menu, status aktif tool rail, Esc menu, Add Asset, screenshot
workspace penuh, exit 0/1/2; structural-only exit 0 terverifikasi).
Script lama `validate-studio.mjs` diperbarui membuka File menu
(bukan tombol toolbar) tanpa melonggarkan assertion.

## Hasil test headless

- Seluruh suite JS `test:*` (32 suite): **2.166 passed, 0 failed**
  (termasuk toolbar-inventory 81, modal-transform 69, circle 21,
  context-menu 24, pie 26, shortcuts-history 390, pawn 253).
- `tsc --noEmit` bersih; `npm run build` lulus (warning chunk
  three-core 602.511 B lama tetap, urusan P12-5).
- `git diff --check` bersih. Ekspor Pawn tidak disentuh; tanpa
  migrasi/dependensi/CDN baru; B1–B5 dipertahankan.

## File

Dibuat: `PHASE_12_BASELINE_AUDIT.md`, `PHASE_12_TOOLBAR_REPORT.md`,
`scripts/test-toolbar-inventory.mjs`,
`scripts/validate-phase12-toolbar.mjs`.
Diubah: `src/views/studio.ts` (menu dinamis, tool rail aktif, strip
pengaturan, hook `blenderLayout` diperluas), `src/styles/theme.css`
(strip, tool aktif, menu disabled/focus, breakpoint 900px),
`scripts/validate-studio.mjs` (selector File menu), `package.json`
(`test:toolbar-inventory`, `validate:phase12-toolbar`).

## Pending

- Validasi Windows/WebView2 `validate:phase12-toolbar` oleh Bent.
- MANUAL REVIEW PENDING: rasa workspace satu strip + menu.
