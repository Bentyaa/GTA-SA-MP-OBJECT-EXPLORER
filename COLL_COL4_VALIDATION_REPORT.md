# COLL_COL4_VALIDATION_REPORT.md — Validasi korpus COLL v1 + pencarian COL4 (P6-7)

> Dijalankan 2026-12-27T04:22:04.111Z terhadap `D:\GTA\GTA SAMP ORI` (file langsung, aset read-only, database aplikasi tidak disentuh). Hasil: **GAGAL** (exit 1).

## Ringkasan

| Metrik | Nilai |
| --- | --- |
| File models/coll/*.col | 3 |
| Entry COLL (models/coll) | 14 |
| Entry COLL (di dalam IMG) | 0 |
| COLL tiling exact | 7 / 14 |
| Total sphere / box / vertex / face (COLL) | 140 / 133 / 111 / 91 |
| Vertex di luar bbox header (sampel sumbu) | 0 |
| Arsip IMG ter-scan | 6 / 6 |
| Entry COL4 ditemukan | 0 |

## Populasi COLL per entry

| Sumber | Model | Model ID header | Sphere | Box | Vertex | Face | Tiling | Alasan gagal |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| models/coll/peds.col | cop | 64 | 16 | 133 | ? | ? | GAGAL | array box COLL [404..4128) melewati akhir entry 740; tiling gagal |
| models/coll/peds.col | playert | 0 | 16 | 0 | 18 | 14 | GAGAL | sphere #0 flag surface 3 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 11 (harus 0/1); sphere #4 flag surface 5 (harus 0/1); sphere #5 flag surface 5 (harus 0/1); sphere #6 flag surface 9 (harus 0/1); sphere #7 flag surface 11 (harus 0/1); sphere #8 flag surface 11 (harus 0/1); sphere #9 flag surface 3 (harus 0/1); sphere #10 flag surface 10 (harus 0/1); sphere #11 flag surface 6 (harus 0/1); sphere #12 flag surface 6 (harus 0/1); sphere #13 flag surface 12 (harus 0/1); sphere #14 flag surface 12 (harus 0/1); sphere #15 flag surface 12 (harus 0/1); face #2 mereferensikan vertex 134 di luar 18; face #8 mereferensikan vertex 74 di luar 18 |
| models/coll/peds.col | mwat | 64 | 16 | 0 | 14 | 10 | GAGAL | sphere #1 flag surface 2 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 4 (harus 0/1); sphere #4 flag surface 5 (harus 0/1); sphere #5 flag surface 7 (harus 0/1); sphere #6 flag surface 9 (harus 0/1); sphere #7 flag surface 9 (harus 0/1); sphere #8 flag surface 7 (harus 0/1); sphere #9 flag surface 3 (harus 0/1); sphere #10 flag surface 10 (harus 0/1); sphere #11 flag surface 10 (harus 0/1); sphere #12 flag surface 6 (harus 0/1); sphere #13 flag surface 8 (harus 0/1); sphere #14 flag surface 8 (harus 0/1); sphere #15 flag surface 4 (harus 0/1); face #8 mereferensikan vertex 55 di luar 14 |
| models/coll/peds.col | fbi | 64 | 16 | 0 | 0 | 0 | GAGAL | sphere #0 flag surface 7 (harus 0/1); sphere #1 flag surface 4 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 5 (harus 0/1); sphere #4 flag surface 9 (harus 0/1); sphere #5 flag surface 7 (harus 0/1); sphere #6 flag surface 9 (harus 0/1); sphere #8 flag surface 2 (harus 0/1); sphere #9 flag surface 3 (harus 0/1); sphere #10 flag surface 10 (harus 0/1); sphere #11 flag surface 10 (harus 0/1); sphere #12 flag surface 6 (harus 0/1); sphere #13 flag surface 8 (harus 0/1); sphere #14 flag surface 8 (harus 0/1); sphere #15 flag surface 4 (harus 0/1) |
| models/coll/peds.col | army | 64 | 16 | 0 | 33 | 35 | ok |  |
| models/coll/peds.col | medic | 64 | 16 | 0 | 8 | 6 | GAGAL | sphere #0 flag surface 3 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 7 (harus 0/1); sphere #4 flag surface 5 (harus 0/1); sphere #5 flag surface 11 (harus 0/1); sphere #6 flag surface 9 (harus 0/1); sphere #7 flag surface 9 (harus 0/1); sphere #8 flag surface 11 (harus 0/1); sphere #9 flag surface 3 (harus 0/1); sphere #10 flag surface 6 (harus 0/1); sphere #11 flag surface 10 (harus 0/1); sphere #12 flag surface 10 (harus 0/1); sphere #13 flag surface 12 (harus 0/1); sphere #14 flag surface 12 (harus 0/1); sphere #15 flag surface 8 (harus 0/1) |
| models/coll/peds.col | fireman | 64 | 16 | 0 | 14 | 10 | GAGAL | sphere #1 flag surface 2 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 3 (harus 0/1); sphere #4 flag surface 4 (harus 0/1); sphere #5 flag surface 4 (harus 0/1); sphere #6 flag surface 5 (harus 0/1); sphere #7 flag surface 5 (harus 0/1); sphere #8 flag surface 6 (harus 0/1); sphere #9 flag surface 6 (harus 0/1); sphere #10 flag surface 9 (harus 0/1); sphere #11 flag surface 9 (harus 0/1); sphere #12 flag surface 5 (harus 0/1); sphere #13 flag surface 10 (harus 0/1); sphere #14 flag surface 10 (harus 0/1); sphere #15 flag surface 6 (harus 0/1) |
| models/coll/peds.col | male01 | 52992 | ? | ? | ? | ? | GAGAL | bounding COLL non-finite atau radius negatif |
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

## Masalah

- models/coll/peds.col: magic tidak dikenal "OLLÐ" di offset 6196; walk berhenti
- COLL models/coll/peds.col model 'cop': array box COLL [404..4128) melewati akhir entry 740; tiling gagal
- COLL models/coll/peds.col model 'playert': sphere #0 flag surface 3 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 11 (harus 0/1); sphere #4 flag surface 5 (harus 0/1); sphere #5 flag surface 5 (harus 0/1); sphere #6 flag surface 9 (harus 0/1); sphere #7 flag surface 11 (harus 0/1); sphere #8 flag surface 11 (harus 0/1); sphere #9 flag surface 3 (harus 0/1); sphere #10 flag surface 10 (harus 0/1); sphere #11 flag surface 6 (harus 0/1); sphere #12 flag surface 6 (harus 0/1); sphere #13 flag surface 12 (harus 0/1); sphere #14 flag surface 12 (harus 0/1); sphere #15 flag surface 12 (harus 0/1); face #2 mereferensikan vertex 134 di luar 18; face #8 mereferensikan vertex 74 di luar 18
- COLL models/coll/peds.col model 'mwat': sphere #1 flag surface 2 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 4 (harus 0/1); sphere #4 flag surface 5 (harus 0/1); sphere #5 flag surface 7 (harus 0/1); sphere #6 flag surface 9 (harus 0/1); sphere #7 flag surface 9 (harus 0/1); sphere #8 flag surface 7 (harus 0/1); sphere #9 flag surface 3 (harus 0/1); sphere #10 flag surface 10 (harus 0/1); sphere #11 flag surface 10 (harus 0/1); sphere #12 flag surface 6 (harus 0/1); sphere #13 flag surface 8 (harus 0/1); sphere #14 flag surface 8 (harus 0/1); sphere #15 flag surface 4 (harus 0/1); face #8 mereferensikan vertex 55 di luar 14
- COLL models/coll/peds.col model 'fbi': sphere #0 flag surface 7 (harus 0/1); sphere #1 flag surface 4 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 5 (harus 0/1); sphere #4 flag surface 9 (harus 0/1); sphere #5 flag surface 7 (harus 0/1); sphere #6 flag surface 9 (harus 0/1); sphere #8 flag surface 2 (harus 0/1); sphere #9 flag surface 3 (harus 0/1); sphere #10 flag surface 10 (harus 0/1); sphere #11 flag surface 10 (harus 0/1); sphere #12 flag surface 6 (harus 0/1); sphere #13 flag surface 8 (harus 0/1); sphere #14 flag surface 8 (harus 0/1); sphere #15 flag surface 4 (harus 0/1)
- COLL models/coll/peds.col model 'medic': sphere #0 flag surface 3 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 7 (harus 0/1); sphere #4 flag surface 5 (harus 0/1); sphere #5 flag surface 11 (harus 0/1); sphere #6 flag surface 9 (harus 0/1); sphere #7 flag surface 9 (harus 0/1); sphere #8 flag surface 11 (harus 0/1); sphere #9 flag surface 3 (harus 0/1); sphere #10 flag surface 6 (harus 0/1); sphere #11 flag surface 10 (harus 0/1); sphere #12 flag surface 10 (harus 0/1); sphere #13 flag surface 12 (harus 0/1); sphere #14 flag surface 12 (harus 0/1); sphere #15 flag surface 8 (harus 0/1)
- COLL models/coll/peds.col model 'fireman': sphere #1 flag surface 2 (harus 0/1); sphere #2 flag surface 3 (harus 0/1); sphere #3 flag surface 3 (harus 0/1); sphere #4 flag surface 4 (harus 0/1); sphere #5 flag surface 4 (harus 0/1); sphere #6 flag surface 5 (harus 0/1); sphere #7 flag surface 5 (harus 0/1); sphere #8 flag surface 6 (harus 0/1); sphere #9 flag surface 6 (harus 0/1); sphere #10 flag surface 9 (harus 0/1); sphere #11 flag surface 9 (harus 0/1); sphere #12 flag surface 5 (harus 0/1); sphere #13 flag surface 10 (harus 0/1); sphere #14 flag surface 10 (harus 0/1); sphere #15 flag surface 6 (harus 0/1)
- COLL models/coll/peds.col model 'male01': bounding COLL non-finite atau radius negatif

## Arti hasil

Validasi belum lulus — lihat masalah di atas. Klaim dukungan COLL v1 belum terbukti dan/atau pencarian COL4 belum lengkap; kirim laporan ini apa adanya untuk ditindaklanjuti.
