# GTA SA-MP Object Explorer

Aplikasi desktop lokal untuk menjelajahi database objek GTA SA-MP.
Dibangun dengan **Rust + Tauri 2 + TypeScript (Vite, vanilla DOM)** dan **SQLite lokal**.

> **Status:** Phase 1 + Phase 2 (Asset Engine) + Phase 2 Advanced Decoder + **Phase 3 (Interactive 3D Object Explorer)**.
> Tabel `objects` (Phase 1) tetap kosong sampai ada sumber yang diimpor; Asset Engine menyimpan indeks
> IMG dan metadata IDE di tabelnya sendiri (`img_entries`, `ide_models`, `model_assets`, ...).
> DFF/TXD ter-parse penuh dan dikonversi ke GLB; COL header terbaca (body mesh belum didukung);
> 3D viewer (Three.js) berjalan lokal di WebView dengan GLB hasil pipeline.

Lihat [`DEVELOPMENT_PLAN.md`](DEVELOPMENT_PLAN.md) untuk rencana lengkap dan batasan.

---

## Prasyarat

- Rust `stable` (target `x86_64-pc-windows-msvc`) — dipin lewat [`rust-toolchain.toml`](rust-toolchain.toml), tidak mengubah default global.
- Node.js 20+ dan npm.
- WebView2 Runtime (umumnya sudah ada di Windows 11).
- MSVC Build Tools 2022 (`C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools`).

## Perintah

```powershell
npm install            # unduh dependency npm (butuh persetujuan / koneksi)
npm run icons          # (opsional) regenerate ikon lokal ke src-tauri/icons
npm run build          # tsc --noEmit + vite build → dist/
npm run tauri dev      # jalankan aplikasi penuh (Vite dev server + Tauri shell)
npm run tauri build    # build bundle rilis
```

Backend saja (tanpa shell Tauri):

```powershell
cd src-tauri
cargo check
cargo test
```

## Struktur

```
├─ DEVELOPMENT_PLAN.md
├─ ASSET_ENGINE_PLAN.md        # Phase 2: format IMG/IDE/DFF/TXD/COL + desain
├─ index.html                  # mount #app, CSP ketat via tauri.conf.json
├─ vite.config.ts / tsconfig.json
├─ rust-toolchain.toml         # pin toolchain MSVC per-proyek
├─ scripts/generate-icons.mjs  # generator ikon PNG/ICO lokal (zlib Node, tanpa unduhan)
├─ src/                        # frontend TypeScript
│  ├─ main.ts                  # shell, routing hash (#/dashboard, #/objects, #/assets)
│  ├─ lib/                     # api (invoke wrapper), types, format, context
│  ├─ ui/                      # dom builder + shell
│  ├─ views/                   # dashboard.ts, objects.ts, assets.ts
│  └─ styles/theme.css         # tema Obsidian Cyber (token warna, tanpa aset eksternal)
└─ src-tauri/
   ├─ Cargo.toml / build.rs / tauri.conf.json / capabilities/default.json
   ├─ icons/                   # dihasilkan lokal oleh scripts/generate-icons.mjs
   ├─ migrations/
   │  ├─ 0001_init.sql         # skema objects + index (tanpa seed)
   │  └─ 0002_assets.sql       # tabel asset engine (aditif)
   └─ src/
      ├─ lib.rs / main.rs
      ├─ commands.rs           # Phase 1 + Phase 2 IPC
      ├─ models.rs / error.rs
      ├─ db/{mod.rs,migrations.rs,objects.rs}
      └─ assets/{mod.rs,img.rs,ide.rs,models.rs,query.rs,store.rs,tests.rs}
```

## Database

- File: `%APPDATA%\com.databyte.gtasamp.objectexplorer\objects.sqlite3` (via `app_data_dir()`).
- Engine: SQLite bundled (`rusqlite` feature `bundled`), WAL mode.
- Migrasi: forward-only, dilacak lewat `PRAGMA user_version`, idempoten.
- Skema Phase 1 (`objects`): `model_id` (PK), `name`, `category`, `definition`, `source`, `created_at`, `updated_at`.
- **Tidak ada seeder / data contoh.** Setelah migrasi, `SELECT COUNT(*) FROM objects` = 0.

## Pencarian

`search_objects` menerima `{ query, category?, sort?, limit?, offset? }`:

