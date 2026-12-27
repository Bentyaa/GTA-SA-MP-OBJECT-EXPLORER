# PHASE_6_PLAN.md — Asset Intelligence & Mapping Compatibility

> Rencana implementasi Phase 6 (27 Desember 2026), disusun dari
> `PHASE_6_GAP_ANALYSIS.md`. Dokumen ini rencana, bukan klaim hasil.
> Implementasi hanya dimulai setelah persetujuan Bent.
>
> Aturan keamanan Bent ditegakkan sebagai batas desain, bukan catatan
> kaki: tidak mengubah/menghapus fitur Phase 1–5; tidak mengubah aset
> GTA asli; tidak menyentuh `D:\SERVER_SAMP_CEF` atau server produksi;
> tidak mengunduh dependensi/aset tanpa izin; tidak mengubah konfigurasi
> Windows; tidak membuat Model ID/DFF/TXD/COL dari tebakan; tidak
> menghapus duplikat tanpa provenance; semua perubahan punya tes regresi.

## Prinsip desain Phase 6

1. **Provenance dulu, keputusan kemudian.** Setiap relasi dan resolusi
   harus bisa menjawab "dari file mana, baris mana, arsip mana, scan
   kapan" sebelum UI berani menampilkan kesimpulan.
2. **Aditif dan bisa dibandingkan.** Migrasi baru hanya menambah tabel/
   kolom; angka lama (coverage Phase 5) harus bisa direproduksi sebagai
   baseline sebelum angka baru dipercaya.
3. **Deterministik.** Precedence nama/Model ID yang bentrok harus satu
   aturan tertulis yang sama di impor, runtime, explorer, dan coverage —
   mengakhiri tiga perilaku berbeda yang ada sekarang.
4. **Unsupported tetap jujur.** COLL/COL4 dan material/collision ekspor
   tidak diklaim sebelum bukti format/API dan validasi korpus/kompilasi
   tersedia.
5. **Ukur sebelum mengoptimalkan.** Virtualisasi hierarchy hanya setelah
   pengukuran memisahkan biaya DOM dari `syncVisuals`/rebuild instanced.

## Prioritas implementasi dan alasannya

Urutan di bawah dipilih karena ketergantungan, bukan karena kemudahan:

| Urutan | Item | Alasan urutan |
|---|---|---|
| P6-1 | Asset discovery multi-IMG | Fondasi data; tanpa arsip yang benar, resolver dan relasi mengolah data yang kurang |
| P6-2 | Indeks isi COL + relasi aset | Memperbaiki link COL 0 dan mengganti scan O(semua COL) per model; dibutuhkan resolver |
| P6-3 | Model ID resolver + precedence nama | Keputusan di atas data yang sudah lengkap; mengunci perilaku deterministik |
| P6-4 | Audit mapping compatibility (Pawn) | Bergantung pada Model ID/relasi yang benar untuk peringatan yang akurat |
| P6-5 | UI performance (ukur → virtualisasi) | Independen, tetapi menyentuh kontrak DOM; aman dikerjakan setelah jalur data stabil |
| P6-6 | In-game validation terisolasi | Memvalidasi hasil P6-4 di lingkungan nyata; butuh ekspor final |
| P6-7 | COLL/COL4 research | Riset berjalan paralel sejak awal (sampel dikumpulkan saat P6-1), parser hanya bila bukti cukup |

Estimasi usaha kasar di bawah adalah estimasi perencanaan (hari kerja
efektif termasuk tes), bukan janji; angka final mengikuti temuan
investigasi Windows di awal tiap item.

---

## P6-1. Asset discovery multi-IMG

**Status: selesai dan tervalidasi di Windows (27 Des 2026).** Discovery
menemukan 6 arsip (carrec, script, cutscene, gta3, gta_int, player);
scan 5 arsip baru + re-impor 57 IDE menurunkan DFF missing 1.974 → 73
dan TXD missing 2.025 → 129. Hipotesis `gta_int.img` (2.484 entry)
terbukti sebagai rumah aset interior. Sisa 202 missing tidak ada di
arsip ter-scan maupun file lepas yang diperiksa, berasal dari
default.ide (132), veh_mods.IDE (48), peds.ide (22) — dicatat apa
adanya, tidak difabrikasi. Bentrok nama antar-arsip: 6 (barrier.txd,
changeme.txd, kbmiscfrn1.txd, lawest1.txd di gta_int vs gta3;
coach.dff/txd di player vs gta3), dilaporkan saja untuk P6-3.
Bukti: `IMG_DISCOVERY_REPORT.md` + `validation/img-discovery.json`
hasil run Bent.

**Tujuan:** membuktikan di mana 1.974 DFF + 2.025 TXD interior berada —
IMG lain, direktori lain, atau memang tidak ada — tanpa data palsu.

**Desain:**

1. **Discovery IMG dari instalasi:** baca baris `IMG` dari `gta.dat`
   (saat ini diabaikan) dan daftar kandidat `models/*.img` yang ada di
   disk, tampilkan sebagai daftar terdeteksi dengan status
   sudah/belum di-scan. Tidak ada scan otomatis tanpa persetujuan user;
   discovery hanya membaca daftar file, bukan isi arsip.
2. **Scan batch terurut:** scan semua IMG terpilih dulu, baru impor/
   re-impor IDE, supaya `model_assets.resolved` yang dibekukan saat
   impor IDE mencerminkan keadaan lengkap. UI/script harus menegakkan
   urutan ini atau menandai coverage sebagai basi.
3. **Invalidasi status basi:** re-scan IMG atau tambah IMG baru menandai
   relasi/coverage lama sebagai perlu dihitung ulang (bukan diam-diam
   menampilkan angka lama). Mekanisme persisnya (flag di `scan_runs`/
   snapshot coverage) diputuskan saat implementasi dengan migrasi
   aditif bila perlu.
4. **Laporan discovery:** per arsip — entry per ekstensi, DFF/TXD yang
   baru ter-resolve, yang tetap missing beserta file IDE asalnya, dan
   bentrok nama antar-arsip yang terdeteksi (input untuk P6-3).
5. Kategori IDE `samp`/`unreferenced` tetap opt-in, tetapi laporan harus
   menyatakan eksplisit apakah keduanya ikut, supaya coverage tidak
   terlihat lebih baik dari keadaan penuh.

**Tidak dikerjakan:** mengekstrak isi IMG ke disk, mengubah arsip,
mengunduh aset pengganti untuk yang benar-benar tidak ada.

**Estimasi:** 2–4 hari (discovery + batch + laporan + tes), di luar
waktu investigasi Windows Bent.

