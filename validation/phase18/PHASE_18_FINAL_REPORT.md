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

## Update _v9 (2027-01-02, neon eksterior + washed-out + tembok tak terlihat)

Bukti video _v8 Bent: eksterior tampil bidang raksasa
oranye/kuning/pink menyala, interior masih washed-out di
beberapa permukaan; chatlog bersih, 69 model diterima.
Tambahan laporan Bent: "ada beberapa tembok tak terlihat di
dalam bengkel nya". `model_version "9"`.

### Diagnosis warna menyala (terbukti statistik, bukan dugaan)

Colour0 eksterior adalah **blend mask layer terrain/kota**,
bukan AO dan bukan tint: `dt1_rd1_r1_37` 98,0% vertex
saturated mean RGB (249,134,2), `dt1_25_build` 79,6% mean
(141,42,150), `dt1_25_build_ns` 98,7%, `dt1_25_build_gluea`
72,8%; packed-AO ~0%. Klasifikasi _v8 per-part gagal
mengenali mode ini sehingga mask ditulis verbatim sebagai
prelit SA = bidang neon. `matMaterialColorScale` eksterior
putih/None — bukan penyebab. Bug kedua: material diffuse
absen-sumber dengan base_color putih tetap putih (abu hanya
bila base_color None) dan tanpa flag modulate SA mengabaikan
warna material.

### Perbaikan warna

- **Mode Colour0 per-submesh** di `write_dff`: packed AO
  (interior) -> kurva grayscale; blend mask (mayoritas
  saturated dua channel aktif: max-min > 80 dan channel
  tengah >= 64) -> prelit netral 104; selain itu verbatim
  dengan guard per-vertex (vertex packed/blend di submesh
  verbatim tetap dikurva/dinetralkan — gluea 82% vertex
  verbatim). RGB murni (putih/merah/hijau/biru) tetap utuh.
  Vertex mode eksterior: build 26.780 blend + 406 packed +
  11.472 verbatim-terguard; jalan 2.046 blend + 478 verbatim.
- **Diffuse absen-sumber / tanpa diffuse**: selalu abu
  netral **128** apa pun base_color-nya, flag modulate
  dipasang agar SA benar-benar menerapkan abu itu.
- **Kalibrasi washed-out**: kurva `128*sqrt(G/51)` lantai 48
  cap 200 -> **`104*sqrt(G/51)` lantai 40 cap 168** (netral
  104); emissive prelit 230 -> 200. Alasan: netral 180 (_v7)
  dan 128 (_v8) sama-sama clip putih di video Bent; shell
  mean G=86 memberi prelit 166 pada netral 128 di atas
  albedo wall_white mean 194 + lighting siang SA.

### Penempatan eksterior: data benar, origin digeser

Transform relatif MLO benar seperti FiveM: bangunan dt1
(bounds rel x -50..23, y -14..34, z 0..36) memang
mengelilingi interior, jalan di depan/samping (rel
x -127..-6, y -38..0). Yang salah adalah origin uji di apron
LSIA yang ditelan paket kota itu. Harness _v9 menggeser
**seluruh paket** ke origin (0,-2700,13.5) — laut kosong
selatan LS; relasi interior-eksterior tidak diubah,
teleport `/bengkel` ke (0,-2708,15).

### Collision struktural saja (tembok tak terlihat)

Collision turunan _v7/_v8 dari semua segitiga kelas solid
termasuk kaca, lampu gantung, kabel, prop kecil — menutup
jalur tanpa visual. _v9 (`collision_triangle_verdict`):
segitiga collide hanya bila **struktural** — material
opaque (bukan alpha/decal/cutout/kaca/emissive), bukan
underside plafon (normal z < -0,5), dan cukup besar
(area >= 0,25 m2, atau >= 0,05 m2 dalam submesh span
>= 4 m). Shell tetap collision YBN asli. Hasil interior:
6.642 segitiga struktural dipertahankan dari 159.356;
dibuang antara lain kaca 914, emissive 2.248, plafon dan
prop kecil sisanya. Pintu (bg_door*) kini tanpa collision
(0 segitiga struktural) — bisa dilewati sampai ada script
pintu, tidak lagi menutup portal. Room4 hanya 4 segitiga
struktural (lantainya dari YBN shell). Analisis portal
(harness `colstat`/`portal`): di bbox 9 portal, segitiga
yang dibuang 6–138 per portal (itu yang dulu jadi tembok
tak terlihat); yang dipertahankan di bukaan 5–25 per
portal adalah rangka/lintel struktural terlihat, bukan
kaca/prop — bukti tuntasnya tetap uji jalan Bent.

