# PHASE 9 P9-1 — Hierarchy Safety (Lock + Pencarian Hierarchy)

Status: **implementasi selesai di workspace, belum di-commit/push,
menunggu validasi Windows Bent.** Urutan Phase 9 sesuai keputusan Bent:
P9-1 → P9-2 → P9-3 → P9-4 → P9-5 → P9-6 → P9-8 → P9-9; **P9-7
dilewati** (`PHASE_9_PLAN.md` sudah diperbarui).

## Yang dibuat

### Lock objek

- Field `locked` di `SceneItem` (`src/studio/model.ts`), tersimpan di
  scene lewat migrasi aditif **0014**
  (`scene_objects.locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0,1))`).
  Scene lama tanpa field/kolom terbuka utuh sebagai tidak terkunci;
  payload lama tanpa `locked` ter-deserialize sebagai `false`.
  Save/load/duplicate scene membawa status locked.
- Objek terkunci **tidak bisa dipilih** (klik hierarchy, klik viewport/
  picking, Ctrl+A, debug select — picking viewport melewati objek
  terkunci ke objek di belakangnya), **tidak bisa diubah** (gizmo,
  inspector transform/reset, rename, grup/ungroup, visibility,
  material), **tidak bisa diduplikat**, dan **tidak bisa dihapus** —
  lewat jalur mana pun: toolbar, shortcut keyboard, tombol baris
  hierarchy (dinonaktifkan), inspector, maupun debug hook.
- Penegakan berlapis: UI memfilter/menolak dengan toast, command layer
  (`src/studio/commands.ts`) melewati item terkunci di semua command
  mutasi, `SceneDoc.pruneSelection()` menjaga invarian seleksi, dan
  `Studio3D` menolak locked di `setSelection`/picking/gizmo.
- Cara mengunci: tombol 🔒 per baris hierarchy, tombol lock di header
  grup (kunci/buka semua anggota grup, ikon 🔓/🔐/🔒), tombol
  "🔒 Kunci" di toolbar dan inspector (tunggal + multi-select).
  Membuka kunci dari baris hierarchy atau header grup — objek
  terkunci memang tidak bisa dipilih, jadi inspector tidak pernah
  menampilkannya.
- Mengunci objek terpilih mengeluarkannya dari seleksi. Undo lock
  membuka kunci **dan memulihkan seleksi** sebelumnya; redo mengunci
  dan mengeluarkan lagi. Lock batch (multi/grup) satu langkah undo.
- Objek terkunci **tetap terekspor** pada scope "all". Scope
  "selected" tidak bisa memuatnya karena tidak bisa dipilih.
  Operasi level scene (scene baru, buka scene lain, hapus scene,
  duplicate scene) tidak diblokir lock — itu keputusan sadar, lock
  melindungi objek dari edit, bukan scene dari pengelolaan.

### Pencarian/filter hierarchy

- Bar filter di atas hierarchy: kotak cari + toggle **Visible** +
  toggle **🔒** (locked-only) + hitungan `cocok/total`.
- Query multi-token AND, case-insensitive, cocok ke nama instance,
  nama model, entry DFF, grup, dan Model ID persis (`966` atau
  `#966`; token ID bukan substring).
- Filter murni di `src/studio/hierarchy.ts`
  (`HierarchyFilter`, `filterHierarchyItems`,
  `buildHierarchyList(items, filter)`); header grup hanya tampil bila
  ada anggota cocok dan hitungannya adalah hitungan terfilter.
- Virtualisasi tidak berubah: daftar terfilter memakai window/spacer
  yang sama, seleksi dan scroll dipertahankan (scroll di-clamp bila
  daftar menyusut), fokus baris dipertahankan mekanisme lama. Filter
  adalah state tampilan saja — tidak menyentuh dokumen, seleksi,
  maupun undo history. Keadaan kosong terfilter dibedakan dari scene
  kosong ("Tidak ada objek yang cocok dengan filter hierarchy.").
- Debug hook baru: `toggleLock`, `setLocked`, `lockSelected`,
  `toggleGroupLock`, `hierarchyFilter`, `setHierarchyFilter`;
  `hierarchyInfo` kini melaporkan `filteredItems`, `filter`,
  `lockedCount`. `items()` membawa `locked`.

### Lainnya

- `scripts/bench-hierarchy.mjs` harness-nya basi sejak P7-4 (crash
  `itemMaterials` undefined sebelum perubahan ini); diperbaiki
  seperlunya dan ditambah pengukuran filter.
- Tidak ada dependensi baru, tidak ada CDN/API eksternal, aset GTA
  dan `D:\SERVER_SAMP_CEF` tidak disentuh.

## File yang berubah

- `src/studio/model.ts`, `src/studio/commands.ts` (LockCommand +
  guard), `src/studio/hierarchy.ts` (filter + tombol lock),
  `src/three/studio.ts` (picking/seleksi/gizmo vs locked),
  `src/views/studio.ts` (UI filter, guard semua jalur, debug hook),
  `src/lib/types.ts`, `src/styles/theme.css`
- `src-tauri/migrations/0014_phase9_scene_object_locked.sql` (baru),
  `src-tauri/src/db/migrations.rs`, `src-tauri/src/scenes.rs`,
  `src-tauri/src/col_index.rs` (satu asersi versi migrasi lama
  `== 13` yang memang harus ikut naik ke `LATEST_VERSION`)
