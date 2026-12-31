# RSC7 Binary Format Notes — Fakta vs Hipotesis (Phase 18 Stage 1)

Sumber bukti tunggal stage ini: korpus nyata
`validation/phase17/bengkel_free2/source/bengkel_free2/stream/`
(34 RSC7 + 1 PSIN, read-only). Semua klaim "FAKTA" di bawah bisa
direproduksi dengan `python3 validation/phase18/probe_rsc7.py`
(exit 0 = semua cek lulus). Yang belum terbukti ditandai HIPOTESIS
dan tidak dipakai parser untuk mengarang data.

## 1. Kontainer (FAKTA, sudah dikenal sejak Phase 13/17)

- Header 16 byte: magic `RSC7`, `version` u32 LE, `system_flags` u32
  LE, `graphics_flags` u32 LE; sisanya raw DEFLATE.
- Versi teramati: YDR 165, YBN 43, YMAP/YTYP 2, YTD 13. YMF = `PSIN`.
- Inflate persis 34/34; hasil inflate = segmen system diikuti segmen
  graphics (dibuktikan §2 + §3).

## 2. Flags → ukuran segmen (FAKTA, baru terbukti stage ini)

Untuk satu kata flags `f`:

```
low   = f & 0xF
units = 16*((f>>4)&1) + 8*((f>>5)&3) + 4*((f>>7)&0xF)
      + 2*((f>>11)&0x3F) + ((f>>17)&0x7F)
rev4  = bit-reverse 4-bit dari ((f>>24)&0xF)
size  = (512 << low) * (16*units + rev4)
```

- **Bukti: `size(system_flags) + size(graphics_flags)` sama persis
  dengan ukuran inflate pada 34/34 file** (16 YDR, 11 YMAP, 5 YBN,
  1 YTD, 1 YTYP). Contoh ekstrem: YTD sys 65.536 + gfx 34.603.008 =
  34.668.544; `bg_lampfront.ydr` sys 36.864 + gfx 65.536 = 102.400
  (jadi ukuran segmen **bukan** selalu kelipatan 8 KiB — klaim lama
  "page-multiple 8192" hanya benar untuk total kebanyakan file).
- Bit 28–31 tidak mempengaruhi ukuran (nilainya bervariasi per
  format/segmen: mis. YDR sys `0xa.......`, gfx `0x5.......`; YBN
  `0x2.......`/`0xb.......`; YMAP gfx `0x20000000`; YTD gfx
  `0xd.......`) dan formula tetap eksak tanpa bit itu.
  **HIPOTESIS:** bit 28–31 adalah penanda lain (jenis segmen/generasi
  resource); maknanya belum dibuktikan dan parser mengabaikannya
  untuk ukuran.
- **HIPOTESIS (interpretasi paging):** field-field hitungan halaman
  berukuran `(512<<low) * {1,16,32,64,128,256}` byte dengan jumlah
  berturut-turut `rev4`, `f[17..23]`, `f[11..16]`, `f[7..10]`,
  `f[5..6]`, `f[4]`. Urutan bit terbalik pada field 4-bit teratas
  teramati apa adanya dari data; alasan encoding-nya belum dibuktikan.
  Parser memakai formula aritmetikanya saja, bukan interpretasinya.

## 3. Pointer virtual (FAKTA pada struktur yang terdekode)

- Pointer disimpan sebagai u32 di slot 8 byte (u32 tinggi = 0 pada
  semua slot pointer yang terverifikasi di YTD/YMAP/YTYP root).
- Nibble teratas = segmen: `0x5.......` = system, `0x6.......` =
  graphics; 28 bit bawah = offset byte di dalam segmen itu.
- **Bukti terstruktur (bukan scan buta):** di YTD, kedua pointer root,
  271 pointer tekstur, dan 271 pointer nama semuanya `0x5` dan
  in-bounds system (65.536 B); 271 pointer data piksel semuanya `0x6`
  dan `offset + level0_bytes <= 34.603.008`. Root YMAP/YTYP juga
  menunjuk `0x50000070` dsb. di dalam system segment-nya.
- Scan buta seluruh system segment menghasilkan banyak false positive
  (data float geometri di system segment YDR/YBN menyerupai pointer),
  jadi pointer hanya dipercaya pada posisi field yang layout-nya
  terbukti — parser tidak menebak pointer dari pola byte.
