# PAWN_COMPATIBILITY_AUDIT.md — Audit ekspor Pawn (Phase 6 P6-4, tahap audit)

> Status: **audit selesai 27 Desember 2026, menunggu persetujuan Bent**
> sebelum perubahan format ekspor atau fitur material/collision.
> Keputusan Bent 27 Des 2026: audit dulu, material/collision diputuskan
> setelah audit. Tahap ini dokumen saja — tidak ada kode/perilaku
> exporter atau generator viewer yang diubah.
>
> Bukti yang sudah ada sebelum audit ini: ekspor 4 target terkompilasi
> nyata di pawncc SA-MP lokal Bent + `streamer.inc` v2.9.4 (8 file,
> 0 error, Phase 5); runtime terisolasi membuktikan penerimaan objek
> target `samp` sisi server. Kompilasi open.mp dan perilaku in-game
> target lain **belum** terbukti.
>
> **Status perbaikan (27 Desember 2026):** Bent menyetujui rekomendasi
> audit dan perbaikan langkah 1–5 (§6) sudah diimplementasikan di
> workspace Muse (branch `phase6-asset-discovery`): validasi rentang,
> satu generator bersama (draw streamer 0.0), header tempel dua
> bagian, celah test ditutup (`test-pawn` 39 → 126 check), dan script
> kompilasi dua compiler siap untuk Windows. Material dinyatakan
> eksplisit belum didukung (§5.3), collision toggle tidak dibuat,
> target player Studio tetap literal. **Validasi Windows menunggu:**
> kompilasi pawncc SA-MP + qawno open.mp atas output baru belum
> dijalankan, jadi belum ada klaim terbukti di Windows/aset nyata.
> Status per temuan ada di §8; catatan baseline/temuan asli di bawah
> tidak dihapus atau diubah.

## Cara membaca dokumen ini

- **[Terverifikasi]** = ada sumber yang bisa dicek: kode repo
  (file:baris), dokumen proyek, atau dokumentasi publik resmi yang
  diakses 27 Desember 2026 (URL di §7).
- **[Belum terverifikasi]** = tidak ditemukan di sumber resmi yang
  diakses; butuh include lokal Bent (`a_samp.inc`/`streamer.inc`/
  include open.mp) atau uji runtime. Angka seperti ini **tidak**
  dipakai sebagai dasar validasi sampai terverifikasi.
- Klasifikasi temuan: **bug** (output salah/tidak valid),
  **risiko** (output valid tetapi bisa menyesatkan/gagal di server),
  **ambigu** (butuh keputusan Bent, bukan sekadar perbaikan).

## 1. Yang dihasilkan exporter sekarang

Exporter Studio: `src/studio/pawn.ts` (278 baris), dipanggil dari
dialog ekspor `src/views/studio.ts:1399-1615`. Empat target
(`pawn.ts:21`), output CRLF deterministik, presisi 0–6 (di-clamp,
`pawn.ts:86-90`), header komentar + `#include`, footer catatan
skip/warning. Parameter ekspor bersifat **global** untuk semua objek,
bukan per-objek. Return value call tidak ditangkap.

| Target | Call persis yang dihasilkan | Argumen |
| --- | --- | --- |
| `samp` | `CreateObject(modelId, x, y, z, rx, ry, rz);` dan bila `drawDistance > 0` ditambah `, dd` sebelum `)` (`pawn.ts:129-133`) | 7 atau 8 |
| `player` | `CreatePlayerObject(playerId, modelId, x, y, z, rx, ry, rz[, dd]);` `playerId` default 0 (`pawn.ts:134-138`) | 8 atau 9 |
| `streamer` | `CreateDynamicObject(modelId, x, y, z, rx, ry, rz, worldId, interiorId, playerId, streamDistance, drawDistance);` default `-1, -1, -1, 300.000, 0.000`; `areaId, priority` hanya ditambah bila salah satu non-default (`pawn.ts:139-150`) | 12 atau 14 |
| `streamer-ex` | `CreateDynamicObjectEx(modelId, x, y, z, rx, ry, rz, streamDistance, drawDistance, {worldId}, {interiorId}, {playerId}, {areaId}, priority);` selalu 14 argumen, array selalu singleton (`pawn.ts:151-162`) | 14 |

Signatur acuan yang tercatat di kode (`pawn.ts:3-17`): open.mp docs /
SA-MP Wiki untuk `CreateObject`/`CreatePlayerObject`, dan
`streamer.inc` v2.9.6 untuk `CreateDynamicObject(Ex)` — padahal
kompilasi nyata Phase 5 memakai `streamer.inc` v2.9.4 lokal Bent dan
lulus, jadi signatur yang dipakai kompatibel dengan kedua versi itu
**[Terverifikasi dari PHASE_5_REPORT.md §6]**.

Skip/warning yang sudah ada **[Terverifikasi, `pawn.ts:181-278`]**:
objek invisible dilewati (default; `skipInvisible` ada di API tetapi
**tidak diekspos di UI** dialog ekspor), `modelId` null/bukan integer
≥0 dilewati dengan alasan, skala ≠1 diekspor tanpa skala + warning
per objek + komentar `[scale preview-only]`. Komentar nama disanitasi
dari karakter kontrol (`pawn.ts:102-106`).

## 2. Tabel API per target — SA-MP vs open.mp