**Status implementasi (27 Desember 2026):** selesai di workspace Muse
(branch `phase6-asset-discovery`), **belum terbukti di aset nyata** —
validasi Windows Bent masih menunggu. Yang terimplementasikan: modul
`img_discovery` (discovery `IMG` dari gta.dat + kandidat `models/*.img`
dengan status scan, tanpa scan otomatis), scan batch terurut
(IMG dulu, IDE kemudian; kegagalan scan berhenti sebelum impor IDE),
penanda coverage basi (migrasi aditif `0007`, ditandai setiap scan IMG,
dibersihkan hanya oleh batch penuh), laporan discovery (per arsip per
ekstensi, DFF/TXD resolved/missing, baru ter-resolve dari perbandingan
sebelum/sesudah batch, missing beserta file IDE asal + klasifikasi,
bentrok nama antar-arsip hanya dilaporkan), panel Asset Importer, dan
script `scripts/img-discovery-report.mjs` untuk validasi Windows.
Precedence nama bentrok tidak diubah. Tes regresi fixture multi-IMG
sintetis ditambahkan; di Linux `cargo check --tests` lulus sedangkan
`cargo test` gagal link library Tauri, jadi test Rust belum terjalankan
di sini.

## P6-2. Indeks isi COL dan relasi aset terpadu

**Tujuan:** relasi Model ID → IDE → DFF → TXD → COL yang terlacak ke
sumber asli dan mendukung arsip COL multi-model; link COL tidak lagi 0.

**Desain:**

1. **Migrasi aditif `0007`:** tabel indeks isi COL, mis. `col_models`
   (entry COL asal, nama model, Model ID header, magic/versi,
   body_status, offset dalam arsip, scan asal). Diisi dari
   `col::model_index` yang sudah ada saat scan IMG/impor, bukan dengan
   membaca ulang semua arsip per model.
2. **Relasi COL dari indeks:** `model_assets` kind `col` di-resolve dari
   `col_models` berdasarkan nama model dan/atau Model ID, dengan
   provenance arsip asal tercatat. Aturan cocok nama vs ID dan apa yang
   terjadi bila keduanya menunjuk arsip berbeda ditulis eksplisit dan
   diuji; konflik dilaporkan, tidak dipilih diam-diam.
3. **`find_col_archive` diganti jalur indeks** untuk `model_details`,
   dengan fallback scan lama hanya bila indeks kosong (DB lama), supaya
   perilaku Phase 5 tidak hilang sebelum indeks terisi.
4. **Provenance sampai UI:** `ModelDetails` membawa arsip IMG asal
   DFF/TXD, file/section/baris IDE, arsip COL asal; viewer menampilkan
   itu. Navigasi silang minimal: COL entry → daftar model → viewer;
   IDE missing → viewer bila DFF ada.
5. **TXD:** relasi TXD dicatat dengan tingkat resolusinya
   (IDE/basename/content) supaya content-scan mahal tidak diulang dan
   hasilnya bisa diaudit. Penyatuan penuh resolver TXD ke
   `model_assets` dilakukan hanya bila tidak mengubah hasil Phase 5
   tanpa tercatat.
6. **287 unresolved** diklasifikasikan dari data (tanpa IDE sama sekali,
   IDE ada tetapi kategori opt-in belum diimpor, nama mirip tetapi tidak
   sama) — klasifikasi, bukan pemberian Model ID.

**Tidak dikerjakan:** relasi IPL/placement, TXD parent penuh, hash file
sumber (dicatat sebagai kandidat Phase 7 bila provenance path+scan
terbukti kurang).

**Estimasi:** 4–7 hari (migrasi + indeks + relasi + UI provenance + tes).

**Status implementasi (27 Desember 2026):** selesai di workspace Muse
(branch `phase6-asset-discovery`), **belum terbukti di aset nyata** —
validasi Windows Bent masih menunggu. Catatan nomor migrasi: rencana
menyebut `0007`, tetapi `0007` sudah dipakai P6-1 (`coverage_state`),
jadi indeks COL memakai migrasi aditif **`0008`** (`col_models` +
kolom `resolution`/`provenance`/`col_model_id` di `model_assets`,
`LATEST_VERSION=8`, data lama utuh). Yang terimplementasikan: header
index COL (`col::header_index`, COLL/COL4 unsupported jujur, COL2/COL3
`header-indexed` tanpa klaim body valid) terisi saat scan IMG dan lewat
backfill eksplisit idempoten untuk DB lama; relasi COL dari indeks
dengan aturan tertulis (nama+ID / nama / ID resolved, nama-vs-ID
**konflik** tidak dipilih diam-diam, unsupported dan not-in-index
tercatat per alasan, sibling persis belum-terindeks dipertahankan
berlabel `sibling-entry`); relink tanpa re-impor IDE; `model_details`
jalur indeks dulu dengan fallback scan lama hanya bila indeks kosong;
provenance DFF/TXD/IDE/COL + tingkat TXD (ide/basename/content) sampai
viewer; panel Indeks COL di Asset Importer; navigasi silang COL
entry → viewer dan DFF tanpa IDE → viewer; klasifikasi DFF unresolved
dari data DB saat run (opt-in belum diimpor / nama mirip / tanpa IDE,
tanpa pemberian Model ID); script `scripts/col-index-report.mjs`
(laporan sebelum/sesudah + backfill + relink). Precedence bentrok nama
antar-arsip tetap tidak diputuskan (P6-3) — duplikat identik dicatat di
provenance. Tes fixture sintetis ditambahkan (migrasi 0007→0008,
backfill idempoten, konflik, fallback, provenance, klasifikasi);
`cargo test` di Linux lulus 100/0/26 ignored dengan stub library Tauri
di `/tmp` (tanpa stub, link gagal karena library sistem Tauri tidak
ada), jadi bukti korpus nyata tetap menunggu run Windows Bent.

**Status validasi Windows (27 Desember 2026):** terbukti di aset nyata
Bent (`COL_INDEX_REPORT.md` + `validation/col-index.json`, commit
bukti `ff63d38`). Backfill mengindeks **10.155 model** dari 251/251
entry `.col` (gta3.img 8.255 + gta_int.img 1.900; COL3 9.270, COL2
885, unsupported 0, gagal 0). Link COL naik **0 → 9.359/14.706**
(name+id 5.890, name 2.962, id 507); unresolved 5.347 =
not-in-index 4.044 + konflik nama-vs-ID 1.303. Contoh konflik
menunjukkan header ID COL bergeser sistematis dari Model ID IDE
(sample 100 pertama: selisih −40 pada 78 kasus LAs.IDE, +2 pada 18
kasus LAn2.IDE, sisanya header 0), sedangkan nama model cocok persis —
bukti bahwa nama adalah kunci otoritatif COL dan header ID tidak bisa
dipercaya sendirian; keputusan precedence final tetap P6-3. Sample
not-in-index didominasi peds (98/100) yang memang tidak punya COL.
DFF tanpa IDE kini 755 (naik dari 287 karena gta_int/cutscene/player
ikut ter-scan; 317 cutscene, 286 gta3, 151 player), terklasifikasi
no-ide 624 dan similar-name 131, opt-in 0. `model_details`
bar_gatebar01: legacy-scan 43 ms → jalur indeks name+id 24 ms.

## P6-3. Model ID resolver dan precedence nama

