# COLL_COL4_VALIDATION_REPORT.md — Validasi korpus COLL v1 + pencarian COL4 (P6-7)

> Dijalankan 2026-12-27T17:32:57.544Z terhadap `D:\GTA\GTA SAMP ORI` (file langsung, aset read-only, database aplikasi tidak disentuh). Hasil: **LULUS** (exit 0).

## Ringkasan

| Metrik | Nilai |
| --- | --- |
| File models/coll/*.col | 3 |
| Entry COLL (models/coll) | 36 |
| Entry COLL (di dalam IMG) | 0 |
| COLL tiling exact | 30 / 36 |
| COLL known-corrupt (korup asli peds.col, terdokumentasi) | 6 |
| Masalah identitas peds.col/known-corrupt (diharapkan 0) | 0 |
| COLL malformed di luar pola korup terdokumentasi | 0 |
| Resync walk (desync entry korup) | 3 |
| Total sphere / box / vertex / face (COLL) | 460 / 0 / 352 / 263 |
| Vertex di luar bbox header (sampel sumbu) | 0 |
| Arsip IMG ter-scan | 6 / 6 |
| Entry COL4 ditemukan | 0 |

## Populasi COLL per entry

| Sumber | Model | Model ID header | Sphere | Box | Vertex | Face | Klasifikasi | Alasan |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| models/coll/peds.col | cop | 64 | 16 | ? | ? | ? | known-corrupt | box count 133 korup (0x85) + indeks face korup di file asli — array box COLL [404..4128) melewati akhir entry 740; tiling gagal |
| models/coll/peds.col | playert | 0 | 16 | 0 | 18 | 14 | known-corrupt | indeks face korup di file asli — face #2 mereferensikan vertex 134 di luar 18; face #8 mereferensikan vertex 74 di luar 18 |
| models/coll/peds.col | mwat | 64 | 16 | 0 | 14 | 10 | known-corrupt | indeks face + material korup di file asli — face #8 mereferensikan vertex 55 di luar 14 |
| models/coll/peds.col | fbi | 64 | 16 | 0 | 0 | 0 | ok |  |
| models/coll/peds.col | army | 64 | 16 | 0 | 33 | 35 | ok |  |
| models/coll/peds.col | medic | 64 | 16 | 0 | 8 | 6 | ok |  |
| models/coll/peds.col | fireman | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | male01 | 52992 | ? | ? | ? | ? | known-corrupt | header kehilangan satu byte di file asli — bounding COLL non-finite atau radius negatif |
| models/coll/peds.col | male02 | 64 | 16 | 0 | 13 | 10 | ok |  |
| models/coll/peds.col | male03 | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | fatmale01 | 64 | 16 | 0 | 10 | 8 | ok |  |
| models/coll/peds.col | fatmale02xÿÿÿÿ0 | 62464 | ? | ? | ? | ? | known-corrupt | header kehilangan satu byte di file asli — bounding COLL non-finite atau radius negatif |
| models/coll/peds.col | female01 | 64 | 16 | 0 | 12 | 8 | ok |  |
| models/coll/peds.col | female02 | 64 | 16 | 0 | 12 | 8 | ok |  |
| models/coll/peds.col | p_man1 | 64 | 16 | 0 | 8 | 6 | ok |  |
| models/coll/peds.col | p_man2 | 64 | 16 | 0 | 8 | 6 | ok |  |
| models/coll/peds.col | p_wom1 | 64 | 16 | 0 | 16 | 10 | ok |  |
| models/coll/peds.col | p_wom2 | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | ct_man1 | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | ct_man2 | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | ct_man2 | 64 | 16 | 0 | 10 | 6 | ok |  |
| models/coll/peds.col | workrt1 | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | worker2 | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | b_man1 | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | b_man2 | 64 | 16 | 0 | 8 | 6 | ok |  |
| models/coll/peds.col | b_man3 | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | b_wom1 | 25088 | ? | ? | ? | ? | known-corrupt | header kehilangan satu byte di file asli — jumlah sphere 3271557120 melebihi batas 50000; array sphere COLL [76..65431142476) melewati akhir entry 716; tiling gagal |
| models/coll/peds.col | b_wom2 | 64 | 16 | 0 | 10 | 8 | ok |  |
| models/coll/peds.col | busker3 | 64 | 16 | 0 | 14 | 10 | ok |  |
| models/coll/peds.col | busker4 | 64 | 16 | 0 | 8 | 6 | ok |  |
| models/coll/vehicles.col | airtrain | 47 | 23 | 0 | 24 | 16 | ok |  |
| models/coll/weapons.col | molotov | 0 | 1 | 0 | 0 | 0 | ok |  |
| models/coll/weapons.col | grenade | 0 | 1 | 0 | 0 | 0 | ok |  |
| models/coll/weapons.col | TearGas | 0 | 1 | 0 | 0 | 0 | ok |  |
| models/coll/weapons.col | missile | 0 | 1 | 0 | 0 | 0 | ok |  |
| models/coll/weapons.col | satchel | 0 | 1 | 0 | 0 | 0 | ok |  |

## Pencarian COL4 per arsip

| Arsip | Ada | Ter-scan | Entry IMG | Entry .col | COLL | COL2 | COL3 | COL4 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DATA\PATHS\CARREC.IMG | ya | ya | 426 | 0 | 0 | 0 | 0 | 0 |
| DATA\SCRIPT\SCRIPT.IMG | ya | ya | 79 | 0 | 0 | 0 | 0 | 0 |
| MODELS\CUTSCENE.IMG | ya | ya | 634 | 0 | 0 | 0 | 0 | 0 |
| models\gta3.img | ya | ya | 16316 | 216 | 0 | 762 | 7493 | 0 |
| models\gta_int.img | ya | ya | 2484 | 35 | 0 | 123 | 1777 | 0 |
| models\player.img | ya | ya | 542 | 0 | 0 | 0 | 0 | 0 |

## Resync walk (desync entry korup)

| Sumber | Desync di offset | Magic tidak dikenal | Lanjut di offset | Byte dilewati |
| --- | --- | --- | --- | --- |
| models/coll/peds.col | 6196 | OLLÐ | 6195 | -1 |
| models/coll/peds.col | 9007 | OLL¤ | 9006 | -1 |
| models/coll/peds.col | 19474 | OLL | 19473 | -1 |

## Entry known-corrupt (korup di file asli, bukan kegagalan parser)

Entry berikut korup di `peds.col` asli dan terdokumentasi (COLL_COL4_RESEARCH.md §6). Parser melaporkannya malformed tanpa geometri dan tidak memperbaikinya diam-diam; mereka tidak dihitung tiling ok.

- models/coll/peds.col 'cop': box count 133 korup (0x85) + indeks face korup di file asli
- models/coll/peds.col 'playert': indeks face korup di file asli
- models/coll/peds.col 'mwat': indeks face + material korup di file asli
- models/coll/peds.col 'male01': header kehilangan satu byte di file asli
- models/coll/peds.col 'fatmale02xÿÿÿÿ0': header kehilangan satu byte di file asli
- models/coll/peds.col 'b_wom1': header kehilangan satu byte di file asli

## Arti hasil

Seluruh populasi COLL yang tidak korup lulus tiling exact dengan layout terkoreksi, entry korup asli peds.col terklasifikasi known-corrupt dengan pola yang cocok, walk mencapai akhir file, dan COL4 tidak ditemukan di 6 arsip ter-discovery: klaim dukungan COLL v1 terbukti korpus untuk entry yang tidak korup, COL4 tetap unsupported (tidak ada sampel di instalasi ini).
