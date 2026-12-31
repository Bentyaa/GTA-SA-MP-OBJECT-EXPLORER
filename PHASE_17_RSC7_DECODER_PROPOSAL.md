# Proposal — Decoder RSC7 Biner Native (Tanpa CodeWalker)

Tujuan: aplikasi mengonversi MLO GTA V **langsung dari file biner**
(`.ydr/.ytyp/.ybn/.ytd/.ymap`) tanpa ekspor XML CodeWalker/Sollumz
terlebih dahulu. Proposal ini saran/rencana, bukan klaim kemampuan:
hari ini konversi biner bengkel_free2 tetap **BLOCKED** (Phase 17).

## 1. Kondisi sekarang (bukti di kode)

Yang sudah terbukti di `src-tauri/src/gta5/`:

- `resource.rs`: header RSC7 16 byte (magic, version, system flags,
  graphics flags) + raw DEFLATE; inflate persis pada 110/110 sampel
  lama dan 34/34 file bengkel_free2 (YDR v165, YTD v13, YBN v43,
  YMAP/YTYP v2). Status `PARTIALLY_SUPPORTED`, diagnostic
  `segment_split_unproven`.
- `segment.rs`: ukuran ter-inflate kelipatan halaman 8 KiB dan
  ekstraksi name-string ASCII (mis. `Room1..Room5` di
  `int_noyagarage_main.ytyp`, nama tekstur dependensi). Provenance
  saja, bukan struktur.
- `cwxml.rs` + `mlo.rs`: deep parse **hanya jalur XML** CodeWalker/
  Sollumz ke model `model.rs` (`Drawable`, `MapData`, `MapTypes`,
  `BoundsNode`, `TextureInfo`) dan `MloArchetype/MloRoom/MloPortal/
  MloEntity`. Archetype MLO XML asli masih UNVERIFIED (fixture saja).
- `convert14/` + `convert16/`: IR, konversi geometri/material/
  collision, ekspor DFF/TXD/COL (collision COL3 tertanam, terbukti
  in-game 0.3.DL untuk kubus Phase 14 dan interior sintetis
  Phase 16), manifest + filterscript Pawn. Biner masuk sebagai
  `ParsedResource::Undecoded` → IR kosong jujur
  (`binary_resource_undecoded`), tidak ada model karangan.
- `convert14/texture.rs`: decode DDS sidecar BC1/BC2/BC3
  (DXT1/3/5) + A8R8G8B8; BC7/ATI/BC4/BC5 = Unsupported.
- `rpf.rs`: TOC RPF7 terbaca; RPF terenkripsi retail (AES/NG)
  UNSUPPORTED, tidak ada kunci, tidak dikarang.

Jadi celahnya satu lapis: **struktur dalam segmen RSC7 belum
terdekode**. Semua di hilir (IR, converter, exporter, UI preview,
paket in-game) sudah ada dan tidak perlu ditulis ulang.

## 2. Celah per format

| Format | Sudah terbaca | Belum terdekode (penghalang konversi) |
|---|---|---|
| YDR drawable | kontainer, versi, name-string | hierarki drawable→shader group→model per LOD→geometry; vertex declaration (atribut, stride, tipe komponen), vertex/index buffer di segmen graphics; material/shader parameter (nama tekstur, vektor); bounds tertanam; flag skin/bone |
| YTYP map types | kontainer, string Room1–5 | array archetype (`CBaseArchetypeDef`/`CMloArchetypeDef`): nama/hash, txd/ydr/ybn dictionary, bb/bs; rooms (bb, blend, timecycle, portalCount, attachedObjects), portals (roomFrom/roomTo, 4 corners, attachedObjects), entities + extension door, entitySets, timecycleModifiers |
| YBN bounds | kontainer | pohon `phBound` (composite/geometry/BVH/box/sphere/capsule/cylinder): vertex, polygon (triangle/box/sphere/capsule/cylinder), material index, room id |
| YTD texture dict | kontainer (bengkel ter-inflate 34.668.544 B), nama tekstur | tabel tekstur: nama/hash, lebar/tinggi, mip, format piksel (BC1/2/3/7, A8R8G8B8, format lain), offset data piksel di segmen graphics |
| YMAP map data | kontainer, name-string | `CMapData`: entities (`CEntityDef`, `CMloInstanceDef`: archetype, posisi, quaternion, skala, guid, parentIndex, lodDist, numExitPortals, defaultEntitySets), extents, extension |
| YMF manifest | PSIN teridentifikasi | isi PSIN tidak diparse (HEADER_ONLY) — tidak menghalangi konversi MLO |
| RPF arsip | TOC + ekstrak entri tak terenkripsi | enkripsi AES/NG tetap UNSUPPORTED (di luar proposal ini) |

