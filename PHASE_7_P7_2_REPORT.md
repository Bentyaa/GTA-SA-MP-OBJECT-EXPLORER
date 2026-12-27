# Phase 7 P7-2 — Material tekstur + warna (laporan implementasi)

> Status: terimplementasi di branch `phase7-planning`, belum di-push/merge,
> validasi Windows Bent menunggu (kompilasi pawncc ekspor bermaterial +
> lane visual in-game). Angka di bawah sintetis/headless Linux, bukan bukti
> aset nyata. Desain mengikuti `PHASE_7_PLAN.md` P7-2 dan
> `PAWN_COMPATIBILITY_AUDIT.md` §5.1–5.2. Tanpa material-text (P7-3),
> tanpa preview viewport (P7-4), tanpa dependensi/unduhan baru, aset
> read-only.

## Desain

- **Model scene**: `SceneItem.materials: MaterialSlot[]`
  (`src/studio/material.ts`, tipe di `src/lib/types.ts`). Slot
  `materialindex` 0–15 unik, `modelId` sumber tekstur (`0` = alpha,
  `-1` = warna saja, nama TXD/tekstur tak terpakai), `txdName`,
  `textureName`, `colorARGB` unsigned 32-bit (`0` = warna lama).
  Urutan kanonik terurut slot; clone/duplicate/AddItems/RemoveItems
  deep-copy slot (tidak berbagi objek).
- **Undo/redo/multi-select**: `MaterialCommand` (satu perubahan per
  objek, `mergeKey` untuk penggabungan edit, `affectsVisuals: false`
  karena preview viewport belum ada). Inspector multi-select menampilkan
  ringkasan slot per objek + tombol menerapkan material objek terpilih
  pertama ke semua terpilih sebagai satu command (satu undo).
- **Persistence — migrasi aditif `0012` diperlukan** karena scene memang
  disimpan di DB SQLite (`scenes`/`scene_objects`). Tabel baru
  `scene_object_materials` (FK cascade ke `scene_objects`,
  `UNIQUE(scene_object_id, slot)`, CHECK slot/modelId/colorARGB) dipilih
  atas kolom JSON: keunikan slot ditegakkan database dan duplikasi scene
  menyalin material dengan satu `INSERT ... SELECT`. Scene lama tanpa
  baris material termuat dengan daftar kosong; payload lama tanpa field
  `materials` tetap ter-deserialize (default serde + `itemFromRow`).
  Downgrade: build lama mengabaikan tabel; hanya re-save dari build lama
  yang menghapus baris material lewat cascade penghapusan objek.
- **Inspector**: editor slot per objek (tambah/hapus, ubah nomor slot,
  model sumber, TXD, tekstur, warna ARGB teks `0xAARRGGBB`/`#RRGGBB`/`0`
  + color picker RGB yang mempertahankan alpha). Panel katalog per slot:
  cari model sumber di katalog aplikasi (`explorerModels` lewat
  `searchLibrary`, mengisi modelId + txdName dari definisi IDE), lalu
  pilih tekstur dari isi TXD (`textureBrowser`). Input manual tetap ada
  dan tervalidasi; edit tidak valid ditolak dengan pesan, tidak
  diperbaiki diam-diam.
