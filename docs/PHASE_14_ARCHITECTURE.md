# Phase 14 Architecture — Conversion Engine (P14-0)

Pemisahan tegas **Reader ≠ Converter ≠ Exporter**:

| Lapisan | Modul | Tugas |
|---|---|---|
| Reader GTA V | `src-tauri/src/gta5/` (Phase 13) | RPF/RSC7/CW-XML → parsed resource + diagnostic |
| Converter | `src-tauri/src/convert14/` (baru) | Parsed resource → Common IR |
| IR | `convert14::ir` | Geometri/material/tekstur/collision/entity + status per properti + provenance |
| Compatibility/Exporter SA | tahap berikutnya | IR → laporan kompatibilitas → DFF/TXD/COL/GLB |

Modul converter adalah top-level terpisah (bukan `gta5::convert`)
agar tidak mencampur asumsi format sumber ke reader dan tidak
menyentuh engine GTA SA (`crate::assets`) kecuali memakai ulang
decoder DXT yang sudah terbukti. Ekspor Pawn tidak disentuh.

## Keputusan konversi yang terdokumentasi

- **Sumbu**: GTA V dan GTA SA sama-sama X timur, Y utara, Z atas,
  right-handed, meter → pemetaan identitas, winding dipertahankan.
  Mapping preview Three.js `(x, z, -y)` hanya display.
- **UV**: GTA V (V=0 atas, gaya D3D) = GTA SA RenderWare (V=0 atas)
  → tanpa V-flip untuk target SA, konsisten pipeline GLB Phase 11.
  Opsi `uv_v_flip` tersedia untuk konsumen GLB/OpenGL.
- **Skala**: meter ke meter = 1.0; opsi skala uniform tersedia.
- **Tekstur**: XML CW hanya metadata; piksel ada di sidecar `.dds`
  (tidak ada di sampel ls_hills_house). DDS DXT1/3/5 + BGRA
  didekode memakai decoder TXD Phase 11; BC7/ATI = Unsupported.
- **Material**: tabel pemetaan di `convert14::material`; properti
  tanpa padanan SA (bump/specular/emissive) dipertahankan sebagai
  metadata + warning, fallback diffuse + tint.
- **Kehilangan eksplisit**: tiap properti IR berstatus
  Native/Converted/Approximated/Unsupported/Missing; segitiga
  invalid/degenerate/non-finite dibuang dengan hitungan diagnostic.
- **Phase 15**: room_id dari bounds, metadata MLO instance, dan
  interior bounds dibawa di `InteriorExtension`; tidak ada
  rekonstruksi ruangan dari placement saja.

## Batas jujur stage 1

Binary RSC7 inner geometry belum terdekode (Phase 13), jadi jalur
geometri nyata saat ini CW-XML; resource binary menghasilkan IR
kosong + diagnostic `resource_not_convertible`. Tangent belum
diekstrak reader. Collision converter penuh, compatibility report,
preview/batch/round-trip adalah stage berikutnya.

## Stage 2 (P14-5 + P14-6)

- `convert14::collision`: IR collision tree → model datar SA
  (`SaCollision`). Triangle/sphere/box-node exact; capsule/cylinder →
  rantai sphere (Approximated, terhitung); box polygon → AABB;
  material index hanya dibawa bila ada (byte surface, namespace
  berbeda = Approximated, >255 clamp + diagnostic; absen = 0/Missing,
  tidak dikarang). Degenerate/invalid/non-finite dibuang terhitung;
  metrik sumber vs hasil (counts, bounds, volume bbox/primitif, luas
  mesh). Transform node tidak ada di model Phase 13 → identitas,
  opsi offset/scale uniform tersedia.
- `convert14::compat`: laporan per aset vs batas format terbukti
  reader SA (DFF u16 index, TXD nama 32 B/dimensi ≤8192, COL u16
  counts/index + i16/128 ±255,992 m) dengan status
  CONVERTED_EXACT/APPROXIMATED/WITH_LOSS/PARTIALLY_CONVERTED/
  BLOCKED/UNSUPPORTED + alasan per cek.
- `convert14::export`: writer DFF (clump, 1 geometri/submesh LOD
  terpilih, 1 material/geometri), TXD (DXT1 encoder bila opaque +
  kelipatan 4, selain itu uncompressed A8R8G8B8 exact; level 0 saja),
  COL2/COL3 (face group per 1024 face; COL3 tanpa shadow mesh).
  Terbukti struktural dengan dibaca ulang reader SA lama
  (`round_trip`); perilaku in-game belum diklaim. Ekspor folder
  memakai semantik Phase 8: tanpa overwrite = conflict atomik,
  overwrite hanya dengan fingerprint yang dilihat pengguna,
  temp+rename, basename disanitasi, folder di dalam
  `SERVER_SAMP_CEF` ditolak. Format yang tidak terbukti = BLOCKED
  diagnostic, bukan file palsu. Splitting geometri >65.536 vertex
  dan desimasi collision belum diimplementasikan (BLOCKED jujur).
