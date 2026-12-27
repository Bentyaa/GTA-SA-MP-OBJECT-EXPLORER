# PHASE_6_REPORT.md — Asset Intelligence & Mapping Compatibility

> Laporan hasil Phase 6, 27 Desember 2026. Branch
> `phase6-asset-discovery`, **belum di-merge ke `main`** atas keputusan
> Bent (tahan di branch). Angka di bawah dari run Windows Bent dengan
> aset GTA asli, WebView2, pawncc, dan server terisolasi; hasil
> sintetis/headless Linux selalu dilabeli terpisah dan tidak dihitung
> sebagai bukti aset nyata. Rencana: `PHASE_6_PLAN.md`; analisis awal:
> `PHASE_6_GAP_ANALYSIS.md`; kriteria validasi:
> `PHASE_6_VALIDATION_PLAN.md`.

## Ringkasan eksekutif

Phase 6 tuntas 7 dari 7 item, semuanya tervalidasi di Windows Bent.
Tiga temuan terbesarnya: aset interior yang hilang di Phase 5 ternyata
ada di `gta_int.img` yang belum pernah di-scan; link COL yang 0
sepanjang Phase 5 naik menjadi 10.662/14.706 setelah isi arsip COL
diindeks dan aturan nama-dulu diterapkan; dan hierarchy 5.000 objek
turun dari render 248,8 ms menjadi 1,0 ms. Ekspor Pawn diaudit lalu
diperbaiki dan 12 ekspor terkompilasi pawncc SA-MP asli; objek hasil
ekspor terbukti tampil in-game lewat protokol visual terstruktur.
Parser COLL v1 dibuat atas keputusan Bent dan lulus validasi korpus
(30/36 entry tiling exact, 6 sisanya korupsi asli `peds.col` yang
terdokumentasi); COL4 tidak ditemukan satu pun di 6 arsip ter-scan dan
tetap unsupported tanpa sampel. Yang belum terbukti dinyatakan apa
adanya di bagian sisa pekerjaan: kompilasi open.mp (qawno tidak ada)
dan fitur material (ditunda atas keputusan Bent).

Aturan keamanan Bent ditegakkan sepanjang phase: fitur Phase 1–5 tidak
dihapus, aset GTA asli hanya dibaca, `D:\SERVER_SAMP_CEF` dan produksi
tidak disentuh, tidak ada unduhan dependensi/aset, tidak ada Model ID
atau aset karangan, duplikat tidak dihapus tanpa provenance, migrasi
aditif (`0007` coverage, `0008` indeks COL, `0009` resolver), dan
setiap perubahan punya tes regresi.

## Hasil per item

