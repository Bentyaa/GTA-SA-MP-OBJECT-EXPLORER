# Blender B4 — Context Menu + Object Workflow

Tanggal: 29 Desember 2026 · Branch: `blender-workspace`
(head sebelum B4: `224e6a1`; commit B4 oleh parent)
Status: implementasi + headless selesai; **validasi Windows pending**
(`npm run validate:blender-context-menu`).

## Yang dikerjakan

- **Menu klik kanan viewport** (`src/studio/context-menu.ts` model
  murni + wiring di `src/views/studio.ts`): klik kanan tanpa seret
  (≤4 px) membuka menu; **kanan-seret tetap pan** tanpa menu
  (OrbitControls tidak diubah, view hanya mengamati pointer).
  Klik kanan objek belum terpilih memilihnya dulu (pola Blender).
  Konteks: satu objek / banyak / objek terkunci / area kosong.
  Item: Move (G), Rotate (R), Scale (S), Duplicate+Grab (Shift+D),
  Rename (F2, nonaktif untuk banyak), Move to Collection (M),
  Join Grup (Ctrl+J, nonaktif <2), Separate (P, nonaktif tanpa
  grup), Hide/Show (H), Lock (L), Focus Selected, Open Properties
  (tab Object; Scene untuk kosong/terkunci), Delete (X, merah).
  Area kosong: Add Asset, Select All, Frame All, Properties Scene.
  **Objek terkunci: hanya Unlock, Fokus/Outliner, Properties** —
  tidak ada item mutasi. Menu tertutup klik di luar / klik kiri;
  tidak membuka saat modal transform (klik kanan membatalkan modal,
  B2), mode letak/box/circle/ukur, atau dialog terbuka.
- **Shortcut objek via registry P10-7** (panel `?` otomatis sama):
  - `Shift+D` duplikat lalu langsung Grab modal. Duplikat = satu
    undo, konfirmasi Grab = undo kedua; **batal Grab mempertahankan
    duplikat** di tempat (pola Blender, dicatat jujur). Material
    deep-copy + transform dipertahankan oleh `duplicateSelection`
    yang sama (offset +2 seperti duplikat lama).
  - `X` dan `Delete`/`Backspace` sekarang **konfirmasi dulu**
    (`confirmAction` yang sudah ada), lalu `RemoveItemsCommand`
    yang sama, satu undo. Saat modal transform, X tetap kunci
    sumbu (feedModalKey mengonsumsi lebih dulu). Menu Edit dan
    menu konteks memakai jalur konfirmasi yang sama.
  - `M` Move to Collection: dialog daftar nested group yang ada
    (dengan jumlah anggota) + "(Tanpa grup)" + nama Collection
    baru bersarang ("Rumah / Dapur"); satu `GroupCommand` undo;
    terkunci dilewati. Bukan sistem Collection baru.
  - `Shift+A` membuka panel Add Asset + fokus pencarian library.
  - `F2` rename objek terpilih (prompt rename yang sama).
  - `Ctrl+J` join seleksi ke grup baru (aturan lama min. 2 objek,
    sama seperti Ctrl+G).
  - `P` separate seleksi dari grup satu tingkat (sama seperti
    Ctrl+Shift+G).
  - Guard mengetik/modal registry berlaku: M/P/X tidak bocor ke
    kolom teks.
- Menu header Edit/Add/Object diperbarui menunjuk handler B4 yang
  sama; tidak ada command lama dihapus.
- Hook validasi: `contextMenuInfo`, `openContextMenuAt`,
  `closeContextMenu`, `runContextMenuAction`, `duplicateAndGrab`,
  `deleteSelectionWithConfirm`, `moveSelectionToCollection`,
  `openAddAssetMenu` — semua menggerakkan handler asli.

## File dibuat/diubah

Baru: `src/studio/context-menu.ts`,
`scripts/test-context-menu.mjs`,
`scripts/validate-blender-context-menu.mjs`,
`BLENDER_B4_CONTEXT_MENU_REPORT.md`.
Diubah: `src/views/studio.ts`, `src/studio/shortcuts.ts`,
`src/styles/theme.css`, `package.json`
(`test:context-menu`, `validate:blender-context-menu`),
`scripts/test-shortcuts-history.mjs`,
`scripts/test-modal-transform.mjs` (X di luar modal kini delete-x),
`BLENDER_WORKSPACE_PLAN.md`.
Tidak disentuh: `pawn.ts`, backend/Rust, migrasi, format scene.

## Test headless (Linux, 29 Des 2026)

- `test:context-menu` **24 passed** (model single/many/locked/
  empty, item mutasi tidak ada untuk terkunci, ambang klik vs seret)
- `test:shortcuts-history` **382 passed** (7 entri B4, X modal vs
  delete, shadow modal 12 terhitung persis, tanpa konflik kombinasi)
- `test:hierarchy` 154, `test:nested-groups` 48,
  `test:modal-transform` 69, `test:clipboard-box` 38,
  `test:material` 74 — semua 0 failed
- `tsc --noEmit` bersih, `npm run build` lulus (warning chunk
  three-core lama tetap), `git diff --check` bersih
- Script validasi: `--structural-only` dan `--help` exit 0

## Validasi Windows (pending, di mesin Bent)

`npm run validate:blender-context-menu` (aplikasi jalan, CDP 9222,
scene sekali pakai): klik kanan asli menu single + screenshot,
kanan-seret pan tanpa menu, menu many/empty, Shift+D duplikat+Grab
angka 5+Enter dengan material utuh dan undo bertahap, X batal,
Delete hapus + undo/redo, M Collection bersarang, P separate,
Ctrl+J join + undo, F2 rename, Shift+A Add Asset + fokus, menu
terkunci persis [unlock, focus, properties] + unlock dari menu,
scene uji dihapus. Exit 0/1/2, JSON + PNG di `validation/`.
Belum dijalankan — tidak diklaim lulus.

## Batasan / risiko

- Pie menu Q/`~` belum (B5, hanya bila aman).
- Menu konteks hanya di viewport; Outliner/library belum punya
  menu klik kanan sendiri.
- Delete dengan konfirmasi mengubah perilaku lama Delete/
  Backspace yang langsung menghapus — disengaja sesuai spek B4,
  undo tetap tersedia.
- Shift+D dua langkah undo (duplikat, lalu Grab), bukan satu —
  sesuai pola Blender dan dicatat di panel bantuan.
