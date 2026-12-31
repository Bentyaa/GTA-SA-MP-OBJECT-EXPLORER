# Phase 18 Stage 2 — Laporan YDR Biner v165

## Hasil ringkas

Decoder YDR biner v165 selesai: drawable LOD, geometry, vertex
buffer (deklarasi/stride/position/normal/UV/colour), index buffer,
shader/material + parameter + referensi tekstur, tekstur tertanam,
dan referensi bounds tertanam. Semua offset dibuktikan dulu
terhadap 3 pasangan XML ground-truth, lalu korpus bengkel 16 YDR
dan ls_hills_house 23 YDR — **39/39 file terdecode** dengan vertex
dan index nyata masuk IR convert14 (provenance: binary RSC7).
Tanpa commit/push/download, sumber tidak diubah.

## Bukti ground-truth (sebelum korpus)

`python3 validation/phase18/probe_ydr.py` (exit 0) +
test ignored `phase18_ydr_ground_truth_probe`:

| Pasangan | Biner vs XML |
|---|---|
| `test_drawable` | 8v/12i, posisi/UV/colour/index persis; shader `emissive`, param DiffuseSampler=`test_texture`, vektor cocok. Normal x/y 4 vertex pertama di binernya sendiri sampah (XML menulis 0,0) — dilaporkan apa adanya |
| `model_with_simple_bounds` | 48v/72i (High+Med), semua atribut persis; bounds Box tertanam cocok field-per-field (min/max/centre/sphere/radius/margin/material 104) |
| `model_with_embedded_textures` | 24v/36i, semua atribut persis; tekstur tertanam `test_image` 64×64 DXT5 mip 1, piksel di graphics |

Layout terbukti dirinci di `RSC7_BINARY_FORMAT_NOTES.md` §7 dan
doc-comment `src-tauri/src/gta5/ydrbin.rs`. Temuan kunci: tidak ada
field shader-index tersimpan (asosiasi = urutan geometry dalam
model, diagnostic `ydr_shader_index_implicit`); nama
shader/parameter hanya hash joaat di biner (nama terbukti dari XML
dikenali, sisanya `hash_xxxxxxxx`); array hash nama parameter
berada di offset tersimpan shader+0x14 (cocok entri+vektor pada
590/590 shader korpus); deklarasi vertex flags+nibble tipe
(5=float2, 6=float3, 7=float4, 9=ubyte4), stride = jumlah ukuran
atribut pada semua geometry korpus.

## Korpus nyata (per file)

Bengkel 16/16, total **293.866 vertex / 576.402 index**:

| File | Vertex | Index | Geom | Shader | Embedded | Bounds |
|---|---:|---:|---:|---:|---:|---|
| bg_doormain | 634 | 1.596 | 3 | 3 | 5 | tipe 10 |
| bg_doorsecond | 598 | 1.482 | 3 | 3 | 5 | tipe 10 |
| bg_doorthird | 140 | 258 | 2 | 3 | 5 | tipe 10 |
| bg_lampfront | 426 | 1.260 | 7 | 4 | 5 | tipe 10 |
| carlift_ramp | 837 | 972 | 5 | 5 | 7 | tipe 10 |
| dt1_25_build | 38.658 | 68.964 | 36 | 36 | 40 | — |
| dt1_25_build_gluea | 1.635 | 4.080 | 6 | 6 | 1 | — |
| dt1_25_build_ns | 3.757 | 10.668 | 12 | 13 | 15 | — |
| dt1_rd1_r1_03 | 2.780 | 8.079 | 24 | 48 | 0 | — |
| dt1_rd1_r1_37 | 2.524 | 7.266 | 27 | 27 | 0 | — |
| int_noyagarage_room1 | 109.199 | 209.697 | 60 | 61 | 2 | tipe 10 |
| int_noyagarage_room2 | 36.422 | 91.398 | 44 | 44 | 0 | tipe 10 |
| int_noyagarage_room3 | 46.644 | 103.044 | 55 | 55 | 0 | tipe 10 |
| int_noyagarage_room4 | 7.125 | 7.125 | 6 | 6 | 0 | tipe 10 |
| int_noyagarage_room5 | 17.792 | 32.343 | 23 | 23 | 0 | tipe 10 |
| noyagarage_shell | 24.695 | 28.170 | 17 | 17 | 0 | — |