- **HIPOTESIS:** skema yang sama berlaku untuk YDR/YBN/YTYP/YMAP
  (konsisten dengan root-root di atas, belum dibuktikan per-struct;
  itu pekerjaan stage berikutnya).

## 4. Array gaya atArray (FAKTA pada YTD root)

Layout 16 byte: `ptr u32 (+0), pad u32 (+4), count u16 (+8),
capacity u16 (+10), pad (+12..15)`. Di YTD root:

| Offset root | Isi terbukti |
|---|---|
| `+0x00` | u32 `0x650890b2`, `+0x08` ptr system `0x50000d00`, `+0x18` = 1 — makna belum dibuktikan (HIPOTESIS: header pgDictionary) |
| `+0x20` | array hash: ptr `0x500008c0`, count=capacity=271 |
| `+0x30` | array pointer tekstur: ptr `0x50000040`, count=capacity=271 |

- Hash terurut naik; `hash[i] == joaat(lowercase(name[i]))` untuk
  271/271 (Jenkins one-at-a-time). Nama unik case-insensitive 271/271.
- Elemen array pointer berjarak 8 byte (u32 pointer + u32 nol).

## 5. Struct tekstur YTD (FAKTA, 271/271 konsisten)

Struct 0x90 byte; pointer-nya menunjuk array padat (selisih antar
struct terurut = 144 pada 268/270 pasangan).

| Offset | Field terbukti |
|---|---|
| `+0x00` | u32 konstan `0xb6f0ee97` pada 271/271 (makna: HIPOTESIS vtable/hash tipe) |
| `+0x28` | ptr system ke nama ASCII NUL-terminated |
| `+0x30` | u32 konstan `0x00800001` pada 271/271 (makna belum dibuktikan) |
| `+0x40` | u32 bervariasi, byte0=1, byte3=0x20 pada 271/271 (makna belum dibuktikan; tidak dipakai) |
| `+0x50` | u16 width, u16 height |
| `+0x54` | u16 depth (=1 pada 271/271), u16 stride |
| `+0x58` | format u32: FourCC `DXT1` (201), `DXT5` (63), atau enum `0x15` (7) |
| `+0x5D` | u8 mip levels (1,4,5,6,7,8,9 teramati) |
| `+0x70` | ptr graphics ke data piksel level 0 |

- `0x15` = D3DFMT_A8R8G8B8 (konstanta yang sama sudah dipakai
  `assets::txd::D3DFMT_A8R8G8B8`); 7 tekstur `_pal` 256×4/256×16.
- Stride terbukti = width × byte-per-texel ekuivalen: DXT1 `w/2`,
  DXT5 `w`, A8R8G8B8 `4w`, pada 271/271. Level-0 bytes =
  `stride * height`, sama dengan rumus blok BC
  `ceil(w/4)*ceil(h/4)*{8,16}` pada korpus ini (semua dimensi BC
  kelipatan 4 — jadi kedua rumus belum bisa dibedakan dari korpus;
  parser memakai rumus blok dan memberi diagnostic bila
  `stride*height` tidak sama).
- Alokasi piksel di graphics segment berjarak kelipatan 4096 dan
  memuat seluruh mip chain; sisa padding per tekstur tidak
  terstruktur terbukti (gap slot−total mip bervariasi), jadi parser
  hanya mengklaim referensi level 0, bukan layout mip di graphics.
- **BC7 tidak ada di korpus ini.** Format tak dikenal (termasuk
  FourCC berawalan `BC7`) = diagnostic unsupported per tekstur,
  piksel tidak dikarang. DXT3 juga tidak ada di korpus; labelnya
  hanya dikenali sebagai FourCC literal bila muncul, decode-nya
  memakai decoder BC2 yang sudah terbukti di jalur DDS.

## 6. Yang belum terbukti (jangan diklaim)

- Layout struct YDR (drawable/shader/model/geometry), YBN (phBound),
  YTYP (archetype/room/portal/entity), YMAP (entity/instance):
  belum didekode stage ini; statusnya tetap seperti Phase 17.
- Makna bit 28–31 flags, field root YTD `+0x00/+0x08/+0x18`, field
  tekstur `+0x30/+0x40`, dan konstanta `0xb6f0ee97`.
