# Phase 17 — Real MLO Report (bengkel_free2 / Noya Garage)

Sumber nyata dari Bent via Google Drive `bengkel_free2.zip` (25 MB),
diekstrak read-only ke `validation/phase17/bengkel_free2/source/`.
Inventaris+SHA-256: `validation/phase17/bengkel_free2/inventory.json`
(37 file: 16 YDR, 11 YMAP, 5 YBN, 1 YTD, 1 YTYP, 1 YMF, fxmanifest,
README). Probe RSC7: `rsc7-probe.json`. Probe reader/converter Rust
asli (harness `gta5::tests_phase17`, ignored):
`reader-converter-probe.json`.

## Hasil nyata (bukan sintetis)

- 34 file RSC7 + 1 PSIN (`.ymf` HEADER_ONLY). Semua RSC7
  ter-inflate persis oleh reader Phase 13 (`inspect_resource`
  PARTIALLY_SUPPORTED, diagnostic `segment_split_unproven`):
  YDR v165, YTD v13 (ter-inflate 34.668.544 B), YBN v43,
  YMAP/YTYP v2.
- `int_noyagarage_main.ytyp` ter-inflate 16.384 B dan memuat string
  nama room **Room1..Room5** di payload (bukti dari data, bukan
  tebakan nama file). Relasi room/portal/entity TIDAK dapat
  dibuktikan dari string saja — tidak ditebak.
- Name-string dependensi nyata terbaca, mis. shell/room mereferensi
  `tl_v_carshowroom_banners`, `BG_spraydoor_Albedo/Normal`,
  `gz_v_cf_lino01_s`; YTD memuat nama tekstur prop nyata.
- **Tidak ada file XML** di zip (0/37) → archetype XML nyata
  **UNVERIFIED**. `parse_mlo_archetypes/instances` pada biner
  YTYP/YMAP menolak jujur (`xml_not_utf8`, 0 archetype/instance),
  `load_mlo_path` folder: 0 interior, diagnostic `mlo_none_found`.
- Deep parse biner: semua `undecoded`; konversi Phase 14 atas
  resource biner menghasilkan IR kosong (0 vertex/triangle/
  tekstur/collision di 35 file stream) karena geometri RSC7
  biner belum terdekode. **Konversi bengkel asli ke DFF/TXD/COL:
  BLOCKED** — tidak ada DFF karangan, tidak ada paket in-game
  dari aset ini.

## Prasyarat membuka BLOCKED

Di Windows Bent: ekspor CodeWalker/Sollumz XML untuk
`int_noyagarage_main.ytyp.xml`, `noyagarage*.ymap.xml`,
`noyagarage_shell/room1-5.ydr.xml` (+ sidecar DDS tekstur dari
`bengkelgratisnew.ytd`), lalu jalankan
`npm run validate:phase17-real-mlo -- --source <folder XML>`
dengan aplikasi CDP — script menulis evidence + ekspor +
read-back, SHA-256 sumber sebelum/sesudah. Alternatif jangka
panjang: dekode geometri RSC7 biner (belum terbukti, tidak
ditebak offsetnya).

Status Task 2: PARTIAL (biner nyata terbaca s.d. kontainer+nama;
archetype XML UNVERIFIED). Task 3: BLOCKED (geometri biner).