**Tujuan:** konflik 86 Model ID duplikat dan bentrok nama antar-arsip
diselesaikan dengan aturan deterministik yang tercatat, tanpa menghapus
definisi mana pun.

**Desain:**

1. **Aturan precedence tertulis** untuk (a) definisi IDE duplikat dan
   (b) nama entry bentrok antar-arsip. Kandidat faktor, urutan final
   diputuskan bersama Bent sebelum implementasi: kategori IDE
   (map/core/gameplay vs samp/unreferenced), kelengkapan relasi
   (DFF/TXD/COL ter-resolve), urutan discovery `gta.dat`, dan sebagai
   penentu terakhir yang stabil: file + baris. Tidak ada faktor
   "terakhir diimpor menang" tanpa tercatat.
2. **Keputusan tercatat:** hasil resolusi disimpan/diturunkan dengan
   alasan (definisi terpilih + kenapa + definisi lain yang kalah),
   bisa ditampilkan di UI IDE per Model ID konflik. Definisi yang kalah
   tetap ada di `ide_models` dan tetap bisa dilihat.
3. **Satu aturan di semua jalur:** impor, coverage, explorer, viewer,
   studio, exporter memakai resolver yang sama. Tiga perilaku precedence
   berbeda yang ada sekarang diakhiri dan perubahan perilakunya
   didokumentasikan sebagai baseline vs akhir.
4. **Overlap SAMP-vs-map** diputuskan eksplisit sebagai kasus uji
   resolver, bukan pengecualian diam-diam.
5. Sample duplikat di UI diberi pagination/ekspor supaya 86 konflik
   bisa diaudit penuh, bukan 60 pertama.

**Tidak dikerjakan:** menghapus/menggabungkan definisi duplikat,
mengubah Model ID, menebak definisi "yang benar" tanpa aturan.

**Estimasi:** 3–5 hari setelah aturan precedence disetujui Bent.

**Keputusan Bent (27 Desember 2026, final):** (1) COL nama-dulu — nama
model cocok persis di indeks `col_models` dipakai walau header ID
berbeda (selisih tercatat di provenance); header ID hanya bila nama
tidak ketemu. Ini menyelesaikan 1.303 konflik nama-vs-ID P6-2 menjadi
resolved tingkat nama dengan catatan selisih; nama cocok ke beberapa
model berbeda / ID menunjuk model lain tetap tercatat jujur.
(2) Precedence duplikat Model ID IDE dan bentrok nama entry
antar-arsip, urutan penentu: (a) kategori IDE map/core/gameplay di
atas samp/unreferenced; (b) kelengkapan relasi DFF/TXD/COL
ter-resolve; (c) urutan discovery `gta.dat`; (d) penentu terakhir
stabil file + baris (entry: path arsip + index). Definisi/entry kalah
tetap tersimpan dan terlihat, tidak dihapus/digabung.

**Status implementasi (27 Desember 2026):** selesai di workspace Muse
(branch `phase6-asset-discovery`), **belum terbukti di aset nyata** —
validasi Windows Bent masih menunggu. Yang terimplementasikan: modul
`resolver` sebagai satu aturan untuk impor, coverage, explorer,
viewer, studio (lewat explorer), exporter (Model ID dari definisi
pemenang saat objek ditambahkan), konversi GLB, collision, dan relink;
COL nama-dulu di `col_index` (status `conflict` tidak lagi dihasilkan;
selisih header / ID menunjuk model lain / nama multi-model dihitung
dan tercatat); migrasi aditif **`0009`** (kategori + urutan discovery
tercatat saat impor IDE, data lama utuh, baris lama unknown); keputusan
resolusi diturunkan deterministik dari keadaan DB (pemenang + alasan +
faktor penentu + yang kalah) dan tampil di UI IDE per Model ID konflik
dengan pagination penuh + ekspor JSON semua keputusan, plus bentrok
nama antar-arsip dengan pemenang; overlap SAMP-vs-map sebagai kasus uji
eksplisit; script `scripts/resolver-report.mjs` (baseline vs sesudah,
konflik COL tersisa, 86 duplikat, 6 bentrok nama dikenal, determinisme,
JSON + Markdown, exit 2 bila prasyarat tak terpenuhi). Bukti
kategori/discovery: snapshot discovery IDE terakhir (urutan file =
urutan `gta.dat` untuk map), lalu catatan impor 0009, lalu heuristik
path well-known (SAMP/default/txdcut/vehicles/peds), selain itu
unknown (setara samp/unreferenced, discovery tidak diketahui urut
terakhir) — sumber bukti tercatat per definisi. Urutan arsip dari
baris `IMG` gta.dat snapshot; arsip tak terdeklarasi urut sesudahnya
dengan penentu stabil.

**Perubahan perilaku baseline vs akhir (terdokumentasi):** baseline
tiga precedence berbeda — impor `or_insert` tanpa ORDER BY
(non-deterministik), runtime `ORDER BY e.id DESC` (arsip terakhir
di-scan menang), explorer `GROUP BY` arbitrer + viewer definisi
terbaru diimpor — diganti satu aturan resolver di atas. COL baseline
konflik nama-vs-ID tidak resolved; akhir resolved nama-dulu dengan
catatan selisih, jadi link COL naik dan angka coverage berubah hanya
lewat relink/re-impor eksplisit. Entry dari arsip yang scan-nya belum
pernah completed tetap terlihat (seperti runtime lama; impor lama
mengabaikannya). Cache GLB kini berkunci arsip pemenang yang benar-benar
dibaca. Tes fixture sintetis menutup tiap faktor urutan, SAMP-vs-map,
bentrok antar-arsip, definisi kalah tetap ada, jalur-jalur memakai
pemenang sama, migrasi 0008→0009, dan COL nama-dulu (header bergeser,
nama tak ketemu jatuh ke ID, multi-model, unsupported tidak dilewati).

**Status validasi Windows (27 Desember 2026):** terbukti di aset nyata
Bent (`RESOLVER_REPORT.md` + `validation/resolver.json`, commit bukti
`f859104`). Relink nama-dulu: link COL **9.359 → 10.662/14.706**,
konflik tersisa **0** dari 1.303, selisih header tercatat 4.265, ID
menunjuk model lain 1.303, tidak di indeks tetap 4.044. Keputusan
duplikat 86/86 tercatat dan deterministik (dua run identik); temuan
penting: ke-86 duplikat itu baris identik `default.ide` yang terimpor
dua kali (file+baris sama, satu bukti snapshot discovery 54, satu
path-heuristic tanpa discovery), bukan definisi berbeda — pemenang
selalu salinan berbukti snapshot lewat faktor discovery, yang kalah
tetap tersimpan. Bentrok nama antar-arsip 6/6 berkeputusan; urutan
discovery arsip tidak diketahui pada run ini sehingga pemenang
(gta3.img) ditentukan penentu stabil path+index dan dinyatakan apa
adanya. Kategori definisi: map 14.258, gameplay 276, core 172.

## P6-4. Audit mapping compatibility (ekspor Pawn)