### 2.1 `samp` — `CreateObject`

Signatur: `CreateObject(modelid, Float:X, Float:Y, Float:Z, Float:rX,
Float:rY, Float:rZ, Float:DrawDistance = 0.0)` **[Terverifikasi:
open.mp docs + catatan `pawn.ts:5`]**.

| Aspek | Nilai | Status |
| --- | --- | --- |
| `DrawDistance = 0.0` / dihilangkan | Objek render pada jarak default-nya | Terverifikasi (open.mp docs CreatePlayerObject, perilaku sama untuk CreateObject menurut catatan kode) |
| Batas atas DrawDistance | Sejak 0.3x tidak dibatasi 300; sebelum 0.3x maksimum usable 300 | Terverifikasi (mirror SA-MP Wiki CreatePlayerObject) |
| DrawDistance negatif | Tidak didokumentasikan | **Belum terverifikasi** |
| Batas jumlah objek | `MAX_OBJECTS = 1000`; objek global dan player-object berbagi pool ID yang sama per client; ID mulai dari 1 | Terverifikasi (open.mp Limits + Constants) |
| Return saat limit tercapai | `INVALID_OBJECT_ID` | Terverifikasi (open.mp docs) |
| `modelid` invalid (0, negatif, tidak ada di IDE, sangat besar) | Tidak didokumentasikan di halaman fungsi; exporter hanya menolak null/non-integer/negatif, **0 dan nilai sangat besar lolos** | **Belum terverifikasi** perilaku server/client-nya |
| Rentang koordinat/rotasi | Tidak ada rentang terdokumentasi di halaman fungsi. Catatan terkait: fungsi camera-collision hanya bekerja di luar batas map normal (±3000) | Rentang **belum terverifikasi** |
| World/interior | Tidak ada parameter; objek global tampil di semua world/interior tempat player berada (perilaku bawaan fungsi global) | Terverifikasi sebatas tidak adanya parameter; rincian **belum terverifikasi** |
| Perbedaan open.mp | open.mp mempertahankan kompatibilitas script SA-MP; konstanta `MAX_OBJECTS` tetap 1000 di docs. Apakah limit objek server open.mp benar-benar sama di runtime belum diuji proyek ini | Docs terverifikasi; runtime **belum terverifikasi** |

### 2.2 `player` — `CreatePlayerObject`

Signatur: `CreatePlayerObject(playerid, modelid, Float:X, Float:Y,
Float:Z, Float:rX, Float:rY, Float:rZ, Float:DrawDistance = 0.0)`
**[Terverifikasi: open.mp docs]**.

| Aspek | Nilai | Status |
| --- | --- | --- |
| Visibilitas | Hanya untuk player tersebut | Terverifikasi (open.mp docs) |
| `DrawDistance = 0.0` / dihilangkan | Jarak render default; maksimum 300 sebelum 0.3x, tak terbatas sejak 0.3x | Terverifikasi (open.mp docs + mirror wiki) |
| Batas jumlah | `MAX_OBJECTS = 1000` per player, berbagi pool dengan objek global | Terverifikasi (open.mp Limits/Constants; pool bersama dari catatan docs) |
| Return saat limit | `INVALID_OBJECT_ID` | Terverifikasi |
| `playerid` | ID player tujuan; exporter menulis literal (default **0**). Tidak ada arti khusus 0/-1 untuk parameter ini — 0 adalah player pertama | Terverifikasi sebatas definisi parameter |
| `playerid` tidak terhubung / di luar rentang | Tidak didokumentasikan | **Belum terverifikasi** |
| `modelid` invalid, koordinat, rotasi | Sama seperti §2.1 | **Belum terverifikasi** |

Risiko pemakaian khas target ini: header ekspor menyuruh menempel
call ke `OnGameModeInit`, tetapi `CreatePlayerObject(0, …)` di sana
menargetkan player 0 yang belum tentu terhubung, dan objeknya hanya
untuk player itu. Generator viewer menulis literal `playerid`
(variabel), yang cocok untuk `OnPlayerConnect`. Perbedaan ini
**ambigu** — lihat temuan A3.

### 2.3 `streamer` — `CreateDynamicObject`

Signatur wiki resmi streamer saat audit (halaman wiki tidak
mencantumkan nomor versi; signatur sama dengan catatan
`streamer.inc` v2.9.6 di `pawn.ts:8-12` dan terkompilasi di v2.9.4
lokal Bent):

```pawn
CreateDynamicObject(modelid, Float:x, Float:y, Float:z, Float:rx, Float:ry, Float:rz,
    worldid = -1, interiorid = -1, playerid = -1,
    Float:streamdistance = STREAMER_OBJECT_SD,
    Float:drawdistance = STREAMER_OBJECT_DD,
    areaid = -1, priority = 0)
```

