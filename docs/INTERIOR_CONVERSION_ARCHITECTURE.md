# Interior Conversion Architecture (Phase 16: P16-0..P16-13)

Status: PARTIAL. Implemented and synthetic-fixture proven, including
UI, export pipeline, batch, round-trip and benchmark (stage 2). No
real MLO archetype XML sample exists in the workspace (Phase 15
inventory), so real-interior conversion is UNVERIFIED, and the
synthetic in-game package is not yet proven on Bent's DL client.

## Pipeline

```
GTA V MLO archetype XML
  -> gta5::mlo reader + reconstruction        (Phase 15, Reader)
  -> Common Interior IR                        (convert16)
  -> per-entity Phase 14 IR assets             (convert14)
       geometry / material / texture / collision
  -> GTA SA DFF (embedded COL3) / TXD plan / COL
       via DL-proven convert14 exporters
  -> folder export: DFF/TXD/COL per model + manifest JSON
     + compatibility report + separate generated Pawn filterscript
     (convert16::pipeline; Mapping Studio Pawn format untouched)
```

Reader ≠ Converter ≠ Exporter is preserved: `convert16` consumes
Phase 15 reconstruction plus caller-supplied Phase 14 IR assets
keyed by entity archetype name. Entities without a supplied asset
are BLOCKED/unresolved — geometry is never fabricated.

## Common Interior IR (`src-tauri/src/convert16/mod.rs`)

- `InteriorRoomIr` — room index/name, editor-only group name,
  entity/door/portal membership from source declarations, scaled
  bounds.
- `InteriorPortalIr` — room links, scaled corners, attached
  entities; representation is always `editor_metadata`.
- `DoorTransition` — door metadata (locked/break/limit angle),
  source room from declared membership, destination room ONLY from
  a declared portal's attachedObjects + valid room links. The
  generated Pawn emits no door behaviour, only static placement.
- `EntityConversion` — transform, effective scale, scaled+split IR
  asset ready for the Phase 14 exporters, flat `SaCollision`,
  texture names, per-entity compatibility status.
- `TxdGroupPlan` — deduplicated textures grouped by a configurable
  planning size; textures without pixels are listed, never written
  as fake TXD entries.
- `BudgetReport` — rooms/portals/doors/entities/objects, vertices,
  triangles, unique textures, TXD groups, collision
  faces/spheres/boxes, per-room object counts, warnings against
  configurable editor budgets (not claimed engine limits).
- `PropertyReport` list + overall status: worst of
  EXACT / APPROXIMATED / CONVERTED_WITH_LOSS / UNSUPPORTED /
  BLOCKED.

## Key decisions

1. **Rooms/portals have no SA equivalent.** Rooms become editor-only
   logical groups (CONVERTED_WITH_LOSS), portals editor metadata
   (UNSUPPORTED as engine behaviour). No streaming or visibility
   system is claimed or faked.
2. **Scale consistency.** Effective scale = global option × entity
   scaleXY/scaleZ, applied to geometry positions, the IR collision
   tree and the flat collision alike. Because the scaled tree is
   what `write_dff` embeds as COL3, embedded collision matches
   geometry — fixing the Phase 14 scale-not-applied-to-collision
   gap on the interior path without touching the DL-proven writer.
   Non-uniform scale is APPROXIMATED (normals renormalised,
   sphere/capsule radii use the max factor).
3. **Geometry splitting.** Submeshes over 65,536 vertices (DFF u16
   indices) are split by whole triangles with vertex remapping,
   carrying normals/tangents/UVs/colours. Lossless; split chunks
   stay in one DFF as separate geometries. Collision over COL caps
   remains BLOCKED (no decimation).
4. **Placement stays separate.** Entity position/rotation are
   carried as transform data (position scaled by the global
   option); geometry/collision stay entity-local so later stages
   can place objects in Mapping Studio / Pawn without double
   transforms.
5. **Provenance** of the source archetype is carried through;
   per-entity diagnostics name the entity index and archetype.

## Stage 2 pipeline (`src-tauri/src/convert16/pipeline.rs`)

- `analyze_interior(path, opts)` — load MLO (Phase 15), scan the
  same folder read-only for `.ydr.xml`/`.ydd.xml` drawables, convert
  via Phase 14, attach DDS sidecar pixels, key assets by stem and
  asset name, run `convert_interior`. Unresolved entities stay
  BLOCKED.
- `export_interior(path, folder, opts, cancel)` — room selection,
  model dedup by archetype+effective scale, negative newids from
  -2001, per-model DFF/TXD/COL via the DL-proven folder exporter
  (embedded COL3, Phase 8 overwrite semantics), manifest JSON,
  compatibility Markdown, separate Pawn filterscript
  (`AddSimpleModel`/`CreateObject`/`/p16`, quaternion->Euler ZYX),
  aggregated round-trip re-read proof. Production folder refused.
- `batch_export_interior` — isolated subfolder per interior, cancel
  before each item, per-item status; retry failed only.
- `benchmark()` — synthetic 1/5/10/25 rooms x 100/500/1000
  entities, convert+export timing, nothing written.
- Tauri commands `convert16_analyze/export/batch/cancel/benchmark`;
  UI panel in `src/views/gta5.ts`; Windows validation
  `npm run validate:phase16-interior`.