## 3. Struktur RSC7: diketahui vs belum terbukti

Diketahui/terbukti dari sampel kita:

- Header 16 byte + DEFLATE; hasil inflate = gabungan segmen
  system + graphics, ukuran kelipatan 8 KiB, total persis.
- Versi per format teramati: YDR/YDD 165 (dan 159 gen9 pada aset
  tes), YFT 162/171, YTD 13, YBN 43, YMAP/YTYP 2.
- Nama archetype/tekstur/room tersimpan sebagai string ASCII polos
  di payload (terbukti bengkel + ls_hills_house).

Belum terbukti di kode kita (hipotesis komunitas RAGE yang harus
dibuktikan terhadap sampel, bukan diasumsikan):

- Encoding jumlah/ukuran halaman di system/graphics flags →
  batas persis segmen system vs graphics. Ini kunci pertama:
  tanpa split, offset pointer tidak bisa diterjemahkan.
- Skema pointer virtual resource (penanda segmen + offset di
  dalam segmen) untuk array/struktur bersarang (atArray/atMap
  style: pointer + count + capacity).
- Layout struct per format/versi (offset field, padding, urutan
  vtable/field), enum format tekstur dan tipe vertex component.
- Nama yang hanya tersimpan sebagai hash joaat (Jenkins
  one-at-a-time, lowercase) tanpa string: perlu tabel nama dari
  string yang ada + dictionary nama dikenal; hash tak terpecahkan
  dilaporkan apa adanya, tidak ditebak.

## 4. Rencana bertahap

Prinsip: tiap tahap menghasilkan parser yang mengisi struct model
yang **sudah ada** (`model.rs`, `mlo.rs`), sehingga convert14/16,
preview, dan exporter tidak berubah. Status format hanya naik
bila lolos validasi ground-truth (bagian 5).

### Tahap 0 — Probe segmen & pointer (fondasi)
- Buktikan encoding flags→ukuran segmen system/graphics terhadap
  korpus: 110 RSC7 lama + 34 bengkel + sampel Sollumz; split harus
  menjumlah persis ke ukuran inflate di semua file, atau tahap ini
  berhenti jujur.
- Buktikan skema pointer virtual dan struktur array (pointer/
  count/capacity) dari struktur paling sederhana (mis. tabel
  tekstur YTD / daftar archetype YTYP).
- Modul baru `gta5/rsc7.rs` (reader segmen: baca u32/f32/vec3/quat
  ter-bounds-check, terjemah pointer, baca string/hash), caps
  hostile-input mengikuti `limits` yang ada, diagnostic per
  struktur tak dikenal — tidak panik, tidak mengarang.

### Tahap 1 — YTD dulu (piksel tanpa XML/DDS sidecar)
Alasan duluan: struktur paling datar, hasil langsung terasa
(tekstur bengkel 13,5 MB bisa dipakai), dan memvalidasi segmen
graphics + tabel hash/nama.
- Parse tabel tekstur: nama/hash, dimensi, mip, format, offset.
- Piksel level-0 → `IrTexture` lewat decoder yang ada untuk
  BC1/2/3 + A8R8G8B8; format lain (termasuk BC7) tetap
  Unsupported per tekstur sampai decoder-nya ada (tahap opsional
  terpisah: decoder BC7 murni Rust, tanpa dependensi baru).
- Nama tekstur dicocokkan ke referensi material YDR (tahap 2).

### Tahap 2 — YDR geometri + material
- Drawable → shader group (material: nama shader, parameter
  tekstur/vektor) → model LOD High/Med/Low/Vlow → geometry
  (vertex declaration, vertex buffer, index buffer).
- Atribut yang dipetakan ke `model::Geometry`: posisi, normal,
  colour0, texcoord0 (+texcoord lain dicatat diagnostic bila
  belum dipakai IR); tipe komponen (float, half, ubyte ternormalisasi
  dll.) didekode sesuai deklarasi, bukan ditebak stride-nya.