| Aspek | Nilai | Status |
| --- | --- | --- |
| `STREAMER_OBJECT_SD` / `STREAMER_OBJECT_DD` | `300.0` / `0.0`; makro bisa didefinisikan ulang sebelum include. DD `0.0` berarti draw distance bawaan game per objek dipakai | Terverifikasi (wiki Definitions) |
| streamdistance vs drawdistance | Stream: jarak player agar plugin men-stream-in objek. Draw: jarak agar game me-render objek yang sudah ter-stream | Terverifikasi (wiki Natives Objects) |
| streamdistance negatif (mis. `-1.0`) | Item jadi *static*: cek jarak diabaikan, selalu visible, prioritas di atas non-static. Ini perilaku resmi, bukan error | Terverifikasi (wiki Natives) |
| streamdistance `0.0` | Tidak didokumentasikan | **Belum terverifikasi** |
| streamdistance > 600 | Melewati cell distance bawaan 600.0, kehilangan manfaat spatial indexing, performa bisa memburuk | Terverifikasi (wiki Natives) |
| drawdistance negatif | Tidak didokumentasikan | **Belum terverifikasi** |
| `worldid = -1`, `interiorid = -1` | Semua virtual world / semua interior | Terverifikasi eksplisit (wiki) |
| `playerid = -1`, `areaid = -1` | Default pada signatur; wiki yang diperiksa tidak menjelaskan eksplisit arti "semua player/area" | Default terverifikasi; arti **belum terverifikasi eksplisit** |
| `priority` | Default 0, angka apa pun tanpa rentang terdokumentasi; lebih besar di-stream lebih dulu | Terverifikasi (wiki Natives) |
| Batas jumlah dynamic object | Default tidak ada batas yang dipaksakan (`Streamer_SetMaxItems` `-1` = tanpa batas, dan itu default). `MAX_STREAMER_OBJECTS` tidak ditemukan di wiki Definitions | Terverifikasi (wiki Settings/Definitions) |
| Batas visible per player | Default **500** objek ter-stream per player (`Streamer_SetVisibleItems`, bisa diubah global/per player); batas keras maksimum tidak ditemukan | Default terverifikasi; maksimum **belum terverifikasi** |
| Return saat gagal | `INVALID_STREAMER_ID (0)` terdefinisi, tetapi wiki tidak menyatakan CreateDynamicObject mengembalikannya saat gagal | **Belum terverifikasi** |
| `modelid` invalid | Tidak didokumentasikan | **Belum terverifikasi** |
| SA-MP vs open.mp | Streamer adalah plugin; signatur sama di kedua server sejauh wiki. Kompatibilitas runtime open.mp belum diuji proyek ini | Wiki terverifikasi; runtime **belum terverifikasi** |

Catatan penting untuk temuan B4: streamdistance negatif ternyata
punya arti resmi (static), jadi perbaikan validasi tidak boleh
menolaknya membabi buta — yang benar adalah memperingatkan bahwa
nilai negatif mengubah perilaku, dan drawdistance negatif tetap
belum terverifikasi.

### 2.4 `streamer-ex` — `CreateDynamicObjectEx`

Signatur wiki resmi streamer saat audit (sama dengan catatan
`pawn.ts:13-17`):

```pawn
CreateDynamicObjectEx(modelid, Float:x, Float:y, Float:z, Float:rx, Float:ry, Float:rz,
    Float:streamdistance = STREAMER_OBJECT_SD,
    Float:drawdistance = STREAMER_OBJECT_DD,
    worlds[] = { -1 }, interiors[] = { -1 }, players[] = { -1 }, areas[] = { -1 },
    priority = 0,
    maxworlds = sizeof worlds, maxinteriors = sizeof interiors,
    maxplayers = sizeof players, maxareas = sizeof areas)
```

Semua baris tabel §2.3 berlaku (default jarak, arti -1, priority,
batas item/visible, model invalid belum terverifikasi). Perbedaan
Ex hanya bentuk parameter: world/interior/player/area berupa array
sehingga satu objek bisa dibatasi ke banyak nilai sekaligus, dan
urutan stream/draw distance berada sebelum array. Exporter sekarang
selalu menulis array singleton dan tidak menulis
`maxworlds/maxinteriors/maxplayers/maxareas` (default `sizeof`),
jadi keunggulan multi-nilai Ex belum terpakai (temuan R7).

### 2.5 Ringkasan batas yang belum terverifikasi

- Perilaku `modelid` 0 / tidak ada di IDE / sangat besar di semua
  target (diam-diam tidak tampil? crash client? `INVALID_OBJECT_ID`?).
- DrawDistance/streamDistance negatif dan sangat besar.
- Rentang aman koordinat dan rotasi (termasuk rotasi di luar
  0–360 / negatif — exporter tidak menormalisasi).
- `playerid`/`worldid`/`interiorid`/`areaid` di luar rentang masuk
  akal (mis. interior > 255; docs Limits menyebut Interiors 256
  **[Terverifikasi]**, tetapi apakah streamer/server menolak nilai
  di atasnya belum terverifikasi).
- Limit objek runtime open.mp vs SA-MP, dan kompilasi dengan
  include open.mp (qawno) — belum pernah dijalankan proyek ini.

Semua butir di atas butuh include lokal Bent atau uji runtime
terisolasi (P6-6), bukan tebakan.

## 3. Audit kode exporter terhadap tabel API

Diurutkan dari yang paling berdampak. Bukti file:baris dari kode saat
audit.

### Bug

- **B1. Koordinat/rotasi non-finite diam-diam jadi 0.**
  `formatPawnNumber` mengubah NaN/Infinity menjadi `0`
  (`pawn.ts:94`). Objek yang transform-nya rusak diekspor ke titik
  asal tanpa warning. Viewer justru menolak non-finite dengan pesan
  (`viewer.ts:1022-1024`) — perilaku tidak konsisten.
