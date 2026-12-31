# Phase 18 — Inventaris Ground-Truth RSC7 ↔ CodeWalker XML

Tanggal: 2027-01-01. Cakupan: `~/workspace` rekursif (repo
`GTA-SA-MP-OBJECT-EXPLORER` + seluruh workspace), kecuali `.git`,
`node_modules`, `target`, dan toolchain `blender-*`. Sumber read-only,
tidak ada download, tidak ada edit `src`. Detail per file (path, ukuran,
magic, versi, flags, SHA-256 XML, metrik XML): `inventory.json` di
folder yang sama.

## Ringkasan temuan

- **15 pasangan ground-truth** (basename sama: biner `X.<ext>` +
  XML `X.<ext>.xml`), semuanya fixture tes Sollumz/szio di
  `~/workspace/work/manz01-ped-conversion/tools/`. Tiap pasangan
  punya biner **gen8 + gen9** (kecuali YBN: 1 biner), jadi total
  29 file biner berpasangan dengan 15 XML unik (+2 salinan XML di repo).
  Kesetaraan asetnya bukan tebakan nama: tes szio
  (`szio/tests/test_gta5_api.py`) dan Sollumz
  (`Sollumz/tests/test_import_export.py`) memparametrisasi
  `cwxml`/`gen8`/`gen9` sebagai aset yang sama dengan assertion yang sama.
- **YMAP dan YTYP tidak punya pasangan**: 13 XML YMAP tanpa biner,
  0 XML YTYP di seluruh workspace, 30 biner YMAP + 2 biner YTYP
  tanpa XML. Ini celah ground-truth terbesar untuk decoder Phase 18.
- Korpus nyata (ls_hills_house, manz01, bengkel_free2) **seluruhnya
  biner tanpa XML** — target decode, bukan ground-truth, sampai ada
  ekspor CodeWalker/Sollumz XML dari Windows Bent.

## Hitungan per korpus

| Korpus | Isi |
|---|---|
| ls_hills_house `~/workspace/ls_hills_house/ls_hills_house/stream/` | 23 YDR, 19 YMAP, 6 YTD, 1 YTYP (`ls_hills_house.ytyp`), 1 YBN (`water_col_lshh.ybn`), 1 YMF = **51 biner, 0 XML** (zip sumber `~/workspace/user/files/ls_hills_house_0_2t51.zip` isinya sama, 54 entri) |
| manz01 `~/workspace/work/manz01-ped-conversion/input/.../manz01/stream/` | 15 YDD, 15 YTD, 1 YFT, 1 YMT = **32 biner, 0 XML** |
| bengkel_free2 `validation/phase17/bengkel_free2/source/bengkel_free2/stream/` | 16 YDR, 11 YMAP, 5 YBN, 1 YTD, 1 YTYP (`int_noyagarage_main.ytyp`), 1 YMF = **35 biner, 0 XML** |
| Sollumz tes `tools/Sollumz/tests/assets/` | 4 YDR, 10 YFT, 2 YTD (gen8+gen9); 3 YDR.XML, 6 YFT.XML, 1 YTD.XML, 13 YMAP.XML, 3 YCD.XML, 4 DDS |
| szio tes `tools/szio/tests/data/` | 2 YDR, 2 YDD, 8 YFT, 1 YBN (gen8+gen9, YBN tunggal); 1 YDR.XML, 1 YDD.XML, 4 YFT.XML, 1 YBN.XML, 15 DDS |
| repo lain `ingame-test-phase14/source/` | 2 YDR.XML (salinan byte-identik dari Sollumz, SHA-256 sama), 2 DDS |

Total workspace: 45 YDR, 17 YDD, 24 YTD, 7 YBN, 30 YMAP, 2 YTYP,
19 YFT, 2 YMF, 1 YMT, 21 DDS; XML: 6 YDR.XML, 1 YDD.XML, 1 YTD.XML,
1 YBN.XML, 13 YMAP.XML, 10 YFT.XML, 3 YCD.XML, **0 YTYP.XML, 0 RPF**.

