# PHASE_4_REPORT.md — Mapping Studio

Phase 4 is implemented and validated inside the actual Tauri WebView (WebView2
+ `--remote-debugging-port=9222`). Evidence: `validation/studio-validation.json`
(0 failures), `validation/studio-validation-run.log` (exit 0),
`validation/col-research.json`, and 10 screenshots in `validation/`.

Validation commands run:

| Command | Result |
|---|---|
| `npm run build` (tsc --noEmit + vite) | ok (index 824 kB / gzip 214 kB) |
| `node scripts/test-coords.mjs` | 21 passed, 0 failed |
| `node scripts/test-pawn.mjs` | 39 passed, 0 failed |
| `cd src-tauri; cargo test` | 67 passed, 0 failed (4 consecutive runs; 26 ignored probes) |
| `node scripts/col-research.mjs` | 8,255 / 8,255 COL2/COL3 entries validated, 0 failed |
| `node scripts/validate-studio.mjs` (Tauri WebView, CDP) | 9 check groups, **0 failures**, exit 0 |
| `node scripts/validate-routes.mjs` (Phase 3 regression) | exit 0 |

---

## 1. New files

**Backend (Rust)**
| File | Role |
|---|---|
| `src-tauri/migrations/0005_phase4.sql` | `scenes` + `scene_objects` tables, index (additive, `user_version → 5`) |
| `src-tauri/src/scenes.rs` | list / create / load / save / rename / duplicate / delete + 5 unit tests (incl. 500-object round-trip) |

**Frontend (TypeScript)**
| File | Role |
|---|---|
| `src/lib/coords.ts` | GTA ⇄ Three position / rotation (ZXY) / quaternion conversion |
| `src/lib/scenes.ts` | Scene IPC wrappers (+ `exportPawnFile`) |
| `src/studio/model.ts` | `SceneItem`, `SceneDoc`, transforms, row mapping |
| `src/studio/history.ts` | Command-based undo/redo stack (limit 250, merge support) |
| `src/studio/commands.ts` | Add / Remove / Transform / Rename / Group / Visibility commands |
| `src/studio/pawn.ts` | Pawn exporter (4 targets, pure functions) |
| `src/studio/library.ts` | Object Library search/favorites/recent + hand-off queue |
| `src/three/studio.ts` | `Studio3D` engine (renderer, orbit, TransformControls, templates, picking, grid, stats, dispose) |
| `src/views/studio.ts` | Mapping Studio view (library, viewport, toolbar, hierarchy, inspector, modals, shortcuts, debug hook) |
| `src/ui/modal.ts` | DOM modals (prompt / confirm / generic) replacing unavailable native dialogs |

**Scripts / tests / docs / evidence**
| File | Role |
|---|---|
| `scripts/test-coords.mjs` | Coordinate conversion unit tests |
| `scripts/test-pawn.mjs` | Pawn exporter unit tests |
| `scripts/col-research.mjs` | COL2/COL3 body layout validation over real assets |
| `scripts/validate-studio.mjs` | CDP runtime validation in the Tauri WebView |
| `PHASE_4_PLAN.md`, `PHASE_4_REPORT.md`, `COL_FORMAT_RESEARCH.md` | Plan, report, COL research |
| `validation/studio-validation.json`, `validation/studio-validation-run.log` | Runtime report + console log |
| `validation/col-research.json` | Per-entry COL evidence (8,269 entries) |
| `validation/studio-01-empty.png` … `studio-06-scale-500.png` | 10 WebView screenshots |

## 2. Modified files

| File | Change (all additive / behaviour-preserving) |
|---|---|
| `src-tauri/src/db/migrations.rs` | register migration 5, `LATEST_VERSION = 5` |
| `src-tauri/src/commands.rs` | + `scene_list`, `scene_create`, `scene_load`, `scene_save`, `scene_rename`, `scene_duplicate`, `scene_delete`, `export_pawn_file` |
| `src-tauri/src/lib.rs` | `pub mod scenes;` + register the 8 commands |
| `src-tauri/src/assets/tests_explorer.rs` | test fixture temp dir unique per call — fixes an intermittent parallel-test race (see §12) |
| `src/lib/types.ts` | `SceneSummary`, `SceneObjectRow`, `SceneDetail` |
| `src/lib/api.ts` | `call()` exported for `lib/scenes.ts` (no behaviour change) |
| `src/lib/context.ts` | `RouteId` += `studio` |
| `src/main.ts` | route `studio` → `renderStudio` |
| `src/ui/shell.ts` | nav entry "Mapping Studio" (cube icon); phase chip `PHASE 4` |
| `src/styles/theme.css` | appended Mapping Studio, modal, exporter, scene-manager styles (Obsidian Cyber variables reused) |
| `package.json` | scripts `test:coords`, `test:pawn`, `research:col` |
| `src/views/viewer.ts` | inspector action "Tambah ke Mapping Studio" (hand-off to the studio route) |