- Orientasi/urutan baris piksel hasil decode belum dibandingkan
  dengan ground-truth XML/DDS ekspor CodeWalker (validasi itu
  direncanakan di proposal Phase 17 §5); decode level 0 memakai
  decoder BC yang sama dengan jalur DDS/TXD yang sudah terbukti.
- Variasi versi lain (gen9, YDR 159 dsb.) belum ada sampelnya di
  korpus stage ini; parser YTD menolak versi selain 13 dengan
  diagnostic, bukan memparse paksa.

## 7. YDR v165 (FAKTA, Phase 18 stage 2)

Bukti: 3 pasangan XML ground-truth (`test_drawable` 8v/12i,
`model_with_simple_bounds` 48v/72i High+Med + bounds Box tertanam,
`model_with_embedded_textures` 24v/36i + dictionary tekstur
tertanam) lalu korpus bengkel 16 YDR (293.866 vertex, 576.402
index) + ls_hills_house 23 YDR (456.941 vertex, 457.089 index).
Reproduksi: `python3 validation/phase18/probe_ydr.py` (exit 0).
Decoder: `src-tauri/src/gta5/ydrbin.rs`. Versi selain 165
(gen9 159) ditolak dengan diagnostic, tidak diparse paksa.

Root drawable 0xD0 byte (system segment): shader-group ptr
`+0x10`, skeleton ptr `+0x18`, sphere centre/radius vec4 `+0x20`,
box min `+0x30`, box max `+0x40`, array model LOD
High/Med/Low/Vlow ptr `+0x50..+0x68`, jarak LOD 4×f32 `+0x70`,
nama ptr `+0xA8`, array lights `+0xB0`, bounds tertanam ptr
`+0xC8`. Word `+0x90` dan field flags `+0x80` belum diklaim
maknanya. Catatan fixture: radius sphere biner `test_drawable`
1,732 sedangkan XML menulis 2 — biner yang dilaporkan apa adanya.

Shader group: dictionary tekstur tertanam ptr `+0x08` (layout
sama persis root YTD §4–5, terbukti pada
`model_with_embedded_textures`: `test_image` 64×64 DXT5 mip 1,
piksel di graphics), array pointer shader `+0x10`. Shader 0x28
byte: array parameter ptr `+0x00`, hash joaat nama `+0x08`,
jumlah parameter u8 `+0x10`, layout hash `+0x14` (u16 offset dari
array parameter ke array hash nama parameter u32, u16 total
alokasi; offset == entri×16 + vektor×16 pada 590/590 shader
korpus), hash joaat file preset `+0x18`. Entri parameter 16 byte:
tipe u8 `+0` (0 tekstur: data ptr ke struct tekstur, nama di
struct`+0x28`; 1 vektor: data ptr ke vec4), data ptr `+0x08`.
Nama shader/parameter hanya ada sebagai hash joaat di biner;
nama yang terbukti dari XML ground-truth (`default`, `emissive`,
`DiffuseSampler`, dst.) dikenali, sisanya dilaporkan
`hash_xxxxxxxx`. Render bucket belum terbukti field-nya
(kata `+0x20/+0x24` disimpan mentah di detailed result).
Parameter tekstur berpointer null ada di korpus nyata
(`int_noyagarage_room3`) → diagnostic, bukan dikarang.

Model 0x30 byte: array pointer geometry `+0x08`, ptr box-min
vec4 `+0x18` (box-max vec4 sesudahnya), render mask u8 `+0x2C`,
jumlah geometry u8 `+0x2E` (sama dengan count array pada 60/60
model korpus). Geometry 0x80 byte: vertex-buffer ptr `+0x18`,
index-buffer ptr `+0x38`, jumlah index u32 `+0x58`, jumlah
segitiga u32 `+0x5C`, jumlah vertex u16 `+0x60`, stride u32
`+0x70`, ptr data vertex `+0x78`. **Tidak ada field shader-index
tersimpan** di struct yang terbukti (semua kata lain nol pada
fixture + 566 geometry korpus): asosiasi shader = urutan
geometry di dalam model, dilaporkan lewat diagnostic
`ydr_shader_index_implicit`.