### Regenerasi _v9

69 model _v9, 147 file written, 86 MB, 72 objek terpasang,
round-trip OK, **312/312 referensi tekstur DFF ada raster
di TXD pasangan**, missing-pixel diagnostics 69 (47 nama
absen-sumber, kini abu 128). Test: convert14+16 47 passed
(Linux stub, +1 regression blend-mask/grey-modulate),
harness E2E 1 passed, test:convert-bengkel 26 checks
LULUS. In-game BELUM diuji — menunggu Bent: eksterior abu/
bertekstur bukan neon, interior tidak washed-out, jalan
antar-room tanpa tembok tak terlihat, 69 model diterima.

## _v10 (2027-01-02): prelit grayscale total, kaca netral, collision lantai saja

Bukti _v9 Bent: chatlog bersih 69 model; screenshot area
lift/booth/tangga-kardus = tembok tak terlihat di
depan/bawah/sekitar; tiang lift/rangka X/booth/rak putih
menyala, hoist hijau neon, kaca pintu pink, jalan eksterior
merah-oranye, interior krem washed-out.

### Diagnosis terbukti dari file _v9

Material bukan penyebab: 338 material hanya putih (bertekstur)
atau abu 128 (tanpa diffuse). Penyebabnya prelit **verbatim**
yang lolos guard _v9 — dari 295.692 vertex: 12.385 saturated,
2.107 putih 255, 475 near-white. Nilai persisnya: hoist
(0,235,0), biru (0,0,255) 1.715 vertex, jalan (255,50,0),
bangunan (50,0,0), tiang lift (216,216,255), putih 255 di
room2/room3/shell. Colour0 GTA V adalah data packed
per-shader, bukan tint SA yang terbukti.

### Perbaikan warna/tekstur (semirip MLO, bukan abu semua)

Warna asli dibawa **diffuse tekstur kualitas penuh** (tidak
di-downscale/dikompresi lossy, tidak di-abu-kan); prelit
hanya AO/shading grayscale terkalibrasi. _v10 per-vertex:
packed AO (G dominan) kurva `104*sqrt(G/51)` lantai 40 cap
168; channel netral ~51 di antara mask ((50,0,0),
(255,50,0)) kurva pada channel itu (~103); saturated/blend
mask -> netral 104; mild/putih/abu -> luminance
`104*lum/160` lantai 36 cap 140 (putih 255 -> 140, tidak
clip). Fill tanpa warna 104. Emissive asli tetap 200.
Kaca: material netral [210,220,225] alpha **128** (bukan
254) — transparan netral walau alpha raster diabaikan
client; decal/cutout tetap 254. Bukti ekspor _v10
(`prelitstat` harness, assert per-vertex): 295.692 vertex
semua grayscale, max 200 (emissive saja, 6.393 vertex),
histogram <=40: 13.503; 41-104: 163.249; 105-140: 63.029;
141-168: 49.518; 169-200: 6.393. Nol putih-255, nol
saturated.

### Collision lantai saja (tembok tak terlihat)

_v9 masih mempertahankan segitiga vertikal struktural besar
(lift/booth/rak) yang menutup jalan. _v10
`collision_triangle_verdict`: collision turunan hanya
segitiga **menghadap atas** (normal z > 0,5: lantai, ramp,
anak tangga; area >= 0,02 m2), opaque bukan
kaca/decal/cutout/emissive/plafon. **Nol segitiga vertikal
turunan di interior** — room1: 1.320 lantai dipertahankan,
41.494 vertikal dibuang; total interior 3.022 lantai.
Dinding perimeter dari YBN shell asli. Part tanpa lantai
(pintu/dinding/prop) mendapat box minimal 2 cm di dasar
part, bukan AABB block. Portal: segitiga dipertahankan di
bukaan turun dari 5-25 menjadi 1-6 per portal (lantai/
lintel horizontal), bukan dinding.

### Audit kelengkapan (penegasan Bent 2027-01-02)