Phase 1/2/3 files were not removed or rewritten; the only change inside a Phase 3
view is the extra inspector button. `README.md` was intentionally left as is.

## 3. Mapping Studio features

Route `#/studio` ("Mapping Studio", sidebar + topbar title/subtitle) — layout
in the Obsidian Cyber theme: **left** Object Library · **centre** toolbar +
Three.js viewport + grid + axes + gizmo · **right** Scene Hierarchy +
Selected Object Inspector · **bottom** status bar (object count / selection /
undo label · scene + save state + draw calls/triangles/RAM · export path).
Screenshots `studio-01`, `studio-02`, `studio-06-*`.

**Object Library (left)**
- Tabs Objects / Favorites / Recent (recent = localStorage, 12 entries).
- Search by Model ID / name / DFF via the existing server-side
  `explorer_models` query (pagination 40, total 12,964 DFF, 325 pages — never
  the whole library in the viewport).
- Click a row → adds to the scene (spawns at the orbit target on a spiral,
  ground plane z = 0). Real `modelId` / `modelName` / `entryName` are kept; a
  DFF without an IDE row stays `modelId = null` (UI shows "—").

**Placement & editing**
- Add object, select (viewport raycast or hierarchy), move / rotate / scale via
  `TransformControls` gizmo (W / E / R, world or local space), numeric inputs
  for X/Y/Z, RX/RY/RZ, SX/SY/SZ (commit on Enter/blur), duplicate (Ctrl+D),
  delete (Del), rename (✎ / inspector / double-click), multi-select
  (Ctrl/Shift click in hierarchy or with Shift/Ctrl click in viewport),
  group/ungroup (Ctrl+G / Ctrl+Shift+G, group headers in the hierarchy),
  hide/show per instance (◉ / ○, hidden objects are excluded from raycast,
  frame, helpers and default Pawn export).
- Toolbar: Undo/Redo (with labels + tooltips), Duplicate, Group, Ungroup,
  Delete, Scenes…, Baru, Simpan (Ctrl+S), Save As…, Export Pawn…, gizmo
  mode/space, snap On/Off with POS/ROT/SCL step fields, Grid toggle, grid
  size/step selectors, Axes toggle, camera presets + Fit (F).
- Shortcuts: Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z, Ctrl+D, Ctrl+A, Ctrl+G,
  Ctrl+Shift+G, Ctrl+S, Delete/Backspace, Esc (deselect), W/E/R, F.

**Scene Hierarchy (right top)** — every placed object with visibility toggle,
`#ModelID` (or `#—`), instance name, hover actions (rename / duplicate /
delete), group headers; selecting a row updates viewport gizmo + inspector.

**Selected Object Inspector (right bottom)**
- Single selection: name, 9 numeric transform fields, reset rotation / scale.
- Multi-selection: count + names + Group / Ungroup / Duplicate / Hapus.
- Model information: Model ID, model name, DFF file, TXD file, vertices,
  triangles, materials, textures, dimensions, group, visible, original asset
  transform, current scene transform (live during gizmo drags). Missing
  metadata is displayed as **Unknown** (verified in WebView).

**Scenes modal** (toolbar "Scenes…"): list with object count + updated time,
Buka / Rename / Duplikat / Hapus (confirm), "+ Scene baru"; prompts/confirms are
custom DOM modals (`src/ui/modal.ts`) because wry/WebView2 offers no native
dialog and no dialog plugin is installed.

**Persistence** — SQLite tables `scenes` / `scene_objects` (Phase 4 migration 5),
see §6. Last opened scene id is remembered in `localStorage`; on app restart
the studio re-opens that scene (or the most recently updated one) automatically.

