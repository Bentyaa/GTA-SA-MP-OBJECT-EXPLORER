# PHASE_5_PLAN.md — Advanced Mapping & Asset Completion

> Phase 1–4 preserved. Phase 5 closes the gaps found in Phase 4 validation:
> complete IDE catalogue, a real COL2/COL3 body parser + collision viewer,
> full gizmo coverage, 1k–2k mapping performance, real Pawn compiler /
> runtime validation, and an isolated SA-MP runtime check.

---

## 0. Inspeksi arsitektur & lingkungan (fakta)

| Area | Temuan |
|---|---|
| Workspace | Phase 4 utuh: `src-tauri/src/{scenes.rs, commands.rs, assets/*}`, `src/{views,studio,three,lib}` |
| DB | `%APPDATA%/com.databyte.gtasamp.objectexplorer/objects.sqlite3`, `user_version = 5`; `img_entries` 16.316 (12.964 DFF, 2.759 TXD, 216 COL); `ide_models` masih 86 baris dari `default.ide` |
| IDE nyata | `D:\GTA\GTA SAMP ORI\data\gta.dat` berisi **54 baris `IDE`** → semua ada di `data\maps\**`; total 14.258 definisi model, ID 615…18630, 0 duplikat internal; `data\default.ide` 86 definisi (sudah diimpor); `vehicles.ide` (cars) & `peds.ide` (peds) ada tapi tidak direferensikan `gta.dat`; `SAMP\SAMP.ide` 1.436 definisi (ID 1242…19999, 1 overlap dengan map IDE) + `SAMP.img` 66 MB |
| IDE parser | `assets/ide.rs`: section model `objs,tobj,anim,weap,veh,peds,hier`; non-model `txdp,2dfx,path,cars,mlo`; parse dengan line errors/warnings + duplicate flag |
| Import IDE | `store::import_ide` replace-per-source (`DELETE ide_models WHERE source_id`), buat `asset_sources` + `scan_runs` + `import_logs`, link `model_assets` (dff/txd/col) lewat lookup `img_entries` |
| COL | `assets/col.rs` hanya header (0x20–0x47), `body_supported=false`; riset Phase 4 (`COL_FORMAT_RESEARCH.md`) memverifikasi seluruh layout via 8.255 entri |
| Viewer 3D | `three/viewer.ts` (GLB template + display mode + kamera), `views/viewer.ts` inspector (Model/Geometry/Collision/Textures/Pawn) |
| Gizmo | `three/studio.ts`: TransformControls + anchor (single = objek, multi = centroid), delta matrix; otomatis baru Translate X world |
| Pawn compiler lokal | `D:\Projects\GM_MAPPING\pawno\pawncc.exe` (compiler SA-MP, include `a_samp.inc` + `streamer.inc` **v2.9.4 / 0x294**), juga `D:\SERVER_SAMP\...\runtime\qawno\pawncc.exe` (open.mp, include open.mp) |
| Runtime terisolasi | `D:\Projects\GM_MAPPING` (samp-server.exe + pawno; ada proses `samp-server` user yang sedang jalan → tidak disentuh) dan `D:\SERVER_SAMP\KOTA IMPIAN ROLEPLAY\server\runtime` (omp-server + components; tidak disentuh). **`D:\SERVER_SAMP_CEF` tidak diakses sama sekali.** |
| Aset GTA | hanya dibaca; tidak ada perubahan |

Tidak ada dependensi baru (npm/Cargo) yang dibutuhkan.

---

## 1. PRIORITY 1 — Complete IDE database

**Backend** — modul baru `src-tauri/src/ide_catalog.rs` + migrasi `0006_phase5.sql`:

```sql
CREATE TABLE IF NOT EXISTS ide_discoveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  install_root TEXT NOT NULL,
  gta_dat TEXT NOT NULL,
  total_refs INTEGER NOT NULL DEFAULT 0,
  found_refs INTEGER NOT NULL DEFAULT 0,
  missing_refs INTEGER NOT NULL DEFAULT 0,
  files_json TEXT NOT NULL DEFAULT '[]',
  summary_json TEXT NOT NULL DEFAULT '{}'
);
```

