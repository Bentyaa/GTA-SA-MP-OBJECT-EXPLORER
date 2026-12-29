# Phase 15 — Inventaris Format MLO

Tanggal: 30 Desember 2026. Audit P15-0 atas sampel nyata dan skema
CodeWalker XML yang terbukti di workspace Bent.

## Sampel yang benar-benar ada

| Sampel | Isi terbukti | Status |
|---|---|---|
| `ls_hills_house/stream/ls_hills_house.ytyp` + 19 `.ymap` biner RSC7 | Kontainer inflate eksak (Phase 13), name-string `lshh_structure` dll | PARTIALLY_SUPPORTED (biner inner belum terdekode) |
| Sollumz `tests/assets/cwxml/ymap/test_mlo.ymap.xml` | `CMloInstanceDef` nyata: archetype `test_interior`, numExitPortals 6, groupId/floorId/MLOInstflags | PARTIALLY_SUPPORTED (instance terbaca) |
| Sollumz `test_mlo_parent.ymap.xml` | YMAP parent MLO | PARTIALLY_SUPPORTED |
| szio `gta5/cwxml/ytyp.py` + `ymap.py` | Skema CW-XML MLO lengkap (lihat bawah) | Skema terbukti; **tidak ada sampel XML archetype MLO nyata** di workspace → parser archetype UNVERIFIED terhadap export nyata, teruji fixture mengikuti skema |

## Struktur terbukti dari skema szio/Sollumz

- `CMloArchetypeDef` (di `CMapTypes/archetypes`): field archetype
  dasar (bbMin/bbMax/bsCentre/bsRadius, texture/drawable/physics
  dictionary, assetName) + `mloFlags`, `entities`, `rooms`,
  `portals`, `entitySets`, `timecycleModifiers`.
- `CMloRoomDef`: name, bbMin/bbMax, blend, timecycleName,
  secondaryTimecycleName, flags, portalCount, floorId,
  `exteriorVisibiltyDepth` (ejaan skema), attachedObjects
  (indeks entity milik room).
- `CMloPortalDef`: roomFrom, roomTo, flags, mirrorPriority,
  opacity, audioOcclusion, corners (4 titik "x, y, z"),
  attachedObjects (indeks entity, mis. pintu).
- Entity MLO: `CEntityDef` biasa di dalam archetype; keanggotaan
  room/portal **hanya** dari attachedObjects room/portal, bukan
  tebakan posisi.
- Pintu: entity dengan extension `CExtensionDefDoor`
  (enableLimitAngle, startsLocked, canBreak, limitAngle,
  doorTargetRatio, audioHash). Tidak ada struktur door terpisah.
- `CMloEntitySet`: name, locations, entities.
- `CMloTimeCycleModifier`: name, sphere, percentage, range,
  startHour, endHour.
- Instance di YMAP: `CMloInstanceDef` + groupId, floorId,
  defaultEntitySets, numExitPortals, MLOInstflags.

## Implementasi stage 1 (`gta5::mlo`)

- `parse_mlo_archetypes` — CMloArchetypeDef → rooms/portals/
  entities/doors/entitySets/timecycleModifiers + provenance.
- `parse_mlo_instances` — CMloInstanceDef dari CMapData.
- `validate_archetype` — room duplikat, bounds invalid/nonfinite,
  attachedObjects di luar jangkauan, portalCount mismatch,
  roomFrom/roomTo hilang/invalid/sama, corners ≠ 4, entity tanpa
  archetype, transform nonfinite, quaternion tidak unit, guid
  duplikat, parentIndex invalid.
- `reconstruct` — hierarki Interior > Room > Entities, portal
  per room, door list, entity tak ter-assign eksplisit.

## Belum terbukti / belum ada

- Export CW-XML archetype MLO nyata (mis. ls_hills_house via
  CodeWalker di Windows) untuk memverifikasi parser terhadap data
  asli — fixture saat ini mengikuti skema szio persis.
- Biner YTYP/YMAP inner (room/portal di RSC7) belum terdekode.
- Collision per room (P15-6), hierarchy Mapping Studio (P15-7),
  preview (P15-8): stage berikutnya.
- Perilaku pintu (animasi/lock runtime) tidak dimodelkan; hanya
  metadata extension yang dibaca.