| Input `query` | Perilaku |
|---|---|
| kosong | semua baris (dengan filter kategori + urutan) |
| numerik | exact `model_id` → prefix `model_id` → substring `name` |
| teks | substring `name`, case-insensitive (`LIKE` dengan escape `%`, `_`, `\`) |

- `limit` default 50, di-clamp 1..=200; `offset` ≥ 0.
- `sort`: `relevance` (default), `model_id_asc`, `model_id_desc`, `name_asc`, `name_desc`.
- `get_object({ modelId })` → satu record atau `null`.
- `list_categories()` → daftar kategori + jumlah baris.

## Keamanan & Privasi

- 100% offline: tanpa CDN, tanpa API internet, tanpa font/ikon eksternal.
- CSP di `tauri.conf.json`: `default-src 'self'`, `connect-src 'self' ipc: http://ipc.localhost`.
- Capability Tauri hanya `core:default` untuk window `main` (tanpa plugin fs/shell/network).
- Semua input pengguna di-render sebagai text node (`textContent`), tidak pernah `innerHTML`.
- Nilai SQL yang bersifat dinamis (sort/limit/offset) melewati whitelist + clamp; sisanya parameterized.
- Aplikasi tidak menyentuh `D:\SERVER_SAMP_CEF` dan tidak mengubah konfigurasi sistem.

## Menjalankan tanpa shell Tauri

Membuka `npm run dev` di browser menampilkan banner "Backend lokal tidak tersedia" dan UI tetap
dirender dengan penanganan error — tidak crash.

## Test

```powershell
cd src-tauri
cargo test
```

Unit test memakai SQLite in-memory dan fixture sederhana khusus test untuk memverifikasi:
migrasi idempoten + tabel tetap kosong setelah migrasi, pencarian Model ID (exact/prefix), pencarian
nama case-insensitive, escape wildcard `LIKE`, filter kategori, sort + pagination, clamp limit/offset,
`get_object`, `list_categories`, dan `db_status` untuk file nyata.

## Asset Engine — Decoder Lanjutan (P2 Advanced)

### DFF (RenderWare 3.6 Clump) — **berfungsi penuh**
- Chunk size bersifat *payload-only* (terverifikasi dari 299/300 payload nyata).
- Terbaca: chunk hierarchy, frame list (rotasi/posisi/parent/nama), geometry list,
  atomic, material list (flags, warna RGBA, ambient/specular/diffuse), texture reference,
  vertex positions, normals, UV sets, triangle indices + material index per triangle,
  bounding sphere, prelit colours (flag `0x08`), normals (flag `0x10`).
- Layout geometry terverifikasi eksak: `16B header + nv*8*ntex (UV) + nt*8 (tri: v1,v2,mat,v3)
  + 24B morph + nv*12 (pos) + nv*12 (norm>`.
- Validasi: batas chunk, jumlah vertex/triangle, indeks vertex, ukuran payload (`MAX 2M`).
- **Korpus nyata: 12.953 dari 12.964 DFF berhasil di-parse** (11 sisanya root chunk `0x2B`
  2DFX/PLG, bukan Clump — dilaporkan terpisah, bukan dianggap sukses).
  Total: 6.605.564 vertex, 4.586.540 triangle, 66.665 material, ±2,8 s.

### TXD — **berfungsi; DXT1/DXT3/A8R8G8B8/X8R8G8B8**
- Raster struct 92 byte terverifikasi; nama di offset 8, mask 40, rasterFormat 72,
  d3dFormat 76, dimensi 80/82, depth 84, levels 85, compression 87, dataSize 88, piksel 92.
- Decoder: uncompressed 32-bit (BGRA→RGBA), DXT1, DXT3, DXT5 (alpha), serta deteksi
  **unsupported** untuk format lain (tidak menghasilkan tekstur palsu).
- **Korpus nyata: 2.759/2.759 TXD ter-parse, 26.004/26.004 raster ter-decode**
  (23.492 DXT1, 1.645 DXT3, 755 X8R8G8B8, 112 A8R8G8B8; 0 gagal, 0 unsupported).

### COL — **header COL2/COL3 saja**
- Terbaca: magic `COL2`/`COL3`, ukuran entry, nama 24 byte, bounding box, bounding sphere,
  panjang body. Versi terdeteksi: 216/216 file (8.255 model) di korpus ini.
- **Body collision mesh (vertex/triangle/sphere box) BELUM didukung** — layout body
  compound map COL2/COL3 tidak dapat diverifikasi dari data pada tahap ini, jadi parser
  melaporkan `bodySupported: false` alih-alih mengarang hasil.

### Konversi DFF + TXD → GLB — **berfungsi**
- Output glTF 2.0 binary valid: header, JSON chunk (aksesor POSITION/NORMAL/TEXCOORD_0,
  index u32, material, texture, image PNG tertanam via deflate stored-block), BIN chunk.
- Transformasi terdokumentasi: GTA Z-up → glTF Y-up `(x, y, z) → (x, z, -y)`,
  UV dibalik vertikal (GTA top-down → glTF bottom-up), skala 1:1, origin frame dipertahankan
  lewat node translation.
- Material: baseColorFactor dari warna material GTA, tekstur baseColor dari TXD hasil decode,
  alphaMode BLEND/MASK sesuai warna/flag, doubleSided.
- Resolver TXD: (1) relasi IDE, (2) basename yang sama, (3) pencarian berbasis isi kamus.
- Cache: `conversion_cache` (SQLite) + file `.glb` di `%APPDATA%/<id>/glb_cache`,
  cache-hit pada pemanggilan kedua (terukur 10/10).
- Cancellation: dihormati sebelum cache lookup dan sebelum konversi.
- **Korpus nyata: 400/400 DFF dikonversi, 0 gagal, 0 GLB invalid**, 283 tanpa tekstur
  ter-resolve, 81.545.776 byte total, rata-rata 182,7 ms/model, dinding 73,1 s,
  peak working set proses 38.215.680 byte.

## Asset Engine (Phase 2)

### IMG scanner
- Format terverifikasi dari `gta3.img` nyata: header 8 byte (`VER2` + u32 jumlah entry),
  entry 32 byte (`offset_sector`, `size_sector`, `name[24]`), data = `offset_sector × 2048`.
- Direktori dibaca streaming per blok 1024 entry (32 KB) → tidak pernah memuat seluruh arsip.
- Validasi bounds per entry (`bounds_ok`), deteksi nama duplikat (case-insensitive), slot kosong,
  arsip rusak/magic salah, direktori terpotong; semua warning masuk `import_logs`.
- Arsip dibuka read-only, isi tidak pernah diekstrak.
- Hasil ukur nyata: `gta3.img` 940.064.768 byte → 16.316 entry dalam **213 ms**, peak working set
  proses ~10,5 MB (test `runtime_scan_real_gta_archive`).

### IDE parser
- Section model: `objs`, `tobj`, `anim`, `weap`, `veh`, `peds`, `hier`; non-model: `txdp`, `2dfx`,
  `path`, `cars`, `mlo` (dilewati). Section tak dikenal → warning.
- Komentar `#` (penuh maupun inline), baris kosong, `end`, BOM ditangani.
- Baris invalid (ID non-integer, negatif, field < 3, nama/TXD kosong, di luar section) dicatat
  dengan nomor baris tanpa menghentikan parser.
- Model ID duplikat ditandai `is_duplicate` (tidak menimpa data secara diam-diam).
- Relasi DFF/TXD/COL di-resolve terhadap `img_entries` scan IMG terakhir yang completed;
  DFF tanpa pasangan IDE tidak pernah diberi Model ID.

### Command IPC Phase 2
| Command | Keterangan |
|---|---|
| `scan_img_archive({ path })` | Scan direktori IMG, simpan ke SQLite |
| `import_ide_file({ path })` | Parse IDE, simpan model + relasi |
| `cancel_import()` | Set token pembatalan (dicek per blok) |
| `asset_overview()` | Ringkasan + scan history + log |
| `list_img_entries({ query, sourceId?, limit?, offset? })` | Cari entry IMG |
| `list_ide_models({ query, sourceId?, limit?, offset? })` | Cari model IDE |
| `probe_img_entry({ sourceId, offsetBytes })` | Probe header 16 byte (DFF/TXD/COL) |

### Skema Phase 2 (`0002_assets.sql`, aditif — `objects` tidak diubah)
`asset_sources`, `scan_runs`, `img_entries`, `ide_models`, `model_assets`, `import_logs`.
`PRAGMA user_version` naik 1 → 2. Semua import memakai transaksi SQLite; scan yang tertinggal
`running` ditandai `failed` saat startup (`fail_stale_runs`); import ulang bersifat replace.

## Phase 3 — Interactive 3D Object Explorer

Fondasi Phase 1/2 dipertahankan utuh. Semua aset lokal; Three.js di-bundle Vite dari `node_modules`.

### Viewer (Three.js 0.188)
- `OrbitControls` (rotate 360°, zoom, pan, damping), auto-fit kamera, preset kamera
  Front/Back/Left/Right/Top/Bottom/Iso/Fit/Reset, grid + axes helper, bounding box helper.
- Lighting preset Studio/Outdoor/Dim/Flat, shadow map (PCFSoft) sesuai preset, background preset
  Obsidian/Void/Slate/Graphite.
- Mode tampilan: Textured (material GLB asli), Solid, Wireframe, Material Preview, Bounding Box —
  semuanya reversible tanpa merusak material asli.
- Render on demand (`requestAnimationFrame` hanya saat ada perubahan), pixelRatio ≤ 2,
  `ResizeObserver`, load progress via toast, error panel untuk GLB rusak.
- Load GLB lewat IPC biner `read_glb_bytes` → `ArrayBuffer` → `GLTFLoader.parse()` (tanpa plugin fs,
  tanpa file://, tanpa HTTP).
- Cache LRU 3 model (configurable di Settings), `dispose()` penuh geometry/material/texture saat evict.

### Layout & panel
- Sidebar: Dashboard, Object Database, 3D Explorer, Texture Browser, Collision Explorer, Favorites,
  Asset Importer, Settings.
- 3D Explorer: panel kiri (daftar model + search server-side, pagination), viewport tengah + bar
  kontrol (mode, kamera, grid/axes, lighting, background), panel kanan (inspector + Pawn generator).
  Panel kiri/kanan dapat dilipat agar viewport tidak menyusut.
- Inspector menampilkan data nyata: Model ID, nama, DFF, TXD, jumlah vertex/triangle/geometry/material/
  texture, bbox, dimensi, status konversi, kolom collision. Nilai yang tidak ada → "Unknown".
- Texture Browser: daftar raster TXD + thumbnail PNG (cache `texture_thumb_cache`), resolusi, format
  D3D, status alpha. Model IDE bisa dipilih langsung.
- Collision Explorer: header COL2/COL3 (magic, nama, bbox, sphere, ukuran body) — body mesh ditandai
  "belum didukung".
- Favorites: tabel SQLite `favorites` (toggle dari inspector, buka ulang di viewer).
- Settings: cache limit, auto-fit, grid, axes, shadow (localStorage) + statistik cache GLB
  (jumlah entri, ukuran, folder) + tombol hapus cache.

### Pawn Code Generator
- `CreateDynamicObject` (streamer), `CreateObject` (SA-MP native), `CreatePlayerObject`.
- Input Model ID, X, Y, Z, RX, RY, RZ; validasi bilangan bulat ≥ 0 dan angka finite.
- Tombol Copy Model ID / Copy Pawn Code (clipboard + fallback), preset tersimpan di `pawn_presets`.

### Command IPC Phase 3
`explorer_models`, `model_details`, `ensure_glb`, `read_glb_bytes`, `glb_texture_info`,
`texture_thumbnail`, `texture_browser`, `glb_cache_info`, `clear_glb_cache`, `favorites_list`,
`favorites_toggle`, `pawn_preset_save`, `pawn_preset_list`, `pawn_preset_delete`.

### Skema Phase 3 (`0004_phase3.sql`, aditif, `user_version` 3 → 4)
Kolom baru `conversion_cache` (`bbox_min`, `bbox_max`, `dimensions`, `has_alpha`, `texture_names`),
tabel `favorites`, `pawn_presets`, `texture_thumb_cache`.

### Validasi runtime (WebView, CDP, 1360×860)
- GLB nyata dimuat & dirender: `bistrobar.dff` (637 tris, 11 mat, 11 tekstur), `boxkitch.dff` (7.680 tris,
  34 mat), `airport_front.dff` (5.849 tris), `alpha_fence.dff`, `cj_bag_det.dff`, `bridge_1.dff`.
- Thumbnail tekstur tampil (8/8 inspector bistrobar; 26 raster di Texture Browser).
- Screenshot tersimpan di `validation/` (base, solid, wire, material, bbox, textured, kamera, rute, pawn).
- Offline audit: 33 request, **0 eksternal**, host hanya `127.0.0.1:1420` dan `ipc.localhost`.
- Memori: JS heap 12–13 MB; proses 35 MB working set (peak ~106 MB saat beberapa GLB dimuat).

## Belum Selesai (Phase 4+)

- Body collision mesh COL (vertex/triangle) belum didukung; hanya header.
- DXT5 belum teruji data nyata; mask texture belum di-composite.
- Skinned mesh / bone weights untuk ped & character belum.
- Export lain selain GLB, FTS5 bila volume data menuntut.
- Packaging installer / auto-update.
#   G T A - S A - M P - O B J E C T - E X P L O R E R  
 #   G T A - S A - M P - O B J E C T - E X P L O R E R  
 