**Hand-off from 3D Explorer**: the Phase 3 viewer inspector now has
"Tambah ke Mapping Studio" → queues the model (entry, Model ID, name, size)
and navigates to `#/studio`, which adds it to the current scene once.

## 4. Transform coordinate conversion (investigated, documented, tested)

Facts and derivation are in `PHASE_4_PLAN.md` §2 and the header of
`src/lib/coords.ts`:

| Space | Up axis | Conversion |
|---|---|---|
| GTA SA / SA-MP world & `CreateObject` | +Z | source of truth in the document |
| GLB / Three.js | +Y | existing exporter maps vertex `(x, y, z) → (x, z, −y)` |
| SA-MP Pawn | +Z | exported from the GTA-space document values |

- The GLB mapping is the rotation **M = Rx(−90°)** (det = +1). So a placed
  object in Three.js is `p_three = M·p_gta`, `R_three = M·R_gta·M⁻¹`
  (quaternion conjugation) and back with `M⁻¹ = Rx(+90°)`.
  Three.js coordinates are therefore **not** exported directly.
- **Rotation order**: SA-MP/GTA object rotations are intrinsic **ZXY**
  (`R = Rz(rz)·Rx(rx)·Ry(ry)`), cited from MTA Wiki `setElementRotation`
  ("ZXY … This is the default rotation order for objects"). Extraction:
  `rx = asin(R21)`, `rz = atan2(−R01, R11)`, `ry = atan2(−R20, R22)`, with a
  gimbal-lock branch at `|R21| ≈ 1`. Degrees are stored/wrapped to `[-180, 180]`.
- Verified by `node scripts/test-coords.mjs` (21 checks): axis mappings
  (`rz=90` → GTA +X→+Y, `rx=90` → +Y→+Z, `ry=90` → +Z→+X; the same in Three
  space after conjugation), explicit ZXY matrix vs quaternion, `R_three` equals
  the conjugated matrix, 60 random round-trips (40 canonical exact-angle, 20
  matrix-equality), gimbal lock at rx = ±90, real value round-trip
  `(1234.5, −678.25, 12.75) / (10, 20, 30)`.
- Verified again inside the WebView through the real Three.js groups:
  doc → object → `readItemTransform` returns `(1234.5, −678.25, 12.75)` and
  `(10, 20, 30)` within 0.001 (check `coord-roundtrip`).
- Scale passes through unchanged on the local axes and is preview-only (§5).

## 5. Pawn export validation

Signatures were taken from primary sources, not memory: open.mp docs
`CreateObject` / `CreatePlayerObject` (optional `Float:DrawDistance`), SA-MP
Wiki `CreateObject`, and the actual `streamer.inc` from
`samp-incognito/samp-streamer-plugin` (`Streamer_IncludeFileVersion = 0x296`,
i.e. streamer 2.9.6):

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
`STREAMER_OBJECT_SD = 300.0`, `STREAMER_OBJECT_DD = 0.0`. Searching
`streamer.inc` for "Scale" returned **no** native and SA-MP/open.mp docs expose
no scale parameter → scale is preview-only.

Exporter behaviour (`src/studio/pawn.ts`, `Export Pawn…` dialog):
- Targets: `CreateObject` (`samp`), `CreatePlayerObject` (`player`),
  `CreateDynamicObject` (`streamer`), `CreateDynamicObjectEx` (`streamer-ex`).
- Options: scope (all / selected), precision 0–6 (default 3), per-object name
  comments, group comments, `playerid`, DrawDistance, streamer world/interior/
  player/stream distance/draw distance/area/priority. 12-arg streamer call by
  default; area/priority appended only when non-default (14 args).
- Objects without a Model ID are **skipped and reported** (never invented);
  hidden objects are skipped by default; scale ≠ 1 emits a `// WARNING …`
  line and a note (inline `// scale preview-only` when name comments are off).
- Header shows scene name, target, exported/skipped/scale-warning counts,
  `#include <a_samp>` or `<streamer>`; output is CRLF and deterministic.
- Copy Pawn code (clipboard + textarea fallback), Export .pwn (Rust
  `export_pawn_file` → `Documents/GTA SA-MP Object Explorer/exports/<scene>.pwn`,
  path shown in the status bar).