**Tujuan:** ekspor Pawn yang akurat terhadap batasan API SA-MP/open.mp
yang benar-benar tersedia: koordinat, rotasi, Model ID, material,
collision.

**Desain:**

1. **Audit dulu, ubah kemudian:** tabel audit per target
   (samp/player/streamer/streamer-ex, SA-MP vs open.mp) — signatur,
   rentang parameter, batas jumlah objek, perilaku model invalid,
   stream/draw distance — diverifikasi dari sumber resmi/include lokal
   Bent, bukan ingatan. Hasil audit menentukan perubahan; tidak ada
   perubahan format sebelum audit disetujui.
2. **Validasi rentang di exporter:** modelId, koordinat non-finite
   (warning, bukan diam-diam 0), rotasi ternormalisasi, world/interior/
   player/area/priority, jarak negatif — ditolak atau diperingatkan
   dengan alasan tercatat di footer ekspor, mengikuti pola skip/warning
   yang sudah ada.
3. **Satu generator:** generator duplikat di viewer disatukan ke
   exporter Studio atau dinyatakan eksplisit sebagai varian dengan
   perbedaan terdokumentasi; perbedaan drawdistance 300.0 vs 0.0 tidak
   boleh tetap ambigu.
4. **Material/collision:** diputuskan berdasarkan audit apakah masuk
   Phase 6 sebagai fitur (model + persistence + inspector + handle
   capture + `SetObjectMaterial`/`SetDynamicObjectMaterial`) atau
   dinyatakan eksplisit belum didukung dengan peringatan ekspor.
   Keputusan ini butuh persetujuan Bent karena menyentuh model scene;
   rencana ini tidak mengasumsikannya.
5. **Kompilasi open.mp** dijalankan nyata (pawncc open.mp lokal Bent)
   sebagai bagian audit, berdampingan dengan pawncc SA-MP yang sudah
   terbukti.
6. Celah test ditutup: Ex area/priority, grup interleaved, modelId 0,
   non-finite, jarak negatif, skipInvisible=false.

**Tidak dikerjakan:** RemoveBuilding, editor material-text penuh, atau
target ekspor baru, kecuali audit + persetujuan Bent menyatakan lain.

**Estimasi:** audit 1–2 hari; perbaikan validasi + penyatuan generator
2–4 hari; material (bila disetujui) estimasi terpisah.

**Status audit (27 Desember 2026):** tahap audit selesai —
`PAWN_COMPATIBILITY_AUDIT.md` (tabel API per target SA-MP vs open.mp
dengan sumber, temuan bug/risiko/ambigu berkode B/R/A, perbandingan
generator viewer vs exporter Studio, bahan keputusan
material/collision, rencana perbaikan terurut). Keputusan Bent
27 Des 2026: audit dulu, material/collision diputuskan setelah
audit. **Menunggu persetujuan Bent** sebelum perubahan format
ekspor, penyatuan generator, atau fitur material; belum ada kode
yang diubah pada tahap ini. Kompilasi open.mp nyata masih
prasyarat yang perlu dicek di PC Bent (pawncc qawno belum
terkonfirmasi ada).

**Keputusan Bent (27 Desember 2026, final):** setuju rekomendasi audit,
jalankan perbaikan langkah 1–5. Default draw distance streamer
disamakan ke 0.0. Material **bukan** fitur tahap ini: dinyatakan
eksplisit belum didukung (peringatan di header ekspor + dialog +
viewer, alternatif audit §5.3) tanpa model scene baru, sebagai tahap
terpisah menunggu keputusan Bent. Collision toggle tidak dibuat.
Target player: Bent belum menjawab literal vs variabel `playerid` —
perilaku Studio sekarang (literal) dipertahankan dan didokumentasikan
di header ekspor/dialog, tidak diubah diam-diam; viewer tetap menulis
variabel `playerid` sebagai konteks tempel eksplisit dari generator
yang sama.

**Status implementasi perbaikan 1–5 (27 Desember 2026):** selesai di
workspace Muse (branch `phase6-asset-discovery`), **validasi Windows
menunggu** — belum terbukti di pawncc/qawno/aset nyata Bent. Yang
terimplementasikan: (1) validasi rentang exporter — non-finite
koordinat/rotasi skip + alasan tercatat (bukan diam-diam 0), modelId 0
skip tercatat, parameter global non-finite error jelas (literal tidak
valid tidak pernah keluar), streamdistance negatif lolos sebagai
static resmi streamer + catatan, drawdistance negatif belum
terverifikasi tidak diemit (default + warning), rotasi ternormalisasi
0–360 + warning perubahan, peringatan MAX_OBJECTS 1000 target
samp/player, koordinat luar map/interior di luar 0–255/id di bawah
-1/stream 0 atau >600/presisi 0 atau ter-clamp/truncation integer
tercatat sebagai warning, rentang yang belum terverifikasi tidak
dikarang batasnya; (2) satu generator bersama `generatePawnCall` di
`src/studio/pawn.ts` dipakai exporter Studio dan viewer (tidak ada
template call Pawn tersisa di `viewer.ts`), default draw streamer
0.0 di keduanya; (3) header ekspor memisahkan Bagian 1 `#include`
(di atas file) vs Bagian 2 panggilan (di dalam `OnGameModeInit`),
plus catatan material/collision belum didukung, literal player, dan
parameter global/singleton Ex; grup interleaved ditandai
`(lanjutan)` tanpa mengubah urutan dokumen; (4) celah test ditutup —
`test-pawn` 39 → 126 check lulus (Ex area/priority, interleaved,
modelId 0, non-finite, jarak negatif, `skipInvisible=false`, batas
1000, header, viewer == Studio, tanpa literal tidak valid);
(5) `scripts/validate-pawn-compile.mjs` diperluas: kompilasi ekspor
nyata (termasuk kasus static/area-priority/draw-distance/normalisasi
rotasi/header baru) dengan pawncc SA-MP Bent dan pawncc open.mp
(qawno via `--qawno`/env/pencarian kandidat terbatas
terdokumentasi, tanpa unduhan); qawno tidak ketemu = hasil SA-MP
tetap dicatat, open.mp ditandai prasyarat belum terpenuhi, exit 2
(`--samp-only` eksplisit menandai dilewati, bukan lulus); versi
include dicatat dari file include. Di Linux script hanya teruji
`--structural-only` (fixture, bukan kompilasi).

**Perubahan perilaku baseline vs akhir (terdokumentasi):** baseline
viewer menulis streamer `300.0, 300.0` dan angka tanpa desimal tetap,
modelId 0 diterima, non-finite ditolak pesan; akhir viewer memakai
generator bersama (streamer `300.000, 0.000`, presisi tetap 3,
validasi sama dengan Studio, modelId 0/non-finite ditolak dengan
alasan tercatat, rotasi ternormalisasi + catatan warning di output).
Baseline Studio mengubah non-finite jadi 0, modelId 0 diekspor,
parameter integer non-finite menghasilkan literal tidak valid, jarak
negatif tanpa catatan, rotasi apa adanya, header `#include` menyatu
dengan instruksi tempel, grup interleaved berheader ulang tanpa
tanda; akhir semua itu diperbaiki/dicatat seperti di atas. Yang
sengaja **tidak** berubah: target player Studio tetap literal,
viewer tetap variabel `playerid`, objek invisible tetap selalu
dilewati dari UI (`skipInvisible` belum diekspos — keputusan produk
A4 masih terbuka), return value tetap tidak ditangkap (A5, menunggu
tahap material), parameter streamer tetap global dan array Ex tetap
singleton (R7 dinyatakan eksplisit, bukan fitur baru).