| Item | Hasil | Bukti Windows |
|---|---|---|
| P6-1 Discovery multi-IMG | 6 arsip terdeteksi dari `gta.dat` + `models/*.img`; scan 5 arsip baru + re-impor 57 IDE. DFF missing 1.974 → 73, TXD missing 2.025 → 129; sisa 202 tidak ada di arsip ter-scan maupun file lepas (default.ide 132, veh_mods.IDE 48, peds.ide 22), dicatat apa adanya. Bentrok nama antar-arsip 6, dilaporkan untuk P6-3. | `IMG_DISCOVERY_REPORT.md`, `validation/img-discovery.json` (commit `4f54b6b`) |
| P6-2 Indeks isi COL + relasi | Tabel `col_models` (migrasi `0008`) + backfill idempoten: 10.155 model dari 251/251 entry `.col` (gta3 8.255 + gta_int 1.900). Link COL 0 → 9.359/14.706; 1.303 konflik nama-vs-ID membuktikan header ID bergeser sistematis (−40 pada 78/100 sample LAs.IDE, +2 pada 18 LAn2.IDE) dan nama adalah kunci yang benar. Provenance DFF/TXD/IDE/COL sampai UI. | `COL_INDEX_REPORT.md`, `validation/col-index.json` (`ff63d38`) |
| P6-3 Resolver + precedence | Satu aturan deterministik di semua jalur (impor, coverage, explorer, viewer, studio, exporter, GLB, collision, relink). COL nama-dulu: link 9.359 → 10.662/14.706, konflik 1.303 → 0, selisih header 4.265 tercatat. 86 duplikat Model ID terbukti baris identik `default.ide` terimpor dua kali, bukan definisi berbeda; yang kalah tetap tersimpan. Bentrok nama 6/6 berkeputusan; dua run identik. | `RESOLVER_REPORT.md`, `validation/resolver.json` (`f859104`) |
| P6-4 Audit Pawn + perbaikan 1–5 | Audit per target samp/player/streamer/streamer-ex (`PAWN_COMPATIBILITY_AUDIT.md`, temuan berkode B/R/A). Perbaikan: validasi rentang (non-finite/modelId 0 di-skip tercatat, bukan diam-diam 0; literal tidak valid tidak pernah keluar), satu generator bersama Studio+viewer, draw distance streamer disamakan 0.0, header ekspor dua bagian, test-pawn 39 → 126 check. | 12 ekspor terkompilasi pawncc SA-MP asli, 0 error, negative test gagal seperti diharapkan (`validation/pawn-compile.json`, `13f192c`) |
| P6-5 Hierarchy virtualization | Diukur dulu, lalu virtualisasi daftar tergrup + rebuild parsial history (≤64 id). Di 5.000 objek: render 248,8 → 1,0 ms, DOM 40.001 → 154 elemen, seleksi 229,8 → 2,5 ms, undo 235,6 → 3,1 ms. Scale tetap sehat: draw call 13, FPS 101/71/51 di 500/1.000/2.000. | `validation/hierarchy-validation.json` + `scale-validation.json` (`c23ff2f`), failures 0 |
| P6-6 In-game terisolasi | Otomasi server-side salinan `%TEMP%` (pagar Phase 5 utuh): samp/streamer/streamer-ex passed, player observed tanpa client, `fixture: false`, 12 probe model invalid selesai. Protokol visual manual berhasil pada run ketiga (landasan pacu selatan bandara LS), Bent menyatakan "cocok". | `validation/runtime-validation.json` + manifest visual (`588fe92`), video Bent |
| P6-7 Parser COLL + riset COL4 | Parser COLL v1 tiling exact + walk resync tercatat; populasi asli 36 entry (bukan 14 — walk lama berhenti di entry korup), 30 tiling exact, 6 known-corrupt korupsi asli `peds.col`, 0 malformed lain. COL4 0 entry di 6/6 arsip, tetap unsupported tanpa sampel. | `COLL_COL4_VALIDATION_REPORT.md`, `validation/coll-col4-validation.json` (`b1974e9`), exit 0 |

## Angka sebelum / sesudah

| Metrik | Awal Phase 6 (Phase 5) | Akhir Phase 6 |
|---|---|---|
| DFF missing | 1.974 | 73 |
| TXD missing | 2.025 | 129 |
| Link COL | 0/14.706 | 10.662/14.706 |
| Konflik COL nama-vs-ID | belum terlihat | 1.303 ditemukan → 0 tersisa |
| Duplikat Model ID | 86, belum dijelaskan | 86/86 berkeputusan, terbukti baris identik |
| Test ekspor Pawn | 39 check | 126 check, 12 ekspor terkompilasi asli |
| Render hierarchy 5.000 objek | 248,8 ms, 40.001 elemen DOM | 1,0 ms, 154 elemen |
| Bukti in-game | objek diterima server saja | + visual manual terstruktur cocok |
| COLL v1 | unsupported | parser terbukti korpus 30/36 + 6 korup terdokumentasi |
| COL4 | belum dicari | 0 sampel di 6/6 arsip, unsupported jujur |

Angka Linux (sintetis/headless, bukan bukti aset nyata): build lulus;
test JS coords 21, pawn 126, phase5 41, hierarchy 45, runtime 100;
`cargo test` 119 lulus/0 gagal/26 ignored dengan stub library Tauri
hanya untuk linking (library sistem Tauri tidak ada di lingkungan
Linux; tanpa stub link gagal). Pengukuran hierarchy Linux memakai DOM
palsu minimal dan berstatus batas bawah; angka WebView2 Windows di
atas yang berlaku.

