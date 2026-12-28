# Phase 10 Stage 6 — P10-10 Nested Groups

Status: implementasi selesai di workspace, belum di-commit/push/merge.
Validasi Windows/WebView2 **pending Bent** — angka di bawah adalah
headless Linux (Rust stub-linking), bukan bukti Windows.

## Model data (keputusan desain)

- Jalur grup bersarang disimpan sebagai string jalur pada tag grup
  objek yang sudah ada (`group` frontend / kolom `group_name` /
  draft JSON / payload clipboard P10-2), segmen dipisah karakter
  unit-separator U+001F (`src/studio/groups.ts`). Nama grup datar
  pra-P10-10 tidak punya pemisah, jadi scene lama terbuka sebagai
  tepat satu grup tingkat atas dengan nama identik — termasuk nama
  berisi `/` atau ` / ` yang tetap satu daun. Tidak ada format
  payload yang berubah; clipboard yang sama menjadi fondasi P10-11.
- Migrasi aditif **0018** (`0018_nested_groups.sql`): tabel baru
  `scene_groups` (scene_id cascade, path, name, parent_path, depth)
  mematerialkan pohon grup per scene. Migrasi memetakan setiap grup
  datar lama menjadi baris tingkat atas; backend membangun ulang
  tabel dari jalur objek (leluhur termasuk) dalam transaksi simpan
  manual yang sama, menyalinnya saat duplikat scene, dan cascade
  saat scene dihapus. Jalur tidak valid (segmen kosong, kedalaman
  > 8, karakter kontrol) ditolak backend dan frontend, tidak
  disimpan diam-diam.
- Siklus mustahil secara konstruksi jalur dan ditolak beralasan pada
  nest/drag: grup tidak bisa dipindah ke dirinya/subgrupnya, bentrok
  nama saudara ditolak (tidak menggabungkan diam-diam), kedalaman
  maksimal 8 tingkat.

## Yang dibuat

- Modul murni baru `src/studio/groups.ts`: segmen/daun/induk/kedalaman,
  jalur tampilan `Rumah / Lantai 1 / Dapur`, parse jalur tampilan,
  at-or-below, leluhur, validasi/sanitasi, remap subpohon.
- Hierarchy pohon (`src/studio/hierarchy.ts`): header untuk setiap
  node (leluhur tanpa anggota langsung termasuk), anggota langsung
  lalu subgrup rekursif, indentasi per kedalaman, hitungan header
  rekursif. Collapse leluhur menyembunyikan seluruh subpohon; filter
  mengabaikan collapse seperti sebelumnya dan cocok terhadap jalur
  tampilan. Scene datar lama render identik. Virtualisasi tetap:
  flatten 5.000 objek bersarang teruji < 100 ms dan jendela DOM
  terbatas.
- Semua aksi grup rekursif satu undo, anggota terkunci di subgrup
  mana pun dilewati dan terhitung: rename daun (bentrok saudara
  ditolak, nama daun sama di induk lain boleh), collapse, pilih,
  visibility, lock, duplicate (subpohon tersalin ke saudara
  `… copy` dengan struktur relatif utuh), delete, ungroup
  (anggota langsung + subgrup naik satu tingkat), drag reorder
  blok subpohon (terkunci di subgrup menolak, siklus ditolak),
  item drop ke header subgrup.
- Buat/pindah bersarang dari UI: tombol header ＋ subgrup dari
  seleksi, ⤵ pindah ke dalam grup lain (prompt jalur), ⤴ naik satu
  tingkat; Ungroup seleksi naik satu tingkat (tingkat atas menjadi
  tanpa grup, perilaku lama). Reveal objek membuka semua leluhur.
  Inspector menampilkan jalur grup.
- Ekspor: komentar `// Group: Rumah / Lantai 1 / Dapur` menyatakan
  jalur; format baris panggilan Pawn tidak berubah, grup datar
  komentarnya identik seperti sebelumnya. Impor membaca komentar
  jalur kembali menjadi grup bersarang (round-trip teruji).
- Clipboard P10-2 membawa jalur bersarang apa adanya; payload rusak
  dengan jalur tidak valid disanitasi menjadi tanpa grup. Box
  select/arrange/scene-check bekerja per objek/seleksi sehingga
  struktur grup terbawa tanpa perubahan jalur.
- Debug hook validasi: `nestGroup`, `promoteGroup`,
  `groupSelectedInto`; `groupInfo` kini memuat ringkasan rekursif
  (name/parent/depth/directIds).

## File dibuat/diubah

- Baru: `src/studio/groups.ts`,
  `src-tauri/migrations/0018_nested_groups.sql`,
  `scripts/test-nested-groups.mjs`,
  `scripts/validate-nested-groups.mjs`, laporan ini.