ls_hills_house 23/23, total **456.941 vertex / 457.089 index**
(bathroom1 23.667, door1 132, door2 360, door_coul1 204,
door_garage 876, gate 708, interrupteur 12, kitch 92.994,
lights 14.940, lshh_structure 53.226, lustre2 19.908,
lustre 8.778, meuble1 486, meuble2 27.831, plante1 28.602,
plante2 5.328, room1 76.131, room2 14.475, room3 59.943,
sculpt_art 7.068, store 9.882, tableaux 11.298, water 92v/240i;
index = vertex kecuali water). Bounds tipe 10 pada 17 file,
tanpa bounds 6 file. Detail per file: output `probe_ydr.py`.

## Implementasi + integrasi

- `src-tauri/src/gta5/ydrbin.rs` (baru): `parse_ydr_binary_detailed`
  (drawable, embedded textures dengan referensi piksel terbukti,
  info shader hash, referensi bounds, jarak LOD, jumlah lights,
  total vertex/index, graphics segment untuk decode piksel) +
  `parse_ydr_binary` → `DeepParse`/`ParsedResource::Drawable`
  PARTIALLY_SUPPORTED. Bounded/panic-free, cap shader/parameter/
  model/geometry/vertex/index, semua kegagalan jadi diagnostic.
- `ytdbin.rs`: parser dictionary diekstrak jadi
  `parse_texture_dictionary` dan dipakai ulang untuk dictionary
  tertanam YDR (layout sama terbukti).
- `convert14/pipeline.rs`: `.ydr` biner dirutekan ke decoder ini
  (bukan lagi `binary_resource_undecoded`); IR mendapat submesh
  vertex/index nyata + material diffuse dari DiffuseSampler +
  piksel tekstur tertanam terdecode level-0 dari graphics segment.
- `gta5/browser.rs`: YDR/YTD biner kini deep-parse di Asset
  Browser (counts + preview cap yang sama).
- `gta5/cwxml.rs`: alias `DrawableModelsMedium` (XML
  ground-truth memakai tag itu; sebelumnya LOD Med XML terlewat).

## Belum terbukti / jujur

- Bounds tipe 10 (korpus) hanya referensi + diagnostic
  `ydr_bounds_type_undecoded`; collision tidak direkonstruksi.
  Hanya Box tipe 3 yang terdecode penuh.
- Urutan byte Colour0 (RGBA vs BGRA) belum terbukti — fixture
  ground-truth semua putih; byte dilaporkan urutan tersimpan.
- Render bucket, bone index, makna root +0x80/+0x90 tidak diklaim.
- Nama shader/parameter di luar yang terbukti dari XML tetap hash.
- Versi selain 165 (gen9 159) ditolak dengan diagnostic.
- Parameter tekstur berpointer null ada di
  `int_noyagarage_room3` dan `tableaux_lshh` → diagnostic
  `ydr_shader_texture_param_unresolved`, tekstur tidak dikarang.

## Test

- `npm run test:rust-linux -- phase18`: 15 passed, 4 ignored
  (termasuk test sintetis YDR, malformed, dan IR convert14 baru;
  angka termasuk test stage YBN/YDD paralel).
- Probe ignored ground-truth + korpus
  (`phase18_ydr_ground_truth_probe`, `phase18_ydr_corpus_probe`
  dengan `PHASE18_GT_ROOT`/`PHASE18_SRC`/`PHASE18_LSHH`):
  2 passed; per-file counts persis tabel di atas, diagnostic hanya
  `ydr_shader_index_implicit`, `ydr_bounds_type_undecoded`, dan
  `ydr_shader_texture_param_unresolved` (room3, tableaux).
- `python3 validation/phase18/probe_ydr.py`: exit 0,
  ALL CHECKS PASSED.
- Regresi penuh `npm run test:rust-linux`: **283 passed, 0 failed,
  38 ignored** (termasuk perbaikan test browser lama yang
  mengasumsikan YDR biner metadata-only; kini malformed YDR harus
  Undecoded + diagnostic, bukan geometri palsu). Satu warning lama
  tak terkait (`convert16/mod.rs` unused_mut) tetap ada.