## Keputusan Bent yang membentuk hasil

1. **Resolver nama-dulu (P6-3).** Nama model COL yang cocok persis
   menang walau header ID berbeda, selisih tercatat; header ID hanya
   bila nama tidak ketemu. Precedence duplikat/bentrok: kategori IDE →
   kelengkapan relasi → urutan discovery `gta.dat` → file+baris stabil,
   yang kalah tidak dihapus.
2. **Audit dulu, material kemudian (P6-4).** Material tidak dijadikan
   fitur Phase 6; dinyatakan eksplisit belum didukung dengan peringatan
   ekspor. Draw distance streamer disamakan ke 0.0. Target player
   Studio tetap literal (keputusan literal vs `playerid` masih terbuka,
   perilaku lama tidak diubah diam-diam).
3. **Parser COLL tetap dibuat (P6-7)** meski populasinya hanya entry
   legacy ped/kendaraan/senjata, bukan ditutup sebagai riset saja.
4. **Tahan merge.** Branch `phase6-asset-discovery` tidak di-merge ke
   `main` sampai Bent memutuskan; laporan ini tidak mengubah itu.

## Kegagalan yang dicatat jujur

- **Scene visual P6-6 gagal dua kali** sebelum berhasil, keduanya
  kesalahan desain scene, bukan ekspor: run pertama di sekitar origin
  berada di bawah permukaan tanah (karakter jatuh menembus map); run
  kedua di apron bandara LS ternyata di dalam gedung terminal (objek
  tertanam di dinding). Run ketiga di garis tengah landasan pacu
  selatan 09R/27L berhasil. Detail dan sumber koordinat di
  `IN_GAME_VALIDATION_PROTOCOL.md`.
- **Korupsi asli `peds.col` (P6-7).** Enam entry korup di file game
  itu sendiri, cocok dengan korupsi terdokumentasi komunitas:
  `cop` box count 133, `playert`/`mwat` indeks face korup, dan
  `male01`/`fatmale02`/`b_wom1` header kehilangan satu byte. Entry
  korup tetap malformed tanpa geometri; tidak ada byte yang disisipkan
  atau diperbaiki diam-diam. Asersi awal flag surface sphere 0/1 juga
  terbukti salah untuk ped COLL (nilai 2..12 berpola ID bagian tubuh)
  dan dicabut khusus COLL berdasarkan bukti korpus.
- **Precedence lama tidak deterministik** (tiga perilaku berbeda antar
  jalur) dan **link COL 0** adalah cacat bawaan yang ditemukan dan
  diperbaiki phase ini, bukan ditutupi.

## Sisa pekerjaan di luar Phase 6

- **Kompilasi open.mp belum terbukti**: qawno tidak ditemukan di PC
  Bent pada lokasi umum yang diperiksa; hasil ditandai
  skipped/prerequisite-missing, bukan lulus. Script siap menjalankannya
  bila qawno ada.
- **Fitur material/retexture**: tahap terpisah menunggu keputusan Bent
  (estimasi audit: tekstur+warna 3–5 hari, material-text +2–3, preview
  viewport +2–4). Return value ekspor dan eksposur `skipInvisible` di
  UI ikut menunggu keputusan itu.
- **COL4**: tidak ada parser tanpa sampel nyata; status unsupported
  tetap sampai sampel ditemukan.
- **Indeks COLL di DB Bent**: baris lama berubah hanya setelah scan
  ulang/backfill + relink eksplisit.
- **Merge ke `main`**: menunggu keputusan Bent.
- Di luar lingkup yang disengaja: IPL/placement, TXD parent penuh,
  skinned mesh, ekspor selain GLB/Pawn, packaging/auto-update,
  automasi client GTA.

## Status branch

`phase6-asset-discovery` memuat seluruh Phase 6 (perencanaan,
implementasi P6-1..P6-7, dan commit bukti Windows Bent). `main` masih
di keadaan Phase 5 ter-merge. Tidak ada dependensi baru selama Phase 6.