Verified:
- `node scripts/test-pawn.mjs`: **39 checks pass** — arg counts per target
  (7/8, 8/9, 12/14, 14), exact argument text, includes, precision formatting,
  no negative zero, skip reasons (unknown ID, hidden), scale warnings,
  determinism, balanced parentheses/braces.
- WebView (`pawn-export`), 4-item scene (2 real ID #325, 2 without ID incl. 1
  hidden, 1 scaled): streamer → exported 2 / skipped 2 / warnings 2; code has
  `CreateDynamicObject(325, …, -1, -1, -1, 300.000, 0.000);`,
  `// SKIPPED […] Model ID tidak diketahui`, `// WARNING … skala (1.500, …)`,
  no `NaN|undefined|null`; `CreateObject(325, …)` with `#include <a_samp>`;
  `CreatePlayerObject(0, 325, …)`;
  `CreateDynamicObjectEx(325, …, {-1}, {-1}, {-1}, {-1}, 0);`.
- Screenshot `studio-04-export-dialog.png` shows the live preview dialog.

Not done: compilation with `pawncc` (not present in the workspace). Validation
is structural: official signatures + argument count/format unit tests.

## 6. Scene persistence validation

`0005_phase4.sql` applied as `user_version = 5` (checked with `sqlite3`: version
5, `scenes` 0 and `scene_objects` 0 after cleanup, `img_entries` still 16,316):

```sql
scenes(id PK, name, description, created_at, updated_at)
scene_objects(id PK, scene_id → scenes ON DELETE CASCADE, instance_id, instance_name,
  entry_name, model_id NULL, model_name, x,y,z, rx,ry,rz, sx,sy,sz, visible,
  group_name, sort_order, UNIQUE(scene_id, instance_id))
index (scene_id, sort_order)
```
- Save = one transaction: delete scene rows, prepared `INSERT` per object,
  `updated_at` with millisecond precision. No GLB bytes are stored; objects
  keep `entry_name` + real `model_id` references (geometry remains in the
  Phase 2/3 GLB cache).
- API: `scene_list`, `scene_create`, `scene_load`, `scene_save`, `scene_rename`,
  `scene_duplicate`, `scene_delete`; UI: New / Open / Save / Save As / Rename /
  Duplicate / Delete. Save without an id runs Save As.
- Rust unit tests (`scenes::tests`, all pass): full-field round-trip, replace +
  timestamp bump, duplicate-id / NaN / zero-scale / negative model id / empty
  name rejection, rename + duplicate naming + cascade delete, 500-object
  round-trip.
- WebView (`save-reload`): 4-item scene saved as "Phase4 Validation"
  (`objectCount 4`, `dirty=false`), cleared, reloaded by id → item JSON (names,
  Model IDs, transforms, visibility, groups, references) identical to what was
  saved. Scale scenes 10–500 objects were saved/reopened with matching counts.
- Reopen after app restart: `bootstrapScene()` loads the remembered scene id
  from `localStorage` (falls back to the newest scene, then an empty scene).

## 7. Undo / redo validation

`History` stores command objects only (`src/studio/commands.ts`): Add/Remove
(index + item), Transform (ids + before/after values, mergeable), Rename
(old/new), Group/Ungroup (old/new group per id), Visibility. No whole-scene
snapshots. Gizmo drags capture `before` at mouse-down, update the doc live
without history during the drag, and push one applied `TransformCommand` on
mouse-up only when something changed. Toolbar/gizmo edits, numeric inputs,
duplicate, delete, group/ungroup all use the same commands.

Verified in the WebView (`edit-undo-redo`, `group-rename-hide-delete`):
- Move+rotate+scale applied (x=5, rz=45, sy=2) read back through Three.js;
  undo restores the captured previous transform (spawn x/y/z, rz 0, sy 1);
  redo re-applies it; undo/redo labels reported.
- Duplicate of 2 selected → 2 clones added, selection becomes the clones
  (like a DCC tool); Group tags them, Ungroup clears; Rename applies; hide
  toggles `visible`; Delete removes the 2 clones; undo restores them (2 → 4).
  Toolbar Undo/Redo labels/tooltips and disabled states follow the stack.
- **Real gizmo drag** (`gizmo-drag`): after a CDP mouse click picked the object
  (`picking`), CDP mouse events press on the Translate X handle (computed by
  `Studio3D.gizmoProbe`), drag 56 px and release. The object moved along GTA X
  (0 → 0.142342 m), the drag became exactly one command
  (`undo: Move 1 objek`), undo restored x = 0 and redo re-applied 0.142342.
  This test caught a real bug — viewport picks updated the document but not the
  Three.js selection (gizmo/outline), fixed in `onSelectionChange` by calling
  `studio.setSelection(ids)`; the suite then passed 9/9.

