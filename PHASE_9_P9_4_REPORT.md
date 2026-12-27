# PHASE 9 P9-4 — Advanced Groups

Status: **selesai di workspace Muse, belum di-commit/push, menunggu
validasi Windows Bent**. Branch tujuan: `phase9`.

## Yang dibuat

- **Rename grup** dari header (tombol ✎ atau klik ganda header):
  nama kosong, nama sama, dan nama grup lain ditolak — rename tidak
  pernah menggabungkan dua grup diam-diam. Anggota terkunci tetap di
  nama lama (grup terbelah secara jujur), jumlah yang dilewati
  dilaporkan di toast. Satu `GroupCommand` = satu undo.
- **Collapse/expand** per grup (chevron ▸/▾ di header): state
  tampilan saja, tidak disimpan ke scene, tidak masuk undo, dibersihkan
  saat scene berganti. Grup ter-collapse hanya menyumbang baris
  header ke daftar virtual; urutan dokumen, seleksi, dan ekspor tidak
  berubah. Saat filter/pencarian aktif collapse diabaikan untuk
  render agar hasil pencarian tetap terlihat (state-nya dipertahankan
  dan berlaku lagi setelah filter dibersihkan). Reveal satu objek
  (klik viewport) membuka grupnya.
- **Aksi per grup** dari header (muncul saat hover): klik nama =
  pilih anggota tidak terkunci, ◉/○ visibility, ✎ rename, ⧉
  duplicate (salinan membentuk grup baru `"<nama> copy"`, offset
  +2/+2, material deep-copy, salinan terpilih), ⊟ ungroup, ✕ delete,
  dan 🔒 lock grup yang sudah ada sejak P9-1. Semua aksi melewati
  anggota terkunci dan melaporkan jumlah yang dilewati; masing-masing
  satu command = satu undo (duplicate/delete memakai
  `AddItemsCommand`/`RemoveItemsCommand` yang sama dengan jalur
  seleksi).
- **Drag reorder** HTML5 dalam hierarchy virtual:
  - Seret baris objek ke baris lain: objek mengambil grup baris
    tujuan (seret antar grup; drop ke baris tanpa grup = ungroup)
    dan mendarat tepat sebelum/sesudahnya menurut separuh pointer.
  - Seret baris objek ke header grup: masuk grup sebagai anggota
    terakhir.
  - Seret header grup ke header/baris grup lain: blok anggota pindah
    utuh sebelum/sesudah blok tujuan. Grup beranggota terkunci
    **ditolak** dipindah (aksi grup tidak boleh menggerakkan anggota
    terkunci), dengan toast penjelasan.
  - Objek terkunci tidak bisa diseret; drop di sampingnya tidak
    mengubah apa pun tentang objek terkunci itu.
  - Indikator drop (garis atas/bawah/into), auto-scroll saat drag
    dekat tepi daftar, seleksi dan posisi scroll dipertahankan.
  - Satu `ReorderCommand` baru (urutan sebelum/sesudah + perubahan
    grup) = satu undo mengembalikan urutan dan grup sekaligus;
    `affectsVisuals = false` karena hanya urutan/tag yang berubah.

Logika murni di `src/studio/hierarchy.ts` (`groupSummaries`,
`validateGroupRename`, `buildRenameGroupChanges`,
`buildUngroupChanges`, `buildGroupVisibilityChanges`,
`uniqueGroupCopyName`, `computeItemDrop`, `computeItemDropOnGroup`,
`computeGroupDrop`, `dropPositionFromOffset`, collapse di
`buildHierarchyList`), command di `src/studio/commands.ts`, UI +
debug hook (`groupInfo`, `renameGroup`, `toggleGroupCollapsed`,
`setGroupCollapsed`, `selectGroup`, `toggleGroupVisibility`,
`duplicateGroup`, `deleteGroup`, `ungroupGroup`,
`moveItemInHierarchy`, `moveGroupInHierarchy`) di
`src/views/studio.ts`, CSS di `src/styles/theme.css`.
Tanpa migrasi, tanpa dependensi baru, Rust tidak berubah.

## Angka (Linux headless/sintetis, bukan bukti Windows)

- `test:hierarchy` **154 passed, 0 failed** (110 → 154, +44 cek
  P9-4: collapse termasuk 5.000 objek = 1 baris logis dan filter
  mengabaikan collapse, ringkasan grup, rename/ungroup/visibility
  skip locked, drop objek antar grup/ke header, drop grup termasuk
  penolakan beranggota terkunci, `ReorderCommand` undo/redo,
  markup header/baris draggable).
- Seluruh JS **1.012 passed, 0 failed**
  (21+253+74+42+154+170+96+79+5+57+61).
- Build lulus (peringatan chunk lama). `git diff --check` bersih.
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0, tanpa CDP exit 2 tanpa laporan.

## Validasi Windows Bent

Setelah parent push ke branch `phase9`; aplikasi berjalan dengan
port 9222 dan scene sekali pakai (script membersihkan scene Studio
yang terbuka, tidak disimpan):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase9
git pull
npm run validate:advanced-groups
```

Script membuktikan rename + penolakan clash/kosong, collapse vs
filter/ekspor/chevron DOM, aksi grup skip locked satu undo, drag
HTML5 sintetis (DragEvent + DataTransfer lewat handler nyata) pada
baris objek dan header grup, grup beranggota terkunci menolak
pindah, dan collapse 5.000 objek = 1 baris logis. Hasil:
`validation\advanced-groups-validation.json` +
`validation\advanced-groups.png`. Tempel output lengkapnya.

## Belum terbukti

- Bukti WebView2/Windows apa pun untuk P9-4 (menunggu run di atas).
- Drag dengan mouse fisik Bent dan prompt rename manual (script
  memakai event sintetis pada handler yang sama + debug hook).
- Nested group tetap tidak ada (keputusan Bent masih terbuka di
  rencana); grup tetap datar satu level.

## File untuk snapshot push

`src/studio/hierarchy.ts`, `src/studio/commands.ts`,
`src/views/studio.ts`, `src/styles/theme.css`,
`scripts/test-hierarchy.mjs`, `scripts/validate-advanced-groups.mjs`,
`package.json`, `PHASE_9_P9_4_REPORT.md`.
(Diff lokal file lama juga memuat sisa Phase 8/9 sebelumnya yang
sudah ter-push sebagai snapshot — isi file saat ini yang benar.)
