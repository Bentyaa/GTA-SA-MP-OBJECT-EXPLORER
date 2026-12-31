# Phase 18 — Implementation (final stage)

Status keseluruhan: **PARTIAL** (decoder + E2E bengkel terbukti;
YDD geometry, YFT/YMF/YMT, bounds tipe 10, in-game, dan WebView2
manual belum terbukti — lihat FINAL_REPORT).

## Decoder biner (stage 1–3 + YBN/YDD)

- Fondasi `gta5/rsc7bin.rs`: split segmen system/graphics eksak dari
  flags, reader LE bounds-checked, pointer virtual 0x5/0x6, cstring
  ter-cap, array ter-cap, `joaat`. Panic-free, diagnostic berkode.
- YTD v13 `ytdbin.rs`: 271 tekstur bengkel, piksel level-0
  DXT1/DXT5/A8R8G8B8 terdecode; BC7/unknown = unsupported jujur.
  Final stage: `YtdBinary.graphics` disimpan agar piksel dictionary
  bisa di-attach converter tanpa inflate ulang.
- YDR v165 `ydrbin.rs`: LOD/geometry/vertex/index/shader/material/
  tekstur tertanam/bounds-ref. Bounds tipe 10 hanya referensi.
- YBN v43 `ybnbin.rs`: pohon Composite/GeometryBVH, vertex, polygon
  (Triangle/Sphere/Capsule/Box/Cylinder), material index. BVH tree
  dan aux array tidak terdecode (diagnostic).
- YDD v165 `yddbin.rs`: **entries saja** (nama+hash+offset drawable
  terbukti); geometri drawable di dalam YDD **belum** terdecode.
- YTYP/YMAP v2 `metabin.rs`+`ytypbin.rs`+`ymapbin.rs`: meta
  self-describing; archetype/MLO room/portal/entity, entity YMAP,
  MLO instance. Tanpa pasangan XML ground-truth (lihat GROUND_TRUTH).

## Final stage (stage ini)

1. `convert16/pipeline.rs::scan_entity_assets` diperluas: selain XML
   CodeWalker (+DDS sidecar, tetap didukung, menang per stem), kini
   membaca biner `.ydr` (geometri/material/tekstur tertanam+piksel),
   `.ytd` (piksel dictionary untuk tekstur yang direferensikan,
   decode level-0 per tekstur, bukan seluruh dictionary), dan `.ybn`
   (collision per stem). `.ydd` biner tidak memasok aset entity
   (entries saja).
2. Resolusi nama hash: entity YTYP biner hanya membawa hash;
   `analyze_interior` me-resolve nama entity + nama interior via
   kesetaraan `joaat(stem)` terhadap stem YDR/YBN hasil scan
   (12/12 entity bengkel + `noyagarage`). Tak ter-resolve = tetap
   hash/None, tidak dikarang.
3. Asosiasi collision jujur (`associate_binary_collision`): hanya
   (a) stem YBN == nama archetype entity, atau (b) physics
   dictionary MLO (nama/hash cocok) ke entity shell unik di room
   `limbo` (bengkel: entity 1 `noyagarage_shell`), fallback entity
   transform-identitas unik; selain itu BLOCKED diagnostic. YBN
   eksterior dt1_* tanpa deklarasi tidak pernah ditempel.
4. `convert14/pipeline.rs`: routing biner `.ybn`/`.ydd` ditambah
   (sebelumnya `binary_resource_undecoded`).
5. Harness `convert16/tests_phase18.rs` (ignored, env-gated):
   `phase18_bengkel_e2e_export` dan `phase18_corpus_scan_benchmark`
   menulis evidence JSON + export, SHA-256 sumber sebelum/sesudah.
6. `scripts/convert-bengkel-mlo.mjs`: jalur biner default, XML tidak
   lagi wajib; `--run` menjalankan harness, `--xml` jalur lama CDP.
   Structural test `scripts/test-convert-bengkel.mjs` (10 checks).
7. UI `src/views/gta5.ts`: teks diperbarui (biner ter-decode, bukan
   metadata-only). Counts browser (`Gta5Counts` incl. rooms/portals)
   dan preview hooks sudah ada dari stage 2–3; verifikasi visual
   WebView2 = MANUAL pending (VISUAL_VALIDATION).

## E2E bengkel (bukti: evidence/bengkel_e2e.json, export/)

- Interior `noyagarage`: 6 room (limbo+Room1–5), 9 portal, 12 entity,
  12/12 ter-resolve dari YDR biner, 0 unresolved.
- Budget: 12 objek, 245.557 vertex, 159.356 segitiga, 144 tekstur
  unik (143 berpiksel dari YTD/embedded, 1 hilang:
  `nxg_im_branches_44b`), 3 grup TXD, collision 557 face (shell).
  Tanpa warning budget. Room1 109.199v tersebar 60 submesh yang
  masing-masing di bawah cap DFF 65.536, jadi split tambahan 0
  (split lossless tetap terbukti di test sintetis Phase 16).
- Export 24 file / 65.131.581 B: 10 model unik (DFF+TXD), 1 COL
  (shell, embedded COL3 juga di DFF), manifest JSON, compatibility
  MD, Pawn `noyagarage_interior.pwn` (newid -2010..-2019, /p16).
- Round-trip re-read: OK — 216 geometri, 243.556 vertex, 158.298
  segitiga, 214 tekstur TXD terdecode ulang, 1 model COL
  296 vertex/557 face. Selisih vs IR = dedup model (carlift/door
  dipakai 2x) dihitung sekali.
- Status per entity: shell Approximated (collision ada), 11 lainnya
  ConvertedWithLoss (collision per-entity tidak ada di sumber:
  bounds tertanam tipe 10 belum terdecode, physics dictionary hanya
  satu untuk seluruh MLO). Overall Unsupported karena portal SA
  tidak punya padanan (metadata editor) — gradasi Phase 16, jujur.
- Timing debug Linux stub: analyze 15,1 dtk, export 34,3 dtk
  (termasuk scan 16 YDR + decode piksel; bukan angka release).
