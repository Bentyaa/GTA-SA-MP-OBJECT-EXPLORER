# ASSET_ENGINE_PLAN.md — Phase 2: GTA San Andreas Asset Engine

> Scope Phase 2: **IMG archive scanner** + **IDE metadata parser** + database integration + tests.
> DFF / TXD / COL *header* probing boleh, tetapi **tidak** diklaim sebagai dukungan format penuh.
> Stack tetap: Rust backend, Tauri 2, SQLite, 100% lokal, tanpa CDN/API online.

---

## 1. Source Inspection — Hasil

### 1.1 Kode Phase 1 (dipertahankan, tidak ada yang dihapus)
| Area | File |
|---|---|
| Tauri bootstrap | [`src-tauri/src/lib.rs`](src-tauri/src/lib.rs), [`main.rs`](src-tauri/src/main.rs) |
| IPC | [`commands.rs`](src-tauri/src/commands.rs) → `db_status`, `search_objects`, `get_object`, `list_categories` |
| DB | [`db/mod.rs`](src-tauri/src/db/mod.rs), [`db/migrations.rs`](src-tauri/src/db/migrations.rs), [`db/objects.rs`](src-tauri/src/db/objects.rs) |
| Model/Error | [`models.rs`](src-tauri/src/models.rs), [`error.rs`](src-tauri/src/error.rs) |
| Migrasi | [`migrations/0001_init.sql`](src-tauri/migrations/0001_init.sql) → tabel `objects` |
| Frontend | [`src/main.ts`](src/main.ts), [`src/lib/api.ts`](src/lib/api.ts), [`src/ui/shell.ts`](src/ui/shell.ts), [`src/views/dashboard.ts`](src/views/dashboard.ts), [`src/views/objects.ts`](src/views/objects.ts), [`src/styles/theme.css`](src/styles/theme.css) |

### 1.2 Skema SQLite Phase 1 (tidak diubah)
```sql
objects(model_id INTEGER PRIMARY KEY, name TEXT, category TEXT, definition TEXT,
        source TEXT, created_at TEXT, updated_at TEXT)
+ idx_objects_name, idx_objects_category, idx_objects_definition
PRAGMA user_version = 1
```
Phase 2 **menambah** migrasi `0002_assets.sql` (user_version → 2) tanpa mengubah tabel `objects`.

### 1.3 Library Rust untuk RenderWare
Pencarian di registry Cargo lokal (`%USERPROFILE%\.cargo\registry\src`) untuk nama yang cocok
`renderware|gta|img|dff|txd|col|archive` → **tidak ada** crate parser RenderWare/GTA yang tersedia.
Tidak ada dependency baru yang diunduh untuk Phase 2. Parser ditulis sendiri (hanya `std::fs`,
`std::io`, dan `rusqlite` yang sudah ada).

### 1.4 Verifikasi format dari data nyata (read-only)
Diperiksa langsung (dibuka read-only, tidak ada byte yang ditulis) pada
`D:\GTA\GTA SAMP ORI\models\gta3.img` (940.064.768 byte), `gta_int.img`, `player.img`:

| Observasi | Bukti mentah |
|---|---|
| Magic arsip | `56 45 52 32` = `VER2` (bukan ekstensi — dibaca dari 4 byte pertama) |
| Header | offset 4..8 = `BC 3F 00 00` = **16.316** entry (little-endian u32) |
| Entry | 32 byte: `u32 offsetSector`, `u32 sizeSector`, `char[24] name` (NUL-terminated, sisa padding) |
| Entry #0 | offset `255`, size `5`, nama `bbb_lr_slv1.dff` → data di `255 × 2048 = 522.240` |
| DFF di offset itu | `10 00 00 00 07 22 00 00 FF FF 03 18` → chunk type **`0x10`** (Clump), size `0x2207`, version **`0x1803FFFF`** |
| TXD (`bistro.txd`, offset 3389) | `16 00 00 00 1C 0D 1B 00 FF FF 03 18` → chunk type **`0x16`** (TextureDictionary), version `0x1803FFFF` |
| COL (`veh_mods.col`, offset 1682) | `43 4F 4C 33` = **`COL3`** |

Kesimpulan: IMG San Andreas = **VER2**, 1 sektor = 2048 byte, alamat data = `offsetSector × 2048`,
ukuran = `sizeSector × 2048`. DFF/TXD adalah chunk RenderWare (u32 type, u32 size, u32 version).
COL adalah file `COLx` dengan struktur berbeda (bukan chunk RW).

