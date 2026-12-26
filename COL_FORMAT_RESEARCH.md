# COL_FORMAT_RESEARCH.md — COL2 / COL3 collision body layout

> **Status: research only.** Phase 4 does **not** change `src-tauri/src/assets/col.rs`
> (header-only parser). This document records what was verified byte-for-byte
> against the local GTA SA assets, with the evidence script kept in the repo.
>
> Evidence source: `node scripts/col-research.mjs` → `validation/col-research.json`
> Dataset: `D:\GTA\GTA SAMP ORI\models\gta3.img` (all 216 indexed `.col` entries)
> + `models/coll/peds.col`, `vehicles.col`, `weapons.col`.
> Reference documentation: GTAModding "Collision File" (archived 2015-05-31,
> read during Phase 4) — every field below was then re-validated on the data.

---

## 1. Result summary (real data)

| Metric | Value |
|---|---|
| Files scanned | 219 (216 IMG entries + 3 legacy `models/coll` files) |
| Collision entries walked | 8,269 |
| `COLL` (v1, legacy) | 14 (inside `models/coll/*.col`) |
| `COL2` | 762 |
| `COL3` | 7,493 |
| Entries with a triangle mesh | 5,316 |
| Entries with face groups | 3,392 |
| Entries with a COL3 shadow mesh | 574 |
| **Entries whose sections tile the declared entry size exactly** | **8,255 / 8,255 (100 %)** |
| **Faces referencing an out-of-range vertex** | **0** |
| **Vertices outside the header bounding box (±0.05 tolerance)** | **0 axis samples** |
| **Face groups with invalid start/end or box** | **0** |
| Vertex-array padding observed | values 0 and 2 |
| Total mesh faces / vertices | 1,058,484 / 734,647 |
| Total collision spheres / boxes | 1,912 / 30,993 |
| Material byte range observed | 0 … 178 |
| Max faces in one face group | 68 |
| Flag values observed | 0, 2, 10, 16, 18, 26 |
| Entries with trailing unused vertices (vertex region > maxIndex+1) | 4 (max 2 unused) |

No offsets or structures below are guessed: a field was accepted only when the
whole population either tiled exactly or the exception was explainable (the 4
trailing-vertex entries, see §5).

---

## 2. Entry container

A `.col` file is just a sequence of entries, no file header, no padding:

```
[FourCC 4][size u32][payload `size` bytes] [FourCC 4][size u32][payload] ...
```

* `size` counts the bytes **after** the 8-byte prefix (confirmed: walking
  `8 + size` lands exactly on the next `COLx` FourCC in all 8,269 entries).
* Entries of different versions may be mixed inside one file (documented and
  observed: `COLL`, `COL2`, `COL3` all present).

## 3. Header (COL2 / COL3)

All multi-byte fields are little-endian. Verified offsets:

| Offset | Size | Type | Field |
|---|---|---|---|
| 0x00 | 4 | char[4] | FourCC `COL2` / `COL3` |
| 0x04 | 4 | u32 | payload size (entry size − 8) |
| 0x08 | 22 | char[22] | model name (NUL padded) |
| 0x1E | 2 | u16 | model id |
| 0x20 | 12 | f32[3] | bounding box min (X, Y, Z) |
| 0x2C | 12 | f32[3] | bounding box max |
| 0x38 | 12 | f32[3] | bounding sphere center |
| 0x44 | 4 | f32 | bounding sphere radius |
| 0x48 | 2 | u16 | number of collision **spheres** |
| 0x4A | 2 | u16 | number of collision **boxes** |
| 0x4C | 2 | u16 | number of collision mesh **faces** (triangles) |
| 0x4E | 1 | u8 | number of lines / cones (0 in all sampled files) |
| 0x4F | 1 | u8 | padding (0 in every sampled entry) |
| 0x50 | 4 | u32 | flags |
| 0x54 | 4 | u32 | offset: sphere array |
| 0x58 | 4 | u32 | offset: box array |
| 0x5C | 4 | u32 | offset: line/cone array |
| 0x60 | 4 | u32 | offset: mesh vertex array |
| 0x64 | 4 | u32 | offset: mesh face array |
| 0x68 | 4 | u32 | offset: triangle planes (0 in every sampled entry → unused) |
| **0x6C** | | | **end of COL2 header (108 bytes)** |
| 0x6C | 4 | u32 | *COL3 only:* number of shadow-mesh faces |
| 0x70 | 4 | u32 | *COL3 only:* offset shadow vertices |
| 0x74 | 4 | u32 | *COL3 only:* offset shadow faces |
| **0x78** | | | **end of COL3 header (120 bytes)** |