- `scripts/test-hierarchy.mjs`, `scripts/bench-hierarchy.mjs`,
  `scripts/validate-hierarchy-safety.mjs` (baru), `package.json`
  (`validate:hierarchy-safety`), `PHASE_9_PLAN.md`

## Test (Linux, headless/sintetis — bukan bukti Windows)

- `test:hierarchy` **110 passed, 0 failed** (sebelumnya 59; +51 cek
  P9-1: filter nama/ID/grup/entry/visible/locked/kombinasi, daftar
  terfilter + grup, 5.000 objek locked-only/query tetap window
  < 200 baris, LockCommand batch/undo/redo/seleksi pulih, guard
  transform/rename/grup/visibility/material/delete/add pada item
  terkunci, round-trip row lama/baru, markup baris/header terkunci,
  picking Studio3D melewati locked dan `setSelection` menolak locked).
- Seluruh test JS: coords 21, pawn 253, material 74, phase5 42,
  hierarchy 110, runtime 170, guard 96, material-preview 79,
  export 5 — **total 850 passed, 0 failed**.
- `npm run build` lulus (peringatan chunk > 500 kB lama, bukan baru).
- Bench headless 5.000 objek (DOM palsu, batas bawah): flatten
  0,949 ms, filter query cocok-semua 1,866 ms, filter locked-only
  0,081 ms, window render 0,134 ms / 28 baris / 254 elemen.
- Rust Linux (`npm run test:rust-linux`, stub linking Tauri seperti
  P1-1 — bukan bukti GUI/WebView2): **167 passed, 0 failed,
  26 ignored** (166 sebelumnya + 1 test migrasi 0013→0014; round-trip
  scene kini ikut membuktikan `locked` persisten dan payload lama
  tanpa `locked` ter-load tidak terkunci). Run pertama menemukan satu
  asersi versi lama `== 13` di test migrasi col_index yang harus naik
  ke `LATEST_VERSION`; sudah diperbaiki, run ulang hijau.
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0 tanpa menulis file, tanpa CDP exit 2
  tanpa laporan.

## Validasi Windows (Bent)

Aplikasi berjalan dengan port CDP 9222 dan **scene sekali pakai**
(script membersihkan scene Studio yang terbuka, tidak menyimpan scene
pengguna; scene uji simpan/muat dibuat ber-nama unik lalu dihapus
lagi oleh script):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase9
git pull
npm run validate:hierarchy-safety
```

Opsional, untuk membuktikan objek terkunci tetap terekspor dengan
Model ID nyata entry yang dipakai:

```powershell
npm run validate:hierarchy-safety -- --model-id <Model ID nyata bistrobar.dff>
```

Yang diharapkan: semua cek `ok`, ringkasan scene besar
(count=5000, locked=50, rows < 200), `LULUS (exit 0)`, laporan
`validation\hierarchy-safety-validation.json` + screenshot
`validation\hierarchy-safety.png`. Tempel output lengkapnya.

Juga jalankan Rust di Windows (migrasi 0014 + round-trip locked):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER\src-tauri
cargo test --lib
```

## Belum terbukti / batas jujur

- Belum ada bukti Windows/WebView2 untuk P9-1 sampai script di atas
  dijalankan Bent; angka Linux di atas sintetis/headless.
- Picking viewport terbukti headless (raycast Studio3D) dan klik
  baris hierarchy dibuktikan script CDP; klik mouse nyata Bent di
  viewport pada objek terkunci tetap bukti manual yang disarankan.
- Cek ekspor objek terkunci hanya berjalan bila `--model-id` nyata
  diberikan; tanpa itu script melabelinya dilewati, bukan lulus.
- Lock per grup adalah aksi massal atas anggota grup saat ini, bukan
  properti grup persisten; objek baru yang masuk grup terkunci tidak
  otomatis terkunci (aksi grup lanjutan adalah P9-4).
- Downgrade ke build pra-P9-1 mengabaikan kolom `locked`; menyimpan
  ulang dari build lama menghilangkan status lock (pola yang sama
  seperti material P7-2).

## Koreksi run Windows pertama (2026-12-28)

Run pertama Bent: semua cek ok kecuali `FAIL groupLockAll`
(`groupUnlockAll` ok), exit 1; `cargo test --lib` Windows 167 passed.
Penyebabnya bug script, bukan produk: script membaca `item(c).group`,
padahal `d.items()` memetakan lewat `rowFromItem` yang menamai field
grup `groupName` (`group` hanya ada di SceneItem internal). Hasilnya
`groupName` undefined, `groupCreated` lulus semu (undefined !== "" dan
kedua sisi sama-sama undefined), dan `toggleGroupLock(undefined)` tidak
menemukan anggota sehingga tidak mengunci apa pun; `groupUnlockAll`
lulus semu karena keduanya memang tidak pernah terkunci. Script
diperbaiki membaca `groupName`, `groupCreated` kini menuntut string
non-kosong yang sama di kedua anggota, dan keadaan grup dicatat di
notes laporan. Asersi `groupLockAll` tidak dilonggarkan. Menunggu run
ulang Windows Bent.
