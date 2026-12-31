# Phase 18 — Final Report

## Gradasi jujur

- Decoder biner YTD/YDR/YBN/YTYP/YMAP: **terbukti korpus nyata**
  (bengkel + ls_hills_house), ground-truth XML untuk YDR/YTD/YBN.
- YDD: **entries saja** — geometri drawable di dalam YDD belum
  terdecode (manz01 15 file entries-only).
- E2E bengkel biner→convert16→DFF/TXD/COL+manifest+Pawn:
  **terbukti headless** (round-trip re-read OK), belum in-game.
- Keseluruhan Phase 18: **PARTIAL**. Bukan PASS penuh karena:
  YDD geometry, YFT/YMF/YMT, bounds tertanam tipe 10, collision
  per-entity (hanya shell), 1 tekstur entity tanpa piksel, portal
  tanpa padanan SA, visual WebView2 manual pending, in-game pending.

## Angka kunci

- Bengkel: 16 YDR 293.866v/576.402i, YTD 271 tekstur, 5 YBN,
  YTYP 6 room/9 portal/12 entity, 11 YMAP 885 entity 1 MLO instance.
- Corpus scan: bengkel 34/35 decoded, ls_hills 50/51, manz01
  15 decoded + 15 entries-only + 2 unsupported; SHA-256 sumber
  identik sebelum/sesudah (evidence/corpus_scan.json).
- E2E export: 12/12 entity, 245.557v/159.356 tri, 144 tekstur unik
  (143 berpiksel), collision shell 557 face, 24 file 65,1 MB,
  round-trip 216 geometri/214 tekstur TXD/COL ok
  (evidence/bengkel_e2e.json, export/).
- Timing debug: decode korpus 12,1/12,2/8,0 dtk; E2E analyze
  15,1 dtk + export 34,3 dtk.

## Validasi final stage

- Rust stub Linux penuh: **288 passed, 0 failed, 41 ignored**
  (1 warning lama unused_mut convert16, bukan dari stage ini).
- Harness ignored: E2E bengkel 1 passed, corpus scan 1 passed.
- JS: 38 suite test:* **2.342 checks, 0 gagal** (termasuk
  test-interior 13, test-manual-visual 43, test-convert-bengkel 10).
- `tsc --noEmit` OK; `npm run build` OK (warning chunk lama).
- Phase 17 structural OK; Phase 16 structural OK.
- Probe Python: rsc7 PASS, ydr ALL CHECKS PASSED, ytyp_ymap PASS.

## Dokumen & evidence

Baseline + stage1/2/3 + RSC7_BINARY_FORMAT_NOTES (sudah ada);
baru: IMPLEMENTATION, REAL_ASSET_COVERAGE, GROUND_TRUTH,
PERFORMANCE, SECURITY_AND_ROBUSTNESS, VISUAL_VALIDATION,
FINAL_REPORT (file ini), evidence/{bengkel_e2e.json,
corpus_scan.json, probe_*.out}, export/ (24 file).

## Langkah Bent berikutnya (Windows)

1. Visual: buka folder stream bengkel di GTA V Browser + panel
   interior, cek counts 6 room/9 portal + preview.
2. In-game DL lokal (bukan produksi): salin export/*.dff|txd ke
   models\, noyagarage_interior.pwn ke filterscripts\ compile dari
   folder itu, daftarkan, restart, /p16, screenshot + collision
   shell. Perhatian: TXD besar (total 65 MB), 11 entity tanpa
   collision sendiri — laporkan apa adanya.
3. Keputusan commit/push ada di Bent; stage ini tanpa commit/push.