- **B2. Parameter integer non-finite menghasilkan literal `NaN`.**
  `intText(Math.trunc(NaN))` menghasilkan teks `NaN`
  (`pawn.ts:116-118`, dipakai untuk playerId/world/interior/area/
  priority). UI dialog menjaga input finite (`studio.ts:1474-1479`),
  jadi jalur UI aman, tetapi API exporter sendiri menghasilkan Pawn
  tidak valid tanpa error. Hal yang sama untuk `streamDistance`/
  draw distance NaN: diam-diam jadi `0.000`.
- **B3. `modelId = 0` diekspor.** `isExportableId` menerima integer
  ≥0 (`pawn.ts:166-168`). Model 0 bukan definisi IDE objek yang
  dikenal aplikasi (definisi terimpor mulai dari ID nyata; 0 muncul
  sebagai placeholder peds di data P6-2). Perilaku server untuk
  model 0 belum terverifikasi (§2.5), jadi ini output yang tidak
  bisa dipertanggungjawabkan. Viewer punya celah yang sama
  (`viewer.ts:1019`).
- **B4. Jarak negatif lolos tanpa catatan di target streamer.**
  API menerima `streamDistance`/`streamerDrawDistance` negatif dan
  menulisnya apa adanya (`pawn.ts:146-147, 157-158`). Padahal
  streamdistance negatif berarti objek *static* selalu visible
  (§2.3) dan drawdistance negatif belum terverifikasi — keduanya
  mengubah perilaku tanpa satu pun peringatan. UI memberi atribut
  `min="0"` (`studio.ts:1564-1570`) tetapi handler `change` tidak
  meng-clamp nilai ketikan manual. Untuk target `samp`/`player`,
  drawDistance negatif diam-diam dihilangkan (`dd > 0`,
  `pawn.ts:131, 136`) — tidak salah output, tetapi keputusan user
  hilang tanpa catatan.
- **B5. Header grup berulang untuk grup interleaved.** Header
  ditulis setiap grup berubah mengikuti urutan dokumen
  (`pawn.ts:208-216`), jadi urutan A-B-A menghasilkan header A dua
  kali. Kosmetik, tetapi membingungkan audit hasil ekspor dan belum
  ada test-nya.

### Risiko

- **R1. Tidak ada peringatan batas 1000 objek** untuk target
  `samp`/`player` (§2.1–2.2), padahal scene aplikasi bisa berisi
  ribuan objek (benchmark Phase 5: 2000). Ekspor 2000 objek ke
  `CreateObject` akan gagal sebagian di server
  (`INVALID_OBJECT_ID`) tanpa satu pun catatan di footer.
- **R2. `#include` di dalam blok tempel.** Header menyuruh menempel
  call ke `OnGameModeInit` tetapi blok yang sama memuat
  `#include <a_samp>`/`#include <streamer>` (`pawn.ts:237-243`).
  Menempel seluruh blok ke dalam fungsi menghasilkan include di
  tempat yang salah; menempel ke atas file berarti call berada di
  luar fungsi. User harus memisah manual — tidak dinyatakan di
  header.
- **R3. Rotasi tidak dinormalisasi.** Nilai seperti 720, -90, atau
  359.9996 (terbulatkan jadi `360.000` pada presisi 3) ditulis apa
  adanya. Apakah server/client memperlakukannya identik dengan
  nilai ternormalisasi belum terverifikasi (§2.5); runtime Phase 5
  membandingkan rotasi modulo 360 dan lulus untuk rotasi
  negatif/desimal/>180 pada target `samp`, jadi risiko ini rendah
  untuk `samp`, belum terbukti untuk target lain.
- **R4. Koordinat jauh di luar map tanpa catatan.** Tidak ada
  peringatan untuk |x|/|y| jauh melewati batas map normal, padahal
  perilaku camera-collision berubah di luar ±3000 (§5.3) dan objek
  di sana praktis tidak terjangkau player.
- **R5. Presisi 0 membulatkan koordinat ke integer** tanpa
  peringatan (geser sampai 0.5 unit). Pilihan user, tetapi footer
  tidak mencatatnya.
- **R6. Truncation integer diam-diam.** `playerId: 1.9` menjadi 1,
  `priority: 2.7` menjadi 2 (`Math.trunc` di `pawn.ts:135-161`).
  UI sudah meng-integer-kan, API tidak memberi tahu.
- **R7. Parameter global, Ex singleton.** Semua objek berbagi
  world/interior/player/area/priority yang sama; `streamer-ex`
  selalu array satu elemen sehingga keunggulan Ex (multi-world/
  interior/player/area) tidak bisa diekspresikan. Bukan bug —
  keterbatasan yang harus dinyatakan, karena nama target menjanjikan
  lebih dari yang dihasilkan.

### Ambigu — butuh keputusan Bent

- **A1. Draw distance streamer: Studio 0.0 vs viewer 300.0.**
  Exporter Studio default `streamDistance 300, drawDistance 0`
  (`pawn.ts:84-85, 146-147`); generator viewer menulis
  `300.0, 300.0` (`viewer.ts:1036`). Padahal menurut wiki streamer, draw distance `0.0` berarti jarak render bawaan game per objek, sedangkan `300.0` memaksa render sampai 300 unit — perilaku tampilnya berbeda nyata. Dua
  default berbeda untuk fungsi yang sama tidak boleh tetap ambigu.
