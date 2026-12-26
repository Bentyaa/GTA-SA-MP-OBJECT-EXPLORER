# PHASE_3_PLAN.md — Interactive 3D Object Explorer

> Fondasi Phase 1 + Phase 2 dipertahankan utuh. Phase 3 menambah 3D viewer, inspector,
> texture/collision browser, dan Pawn generator — semuanya lokal, tanpa CDN/internet.

---

## 0. Inspeksi Arsitektur Existing

| Area | Kondisi |
|---|---|
| Frontend | TypeScript + Vite, vanilla DOM builder (`src/ui/dom.ts`), shell + hash routing (`src/main.ts`), tema [`theme.css`](src/styles/theme.css) |
| Views | `dashboard.ts`, `objects.ts`, `assets.ts`, `decoder.ts` |
| Backend IPC | `commands.rs`: db/search/asset/decoder/convert (20 command) |
| Parser | `img`, `ide`, `chunk`, `dff`, `txd`, `col`, `glb`, `convert` |
| DB | migrasi 1–3 (`objects`, asset engine, `conversion_cache`), `PRAGMA user_version = 3` |
| Cache | `%APPDATA%/com.databyte.gtasamp.objectexplorer/glb_cache/*.glb`, tercatat di `conversion_cache` |
| Three.js | **belum terpasang** di `node_modules`; tidak ada salinan lokal → butuh persetujuan `npm install three` |

## 1. Keputusan Teknis Penting

1. **Transfer GLB ke WebView**: `#[tauri::command] fn read_glb_bytes(entry) -> tauri::ipc::Response`
   mengembalikan `Vec<u8>` mentah (Tauri 2 `InvokeResponseBody::Raw`). Frontend menerima `ArrayBuffer`
   dan memakai `GLTFLoader.parse(arrayBuffer, "", onLoad, onError)` — **tidak perlu plugin fs**,
   tidak ada file:// protocol, tetap 100% lokal dan di luar CSP `connect-src 'self' ipc:`.
2. **Three.js dimuat lewat bundler Vite** dari `node_modules` (di-bundle ke `dist/`), bukan CDN,
   bukan script eksternal. `OrbitControls` diimpor dari `three/examples/jsm/controls/OrbitControls.js`.
3. **Render on demand**: `requestAnimationFrame` hanya dipanggil apabila ada perubahan
   (OrbitControls `change`, resize, mode toggle, load). Tidak ada loop idle → hemat GPU/baterai.
4. **Cache model berbasis LRU** di frontend (default 3 GLB), dengan `dispose()` penuh
   (geometry, material, texture, render target) saat evict atau switch model.
5. **Wireframe reversible**: material asli disimpan; mode wireframe mengubah override material
   (bukan memodifikasi map/UV asli), sehingga kembali ke Textured memulihkan persis material asli.
6. **Sumber model**: `ide_models` + `img_entries` DFF (bukan data palsu). Tabel `objects`
   (Phase 1) tetap kosong sampai user mengimpor.

## 2. Perubahan Backend (Rust)

### 2.1 Migrasi `0004_phase3.sql` (aditif, `user_version → 4`)
```sql
ALTER TABLE conversion_cache ADD COLUMN bbox_min TEXT NOT NULL DEFAULT '';
ALTER TABLE conversion_cache ADD COLUMN bbox_max TEXT NOT NULL DEFAULT '';
ALTER TABLE conversion_cache ADD COLUMN dimensions TEXT NOT NULL DEFAULT '';
ALTER TABLE conversion_cache ADD COLUMN has_alpha INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversion_cache ADD COLUMN format_status TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id INTEGER,
  entry_name TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(model_id, entry_name)
);

CREATE TABLE IF NOT EXISTS pawn_presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  model_id INTEGER NOT NULL,
  x REAL NOT NULL DEFAULT 0,
  y REAL NOT NULL DEFAULT 0,
  z REAL NOT NULL DEFAULT 0,
  rx REAL NOT NULL DEFAULT 0,
  ry REAL NOT NULL DEFAULT 0,
  rz REAL NOT NULL DEFAULT 0,
  target TEXT NOT NULL DEFAULT 'samp',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```