**Status validasi Windows (27 Desember 2026):** kompilasi nyata
pawncc SA-MP Bent terbukti (`validation/pawn-compile.json`, commit
bukti `13f192c`): 12 ekspor exit 0, 0 error, negative test gagal
seperti diharapkan. Kompilasi open.mp **belum terbukti**: qawno tidak
ditemukan di PC Bent pada lokasi umum yang diperiksa, run memakai
`--samp-only` dan open.mp ditandai skipped-by-flag, bukan lulus.
Material tetap tahap terpisah menunggu keputusan Bent.

## P6-5. UI performance — hierarchy ribuan objek

**Tujuan:** scene ribuan objek tetap responsif tanpa merusak selection,
grouping, undo/redo, inspector.

**Desain:**

1. **Ukur dulu:** benchmark hierarchy/seleksi/undo pada 500/1.000/2.000/
   5.000 objek yang memisahkan biaya render DOM, `syncVisuals`, dan
   rebuild instanced. Intervensi dipilih dari hasil ukur, bukan asumsi
   bahwa DOM satu-satunya bottleneck.
2. **Virtualisasi daftar tergrup:** yang divirtualisasi adalah daftar
   visual yang sama (header grup + baris), tinggi baris dibuat tetap,
   scroll position dan fokus dipertahankan, seleksi dari viewport
   men-scroll baris tujuan ke tampilan.
3. **Kontrak diperbarui sadar:** asersi `rows === objectCount` di
   validasi diganti asersi virtualisasi (baris ter-render terbatas,
   total logis benar, item tak ter-render tetap terseleksi/ter-undo
   dengan benar).
4. **Rebuild parsial** untuk seleksi/history bila pengukuran
   membenarkannya, tanpa mengubah semantik command undo/redo.
5. Range-select dan header grup interaktif hanya bila tidak mengganggu
   virtualisasi; keduanya fitur baru, bukan syarat Phase 6.

**Tidak dikerjakan:** menulis ulang studio, mengganti framework UI,
virtualisasi Object Library (sudah terpaginasi).

**Estimasi:** pengukuran 1 hari; virtualisasi + tes 3–6 hari tergantung
hasil ukur.

**Status implementasi (27 Desember 2026):** selesai di workspace Muse
(branch `phase6-asset-discovery`), **belum terbukti di Windows/WebView2**
— validasi Bent menunggu (perintah di bawah). Keputusan Bent 27 Des
2026: lanjut P6-5, ukur dulu, intervensi dari hasil ukur. Range-select
dan header grup interaktif **tidak** dikerjakan (bukan syarat, tidak
mengganggu virtualisasi). Backend Rust tidak disentuh; tidak ada
dependensi baru.

**Hasil ukur Linux (baseline, sebelum intervensi)** —
`scripts/bench-hierarchy.mjs`, Node 24.22.1, median pengulangan,
viewport hierarchy 360 px, overscan 8. Keterbatasan jujur: tidak ada
jsdom di dependensi dan tidak ada yang diinstal; builder baris asli
berjalan di atas DOM palsu minimal (createElement/addEventListener/
appendChild), jadi angka render adalah biaya konstruksi
elemen+handler saja — **batas bawah** tanpa layout/style/paint
WebView2. Hitungan elemen/handler eksak. `syncVisuals`/flush/seleksi/
undo memakai kode asli `three/studio.ts` + model/commands/history
headless (stub pola test-phase5). Angka Windows **tidak** diklaim dari
sini.

| Objek | Render penuh (baseline) | Elemen/handler | Render window | Seleksi (logika) | syncVisuals + flush | Command undo |
|---|---|---|---|---|---|---|
| 500 | ±2,7 ms | 4.002 / 3.000 | ±0,11 ms (28 baris, 226 el) | ±0,03 ms | ±0,8–1,5 ms | <0,01 ms |
| 1.000 | ±3,9 ms | 8.002 / 6.000 | ±0,11 ms | ±0,03 ms | ±1,7–2,0 ms | ±0,01 ms |
| 2.000 | ±8,0 ms | 16.002 / 12.000 | ±0,11 ms | ±0,04 ms | ±2,5 ms | ±0,01 ms |
| 5.000 | ±33–51 ms | 40.002 / 30.000 | ±0,11–0,22 ms | ±0,10 ms | ±10,4–14,5 ms | ±0,05–0,09 ms |

Kesimpulan ukur: konstruksi DOM hierarchy mendominasi jalur
seleksi/undo (undo+render penuh ±2,0/4,0/8,2/22,5 ms vs undo+window
±0,15/0,17/0,25/0,8–1,1 ms, belum termasuk layout/paint browser yang
hanya menambah biaya baseline); logika seleksi dan command undo
sendiri murah (<0,1 ms). Biaya terbesar berikutnya adalah
`syncVisuals` penuh + rebuild instanced pada setiap mutasi history
(±10–14 ms di 5.000), jadi rebuild parsial **terbukti perlu** dan
dikerjakan terbatas (di bawah).

**Yang terimplementasikan:**

1. **Virtualisasi daftar tergrup** (`src/studio/hierarchy.ts` murni +
   wiring di `src/views/studio.ts`): daftar visual sama persis
   (header grup urutan first-appearance, item urutan dokumen di dalam
   grup), tinggi tetap baris 30 px / header 26 px (CSS diselaraskan),
   hanya window terlihat + overscan 8 yang ada di DOM, spacer menjaga
   geometri scrollbar. Scroll position dipertahankan saat rebuild,
   fokus baris/tombol dipulihkan setelah rebuild (item keluar window
   → fokus ke container list, item terhapus tidak mencuri fokus),
   seleksi tunggal/viewport-picking/duplikat tunggal men-scroll baris
   tujuan ke tampilan, multi-select tidak melompat. Item tak
   ter-render tetap terseleksi/ter-undo/inspector-nya benar karena
   state hidup di `SceneDoc`/commands, bukan DOM. Object Library
   tidak disentuh.
2. **Rebuild parsial history** (dibenarkan pengukuran): command
   melaporkan `affectedIds`; ≤64 id hanya visual itu yang di-sync
   (`Studio3D.updateItemVisual`, slot instanced diperbarui in-place,
   boundingSphere di-null-kan agar picking tidak basi), rename/grup
   tanpa sync visual, sisanya (termasuk addMany besar) fallback
   `syncVisuals()` penuh. Semantik command undo/redo tidak berubah.
   Bench: sync parsial+flush ±0,01–0,10 ms vs ±0,8–14,5 ms penuh.
