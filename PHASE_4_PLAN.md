# PHASE_4_PLAN.md — Mapping Studio

> Phase 1–3 dipertahankan utuh. Phase 4 menambah 3D scene editor offline:
> Object Library, Scene Hierarchy, Transform Gizmos, Undo/Redo, Scene
> Persistence (SQLite), dan Pawn Exporter. Semua lokal — tanpa CDN, tanpa API
> online, tanpa download aset otomatis.

---

## 0. Inspeksi Arsitektur Existing

| Area | Kondisi |
|---|---|
| Frontend | TypeScript + Vite, vanilla DOM builder (`src/ui/dom.ts`), shell + hash routing (`src/main.ts`), tema Obsidian Cyber (`src/styles/theme.css`) |
| Views | `dashboard`, `objects`, `assets`, `viewer`, `textures`, `collision`, `favorites`, `settings` |
| 3D | `src/three/viewer.ts` — `Viewer3D` (Three.js 0.188, GLTFLoader, OrbitControls, render on-demand, LRU cache 3 GLB) |
| Backend IPC | `src-tauri/src/commands.rs` — 30 command Phase 1–3 |
| Parser | `img`, `ide`, `chunk`, `dff`, `txd`, `col` (header saja), `glb`, `convert` |
| DB | SQLite `%APPDATA%/com.databyte.gtasamp.objectexplorer/objects.sqlite3`, `user_version = 4`; `img_entries` 16.316 baris (12.964 DFF, 2.759 TXD, 216 COL), `ide_models` 86 baris (default.ide saja — map IDE tidak ada di instalasi lokal), `objects` kosong |
| Cache GLB | `%APPDATA%/.../glb_cache/*.glb` + `conversion_cache` |
| Test existing | `cargo test`, `node scripts/validate-*.mjs` via CDP port 9222 (WebView2 remote debugging) |

### Fakta penting yang memengaruhi desain

1. **Model ID hanya ada untuk 86 model** (default.ide). DFF map (mis. `bistrobar.dff`)
   tidak punya Model ID → inspector menampilkan **Unknown**, dan Pawn exporter
   **tidak boleh mengarang ID** (objek dilaporkan, default dilewati + warning).
2. **Tidak ada file models/map IDE** di instalasi lokal → tidak ada import tambahan.
3. **Konversi GLB**: vertex GTA `(x,y,z)` → glTF `(x, z, -y)` (rotasi −90° X).
4. **Tidak ada `tauri-plugin-dialog/fs`** di `Cargo.toml` dan capabilities hanya
   `core:default` → semua dialog nama/konfirmasi dibuat sebagai **modal DOM
   custom**; export `.pwn` ditulis lewat **command Rust** ke folder Documents.
5. Three.js 0.188: `TransformControls` extends `Controls`, helper diambil dengan
   `getHelper()` dan ditambahkan ke scene.

---

## 1. Arsitektur Mapping Studio

Route baru `#/studio` ("Mapping Studio", ikon `cube`, sidebar nav).

```
┌──────────────── studio-shell (grid 3 kolom + footer) ─────────────────┐
│ LEFT (Object Library)  │ CENTER (viewport)        │ RIGHT (scene)    │
│ - search ID/nama       │ - toolbar: mode/space/   │ - Hierarchy      │
│ - filter kategori*     │   snap/grid/undo/redo/   │ - Inspector      │
│ - list hasil + Add     │   scene/save/export      │   transform      │
│ - Favorites            │ - Three canvas           │   model info     │
│ - Recent (localStorage)│ - grid, axes, gizmo      │                  │
├──────────────────────── bottom status bar (full width) ──────────────┤
│ N objects · M selected · scene name (saved/unsaved) · export status  │
└──────────────────────────────────────────────────────────────────────┘
```
\* Kategori dari tabel `objects` (Phase 1) kosong di DB saat ini; filter
kategori hanya ditampilkan bila `listCategories()` mengembalikan data.

### Modul baru (frontend)

