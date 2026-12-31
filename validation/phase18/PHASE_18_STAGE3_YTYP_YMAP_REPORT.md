# Phase 18 Stage 3 — Binary YTYP/YMAP (RSC7 v2 meta)

Status: **PARTIAL** (decoder terbukti pada korpus nyata bengkel +
ls_hills_house; tanpa pasangan XML ground-truth YMAP/YTYP, dan
beberapa struktur belum terbukti — lihat "Belum terbukti").
Tidak ada commit/push/download/modifikasi aset sumber.

## Format yang terbukti

YTYP/YMAP v2 = file meta self-describing di segmen sistem
(grafis 0 byte, 32/32 file). Header kata `+0x10` = `0x50524430`
(`0DRP`); tabel structure-info/enum-info/data-block di
`+0x20/+0x28/+0x30`, tabel nama opsional `+0x38`, hitungan di
`+0x48/+0x4C`. Hash nama skema = Jenkins one-at-a-time
case-sensitive; hash nama aset = joaat lowercase. Meta pointer
`= (offset << 12) | (block + 1)`. Detail lengkap di
`RSC7_BINARY_FORMAT_NOTES.md` bagian stage 3; probe read-only
`probe_ytyp_ymap.py` → **PASS** (bengkel + ls_hills).

## Angka nyata korpus

| Korpus | YTYP archetype | MLO | Room | Portal | Entity MLO | YMAP | Entity YMAP | MLO instance |
|---|---|---|---|---|---|---|---|---|
| bengkel_free2 | 12 (1 MLO + 11 base) | `noyagarage` | **6** | **9** | **12** | 11 | 885 | 1 |
| ls_hills_house | 25 base | — | 0 | 0 | 0 | 19 | 801 | 0 |
| Total | 37 | 1 | 6 | 9 | 12 | 30 | **1.686** | 1 |

- Room bengkel dari string tertanam: `limbo`, `Room1`–`Room5`;
  portalCount 5/6/3/2/1/1 cocok persis referensi portal;
  pasangan portal 1→0 ×4, 2→0, 2→1, 3→2, 4→1, 5→3; semua
  portal 4 corner finite; `attachedObjects` room+portal menutup
  entity 0–11 tepat sekali (membership hanya dari sumber).
- 12 hash archetype entity MLO ter-resolve ke archetype YTYP yang
  sama dan stem YDR bengkel (room1–5, shell, carlift_ramp ×2,
  bg_doormain ×2, bg_doorsecond, bg_doorthird). Entity pintu
  portal-attached **tidak** membawa `CExtensionDefDoor`.
- ls_hills: 25/25 nama archetype ter-resolve (23 stem YDR +
  `apa_mp_h_01_living_fire` + `0x1` dari tabel nama tertanam
  29 string); satu physics dictionary = `water_col_lshh` (YBN).
- Satu-satunya `CMloInstanceDef`: `noyagarage.ymap`, archetype
  `noyagarage`, pos ≈ (364.091, −1105.720, 28.464), rotasi
  identitas, scale 1/1, flags 32, lodDist 200, lodLevel tersimpan
  5 (`LODTYPES_DEPTH_ORPHANHD`), priority `PRI_REQUIRED`,
  `numExitPortals` tersimpan **0** (apa adanya; semantik belum
  terbukti), default entity sets kosong.
- Semua 1.686 transform entity finite, quaternion unit.
  Extension korpus hanya `CExtensionDefLightEffect` (12 + 16).
  Array lain dihitung/bounds-check: box occluder 28, occlude
  model 10, car generator 60, physics dictionary hash,
  LODLightsSOA 1.316/1.320, DistantLODLightsSOA 1.316/1.320.
- Cross-check hash: archetype/dictionary/entity hash dicocokkan
  joaat terhadap stem YDR/YTD/YBN + tabel nama tertanam; yang
  tidak cocok tetap hash (mayoritas entity YMAP menunjuk
  archetype base-game/eksternal: bengkel 4/885 placement ke
  archetype YTYP bengkel, ls_hills 71/801).

## Integrasi

- Baru: `gta5/metabin.rs` (kontainer meta + entity/extension
  bersama), `gta5/ytypbin.rs`, `gta5/ymapbin.rs`.
- Model: hash archetype/dictionary + hitungan room/portal/entity
  MLO di `model.rs`; `mlo.rs` struct hash + `load_mlo_path`
  menerima biner `.ytyp/.ymap/.ybn` selain XML; membership dari
  `attachedObjects` saja, GUID 0 = unset di model.
- Browser: routing biner RSC7 kini YDR/YTD/**YBN/YDD/YMAP/YTYP**;
  counts room/portal (Rust + TS `Gta5Counts` + tampilan).
- Graph: entity YMAP biner ter-resolve ke archetype YTYP via
  kesamaan hash; diagnostik archetype tak ter-resolve
  dikelompokkan per hash + jumlah entity.

## Validasi

- `probe_ytyp_ymap.py` (read-only, bengkel + ls_hills): PASS.
- Rust corpus probe env-gated (`PHASE18_BENGKEL_DIR` +
  `PHASE18_LSHH_DIR`, `--ignored`): **1 passed** — angka tabel di
  atas persis, browser counts room/portal cocok, `load_mlo_path`
  bengkel interiors=1 instances=1, ls_hills 0/0. Temuan korpus
  yang mengoreksi asumsi awal: `attachedObjects` elemen u32 (21),
  field int `CMloInstanceDef` tipe 21, `timecycleModifiers` tidak
  ada di tabel entry bengkel, `parentIndex` bukan indeks lokal
  (sampai 600 pada 276 entity; target parent-map belum terbukti),
  GUID nonzero duplikat dan self-parentIndex ada di file nyata —
  semuanya disimpan apa adanya + diagnostik agregat.
- Rust targeted `gta5::`: **41 passed, 0 failed, 9 ignored**
  (termasuk 5 test stage 3 synthetic/malformed/browser routing
  YBN/YDD/YMAP/YTYP + graph hash). `convert16::`: **8 passed,
  1 ignored**.

## Belum terbukti

- Tanpa pasangan XML YMAP/YTYP: semantik field ditopang tabel
  entry self-describing + hash nama skema + konsistensi internal
  + string tertanam + cross-check hash, bukan perbandingan XML.
- Makna kata header `+0x00/+0x04/+0x14/+0x1C`, kata descriptor,
  hash kedua structure-info, byte kedua kata tipe, nama tipe
  enum, beberapa nama struktur container instanced/LOD-lights.
- `CExtensionDefDoor` skema saja (nol contoh korpus; sifat pintu
  bengkel tidak diketahui). EntitySets, timecycleModifiers,
  `CTimeArchetypeDef`: nol contoh non-nol korpus.
- Isi occlude verts, car generator, light attr, grass/prop
  instance, container LOD, composite entity type: dihitung saja.
- Skala kuantisasi box occluder i16; semantik `numExitPortals` dan target `parentIndex`;
  nama archetype eksternal/base-game tetap hash.
