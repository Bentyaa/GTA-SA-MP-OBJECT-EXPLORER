# Phase 7 P7-3 — Material-text (laporan implementasi)

> Status: terimplementasi di branch `phase7-planning` di atas P7-2
> (`2de5330`), belum di-push/merge, validasi Windows Bent menunggu
> (kompilasi pawncc ekspor material-text + lane visual teks in-game).
> Angka di bawah sintetis/headless Linux, bukan bukti aset nyata.
> Desain mengikuti `PHASE_7_PLAN.md` P7-3 dan
> `PAWN_COMPATIBILITY_AUDIT.md` §5.1. Tanpa preview viewport (P7-4),
> tanpa dependensi/unduhan baru, aset read-only.

## Desain

- **Model scene**: slot material kini berjenis — `kind: "texture"`
  (P7-2, juga default payload lama tanpa `kind`) atau `kind: "text"`,
  slot 0–15 unik lintas jenis. Slot teks: `text`, `materialSize`
  (nilai `OBJECT_MATERIAL_SIZE_*` 10–140), `fontFace`, `fontSize`,
  `bold`, `fontColorARGB`, `backColorARGB`, `textAlignment`
  (0 kiri/1 tengah/2 kanan); field yang hilang mengambil default
  terdokumentasi (256x128, Arial, 24, bold, font `0xFFFFFFFF`, latar
  `0`, kiri). Clone/duplicate/undo/redo/multi-select memakai jalur
  P7-2 yang sama (deep-copy, satu command per edit).
- **Validasi batas — ditolak tercatat, tidak terpotong**: teks
  ≤2048 karakter **dan** ≤2048 byte UTF-8 (string Pawn adalah byte;
  1025 karakter 2-byte = 2050 byte ditolak dengan angka persisnya),
  `fontSize` bilangan bulat 0–255 (256 ditolak), `materialSize` harus
  salah satu 14 konstanta, font tidak kosong ≤64, warna ARGB,
  alignment 0/1/2, karakter kontrol selain newline/tab ditolak,
  kind tak dikenal ditolak. Berlaku sama di `material.ts`, backend
  `scenes.rs`, dan CHECK migrasi. Teks kosong sah (mengosongkan isi
  slot).
- **Persistence — migrasi aditif `0013`**: kolom baru di tabel
  `scene_object_materials` (`kind`, `text`, `material_size`,
  `font_face`, `font_size`, `bold`, `font_color_argb`,
  `back_color_argb`, `text_alignment`), bukan tabel baru, jadi
  keunikan slot lintas jenis tetap ditegakkan `UNIQUE` yang ada dan
  duplikasi scene tetap satu `INSERT ... SELECT`. Baris P7-2 menjadi
  `kind='texture'` dengan default teks; scene lama termuat utuh;
  teks disimpan verbatim (spasi tepi tidak di-trim). Downgrade:
  build lama mengabaikan kolom baru; hanya re-save dari build lama
  yang menghapus slot teks lewat cascade yang sama seperti P7-2.
- **Perbaikan bug laten P7-2 yang ditemukan test baru**: serde
  `rename_all = "camelCase"` membuat `color_argb` terserialisasi
  sebagai `colorArgb`, padahal frontend membaca `colorARGB` — warna
  material senyap ter-reset melewati IPC Tauri. Kini
  `colorARGB`/`fontColorARGB`/`backColorARGB` di-rename eksplisit
  (ejaan camelCase lama diterima sebagai alias deserialize), dengan
  test serialisasi.
- **Inspector**: tombol "+ Tambah slot tekstur" / "+ Tambah slot
  teks", pemilih jenis per slot (ganti jenis = slot default jenis
  baru, satu undo), editor teks (textarea tanpa `maxlength` agar
  tidak memotong diam-diam + penghitung karakter/byte langsung),
  select ukuran material, font, font size 0–255, alignment, bold,
  warna font/latar ARGB + color picker. Edit tidak valid ditolak
  toast dengan alasannya.
- **Exporter** (`src/studio/pawn.ts`): handle capture sama seperti
  P7-2 (hanya objek bermaterial, `obj_<n>` berurutan), satu baris
  per slot terurut campuran jenis. Urutan parameter sesuai audit
  §5.1: samp `SetObjectMaterialText(obj_n, "teks", slot, size,
  "font", fontSize, bold, fontColor, backColor, align)`, player
  `SetPlayerObjectMaterialText(playerid|literal, obj_n, "teks",
  slot, …)`, streamer/streamer-ex
  `SetDynamicObjectMaterialText(obj_n, slot, "teks", size, …)` —
  `materialindex` sebelum teks, beda dari bawaan. Semua parameter
  ditulis eksplisit; `materialSize` numerik + komentar nama konstanta
  (`// OBJECT_MATERIAL_SIZE_256x128`) agar tetap terkompilasi walau
  include target tidak mendefinisikan konstantanya.