- **A2. Satu generator atau dua varian resmi.** Lihat §4.
- **A3. Target `player`: literal 0 vs variabel `playerid`.**
  Studio menulis angka (default 0), viewer menulis `playerid`.
  Keduanya sah untuk konteks tempel berbeda (`OnGameModeInit`
  vs `OnPlayerConnect`); header ekspor saat ini hanya menyebut
  `OnGameModeInit` untuk semua target.
- **A4. Objek invisible selalu dilewati dari UI.** API punya
  `skipInvisible`, dialog tidak mengeksposnya. Apakah user perlu
  bisa mengekspor objek tersembunyi (mis. untuk diaktifkan belakangan
  di script) adalah keputusan produk.
- **A5. Return value tidak ditangkap.** Selama material/collision
  belum jadi fitur, ini hanya menghalangi user menambahkan
  `SetObjectMaterial` manual tanpa mengedit hasil ekspor. Bila
  material jadi fitur, handle capture wajib (§5.2); bila tidak,
  apakah ekspor tetap polos atau menyediakan varian ber-handle
  adalah keputusan Bent.

### Yang sudah benar (jangan regresi)

Skip invisible/modelId tidak valid dengan alasan tercatat di footer;
warning skala per objek; presisi di-clamp 0–6; `-0.000` dihindari;
komentar disanitasi; output deterministik CRLF; jumlah argumen
teruji (7/8, 8/9, 12/14, 14); kompilasi nyata 4 target lulus di
pawncc Bent.

## 4. Generator viewer vs exporter Studio

Generator kedua: `src/views/viewer.ts:986-1040`, satu objek dari
field manual di Inspector viewer.

| Aspek | Exporter Studio (`pawn.ts`) | Generator viewer (`viewer.ts`) |
| --- | --- | --- |
| Target | 4 (termasuk streamer-ex) | 3 (tanpa Ex) |
| Sumber data | Scene (banyak objek, grup, skip/warning) | Satu model, field manual x/y/z/rx/ry/rz |
| Presisi | 0–6 pilihan user, format tetap (`300.000`) | Tetap 3 desimal lalu `Number(...)` sehingga `300` tampil tanpa desimal (`viewer.ts:1025`) |
| `player` | Literal angka, default 0 | Literal variabel `playerid` |
| Streamer draw distance | `300.000, 0.000` | `300.0, 300.0` |
| World/interior/player/area/priority | Bisa diatur (global) | Tetap `-1, -1, -1`, tanpa area/priority |
| Validasi | modelId integer ≥0; non-finite jadi 0 (B1) | modelId integer ≥0; non-finite ditolak dengan pesan |
| Header/include/footer | Ada | Tidak ada, satu baris call |
| Skala | Warning bila ≠1 | Tidak ada konsep skala |

Kesimpulan audit: keduanya menghasilkan call yang sah secara sintaks,
tetapi default dan validasinya berbeda tanpa alasan terdokumentasi.
Rekomendasi: satu generator bersama (fungsi murni di `pawn.ts`)
dipakai viewer untuk satu objek, dengan perbedaan konteks yang
memang disengaja dinyatakan eksplisit (mis. `playerid` variabel di
viewer). Keputusan akhir Bent (A2).

## 5. Material & collision — bahan keputusan Bent

### 5.1 API yang tersedia per target

| Target | Material | Material text | Collision |
| --- | --- | --- | --- |
| `samp` | `SetObjectMaterial(objectid, materialindex, modelid, txdname[], texturename[], materialcolor = 0)` | `SetObjectMaterialText(objectid, text[], materialindex = 0, materialsize = OBJECT_MATERIAL_SIZE_256x128, fontface[] = "Arial", fontsize = 24, bold = 1, fontcolor = 0xFFFFFFFF, backcolor = 0, textalignment = 0)` | `SetObjectNoCameraCol(objectid)` — hanya collision kamera |
| `player` | `SetPlayerObjectMaterial(playerid, objectid, materialindex, modelid, txdname[], texturename[], materialcolor = 0)` | `SetPlayerObjectMaterialText(playerid, objectid, text[], …)` parameter sisanya sama | `SetPlayerObjectNoCameraCol(playerid, objectid)` — hanya kamera |
| `streamer` / `streamer-ex` | `SetDynamicObjectMaterial(objectid, materialindex, modelid, const txdname[], const texturename[], materialcolor = 0)` | `SetDynamicObjectMaterialText(objectid, materialindex, const text[], materialsize = OBJECT_MATERIAL_SIZE_256x128, const fontface[] = "Arial", fontsize = 24, bold = 1, fontcolor = 0xFFFFFFFF, backcolor = 0, textalignment = 0)` — perhatikan `materialindex` sebelum `text`, beda urutan dari versi bawaan | Tidak ditemukan native collision toggle dynamic object di wiki resmi streamer |

Fakta material **[Terverifikasi dari mirror SA-MP Wiki + open.mp
docs, §7]**:

- `materialindex` 0–15 per objek.
- `modelid` pada SetObjectMaterial adalah model pemilik tekstur
  pengganti; `0` = alpha (transparan), `-1` = hanya ubah warna
  tanpa mengganti tekstur.
- `materialcolor` format **ARGB** (bukan RGBA); `0` mempertahankan
  warna material yang ada. Mengubah warna menghilangkan vertex
  lighting objek.