- **Exporter** (`src/studio/pawn.ts`): hanya objek bermaterial valid yang
  menangkap handle `new obj_<n> = Create…(…);` (penomoran berurutan
  khusus objek bermaterial), diikuti satu baris per slot terurut:
  `SetObjectMaterial(obj_n, slot, modelId, "txd", "texture", 0xAARRGGBB)`
  (samp), `SetPlayerObjectMaterial(playerid|literal, obj_n, …)` (player,
  mode playerid sama dengan panggilan create), dan
  `SetDynamicObjectMaterial(obj_n, …)` (streamer/streamer-ex). String
  Pawn di-escape (`\`, `"`, newline/CR/tab). Data material tidak valid
  tidak pernah di-emit: objek diekspor tanpa baris material + warning
  tercatat alasannya (sejalan perlakuan skala preview-only).
- **Byte-identik tanpa material**: baris panggilan objek tanpa material
  identik byte-per-byte dengan exporter pra-P7-2 di keempat target
  (dibuktikan test terhadap baseline yang ditangkap sebelum perubahan);
  output penuh hanya berbeda pada satu baris header yang memang diganti:
  pernyataan lama "material belum didukung" menjadi pernyataan benar per
  target (material diekspor sebagai fungsi target tersebut;
  material-text dan collision toggle tetap belum didukung). Catatan
  dialog ekspor Studio dan generator viewer diperbarui sejalan; generator
  satu objek viewer tidak mengatur material (diatur di inspector Studio).
- **Validasi script kompilasi**: `validate-pawn-compile` diperluas —
  varian `material` untuk keempat target (fixture structural + scene CDP
  nyata memberi objek uji 3 slot tekstur/warna/alpha lewat debug hook
  `setMaterials`), cek struktural fungsi/argumen/handle material, header
  baru. Di Linux hanya `--structural-only` yang dijalankan (16 file,
  0 kegagalan, tidak dikompilasi); artefak fixture tidak di-commit agar
  tidak menimpa bukti Windows.

## Test (Linux, sintetis/headless)

- `test:pawn` 160 lulus (126 lama + 34 P7-2: urutan parameter keempat
  target, slot terurut, handle hanya objek bermaterial + penomoran,
  mode playerid variabel, escaping, 9 kasus material invalid
  ditahan+warning, byte-identik baseline).
- `test:material` 47 lulus (validasi slot/modelId/ARGB, parse/format
  warna, clone/sort/deep-copy, row round-trip, scene lama tanpa field,
  cloneItem, undo/redo, bulk multi-select satu undo, remove-undo,
  mergeKey).
- `test:coords` 21, `test:hierarchy` 45, `test:phase5` 41,
  `test:runtime` 100 — semua lulus.
- `npm run build` lulus.
- `cargo check --tests` lulus (1 warning warisan `tests_glb.rs`);
  `cargo test --lib` **157 lulus, 0 gagal, 26 ignored**.
  Test Rust baru: material round-trip + duplikasi scene + cascade +
  re-save membersihkan slot, 9 kasus invalid ditolak tanpa persist,
  payload lama tanpa `materials`, migrasi 0011→0012 mempertahankan scene
  lama tanpa backfill.
- Lingkungan Linux tidak punya library sistem Tauri (webkit/soup);
  cargo dijalankan dengan stub pkg-config/library di `/tmp` hanya untuk
  check/linking test, seperti sesi Phase 6/7 sebelumnya. Tidak ada file
  stub di repo.

## Batasan / belum terbukti

- Kompilasi pawncc asli ekspor bermaterial dan tampilan tekstur/warna
  in-game (samp/streamer/player) menunggu validasi Windows Bent:
  `validate-pawn-compile` (sudah diperluas) + lane visual protokol
  terisolasi. Belum ada klaim terbukti di Windows/aset nyata.
- Semantik `SetDynamicObjectMaterial` untuk slot 0–15 dan modelId
  0/-1 belum terverifikasi khusus streamer (audit §5.1); aturan yang
  sama diterapkan ke semua target dan dinyatakan di header ekspor.
- Preview material di viewport belum ada (gerbang P7-4); material-text
  belum ada (gerbang P7-3); collision toggle tetap tidak dibuat.
- Katalog TXD bergantung indeks aplikasi: model sumber yang belum
  terimpor tidak muncul di pencarian katalog; input manual tervalidasi
  adalah jalurnya, dan keberadaan tekstur di server tidak diverifikasi
  aplikasi.
- Warna mengubah vertex lighting objek (audit §5.1) — perilaku game,
  bukan sesuatu yang diubah exporter.