* `discover(gta_dat_path)`:
  * root = parent(parent(gta.dat)); baca baris `IDE <path>` (case-insensitive,
    `\` atau `/`), resolve relatif root.
  * kandidat tambahan: `data/default.ide` (core, sudah diimpor Phase 2),
    `data/vehicles.ide`, `data/peds.ide`, `data/txdcut.ide`, `SAMP/SAMP.ide`
    (kategori `samp`, opt-in), dan file `*.ide` di bawah `data/` yang tidak
    direferensikan (`unreferenced`).
  * tiap file: kategori (`map`/`core`/`gameplay`/`samp`/`unreferenced`),
    `declaredBy` (`gta.dat`/`well-known`/`scan`), `exists`, ukuran, jumlah
    definisi model (parse cepat via `ide::parse_str`), sudah diimpor atau belum
    (`asset_sources` cocok path, `last_scan_at`, jumlah baris di DB).
  * simpan snapshot ke `ide_discoveries`; kembalikan `IdeDiscovery`.
* `import_batch` tidak dibuat command baru — frontend memanggil
  `import_ide_file` per file (progres per-file, cancel lewat `cancel_import`,
  error per-file ditangkap & dilaporkan). `import_ide` sudah replace per
  source → record sumber lain tidak tersentuh.
* `coverage(conn)`:
  * `sources`: per IDE source (path, label, model rows, last_scan, status,
    duplicate rows, dff/txd/col resolved counts).
  * total definisi, **unique Model ID** (`COUNT(DISTINCT model_id)`),
    `duplicateIds` (lintas file & dalam file; `GROUP BY model_id HAVING > 1`).
  * `missingDff` = ide_models tanpa `model_assets(kind='dff', resolved=1)`
    (+count, sample, per-source breakdown), `missingTxd`, `missingCol`.
  * `unresolvedDff` = DFF di `img_entries` yang namanya tidak punya baris
    `ide_models.model_name` (count + sample + total DFF), `coveragePct`.
  * Model ID yang tidak ada di IDE tidak pernah dibuat.
* Command baru: `ide_discover(path)`, `ide_latest_discovery()`,
  `ide_coverage()`. Semua read-only terhadap aset GTA.

**Frontend** — route baru `#/ide` ("IDE Catalog", nav icon `database`):
panel Discovery (input path `gta.dat`, tombol Discover; tabel kandidat:
kategori, path relatif, ada/tidak, definisi model, status impor, checkbox
pilih) · tombol "Impor N file IDE" dengan progres per-file (nama file, jumlah
model, DFF/TXD/COL ter-link, error) + tombol Batal (`cancel_import`) ·
panel Coverage (kartu: file sumber, definisi, Model ID unik, duplikat,
missing DFF, missing TXD, missing COL, DFF tanpa IDE, coverage %) + tabel
duplikat + sample missing/unresolved.

**Bukti**: `scripts/ide-coverage-report.mjs` (CDP → `ide_discover`,
`import_ide_file` loop, `ide_coverage`) menulis `IDE_COVERAGE_REPORT.md` +
`validation/ide-coverage.json`.

---

## 2. PRIORITY 2 — COL2/COL3 body parser

`assets/col.rs` diperluas (API lama dipertahankan; struct ditambah):

* `ColBody { spheres, boxes, vertices, faces (indices+material+light),
  face_groups, shadow: Option<ColShadowMesh>, padding_bytes, flags }`
* `ColModel` + `model_id: u16`, `flags: u32`, `body: Option<ColBody>`,
  `body_status: String` (`"ok"` / `"unsupported: COLL v1"` / `"malformed: …"`),
  `stats: ColStats`.
* Konstanta dari `COL_FORMAT_RESEARCH.md` jadi named const; parsing ketat
  dengan limit memori: `MAX_ENTRY_BYTES` (16 MB), `MAX_VERTICES=200_000`,
  `MAX_FACES=400_000`, `MAX_GROUPS=10_000`, `MAX_SPHERES/BOXES=50_000`,
  `MAX_SHADOW_FACES=200_000`.
* Validasi seperti riset: tiling exact, offset `+4`, vertex `i16/128`, pad
  `payload % 6 ∈ {0,2}`, index wajah < jumlah vertex, face group `start ≤ end
  < numFaces`, shadow berakhir tepat di akhir entry, flag bit tak dikenal →
  warning.
* `COLL` v1 / COL4 → body `unsupported` (header-only seperti sebelumnya).
* Unit test sintetis: COL2 spheres+boxes saja, COL2 mesh tanpa group, COL3 dengan
  group + pad + shadow, dan **malformed**: file terlalu kecil, offset keluar
  entry, count raksasa (limit), vertex index out of range, face group count
  melebihi limit, shadow offset mundur, float non-finite, padding invalid,
  entry terpotong, magic asing.
* Command `collision_payload(entry_name)` → payload JSON untuk viewer:
  per model: header, `bodyStatus`, `spheres`, `boxes`, `mesh {positions f32,
  indices u32, faceMaterials, faceLights, padding, groupCount, groups [min,max,
  start,end]}`, `shadow {positions, indices}`, stats. Batas payload
  (`MAX_PAYLOAD_FACES = 120_000` per entry) → error jelas bila terlalu besar.
* `decode_col_entry` (header summary) ikut mengisi field baru; body_supported
  kini true untuk body valid + bodyStatus.
* Validasi korpus nyata: `scripts/validate-col.mjs` memanggil
  `collision_payload` untuk **semua 216 entry .col** di DB lewat IPC nyata dan
  membandingkan total dengan `col-research.json` (face/vertex/group/shadow/
  sphere/box, 0 gagal).

---

## 3. PRIORITY 3 — Collision viewer (Three.js)

* `three/viewer.ts`: group `collisionRoot` berisi:
  * mesh solid `BufferGeometry` non-indexed per-face color dari byte material
    (palet deterministik per indeks; UI menyebut "warna per indeks material
    file — nama material belum diverifikasi") + opacity ~0.55;
  * wireframe `LineSegments` (edge unik);
  * `Box3Helper` bbox dari header, sphere-line helper bounding sphere;
  * opsional shadow mesh overlay (warna berbeda);
  * API: `setCollision(payload|null)`, `setCollisionOptions({visible, wireframe,
    solid, bounds, hideModel, shadow})`, `collisionInfo()`; dispose penuh.
  * Tidak ada geometri karangan: semua vertex/face/indeks dari file COL.
* `views/viewer.ts`: saat model dipilih & `colAvailable`, panggil
  `collisionPayload(colEntry)`; blok "Collision" menampilkan status
  (ok / unsupported + alasan / malformed + alasan), statistik (model, sphere,
  box, vertex, face, group, shadow faces, material byte), toggle (tampilkan
  collision, wireframe, solid, bbox, bounding sphere, sembunyikan model,
  overlay shadow). Bila COL tidak ada → status eksplisit. Collision Explorer
  (`#/collision`) ikut menampilkan status body per entry.
* Validasi CDP: model dengan sibling `.col`, screenshot overlay, cek statistik
  DOM = payload, toggle → isi scene berubah, status unsupported jujur.

---

## 4. PRIORITY 4 — Complete transform gizmos + mouse validation

* `Studio3D.gizmoProbe({mode, axis, pixels/radiusPx/angleDeg})` diperluas:
  titik tekan handle di layar + vektor drag untuk Translate X/Y/Z, Rotate
  X/Y/Z (titik di ring, drag tangensial), Scale X/Y/Z (handle ujung sumbu),
  Uniform scale (handle tengah), menghormati `space` world/local (sumbu lokal =
  `anchor.quaternion`).
* `scripts/validate-gizmo.mjs` (CDP mouse nyata di WebView2):
  * Translate X/Y/Z (world): GTA x/y/z berubah sesuai sumbu; undo → semula;
    redo → nilai baru.
  * Rotate X/Y/Z: rx/ry/rz berubah (> 1°); undo/redo.
  * Scale X/Y/Z: hanya satu komponen sx/sy/sz berubah; undo/redo.
  * Uniform scale: sx=sy=sz berubah bersama.
  * Local space: objek rz=90 lalu translate sumbu X lokal → GTA Y berubah.
  * Multi-selection (2 objek): translate X → keduanya bergeser delta sama, satu
    undo mengembalikan keduanya.
  * Output `validation/gizmo-validation.json` + screenshot.

---

## 5. PRIORITY 5 — Mapping performance (500 / 1.000 / 2.000)

* Benchmark awal render per-instance (Phase 4) @ 500/1000/2000: FPS, draw
  calls, triangles, JS heap, working set proses (PowerShell `Get-Process`),
  save time, reopen time.
* **InstancedMesh** di `Studio3D` untuk duplikat model:
  * Ambang: ≥ 64 instance dengan `entryName` sama → dirender lewat
    `InstancedMesh` per primitive template (capacity tumbuh 2×), geometry/
    material tetap milik template → draw call turun dari 11×N ke 11 per model.
  * Matrix instance = `itemMatrix × primitiveLocalMatrix`; hidden = skala 0.
  * Picking: raycast `InstancedMesh` → `instanceId` → map slot→itemId.
  * Outline/selection & framing: AABB template × matrix item (tidak
    bergantung child mesh).
  * Kembali ke mode per-instance bila count < ambang/2 (hysteresis).
  * Dispose `InstancedMesh` (instance buffer) tanpa membuang geometry/material
    template; LRU template tetap.
* Verifikasi: 500/1000/2000 sebelum vs sesudah; akurasi transform (baca balik),
  tekstur tetap (screenshot), picking instance ter-instancing, undo/redo,
  save/reopen 2000 objek, memori. `scripts/validate-scale.mjs` →
  `validation/scale-validation.json`.

---

## 6. PRIORITY 6 — Pawn export validation (compiler nyata)

* Compiler lokal ditemukan (tidak diunduh/diinstal):
  `D:\Projects\GM_MAPPING\pawno\pawncc.exe` + include `a_samp.inc` +
  `streamer.inc` (v2.9.4/0x294); cadangan open.mp
  `D:\SERVER_SAMP\...\runtime\qawno\pawncc.exe` + include open.mp.
* `scripts/validate-pawn-compile.mjs`:
  1. Ambil kode ekspor nyata dari aplikasi (CDP `exportPawn` 4 target, presisi
     0/3/6, komentar, grup, scale warning, area/priority streamer).
  2. Susun file uji (include di atas, panggilan di dalam `OnGameModeInit`,
     `main()`), kompilasi dengan pawncc + include SA-MP/streamer.
  3. Catat exit code, error/warning, ukuran `.amx`; negatif test: argumen
     kurang 1 harus gagal kompilasi.
  4. Output `validation/pawn-compile.json` + artefak di `validation/pawn/`.
* Membedakan tegas: structural test (`test-pawn.mjs`) vs kompilasi nyata vs
  runtime (§7).

---

## 7. PRIORITY 7 — SA-MP runtime compatibility (terisolasi)

* Salin `samp-server.exe` + DLL + pawno (dari `D:\Projects\GM_MAPPING`) ke
  `%TEMP%\gtoe-runtime-<pid>` — tidak menyentuh `D:\SERVER_SAMP_CEF`, tidak
  menghentikan server user yang sedang jalan (port uji 7911, `announce 0`).
* `scripts/validate-runtime.mjs`:
  1. Gamemode uji berisi panggilan `CreateObject` hasil ekspor (≥ 6 objek,
     posisi/rotasi bervariasi: negatif, desimal, >180 equivalent).
  2. `OnGameModeInit`: buat objek, `GetObjectPos/GetObjectRot/IsValidObject` →
     `printf`; `print("RUNTIME_VALIDATION_DONE")`.
  3. Kompilasi pawncc lokal, jalankan samp-server, baca `server_log.txt`,
     hentikan proses.
  4. Bandingkan nilai kembalian server dengan nilai ekspor (toleransi 1e-3) →
     `validation/runtime-validation.json`.
  5. Dokumentasikan batas: sisi server (objek diterima & nilai tersimpan
     identik); render visual in-game tidak diotomasi; catatan perbedaan
     koordinat (Z-up, ZXY, rentang rotasi, scale tak didukung).

---

## 8. TESTING

`cargo check`, `cargo test`, `cargo build`; `npm run build`; unit test
`test-coords`, `test-pawn`; validasi lama (`validate-routes`, `validate-final`,
`validate-viewer`, `validate-studio` — diperbarui bila perlu); korpus COL nyata
(`validate-col`); IDE coverage (`ide-coverage-report`); gizmo mouse matrix
(`validate-gizmo`); skala 500/1000/2000 (`validate-scale`); kompilasi Pawn
(`validate-pawn-compile`); runtime SA-MP terisolasi (`validate-runtime`);
screenshot WebView baru.

## 9. PROTEKSI

Tidak menghapus file user, tidak mengubah aset GTA, tidak menyentuh
`D:\SERVER_SAMP_CEF`, tidak menghentikan server yang berjalan, tanpa CDN/API
online, tanpa unduh dependensi.
