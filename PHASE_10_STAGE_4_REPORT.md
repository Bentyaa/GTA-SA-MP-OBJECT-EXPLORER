# Phase 10 Stage 4 — P10-6 Pencarian Asset Lanjutan + P10-7 Shortcut/Panel/Riwayat

Status: implementasi selesai di workspace, belum di-commit/push/merge.
Validasi Windows/WebView2 dan cargo Windows **pending Bent** — angka di
bawah adalah headless Linux, bukan bukti Windows.

## P10-6 Pencarian asset lanjutan

- Filter server-side di `explorer_models` (backend Rust, satu
  lintasan atas katalog, tanpa query DB per item, tanpa migrasi):
  kategori IDE, section IDE, status DFF/TXD/COL
  (`resolved`/`missing`/`unknown`), gabungan dengan query teks yang
  sudah ada; paginasi dan `total` jujur setelah semua filter.
  Nilai status/sort tak dikenal adalah error jujur, bukan filter yang
  diam-diam diabaikan; kategori/section tak cocok menghasilkan hasil
  kosong jujur.
- Kategori/section/status menggambarkan definisi **pemenang
  resolver** saja. Duplikat/kalah tidak dihapus dan tidak
  disembunyikan diam-diam: `ideDefinitions` tetap dilaporkan (badge
  "N definisi" di baris library) dan pencarian teks tetap cocok
  dengan definisi kalah.
- Status jujur dari indeks nyata: DFF `resolved` berarti entry DFF
  pemenang ada di katalog terpindai (definisi tanpa entry DFF memang
  tidak tampil di katalog library, jadi filter DFF `missing`/`unknown`
  menghasilkan kosong — dinyatakan apa adanya, tidak dikarang);
  TXD/COL dari relasi tersimpan pemenang (TXD tier nama IDE, COL
  body-valid), `null`/`unknown` = tanpa definisi IDE, bukan hilang.
  Relasi basi (P7-1c) dibadge "relasi basi".
- Urutan whitelist stabil dengan tiebreak nama entry: nama A–Z
  (default lama persis), nama Z–A, Model ID naik/turun (null selalu
  terakhir), ukuran naik/turun.
- Facets kategori + section (value + count) atas himpunan cocok query
  teks sebelum filter P10-6, termasuk `none` = tanpa IDE; UI
  mengisi pilihan filter dari facets itu dengan count-nya.
  `queryMs` waktu backend dilaporkan dan tampil di hitungan library.
- UI library: enam select (Kategori, Section, DFF, TXD, COL, Urut)
  hanya di tab Objects, badge kategori/section/TXD ✓✗?/COL ✓✗?/
  definisi/relasi basi di baris hasil. Favorites/Recent, mode letak,
  drag, dan ganti model tidak berubah jalurnya. Thumbnail tidak
  dikerjakan (P10-9 tetap dilewati).

## P10-7 Shortcut, panel bantuan, riwayat undo

- Registry tunggal `src/studio/shortcuts.ts` (25 entri): handler
  keyboard dan panel bantuan sama-sama dibangkitkan darinya, jadi
  isinya tidak bisa berbeda. Semua pintasan lama dipertahankan
  persis termasuk toleransi modifier-nya (mis. Ctrl+Shift+S tetap
  simpan, Ctrl+W tetap mode gizmo); Esc/R adalah entri konteks
  eksplisit (mode letak menang atas box select menang atas batal
  seleksi; R mode letak menang atas R gizmo skala).
- Baru: **H** sembunyi/tampil seleksi (satu undo, terkunci dilewati
  dan tidak pernah berubah), **L** kunci seleksi (buka kunci dari
  hierarchy, karena objek terkunci memang tidak bisa terpilih),
  **Ctrl+Shift+V** paste di kamera (Ctrl+V tetap paste in place,
  terdaftar), **?** panel bantuan.
- Guard sama seperti handler lama: modal memblokir semua termasuk
  Ctrl+S; saat mengetik di input/textarea/select hanya Ctrl+S yang
  lolos. Tidak ada pintasan yang menimpa pintasan OS/browser di luar
  yang sudah ada sebelumnya.
- Panel "Pintasan & Riwayat" (tombol `? Pintasan`/`Riwayat` di
  toolbar atau tombol `?`): daftar pintasan per grup dari registry,
  plus riwayat undo/redo dari label `history.ts` dengan posisi kini
  ditandai; klik entri melompat ke keadaan setelah operasi itu,
  klik "Awal" ke sebelum operasi pertama. `History.timeline()` +
  `jumpTo()` baru: lompat berurutan undo/redo, listener sekali di
  akhir (sync penuh), clamp rentang, posisi kini = no-op.

## File dibuat/diubah

- Baru: `src/studio/shortcuts.ts`, `scripts/test-shortcuts-history.mjs`,
  `scripts/validate-asset-search-shortcuts.mjs`, laporan ini.