## 8. Performance for 10–500 objects (real WebView, RTX 3050 laptop)

Scene: N × `bistrobar.dff` (11 primitives/instance → 11 draw calls each,
real geometry), grid 100 m, z=0, 45-frame render measurement after framing all
objects. Final run: `validation/studio-validation.json`, 2026-12-25
14:34:57Z → 14:35:10Z, 9 check groups, `failureCount = 0`, 6 validation scenes
created and removed again:

| Objects | Draw calls | Triangles | FPS (avg) | Render ms | Add (ms) | Save (ms) | Reopen (ms) | Templates | JS heap |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 112 | 6,370 | 147 | 0.49 | 2 | 12 | 7 | 2 | 10.1 MB |
| 50 | 552 | 31,850 | 149 | 1.28 | 7 | 18 | 9 | 2 | 10.7 MB |
| 100 | 1,102 | 63,700 | 133 | 1.95 | 11 | 14 | 11 | 2 | 16.0 MB |
| 250 | 2,752 | 159,250 | 122 | 5.19 | 22 | 23 | 27 | 2 | 14.7 MB |
| 500 | 5,502 | 318,500 | 82 | 12.26 | 36 | 32 | 43 | 2 | 38.4 MB |

Notes:
- 500 instances stay interactive: 82 fps / 12.3 ms render on the final fresh
  run; across the earlier runs (machine loaded by cargo/npm builds) the
  500-object scene measured 40–87 fps, 11–25 ms render. ≤100 objects sit at
  the ~135–149 fps ceiling of the measurement loop.
- Geometry is shared: `templates = 2` in every row (bistrobar + flowera) and
  `geometries = 33` regardless of N — repeated instances share geometry,
  materials and textures (clone of one parsed template).
- Render on demand: no rAF loop runs while idle; `measureFps` is the only
  continuous renderer.
- Template LRU 32 with per-template refcount; disposal covers geometry,
  materials, textures, helpers, grid/axes, TransformControls helper and the
  renderer; `Studio3D.dispose()` runs when leaving the route.
- Save/reopen at 500 objects: 32 ms / 43 ms in this run (17–81 ms across runs).
  The scene row set is small; no GLB copies in SQLite.

## 9. RAM usage

- WebView JS heap (`performance.memory.usedJSHeapSize`, also shown live in the
  status bar as "RAM"): 10–16 MB at 10–250 objects, 38.4 MB at 500 in the final
  run (17–42 MB observed at 500 across runs).
- Native process working set and GPU memory were not separately instrumented
  (not exposed via CDP). Each model's textures are decoded once into the
  single parsed GLB template; instances add only Object3D/Group nodes.


## 10. WebView screenshots (all captured inside the Tauri app via CDP)