16/16 YDR masuk (12 entity interior dari 10 archetype +
eksterior dt1_25_build/build_ns/build_gluea, jalan
dt1_rd1_r1_37, bg_lampfront x3; dt1_rd1_r1_03 diekspor
tanpa CreateObject karena tidak ada YMAP yang
menempatkannya). 69 model, 72 objek, part <=6.000 vertex,
nama <=24. Tekstur: 312/312 referensi DFF ada raster di
TXD pasangan; diffuse terpakai masuk kualitas penuh.
Yang masih beda dari FiveM, jujur: 877 penempatan YMAP
archetype-nya tidak ada file-nya di resource (prop/bangunan
kota base-game, 412 di antaranya <100 m dari MLO) — tidak
bisa dimasukkan tanpa file modelnya, tidak dikarang; 47
nama diffuse pikselnya absen dari resource (tekstur kota
jalan/trotoar/bangunan) -> abu netral 128; normal/spec/
environment map dan lighting/reflection GTA V tidak ada
padanannya di SA (permukaan polos tetap lebih flat dari
FiveM); 131 dari 271 tekstur YTD tidak terpakai sebagai
diffuse (~70 normal/bump + ~40 spec + albedo LOD/material
tak terpilih).

### Regenerasi _v10

69 model _v10, 147 file, 86 MB, round-trip OK, 312/312
referensi tekstur, missing-pixel 69 diagnostics (47 nama
absen-sumber). Harness E2E 1 passed (Linux stub),
test:convert-bengkel 26 checks LULUS. In-game BELUM diuji
— menunggu Bent: tidak ada putih menyala/neon/pink,
kaca transparan, jalan antar-room/lift/booth/tangga tanpa
tembok tak terlihat, 69 model diterima.

### _v11 — paket perbaikan sekaligus (Bent 2027-01-02)

Audit 338 material/191.606 tris _v10 + geometri/collision.
Pintu dan semua kaca dipertahankan; part tetap kecil.

| Masalah _v10 | Perbaikan _v11 |
|---|---|
| Alpha254 tanpa diffuse 5 mat/1.483 tris + diffuse nyaris opak 2/572 | Alpha254 hanya bila diffuse ada piksel + alpha bermakna; selain itu opak 255 |
| Opak tapi diffuse alpha-mask 11 mat/8.146 tris (tanaman/hedge/shutter) | Fallback statistik diffuse >10% texel alpha<200 -> kelas alpha 254 |
| prop_blank_tv ikut kaca transparan | Glass hanya bila diffuse mean alpha <200; TV opak; kaca pintu/barglass tetap alpha128 |
| Jalan placeholder putih 51 mat/5.115 tris | Diffuse absen selalu untextured berwarna konteks nama (aspal 84, trotoar 168, marka 200, bangunan abu hangat variasi, drainase 60, tanah cokelat) + modulate, alpha255 |
| TXD A8R8G8B8 raster_format 0 tak terverifikasi 42 mat/20.537 tris | FORMAT_8888 0x0500; alpha nyaris-opak (<1% <200, mean>250) dipaksa opak -> DXT1 |
| UV outlier ekstrem 527 tris | \|UV\|>20 di-wrap [0,1); tiling legit utuh |
| Permukaan tipis/kaca/alpha hilang dari belakang | Sisi ganda indeks terbalik untuk kelas alpha/glass + partisi vertikal tipis; decal tidak didobel. Tris 191.606 -> ~206rb |
| Lubang lantai atas shell 2,3 m2 | Collision YBN disuplemen face lantai visual turunan yang belum tertutup (dedup centroid) |
| Collision tembok tak terlihat | Tetap lantai-saja turunan + perimeter YBN shell; portal bersih 0/9 terverifikasi audit; pintu tanpa collision panel (tidak menghalangi) |

Regenerasi: 69 model _v11, 147 file, 66 MB, round-trip OK,
261/261 referensi tekstur DFF ada raster di TXD pasangan
(51 referensi placeholder jalan dihapus, materialnya kini
untextured berwarna), missing-pixel 69 (47 nama absen-sumber,
jujur: gambar kota asli tidak ada di resource, tidak
dikarang), prelit grayscale max 200. 16/16 YDR, part
<=6.000 vertex, nama <=24. In-game BELUM diuji.

## _v12 (2027-01-02, paket besar: flicker + tembus + lantai + tembok)

Bukti _v11 Bent: tekstur interior jauh membaik, tetapi flicker
"nge bling", masih tembus, tembok tak terlihat, jatuh tembus
lantai, 1 file bad checksum dihapus client.

