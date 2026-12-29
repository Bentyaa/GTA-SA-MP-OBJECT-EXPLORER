# Phase 16 Compatibility Matrix (P16-1, stage 2 export added)

Per-property verdicts produced by `convert16::convert_interior`.
Overall status is the worst applicable verdict; a conversion is
never called EXACT while any property is approximated or lost.
Evidence: synthetic multi-room fixture only — no real MLO
archetype sample exists in the workspace (UNVERIFIED on real
interiors). GTA SA/SA-MP has no MLO room/portal system; nothing
below claims otherwise.

| Property | Status | Target representation |
|---|---|---|
| Rooms | CONVERTED_WITH_LOSS (UNSUPPORTED if none) | Editor-only logical groups in Mapping Studio + metadata |
| Portals | UNSUPPORTED (EXACT if none) | Editor metadata: quad corners + room links; no visibility/streaming |
| Doors | APPROXIMATED, CONVERTED_WITH_LOSS if problems | Metadata + transition data (source/destination room from declared portal only); no behaviour; door entity still exported as static object when resolved |
| Entity geometry | EXACT when resolved; BLOCKED when archetype asset missing | SA object DFF via Phase 14 exporter; >65,536-vertex submeshes split by triangles losslessly |
| Entity transform | EXACT (position scaled by global option) | Placement data for Mapping Studio/Pawn stage; geometry stays entity-local |
| Non-uniform entity scale | APPROXIMATED | Normals renormalised; collision radii use max factor |
| Materials | APPROXIMATED when shader props unsupported or blend ≠ opaque | Phase 14 material mapping; unsupported props kept as metadata |
| Textures with pixels | EXACT | Deduplicated, TXD grouping plan |
| Textures without pixels | CONVERTED_WITH_LOSS | Listed in TXD plan `missing_pixels`; never written as fake entries |
| Collision (triangle/box/sphere) | EXACT, scale applied | Embedded COL3 in DFF (DL-proven) + flat COL, same effective scale as geometry |
| Collision (capsule/cylinder) | APPROXIMATED | Sphere chain (Phase 14 converter) |
| Collision over COL caps / out of fixed-point range | BLOCKED | Reported, never truncated or decimated silently |
| Entity without geometry | CONVERTED_WITH_LOSS | Counted, not exported as fake object |
| Entity without collision | CONVERTED_WITH_LOSS | Geometry-only object, reported |
| Entity sets | CONVERTED_WITH_LOSS | Metadata only; no SA toggling |
| Timecycle modifiers | UNSUPPORTED | Metadata only |
| Object/texture/collision/TXD budgets | warnings only | Configurable editor budgets; not claimed SA-MP engine limits |

## Stage 2 (P16-8..P16-13)

- UI panel "Konversi Interior (Phase 16)" in the GTA V page: room
  selection checkboxes, compatibility list, budget, door/transition
  inspector, export summary with explicit conflict overwrite,
  batch + retry-failed, cancel, benchmark.
- Export pipeline (`convert16::pipeline`): user folder, production
  guard (SERVER_SAMP_CEF refused), Phase 8 no-silent-overwrite with
  fingerprint-checked atomic overwrite, per-model DFF/TXD/COL
  (embedded COL3), `<interior>_manifest.json` source->output
  mapping, `<interior>_compatibility.md`, and a SEPARATE generated
  Pawn filterscript using only the DL-verified API
  (`AddSimpleModel` negative newids, `CreateObject`,
  `OnFilterScriptInit`, `/p16`). The Mapping Studio Pawn exporter
  format is unchanged.
- Batch: isolated subfolder per interior, cancel before each item,
  retry = re-run failed sources only.
- Round-trip: exported bytes re-read by the SA DFF/TXD/COL readers;
  counts aggregated in the export result and manifest.
- Benchmark: synthetic 1/5/10/25 rooms, 100/500/1000 entities.
- In-game package `ingame-test-phase16/` (synthetic 2-room) ready
  for Bent's DL server; NOT yet proven in-game.