- Bounds tertanam + flag skin/bone; drawable berskin dilaporkan
  PARTIAL (skin preview memang belum ada), tidak dipaksa statis
  tanpa catatan.
- Hasil: preview GTA V Browser menampilkan biner, konversi
  Phase 14 jalan dari `.ydr` langsung.

### Tahap 3 — YBN collision
- Pohon phBound rekursif ter-bounds-check → `BoundsNode` yang
  sama dengan jalur XML (composite/geometry/BVH/primitif,
  polygon, material index, room id).
- Konversi collision Phase 14/16 tidak berubah (capsule/cylinder
  → rantai sphere APPROXIMATED, cap COL tetap BLOCKED di atasnya).

### Tahap 4 — YTYP archetype MLO (inti interior)
- Array archetype; untuk `CMloArchetypeDef`: rooms, portals,
  entities (+extension door), entitySets, timecycleModifiers →
  struct `mlo.rs` yang sama persis dengan parser XML.
- Keanggotaan room/portal **hanya** dari attachedObjects sumber,
  sama seperti aturan Phase 15; tidak ditebak dari posisi/nama.
- Ini tahap yang membuka bengkel: Room1–5 + portal + entity dari
  `int_noyagarage_main.ytyp` biner, tanpa XML.

### Tahap 5 — YMAP instance/penempatan
- `CMapData` entities termasuk `CMloInstanceDef` (posisi,
  quaternion, skala, guid, numExitPortals, defaultEntitySets)
  → `MapData`/`MloInstance` yang ada.
- Dependency graph (`graph.rs`) menerima referensi dari biner
  (hash dicocokkan ke nama file/string yang dikenal).

### Tahap 6 — Integrasi & pelepasan CodeWalker dari alur
- `parse_cwxml`/deep-parse memilih jalur biner bila magic RSC7,
  XML tetap didukung (tidak dihapus).
- `scripts/convert-bengkel-mlo.mjs`: prasyarat XML dicabut;
  BLOCKED hanya bila format/versi benar-benar tak terdekode.
- GTA V Browser preview + panel konversi interior bekerja dari
  folder biner apa adanya; paket in-game DL seperti Phase 16.
- Dokumentasi status per format diperbarui dari bukti, bukan janji.

## 5. Validasi ground-truth (wajib, bukan opsional)

CodeWalker berubah peran: dari prasyarat menjadi **alat verifikasi
sekali jalan**. Untuk file yang sama, hasil decoder biner
dibandingkan dengan ekspor XML CodeWalker/Sollumz:

- Korpus: bengkel_free2 (16 YDR, 11 YMAP, 5 YBN, 1 YTD, 1 YTYP),
  ls_hills_house (23 YDR, 19 YMAP, 6 YTD, 1 YTYP, 1 YBN), aset tes
  Sollumz/szio, manz01 (YDD/YTD) untuk jalur dictionary.
- Bent mengekspor XML korpus itu **sekali** di Windows; XML disimpan
  sebagai fixture validasi (bukan input produksi).
- Diff otomatis per format: jumlah entity/room/portal/geometry,
  posisi/quaternion/skala (toleransi float eksplisit), vertex count
  + bbox + sampel posisi vertex, index count, nama material/tekstur,
  dimensi/format tekstur + hash piksel level-0 terdekode, polygon
  collision + material index.
- Script validasi Windows satu perintah seperti pola selama ini
  (exit 0/1/2, evidence JSON), plus regression test Rust dari
  fixture kecil; sumber read-only, SHA-256 sebelum/sesudah.
- Uji akhir tetap in-game: hasil konversi bengkel dipasang ke
  server 0.3.DL lokal (bukan produksi), cek geometri/tekstur/
  collision + screenshot Bent — sama seperti bukti Phase 14/16.

## 6. Risiko & yang tetap tidak didukung

- **RPF terenkripsi retail (AES/NG): tetap UNSUPPORTED.** Proposal
  ini untuk resource lepas/folder stream (kasus MLO FiveM seperti
  bengkel), bukan membongkar arsip game retail.
- Variasi versi gen8/gen9 (mis. YDR 165 vs 159): layout bisa beda;
  versi tak terbukti = diagnostic + status tidak naik, bukan
  diparse paksa dengan layout versi lain.