Catatan: SQLite `ALTER TABLE ADD COLUMN` tanpa default non-konstan → aman, data lama dipertahankan.
Aturan idempotensi: migration runner melacak `user_version`, jadi kolom tidak ditambah dua kali.

### 2.2 Command IPC baru
| Command | Output | Keterangan |
|---|---|---|
| `explorer_models({query?, limit?, offset?})` | `ExplorerPage` | Gabungan `ide_models` (Model ID/nama/TXD) + DFF dari `img_entries`; dedup berdasarkan nama DFF; pagination |
| `ensure_glb({entryName})` | `GlbInfo` | Konversi bila belum ada (cache), kembalikan path, ukuran, jumlah vertex/triangle/material/texture, bbox/dimensi, status, flag cache |
| `read_glb_bytes({entryName})` | `Vec<u8>` (raw IPC) | Isi biner GLB untuk `GLTFLoader.parse` |
| `glb_texture_info({entryName})` | `TextureInfoPage` | Metadata raster yang dipakai model (nama, resolusi, format, alpha, material) dari cache konversi |
| `texture_thumbnail({entryName, rasterName})` | `String` base64 PNG | Thumbnail dari TXD yang sudah didecode (tanpa decode ulang bila ada cache) |
| `model_details({modelId? , entryName?})` | `ModelDetails` | Model ID, nama, DFF, TXD, COL availability, dimensi, status GLB, cache path, material/texture counts |
| `list_collision({entryName})` | `ColSummary` | Wrapper `decode_col_entry` (header COL2/COL3; body ditandai belum didukung) |
| `glb_cache_info()` | `{entries, bytes, dir}` | Statistik cache |
| `clear_glb_cache({entryName?})` | `{removed}` | Hapus satu atau semua cache |
| `favorites_list()` / `favorites_toggle({modelId, entryName, label})` | rows | Favorites |
| `pawn_preset_save({...})` / `pawn_preset_list()` / `pawn_preset_delete({id})` | rows | Preset Pawn |

Semua error → `String` (tidak ada panic ke UI).

### 2.3 Modul `assets/explorer.rs` (baru)
- `explorer_models`: query gabungan dengan `LEFT JOIN`, pagination `limit/offset` (lazy loading),
  `LIMIT` di-clamp 1..=200.
- `ensure_glb`: memanggil `convert::convert_entry` yang sudah ada, lalu membaca hasil untuk
  metadata (bbox dari `dff::Geometry::bounding_box` saat konversi → disimpan saat insert cache).
- Karena `convert.rs` saat ini menyimpan cache tanpa bbox, migrasi 0004 menambah kolom dan
  `convert.rs` diperbarui untuk menulis `bbox_min/bbox_max/dimensions/has_alpha` pada insert/update
  (perubahan kecil, tidak mengubah logika parser).
- `glb_texture_info`: mem-parse ulang pencarian TXD (memakai helper resolver by-content) hanya
  untuk metadata; tidak mendecode ulang piksel bila `texture_thumbnail` sudah pernah dipanggil
  (cache thumbnail di frontend `Map` per entry).

## 3. Frontend — Layout Obsidian Cyber

```
┌──────────────┬──────────────────────────────────────┬───────────────────┐
│ SIDEBAR      │  TOPBAR (Toolbar viewport)           │  INSPECTOR        │
│  Dashboard   │  ┌────────────────────────────────┐   │  Model            │
│  Object DB   │  │                                │   │  DFF              │
│  3D Explorer │  │      THREE.JS VIEWPORT         │   │  TXD / Textures   │
│  Texture Br. │  │   (grid, axes, bbox, model)    │   │  Materials        │
│  Collision   │  │                                │   │  Dimensions       │
│  Favorites   │  └────────────────────────────────┘   │  Collision        │
│  Asset Imp.  │  Display / Lighting / Camera bar      │  Pawn Generator   │
│  Settings    │                                       │                   │
└──────────────┴──────────────────────────────────────┴───────────────────┘
```
- Grid 3 kolom: `216px | minmax(0,1fr) | 340px` (tetap nyaman di 1920×1080; viewport ≥ 1200 px).
- Menu baru di sidebar: `3D Explorer (#/viewer)`, `Texture Browser (#/textures)`,
  `Collision Explorer (#/collision)`, `Favorites (#/favorites)`, `Settings (#/settings)`.
  `Asset Importer` → route `#/assets` yang sudah ada. Item lama tetap.