- Diubah: `src-tauri/src/assets/explorer.rs`,
  `src-tauri/src/assets/tests_explorer.rs`, `src/lib/types.ts`,
  `src/studio/library.ts`, `src/studio/history.ts`,
  `src/views/studio.ts`, `src/styles/theme.css`, `package.json`
  (`test:shortcuts-history`, `validate:asset-search-shortcuts`).
- Migrasi database: **tidak ada** (tetap sampai 0017). Format Pawn,
  draft, dan proteksi ekspor tidak disentuh.

## Test (Linux headless, bukan bukti Windows)

- `test:shortcuts-history` **232 passed, 0 failed**: tiap entri
  registry cocok event sintetisnya, panel groups = registry, guard
  modal/typing untuk semua entri, prioritas Esc/R konteks,
  Ctrl+Shift+V ≠ Ctrl+V, H/L/?, nudge modifier, enumerasi konflik
  kombinasi (hanya shadow konteks eksplisit), timeline/jumpTo
  maju-mundur-clamp-no-op-listener-sekali, mergeKey satu entri.
- Seluruh JS: **1.598 passed, 0 failed** (Stage 3: 1.366 + 232
  baru; coords 21, pawn 253, material 74, phase5 42, hierarchy 154,
  runtime 170, guard 96, material-preview 79, export 5, transform
  57, arrange 61, placement 35, environment 65, pawn-import 55,
  scene-check 35, remove-building 32, viewport 28, clipboard-box 38,
  export-preset 44, remove-building-markers 22,
  shortcuts-history 232).
- `npx tsc --noEmit` bersih; `npm run build` lulus (peringatan
  chunk >500 kB lama, wilayah P10-13).
- Rust Linux **184 passed, 0 failed, 26 ignored** (stub linking
  Tauri; +5 test P10-6 filter kategori/section pemenang resolver,
  status resolved/missing/unknown, sort stabil, facets, gabungan
  query+filter+sort+paginasi). Cargo Windows pending Bent.
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0 tanpa menulis file, tanpa CDP exit 2
  tanpa laporan.

## Validasi Windows (siap, hasil pending)

Backend Rust berubah — restart aplikasi dulu. Aplikasi jalan port
9222, scene sekali pakai bersih (script membersihkan scene terbuka,
membuat+menghapus scene uji unik, prompt recovery dijawab Nanti,
autosave + filter library dipulihkan):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
npm run validate:asset-search-shortcuts
cd src-tauri
cargo test --lib
```

26 cek diharapkan LULUS exit 0: facets menjumlah ke total indeks
asli, filter kategori/section terbesar persis count facet-nya,
partisi status TXD = total, baris status cocok, urutan Model ID/
ukuran stabil, mode letak dari hasil filter + Esc, tab
Favorites/Recent, key event H/Ctrl+C/V/Ctrl+Shift+V/L/?, terkunci
tidak berubah oleh H, guard mengetik/modal, panel = registry,
riwayat lompat Awal→ujung, scene uji dihapus. Cargo diharapkan 184
passed. Bukti: `validation/asset-search-shortcuts-validation.json` +
`validation/asset-search-shortcuts.png`.

## Regression ditemukan/diperbaiki

- Run Rust Linux pertama gagal massal (112 passed/72 failed) karena
  `/tmp` tmpfs penuh oleh sisa fixture uji cargo run-run sebelumnya
  ("No space left on device"), bukan kegagalan kode. Sisa fixture
  uji proyek sendiri di `/tmp` dibersihkan, run ulang dengan TMPDIR
  di disk workspace: **184 passed, 0 failed**.
- Label L awalnya "Kunci/buka kunci" padahal objek terkunci tidak
  bisa terpilih sehingga buka kunci lewat seleksi mustahil; label
  diluruskan "Kunci seleksi (buka kunci dari hierarchy)".
- Tidak ada regression test lama lain yang gagal (1.598/1.598 JS,
  184/184 Rust Linux stub).

## Keterbatasan dan pengujian manual pending

- **Pending Windows**: hasil `validate:asset-search-shortcuts` +
  cargo Windows di mesin Bent belum ada; stage ini belum dinyatakan
  tervalidasi Windows. Angka queryMs pada indeks asli Bent (16.161
  definisi) baru terbukti dari run itu.
- **Pending manual Bent**: rasa filter library (enam select di pane
  sempit) dan panel pintasan/riwayat.
- Filter DFF `missing`/`unknown` selalu kosong karena katalog
  library hanya memuat entry DFF yang ada; definisi IDE tanpa DFF
  tidak tampil sebagai baris yang bisa diletakkan. Status TXD dari
  relasi tersimpan tier nama IDE — TXD yang hanya ketemu lewat
  basename/konten tidak dihitung "Ada" di filter ini (dinyatakan di
  UI: "relasi tersimpan").
- Lompat riwayat menandai scene dirty (konservatif) walau lompat
  kembali persis ke keadaan tersimpan manual.