| File | Isi |
|---|---|
| `src/lib/coords.ts` | Konversi GTA ⇄ Three (posisi, rotasi ZXY, quaternion) — sumber tunggal kebenaran |
| `src/lib/scenes.ts` | Wrapper IPC scene + tipe baris scene |
| `src/studio/model.ts` | `SceneItem`, `SceneDoc` (Map + order + selection), serialisasi |
| `src/studio/history.ts` | Command-based undo/redo (`History`, `Command`), limit 250, tanpa snapshot seluruh scene |
| `src/studio/pawn.ts` | Pawn exporter murni (tanpa DOM) untuk CreateObject/CreatePlayerObject/CreateDynamicObject/CreateDynamicObjectEx |
| `src/studio/library.ts` | Akses object library (explorerModels search, favorites, recent) |
| `src/three/studio.ts` | `Studio3D`: renderer, orbit, TransformControls, template GLB cache + instance sharing, selection, gizmo, grid, snap, raycast, render on-demand |
| `src/views/studio.ts` | UI Mapping Studio (panel kiri/tengah/kanan, toolbar, modal scene manager + export dialog, shortcuts) |
| `src/ui/modal.ts` | Modal DOM custom (prompt teks & konfirmasi) — pengganti dialog native |

### Backend baru (Rust)

| File | Isi |
|---|---|
| `src-tauri/migrations/0005_phase4.sql` | Tabel `scenes`, `scene_objects` (aditif, `user_version → 5`) |
| `src-tauri/src/scenes.rs` | list/create/load/save/rename/duplicate/delete + unit test in-memory |
| `commands.rs` (+8) | `scene_list`, `scene_create`, `scene_load`, `scene_save`, `scene_rename`, `scene_duplicate`, `scene_delete`, `export_pawn_file` |
| `lib.rs` | register module + command |

**Format simpan**: SQLite (bukan file ad-hoc) — scene = 1 row `scenes`, objek =
N row `scene_objects` (kolom transform GTA-space + referensi `entry_name`,
`model_id`, `model_name`). **Tidak ada salinan GLB** di DB — hanya referensi ke
entry IMG; GLB tetap di cache Phase 2/3. Save = transaksi `DELETE` + `INSERT`
(prepared statement dipakai ulang). `updated_at` di-update; `object_count`
dihitung dengan `COUNT`.

---

## 2. Koordinat & Rotasi (riset + keputusan)

### 2.1 Sistem koordinat

| Sistem | Up | Catatan |
|---|---|---|
| GTA SA world / SA-MP CreateObject | +Z | +X timur, +Y utara; rotasi Euler dalam derajat |
| GLB (glTF 2.0) / Three.js | +Y | konversi existing `(x,y,z) → (x,z,−y)` = `R_x(−90°)` |
| SA-MP Pawn | +Z | `CreateObject(modelid, X, Y, Z, rX, rY, rZ)` |

`M = R_x(−90°)` adalah rotasi (det = +1), sehingga basis berubah tetapi
handedness tidak berubah. Maka untuk sebuah objek:

```
posisi_three   = M · posisi_gta
rotasi_three   = M · R_gta · M⁻¹        (konjugasi, quaternion)
skala_three    = skala_preview
```

Kebalikannya: `posisi_gta = M⁻¹ · posisi_three`, `R_gta = M⁻¹ · R_three · M`.
`M⁻¹ = R_x(+90°)`.

### 2.2 Urutan rotasi SA-MP = ZXY (intrinsik)

Bukti: MTA Wiki `setElementRotation` — *"ZXY: rotation about the Z axis (up),
then about the resulting X axis (right), and finally about the resulting Y axis
(front). **This is the default rotation order for objects**"*. Jadi

```
R(rx, ry, rz) = R_z(rz) · R_x(rx) · R_y(ry)      (intrinsik Z→X→Y)
```

Ekstraksi dari matriks `R` (baris `i`, kolom `j` = `R[i][j]`):
- `rx = asin(clamp(R[2][1], −1, 1))`
- `rz = atan2(−R[0][1], R[1][1])`
- `ry = atan2(−R[2][0], R[2][2])`
- gimbal lock (`|R[2][1]| ≈ 1`): `ry = 0`, `rz = atan2(R[1][0], R[0][0])`.

Rotasi disimpan di dokumen dalam **derajat GTA/SA-MP (ZXY)**; Three memakai
quaternion hasil konjugasi. Gizmo Rotate bekerja di ruang Three, lalu
`quaternionToGtaEuler` menormalkan kembali ke rx/ry/rz untuk inspector, Pawn
export, dan penyimpanan. Nilai dinormalisasi ke rentang `[-180, 180]`.

### 2.3 Unit test