- Material text: teks maksimum 2048 karakter (open.mp Limits),
  `fontsize` maksimum 255, warna font/back ARGB, alignment
  0 kiri / 1 tengah / 2 kanan, ukuran material dari konstanta
  `OBJECT_MATERIAL_SIZE_*`.
- Fungsi material ada sejak SA-MP 0.3e; open.mp docs mencatatnya
  sebagai fungsi yang sama (getter material adalah tambahan omp
  v1.1.0.2612, bukan kebutuhan ekspor).
- Untuk versi dynamic, wiki streamer hanya memberi signatur dan
  mengarahkan ke dokumentasi native bawaan; apakah validasi slot
  0–15, semantik modelid 0/-1, dan batas teks/fontsize identik di
  `SetDynamicObjectMaterial(Text)` **belum terverifikasi** khusus
  streamer — perlu include lokal/uji runtime sebelum fitur
  dibangun di atasnya.

Fakta collision **[Terverifikasi, open.mp docs §7]**:

- Yang tersedia hanya mematikan collision **kamera**
  (`SetObjectNoCameraCol`, `SetPlayerObjectNoCameraCol`,
  `SetObjectsDefaultCameraCol(disable)` untuk objek yang dibuat
  sesudahnya), sejak SA-MP 0.3.7.
- Fungsi-fungsi itu **hanya bekerja di luar batas map normal**
  (melewati ±3000 unit); di dalam map tidak berpengaruh.
- Tidak ditemukan API resmi untuk mematikan collision fisik
  (player/kendaraan menembus objek) pada target `samp`/`player`.
  Wiki resmi streamer juga tidak menyediakan collision toggle untuk dynamic object (yang ada hanya toggle callback dan toggle item per player, bukan collision). Jadi "collision toggle" sebagai fitur
  mapping umum **tidak didukung API** sejauh sumber resmi yang
  diakses; yang bisa ditawarkan hanya camera-collision untuk objek
  di luar map.

### 5.2 Bila material jadi fitur — yang dibutuhkan

Kondisi sekarang **[Terverifikasi dari kode]**: `SceneItem`
(`src/studio/model.ts:9-26`) tidak punya field material/text/warna/
collision; persistence `scene_objects`
(`src-tauri/migrations/0005_phase4.sql`, `src-tauri/src/scenes.rs:30`)
juga tidak; tidak ada `SetObjectMaterial` di `src/`; return value
tidak ditangkap.

Pekerjaan yang dibutuhkan, terurut:

1. **Model scene**: `materials: MaterialSlot[]` per item — slot
   0–15, jenis `material` (modelId sumber tekstur, txdName,
   textureName, colorARGB) atau `text` (teks, materialSize,
   fontFace, fontSize, bold, fontColor, backColor, alignment),
   plus flag camera-collision bila sekalian. Clone/undo/redo/
   multi-select harus ikut.
2. **Persistence**: migrasi aditif (tabel `scene_object_materials`
   atau kolom JSON di `scene_objects`), `SceneObjectRow` +
   `itemFromRow`/`rowFromItem`, scene lama tetap terbaca.
3. **Inspector**: editor slot per objek (tambah/hapus slot, pilih
   tekstur dari katalog TXD yang sudah dimiliki aplikasi, color
   picker ARGB, field text). Tanpa preview tekstur di viewport
   pun fitur sudah berguna untuk ekspor; preview swap tekstur di
   Three.js adalah pekerjaan tambahan tersendiri.
4. **Handle capture di exporter**: call menjadi
   `new obj_<n> = Create…(…);` diikuti `Set…Material(obj_<n>, …)`
   per slot, dengan nama variabel unik dan aman, pemetaan fungsi
   per target (termasuk `playerid` untuk target player), escaping
   string Pawn untuk txd/texture/font/teks.
5. **Validasi + test**: slot 0–15 unik per objek, fontsize ≤255,
   teks ≤2048, warna ARGB, modelId sumber tekstur valid;
   test-pawn untuk keempat target; kompilasi pawncc nyata;
   verifikasi visual in-game masuk P6-6.

Estimasi kasar (hari efektif, bukan janji): material tekstur+warna
tanpa preview viewport **3–5 hari**; material-text **+2–3 hari**;
preview swap di viewport **+2–4 hari** dan paling berisiko;
camera-collision toggle setelah handle capture ada **+0,5–1 hari**
(nilai gunanya kecil, hanya luar map).

### 5.3 Alternatif: dinyatakan belum didukung

Header/footer ekspor menyatakan eksplisit material/collision tidak
diekspor, dialog ekspor memberi catatan yang sama, dan dokumentasi
menyebut user bisa menambahkan `SetObjectMaterial` manual setelah
menangkap return value sendiri. Estimasi **±0,5 hari** termasuk
test. Ini jujur dan tidak menghalangi perbaikan validasi §6, tetapi
mapping bertekstur custom tetap harus dikerjakan di luar aplikasi.

Rekomendasi audit: perbaiki validasi + satu generator dulu (§6,
2–4 hari sesuai rencana), lalu material tekstur+warna sebagai fitur
terpisah bila Bent memang memakai retexture dalam mapping-nya;
material-text dan preview menyusul hanya bila dibutuhkan.
Camera-collision tidak direkomendasikan sebagai fitur tersendiri.
Keputusan tetap Bent.

