# Phase 15 Report — GTA V MLO Interior Reconstruction

Status: **PARTIAL**. Archetype XML parsing is fixture-proven against
the CodeWalker XML schema as implemented by szio/Sollumz in Bent's
workspace; **no real MLO archetype XML sample exists in the
workspace, so archetype parsing is UNVERIFIED against real archetype
exports**. The MLO instance path mirrors the real Sollumz sample
`test_mlo.ymap.xml` (CMloInstanceDef, numExitPortals=6). Binary
YTYP/YMAP remains PARTIAL (Phase 13 name-string provenance only).

## What was built

- P15-0 `docs/PHASE_15_MLO_FORMAT_INVENTORY.md`.
- P15-1 MLO archetype reader (`src-tauri/src/gta5/mlo.rs`):
  CMloArchetypeDef rooms/portals/entities/entitySets/
  timecycleModifiers, door via CExtensionDefDoor, provenance,
  malformed input diagnosed, never crashes.
- P15-2 Room reconstruction: Interior > Room > Entities from
  source-declared `attachedObjects` only; unassigned entities stay
  explicit, never guessed from position.
- P15-3 Portal reconstruction: roomFrom/roomTo/corners/attached
  objects, relationship validation, duplicate/invalid diagnostics.
- P15-4 Entity placement: archetype/transform/parent/guid/room and
  portal membership from declarations only.
- P15-5 Door system: metadata separated from geometry/collision/
  behaviour; no fake animation.
- P15-6 Interior collision association: physicsDictionary reference,
  bounds nodes (`.ybn.xml`/embedded drawable bounds) with declared
  `room_id`, room bbMin/bbMax refs; diagnostics for unresolved
  physics dictionary, invalid room_id, duplicate/empty bounds,
  entity geometry without declared collision. Nothing fabricated.
- P15-7 Integration: Tauri command `gta5_mlo_load` (file/folder,
  read-only), TS interior module (`src/lib/interior.ts`) with
  hierarchy, select/hide/isolate room, serializable JSON view state
  round-trip (no DB migration needed; Mapping Studio scene is not
  mutated — editor preview only, Blender workspace preserved).
- P15-8 Interior preview in the GTA V page (`src/three/mlo-preview.ts`):
  room bound boxes, portal quads, entity/door markers, collision
  bound boxes; controls show/hide/isolate room, portals, collision,
  doors, entities, reset; inspector lists hierarchy + collision.
- P15-9 Validation UI: severity (error/warning/info), code, message,
  clickable target selecting room/portal/entity in preview.
- P15-10 This report, `validation/phase15/results.json`, Windows
  script `scripts/validate-phase15-mlo.mjs`
  (`npm run validate:phase15-mlo`, exit 0/1/2).

## Evidence

- Rust: see `validation/phase15/results.json` (Linux stub linking;
  Windows cargo is Bent's run).
- JS interior: `node scripts/test-interior.mjs` — hierarchy,
  hide/isolate, JSON round-trip.
- TypeScript `tsc --noEmit` clean; production build succeeds.
- Windows/WebView2: NOT yet run — Bent runs
  `npm run validate:phase15-mlo` with the app on CDP 9222.
  MANUAL REVIEW PENDING.

## Limitations (honest)

- Real MLO archetype XML sample: UNVERIFIED (none in workspace).
- Binary YTYP/YMAP MLO structures: not decoded (PARTIAL).
- Collision geometry only when a bounds resource is in the opened
  set; otherwise the physicsDictionary reference is reported
  unresolved instead of inventing collision.
- Interior state is editor-preview JSON, not persisted into Mapping
  Studio scenes (Phase 16 decides target representation).
- Phase 13/14 remain PARTIAL; Pawn export and the DL-proven DFF
  exporter untouched.