`scripts/test-coords.mjs` (Node, memuat `src/lib/coords.ts` via esbuild):
- posisi round-trip `gta→three→gta`.
- `rz=90` memutar +X→+Y di GTA (dan +X→−Z di Three).
- `rx=90` memutar +Y→+Z di GTA.
- `ry=90` memutar +Z→+X di GTA.
- rotasi gabungan acak (30 kasus) round-trip `euler→quat→euler` < 1e-6°, dan
  `R_gta = M⁻¹·R_three·M` cocok dengan matriks ZXY eksplisit.
- gimbal lock `rx=±90`.
- kasus nyata: `(x,y,z)=(1234.5,−678.25,12.75)`, `(rx,ry,rz)=(10,20,30)`.

---

## 3. Pawn Exporter

Signatur diverifikasi dari sumber resmi (open.mp docs, SA-MP Wiki, dan
`streamer.inc` v2.9.6 — `Streamer_IncludeFileVersion = 0x296`):

```pawn
CreateObject(modelid, Float:X, Float:Y, Float:Z, Float:rX, Float:rY, Float:rZ, Float:DrawDistance = 0.0)
CreatePlayerObject(playerid, modelid, Float:X, Float:Y, Float:Z, Float:rX, Float:rY, Float:rZ, Float:DrawDistance = 0.0)
native CreateDynamicObject(modelid, Float:x, Float:y, Float:z, Float:rx, Float:ry, Float:rz,
    worldid = -1, interiorid = -1, playerid = -1,
    Float:streamdistance = STREAMER_OBJECT_SD, Float:drawdistance = STREAMER_OBJECT_DD,
    areaid = -1, priority = 0);
native CreateDynamicObjectEx(modelid, Float:x, Float:y, Float:z, Float:rx, Float:ry, Float:rz,
    Float:streamdistance = STREAMER_OBJECT_SD, Float:drawdistance = STREAMER_OBJECT_DD,
    const worlds[] = { -1 }, const interiors[] = { -1 }, const players[] = { -1 },
    const areas[] = { -1 }, priority = 0, maxworlds = sizeof worlds, ...);
```
`STREAMER_OBJECT_SD = 300.0`, `STREAMER_OBJECT_DD = 0.0`. Tidak ada native
scale di SA-MP/open.mp maupun streamer 2.9.6 → **scale = preview-only**:
objek dengan skala ≠ 1 tetap diekspor tetapi dilaporkan (warning + komentar
`// scale (x, y, z) tidak didukung; diekspor tanpa skala`).

Opsi exporter: target (`samp` | `player` | `streamer` | `streamer-ex`),
presisi desimal (0–6), komentar nama objek, komentar grup, scope (all/selected),
`playerid`, draw distance, parameter streamer (world/interior/player/stream/area/priority).
Objek tanpa Model ID → dilewati + warning (tidak dikarang). Output deterministik.

Validasi: `scripts/test-pawn.mjs` (unit) + cek jumlah argumen & keseimbangan
kurung tiap baris call.

---

## 4. Scene Doc, Command Undo/Redo

`SceneItem` (state yang disimpan): `instanceId`, `instanceName`, `entryName`,
`modelId`, `modelName`, `x,y,z,rx,ry,rz` (GTA), `sx,sy,sz`, `visible`, `group`.

Command yang didukung (tidak menyimpan snapshot seluruh scene):

| Command | Data yang disimpan |
|---|---|
| AddObjects | item + index |
| RemoveObjects | item + index (undo = restore ke index sama) |
| Transform | ids + before/after (`pos/rot/scale`) — dipakai move/rotate/scale |
| Rename | id + old/new name |
| Duplicate | = AddObjects(clones) |
| Group / Ungroup | ids + nama grup lama/baru |

Saat drag gizmo: visual di-update langsung (tanpa command), snapshot `before`
diambil saat `mouseDown`, command di-push saat `mouseUp` hanya jika berubah.
Numeric input memakai `SetTransform` command.

---

## 5. Three.js Studio (`src/three/studio.ts`)

- Renderer: Three.js 0.188, pixel ratio ≤ 2, **shadow map off** (hemat GPU untuk
  500 instance), lighting studio (ambient + key + fill + hemi).
- OrbitControls + `TransformControls` (mode `translate|rotate|scale`, space
  `world|local`, snapping built-in: `translationSnap`, `rotationSnap` (radian),
  `scaleSnap`).
- Anchor object = proxy gizmo: single selection → gizmo menempel pada objek;
  multi-selection → delta matriks diterapkan ke semua objek terpilih.
