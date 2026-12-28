# Blender Workspace Restructure — Laporan Final B1–B5

Tanggal: 29 Desember 2026 · Branch: `blender-workspace`
(dari main berisi Phase 10, merge `c2218d1`)
Status: **implementasi + headless B1–B5 selesai; validasi Windows
dan penilaian manual Bent pending untuk kelima tahap. Belum layak
merge sebelum keduanya masuk.**

## Ringkasan per tahap

| Tahap | Isi | Commit |
|---|---|---|
| B1 | Layout: tema Blender Dark + oranye `#e87d0d`, header menu File/Edit/Add/Object/Select/View, tool rail kiri, Outliner kanan atas (tinggi stabil), Properties bertab Object/Transform/Material/Scene/Export, Add Asset lipat, status bar, responsif | `b0b8599` |
| B2 | Modal transform G/R/S + kunci sumbu X/Y/Z, bidang Shift+X/Y/Z, input angka persis, Enter/klik konfirmasi, Esc/klik kanan batal persis, satu undo, terkunci tidak berubah | `77fbbfe` |
| B3 | Shortcut seleksi/view: A, Alt+A, B box, C circle (Shift kurang, roda radius), H/Alt+H/Shift+H, numpad 1/3/7/5/. (ortho nyata), Home; tengah orbit, Shift+tengah pan, kanan pan dipertahankan | `224e6a1` |
| B4 | Menu klik kanan kontekstual (single/many/terkunci aman/kosong, kanan-seret tetap pan); Shift+D duplikat+grab, X/Delete konfirmasi, M Collection, Shift+A Add, F2, Ctrl+J, P | `365236f` |
| B5 | Circle select final (radius persisten prefs, banyak objek, performa) + pie menu Q/`~` radial (klik/angka/huruf, Esc/klik luar batal, terblokir saat modal/mengetik/dialog/mode) | pending push parent |

Detail: `BLENDER_B1_LAYOUT_REPORT.md`,
`BLENDER_B2_TRANSFORM_REPORT.md`,
`BLENDER_B3_SHORTCUTS_VIEW_REPORT.md`,
`BLENDER_B4_CONTEXT_MENU_REPORT.md`,
`BLENDER_B5_CIRCLE_PIE_REPORT.md`, `BLENDER_WORKSPACE_PLAN.md`.

## Fondasi yang dipertahankan

Lock/unlock, undo/redo batch, multi-select, nested groups =
Collections (tanpa struktur kedua), template, material
texture/color/text, RemoveBuilding + penanda, resolver + pencarian
asset, clipboard antar-scene, scene validation, autosave/recovery,
preset/riwayat/folder ekspor, fingerprint + perlindungan timpa,
ekspor Pawn byte-identik (`pawn.ts` tidak disentuh B1–B5), player
literal, guard `SERVER_SAMP_CEF`. Tanpa dependensi/CDN baru, tanpa
migrasi, tanpa format scene baru, tanpa perubahan backend/Rust di
B1–B5 (cargo tidak dijalankan ulang; baseline Windows Phase 10
194 passed tetap untuk backend yang sama). Semua shortcut lewat
registry P10-7 yang sama; panel `?` = registry.

## Angka test headless final (Linux, 29 Des 2026)

- **Seluruh suite JS: 2.072 passed, 0 failed, 30 suite**
  (Phase 10: 1.776 / 26; tambahan B1–B5: modal-transform 69,
  circle-select 21, context-menu 24, pie-menu 26, shortcuts-history
  390, viewport 31, dan regression semua suite lama hijau).
- `npx tsc --noEmit` bersih; `npm run build` lulus (satu warning
  chunk vendor three-core 602.511 B dari Phase 10 tetap, jujur
  belum hilang); `git diff --check` bersih pada file B5.

## Validasi Windows (run pertama Bent 29 Des 2026, rerun pending)

Bent menjalankan kelima script di Windows WebView2. Fitur lulus
hampir semua; kegagalan seluruhnya di script validasi, bukan produk:

- layout: `toolRailPresent`/`toolRailModes` — script B1 mengharap
  7 tombol, B3 menambah Circle Select jadi 8 dan indeks
  Move/Rotate/Scale bergeser; script kini memilih tombol per judul.
- transform + circle-pie: semua cek fitur lulus.
- shortcuts: `middleDragOrbit`/`shiftMiddlePan`/`rightDragPanKept`
  — klik kanan keluar circle membuka menu konteks B4 di atas
  canvas, seret kamera berikutnya mengenai menu; script kini
  menutup menu dulu dan mencatatnya.
- context-menu: `rightClickSingleMenu` — item menu benar, titik
  klik pivot bisa tertutup geometri tetangga; script kini mencari
  titik yang `pickAt`-nya benar mengenai objek uji dan mencatat
  kind/selected.
- `testSceneDeleted` gagal di kelima script: `scene_delete`
  mengembalikan jumlah baris terhapus (angka), script mengharap
  boolean `true`; assertion kini angka >= 1 dan hasil dicatat.
  Scene uji 94–98 sebenarnya terhapus.

Perbaikan script di atas menunggu rerun Bent; belum diklaim lulus.
Headless bukan bukti WebView2. Urutan menjalankan (aplikasi jalan,
CDP 9222, scene sekali pakai, `git pull` di branch
`blender-workspace` dulu):

```powershell
npm run validate:blender-layout
npm run validate:blender-transform
npm run validate:blender-shortcuts
npm run validate:blender-context-menu
npm run validate:blender-circle-pie
```

Masing-masing exit 0/1/2, scene uji unik dibuat lalu dihapus,
JSON + screenshot di `validation/`, prompt recovery dijawab Nanti
(draft Bent tidak disentuh). Exit 2 = prasyarat, bukan lulus.
Setelah itu cek manual rasa gestur: layout/tema, G/R/S + angka,
circle radius, menu klik kanan, pie Q.

## Batasan jujur

- Bukan Blender penuh: tanpa Edit Mode mesh, modifier, shader,
  animasi — sengaja, di luar mapping SA-MP.
- Align/box/circle kriteria pivot, bukan bounding box; snap/drop
  permukaan scene/grid, bukan tanah GTA asli; mirror chirality
  tidak tereproduksi di game (scale tidak diekspor).
- Pie menu di kursor terakhir viewport; item bisa keluar tepi
  layar bila kursor di sudut.
- open.mp tetap menunggu qawno Bent; COL4 nol sampel.

## Rekomendasi

Merge `blender-workspace` ke main **hanya setelah** kelima script
validasi Windows lulus, bukti ter-commit Bent, dan penilaian manual
cocok. Kegagalan script diperbaiki di branch ini dan divalidasi
ulang, seperti pola Phase 10. Phase 11/12 tidak dimulai dari sini.