| Masalah _v11 | Perbaikan _v12 |
|---|---|
| 14.053 pasangan segitiga terbalik koplanar persis + 744 duplikat searah (z-fighting) | Sisi ganda hanya sheet terbuka; salinan terbalik offset 8 mm ke belakang + normal dibalik; decal diangkat 8 mm; duplikat dibuang; urutan BinMesh opaque->alpha->glass. Nol pasangan koplanar berlawanan tanpa offset |
| Material alpha salah kelas (spec-mask dikira opacity) + sheet opak terbuka tembus dari belakang | Bukti % texel nyaris-nol: water cooler/light table/decal locker jadi opak 255; alpha254 23->19 material; semua sheet terbuka double-sided offset; raster hanya-opak dipaksa alpha 255; glass pintu/barglass tetap alpha128 |
| Jatuh tembus lantai: verdict membuang lantai kecil (<0,02 m2) + lantai alpha-class | Semua segitiga ke atas nz>0,5 area>=0,002 jadi collision (termasuk tread tangga/strip/alpha); cakupan lantai room1-5 79-94% -> 100%, ground band 99,99% |
| Tembok tak terlihat sisa | Audit: YBN tidak menutup 9 portal (0% terblokir, cut=0); safeguard generik cut_portal_blocking_collision ditambah; derived tetap tanpa dinding vertikal |
| Bad checksum 0x65483856 | CRC32 isi i_n_r3_v11_s21_25.txd (semua DXT1, bukan format baru) = mismatch transfer/cache; manifest kini mencatat fileCrc32 tiap file untuk verifikasi salinan server |

Regenerasi: 124 model _v12 (part ter-emit <=6.000 vertex,
jumlah part naik karena double-sided semua sheet terbuka),
261 file, 80 MB, 127 CreateObject, round-trip OK
(378.992 tris), 288/288 referensi tekstur ada raster di TXD
pasangan, missing-pixel 69 (47 nama kota absen-sumber),
prelit grayscale max 200. 16/16 YDR, nama <=24, pintu/kaca
dipertahankan. Convert tests 52 passed, test:convert-bengkel
26 checks LULUS (Linux stub). In-game BELUM diuji.

## _v13 (2027-01-02, paket besar: flicker antar-submesh + tembus + kelengkapan)

Bukti _v12 Bent: masih flicker ngebling, tembus, tembok tak
terlihat beberapa tempat, minta model/tekstur belum masuk
dimasukkan; 1 bad checksum lagi.

Audit (parse ekspor _v12 + YBN + resource):
- Flicker: dedup _v12 hanya intra-submesh; 11.489 segitiga
  duplikat persis antar-submesh (101 m2) + copy bersama
  rata-rata normal ter-warp di tepi (separasi efektif ~0).
- Tembus: alpha berlipat (glass material 128 x diffuse mean
  80 = efektif ~40); cutout alpha-blend terencerkan mip.
- Tembok tak terlihat: YBN shell TIDAK menutup bukaan —
  95,8% permukaan vertikal didukung visual opaque, 0% kaca,
  partisi kaca justru berlubang di YBN, portal 0% terblokir.
  Jadi YBN tidak dipotong; dugaan sisa = dinding batas room
  yang visualnya flicker/tembus terasa tak terlihat.
- Kelengkapan: 16/16 YDR masuk; YTD 139 terpakai/132 tidak
  (62 bump, 40 spec, 4 env, 5 tint, 21 tak dirujuk shader —
  SA tidak punya slotnya); 877 penempatan YMAP + 47 diffuse
  absen-sumber (base-game GTA V, tidak ada file-nya);
  satu-satunya yang bisa ditambah: terrain blend
  dt1_25_build_ns 428 tris.
- Bad checksum: pola konten BG_poster3 1256x1256 NPOT DXT1
  (file sama gagal di _v11/_v12), bukan ukuran/format kelas.

Perbaikan _v13:
- Dedup global per part (material + posisi terkuantisasi
  0,5 mm) antar-submesh; copy sisi-ganda per-face offset
  12 mm sepanjang normal face persis; decal lift per-face
  12 mm; packing part menghitung vertex ter-emit per-face.
- Glass material alpha 128 -> 224; raster alpha-class
  diskalakan x1,6 (lubang mask tetap lubang).
