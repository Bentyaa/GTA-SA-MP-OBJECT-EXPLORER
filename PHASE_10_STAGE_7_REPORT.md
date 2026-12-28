# Phase 10 Stage 7 — P10-11 Group Templates/Prefabs

Status: implementasi selesai di workspace, belum di-commit/push/merge.
Validasi Windows/WebView2 **pending Bent** — angka di bawah adalah
headless Linux (Rust stub-linking), bukan bukti Windows.

## Model data (keputusan inti)

- Template menyimpan **persis** payload clipboard P10-2
  (`gtoe-object-clipboard` v1) sebagai JSON: properti objek lengkap,
  material deep-copy, transform relatif terhadap jangkar centroid,
  struktur grup bersarang P10-10. Tidak ada format template kedua.
  Menyimpan memakai `serializeClipboard`, memuat memvalidasi ulang
  dengan `parseClipboardPayload`, menyisipkan memakai
  `buildPasteItems` yang sama dengan paste.
- Migrasi aditif **0019** (`0019_group_templates.sql`): tabel global
  baru `group_templates` (nama unik case-insensitive, payload_json,
  object_count, timestamp). Template persisten lintas scene dan sesi,
  tidak terikat scene, tidak ikut terhapus saat scene dihapus. Scene
  lama tidak disentuh dan tetap terbuka; tabel mulai kosong.
- Backend baru `src-tauri/src/templates.rs` memvalidasi bentuk payload
  saat simpan **dan** saat muat (format/versi, anchor, 1–5.000 item,
  field numerik finite, entryName, modelId, materials array, jalur
  grup bersarang valid, batas 8 MB). Payload rusak ditolak jujur,
  termasuk baris rusak yang sudah tersimpan — dilaporkan, tidak
  dibuang/diperbaiki diam-diam. Nama duplikat ditolak, tidak pernah
  menimpa template lama diam-diam.

## Yang dibuat

- Modul murni `src/studio/templates.ts`: validasi nama (kosong/>80/
  karakter kontrol ditolak), cek nama duplikat, serialize seleksi
  (terkunci dilewati + terhitung; kosong/semua terkunci = null),
  parse payload tersimpan, builder sisipan, ringkasan jujur
  (objek/grup/material).
- UI: tombol toolbar **Template…** membuka dialog daftar template:
  simpan seleksi sebagai template (prompt nama ber-validasi),
  per template **Sisipkan di Kamera** (jangkar di target kamera,
  susunan relatif utuh) dan **Di Tempat** (posisi tersimpan persis),
  **Rename**, **Hapus** (konfirmasi; hanya baris template, scene dan
  objek yang sudah disisipkan tidak terpengaruh). Payload rusak
  tampil berlabel dan tombol sisipnya nonaktif.
- Sisipan membuat instance baru: id baru, nama unik terhadap scene +
  sesama sisipan, **tidak terkunci**, terpilih, satu
  `AddItemsCommand` = **satu undo** untuk seluruh sisipan. Objek
  terkunci tidak ikut tersimpan ke template; RemoveBuilding data
  scene dan tidak ikut (dinyatakan di dialog).
- IPC: `group_template_list/save/rename/delete` (commands.rs, lib.rs,
  wrapper `src/lib/scenes.ts`, tipe `GroupTemplateRow`).
- Debug hook validasi: `templateInfo/saveTemplate/insertTemplate/
  renameTemplate/deleteTemplate/openTemplatesDialog`.

## File dibuat/diubah

- Baru: `src/studio/templates.ts`, `src-tauri/src/templates.rs`,
  `src-tauri/migrations/0019_group_templates.sql`,
  `scripts/test-templates.mjs`, `scripts/validate-templates.mjs`,
  laporan ini.
- Diubah: `src/views/studio.ts` (dialog, simpan/sisip/rename/hapus,
  tombol toolbar, debug hook), `src/lib/scenes.ts` + `src/lib/types.ts`
  (wrapper + tipe), `src-tauri/src/commands.rs` (4 command),
  `src-tauri/src/lib.rs` (modul + registrasi),
  `src-tauri/src/db/migrations.rs` (registrasi 0019, LATEST_VERSION
  19, test migrasi), `src-tauri/src/scenes.rs` (wrapper publik
  validasi jalur grup, aturan yang sama), `package.json`
  (`test:templates`, `validate:templates`).