- Ikon memakai `icon()` SVG lokal; tidak ada aset eksternal.

## 4. Viewer Three.js (`src/three/viewer.ts`)

- `WebGLRenderer({ antialias, preserveDrawingBuffer: false })`, `ACESFilmicToneMapping`,
  pixel ratio dibatasi `min(devicePixelRatio, 2)` (hemat GPU laptop RTX 3050 6GB).
- `PerspectiveCamera` + `OrbitControls` (rotate 360°, zoom, pan, damping), klik kanan pan.
- **Auto-fit**: setelah GLB dimuat, hitung `Box3`, pusatkan ke origin (`group.position -= center`),
  `camera.near = max(diagonal * 0.001, 0.001)`, `far = diagonal * 100`, jarak kamera
  `diagonal / (2 * tan(fov/2)) * 1.15`, `controls.target = (0,0,0)`, `controls.update()`.
- **Camera presets**: Front (+Z), Back (−Z), Left (−X), Right (+X), Top (+Y), Bottom (−Y), Iso.
- **Lighting presets**: Studio (ambient 0.55 + 2 directional), Outdoor (hemisphere + sun),
  Dim (ambient 0.2 + 1 directional), Wire (tanpa bayangan, ambient 0.9).
  Shadow map opsional (PCFSoftShadowMap) dengan bidang grid sebagai penerima.
- **Helpers**: `GridHelper(20, 40)`, `AxesHelper(2)`, `Box3Helper` bounding box.
- **Display modes**:
  - Textured — material asli dari GLB (map/baseColor/alphaMode utuh `MeshStandardMaterial`).
  - Solid — override `MeshStandardMaterial` abu-abu, tanpa map (material asli tetap tersimpan).
  - Wireframe — override `MeshBasicMaterial({ wireframe: true })`, reversible.
  - Material Preview — override dengan `MeshNormalMaterial`? Tidak: sesuai permintaan
    "Material Preview" berarti tampilkan material tanpa tekstur dengan warna/metadata PBR
    (baseColor, roughness) agar efek material terlihat saat tekstur belum tersedia.
  - Bounding Box — hanya `Box3Helper`, mesh disembunyikan.
  - Grid & Axis toggle terpisah.