## 6. Rencana perbaikan pasca-audit (menunggu persetujuan)

Terurut; setiap langkah dengan test regresi, perubahan perilaku
dinyatakan di footer/header ekspor bila menyentuh output.

1. **Validasi rentang exporter** (B1–B4, R1, R4–R6):
   non-finite → skip + alasan (bukan 0); `modelId` 0 → skip +
   alasan; parameter integer/float non-finite → error ekspor yang
   jelas, bukan literal `NaN`; jarak negatif → diperingatkan tercatat (streamdistance
   negatif = static resmi, bukan ditolak membabi buta); peringatan footer bila target `samp`/`player`
   melebihi 1000 objek; peringatan koordinat jauh di luar map;
   truncation integer dicatat. Kriteria: test-pawn baru untuk tiap
   kasus, output lama untuk input valid tidak berubah byte-per-byte
   kecuali catatan baru.
2. **Satu generator** (A1–A3, §4): viewer memakai fungsi bersama
   dari `pawn.ts`; default draw distance streamer disamakan sesuai
   keputusan Bent; konteks `playerid` dinyatakan. Kriteria: tidak
   ada lagi template call Pawn di `viewer.ts`; test membandingkan
   output viewer vs Studio untuk input sama.
3. **Header tempel yang benar** (R2): pisahkan bagian include dan
   bagian call dengan komentar penanda, atau nyatakan urutan tempel
   di header. Kriteria: contoh hasil ekspor bisa ditempel utuh ke
   gamemode kosong dan terkompilasi (dibuktikan langkah 5).
4. **Celah test ditutup**: Ex area/priority non-default, grup
   interleaved (B5), modelId 0, non-finite, jarak negatif,
   `skipInvisible=false`, batas 1000, parameter NaN. Kriteria:
   `test-pawn` naik dari 39 check dan semua lulus; daftar celah
   PHASE_6_GAP_ANALYSIS §4 kosong.
5. **Kompilasi nyata dua compiler di Windows Bent**: pawncc SA-MP
   yang sudah terbukti + pawncc open.mp (qawno) **bila ada di PC
   Bent — prasyarat ini belum terkonfirmasi dan perlu dicek Bent,
   tidak diasumsikan ada**. Include yang dipakai dicatat versinya
   (`streamer.inc` lokal v2.9.4 vs acuan kode v2.9.6). Kriteria:
   4 target × presisi terpilih exit 0 di compiler yang tersedia;
   yang tidak tersedia dilaporkan sebagai prasyarat belum
   terpenuhi (exit 2), bukan sukses.
6. **Material/collision** hanya bila Bent menyetujui §5.2, sebagai
   tahap terpisah setelah 1–5.

Di luar rencana ini (sesuai PHASE_6_PLAN P6-4): RemoveBuilding,
editor material-text penuh, target ekspor baru.

## 7. Sumber

Dokumentasi publik diakses 27 Desember 2026:

- open.mp docs — CreatePlayerObject:
  https://open.mp/docs/scripting/functions/CreatePlayerObject
- open.mp docs — Limits:
  https://open.mp/docs/scripting/resources/limits
- open.mp docs — Constants:
  https://open.mp/docs/scripting/resources/constants
- open.mp docs — IsObjectMaterialSlotUsed (materialindex 0–15):
  https://open.mp/docs/scripting/functions/IsObjectMaterialSlotUsed
- open.mp docs — SetObjectsDefaultCameraCol (camera collision,
  hanya luar batas map):
  https://open.mp/hu/docs/scripting/functions/SetObjectsDefaultCameraCol
- Mirror SA-MP Wiki — SetObjectMaterial:
  https://sa-mp.plus/docs/home/wiki/SetObjectMaterial.html
- Mirror SA-MP Wiki — SetPlayerObjectMaterial:
  https://sa-mp.plus/docs/home/wiki/SetPlayerObjectMaterial.html
- Mirror SA-MP Wiki — CreatePlayerObject (DrawDistance sejak 0.3x
  tak terbatas): https://sa-mp.plus/docs/home/wiki/CreatePlayerObject.html
- Wiki resmi samp-streamer-plugin — Natives (Objects):
  https://github.com/samp-incognito/samp-streamer-plugin/wiki/Natives-(Objects)
- Wiki resmi samp-streamer-plugin — Natives (Extended):
  https://github.com/samp-incognito/samp-streamer-plugin/wiki/Natives-(Extended)
- Wiki resmi samp-streamer-plugin — Definitions:
  https://github.com/samp-incognito/samp-streamer-plugin/wiki/Definitions
- Wiki resmi samp-streamer-plugin — Natives:
  https://github.com/samp-incognito/samp-streamer-plugin/wiki/Natives
- Wiki resmi samp-streamer-plugin — Natives (Settings):
  https://github.com/samp-incognito/samp-streamer-plugin/wiki/Natives-(Settings)
- open.mp docs — SetObjectMaterial:
  https://open.mp/docs/scripting/functions/SetObjectMaterial
- open.mp docs — SetObjectMaterialText:
  https://open.mp/docs/scripting/functions/SetObjectMaterialText