- Diubah: `src/studio/hierarchy.ts` (pohon + aksi rekursif),
  `src/views/studio.ts` (aksi nest/promote/subgrup, wiring header,
  reveal leluhur, inspector jalur, debug hook),
  `src/studio/model.ts` (komentar model), `src/studio/pawn.ts`
  (komentar jalur), `src/studio/pawn-import.ts` (parse jalur),
  `src/studio/clipboard.ts` (sanitasi jalur),
  `src-tauri/src/scenes.rs` (validasi jalur, rebuild pohon saat
  simpan, salin saat duplikat, test), `src-tauri/src/db/migrations.rs`
  (registrasi 0018, LATEST_VERSION 18, test migrasi), `package.json`
  (`test:nested-groups`, `validate:nested-groups`).
- Tanpa dependensi baru, tanpa CDN, format Pawn tidak berubah,
  draft tidak menimpa simpan manual.

## Test (headless Linux, bukan bukti Windows)

- `test:nested-groups` **48 passed, 0 failed**: helper jalur, nama
  datar berisi ` / ` tetap daun, pohon/row order/hitungan rekursif,
  collapse leluhur, filter, scene datar lama identik, rename bentrok
  saudara vs daun sama induk lain, nest siklus/clash/kedalaman,
  promote, ungroup promosi, copy saudara, visibility rekursif,
  drag siklus/terkunci/subpohon, item drop subgrup, satu undo/redo,
  terkunci tidak termutasi GroupCommand, clipboard round-trip +
  sanitasi, ekspor komentar jalur + impor round-trip, flatten
  5.000 bersarang terbatas.
- Seluruh JS: **1.680 passed, 0 failed** (23 suite; Stage 5 1.632 +
  48 baru). Regression hierarchy 154, pawn 253, clipboard-box 38,
  arrange 61, scene-check 35 termasuk di dalamnya, semua hijau.
- Build (`tsc --noEmit && vite build`) lulus; peringatan chunk
  >500 kB lama tetap ada (urusan P10-13).
- Rust Linux stub-linking (`npm run test:rust-linux`): **186 passed,
  0 failed, 26 ignored**, termasuk test baru migrasi 0017→0018
  (grup datar lama menjadi baris tingkat atas identik, objek utuh)
  dan simpan/duplikat/cascade/tolak-jalur-tidak-valid pohon grup.
  Stub linking bukan bukti GUI/WebView2; cargo Windows pending.
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0 tanpa menulis file, tanpa CDP exit 2
  tanpa laporan.

## Validasi Windows (pending Bent)

Satu perintah, aplikasi jalan port 9222, scene sekali pakai bersih
(script membersihkan scene terbuka, membuat scene uji unik lalu
menghapusnya, prompt recovery dijawab Nanti). Backend berubah
(migrasi 0018), jadi restart aplikasi dulu agar migrasi jalan:

```powershell
npm run validate:nested-groups
cd src-tauri; cargo test --lib
```

Diharapkan LULUS exit 0, 26 cek: nest/undo/redo, siklus ditolak,
promote, subgrup dari seleksi, rename rekursif skip locked,
select/visibility rekursif, collapse leluhur, header subgrup
berindentasi, duplikat subpohon, ungroup promosi, hapus subgrup,
drag siklus ditolak, ekspor jalur grup, scene uji unik
simpan/muat ulang jalur persisten + grup datar utuh, scene uji
terhapus. Bukti: `validation/nested-groups-validation.json` +
`validation/nested-groups.png`. Cargo Windows diharapkan 186 passed.

## Regression ditemukan/diperbaiki

- Test migrasi baru sempat gagal compile (borrow `stmt` vs
  `apply(&mut conn)`); diperbaiki dengan `drop(stmt)`, lalu Rust
  hijau penuh. Tidak ada regression test lama yang gagal.
- Keputusan desain yang dinyatakan: grup kosong tidak persisten
  (sama seperti grup datar sebelumnya — grup ada karena anggotanya);
  subgrup dibuat dari seleksi atau dengan menyarangkan grup yang
  ada. Nama daun berisi ` / ` diekspor apa adanya; impor komentar
  seperti itu membacanya sebagai jalur bersarang (ambiguitas
  komentar lama, dinyatakan jujur).

## Keterbatasan / belum terbukti

- Belum ada bukti WebView2/Windows untuk stage ini; script di atas
  pending dijalankan Bent, termasuk cargo Windows dan migrasi 0018
  pada database Bent yang sebenarnya.
- Penilaian visual indentasi/rasa drag header bersarang oleh Bent
  pending. Drag header ke header tetap reorder; menyarangkan lewat
  tombol ⤵/prompt jalur, bukan drop ke tengah header.
- Template P10-11 belum dibuat; model clipboard/jalur grup ini
  fondasinya.
