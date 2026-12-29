# Phase 16 Report — Interior Conversion, Streaming & SA-MP Integration

Status: **PARTIAL**. Stage 1 (P16-0..P16-7) + stage 2 (P16-8..P16-13)
implemented and synthetic-fixture proven. No real MLO archetype XML
sample exists in the workspace, so real-interior conversion is
**UNVERIFIED**; the synthetic in-game package is prepared but **not
yet proven on Bent's DL client**; Windows/WebView2 validation is
**PENDING_BENT_RUN**; manual visual review **PENDING**.

## Stage 1 (P16-0..P16-7)

- Common Interior IR in `src-tauri/src/convert16/mod.rs`: rooms as
  editor-only logical groups, portals as editor metadata (SA has no
  MLO room/portal system — nothing faked), door transition data
  (destination only from declared portal), per-entity conversion
  reusing Phase 14 geometry/material/texture/collision, TXD grouping
  plan with missing-pixel listing, object/texture/collision/TXD
  budget report with per-room counts.
- Scale applied consistently to geometry AND collision (embedded
  COL3 matches geometry; fixes the Phase 14 scale gap on the
  interior path). Submeshes >65,536 vertices split by triangles
  losslessly. Collision over COL caps BLOCKED, never decimated.
- Per-property EXACT/APPROXIMATED/CONVERTED_WITH_LOSS/UNSUPPORTED/
  BLOCKED; overall = worst verdict.
- Docs: `docs/PHASE_16_COMPATIBILITY_MATRIX.md`,
  `docs/INTERIOR_CONVERSION_ARCHITECTURE.md`.

## Stage 2 (P16-8..P16-13)

- **P16-8 UI**: "Konversi Interior (Phase 16)" panel in the GTA V
  page (`src/views/gta5.ts`): analyze, room-selection checkboxes,
  compatibility list, budget, door/transition inspector, export
  summary with explicit conflict-overwrite button, batch +
  retry-failed, cancel, benchmark. All controls functional.
- **P16-9 Export pipeline** (`convert16::pipeline`): Tauri commands
  `convert16_analyze/export/batch/cancel/benchmark`. User folder,
  SERVER_SAMP_CEF production guard, Phase 8 no-silent-overwrite
  (fingerprint-checked atomic overwrite), filename sanitization,
  per-model DFF/TXD/COL (embedded COL3, model dedup by
  archetype+scale), `<interior>_manifest.json` source->output
  mapping, `<interior>_compatibility.md`, and a **separate**
  generated Pawn filterscript using only the DL-verified API
  (`AddSimpleModel` negative newids from -2001, `CreateObject`,
  `OnFilterScriptInit`, `/p16`, quaternion->Euler ZYX). The Mapping
  Studio Pawn exporter format is unchanged.
- **P16-10 Batch**: isolated subfolder per interior, cancel checked
  before each item, per-item status, retry failed only.
- **P16-11 Round-trip**: exported DFF/TXD/COL bytes re-read by the
  SA readers, counts aggregated (`roundTripOk`); synthetic 2-room
  in-game package `ingame-test-phase16/` + `ingame-test-phase16.zip`
  (shell.dff/txd/col, p16test.pwn /p16, manifest, README) ready for
  Bent's DL server — in-game proof pending his run.
- **P16-12 Benchmark**: synthetic 1/5/10/25 rooms, 100/500/1000
  entities (numbers in `validation/phase16/results.json`).
- **P16-13 Regression**: full Rust + JS + tsc + build below.

## Evidence

- Rust (Linux stub linking — not GUI/WebView2 proof): see
  `validation/phase16/results.json`.
- JS: all `test:*` suites except `test:rust-linux`, see results.json.
- Windows: `npm run validate:phase16-interior` (CDP 9222, exit
  0/1/2; `--structural-only` verified headless, `--sample <path>`
  for a real MLO folder). PENDING_BENT_RUN.
- In-game: package prepared, PENDING_BENT_RUN.

## Limitations (honest)

- Real MLO archetype XML UNVERIFIED (no sample); binary YTYP/YMAP
  geometry not decoded (Phase 13 PARTIAL stands).
- Rooms/portals/doors have no SA engine behaviour: editor groups +
  metadata + static objects only; no streaming/visibility claimed.
- Entity assets resolve only from `.ydr.xml`/`.ydd.xml` in the MLO
  folder (+ DDS sidecars); missing archetype = BLOCKED, never
  fabricated. Texture pixels missing = TXD entries not faked.
- Collision decimation and COL shadow mesh still missing; collision
  over caps BLOCKED. TXD grouping is a plan; exported TXD is
  per-model.
- Generated Pawn places objects at a fixed origin offset
  (LSIA apron default); interior world placement is the user's
  choice, not source truth.