3. **Kontrak validasi diperbarui sadar:** asersi lama
   `rows === objectCount` di `validate-studio.mjs` diganti asersi
   virtualisasi (total logis benar, baris ter-render terbatas dan
   sama dengan `hierarchyInfo().renderedRows`, baris terseleksi
   ter-render); `validate-scale.mjs` mencatat `hierarchy` per count
   dan mengasersi `renderedRows < 200` untuk count ≥1.000.
4. **Pembanding baseline vs akhir di build yang sama:** debug hook
   `setHierarchyVirtualization(false)` me-render semua baris (perilaku
   pra-P6-5) khusus untuk pengukuran; `hierarchyInfo()`,
   `scrollHierarchyTo()`, `revealHierarchy()`,
   `measureHierarchyRender()`, `measureSyncVisuals()` memisahkan
   biaya render/sync/flush di WebView2.
5. **Tes regresi** `scripts/test-hierarchy.mjs` (45 check): urutan
   tergrup interleaved, window/spacer/clamp, reveal, seleksi +
   transform/delete undo-redo item tak ter-render di 5.000 objek,
   kontrak `affectedIds`/`affectsVisuals`, builder baris (8 elemen/6
   handler seperti semula), `updateItemVisual` in-place.

**Baseline vs akhir (perilaku):** baseline semua baris hierarchy ada
di DOM dan dibangun ulang tiap seleksi/history (40.002 elemen di
5.000 objek), scroll/fokus hilang saat rebuild, `syncVisuals` penuh
tiap mutasi. Akhir: ±28 baris ter-render (viewport 360 px; selalu
<200 pada viewport wajar), total logis tetap benar, scroll/fokus
dipertahankan, seleksi tunggal ter-reveal, sync parsial untuk mutasi
kecil. Yang sengaja tidak berubah: urutan visual tergrup, markup/
handler baris, semantik selection (Shift/Ctrl toggle, bukan range),
grouping string datar, undo/redo command limit 250, inspector,
Object Library terpaginasi.

**Hasil tes Linux (27 Desember 2026):** `npm run build` lulus
(peringatan chunk >500 kB lama tetap ada), `test:coords` 21/21,
`test:pawn` 126/126, `test:phase5` 41/41, `test:hierarchy` 45/45.
Cargo tidak dijalankan karena backend tidak disentuh.

**Validasi Windows untuk Bent (belum dijalankan):** prasyarat aplikasi
Tauri build branch ini berjalan dengan
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`
dan entry `bistrobar.dff` tersedia (sama seperti validate-scale).
PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
disimpan); pakai scene sekali pakai.

```
npm run validate:hierarchy
npm run validate:scale
```

`validate:hierarchy` mengukur 500/1.000/2.000/5.000 baseline vs
virtualisasi di WebView2 (render, elemen DOM, seleksi+reveal,
undo/redo, scroll, syncVisuals vs flush, draw call/FPS) dan menguji
fungsional di count terbesar (seleksi/inspector/undo/delete item tak
ter-render, grouping, scroll/fokus bertahan, event scroll asli).
Exit 0 lulus, 1 asersi gagal, 2 prasyarat CDP/build tidak terpenuhi
tanpa laporan. Bukti yang dikirim balik:
`validation/hierarchy-validation.json` +
`validation/hierarchy-5000.png`, dan untuk regresi Phase 5
`validation/scale-validation.json`. Sampai bukti itu ada, P6-5
berstatus terimplementasi + teruji headless, **bukan** terbukti
cepat di WebView2.

**Status validasi Windows (27 Desember 2026):** terbukti di WebView2
Bent (`validation/hierarchy-validation.json`, commit bukti
`c23ff2f`), failures 0 di semua ukuran. Di 5.000 objek: render
hierarchy **248,8 → 1,0 ms**, elemen DOM 40.001 → 154 (19 baris
ter-render), seleksi 229,8 → 2,5 ms, undo 235,6 → 3,1 ms, scroll
1,3 ms. Di 2.000: render 90,8 → 2,2 ms, seleksi 89,8 → 3,2 ms,
undo 111,8 → 3,7 ms. Scale benchmark tetap sehat (draw call 13,
FPS 101/71/51 di 500/1.000/2.000).

## P6-6. In-game validation terisolasi

**Tujuan:** membuktikan objek hasil ekspor benar-benar tampil dan
berperilaku benar di game, sejauh bisa dibuktikan tanpa menyentuh
server produksi.

**Desain:**

1. **Pagar Phase 5 dipertahankan penuh:** server hanya dari salinan
   `%TEMP%`, port uji, `announce 0`, `bind 127.0.0.1`, penolakan
   `SERVER_SAMP_CEF`/path produksi, aset read-only, cleanup sendiri.
2. **Perluasan otomasi server-side:** target streamer/player/Ex dan
   server open.mp diuji setara runtime Phase 5 (objek diterima,
   posisi/rotasi cocok, model invalid ditolak/dilaporkan), tetap
   berlabel bukti server-side.
3. **Bukti visual terstruktur manual:** protokol screenshot in-game
   yang ditentukan di muka (scene uji baku dari ekspor aplikasi, posisi
   kamera/koordinat catat, checklist: objek tampil, orientasi benar,
   tekstur benar, collision terasa saat didekati, streaming saat
   menjauh/mendekat). Screenshot + catatan Bent adalah bukti visual;
   tidak diklaim sebagai otomasi.
4. **Pemisahan label bukti** di laporan: server-side otomatis, visual
   manual terstruktur, dan yang tetap belum teruji dinyatakan apa
   adanya.

**Tidak dikerjakan:** automasi client GTA, menyentuh server produksi,
mengubah konfigurasi Windows/client Bent di luar salinan uji.

**Estimasi:** otomasi server-side 2–4 hari; protokol visual 0,5 hari +
waktu Bent menjalankan.

**Status implementasi (27 Desember 2026):** selesai di workspace Muse
(branch `phase6-asset-discovery`), **belum terbukti in-game** —
validasi Windows + visual Bent menunggu. Persetujuan Bent 27 Des 2026:
lanjut P6-6. Yang terimplementasikan: logika murni
`scripts/lib-runtime.mjs` + orkestrasi `scripts/validate-runtime.mjs`
diperluas dari target `samp` Phase 5 ke empat target dengan label
bukti terpisah — ekspor nyata per target via CDP (fixture berlabel
bila CDP absen, peringatan scene Studio dibersihkan), panggilan ekspor
verbatim di gamemode salinan `%TEMP%` (pagar Phase 5 utuh: bind
127.0.0.1, `announce 0`, port uji, penolakan `SERVER_SAMP_CEF` untuk
semua flag path termasuk `--streamer-plugin`/`--streamer-include`/
`--omp-dir`, hanya `plugins/streamer.dll` disalin dari folder plugins,
cleanup sendiri), baca-balik posisi/rotasi per target
(`GetObjectPos/Rot`, `GetPlayerObjectPos/Rot`,
`GetDynamicObjectPos/Rot` + `IsValid*`, toleransi 1e-3, rotasi modulo
360), dan protokol visual manual `IN_GAME_VALIDATION_PROTOCOL.md`
(scene baku 8 objek per lane samp/streamer/player, viewpoint
`/v1`–`/v5`/`/far`/`/near`/`/pos`, checklist tampil/orientasi/
tekstur/collision/streaming/stabilitas, format screenshot + catatan).
Mode `--prepare-visual` menyiapkan scene + server salinan untuk Bent
connect lokal dan berhenti dengan Enter/Ctrl+C; bukti visual tetap
screenshot + catatan Bent, tidak diklaim otomasi, tidak ada automasi
client GTA. Backend Rust dan perilaku exporter tidak disentuh.

**Batas bukti per target (jujur, sesuai audit):** `samp`/`streamer`/
`streamer-ex` diasersikan server-side (objek diterima + baca-balik
cocok) **bila** prasyaratnya ada — streamer/Ex butuh plugin
`streamer.dll` + `streamer.inc` di folder server Bent; bila tidak ada,
keduanya `prerequisite-missing` berlabel dan exit 2 (bukan gagal
palsu, bukan lulus palsu), `--samp-only` mereproduksi lingkup Phase 5
sebagai `skipped-by-flag`. `player` tanpa client terhubung hanya
**observasi**: `CreatePlayerObject` untuk playerid 0 +
`IsPlayerConnected(0)` dicatat apa adanya, tidak dihitung lulus/gagal;
bukti tampil untuk player terhubung hanya dari protokol visual (objek
dibuat di `OnPlayerConnect`). Probe model invalid (0/-1/999999 per
target, di server salinan sesudah penanda DONE) adalah observasi
perilaku server yang belum terverifikasi di audit, bukan asersi
perilaku resmi; exporter tetap menolak modelId 0. Server open.mp
opsional lewat `--omp-dir` hanya bila binary ada di PC Bent (qawno
terbukti tidak ada di lokasi umum pada P6-4; tidak diasumsikan, tidak
diunduh): salinan temp terpisah, `config.json` asal dioverride nilai
pagar (announce false, bind 127.0.0.1, port uji, max_players 1) dan
tidak difabrikasi dari nol — tanpa binary/config statusnya
`prerequisite-missing`/`not-requested`. Exit code jujur 0/1/2:
failure mengalahkan prasyarat hilang mengalahkan lulus.

**Tes Linux (27 Desember 2026):** `test:runtime` baru 91/91 (penolakan
path produksi semua flag, penyusunan gamemode per target + urutan
probe, parsing log, label fixture/prerequisite-missing/observed,
config fence, gamemode visual), build + test-coords/pawn/phase5/
hierarchy tetap lulus (angka persis di laporan implementasi), jalur
gagal-aman script teruji di Linux (semua flag path produksi ditolak
exit 2 sebelum cek platform). Tidak ada server yang dijalankan dari
Linux.

**Validasi Windows untuk Bent (belum dijalankan):** prasyarat aplikasi
Tauri branch ini berjalan dengan
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`
dan entry `flowera.dff` tersedia. PERINGATAN: scene Studio yang
terbuka dibersihkan script (tidak disimpan); pakai scene sekali pakai.