- Tanpa dependensi baru, tanpa CDN, format Pawn tidak berubah, draft
  tidak menimpa simpan manual.

## Test (headless Linux, bukan bukti Windows)

- `test:templates` **33 passed, 0 failed**: nama kosong/>80/kontrol
  ditolak + trim, duplikat nocase, serialize model clipboard persis
  (format/versi, anchor, grup bersarang, terkunci dilewati, material
  deep-copy), parse roundtrip + penolakan bukan-JSON/format lain/
  versi lain/items kosong/item rusak/material invalid, sisip kamera
  relatif utuh + nama unik + terbuka + grup/material utuh, sisip di
  tempat persis, ringkasan, satu undo/redo sisipan lewat command
  nyata.
- Seluruh JS: **1.713 passed, 0 failed** (24 suite; Stage 6 1.680 +
  33 baru). Regression clipboard-box 38, nested-groups 48,
  hierarchy 154, pawn 253 termasuk di dalamnya, semua hijau.
- Build (`tsc --noEmit && vite build`) lulus; peringatan chunk
  >500 kB lama tetap ada (urusan P10-13).
- Rust Linux stub-linking (`npm run test:rust-linux`): **191 passed,
  0 failed, 26 ignored** (Stage 6 186 + 4 test template + 1 test
  migrasi 0018→0019: tabel template mulai kosong, objek scene lama
  utuh). Stub linking bukan bukti GUI/WebView2; cargo Windows
  pending.
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0 tanpa menulis file, tanpa CDP exit 2
  tanpa laporan.

## Validasi Windows (pending Bent)

Satu perintah, aplikasi jalan port 9222, scene sekali pakai bersih
(script membersihkan scene terbuka, membuat dua scene uji unik +
template uji unik lalu menghapusnya, prompt recovery dijawab Nanti).
Backend berubah (migrasi 0019), jadi restart aplikasi dulu agar
migrasi jalan:

```powershell
npm run validate:templates
cd src-tauri; cargo test --lib
```

Diharapkan LULUS exit 0, 21 cek: setup grup bersarang, template
tersimpan, payload clipboard v1 + grup/material, duplikat nama
ditolak, scene A tersimpan, sisip kamera ke scene lain (jumlah,
relatif, grup, material, terbuka+terpilih), sisip di tempat persis +
nama unik, satu undo/redo, dialog menampilkan template, rename,
hapus template tanpa menyentuh scene, scene B tersimpan, kedua scene
uji terhapus. Bukti: `validation/templates-validation.json` +
`validation/templates.png`. Cargo Windows diharapkan 191 passed.

## Regression ditemukan/diperbaiki

- Tidak ada regression test lama yang gagal (1.713/1.713 JS,
  191/191 Rust stub). Tidak ada perbaikan regression yang diperlukan
  di stage ini.
- Keputusan desain yang dinyatakan: template bersifat global (bukan
  per scene) sesuai tujuan "disisipkan ke scene mana pun"; menyimpan
  nama yang sudah ada ditolak, bukan menimpa — untuk memperbarui
  template, hapus yang lama lalu simpan ulang. Sisipan tidak
  membawa RemoveBuilding (data scene, sama seperti copy-paste).

## Keterbatasan / belum terbukti

- Belum ada bukti WebView2/Windows untuk stage ini; script di atas
  pending dijalankan Bent, termasuk cargo Windows dan migrasi 0019
  pada database Bent yang sebenarnya.
- Penilaian manual Bent atas dialog Template (rasa simpan/sisip/
  rename/hapus) pending.
- Template lama setelah perubahan model data di masa depan:
  payload versi lain ditolak jujur saat dimuat, belum ada migrasi
  payload antar versi (belum diperlukan, v1 satu-satunya versi).
