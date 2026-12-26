# COL_INDEX_REPORT.md — Indeks isi COL & relasi aset (Phase 6 P6-2)

> Status: **dijalankan** 2026-12-26T20:44:22.657Z lewat CDP (aplikasi Tauri di Windows). Aset GTA hanya dibaca dan tidak diubah; database aplikasi berubah (indeks COL + relasi COL dihitung ulang). Scene tidak disentuh.

## Provenance

- Waktu run (UTC): 2026-12-26T20:44:22.657Z
- Flag: report-only=false, skip-relink=false, model=bar_gatebar01.dff, gta-dat=D:\GTA\GTA SAMP ORI\data\gta.dat
- Backfill: 10155 model dari 251/251 entry .col, gagal 0, unsupported 0, per magic COL3 9270 · COL2 885, 172 ms
- Relink: link COL 0 → 9359 dari 14706 definisi; konflik 1303, unsupported 0, tidak di indeks 4044, 1116 ms

## Laporan sebelum

- Indeks COL: **0 model** dari 0/251 entry .col (**KOSONG**); per magic: -; unsupported terindeks: 0
- Link COL: **0/14706 definisi resolved**, unresolved 14706
- Tingkat resolusi COL: legacy-empty 14706
- Unresolved per alasan: legacy-empty 14706
- Tingkat resolusi TXD (relasi beku): legacy-empty 14706

### Arsip COL terindeks

| Arsip | Entry .col | Terindeks | Model | Unsupported |
| --- | --- | --- | --- | --- |
| gta3.img | 216 | 0 | 0 | 0 |
| gta_int.img | 35 | 0 | 0 | 0 |

### DFF tanpa definisi IDE: 755 (klasifikasi saja, tanpa pemberian Model ID)

- Per kelas: no-ide 624 · similar-name 131 · pemeriksaan opt-in: snapshot (file diperiksa 3, tidak terbaca 0)

| DFF | Arsip | Kelas | Detail |
| --- | --- | --- | --- |
| admiral.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| afro.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| afrobeard.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| afrotash.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| airtrain.dff | gta3.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'airtrain_vlo' (klasifikasi saja, bukan pemberian Model ID) |
| alpha.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| ambulan.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| andre.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| androm.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| artict1.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| artict2.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| artict3.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| at400.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bagboxa.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bagboxb.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| baggage.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| balaclava.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bandana.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bandito.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bandknots.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bandmask.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| banshee.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| barefeet.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| barracks.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| baseball.dff | player.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'basketball' (klasifikasi saja, bukan pemberian Model ID) |
| bask1.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| baskball.dff | player.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'basketball' (klasifikasi saja, bukan pemberian Model ID) |
| bb.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bbjack.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bbthin.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beagle.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beer_girla.dff | CUTSCENE.IMG | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beer_playa.dff | CUTSCENE.IMG | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beer_playb.dff | CUTSCENE.IMG | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| benson.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beret.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bf400.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bfinject.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bike.dff | gta3.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'bikera' (klasifikasi saja, bukan pemberian Model ID) |
| biker.dff | player.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'bikera' (klasifikasi saja, bukan pemberian Model ID) |
| bikerhelmet.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| blade.dff | gta3.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'flame' (klasifikasi saja, bukan pemberian Model ID) |
| blistac.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bloodra.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bloodrb.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bmx.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boater.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bobcat.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bones.dff | gta3.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'bonus' (klasifikasi saja, bukan pemberian Model ID) |
| botplay.dff | CUTSCENE.IMG | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bottle.dff | CUTSCENE.IMG | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'bottle_bank' (klasifikasi saja, bukan pemberian Model ID) |
| bowler.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxburg.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxingcap.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxingshoe.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxingshort.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxville.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bravura.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| broadway.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| buccanee.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |

_(menampilkan 60 dari 755; lengkap di JSON)_

## Laporan sesudah