```
npm run validate:runtime
npm run validate:runtime -- --prepare-visual
```

Run pertama: otomasi server-side 4 target (exit 2 bila plugin streamer
tidak ada di `D:\Projects\GM_MAPPING\plugins\streamer.dll` — hasil
samp/player tetap tercatat; beri `--streamer-plugin`/`--streamer-include`
bila lokasinya lain, atau `--samp-only` untuk lingkup Phase 5;
`--omp-dir <path>` hanya bila server open.mp memang ada). Bukti yang
dikirim balik: `validation/runtime-validation.json`. Run kedua:
protokol visual manual `IN_GAME_VALIDATION_PROTOCOL.md` — connect
`127.0.0.1:7911`, checklist per lane, screenshot
`validation/in-game/<tanggal>-<lane>-<cek>.png` + catatan + manifest
`validation/in-game-visual-scene.json`. Sampai bukti itu ada, P6-6
berstatus terimplementasi + teruji headless, **bukan** terbukti
in-game.

**Status validasi Windows (27 Desember 2026):** otomasi server-side
**passed** di PC Bent — samp/streamer/streamer-ex passed, player
observed tanpa client, fixture false, 12 probe model invalid selesai,
failures 0. Run visual pertama **gagal** (video Bent): scene di
sekitar origin (x 0..24, lane y 0/20/40, z=1, spawn 9,-12,1.5) berada
di bawah permukaan tanah daerah farm, karakter jatuh menembus map,
objek flowera kecil terlihat melayang, checklist visual tidak bisa
dijalankan. Perbaikan pertama: scene dipindah ke apron Los Santos
International Airport (base 1600,-2300, groundZ 13.5 dari anchor
spawn bandara terdokumentasi, margin objek +0.5/pemain +1.5, teleport
eksplisit bukan SetPlayerPosFindZ yang terdokumentasi gagal untuk
tujuan jauh), model visual default diganti bar_gatebar01 #966 yang
terbukti ada. Run visual kedua (27 Desember 2026, video Bent) juga
**gagal**: base (1600,-2300) ternyata di dalam gedung terminal,
objek tertanam di dinding dan hanya kotak merah kecil terlihat,
checklist tidak bisa dinilai — anchor spawn membuktikan bandaranya,
bukan tanah terbukanya. Perbaikan kedua: base dipindah ke garis
tengah landasan pacu selatan 09R/27L (1500,-2593, groundZ 13.5;
ujung landasan 1396..2074 di y=-2593 dan terminal sekitar y=-2286
terdokumentasi dari data chart/IPL, lane y+0/+20/+40 dan objek jauh
x+450 tetap di area terbuka landasan/antara-landasan), jarak antar
objek 10 m dan viewpoint didekatkan untuk palang 7,27 m. Run visual
ketiga (27 Desember 2026, video Bent) **berhasil**: objek palang
berdiri bebas di landasan, variasi orientasi dan objek melayang
terlihat, teleport /far dan /near bekerja; Bent menyatakan hasilnya
"cocok" untuk checklist visual. P6-6 terbukti server-side otomatis
dan visual manual terstruktur; open.mp tetap belum terbukti
(qawno/binary tidak ada).

## P6-7. COLL/COL4 research

**Tujuan:** menentukan apakah COLL v1 dan COL4 bisa didukung dengan
bukti, tanpa klaim sebelum parser + validasi korpus tersedia.

**Desain:**

1. **Kumpulkan populasi sampel dulu:** COLL dari `models/coll/*.col`
   (14 entry tercatat) dan pencarian sampel COL4 di seluruh arsip yang
   ter-discovery di P6-1. Bila COL4 tidak ditemukan di instalasi Bent,
   hasil risetnya adalah "tidak ada sampel, tetap unsupported" — itu
   hasil yang sah.