### 1.5 Catatan instalasi lokal (untuk validasi)
- `models\gta3.img` (VER2), `gta_int.img` (VER2), `player.img` (VER2) tersedia.
- `data\default.ide` (4.679 B), `peds.ide` (33.401 B), `vehicles.ide` (21.093 B) tersedia —
  berisi section nyata `objs`, `weap`, `veh`, `peds`, komentar `#`, baris `end`.
- `data\maps\` pada instalasi ini hanya berisi `txd.ide` (section `txdp`, bukan definisi model).
  Instalasi lain di `D:\GTA\*` serupa. **Tidak ada file GTA SA yang dimodifikasi atau disalin.**

---

## 2. Desain Teknis

### 2.1 IMG Scanner (`src-tauri/src/assets/img.rs`)
- `ImgArchive::open(path)` → baca 8 byte header; validasi magic `VER2`; tolak arsip dengan pesan jelas
  (`unsupported IMG magic`) alih-alih menebak.
- Direktori dibaca **streaming per blok 2048 entry (64 KB)**, tidak pernah memuat seluruh arsip ke RAM.
  Kebutuhan memori = `O(blok)` + buffer nama, bukan `O(file size)`.
- Per entry:
  - nama = byte sampai NUL, ASCII lossy, karakter non-printable dibersihkan; ekstensi lowercase.
  - `offset_bytes = offset_sector * 2048`, `size_bytes = size_sector * 2048` (u64, `checked_mul`/`checked_add`).
  - `bounds_ok` = `size_bytes > 0 && offset_bytes < file_len && offset_bytes + size_bytes <= file_len`.
  - entry `size_sector == 0` → dianggap slot kosong/dihapus (dilewati, dicatat).
  - nama duplikat (case-insensitive) → entry tetap dibaca, ditandai `is_duplicate = 1`.
- Arsip rusak: `entry_count` melebihi kapasitas file → dibatasi ke jumlah entry yang benar-benar ada
  (`(file_len - 8) / 32`), dicatat sebagai warning; file terpotong di tengah direktori ditangani
  dengan `read_exact` yang gagal → scan berstatus `failed` dengan pesan, data parsial tetap tercatat.
- **Tidak pernah menulis** ke arsip: file dibuka `File::open` (read-only).
- Tidak ada ekstraksi isi; hanya metadata direktori + probe header opsional (16 byte).

### 2.2 IDE Parser (`src-tauri/src/assets/ide.rs`)
- Input teks UTF-8/lossy; BOM di-strip.
- Komentar: baris diawali `#`, komentar inline setelah `#` dipotong.
- Baris kosong dilewati.
- Section: baris tanpa koma & bukan angka → nama section; `end` menutup section.
- Section definisi model yang dikenali: `objs`, `tobj`, `anim`, `weap`, `veh`, `peds`, `hier`.
  Section non-model yang dikenali & dilewati: `txdp`, `2dfx`, `path`, `cars`, `mlo`.
  Section tak dikenal → dicatat sebagai warning, tidak fatal.
- Format umum definisi model: `id, model_name, txd_name, ...`
  - `objs`: `id, model, txd, draw_distance, flags`
  - `tobj`: `id, model, txd, draw_distance, flags, time_on, time_off`
  - `anim`: `id, model, txd, ifp, draw_distance, flags`
  - `weap`: `id, model, txd, anim, draw_distance, flags`
  - `veh` / `peds`: `id, model, txd, <banyak field>`
- Validasi: field ≥ 3, `id` harus integer ≥ 0, `model` dan `txd` tidak boleh kosong.
  Baris gagal → `invalid_lines` + log dengan nomor baris; parser tetap lanjut.
- **Tidak ada Model ID atau nama yang di-hardcode** — semuanya dari file yang dibaca pengguna.
- Model ID duplikat: dideteksi (dalam file maupun antar import), dicatat `is_duplicate`, tidak menimpa
  data secara diam-diam (dipakai `ON CONFLICT` yang mempertahankan baris terbaru + log).

### 2.3 Relasi IDE ↔ IMG
- Untuk setiap model IDE: `dff = model_name + ".dff"`, `txd = txd_name + ".txd"`,
  `col = model_name + ".col"` dicocokkan dengan `img_entries` (case-insensitive) dari scan IMG
  terakhir yang selesai untuk arsip yang sama/dikenal.
- Hasil disimpan di `model_assets` dengan `resolved` (0/1) + `img_entry_id`.
- **Tidak diasumsikan** setiap DFF punya Model ID SA-MP: relasi hanya dibuat dari pasangan
  nama model yang dideklarasikan IDE; DFF tanpa pasangan IDE tidak diberi Model ID.