| File | Shows |
|---|---|
| `validation/studio-01-empty.png` | Empty Mapping Studio: Object Library (12,964 DFF, 1/325), toolbar rows (gizmo/space/snap, grid/axes/camera, edit/scene/export), grid + axes viewport, empty hierarchy, status bar "0 objek" |
| `validation/studio-02-two-objects.png` | `bistrobar.dff` + `flowera.dff` (real #325) placed; hierarchy with `#325`, multi-selection panel, TransformControls gizmo, status "2 objek · 2 dipilih · undo: Tambah flowera" |
| `validation/studio-03-selected-gizmo.png` | Single object selected by a real CDP mouse click on the canvas (raycast pick), gizmo + single-object inspector |
| `validation/studio-04-export-dialog.png` | **Export Pawn** modal: scope/target/precision/streamer fields, comments toggles, live code preview (`CreateDynamicObject(325, …, -1, -1, -1, 300.000, 0.000);`), Copy / Export .pwn |
| `validation/studio-05-scene-manager.png` | **Scenes** modal: "Phase4 Validation (aktif) · 4 objek · diubah 25 Des 2026, 21.20", Buka / Rename / Duplikat / Hapus, "+ Scene baru" |
| `validation/studio-06-scale-10.png` … `-50`, `-100`, `-250`, `-500` | Performance scenes N × bistrobar, hierarchy listing instances, status bar "500 objek · 5.502 draw · 318.500 tri · RAM 36,3 MB" (500 run) |

Phase 1–3 screenshots in `validation/` are untouched.

## 11. COL research findings (research only — parser unchanged)

Full detail: `COL_FORMAT_RESEARCH.md`; evidence: `validation/col-research.json`
from `node scripts/col-research.mjs` over **8,269 real entries** (219 files:
216 `gta3.img` `.col` entries + `models/coll/{peds,vehicles,weapons}.col`).

- `COLL` 14 (legacy v1), `COL2` 762, `COL3` 7,493.
- **All 8,255 COL2/COL3 entries tile exactly** to their declared size; 0 bad
  face indices over 1,058,484 faces; 0 vertices outside the header bbox over
  734,647 fixed-point vertices; 0 invalid face-group ranges.
- Verified layout: COL2 header 108 bytes (0x6C), COL3 header 120 bytes (0x78);
  **all offsets are relative to entry start + 4**; sphere 20 B, box 28 B,
  vertex 6 B (`int16 / 128`), face 8 B (`u16×3, material u8, light u8`), face
  group 28 B preceded by a `u32` group count placed directly before the face
  array; 2-byte vertex padding when the count is odd; COL3 shadow mesh = u32
  face count + separate vertex/face arrays that end exactly at the entry end.
- Exceptions documented: 4 entries with 1–2 trailing unused vertices; name
  padding bytes after NUL vary; `offsetPlanes`, line/cone count and offsets
  are always 0 (unused); material bytes 0…178; flags observed 0/2/10/16/18/26.
- Not implemented here: the COL body parser itself, COL rendering, collision
  queries — the file records the verified constants so a later phase can
  implement it without guessing.

## 12. Remaining limitations / notes

- **Scale is preview-only**: no SA-MP/open.mp/streamer 2.9.6 object scale
  parameter exists. Scaled objects are still exported (without scale) and
  reported in warnings + code comments, never silently dropped.
- **Model IDs exist only for the 86 `default.ide` models** in this database
  (the local GTA copies contain no map IDE files). Map DFFs show Model ID
  `Unknown`/`—` and are skipped by the Pawn exporter with a reported reason.
  Scene searches, placement and saving work for all 12,964 DFFs.
- **Categories filter not implemented** in the studio library: the Phase 1
  `objects` catalogue (source of `list_categories`) is empty and
  `explorer_models` exposes no category; adding a dead filter was avoided
  instead of faking categories. Search by Model ID/name/DFF, Favorites and
  Recent are provided.
- **Gizmo automation scope**: the WebView script drags the Translate **X**
  handle in world space with real CDP mouse input (validated, §7). Rotate/scale
  handles, local-space drags and multi-object gizmo drags share the same code
  path (anchor delta matrix applied to every selected item) but are not each
  driven by an automated mouse gesture; their inputs go through the same doc ↔
  Three conversion verified by the command tests and `readBack`.
- **Pawn compiler not run** (`pawncc` absent): export validated structurally
  (official signatures + arg-count/format tests + WebView preview).
- **No native file dialogs / filesystem plugin**: `.pwn` exports go to
  `Documents\GTA SA-MP Object Explorer\exports\` via the Rust command; the path
  is shown in the dialog and status bar. Copy uses the clipboard API with a
  textarea fallback.
- **500-object scenes** render 5,502 draw calls (11 meshes per bistrobar
  instance) at 40–87 fps on the test laptop. Instancing/merging identical
  instances (InstancedMesh per primitive) would cut draw calls further but was
  not needed to meet the interaction target; geometry/materials/textures are
  already shared.
- **Phase 3 test race fixed in test code**: `tests_explorer.rs` shared one
  temp `gta3.img` between parallel tests (intermittent EOF/rollback failures).
  Each call now uses a unique temp dir; `cargo test` passed 4/4 consecutive
  full runs (67 passed, 0 failed).
- **Phase 1–3 behaviour preserved**: `validate-routes.mjs` exits 0; only
  additive nav entry/route/migration/commands and one extra inspector button in
  the 3D Explorer.
- No CDN, no online API, no automatic downloads; Cargo/npm dependencies
  unchanged (Three.js addons `TransformControls` already shipped in the
  installed `three` package).