2. **Standar bukti sama seperti COL2/COL3:** walk tiling exact atas
   seluruh populasi, field header/body diterima hanya bila seluruh
   populasi cocok atau pengecualian bisa dijelaskan, konstanta
   diverifikasi terhadap data, bukan disalin dari ingatan/dokumentasi
   pihak ketiga tanpa pembuktian lokal.
3. **Dokumen riset dulu** (`COLL_COL4_RESEARCH.md` atau tambahan
   `COL_FORMAT_RESEARCH.md`): layout terverifikasi, yang belum, dan
   keputusan lanjut/tidak. Parser hanya ditulis bila dokumen riset
   menyatakan bukti cukup dan Bent menyetujui.
4. Bila parser ditulis: status unsupported diganti bertahap per versi,
   validasi korpus penuh wajib, dan geometri yang belum terverifikasi
   tetap tidak digambar.

**Tidak dikerjakan:** decoder tebakan, mengunduh sampel/aset dari
internet, mengklaim dukungan dari dokumentasi eksternal saja.

**Estimasi:** riset 2–5 hari tergantung sampel; parser (bila layak)
estimasi terpisah setelah riset.

**Status implementasi (27 Desember 2026):** parser COLL v1
terimplementasi, **klaim dukungan menunggu validasi korpus Windows
Bent**. Keputusan Bent (27 Desember 2026): parser COLL v1 tetap dibuat
meski populasinya hanya 14 entry legacy `models/coll/*.col` (8 ped,
`airtrain`, 5 senjata/proyektil; bukan objek map) dan COL4 0 entry dari
8.269 ter-scan (gta3.img + models/coll). Yang terimplementasikan:
dokumen riset `COLL_COL4_RESEARCH.md` (populasi, layout COLL v1 per
field dari dokumentasi format publik dengan URL + tanggal akses, tiap
konstanta/offset ditandai belum terverifikasi lokal); parser COLL v1 di
`col.rs` (header 0x48, body sekuensial count u32 sphere/box/vertex/face,
tiling exact wajib, malformed dilaporkan tanpa geometri karangan,
indeks header `header-indexed` sehingga relasi nama-dulu P6-3
memperlakukannya supported; COL4 tetap `unsupported: COL4` jujur);
test fixture sintetis berlabel sintetis + regresi COL2/COL3; script
validasi Windows `scripts/validate-coll-col4.mjs`
(`npm run validate:coll-col4`, file langsung read-only tanpa CDP/DB)
yang me-walk seluruh populasi COLL dari `models/coll/*.col` dan mencari
COL4 di 6 arsip ter-discovery P6-1, laporan JSON + Markdown, exit
0/1/2 jujur. Baris indeks lama `unsupported: COLL v1` di DB berubah
hanya setelah scan ulang/backfill + relink. P6-7 baru boleh dinyatakan
selesai terbukti setelah script itu lulus di instalasi asli Bent
(seluruh COLL tiling exact; total COL4 per arsip tercatat, 0 pun sah
asal ter-scan sungguhan).

**Status run korpus pertama + koreksi (27 Desember 2026):** run Bent
menghasilkan COLL 7/14 tiling exact dan **COL4 0 di 6/6 arsip**
(bukti commit `5240850`). Diagnosis (`COLL_COL4_RESEARCH.md` §6):
layout section COLL terbukti tiling exact pada entry tidak korup;
asersi flag surface sphere 0/1 salah untuk ped COLL (nilai 2..12
berpola per indeks sphere) dan dicabut khusus COLL; kegagalan lain
adalah korupsi asli `peds.col` yang terdokumentasi (cop box count 133,
playert/mwat indeks face, male01/fatmale02/b_wom1 header kehilangan
satu byte) dan populasi sebenarnya lebih dari 14 karena walk berhenti
di male01 (file 21.477 byte, walk berhenti di 6.196). Parser dan
script dikoreksi: walk resync ke entry masuk akal berikutnya dengan
event tercatat, entry korup tetap malformed tanpa geometri, script
mengklasifikasi known-corrupt hanya bila nama+sumber+pola masalah
cocok, dan kriteria lulus direvisi menjadi seluruh entry tidak korup
tiling exact + tidak ada malformed di luar pola korup terdokumentasi +
walk mencapai akhir file + COL4 0. Klaim final menunggu run ulang
Bent dengan koreksi ini.

**Status run ulang kedua (27 Desember 2026):** populasi penuh terbaca
**36 entry COLL, 30 tiling exact, 5 known-corrupt, 1 malformed lain,
3 resync, COL4 0 di 6/6 arsip**, exit 1 (bukti commit `fb4700f`).
Malformed lain itu `fatmale02` missing-byte yang namanya terbaca
rusak sehingga pencocokan nama persis tidak kena; klasifikasi
known-corrupt untuk entry missing-byte kini memakai prefix nama
terdokumentasi + sumber `peds.col` + pola masalah bounding, tanpa
melonggarkan tiling/asersi lain dan tanpa mengklasifikasi entry
sehat. Klaim final menunggu run ulang terakhir Bent.

## Yang sengaja tidak dikerjakan di Phase 6

- Menghapus/menggabungkan definisi IDE duplikat atau entry IMG duplikat.
- Memberi Model ID ke DFF tanpa IDE, atau membuat aset pengganti.
- IPL/placement import, TXD parent penuh, skinned mesh, export selain
  GLB/Pawn, FTS5, packaging/auto-update (tertunda dari rencana lama,
  di luar 7 tujuan).
- Automasi client GTA in-game.
- Dependensi baru apa pun tanpa persetujuan Bent; virtualisasi dan
  resolver dirancang dengan stack yang ada.

## Risiko regresi terbesar (lintas item)

1. **Precedence senyap berubah** saat multi-IMG aktif (P6-1/P6-3):
   model mengambil aset dari arsip lain tanpa terlihat. Mitigasi: aturan
   deterministik + laporan bentrok + baseline vs akhir.
2. **Angka coverage berubah tanpa jejak** (P6-1/P6-2): status basi dan
   urutan scan/impor. Mitigasi: invalidasi eksplisit + laporan discovery
   yang menyatakan kategori dan urutan.
3. **Kontrak DOM hierarchy** (P6-5): seleksi/undo untuk item tak
   ter-render. Mitigasi: ukur dulu, asersi validasi diperbarui sadar,
   tes selection/grouping/undo/inspector pada skala besar.
4. **Format ekspor berubah** (P6-4): mematahkan alur kerja user.
   Mitigasi: audit + persetujuan sebelum perubahan format, test
   pembanding output.
5. **Lingkungan uji menyentuh produksi** (P6-6): mitigasi pagar salinan
   terisolasi Phase 5 dipertahankan penuh.
6. **Geometri tebakan** (P6-7): mitigasi riset mendahului parser,
   unsupported tetap jujur.

Kriteria keberhasilan terukur dan validasi Windows per item ada di
`PHASE_6_VALIDATION_PLAN.md`.