Dokumen/kode proyek: `src/studio/pawn.ts`, `src/views/viewer.ts`,
`src/views/studio.ts`, `src/studio/model.ts`, `scripts/test-pawn.mjs`
(39 check lulus saat audit), `PHASE_5_REPORT.md` §6,
`PHASE_6_GAP_ANALYSIS.md` §4, `PHASE_6_PLAN.md` P6-4.

## 8. Status temuan setelah perbaikan 1–5 (27 Desember 2026)

Ditambahkan setelah implementasi; temuan asli §3–§6 di atas adalah
baseline dan tidak diubah. "Tertutup" berarti perbaikan + test regresi
ada di workspace Muse; kompilasi nyata dua compiler di Windows Bent
masih menunggu (langkah 5 siap dijalankan, belum terbukti).

| Kode | Status | Bukti / catatan |
| --- | --- | --- |
| B1 | Tertutup | Non-finite koordinat/rotasi: objek skip + alasan tercatat di footer; `formatPawnNumber` melempar error, tidak lagi diam-diam 0. Test per field x/y/z/rx/ry/rz. |
| B2 | Tertutup | Parameter global non-finite (integer maupun float) untuk target terkait: error ekspor jelas; literal tidak valid tidak pernah muncul di output (test). Parameter yang tidak dipakai target tidak divalidasi/diemit. |
| B3 | Tertutup | modelId 0 skip + alasan tercatat di semua target dan generator viewer; perilaku server tetap belum terverifikasi dan tidak diekspor diam-diam. |
| B4 | Tertutup | Streamdistance negatif lolos sebagai static resmi + catatan tercatat; drawdistance negatif (streamer maupun samp/player) tidak diemit, memakai default terdokumentasi + warning. Stream 0 dan >600 juga diperingatkan. |
| B5 | Tertutup | Grup interleaved: header kemunculan berikutnya ditandai `(lanjutan)`, urutan dokumen/call tidak diubah. Ada test A-B-A. |
| R1 | Tertutup | Ekspor samp/player >1000: warning MAX_OBJECTS tercatat di footer + dialog. Tepat 1000 tidak diperingatkan; streamer tidak kena batas ini. |
| R2 | Tertutup | Header memisahkan Bagian 1 `#include` (atas file) vs Bagian 2 panggilan (`OnGameModeInit`); script kompilasi menyusun gamemode mengikuti instruksi itu. |
| R3 | Tertutup | Rotasi dinormalisasi ke [0, 360) termasuk hasil bulat 360.000 yang melipat ke 0; perubahan dicatat warning per objek. |
| R4 | Tertutup | Koordinat \|x\|/\|y\| > 3000: warning tercatat, objek tetap diekspor. |
| R5 | Tertutup | Presisi 0: warning pembulatan integer; presisi di luar 0–6/non-finite: warning + nilai yang dipakai tercatat. |
| R6 | Tertutup | Truncation parameter integer non-bulat dicatat warning (nilai asal → hasil potong). |
| R7 | Dinyatakan eksplisit | Parameter tetap global dan array Ex tetap singleton; header ekspor menyatakannya. Multi-nilai Ex bukan fitur tahap ini. |
| A1 | Tertutup | Default draw distance streamer disamakan 0.0 (keputusan Bent) di Studio dan viewer. |
| A2 | Tertutup | Satu generator bersama `generatePawnCall` di `pawn.ts`; tidak ada template call Pawn tersisa di `viewer.ts` (test struktural + output sama untuk input sama). |
| A3 | Sebagian — keputusan final menunggu Bent | Studio tetap literal (dipertahankan, didokumentasikan di header/dialog), viewer tetap variabel `playerid` sebagai konteks eksplisit generator yang sama. Tidak diubah diam-diam. |
| A4 | Masih terbuka | `skipInvisible` tetap tidak diekspos di UI (perilaku tidak berubah); API-nya teruji termasuk `skipInvisible=false`. Keputusan produk Bent. |
| A5 | Sebagian | Return value tetap tidak ditangkap; header/dialog/viewer menyatakan material/collision belum didukung dan user menangkap return sendiri untuk `SetObjectMaterial` manual. Handle capture menunggu tahap material terpisah. |
| §5 material | Alternatif §5.3 dijalankan | Belum didukung secara eksplisit (header + dialog + viewer), tanpa model scene/migrasi baru; fitur material tahap terpisah menunggu keputusan Bent. |
| §5 collision | Tidak dibuat | Sesuai keputusan: tidak ada collision toggle. |
| §6 langkah 5 | Siap, validasi Windows menunggu | Script mengompilasi ekspor nyata termasuk kasus static/area-priority/draw-distance/normalisasi/header baru di pawncc SA-MP + qawno bila ditemukan (`--qawno`/env/kandidat terbatas, tanpa unduhan); qawno absen = prasyarat belum terpenuhi exit 2, bukan sukses. Di Linux hanya `--structural-only` teruji. |

Yang tetap **belum terverifikasi** (tidak dikarang batasnya):
perilaku server modelId sangat besar/tidak ada di IDE, drawdistance
negatif (karena itu tidak diemit), streamdistance 0, rentang atas
world/player/area, rentang priority, playerid tidak terhubung,
limit runtime open.mp, dan kompilasi include open.mp — semuanya
menunggu include lokal/uji runtime Bent (P6-6), bukan tebakan.
Interior di luar 0–255 dan id di bawah default -1 kini diperingatkan
berdasarkan dasar terdokumentasi audit, tanpa penolakan karangan.
