# GTA SA-MP Object Explorer — Development Plan

> Stack: **Rust + Tauri 2 + TypeScript (Vite, vanilla DOM)**
> Workspace: `D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER`
> Status dokumen: Phase 1 (Implementation Ready)

---

## 0. Catatan Kejujuran Ruang Lingkup

Dokumen spesifikasi lengkap tidak ditemukan di dalam workspace (folder proyek kosong) dan tidak ada
draft spesifikasi yang dititipkan pada percakapan. Rencana ini disusun **hanya** dari brief Phase 1:

1. Pemeriksaan environment & folder proyek
2. Development plan
3. Struktur proyek + setup Tauri 2 + Rust + TypeScript
4. SQLite + migrations
5. Dashboard
6. Object Database
7. Pencarian berdasarkan **Model ID** dan **nama**
8. UI dark premium **Obsidian Cyber**

Setiap bagian yang berpotensi berbeda dari spesifikasi lengkap (mis. nama tabel, nama command,
skema data) ditandai sebagai asumsi di bawah dan mudah diubah karena terisolasi di satu layer.

### Kebijakan Data (Wajib)
- Aplikasi **tidak** meng-embed atau mengarang data objek GTA SA.
- Tabel `objects` lahir **kosong**. Tidak ada seeder, tidak ada contoh data palsu.
- Database kosong ditampilkan apa adanya di UI (empty state eksplisit + status "0 objects").
- Identitas objek (Model ID, nama, kategori, definisi) hanya berasal dari sumber yang diimpor
  pengguna pada fase impor (Phase 2+).
- Seluruh aset (font, ikon, stylesheet, script) bersifat lokal. Tidak ada CDN, tidak ada fetch ke
  internet, CSP mengunci `'self'`.

### Batasan Operasional
- Tidak menyentuh `D:\SERVER_SAMP_CEF`.
- Tidak menghapus file yang sudah ada.
- Tidak mengubah konfigurasi Windows / proyek lain.
- Tidak mengunduh dependency atau aset tanpa persetujuan pengguna.

---

## 1. Hasil Pemeriksaan Environment

| Komponen | Status | Detail |
|---|---|---|
| Rust | OK | `rustc 1.99.1`, `cargo 1.99.1` |
| Toolchain default | Perlu keputusan | `stable-x86_64-pc-windows-gnu` (aktif). `stable-x86_64-pc-windows-msvc` terpasang tetapi target `x86_64-pc-windows-msvc` belum ada di daftar installed target toolchain aktif. |
| MSVC Build Tools | Terdeteksi | `C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools` ada; `cl.exe`/`link.exe` tidak ada di PATH (normal, butuh vcvars). |
| Node.js | OK | `v24.15.0` |
| npm | OK | `11.12.1` |
| Tauri CLI (`cargo tauri`) | Belum ada | Perlu install (butuh persetujuan). Alternatif: `@tauri-apps/cli` sebagai devDependency npm. |
| WebView2 Runtime | Belum diverifikasi | Wajib untuk Tauri di Windows. |
| Folder proyek | Kosong | Belum ada file apa pun. |

**Keputusan toolchain:** proyek memakai `rust-toolchain.toml` yang dipin ke
`stable-x86_64-pc-windows-msvc` (lokal proyek, tidak mengubah default global Windows/rustup).
Fallback jika MSVC target tidak dapat dipasang: jalankan dengan toolchain GNU.

---

## 2. Arsitektur

```
┌──────────────────────── Frontend (TypeScript + Vite) ────────────────────────┐
│  main.ts            → bootstrap, routing hash sederhana                       │
│  ui/                → helper DOM (h, mount, state)                           │
│  views/dashboard.ts → kartu statistik DB + status kosong/isi                │
│  views/objects.ts   → Object Database: search, filter, tabel, detail, paging │
│  lib/api.ts         → wrapper invoke() ke command Tauri                      │
│  lib/format.ts      → format angka/bytes                                     │
│  styles/theme.css   → Obsidian Cyber (token-based, tanpa aset eksternal)     │
└──────────────────────────────────────────────────────────────────────────────┘
                                   │ invoke (JSON)
┌──────────────────────── Backend (Rust / Tauri 2) ───────────────────────────┐
│  commands.rs  → db_status | search_objects | get_object | list_categories    │
│  db/mod.rs    → AppState { Mutex<Connection>, PathBuf }                      │
│  db/migrations.rs → migration runner (PRAGMA user_version)                   │
│  db/objects.rs→ query builder search/pagination/sort                         │
│  models.rs    → Serde structs (ObjectRecord, SearchResult, DbStatus, ...)    │
│  error.rs     → DbError (thiserror)                                          │
└──────────────────────────────────────────────────────────────────────────────┘
                                   │
                     SQLite (rusqlite, bundled) — file lokal
                     %APPDATA%\com.databyte.gtasamp.objectexplorer\objects.sqlite3
```