Vertex buffer: stride u32 `+0x08`, jumlah vertex u32 `+0x18`,
ptr data `+0x20` (== geometry`+0x78` pada 566/566; ptr duplikat
`+0x10` kadang null), ptr deklarasi `+0x30`. Deklarasi: flags
atribut u32 `+0x00` (bit = indeks atribut: Position 0,
BlendWeights 1, BlendIndices 2, Normal 3, Colour0 4, Colour1 5,
TexCoord0–7 = 6–13, Tangent 14), stride u8 `+0x04`, jumlah
atribut u8 `+0x07`, nibble tipe u64 `+0x08` (nibble per indeks
atribut; tipe terbukti 5=float2/8B, 6=float3/12B, 7=float4/16B,
9=ubyte4/4B). Deklarasi korpus hanya 4 varian (stride 36/52/64/20)
dan jumlah ukuran atribut == stride pada semuanya. Tipe tak
dikenal → geometry unsupported + diagnostic, vertex tidak
dikarang. Index buffer: count u32 `+0x08`, ptr data `+0x10`,
index u16; semua index korpus di dalam rentang vertex.

Bounds tertanam: tipe u32 `+0x10` (3=Box terbukti field-per-field
terhadap XML: radius `+0x14`, box max `+0x20`, margin `+0x2C`,
box min `+0x30`, box centre `+0x40`, material u8 `+0x4C`,
sphere centre `+0x50`; 10 = tipe korpus bengkel/ls_hills,
struktur dalamnya belum didekode → referensi + diagnostic
`ydr_bounds_type_undecoded`, collision tidak direkonstruksi).

Belum terbukti di YDR: urutan byte Colour0 (fixture semua putih,
RGBA vs BGRA belum bisa dibedakan — byte dilaporkan urutan
tersimpan), render bucket, bone index, makna root `+0x80/+0x90`,
bounds tipe selain Box, dan normal `test_drawable`: binernya
sendiri menyimpan sampah di Normal x/y 4 vertex pertama (wajah
z=−1) sedangkan XML menulis 0,0 — decoder melaporkan isi biner
apa adanya; fixture lain normalnya cocok persis dengan XML.

## YTYP/YMAP v2 — kontainer meta (stage 3, terbukti korpus)

YTYP/YMAP RSC7 **v2** adalah file "meta" self-describing di segmen
sistem (segmen grafis 0 byte pada 32/32 file korpus: bengkel
1 YTYP + 11 YMAP, ls_hills_house 1 YTYP + 19 YMAP). Tidak ada
pasangan XML ground-truth YMAP/YTYP di workspace; bukti stage ini =
tabel struktur/enum di dalam file itu sendiri + konsistensi internal
+ string tertanam (nama room, block descriptor) + cross-check hash
terhadap stem YDR/YTD/YBN. Probe: `probe_ytyp_ymap.py` (PASS).

Header ≥0x50 byte: kata `+0x10` konstan `0x50524430` (byte `0DRP`)
pada 32/32; pointer RSC7 biasa ke tabel structure-info `+0x20`,
enum-info `+0x28` (null bila 0), data-block `+0x30`, tabel nama
opsional `+0x38` (hanya YTYP ls_hills gaya asli; file hasil
CodeWalker membawa hash saja), u16 jumlah struktur + u16 jumlah
enum di `+0x48`, u32 jumlah data block `+0x4C`. Kata header
`+0x00/+0x04/+0x14/+0x1C` dan kata di descriptor `+0x08` (+8)
tidak diinterpretasikan (makna belum terbukti; kata descriptor 1
atau 2, bukan meta pointer root). Root instance = satu-satunya
data block berkey hash struktur root (`CMapData` 512 byte /
`CMapTypes` 80 byte), offset 0.

Hash nama struktur/field/enum = Jenkins one-at-a-time
**case-sensitive** (bukan joaat lowercase): terbukti exact untuk
`CMloArchetypeDef`, `archetypeName`, `scaleXY`, `parentIndex`,
`lodLevel`, dll. Hash nama aset = joaat lowercase biasa, terbukti
terhadap stem YDR/YTD/YBN. Structure-info 0x20 byte (hash nama,
hash kedua belum terbukti, kata tak dikenal 0x100–0x400, ptr
entries `+0x10`, panjang struktur `+0x18`, jumlah entry u16 atas
`+0x1C`); entry 16 byte (hash field, offset, kata tipe: byte
rendah kode tipe, byte kedua belum terbukti, u16 atas reference
key; hash referensi). Field array didahului pseudo-entry hash
`0x100` yang mendeskripsikan tipe elemen; reference key array =
indeks pseudo-entry. Enum-info 0x18 byte, nilai `(hash, i32)`;
terbukti `LODTYPES_DEPTH_HD..SLOD4` (0–6, ORPHANHD=5),
`PRI_REQUIRED..PRI_OPTIONAL_LOW` (0–3),
`ASSET_TYPE_UNINITIALIZED..ASSETLESS` (0–4).

