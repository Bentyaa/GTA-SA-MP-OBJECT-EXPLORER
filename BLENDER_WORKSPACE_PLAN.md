# Blender Workspace Restructure — Rencana & Status

Otorisasi Bent 29 Desember 2026: restruktur Mapping Studio ala
Blender B1–B5 berurutan tanpa persetujuan per tahap, di branch
`blender-workspace` dari main yang sudah berisi Phase 10
(merge `c2218d1`). Prinsip: kulit UI + gestur ala Blender, fondasi
tervalidasi (lock, undo, nested groups, template, material,
RemoveBuilding, resolver, clipboard, scene check, autosave/recovery,
preset/riwayat/folder ekspor, fingerprint, ekspor Pawn byte-identik,
player literal, guard produksi) tidak dibongkar. Tanpa dependensi/
CDN baru, tanpa migrasi untuk UI, tanpa format scene baru.

| Tahap | Isi | Status |
|---|---|---|
| B1 | Layout: tema Blender Dark + oranye, header menu File/Edit/Add/Object/Select/View, tool rail kiri, Outliner, Properties bertab Object/Transform/Material/Scene/Export, Add Asset lipat, status bar, responsif | Implementasi + headless selesai 29 Des 2026; validasi Windows pending (`npm run validate:blender-layout`) |
| B2 | Modal transform G/R/S + kunci sumbu X/Y/Z, bidang Shift+X/Y/Z, input angka, Enter/klik konfirmasi, Esc/klik kanan batal, satu undo, terkunci tidak berubah | Implementasi + headless selesai 29 Des 2026; validasi Windows pending (`npm run validate:blender-transform`) |
| B3 | Shortcut seleksi/view: A, Alt+A, B box, C circle, H, Alt+H, Shift+H; numpad 1/3/7/5/., Home; tengah-drag orbit, Shift+tengah pan, kanan-drag pan dipertahankan | Implementasi + headless selesai 29 Des 2026; validasi Windows pending (`npm run validate:blender-shortcuts`) |
| B4 | Menu klik kanan kontekstual; Shift+D duplikat+grab, X/Delete konfirmasi, M Collection, Shift+A Add, F2 rename, Ctrl+J grup, P pisah grup | Implementasi + headless selesai 29 Des 2026; validasi Windows pending (`npm run validate:blender-context-menu`) |
| B5 | Circle select final (radius persisten prefs, tambah/kurang, terkunci/tersembunyi, performa 5.000 pivot) + pie menu Q/`~` radial (klik/angka/huruf, terblokir saat modal/mengetik/dialog/mode) | Implementasi + headless selesai 29 Des 2026; validasi Windows pending (`npm run validate:blender-circle-pie`) |

Setiap tahap: test headless (JS/Rust/tsc/build/diff-check), script
validasi Windows CDP 9222 exit 0/1/2 dengan scene uji unik +
JSON/screenshot + interaksi nyata, laporan tahap, regression fitur
lama terkait, golden hash Pawn tetap identik. Merge ke main hanya
setelah B1–B5 lulus validasi Windows + penilaian manual Bent
(final regression headless: 2.072 passed / 30 suite, 29 Des 2026).

Yang sengaja tidak ditiru: Edit Mode mesh, modifier, shader/
geometry nodes, animasi, rendering. Collections = nested groups
P10-10 yang sudah ada.

Detail: `BLENDER_B1_LAYOUT_REPORT.md`, `BLENDER_B2_TRANSFORM_REPORT.md`,
`BLENDER_B3_SHORTCUTS_VIEW_REPORT.md`, `BLENDER_B4_CONTEXT_MENU_REPORT.md`, `BLENDER_B5_CIRCLE_PIE_REPORT.md`,
`BLENDER_WORKSPACE_FINAL_REPORT.md`,
`PHASE_10_REPORT_DAN_RENCANA_BLENDER.md` bagian 3–4.