- Terrain blend: layer warna (im_concrete) jadi diffuse.
- NPOT besar (>1024, poster3) ditulis A8R8G8B8 lossless,
  bukan NPOT DXT1.
- YBN tidak berubah (audit di atas); pintu/kaca dipertahankan.

Regenerasi + validasi: lihat laporan akhir paket (Linux stub,
in-game BELUM diuji).

Regenerasi _v13: 200 model part kecil (<=6.000 vertex
ter-emit, nama <=24), 416 file, 138 MB, 202 CreateObject,
round-trip OK, 342/342 referensi tekstur ada raster di TXD
pasangan, missing-pixel 69 (47 nama kota absen-sumber),
prelit grayscale max 200, 16/16 YDR, pintu/kaca
dipertahankan. Convert tests 55 passed, harness E2E
1 passed, test:convert-bengkel 26 checks LULUS (Linux
stub). In-game BELUM diuji.

## _v14 (2027-01-02, paket besar: height-map ungu + jalan keluar + fasad + blueprint + shell/kaca)

Bukti audit gambar Bent + parse ekspor _v13. `model_version
"14"`, part kecil <=6.000 vertex ter-emit, nama <=24, pintu/
kaca dipertahankan, kualitas tekstur penuh (tanpa kompresi
lossy/downscale).

| Masalah | Perbaikan _v14 |
|---|---|
| Permukaan ungu/"kaca" gambar2 = `dt1_25_build_ns` submesh5, fallback terrain-blend memilih height-map `nxg_im_concrete31_h` (magenta) karena sufiks `_h` tak dikecualikan | Fallback `convert14/material.rs` mengecualikan layer height/displacement (`_h`, `_height`, slot height). Layer warna asli kini terpilih: 426 tri bertekstur `im_concrete29` opak (lantai/jalan, collision lantai sudah ada). Tanpa layer warna sama sekali -> flag `terrain_no_colour_layer`: untextured warna konteks lantai beton (168,165,158), kelas opak paksa. Nol referensi `_h`/`_height` di DFF (assert harness) |
| Jalan raya ikut terpasang | Opsi baru `exclude_exterior_archetypes: Vec<String>` (default kosong) di `InteriorExportOptions`; filter placed DAN unplaced di `scan_exterior_placements`, diagnostic `exterior_excluded_archetypes`, manifest `excludeExteriorArchetypes`. Harness mengecualikan `dt1_rd1_r1_37` (1 penempatan) + `dt1_rd1_r1_03` (1 unplaced); nol archetype jalan di manifest/Pawn (assert) |
| Fasad OFFICE flicker: panel hitam terbelah 2 part, overlay gluea hanya 4 mm di depan panel | Tiga lapis sekaligus: (1) `DECAL_OFFSET` 12 -> 30 mm, overlay decal terangkat jelas dari panel; (2) grouping part: submesh yang muat satu part segar tidak lagi straddle batas bin; (3) split submesh urutan Morton spasial (`split_submesh_capped`) agar piece panel/dinding terlokalisasi, bukan scatter urutan indeks. Dinding shell tertutup fasad TIDAK dibuang (risiko lubang). `dt1_25_build` 26 part, gluea 1 part |
| Blueprint mirror: copy double-sided tampil terbalik | Submesh diffuse `*blueprint*` single-sided (copy mirror dihapus; belakang menghadap dinding). Deteksi lembar mirror-depan (kovarians u vs arah kanan penonton, guard rentang u <=1,01): 3 lembar nyata (room2/3/5, 80 tri, u 0..1, normal menghadap ruangan) semuanya u-depan BENAR, jadi flip `u=1-u` tidak diterapkan di bengkel — mirror murni dari copy belakang. Mekanisme flip tetap ada + regression test; poster lain tak berubah (test) |
| Tembok tak terlihat gambar1 Room5 + gambar2 (audit COL bersih, dugaan part shell besar sesekali tak ter-render); partisi kaca x=-13,83 tembus | Shell (aset pembawa collision YBN asli) split cap 3.000 vertex (30 part, max 3.000) + split spasial; YBN tidak diubah/dihapus. Collision panel kaca: segitiga vertikal kaca pada submesh panel besar (>=0,8 m tinggi & span horizontal) di aset non-pintu kini `KeptGlassPanel` (room1 32 tri, shell 28, room3 8; suplemen YBN dedup terhadap semua face YBN). Kaca pintu tetap tanpa collision panel (4 tri/pintu dropped, identitas pintu dari nama/provenance — part basename pun dikenali), kaca kecil (botol/streetlight/barglass) tetap dropped |
| Sisa flicker/tembus | Dedup global kini antar-material (kunci posisi saja; decal bypass karena sudah terangkat) + dedup pasca-emisi untuk copy offset yang mendarat persis di segitiga lain (4 duplikat room1 di ekspor _v14 pertama). Audit harness: alpha material hanya 224 (kaca, 7) / 254 (alpha, 21) / 255 (opak, 362), nol segitiga duplikat persis per DFF, portal YBN 0% terblokir 9/9, cakupan lantai ground 99,99% / upper 100% / high 100% |

