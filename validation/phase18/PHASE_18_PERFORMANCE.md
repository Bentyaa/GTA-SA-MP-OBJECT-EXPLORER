# Phase 18 — Performance

Angka dari harness debug Linux stub (unoptimized; bukan release,
bukan Windows). Bukti: `evidence/corpus_scan.json`,
`evidence/bengkel_e2e.json`.

| Beban | Waktu |
|---|---:|
| Decode korpus bengkel 35 file | 12,1 dtk |
| Decode korpus ls_hills_house 51 file | 12,2 dtk |
| Decode korpus manz01 32 file | 8,0 dtk |
| E2E bengkel analyze (scan 16 YDR+271 tex YTD+5 YBN, IR 12 entity) | 15,1 dtk |
| E2E bengkel export (10 DFF/TXD, round-trip) | 34,3 dtk |

Terlambat per file (decode, debug): bengkelgratisnew.ytd 6,1 dtk
(inflate 34 MB graphics), dt1_25_build.ydr 1,5 dtk,
int_noyagarage_room1.ydr 1,3 dtk; tableaux_lshh.ydr 3,1 dtk.
Export didominasi re-encode TXD (214 tekstur, 65 MB output).
Tidak ada klaim performa release/Windows; benchmark sintetis
Phase 14/16 tetap ada di UI. Cap memori: RGBA per tekstur 64 MiB,
input 512 MiB, array/count ter-cap di semua decoder.