Data block 16 byte: key (hash struktur, atau kode tipe primitif),
panjang byte, ptr data. Meta pointer slot 8 byte (u32 atas nol):
`nilai = (offset_byte << 12) | (indeks_block + 1)`, 0 = null.
Field array/string 16 byte: meta pointer, u16 count, u16 capacity.
String tipe 68 menunjuk block tipe 16, count = panjang byte tanpa
NUL. Array pointer di block tipe 7; array struktur di block berkey
hash struktur; array primitif berkey kode tipe (16 char, 17 u8,
20 i32, 21 u32, 33 f32, 51 Vector3 slot 16 byte, 74 hash).
Kode tipe terbukti: 5 struktur inline, 7 pointer, 16 i8, 17 u8,
18 i16, 19 u16, 20 i32, 21 u32, 33 f32, 51 Vector3, 52 Vector4,
68 string, 74 hash, 82 array, 98 enum; 80 (array inline tetap,
hanya `CLightAttrDef`) dan 89 (byte array `OccludeModel.verts`)
dihitung, tidak didekode.

Hasil korpus: bengkel `int_noyagarage_main.ytyp` 12 archetype
(1 MLO `noyagarage` + 11 base); interior MLO **6 room**
(`limbo`, `Room1`–`Room5` dari string tertanam), **9 portal**,
**12 entity**, portalCount room 5/6/3/2/1/1 cocok persis dengan
referensi portal, `attachedObjects` room+portal menutup entity
0–11 tepat sekali, semua hash archetype entity ter-resolve ke
stem YDR bengkel. Entity pintu (portal-attached, archetype
`bg_door*`) **tidak** membawa `CExtensionDefDoor` di file ini —
sifat locked/breakable/limit tidak diklaim. ls_hills
`ls_hills_house.ytyp` 25 archetype base, **tanpa MLO**; tabel
nama tertanam 29 string, 25/25 nama archetype ter-resolve
(23 stem YDR + `apa_mp_h_01_living_fire` + `0x1`).
YMAP total 30 file, **1.686 entity** (bengkel 885, ls_hills 801),
**1 `CMloInstanceDef`** (`noyagarage.ymap`, archetype
`noyagarage`, pos ≈ (364.091, −1105.720, 28.464), rotasi identitas,
scale 1/1, flags 32, lodLevel tersimpan 5 ORPHANHD,
`numExitPortals` tersimpan **0** — dilaporkan apa adanya, semantik
belum terbukti). Semua transform finite, quaternion unit.
Extension entity korpus hanya `CExtensionDefLightEffect`
(12 + 16 di dua map hei bengkel); tidak ada door extension.
Array lain dihitung + bounds-check: box occluder 28 + occlude
model 10 (`hei_dt1_occl_05`), car generator 60, physics
dictionary hash, LODLightsSOA 1.316/1.320 per array,
DistantLODLightsSOA 1.316/1.320 (numStreetLights 380, kategori 1).

Belum terbukti stage 3: makna kata header/descriptor di atas,
hash kedua structure-info, byte kedua kata tipe, nama tipe enum,
beberapa nama struktur container (instanced/LOD lights),
layout `CExtensionDefDoor` (skema saja, nol contoh korpus),
entitySets/timecycleModifiers/`CTimeArchetypeDef` (nol contoh
non-nol korpus), isi occlude verts/car generator/light attr/
grass-prop instance, skala kuantisasi box occluder i16, semantik
`numExitPortals` dan target `parentIndex` (bukan indeks lokal:
teramati sampai 600 pada 276 entity, plus self-reference), dan nama archetype eksternal/base-game yang
tidak ada di library (tetap hash). Membership room/portal hanya
dari `attachedObjects` sumber, tidak pernah ditebak dari posisi.