### Skema SQLite (Phase 1)

```sql
CREATE TABLE objects (
  model_id   INTEGER PRIMARY KEY,             -- ID model GTA SA
  name       TEXT NOT NULL,                   -- nama objek
  category   TEXT NOT NULL DEFAULT '',        -- kategori/kelompok
  definition TEXT NOT NULL DEFAULT '',        -- nama DFF/baris definisi sumber
  source     TEXT NOT NULL DEFAULT '',        -- asal data (file/versi impor)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_objects_name     ON objects(name);
CREATE INDEX idx_objects_category ON objects(category);
```

Catatan desain:
- `model_id` = primary key karena dalam GTA SA satu Model ID mengidentifikasi satu objek.
- `name` disimpan apa adanya; pencarian case-insensitive memakai `LIKE` (ASCII) + `COLLATE NOCASE`.
- FTS5 sengaja belum dipakai di Phase 1 (menghindari ketergantungan build flag); LIKE scan sudah
  memadai untuk skala puluhan ribu baris. FTS5 jadi opsi optimasi setelah impor nyata ada.
- Tidak ada baris seed. Database berisi 0 baris setelah migrasi.

### Kontrak Command (Tauri IPC)

| Command | Input | Output |
|---|---|---|
| `db_status` | – | `DbStatus { path, schema_version, object_count, category_count, database_bytes, sqlite_version }` |
| `search_objects` | `{ query, category?, sort?, limit?, offset? }` | `SearchResult { total, limit, offset, query, sort, items[] }` |
| `get_object` | `{ modelId }` | `ObjectRecord \| null` |
| `list_categories` | – | `CategoryCount[] { name, count }` |

Semua error backend dikembalikan sebagai `String` melalui `Result<T, String>` agar tidak pernah
melempar panic ke UI.

### Semantik Pencarian (`search_objects`)
1. `query` di-trim. Kosong → semua baris (dengan filter kategori + urutan yang dipilih).
2. `query` numerik → prioritas: **exact `model_id` match** → **prefix `CAST(model_id AS TEXT)`** → sisanya.
3. `query` non-numerik → `name LIKE '%q%'` (case-insensitive), lalu `name COLLATE NOCASE ASC`.
4. Wildcard `%`, `_`, `\` dalam input di-escape agar tidak menjadi pola liar.
5. `limit` di-clamp `1..=200` (default 50); `offset` ≥ 0; `sort` divalidasi whitelist:
   `relevance | model_id_asc | model_id_desc | name_asc | name_desc`.

---

## 3. Struktur Folder Target

```
GTA-SA-MP-OBJECT-EXPLORER/
├─ DEVELOPMENT_PLAN.md
├─ README.md
├─ package.json
├─ tsconfig.json
├─ vite.config.ts
├─ index.html
├─ rust-toolchain.toml
├─ .gitignore
├─ scripts/generate-icons.mjs        # generator ikon lokal (zlib bawaan Node, tanpa download)
├─ src/
│  ├─ main.ts
│  ├─ lib/{api.ts,format.ts,types.ts}
│  ├─ ui/dom.ts
│  ├─ views/{dashboard.ts,objects.ts}
│  └─ styles/theme.css
└─ src-tauri/
   ├─ Cargo.toml
   ├─ build.rs
   ├─ tauri.conf.json
   ├─ capabilities/default.json
   ├─ icons/                         # dihasilkan lokal oleh scripts/generate-icons.mjs
   ├─ migrations/0001_init.sql
   └─ src/
      ├─ main.rs
      ├─ lib.rs
      ├─ models.rs
      ├─ error.rs
      ├─ commands.rs
      └─ db/{mod.rs,migrations.rs,objects.rs}