**Offsets are relative to `entry start + 4`** (not to the entry start and not to
the end of the header). Verified: for `roadbit38_SFS` (COL3) the vertex offset
field is 116 → absolute 120 = 0x78; for the COL2 entry `newtowerdoor1` the
vertex offset is 104 → absolute 108 = 0x6C, the first byte after the COL2
header. Treating offsets as relative to the entry start left a 4-byte shift and
broke every count — the first hypothesis the data rejected.

### Notes on header fields observed in real data

* **Bytes 0x08–0x1F are not a clean 24-byte name.** The name is 22 bytes
  (0x08–0x1D), 0x1E–0x1F is the model id. Bytes after the name's NUL inside the
  22-byte field are **not** guaranteed zero in the local data (e.g.
  `vgsNbuild07` has `05 00 00 00` at 0x14, others have non-zero junk at
  0x18–0x1D). Only the NUL-terminated prefix is a name. Names + ids verified:
  `roadbit38_SFS` → 10367, `steerskull` → 6865, `vgsNbuild07` → 6863,
  `bar_gatebar01` → 966.
* **Flags** observed values map to the documented bits: `2` = not empty,
  `10` = 2+8 (not empty + face groups), `18` = 2+16 (not empty + shadow mesh),
  `26` = 2+8+16, `16`/`0` on entries without other content. Bit 1 (conic
  lines) never observed set; no value ≥ 32 observed.
* `offset = 0` together with `count = 0` means "section absent"; a non-zero
  count always has a valid in-entry offset.

## 4. Body sections (COL2 / COL3)

Sections appear in this order in every sampled entry, with offsets confirming
each section's position. Record sizes:

| Section | Record size | Layout |
|---|---|---|
| Sphere | **20 B** | center `f32[3]`, radius `f32`, surface `TSurface` (4×u8: material, flag, brightness, light) |
| Box | **28 B** | min `f32[3]`, max `f32[3]`, surface `TSurface` (4×u8) |
| Mesh vertex | **6 B** | `int16 x, y, z` — fixed point, **divide by 128.0** |
| Mesh face | **8 B** | `u16 a, b, c` vertex indices, `u8 material`, `u8 light` |
| Face group | **28 B** | min `f32[3]`, max `f32[3]`, `u16 startFace`, `u16 endFace` |
| Shadow vertex | **6 B** | same as mesh vertex (`int16 / 128`) |
| Shadow face | **8 B** | same as mesh face |

### 4.1 Mesh vertex array

* Vertices are **not** counted in the header. The array is found by arithmetic:
  `vertexRegion = offsetFaces − offsetVertices`.
* When the mesh has face groups, the group block sits directly **before** the
  face array: `[groupCount × 28 B][groupCount u32]` (records first, count
  last, immediately before the faces), only when flag bit 8 is set.
  *(Wording corrected in Phase 5: the count is read at `faceStart − 4`,
  as `scripts/col-research.mjs` already did.)*
* `payload = vertexRegion − (groupCount ? 4 + 28·groupCount : 0)`.
* `payload` is `6·V` or `6·V + 2`. The 2-byte pad occurs when the vertex count
  is odd (keeps the face array 4-byte aligned). Both cases occur in the data
  (`vertexPadValues: [0, 2]`); after removing `payload % 6` bytes,
  `V = (payload − pad) / 6` is an integer for all 5,316 mesh entries.
* Decoding `int16 / 128` reproduces coordinates inside the header bounding box:
  0 out-of-box samples over 734,647 vertices (tolerance 0.05).
* `V` is confirmed by faces: `maxFaceVertexIndex + 1 == V` in 5,312 / 5,316
  entries. In 4 entries the region holds 1–2 extra vertices no face references
  (unused tail, harmless, still inside the bbox).

### 4.2 Mesh face array

