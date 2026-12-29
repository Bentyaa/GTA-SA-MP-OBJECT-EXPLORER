# Phase 15 Readiness — MLO Interior Reconstruction

Tanggal: 29 Desember 2026. Phase 15 **belum** diimplementasikan;
dokumen ini menilai kesiapan fondasi Phase 13/14 secara jujur.
Tidak ada rekonstruksi ruangan dari entity placement saja.

## Sudah tersedia

| Komponen | Bukti |
|---|---|
| IR entity + transform | `convert14::ir::IrEntity` (posisi, quaternion, scale XY/Z, GUID, provenance) dari CMapData CW-XML |
| Archetype reference | entity→archetype di dependency graph Phase 13, resolved hanya bila target ada |
| Interior extension IR | `InteriorExtension`: `room_ids`, `portal_metadata`, `door_metadata`, `interior_bounds` |
| Room ID dari bounds | `BoundsNode.room_id` CW-XML → `IrCollisionPrimitive.room_id` + `interior.room_ids` (fixture room 7) |
| MLO instance flag | entity type mengandung `Mlo` dicatat di `portal_metadata` dengan archetype+GUID, eksplisit "Phase 15" |
| Interior bounds | YBN → `interior_bounds`; drawable bounds box/sphere di IR |
| Collision per room | primitive collision membawa `room_id` bila sumber menyediakannya |
| Geometry/material/texture converter | Phase 14: drawable CW-XML → IR → DFF/TXD/COL terverifikasi round-trip |
| Preview + inspector | GTA V browser + panel konversi (preview sumber & hasil, compat, diagnostic) |
| Batch + export aman | batch per-item isolation, cancel, retry-failed, overwrite Phase 8 |

## Belum tersedia / belum terbukti

- **Binary RSC7 inner parsing**: geometri/material/collision di
  dalam YDR/YBN/YMAP/YFT binary belum terdekode; jalur nyata saat
  ini CW-XML (CodeWalker/Sollumz export). MLO retail binary belum
  bisa dibaca isinya.
- **Struktur MLO eksplisit**: room list, portal list (posisi,
  orientasi, room asal/tujuan), door entity, dan entity per room
  belum diparse dari format mana pun — `portal_metadata`/
  `door_metadata` baru wadah string, bukan data terstruktur.
- **YMAP MLO instance fields**: flag/numExitPortals/portal count
  dan sejenisnya belum diekstrak reader.
- **YTYP MLO archetype**: `CMloArchetypeDef` (rooms/portals/
  entities di dalam archetype) belum deep-parse; archetype biasa
  baru nama + dictionary reference.
- **Sampel MLO nyata**: ls_hills_house adalah MLO FiveM, tetapi
  file yang tersedia di workspace adalah binary RSC7; belum ada
  export CW-XML MLO lengkap (ymap+ytyp+ydr+ybn) untuk membuktikan
  struktur room/portal.
- **Mapping ke SA interior**: konsep room/portal GTA V tidak
  punya padanan langsung di SA-MP (interior SA = model + COL +
  teleport); strategi rekonstruksi (gabung per room jadi model,
  portal jadi bukaan geometri) belum diputuskan/dibuktikan.
- **Limit SA**: geometri interior besar bisa melewati batas
  vertex u16 per geometri DFF; splitting belum diimplementasikan
  (BLOCKED jujur di Phase 14).

## Format sumber yang diperlukan Phase 15

1. Export CW-XML MLO lengkap dari sampel nyata (mis.
   ls_hills_house via CodeWalker/Sollumz di Windows Bent):
   `.ymap.xml` (MLO instance), `.ytyp.xml` (CMloArchetypeDef),
   `.ydr.xml` per drawable, `.ybn.xml` collision, `.ytd.xml` +
   sidecar `.dds`.
2. Atau decoder binary RSC7 inner (system/graphics segment split
   dari flags) — pekerjaan riset terpisah, butuh validasi sampel
   nyata per struktur.
3. Referensi struktur MLO yang dapat diverifikasi dari sampel
   tersebut (bukan tebakan): field room, portal, door, entity
   room assignment.

## Ketergantungan antarfitur

- Reader MLO (room/portal terstruktur) → IR interior terstruktur
  (ganti metadata string) → rekonstruksi per room (geometry
  grouping by room) → collision per room → export DFF/TXD/COL per
  room/interior → placement Pawn (CreateDynamicObject + interior
  id) di Mapping Studio.
- Bergantung pada: geometry splitting >65.536 vertex, texture
  sidecar lengkap, keputusan strategi portal→SA.

## Risiko rekonstruksi MLO

- Portal culling/lighting GTA V tidak ter-reproduksi di SA;
  hasil adalah interior statis, bukan MLO fungsional.
- Entity di dalam MLO (props/pintu) bisa ratusan; limit objek
  streamer dan performa in-game belum teruji.
- Collision interior kompleks; desimasi belum ada.
- Tanpa sampel XML MLO, semua struktur room/portal adalah
  tebakan — dilarang oleh aturan proyek.

## Rencana Phase 15 (usulan)

1. P15-0: peroleh + audit export CW-XML MLO nyata; inventaris
   field room/portal/door/entity yang terbukti ada.
2. P15-1: reader MLO terstruktur (ytyp CMloArchetypeDef + ymap
   instance) + fixture dari sampel.
3. P15-2: IR interior terstruktur (rooms, portals, doors,
   entity-room assignment) menggantikan metadata string.
4. P15-3: rekonstruksi geometri per room + preview ruangan.
5. P15-4: collision per room + export per room/interior.
6. P15-5: placement ke Mapping Studio/Pawn + validasi in-game
   terisolasi (bukan production).
7. P15-6: regression + laporan; status PARTIAL bila sampel
   terbatas.

Status kesiapan: **PARTIAL** — fondasi IR/converter/preview siap,
data MLO terstruktur dan sampel XML MLO belum ada.