- **Background**: Obsidian (#07080c), Void (#000000), Slate (#111826), Studio gradient (CSS di belakang canvas).
- **Loading progress**: `THREE.LoadingManager` → progress bar saat parse (GLTFLoader parse dari buffer).
- **Error handling**: tampilkan panel error bila GLB rusak/kosong; tidak fallback ke placeholder.
- **Resize**: `ResizeObserver` pada container + `renderer.setSize(w,h,false)`.
- **Render on demand**: `controls.addEventListener("change", render)`; saat idle tidak ada frame.
- **Dispose**: `traverse` → `geometry.dispose()`, `material` (array/objek) → texture dispose +
  `material.dispose()`; hapus object dari scene; `renderer` dipertahankan selama view aktif.
- **Cache LRU**: `Map<entry, {group, meta, bytes}>`, max 3 (configurable di Settings).

## 5. Integrasi Database & Lazy Loading

- Object Database (Phase 1) & Explorer list memakai pagination server-side (`LIMIT/OFFSET`) —
  tidak memuat seluruh tabel ke memori.
- Klik baris → `ensure_glb(entry)` → `read_glb_bytes(entry)` → `GLTFLoader.parse` → auto-fit
  → inspector terisi dari data nyata (bukan tebakan).
- Metadata yang tidak tersedia ditampilkan **Unknown**/**—**, tidak dikarang.
- `explorer_models` menggabungkan:
  - `ide_models` (model ID, nama, txd_name, section, file IDE)
  - DFF dari `img_entries` (nama file, ukuran) yang sesuai `model_assets` (resolved)
- Tidak ada pemaksaan relasi: DFF tanpa model IDE tidak diberi Model ID; ditampilkan terpisah
  dengan `modelId = null`.

## 6. Inspector, Texture Browser, Collision Explorer, Favorites, Settings

- **Inspector kanan**: Model ID, Model name, DFF file, TXD file, jumlah vertex/triangle/geometry/
  material/texture, bounding box min/max, dimensi (x×y×z), status konversi GLB, cache path,
  Collision availability (via COL header), plus Pawn Code Generator.
- **Texture Browser**: daftar raster dari model terpilih (atau TXD yang diketik); thumbnail PNG
  (data URI dari base64 IPC), nama, resolusi, format D3D (`DXT1`/`DXT3`/`A8R8G8B8`/`X8R8G8B8`),
  alpha (dari field depth/format), material/model terkait, preview besar.
- **Collision Explorer**: pilih `.col` entry; tampilkan magic/COL2/COL3, nama, bbox, sphere radius,
  body bytes + label "body mesh belum didukung".
- **Favorites**: simpan model/dff ke SQLite; klik → buka di 3D Explorer.
- **Settings**: cache limit (1–6), default lighting, default background, shadow on/off,
  auto-fit toggle; disimpan di `localStorage` (frontend, tidak mengubah konfigurasi sistem).

## 7. Pawn Code Generator

- Inputs: Model ID, X, Y, Z, RX, RY, RZ.
- Variants:
  - Streamer: `CreateDynamicObject(modelid, x, y, z, rx, ry, rz, vw, interior, world, streamdistance, drawdistance);`
  - Native SA-MP: `CreateObject(modelid, x, y, z, rx, ry, rz);`
  - Player: `CreatePlayerObject(playerid, modelid, x, y, z, rx, ry, rz);`
- Validasi: modelid 0–200000 (integer), koordinat finite (float), rotasi finite.
- Tombol: Copy Model ID, Copy Pawn Code, Save Preset (SQLite `pawn_presets`).
- Salin memakai `navigator.clipboard.writeText` dengan fallback `textarea` + `execCommand`.

## 8. Performa

- Render on demand; pixelRatio cap 2; `powerPreference: "high-performance"`.
- Lazy GLB: hanya model yang dipilih.
- Dispose penuh pada eviction (LRU 3).
- Geometry/texture tidak menumpuk antar load (unit test/dispose check di konsol).
- Tidak ada requestAnimationFrame loop terus-menerus.

## 9. Testing

- `cargo test` — unit test baru untuk `explorer_models` (pagination/dedup), `model_details`
  (kolom Unknown tidak dikarang), `ensure_glb` (cache hit/miss), `pawn_preset`, `favorites`,
  migrasi 3→4 (data lama tetap).
- Validasi runtime GLB nyata: `bistrobar.dff.glb`, `boxkitch.dff.glb`, `airfront_front.dff.glb`,
  `alpha_fence.dff.glb`, `cj_bag_det.dff.glb`, `bridge_1.dff.glb`.
- **Validasi di dalam WebView**: jalankan Tauri dengan
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`, lalu skrip Node (WebSocket
  bawaan Node 24) via CDP: navigate `#/viewer`, pilih model, tunggu canvas non-kosong,
  `Page.captureScreenshot` → simpan PNG; ambil `canvas.width/height`, jumlah mesh/triangle/material
  dari scene, `renderer.info.memory` (geometries/textures) untuk bukti rendering nyata.
- Validasi offline: blokir jaringan (matikan Wi-Fi / firewall) atau periksa log fasilitas CDP
  `Network.requestWillBeSent` agar tidak ada request eksternal.

## 10. Batasan yang Dipertahankan

- Tidak menyentuh GTA SA original, `D:\SERVER_SAMP_CEF`, DB existing, atau file lama.
- Tidak ada CDN/API online. Three.js di-bundle lokal.
- Tidak ada dependency baru selain `three` (+ `@types/three` bila perlu) — butuh persetujuan eksplisit.
