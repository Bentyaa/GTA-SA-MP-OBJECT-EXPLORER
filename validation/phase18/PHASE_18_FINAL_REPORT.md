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

## Update _v7 (2027-01-01, tekstur/model tuntas sebelum uji akhir Bent)

Bent: selesaikan semua tekstur/model dulu, uji sekali di akhir.
`model_version "7"`, part kecil <=6.000 vertex semua entity dan
nama <=24 dipertahankan dari _v6, kualitas tekstur penuh.

- **Kelas material SA**: glass/glass_env/decal/alpha
  (alpha_blend) dan cutout (alpha_test) -> material alpha 254 +
  geometry flag modulate (0x40), sehingga SA merender di pass
  transparan dan alpha TXD membentuk permukaan (kaca tembus,
  decal/cutout tidak pekat). Emissive -> ambient 1/diffuse 0 +
  prelit putih 255 (terang mandiri). Opaque tidak berubah
  (alpha 255, diffuse 1). Regression test per kelas di
  `sa_material_classes_alpha_emissive_missing_texture`.
- **Vertex colour**: packed Colour0 tidak lagi dibuang; kanal G
  menjadi prelit grayscale `180*sqrt(G/51)` cap 255, alpha 255.
  Distribusi bengkel (vcstat harness): packed 52-100% per entity;
  G netral 51 dominan di shell 76,6%, room2 60%, room3 89,5%,
  room4 100%; mean G 49,8-96,7. Netral -> 180, di bawahnya lebih
  gelap bertahap, di atasnya lebih terang.
- **Tekstur hilang**: `nxg_im_branches_44b` (170 tri, piksel absen
  dari sumber) kini ditulis untextured abu netral, bukan
  referensi raster yang tidak ada di TXD; material tanpa diffuse
  (`hash_8f9955b8`, 16 tri) abu 160, bukan putih polos. Nama
  tekstur >31 char terpotong konsisten DFF<->TXD; harness
  membuktikan 228 referensi tekstur DFF semuanya ada raster-nya
  di TXD pasangan. Missing-pixel diagnostics: 0.
- **Collision**: 11 entity tanpa collision asli tidak lagi AABB
  per-part; embedded COL3 diturunkan dari geometri part itu
  sendiri (decal/cutout/alpha dikecualikan, kaca solid), jadi
  celah pintu/ramp tetap terbuka. Shell tetap collision YBN asli
  (557 face). Risiko: collision turunan lebih besar dan belum
  terbukti diterima validator DL — itu yang dicek uji akhir;
  fallback per-submesh AABB bila melebihi batas COL.
- **Regenerasi**: 55 model _v7, 119 file written, total ~74 MB,
  round-trip OK (55 geometri, 158.298 tri, 229 material, 224
  raster TXD), nama DFF<->TXD cocok semua. Test: convert14+16
  46 passed (Linux stub), harness E2E 1 passed,
  test:convert-bengkel 26 checks LULUS. In-game BELUM diuji —
  menunggu uji akhir Bent (chatlog + kaca/decal/lampu/jalan
  antar-room).

## Update _v8 (2027-01-02, semua model/tekstur resource masuk)

Bent setelah uji _v7: "masih banyak yang belum masuk texture dan
models nya, masukkan semuanya". Audit sumber bengkel_free2
(test `phase18_bengkel_ymap_audit`) + opsi baru
`include_exterior_ymap` di pipeline interior. `model_version
"8"`, part kecil <=6.000 vertex, nama <=24, kualitas penuh,
kelas material _v7 dipertahankan.

### Tabel kelengkapan

| Sumber | Masuk | Belum / alasan |
|---|---|---|
| 16 YDR | 16/16: 10 archetype interior (12 entity) + 6 eksterior | — |
| Eksterior terpasang YMAP | 7 penempatan: `dt1_25_build` (9 part), `dt1_25_build_ns`, `dt1_25_build_gluea`, `dt1_rd1_r1_37` (jalan, 72 m), `bg_lampfront` x3 | — |
| YDR tanpa penempatan | `dt1_rd1_r1_03`: model diekspor + AddSimpleModel, tanpa CreateObject | tidak ada YMAP di resource yang menempatkannya; penempatan tidak dikarang |
| 11 YMAP, 885 entity | 7 di atas + 1 instance MLO | 877 penempatan archetype-nya tidak ada file-nya di resource (prop/bangunan kota base-game GTA V; 412 di antaranya <100 m dari MLO, termasuk 18 prop `noyagarage2` di sekitar bengkel) — tidak bisa masuk tanpa file modelnya, tidak dikarang. 5 YMAP lodlights + 1 occluder: 0 entity |
| YTD 271 tekstur | 140 diffuse terpakai masuk TXD | 131 tidak terpakai sebagai diffuse: ~70 normal/bump + ~40 spec (SA tidak punya padanannya), sisanya albedo material/LOD tak terpilih |
| Diffuse dirujuk model | 210 nama unik (138 interior + 72 eksterior saja); 312 referensi DFF semuanya ada raster di TXD pasangan | 47 nama unik pikselnya absen dari resource (tekstur kota base-game: jalan/trotoar/bangunan dt1) -> material abu netral / raster placeholder abu 4x4, bukan dikarang. Termasuk `nxg_im_branches_44b` dari _v7 |
| 5 YBN | `noyagarage.ybn` -> shell (asli) | 4 YBN kota (`dt1_25_0`, `dt1_rd1_8`, `hi@*`): asosiasi ke archetype eksterior tidak terbukti (YTYP vanilla tidak disertakan) -> collision eksterior diturunkan dari geometri part, seperti _v7 |
| YMF | — | header saja, tidak ada model/tekstur |

Penempatan eksterior relatif terhadap transform instance MLO
(364.091, -1105.720, 28.464), frame yang sama dengan entity
interior, origin Pawn tetap (1500,-2593,13.5): eksterior +
interior menyatu satu bangunan. Collision eksterior dari
geometri part (decal/cutout/alpha dikecualikan).

- **Kalibrasi prelit** (bukti video _v7 Bent: interior
  overbright/washed-out, sebagian siluet gelap): kurva
  `180*sqrt(G/51)` cap 255 -> `128*sqrt(G/51)` lantai 48 cap
  200; emissive prelit 255 -> 230. Alasan: lighting siang SA
  (ambient+diffuse) mengalikan prelit di atas albedo terang
  (wall_white mean 194) sehingga netral 180 clip ke putih;
  netral 128 memberi headroom, lantai 48 mengangkat AO
  tergelap dari hitam siluet, cap 200 menahan G terang.
- **TXD placeholder**: part yang semua diffuse-nya absen dari
  sumber tetap menulis TXD (raster abu 4x4 per nama yang
  dirujuk DFF) agar pasangan model DL lengkap.
- **Regenerasi**: 69 model _v8 (55 interior + 14 eksterior),
  147 file written, ~92 MB, 72 objek terpasang di Pawn
  (newid -2010..-2078), round-trip OK (69 geometri, 191.606
  tri, 338 material, 257 raster). Missing-pixel diagnostics
  69 (47 nama unik absen-sumber di atas). Test: convert14+16
  46 passed (Linux stub), harness E2E 1 passed, audit YMAP
  1 passed, test:convert-bengkel 26 checks LULUS. In-game
  BELUM diuji — menunggu Bent (validator menerima 69 model
  termasuk eksterior besar, bangunan utuh, tidak washed-out).