- Variasi shader/parameter material sangat luas; yang dipetakan
  hanya yang IR kenal (tekstur diffuse/normal/specular, vektor
  umum), sisanya dicatat per material seperti tabel mapping
  Phase 14 sekarang.
- Vertex format beragam (half-float, kompresi normal/tangent,
  texcoord multi-channel, skinning weights): tiap tipe komponen
  harus terbukti dari sampel; yang belum = geometry PARTIAL.
- LOD: konversi memilih LOD tertinggi yang terdekode dan
  melaporkannya; LOD rendah tidak dicampur diam-diam.
- Skinned/fragment (YDD ped, YFT): di luar cakupan MLO; status
  tidak diklaim naik oleh proposal ini.
- Nama hash-only tak terpecahkan: entity/material tetap bisa
  dikonversi dengan label hash, dependensi yang hilang dilaporkan
  unresolved seperti sekarang — tidak ditebak namanya.
- Ukuran: YTD bengkel ter-inflate 34,7 MB; caps memori dan
  streaming per tekstur/geometry harus dijaga agar tidak memuat
  salinan berlebih.

## 7. Estimasi usaha per tahap

Estimasi sesi kerja terfokus (implementasi + test headless),
belum termasuk waktu validasi Windows/in-game Bent:

| Tahap | Estimasi | Catatan |
|---|---|---|
| 0 Probe segmen/pointer | 1–2 sesi | risiko tertinggi; bila flags tak terbukti, semua tahap bergeser |
| 1 YTD | 1 sesi | +1 sesi opsional decoder BC7 |
| 2 YDR | 2–3 sesi | vertex declaration + shader parameter paling bervariasi |
| 3 YBN | 1 sesi | pohon bounds rekursif, model sudah ada |
| 4 YTYP MLO | 1–2 sesi | struktur array bersarang paling dalam |
| 5 YMAP | 1 sesi | mirip YTYP, entity + instance |
| 6 Integrasi + script + docs | 1 sesi | termasuk cabut prasyarat XML |
| Validasi ground-truth + in-game | 1–2 sesi | bergantung ekspor XML sekali jalan dari Bent |

Total kasar **9–13 sesi**. Urutan bisa berhenti di tengah dengan
nilai nyata: selesai Tahap 1–2 saja sudah membuat `.ydr`+`.ytd`
biner bisa di-preview dan dikonversi; MLO utuh butuh s.d. Tahap 5.

## 8. Kriteria penerimaan (naik status per format)

Status mengikuti kosakata yang ada
(FULLY/PARTIALLY_SUPPORTED, HEADER_ONLY, UNSUPPORTED, UNVERIFIED)
dan hanya naik dari bukti:

- **YTD** naik bila: semua tekstur korpus terdaftar (nama/hash,
  dimensi, format cocok XML), piksel level-0 BC1/2/3/A8R8G8B8
  hash-nya cocok DDS ekspor; format lain eksplisit Unsupported.
- **YDR** naik bila: jumlah model/geometry/vertex/index per LOD
  dan bbox cocok XML di korpus; material→tekstur terhubung;
  preview biner tampil; konversi DFF/TXD round-trip lulus.
- **YBN** naik bila: pohon bounds, vertex/polygon/material cocok
  XML; COL hasil konversi round-trip + collision in-game terbukti.
- **YTYP MLO** naik bila: rooms/portals/entities/attachedObjects
  bengkel cocok XML ekspor (termasuk Room1–5 dan relasinya dari
  data, bukan string), validasi Phase 15 tanpa error struktural.
- **YMAP** naik bila: entities/instance MLO (posisi, quaternion,
  skala, guid) cocok XML korpus.
- **FULLY_SUPPORTED** per format hanya bila seluruh korpus lolos
  diff + tidak ada diagnostic struktur tak dikenal pada korpus;
  selain itu tetap PARTIALLY_SUPPORTED dengan daftar celah.
- **Selesai keseluruhan** hanya bila: `convert:bengkel-mlo` dari
  folder biner murni menghasilkan paket in-game, Bent memasangnya
  di server DL lokal dan membuktikan geometri/tekstur/collision
  in-game — tanpa CodeWalker di alur produksi.
