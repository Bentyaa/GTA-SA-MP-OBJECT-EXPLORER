# B5 — Circle Select Final + Pie Menu: Laporan

Tanggal: 29 Desember 2026 · Branch: `blender-workspace`
(head sebelum B5: `365236f`; commit B5 oleh parent)
Status: implementasi + headless selesai; **validasi Windows pending**
(`npm run validate:blender-circle-pie`).

## Yang dikerjakan

- **Circle select hardening** (di atas B3): radius kini **persisten
  di prefs** (`circleRadius`, bawaan 60 px) — roda mouse mengubah
  radius dan menyimpannya lewat event `onCircleRadiusChange`,
  masuk mode berikutnya memakai radius terakhir; hook
  `setCircleRadius` juga menyimpan. Kriteria tetap pivot
  terproyeksi (bukan bounding box), klik/seret menambah,
  Shift+seret mengurangi, terkunci + tak terlihat + belakang kamera
  dilewati, Esc/klik kanan membatalkan sapuan berjalan dan keluar
  mode (seleksi sapuan selesai tetap, pola Blender). Test headless
  ditambah: 5.000 pivot, hasil tanpa terkunci/tersembunyi, sapuan
  <50 ms, remove banyak objek, add idempoten.
- **Pie menu Q / `~`** (`src/studio/pie-menu.ts` model murni +
  wiring view): menu radial di posisi kursor terakhir di viewport
  (tengah viewport bila belum ada). Dengan seleksi 8 item ala
  Blender (barat/timur/selatan/utara/diagonal): Move, Rotate,
  Scale, Duplicate+Grab, Hide/Show, Lock, Focus Selected, Delete
  (merah). Tanpa seleksi hanya aksi aman: Add Asset, Select All,
  Frame All, Open Properties (Scene) — tidak ada item mutasi,
  objek terkunci tidak pernah terpilih sehingga tidak terwakili.
  Aksi memakai runner yang sama persis dengan menu konteks B4
  (`runObjectMenuAction`), bukan implementasi kedua. Akses: klik
  mouse, tombol angka 1–8, huruf (G/R/S/D/H/L/F/X), Esc/Q/`~`
  membatalkan, klik di luar membatalkan. **Tidak pernah membuka**
  saat modal transform, mengetik, dialog terbuka, atau mode
  letak/box/circle/ukur (`pieMenuBlocked` murni, alasan
  dikembalikan ke hook). Registry P10-7 mendapat `pie-menu` (Q) dan
  `pie-menu-tilde` (`~`) di grup Edit; panel `?` mengikuti otomatis;
  Q/`~` tidak punya klaim lama. Saat pie terbuka, kunci
  digit/huruf/Esc dicegat sebelum registry seperti modal transform,
  jadi tidak ada kunci menjalankan dua perintah.
- Hook validasi: `pieMenuInfo`, `openPieMenu(x?, y?)`,
  `runPieMenuAction(id)` — menggerakkan handler asli.

## File dibuat/diubah

Baru: `src/studio/pie-menu.ts`, `scripts/test-pie-menu.mjs`,
`scripts/validate-blender-circle-pie.mjs`, laporan ini,
`BLENDER_WORKSPACE_FINAL_REPORT.md`.
Diubah: `src/views/studio.ts`, `src/three/studio.ts` (event radius),
`src/studio/shortcuts.ts`, `src/styles/theme.css`, `package.json`
(`test:pie-menu`, `validate:blender-circle-pie`),
`scripts/test-circle-select.mjs`, `scripts/test-shortcuts-history.mjs`,
`BLENDER_WORKSPACE_PLAN.md`.
Tidak disentuh: `pawn.ts`, backend/Rust, migrasi, format scene.

## Test headless (Linux, 29 Des 2026)

- `test:pie-menu` **26 passed** (item seleksi/kosong persis, digit/
  hotkey/sudut unik, Hide/Show, kunci digit/huruf, semua alasan
  blokir).
- `test:circle-select` **21 passed** (17 lama + banyak objek/
  performa/remove/idempoten).
- `test:shortcuts-history` **390 passed** (2 entri B5, tanpa konflik
  kombinasi, panel = registry).
- **Seluruh suite JS: 2.072 passed, 0 failed, 30 suite** (final
  regression B1–B5; baseline Phase 10: 1.776 / 26 suite).
- `npx tsc --noEmit` bersih; `npm run build` lulus (warning chunk
  three-core lama tetap); `git diff --check` bersih pada file B5.
- Script validasi: `node --check` lulus, `--structural-only` dan
  `--help` exit 0.

Rust tidak berubah di B1–B5 (tanpa backend/migrasi), cargo tidak
dijalankan ulang; baseline Windows Phase 10 (194 passed) tetap
berlaku untuk backend yang sama.

## Validasi Windows (pending, jujur)

`npm run validate:blender-circle-pie` dengan aplikasi berjalan CDP
9222 dan scene sekali pakai: circle seret mouse asli menambah banyak
objek tanpa terkunci/tersembunyi, Shift+seret mengurangi, radius
persisten antar-mode, Esc keluar, pie Q item seleksi persis +
screenshot, Esc batal tanpa aksi, digit Hide + undo, `~` + huruf
Focus, klik Lock, pie kosong aman, pie terblokir saat circle dan
modal transform, klik luar batal, scene uji dihapus. Exit 0/1/2;
exit 2 bukan lulus.

## Batasan / risiko tersisa

- Pie menu membuka di kursor terakhir di viewport, bukan mengikuti
  gerakan flick ala Blender penuh; item dipilih klik/angka/huruf.
- Circle select tetap kriteria pivot, bukan bounding box.
- Rasa radius, posisi pie di tepi jendela (item bisa keluar layar
  bila kursor di sudut), dan gestur di WebView2 belum terbukti
  sampai validasi Windows + cek manual Bent.