```

---

## 4. Phase 1 — Scope & Acceptance Criteria

### 4.1 Infrastruktur
- [ ] Folder + konfigurasi root terbentuk (package.json, tsconfig, vite, index.html).
- [ ] `src-tauri` valid Tauri 2: `Cargo.toml`, `tauri.conf.json`, `build.rs`, capabilities.
- [ ] Ikon aplikasi dihasilkan lokal (tanpa unduhan aset).
- [ ] `cargo check` bersih (tanpa warning yang mematikan build).
- [ ] `npm run build` menghasilkan `dist/` tanpa error TypeScript.

### 4.2 Database
- [ ] SQLite bundled via `rusqlite`, dibuka di app data dir.
- [ ] Migration runner idempoten (aman dijalankan berulang) berbasis `PRAGMA user_version`.
- [ ] Tabel `objects` kosong setelah migrasi (0 baris) — tanpa data palsu.
- [ ] Status DB (path, versi skema, jumlah objek, jumlah kategori, ukuran file, versi SQLite)
      tersedia untuk dashboard.

### 4.3 Backend
- [ ] `db_status`, `search_objects`, `get_object`, `list_categories` terdaftar di `invoke_handler`.
- [ ] Pencarian Model ID (exact + prefix) dan nama (substring, case-insensitive) berfungsi.
- [ ] Pagination + sorting + filter kategori berfungsi.
- [ ] Validasi input: limit/offset/sort/query aman.

### 4.4 Frontend
- [ ] Tema **Obsidian Cyber**: dark premium, token warna terpusat, tanpa font/aset eksternal.
- [ ] Sidebar navigasi: Dashboard, Object Database.
- [ ] Dashboard: kartu status (objek, kategori, versi skema, ukuran DB, path DB, versi SQLite),
      empty state yang jujur saat DB kosong.
- [ ] Object Database: input pencarian (Model ID / nama), filter kategori, pilih urutan,
      tabel hasil, panel detail, pagination, indikator loading/error/kosong.
- [ ] Daftar kategori dimuat dari DB (bukan hardcode).
- [ ] Penanganan kondisi non-Tauri (dibuka di browser biasa): banner jelas, tidak crash.

### 4.5 Validasi
- [ ] `cargo check` (workspace `src-tauri`).
- [ ] `npm run build` (tsc + vite).
- [ ] `cargo test` (unit test migrasi + pencarian memakai SQLite in-memory).
- [ ] Runtime validation aplikasi jika memungkinkan (butuh persetujuan unduh dependency + WebView2).

---

## 5. Phase 2+ (Belum Dikerjakan — hanya outline)

- **Phase 2 — Importer**: parser sumber data objek GTA SA (file definisi/DFF/TXD) → `objects` +
  tabel turunan (collision, texture, flags), progres impor, laporan baris gagal, idempotent upsert.
- **Phase 3 — Explorer lanjutan**: preview metadata, relasi antar objek, filter lanjutan, export.
- **Phase 4 — Integrasi SA-MP**: referensi kode `CreateObject` / streamer, validasi visibilitas.
- **Phase 5 — Packaging**: installer Windows (MSI/NSIS), signing, auto-update lokal.

Phase 2 tidak dimulai sebelum Phase 1 lulus acceptance criteria dan tervalidasi.

---

## 6. Asumsi yang Mudah Diubah

| Asumsi | Lokasi perubahan |
|---|---|
| Nama tabel `objects` & kolomnya | `src-tauri/migrations/0001_init.sql`, `src-tauri/src/db/objects.rs`, `models.rs` |
| Nama command IPC | `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src/lib/api.ts` |
| Lokasi file DB | `src-tauri/src/lib.rs` (`app_data_dir()`) |
| Jumlah default limit & batas 200 | `src-tauri/src/db/objects.rs` |
| Token warna / tema | `src/styles/theme.css` |

---

## 7. Risiko & Mitigasi

| Risiko | Mitigasi |
|---|---|
| Toolchain aktif GNU, Tauri umumnya diuji di MSVC | `rust-toolchain.toml` pin ke MSVC; fallback GNU; butuh persetujuan bila perlu unduh target. |
| WebView2 tidak terpasang | Deteksi saat runtime; laporkan ke pengguna alih-alih crash diam. |
| Build pertama mengunduh crate + npm (network) | Dijalankan hanya setelah persetujuan eksplisit; tidak ada aset publik diunduh di luar dependency build. |
| Data palsu tidak sengaja masuk | Tidak ada seeder; test memverifikasi jumlah baris = 0 setelah migrasi. |
| CSP memblokir dev server | CSP ketat hanya untuk produksi; `devUrl` tetap `http://127.0.0.1:1420`. |