Versi RSC7 teramati (semua biner magic `RSC7`, kecuali 2 YMF `PSIN`):
YDR/YDD v165 (gen8/nyata) + v159 (gen9), YFT v162 + v171,
YTD v13 + v5 (gen9), YBN v43, YMAP/YTYP/YMT v2. Korpus nyata
seluruhnya versi gen8 (YDR 165, YTD 13, YBN 43, YMAP/YTYP 2) —
cocok dengan pasangan gen8 di fixture.

## 15 pasangan (XML → biner gen8/gen9)

Metrik diekstrak dari XML (vertex = baris `VertexBuffer/Data`,
index = token `IndexBuffer/Data`).

| Stem | Biner (versi, byte) | Ground-truth dari XML |
|---|---|---|
| `test_drawable.ydr` (szio) | v165 537 B, v159 654 B | 1 geometry, 8 vertex, 12 index/4 tri, layout GTAV1 (Pos/Norm/Colour0/Tex0), shader `emissive`, tekstur param `test_texture`, bbox/bounding sphere |
| `model_with_simple_bounds.ydr` (Sollumz; salinan repo) | v165 825 B, v159 992 B | 2 geometry, 48 vertex, 72 index/24 tri, GTAV1, shader `default`, bounds tertanam tipe `Box` |
| `model_with_embedded_textures.ydr` (Sollumz) | v165 1.181 B, v159 1.316 B | 1 geometry, 24 vertex, 36 index/12 tri, GTAV1, shader `default`, TextureDictionary tertanam: `test_image` 64×64 DXT5 mip 1 + sidecar DDS |
| `test_drawable_dictionary.ydd` (szio) | v165 672 B, v159 864 B | 2 drawable (`test_object_a_lod`, `test_object_b_lod`), 8 vertex, 12 index, layout GTAV1 8 atribut (Colour0/1, Tex0–3), shader `trees_lod2`, 2 tekstur param |
| `txd.ytd` (Sollumz) | v13 624 B, v5 653 B | 1 tekstur `test_image` 64×64, D3DFMT_DXT5, mip 1, sidecar `txd/test_image.dds` |
| `test_bounds.ybn` (szio, XML+biner satu folder) | v43 346 B (tunggal) | Bounds `Composite` → 1 child `GeometryBVH`, 1 polygon `Capsule` (r=0,25), 2 bound-vertex, 1 material, CompositeFlags1/2 |
| `test_fragment_simple.yft` (szio) | v162 814 B, v171 969 B | 8 vertex, 12 index, GTAV1, bounds Composite→Box, 1 material |
| `test_fragment_damaged.yft` (szio) | v162 971 B, v171 1.132 B | 2 geometry, 16 vertex, 24 index, 2 bounds Composite→Box |
| `test_fragment_articulated.yft` (szio) | v162 1.277 B, v171 1.463 B | 8 vertex, 12 index, bounds Composite→3 Box, 3 material |
| `test_fragment_cloth.yft` (szio) | v162 736 B, v171 822 B | 4 vertex, 6 index, shader `cloth_default` |
| `cloth_only.yft` (Sollumz) | v162 5.607 B, v171 5.781 B | 144 vertex, 720 index/240 tri, layout GTAV3, tekstur tertanam 64×64 DXT1, 144 bound-vertex |
| `cloth_with_mesh.yft` (Sollumz) | v162 6.432 B, v171 6.771 B | 2 geometry, 192 vertex, 792 index/264 tri, GTAV1+GTAV3 |
| `cloth_with_world_bounds_capsules.yft` | v162 5.801 B, v171 5.995 B | 144 vertex, 720 index, world-bounds child `Capsule` ×2 |
| `cloth_with_world_bounds_planes.yft` | v162 5.755 B, v171 5.921 B | 144 vertex, 720 index, world-bounds child `Cloth` ×2 |
| `cloth_with_world_bounds_planes_and_capsules.yft` | v162 5.830 B, v171 6.022 B | 144 vertex, 720 index, child `Capsule`+`Cloth` |