### 2.4 Skema Migrasi 0002 (aditif, data lama dipertahankan)
```sql
asset_sources(id, path UNIQUE, kind 'img'|'ide', label, first_seen_at, last_scan_at)
scan_runs(id, source_id, kind, status running|completed|failed|cancelled,
          started_at, finished_at, progress, entries_seen, entries_accepted,
          entries_invalid, entries_skipped, bytes_total, duration_ms, error)
img_entries(id, scan_id, source_id, name, name_lower, offset_sector, size_sector,
            offset_bytes, size_bytes, extension, bounds_ok, is_duplicate, is_empty_slot)
ide_models(id, scan_id, source_id, file_name, section, line_no, model_id,
           model_name, txd_name, draw_distance, flags, extra, is_duplicate)
model_assets(id, ide_model_id, asset_kind dff|txd|col, img_entry_id NULL,
             img_entry_name, resolved, UNIQUE(ide_model_id, asset_kind))
import_logs(id, scan_id NULL, level info|warn|error, message, created_at)
```
- Import memakai **satu transaksi SQLite** per tahap (register source → scan run → batch insert →
  link → finalize). Progress di-update berkala dengan `UPDATE scan_runs`.
- **Resume/retry**: `scan_runs.status = 'running'` yang tertinggal (app mati) ditandai `failed`
  saat startup; scan berikutnya menghapus baris `img_entries`/`ide_models` milik scan sebelumnya
  untuk sumber yang sama (replace semantics), bukan append ganda.
- **Cancellation**: token `AtomicBool` di app state; `cancel_import` menyetelnya; scanner memeriksa
  tiap blok/baris dan mengakhiri dengan `status = 'cancelled'` sambil **commit** hasil parsial.
- **Duplicate detection**: nama IMG case-insensitive per scan; `model_id` IDE per file dan lintas file.

### 2.5 Command IPC Phase 2
| Command | Input | Output |
|---|---|---|
| `scan_img_archive` | `{ path }` | `ImgScanSummary` |
| `import_ide_file` | `{ path }` | `IdeImportSummary` |
| `cancel_import` | – | `{ cancelled: bool }` |
| `asset_overview` | – | `AssetOverview` (sources, scans, counts, logs) |
| `list_img_entries` | `{ sourceId?, query?, limit?, offset? }` | `ImgEntryPage` |
| `list_ide_models` | `{ sourceId?, query?, limit?, offset? }` | `IdeModelPage` |

Semua error → `String` (via `AppError`), tidak ada panic ke UI.

### 2.6 Frontend (aditif)
- Route baru `#/assets` + item sidebar "Asset Engine".
- Form path IMG & IDE (input teks lokal, tanpa plugin dialog), tombol Scan / Import / Cancel.
- Ringkasan: jumlah entry IMG, model IDE, relasi DFF/TXD/COL resolved/unresolved, scan history, log.
- Tabel `img_entries` (search nama) dan `ide_models` (search nama/ID) dengan penanda duplikat.
- Tetap tema Obsidian Cyber, tanpa aset eksternal.

---

## 3. Batasan Phase 2 (eksplisit)
- **Tidak** ada 3D viewer, tidak ada placeholder model, tidak ada klaim dukungan DFF/TXD/COL penuh.
- Yang boleh dilakukan terhadap DFF/TXD/COL: **probe 16 byte header** (chunk type/size/version atau
  magic `COLx`) untuk validasi bahwa offset IMG menunjuk data yang masuk akal. Hasil probe hanya
  informasi (`rw_probe`), bukan parser geometri/tekstur/collision.
- Parser geometri DFF, decoder tekstur TXD, dan collision COL → **Phase 3**, setelah IMG+IDE tervalidasi.

---

## 4. Rencana Pengujian (fixture lokal, dibuat di test)
| Kasus | Jenis |
|---|---|
| IMG VER2 valid (header + beberapa entry, bounds benar) | unit test |
| IMG dengan magic salah / arsip rusak | unit test |
| IMG offset melewati akhir file | unit test |
| IMG size 0 (slot kosong) & nama duplikat | unit test |
| IMG terpotong di tengah direktori | unit test |
| IDE valid (`objs`, `weap`, `veh`, `peds`) | unit test |
| IDE dengan komentar penuh & inline | unit test |
| IDE dengan baris tidak valid / field kurang | unit test |
| IDE Model ID duplikat | unit test |
| Relasi DFF/TXD/COL IDE ↔ IMG (resolved & unresolved) | unit test |
| Migrasi 0001 → 0002 (data `objects` lama tetap) | unit test |
| Repeated import (idempotensi replace) | unit test |
| Import cancellation | unit test |
| Probe header DFF/TXD/COL nyata (dari arsip lokal, bila ada) | runtime validation |

Fixture IMG dibuat di direktori temp test (tidak pernah menyentuh arsip GTA asli).