Regenerasi _v14: **214 model, 218 CreateObject, 461 file,
144 MB (139 MiB)**, round-trip OK (214 geometri, 349.758 tri, 390
material, 366 raster TXD), **356/356 referensi tekstur DFF
ada raster di TXD pasangan**, missing-pixel diagnostics 21
(turun dari 69: jalan kota keluar), prelit grayscale max
200, part <=6.000 (shell <=3.000), nama <=24. Proyeksi
sebelum perubahan split 196 model/200 objek; angka akhir
naik karena cap shell 3.000 + grouping. Test: convert14+16
**59 passed** (Linux stub; +5 regression _v14: height-map,
panel kaca, blueprint, cap shell, split spasial, dedup
offset), harness E2E bengkel 1 passed, audit collision
1 passed, test:convert-bengkel 26 checks LULUS. In-game
BELUM diuji — menunggu Bent: permukaan ungu jadi beton,
jalan raya hilang, fasad OFFICE tidak flicker, blueprint
tidak mirror, tembok Room5/gambar2 tampil, kaca partisi
tidak tembus, pintu tetap bisa dilewati, 214 model diterima.

## _v15 (2027-01-02, paket besar: portal-guard + COL shell lokal + papan/blueprint + prop-top)

Diagnosis audit _v14 (214 model, 218 objek, chatlog bersih).
`model_version "15"`, part kecil <=6.000 vertex ter-emit,
nama <=24, pintu/kaca asli dipertahankan, jalan raya
`dt1_rd1_r1_37`/`dt1_rd1_r1_03` tetap dikeluarkan, kualitas
tekstur penuh. Tanda per-tri baru di `IrSubmesh`
(`suppress_backface_copy`/`drop_visual`/
`drop_derived_collision`, disalin `split_submesh_capped`,
masuk dedup key model, budget vertex/tri akurat), ditandai
per entity sebelum split.