- **Escaping string Pawn**: `\`, `"`, newline/CR/tab di-escape;
  persen tetap literal (string biasa, bukan format string);
  non-ASCII diekspor apa adanya sebagai UTF-8 **dan dinyatakan**
  lewat warning tercatat per slot (hasil di server bergantung
  encoding file sumber saat pawncc). Data material tidak valid
  (termasuk teks/fontSize lewat batas) tidak pernah di-emit: objek
  diekspor tanpa baris material + warning tercatat alasannya.
- **Byte-identik tanpa material**: baris panggilan objek tanpa
  material identik byte-per-byte dengan exporter pra-P7-2 di
  keempat target (test baseline yang sama); output penuh hanya
  berbeda pada satu baris header yang diganti benar (material +
  material-text diekspor per target; collision toggle tetap belum
  didukung). Slot tekstur P7-2 tidak regresi (test eksak P7-2 tetap
  lulus, termasuk di samping slot teks). Catatan dialog ekspor
  Studio dan generator viewer diperbarui sejalan.
- **Validasi script kompilasi**: `validate-pawn-compile` diperluas —
  varian `material-text` keempat target (fixture structural + scene
  CDP nyata: objek uji kini 4 slot tekstur/warna/alpha/teks, teks
  validasi memuat quote/backslash/newline/persen), cek struktural
  fungsi/jumlah argumen/urutan parameter material-text per target,
  `argCount` kini sadar string literal (koma di dalam teks tidak
  dihitung pemisah argumen), header baru. Di Linux hanya
  `--structural-only` dijalankan (20 file, 0 kegagalan, tidak
  dikompilasi); artefak fixture tidak di-commit.

## Test (Linux, sintetis/headless)

- `test:material` 74 lulus (47 lama + 27 P7-3: default slot teks,
  14 konstanta ukuran, batas 2048 karakter/byte dan fontSize
  0/255/256, 11 kasus invalid, kind tak dikenal, duplikat lintas
  jenis, clone/row/cloneItem teks verbatim, undo/redo teks).
- `test:pawn` 184 lulus (160 lama + 24 P7-3: baris eksak keempat
  target termasuk urutan dynamic, campuran jenis satu handle urut
  slot, mode playerid variabel, escaping quote/backslash/newline/
  CR/tab/persen, non-ASCII + warning, batas 2048/255 diekspor utuh,
  7 kasus invalid ditahan+warning, default slot teks polos,
  byte-identik baseline).
- `test:coords` 21, `test:hierarchy` 45, `test:phase5` 41,
  `test:runtime` 100 — semua lulus.
- `npm run build` lulus.
- `cargo check --tests` lulus (1 warning warisan `tests_glb.rs`);
  `cargo test --lib` **161 lulus, 0 gagal, 26 ignored** (157 + 4
  baru: round-trip teks campuran jenis + duplikasi scene, 13 kasus
  teks invalid ditolak tanpa persist + batas sah, payload lama
  tanpa `kind` + nama serialisasi ARGB, migrasi 0012→0013
  mempertahankan baris tekstur sebagai `kind='texture'`).
- Lingkungan Linux tidak punya library sistem Tauri (webkit/soup);
  cargo dijalankan dengan stub pkg-config/library di `/tmp` hanya
  untuk check/linking test, seperti sesi Phase 6/7 sebelumnya.
  Tidak ada file stub di repo.

## Batasan / belum terbukti

- Kompilasi pawncc asli ekspor material-text dan tampilan teks
  in-game (samp/streamer/player) menunggu validasi Windows Bent:
  `validate-pawn-compile` (sudah diperluas) + lane visual protokol
  terisolasi. Belum ada klaim terbukti di Windows/aset nyata.
- Semantik `SetDynamicObjectMaterialText` (validasi slot, batas
  teks/fontsize) belum terverifikasi khusus streamer (audit §5.1);
  aturan yang sama diterapkan ke semua target dan dinyatakan di
  header ekspor.
- Non-ASCII bergantung encoding sumber pawncc (dinyatakan via
  warning); kode warna `~r~`/`{RRGGBB}` di dalam teks diteruskan
  apa adanya sebagai fitur game, tidak divalidasi aplikasi.
- Preview material/teks di viewport belum ada (gerbang P7-4);
  collision toggle tetap tidak dibuat.