- Indeks COL: **10155 model** dari 251/251 entry .col; per magic: COL3 9270 · COL2 885; unsupported terindeks: 0
- Link COL: **9359/14706 definisi resolved**, unresolved 5347
- Tingkat resolusi COL: name+id 5890 · not-in-index 4044 · name 2962 · conflict 1303 · id 507
- Unresolved per alasan: not-in-index 4044 · conflict 1303
- Tingkat resolusi TXD (relasi beku): ide 14577 · ide-unresolved 129

### Arsip COL terindeks

| Arsip | Entry .col | Terindeks | Model | Unsupported |
| --- | --- | --- | --- | --- |
| gta3.img | 216 | 216 | 8255 | 0 |
| gta_int.img | 35 | 35 | 1900 | 0 |

### Konflik nama-vs-ID (total 1303) (sample 100)

| Model ID | Model | IDE | Resolusi | Provenance |
| --- | --- | --- | --- | --- |
| 4702 | cpark03_LAN2 | LAn2.IDE:154 (objs) | conflict | KONFLIK nama-vs-ID: nama 'cpark03_LAN2' cocok lan2_1.col di gta3.img (COL3, model 'cpark03_LAN2', header #4704, offset 107276), tetapi Model ID 4702 cocok lan2_1.col di gta3.img (COL3, model 'cpark01_LAN2', header #4702, offset 101732); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4703 | cpark04_LAN2 | LAn2.IDE:155 (objs) | conflict | KONFLIK nama-vs-ID: nama 'cpark04_LAN2' cocok lan2_3.col di gta3.img (COL3, model 'cpark04_LAN2', header #4705, offset 43052), tetapi Model ID 4703 cocok lan2_1.col di gta3.img (COL3, model 'cpark02_LAN2', header #4703, offset 104508); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4710 | road08_LAn2 | LAn2.IDE:162 (objs) | conflict | KONFLIK nama-vs-ID: nama 'road08_LAn2' cocok lan2_1.col di gta3.img (COL3, model 'road08_LAn2', header #4712, offset 109384), tetapi Model ID 4710 cocok lan2_2.col di gta3.img (COL3, model 'LAdtbuild1_LAn2', header #4710, offset 117480); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4712 | LibPlaza1_LAn | LAn2.IDE:164 (objs) | conflict | KONFLIK nama-vs-ID: nama 'LibPlaza1_LAn' cocok lan2_2.col di gta3.img (COL3, model 'LibPlaza1_LAn', header #4714, offset 119092), tetapi Model ID 4712 cocok lan2_1.col di gta3.img (COL3, model 'road08_LAn2', header #4712, offset 109384); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4714 | Lacmaalphas1_LAn | LAn2.IDE:166 (objs) | conflict | KONFLIK nama-vs-ID: nama 'Lacmaalphas1_LAn' cocok lan2_1.col di gta3.img (COL3, model 'Lacmaalphas1_LAn', header #4716, offset 110884), tetapi Model ID 4714 cocok lan2_2.col di gta3.img (COL3, model 'LibPlaza1_LAn', header #4714, offset 119092); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4716 | LTSLAsky2_LAn2 | LAn2.IDE:199 (tobj) | conflict | KONFLIK nama-vs-ID: nama 'LTSLAsky2_LAn2' cocok lan2_2.col di gta3.img (COL3, model 'LTSLAsky2_LAn2', header #0, offset 123860), tetapi Model ID 4716 cocok lan2_1.col di gta3.img (COL3, model 'Lacmaalphas1_LAn', header #4716, offset 110884); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4720 | LTSLAsky1b_LAn | LAn2.IDE:169 (objs) | conflict | KONFLIK nama-vs-ID: nama 'LTSLAsky1b_LAn' cocok lan2_2.col di gta3.img (COL3, model 'LTSLAsky1b_LAn', header #4722, offset 123980), tetapi Model ID 4720 cocok lan2_1.col di gta3.img (COL3, model 'gm_build4_LAn2', header #4720, offset 111304); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4722 | LTSLAsky3b_LAn2 | LAn2.IDE:171 (objs) | conflict | KONFLIK nama-vs-ID: nama 'LTSLAsky3b_LAn2' cocok lan2_1.col di gta3.img (COL3, model 'LTSLAsky3b_LAn2', header #4724, offset 113188), tetapi Model ID 4722 cocok lan2_2.col di gta3.img (COL3, model 'LTSLAsky1b_LAn', header #4722, offset 123980); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4723 | LTSLAsky4_LAn2 | LAn2.IDE:201 (tobj) | conflict | KONFLIK nama-vs-ID: nama 'LTSLAsky4_LAn2' cocok lan2_2.col di gta3.img (COL3, model 'LTSLAsky4_LAn2', header #0, offset 124220), tetapi Model ID 4723 cocok lan2_2.col di gta3.img (COL3, model 'LTSLAsky2b_LAn2', header #4723, offset 124100); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4724 | librarywall_lan2 | LAn2.IDE:172 (objs) | conflict | KONFLIK nama-vs-ID: nama 'librarywall_lan2' cocok lan2_2.col di gta3.img (COL3, model 'librarywall_lan2', header #4726, offset 124340), tetapi Model ID 4724 cocok lan2_1.col di gta3.img (COL3, model 'LTSLAsky3b_LAn2', header #4724, offset 113188); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4726 | libtwrhelipd_LAn2 | LAn2.IDE:173 (objs) | conflict | KONFLIK nama-vs-ID: nama 'libtwrhelipd_LAn2' cocok lan2_2.col di gta3.img (COL3, model 'libtwrhelipd_LAn2', header #4728, offset 125424), tetapi Model ID 4726 cocok lan2_2.col di gta3.img (COL3, model 'librarywall_lan2', header #4726, offset 124340); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4729 | billbrdlan2_01 | LAn2.IDE:176 (objs) | conflict | KONFLIK nama-vs-ID: nama 'billbrdlan2_01' cocok lan2_1.col di gta3.img (COL3, model 'billbrdlan2_01', header #4731, offset 113308), tetapi Model ID 4729 cocok lan2_2.col di gta3.img (COL3, model 'libtwrhelipda_LAn2', header #4729, offset 129728); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4731 | billbrdlan2_05 | LAn2.IDE:178 (objs) | conflict | KONFLIK nama-vs-ID: nama 'billbrdlan2_05' cocok lan2_1.col di gta3.img (COL3, model 'billbrdlan2_05', header #4733, offset 113668), tetapi Model ID 4731 cocok lan2_1.col di gta3.img (COL3, model 'billbrdlan2_01', header #4731, offset 113308); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4732 | billbrdlan2_06 | LAn2.IDE:179 (objs) | conflict | KONFLIK nama-vs-ID: nama 'billbrdlan2_06' cocok lan2_1.col di gta3.img (COL3, model 'billbrdlan2_06', header #4734, offset 113828), tetapi Model ID 4732 cocok lan2_1.col di gta3.img (COL3, model 'billbrdlan2_03', header #4732, offset 113468); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4733 | billbrdlan2_07 | LAn2.IDE:180 (objs) | conflict | KONFLIK nama-vs-ID: nama 'billbrdlan2_07' cocok lan2_2.col di gta3.img (COL3, model 'billbrdlan2_07', header #4735, offset 131200), tetapi Model ID 4733 cocok lan2_1.col di gta3.img (COL3, model 'billbrdlan2_05', header #4733, offset 113668); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4734 | billbrdlan2_08 | LAn2.IDE:181 (objs) | conflict | KONFLIK nama-vs-ID: nama 'billbrdlan2_08' cocok lan2_3.col di gta3.img (COL3, model 'billbrdlan2_08', header #4736, offset 45260), tetapi Model ID 4734 cocok lan2_1.col di gta3.img (COL3, model 'billbrdlan2_06', header #4734, offset 113828); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4735 | billbrdlan2_09 | LAn2.IDE:182 (objs) | conflict | KONFLIK nama-vs-ID: nama 'billbrdlan2_09' cocok lan2_2.col di gta3.img (COL3, model 'billbrdlan2_09', header #4737, offset 131400), tetapi Model ID 4735 cocok lan2_2.col di gta3.img (COL3, model 'billbrdlan2_07', header #4735, offset 131200); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4736 | billbrdlan2_10 | LAn2.IDE:183 (objs) | conflict | KONFLIK nama-vs-ID: nama 'billbrdlan2_10' cocok lan2_2.col di gta3.img (COL3, model 'billbrdlan2_10', header #4738, offset 131560), tetapi Model ID 4736 cocok lan2_3.col di gta3.img (COL3, model 'billbrdlan2_08', header #4736, offset 45260); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4737 | fireescapes3_lan2 | LAn2.IDE:184 (objs) | conflict | KONFLIK nama-vs-ID: nama 'fireescapes3_lan2' cocok lan2_2.col di gta3.img (COL3, model 'fireescapes3_lan2', header #4739, offset 131800), tetapi Model ID 4737 cocok lan2_2.col di gta3.img (COL3, model 'billbrdlan2_09', header #4737, offset 131400); tidak dipilih diam-diam (keputusan precedence P6-3) |
| 4738 | fireescapes2_lan2 | LAn2.IDE:185 (objs) | conflict | KONFLIK nama-vs-ID: nama 'fireescapes2_lan2' cocok lan2_2.col di gta3.img (COL3, model 'fireescapes2_lan2', header #4740, offset 132416), tetapi Model ID 4738 cocok lan2_2.col di gta3.img (COL3, model 'billbrdlan2_10', header #4738, offset 131560); tidak dipilih diam-diam (keputusan precedence P6-3) |

### Tidak ada di indeks (sample 100)

| Model ID | Model | IDE | Resolusi | Provenance |
| --- | --- | --- | --- | --- |
| 0 | null | peds.ide:42 (peds) | not-in-index | tidak ada model COL terindeks bernama 'null' atau ber-header ID 0 |
| 1 | csplay | default.ide:121 (hier) | not-in-index | tidak ada model COL terindeks bernama 'csplay' atau ber-header ID 1 |
| 1 | csplay | default.ide:121 (hier) | not-in-index | tidak ada model COL terindeks bernama 'csplay' atau ber-header ID 1 |
| 7 | male01 | peds.ide:43 (peds) | not-in-index | tidak ada model COL terindeks bernama 'male01' atau ber-header ID 7 |
| 9 | BFORI | peds.ide:46 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BFORI' atau ber-header ID 9 |
| 10 | BFOST | peds.ide:47 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BFOST' atau ber-header ID 10 |
| 11 | VBFYCRP | peds.ide:48 (peds) | not-in-index | tidak ada model COL terindeks bernama 'VBFYCRP' atau ber-header ID 11 |
| 12 | BFYRI | peds.ide:49 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BFYRI' atau ber-header ID 12 |
| 13 | BFYST | peds.ide:50 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BFYST' atau ber-header ID 13 |
| 14 | BMORI | peds.ide:51 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BMORI' atau ber-header ID 14 |
| 15 | BMOST | peds.ide:52 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BMOST' atau ber-header ID 15 |
| 16 | BMYAP | peds.ide:53 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BMYAP' atau ber-header ID 16 |
| 17 | BMYBU | peds.ide:54 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BMYBU' atau ber-header ID 17 |
| 18 | BMYBE | peds.ide:55 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BMYBE' atau ber-header ID 18 |
| 19 | BMYDJ | peds.ide:56 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BMYDJ' atau ber-header ID 19 |
| 20 | BMYRI | peds.ide:57 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BMYRI' atau ber-header ID 20 |
| 21 | BMYCR | peds.ide:58 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BMYCR' atau ber-header ID 21 |
| 22 | BMYST | peds.ide:59 (peds) | not-in-index | tidak ada model COL terindeks bernama 'BMYST' atau ber-header ID 22 |
| 23 | WMYBMX | peds.ide:60 (peds) | not-in-index | tidak ada model COL terindeks bernama 'WMYBMX' atau ber-header ID 23 |
| 24 | WBDYG1 | peds.ide:61 (peds) | not-in-index | tidak ada model COL terindeks bernama 'WBDYG1' atau ber-header ID 24 |

### DFF tanpa definisi IDE: 755 (klasifikasi saja, tanpa pemberian Model ID)

- Per kelas: no-ide 624 · similar-name 131 · pemeriksaan opt-in: snapshot (file diperiksa 3, tidak terbaca 0)

| DFF | Arsip | Kelas | Detail |
| --- | --- | --- | --- |
| admiral.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| afro.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| afrobeard.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| afrotash.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| airtrain.dff | gta3.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'airtrain_vlo' (klasifikasi saja, bukan pemberian Model ID) |
| alpha.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| ambulan.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| andre.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| androm.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| artict1.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| artict2.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| artict3.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| at400.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bagboxa.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bagboxb.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| baggage.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| balaclava.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bandana.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bandito.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bandknots.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bandmask.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| banshee.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| barefeet.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| barracks.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| baseball.dff | player.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'basketball' (klasifikasi saja, bukan pemberian Model ID) |
| bask1.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| baskball.dff | player.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'basketball' (klasifikasi saja, bukan pemberian Model ID) |
| bb.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bbjack.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bbthin.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beagle.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beer_girla.dff | CUTSCENE.IMG | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beer_playa.dff | CUTSCENE.IMG | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beer_playb.dff | CUTSCENE.IMG | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| benson.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| beret.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bf400.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bfinject.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bike.dff | gta3.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'bikera' (klasifikasi saja, bukan pemberian Model ID) |
| biker.dff | player.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'bikera' (klasifikasi saja, bukan pemberian Model ID) |
| bikerhelmet.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| blade.dff | gta3.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'flame' (klasifikasi saja, bukan pemberian Model ID) |
| blistac.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bloodra.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bloodrb.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bmx.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boater.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bobcat.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bones.dff | gta3.img | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'bonus' (klasifikasi saja, bukan pemberian Model ID) |
| botplay.dff | CUTSCENE.IMG | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bottle.dff | CUTSCENE.IMG | similar-name | tidak ada definisi IDE bernama sama; nama mirip terdekat 'bottle_bank' (klasifikasi saja, bukan pemberian Model ID) |
| bowler.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxburg.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxingcap.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxingshoe.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxingshort.dff | player.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| boxville.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| bravura.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| broadway.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |
| buccanee.dff | gta3.img | no-ide | tidak ada definisi IDE terimpor maupun di file opt-in yang diperiksa |

_(menampilkan 60 dari 755; lengkap di JSON)_

## Contoh model_details: bar_gatebar01.dff

- Waktu model_details: sebelum 43 ms, sesudah 24 ms (sebelum bisa memakai scan header legacy bila indeks kosong; sesudah harus jalur indeks)
- Model ID 966 · IDE barriers.IDE section objs baris 2 (1 definisi senama)
- DFF: bar_gatebar01.dff di gta3.img (D:\\GTA\\GTA SAMP ORI\\models\\gta3.img)
- TXD: cj_barr_set_1.txd di gta3.img · tingkat ide
- COL: barriers.col di gta3.img · resolusi name+id · model bar_gatebar01 header #966 COL2 header-indexed
- Provenance COL: cocok name+id ke barriers.col di gta3.img (COL2, model 'bar_gatebar01', header #966, offset 0)

Screenshot provenance: buka model ini di 3D Viewer, periksa blok Provenance + Collision di Inspector, lalu screenshot manual dan kirim balik bersama JSON ini.

## Cara menjalankan ulang

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
# jalankan aplikasi Tauri, lalu:
node scripts/col-index-report.mjs --model <entry.dff> --gta-dat "D:\...\data\gta.dat"
# opsional: --report-only (tanpa mutasi), --skip-relink (backfill saja)
```

Hasil mentah: `validation/col-index.json`.