| Masalah | Perbaikan _v15 |
|---|---|
| A. Bukaan garasi portal 0-3 sudah kosong, tapi derived collision/visual kaca tak kenal portal | Portal-guard generik: portal TANPA entity pintu terpasang diteruskan ke derived collision + supplement dan visual kelas Glass; tri vertikal/`KeptGlassPanel` yang memotong rect portal menyusut dibuang, lantai tidak pernah dibuang. Portal berpintu (4 `bg_doormain`, 5 partisi, 8) tidak diguard: kaca pintu visual tetap tanpa collision, partisi kaca x~-14,03 tetap collide (`kept_glass_panel` room1 32, shell 28, room3 8, tak berubah). Bengkel: `portal_derived_cut=0`, `portal_glass_visual_dropped=0` (bukaan memang sudah kosong; guard = safeguard, dibuktikan regression test sintetis). Audit ekspor: portal 0-3 glass224=0; `portal_block` YBN 0% 9/9 |
| B. COL shell terduplikasi penuh di semua part (18.287 face/30 part) | Lokalisasi per part: tiap tri collision sumber hanya di part terdekat spasial + margin tetangga 0,25 m, union perimeter identik, primitif non-tri dipertahankan, part tanpa sisa collision memakai derived/minimal COL3. Shell 27 part: sumber 558 x 27 = 15.066 -> 2.861 antar-part; embedded COL shell terukur **4.340 face** (dari 18.287), total embedded 35.309 -> 20.721. Satu part shell tanpa `.col` terpisah (collision tree kosong pasca-lokalisasi), DFF tetap ber-COL3 tertanam |
| C. Papan tulis tertutup sheet blank: copy offset 12 mm sheet belakang mendarat 0,3 mm di depan sheet tulisan (jarak bidang 11,7 mm) | Suppression copy pasangan sheet antiparalel antar-submesh (dot<-0,98, jarak bidang 2-20 mm, overlap proyeksi >50% tri kecil), `DOUBLE_SIDE_OFFSET` tak diubah. Koreksi audit ekspor pertama _v15: partner tak harus Double — sheet tulisan submesh-nya solid tertutup (Single), sheet blank Double; syarat awal "keduanya Double" melewatkan papan asli (copy chrome masih 0,28 mm di depan). Kini partner mode apa pun, hanya tri Double ditandai. Hasil: overlap `BG_blackboard`/`prop_chrome_dirty_02` 40 pasangan/31,11 m2 -> **4 pasangan/0,04 m2** (sisa sliver tepi). Total ditandai 3.830 tri (room1 2.001, room3 805, room2 526, dt1 build/ns 318, shell 103, lain-lain) — front face tetap, risiko backface hilang di luar overlap pasangan belum terbukti in-game |
| D. Blueprint Single tanpa lift, flip per submesh | Blueprint mode Decal (single-sided + lift 30 mm); flip UV per komponen lembar terhubung (lembar kecil mirror flip, lembar besar benar; regression test). Terukur ekspor: lembar utama 31,4 mm di depan bidang copy chrome = ~31,7 mm di depan sheet tulisan (sebelumnya ~1,7 mm); 240 tri, 3 lembar room2/3/5 |
| E. Seat kursi Room5 terasa tembok tak terlihat (collision horizontal, sandaran tanpa collision) | Filter prop-top derived saja: komponen tri ke-atas terisolasi luas <0,6 m2, footprint <=1,1x1,1 m, tebal z <0,65 m, terangkat >0,2 m dari band lantai entity dibuang dari derived collision (visual tetap). Room5 46 komponen/276 tri/1,88 m2 termasuk seat baris depan (z 5,03-5,07, band 4,8); room1 35/103, shell 36/96, room3 28/88, room2 14/86, carlift hanya 6 strip tepi/8 tri/0,03 m2 (platform tetap). Gerbang audit collision: floorcov room/carlift/pintu 100%, bandcov ground 99,99%, upper 100%, high 100%, portal 0% terblokir, `kept_glass_panel` tak berubah. Catatan jujur: audit cakupan berbasis verdict sumber; filter menurut konstruksi hanya menyentuh komponen di atas band lantai, contoh manifest semua strip/seat/prop kecil |
| F. Overlap koplanar beda tekstur opak | Script audit sama (bidang <2 mm, \|dot\|>0,999): 1.165 pasangan/80,76 m2 (_v14) -> **1.082/48,76 m2**. Terbesar sisa: eksterior `dt1_25_rsn_cmk_metal001`/`wall001` 172/8,32 m2, untextured vs `im_concrete29` 57/6,48, vs `wall_white_Albedo` 40/6,19 (tekstur kota absen-sumber, tidak dikarang). Atap `BG_roof3` tak lagi dominan di daftar atas |

Regenerasi _v15: **210 model, 214 CreateObject, 449 file,
138 MB**, round-trip OK (210 geometri, 816.383 vertex,
346.063 tri, 385 material, 361/361 raster TXD ter-decode,
26 model `.col` 2.859 face), **351 referensi tekstur DFF
ada raster di TXD pasangan**, missing-pixel diagnostics 21
(sama _v14), material alpha glass224=7/alpha254=21/
opaque255=357, duplikat tri 0, prelit grayscale max 200
(emissive200 13.701), part <=6.000, nama <=24 `_v15_s`.
Test: convert (filter `convert`, Linux stub) **68 passed**
(+ regression A portal-guard, B lokalisasi, C antiparalel
termasuk partner Single, D blueprint per komponen, E
prop-top, tanda selamat split), harness E2E bengkel
1 passed, audit collision 1 passed, test:convert-bengkel
26 checks LULUS. In-game BELUM diuji — menunggu Bent:
bukaan garasi kosong bisa dilewati, tulisan papan terlihat,
blueprint tidak mirror/tidak flicker, seat Room5 tak lagi
tembok tak terlihat, lantai/tangga/carlift tetap berpijak,
partisi kaca tetap collide, pintu tetap bisa dilewati,
210 model diterima. Phase 18 tetap PARTIAL, belum merge.