- Template cache: GLB di-parse **sekali** per `entryName`; setiap instance =
  `template.clone(true)` yang **berbagi geometry & material** (tidak ada
  duplikasi geometri di memori). Template dengan 0 pemakai di-evict LRU (maks 32)
  dan resource di-dispose sekali.
- Raycast pick (pointerdown/up dengan ambang gerak 4 px, shift/ctrl = toggle),
  BoxHelper untuk outline seleksi.
- Grid: `GridHelper` di field XZ (Three Y = GTA Z), ukuran & divisi configurable;
  AxesHelper; grid bisa disembunyikan.
- Camera: orbit + preset (front/back/left/right/top/bottom/iso) + frame selection.
- Render on-demand (`requestRender` rAF tunggal) seperti `Viewer3D`.
- `dispose()` penuh saat pindah route (geometry/material/texture/helper/renderer).
- Debug hook `window.__objectExplorerStudio` untuk validasi CDP.

---

## 6. Scene Persistence (SQLite)

```sql
CREATE TABLE IF NOT EXISTS scenes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS scene_objects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scene_id INTEGER NOT NULL REFERENCES scenes(id) ON DELETE CASCADE,
    instance_id TEXT NOT NULL,
    instance_name TEXT NOT NULL,
    entry_name TEXT NOT NULL,
    model_id INTEGER,
    model_name TEXT NOT NULL DEFAULT '',
    x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0, z REAL NOT NULL DEFAULT 0,
    rx REAL NOT NULL DEFAULT 0, ry REAL NOT NULL DEFAULT 0, rz REAL NOT NULL DEFAULT 0,
    sx REAL NOT NULL DEFAULT 1, sy REAL NOT NULL DEFAULT 1, sz REAL NOT NULL DEFAULT 1,
    visible INTEGER NOT NULL DEFAULT 1,
    group_name TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    UNIQUE (scene_id, instance_id)
);
CREATE INDEX IF NOT EXISTS idx_scene_objects_scene ON scene_objects (scene_id, sort_order);
```
Fitur: New Scene, Open, Save, Save As, Rename, Duplicate, Delete; metadata
(created/updated/object count). Scene terakhir yang dibuka diingat di
`localStorage` → otomatis terbuka kembali setelah aplikasi dibuka ulang.

---

## 7. Performance

Target: Windows 11, RTX 3050 6GB, 16GB RAM.
- Satu parse GLB per model; instance berbagi geometry/material.
- Template LRU 32; disposal benar.
- Render on-demand; tidak ada loop idle.
- Persistence: transaksi tunggal, prepared statement; 500 objek ≪ 1 s.
- Library tidak memuat seluruh aset: pagination 40 + search server-side.
- Ukur: 10 / 50 / 100 / 250 / 500 objek → render calls, triangles, frame ms,
  `performance.memory.usedJSHeapSize`, waktu save/load, ukuran DB.

## 8. Collision Research (research-only)

`COL_FORMAT_RESEARCH.md` + `scripts/col-research.mjs` (membaca `models/coll/*.col`
dan 216 entry `col` di `gta3.img` via offset DB, memvalidasi tiap field:
tiling ukuran entry, offset relatif +4, jumlah vertex/face/group, face index,
fixed-point /128, sphere/box, face group 28 byte, shadow mesh, flags).
Tidak ada perubahan parser COL di Phase 4 (implementasi body menunggu validasi
lanjut di fase berikutnya).

## 9. Validasi

- `cargo test` (scenes + existing tests).
- `node scripts/test-coords.mjs`, `node scripts/test-pawn.mjs`.
- `npm run build` (tsc + vite).
- `node scripts/validate-studio.mjs` via CDP 9222 di Tauri WebView:
  tambah/move/rotate/scale/duplicate/delete/multi-select, undo/redo, save,
  reload, duplicate model, pawn export, skala 10–500 objek, screenshot.

## 10. Batasan yang Diakui

- Scale tidak didukung SA-MP/streamer → hanya preview.
- Model ID hanya untuk model di `ide_models` (86 model default.ide); map object
  tanpa IDE menampilkan Model ID Unknown dan tidak diekspor.
- COL body parser belum diimplementasikan (research-only).
- Dialog file native tidak dipakai (tanpa plugin dialog); export `.pwn` ke
  folder `Documents\GTA SA-MP Object Explorer\exports`.