Path persis tiap file ada di `inventory.json` (`pairs[]`).
Pola path: XML Sollumz di `tools/Sollumz/tests/assets/cwxml/`,
biner di `tools/Sollumz/tests/assets/gen8|gen9/`; XML szio di
`tools/szio/tests/data/gta5/`, biner di `.../gta5/gen8|gen9/`
(YBN biner+XML sama-sama di `.../gta5/`).

## XML tanpa biner (skema saja, bukan ground-truth biner)

- 13 YMAP.XML Sollumz (`tools/Sollumz/tests/assets/cwxml/ymap/`):
  entity terhitung — `test_mlo` 1 `CMloInstanceDef`
  (`test_interior`, numExitPortals 6), `test_mlo_parent` 1,
  hd/lod pair 1+1, orphan 1, bad-parent 1, partition 2/2/3
  `CEntityDef`, cargens 3 carGenerator 0 entity, occluders
  7 boxOccluder, occluders_box_shaped 6+1 occludeModel, tcm
  1 timeCycleModifier. Berguna untuk skema `CMapData`, **tidak**
  membuktikan layout biner YMAP.
- `sollumz_cube.ydr.xml` + `sollumz_cube.yft.xml` (salinan YDR.XML
  di repo `ingame-test-phase14/source/`, byte-identik) — tanpa biner.
- 3 `roundtrip_anim*.ycd.xml` — animasi, di luar cakupan decoder ini.

## Biner tanpa XML (118 stem; target decode)

ls_hills_house 51, manz01 32, bengkel_free2 35. Tidak satu pun
punya XML CodeWalker di workspace (juga tidak di dalam zip sumber
ls_hills_house/bengkel). Sampai ekspor XML dari Windows tersedia,
validasi atas korpus ini hanya bisa: inflate RSC7 persis,
name-string, dan konsistensi internal — bukan perbandingan
vertex/index/tekstur/bounds/entity.

## Penilaian per format untuk Phase 18

| Format | Ground-truth? | Bukti yang bisa diekstrak dari XML |
|---|---|---|
| YDR | **Ya** — 3 pasangan × gen8/gen9 | vertex/index per geometry, layout atribut, shader+tekstur param, bbox/sphere, bounds Box tertanam, tekstur tertanam |
| YDD | **Ya** — 1 pasangan × gen8/gen9 | jumlah+nama drawable, vertex/index, layout 8 atribut |
| YTD | **Ya** — 1 pasangan × v13/v5 | nama/ukuran/format/mip tekstur + DDS sidecar (piksel pembanding) |
| YBN | **Ya, tipis** — 1 pasangan v43 | pohon Composite→GeometryBVH, polygon Capsule, bound-vertex, material, flags. Tidak ada contoh polygon Triangle/Box/Sphere/Cylinder atau BVH besar |
| YFT | **Ya** — 9 pasangan × gen8/gen9 | drawable+vertex/index, bounds Box/Capsule/Cloth, cloth |
| YMAP | **Tidak** — 13 XML saja, 30 biner saja | entity/archetype/portal-count hanya dari XML fixture; layout biner belum ter-ground-truth |
| YTYP | **Tidak** — 0 XML, 2 biner nyata | tidak ada archetype/room/portal ground-truth sama sekali; `int_noyagarage_main.ytyp` + `ls_hills_house.ytyp` menunggu ekspor XML |

Rekomendasi urutan: buktikan decoder pada pasangan YDR/YTD/YBN
(gen8 dulu, sesuai korpus nyata), lalu YDD/YFT; YMAP/YTYP tetap
BLOCKED ground-truth sampai Bent mengekspor XML CodeWalker untuk
minimal satu YMAP + satu YTYP nyata (mis. bengkel/ls_hills_house)
di Windows. Fixture kecil (8–192 vertex) membuktikan layout,
bukan skala/LOD/skin korpus nyata — klaim harus dibatasi segitu.