`u16 a, b, c` + `u8 material` + `u8 light`. Verified: 0 of 1,058,484 faces
reference an index ≥ V. Material values 0…178 observed; light is a 0…255
brightness byte. There is no per-face normal: the documented "triangle planes"
section (`offsetPlanes`) is 0 in every sampled entry — the game derives planes
at load time and the file never stores them.

### 4.3 Face groups (flag bit 8)

Present in 3,392 entries. Located by reading `u32` at `offsetFaces − 4` (group
count, ≤ ~300 observed; 1000 documented limit) then `count × 28` bytes
backwards. Verified on all groups: finite min/max boxes,
`startFace ≤ endFace < numFaces`. Observed maximum group size: 68 faces
(GTAModding notes the split criterion is > 50 faces; 68 is consistent with a
group that cannot be split further).

### 4.4 Collision spheres and boxes

* Sphere (20 B): center, radius, TSurface. 1,912 spheres observed; all finite,
  radius ≥ 0, surface flag byte ≤ 1.
* Box (28 B): axis-aligned min/max, TSurface. 30,993 boxes observed; every box
  has `min ≤ max` per axis.
* `steerskull` (COL3, 348 B) is a minimal example: 10 spheres (200 B) + 1 box
  (28 B) = 228 B = `348 − 120` exactly, no mesh.

### 4.5 COL3 shadow mesh (flag bit 16, 574 entries)

* `numShadowFaces` is a **u32** at 0x6C (not u16).
* Shadow vertices: `offsetShadowVertices … offsetShadowFaces`, 6 B each,
  with the same 2-byte alignment pad as the mesh array when the shadow
  vertex count is odd (region = `6·N + 2`; 142 corpus models, confirmed by
  the Phase 5 Windows `validate:col` run 2026-12-26).
* Shadow faces: `offsetShadowFaces`, `numShadowFaces × 8 B`.
* Verified: for every shadow entry the shadow face array ends **exactly** at
  the entry end (the shadow mesh is the last section) and all indices are in
  range. Example: `ne_bit_15` has `flags = 26` (not empty + groups + shadow).

## 5. Exceptions and unknown fields (honest list)

| Item | Finding |
|---|---|
| 4 entries with trailing unused vertices | `sunset02_LAw2` (212 used vs 213 in region), `gaz11_law` (226 vs 228), `sbcs_landbit_72` (47 vs 48), `CARRIER_HULL_SFSe` (464 vs 465). Region math and tiling stay exact; only max-index equality differs. |
| Name padding bytes after the NUL (0x08–0x1D) | Non-zero in several entries; vary per entry (build-time leftovers). Not part of the name. |
| `offsetPlanes` (0x68) | Always 0 in the sample → unused by SA files. |
| `numLinesOrCones` (0x4E) / flag bit 1 | Always 0 / never set → conic lines unused. |
| `lines` offset (0x5C) | Always 0 in the sample. |
| `pad` byte 0x4F | Always 0. |
| TSurface (spheres/boxes) | 4 bytes: byte 0 material (same range as face materials), byte 1 ∈ {0,1} flag, bytes 2–3 brightness/light (e.g. 0xBB in `steerskull`). Not needed for geometry. |
| Mesh with `numFaces = 0` but face-group flag set | Never observed. |
| `COLL` (v1) layout | Out of scope (legacy `models/coll` files). `col.rs` does not claim body support for v1 either. |

## 6. What this means for the app

* The **header parser in `col.rs` is correct** for what it reads (magic, payload
  size, name, bbox, bounding sphere). The model id at 0x1E is not exposed yet —
  it can be added without changing offsets.
* A body parser can now be written from verified constants:
  `HEADER_COL2 = 0x6C`, `HEADER_COL3 = 0x78`, offsets relative to `+4`,
  `SPHERE = 20`, `BOX = 28`, `VERTEX = 6` (`i16/128`), `FACE = 8`,
  `GROUP = 28`, group block = `u32 count + 28·count` before the face array,
  padding = `vertexRegion % 6` (0 or 2), COL3 shadow mesh = u32 count with
  separate vertex/face arrays at the end.
* **Not implemented in Phase 4** (per plan): body parser, COL rendering in the
  viewport, collision queries. This document is the prerequisite.

## 7. Reproduce

```powershell
node scripts/col-research.mjs
# → validation/col-research.json  (per-entry evidence: offsets, counts, flags,
#   material sets, pad, group counts, problems)
```
