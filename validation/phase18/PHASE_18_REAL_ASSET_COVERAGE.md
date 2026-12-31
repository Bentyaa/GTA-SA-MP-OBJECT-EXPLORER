# Phase 18 — Real Asset Coverage

Bukti: `evidence/corpus_scan.json` (per file: status, counts,
diagnostic codes, decodeMs, SHA-256 sebelum/sesudah identik untuk
ketiga korpus — sumber tidak berubah).

| Korpus | File | Decoded | Entries-only | Unsupported | Isi terbukti |
|---|---:|---:|---:|---:|---|
| bengkel_free2 | 35 | 34 | 0 | 1 YMF | 16 YDR 293.866v/576.402i, YTD 271 tex, 5 YBN 37.455 polygon, 11 YMAP 885 entity + 1 MLO instance, YTYP 12 archetype/6 room/9 portal/12 entity |
| ls_hills_house | 51 | 50 | 0 | 1 YMF | 23 YDR 456.941v/457.089i, 6 YTD 33 tex, 1 YBN 80 polygon, 19 YMAP 801 entity, YTYP 25 archetype 0 MLO |
| manz01 | 32 | 15 | 15 YDD | YFT+YMT | 15 YTD 15 tex decoded; 15 YDD entries terbukti (nama drawable), geometri YDD belum terdecode |

- YMF (PSIN manifest) dan YMT/YFT: tidak terdecode, dilaporkan
  `unsupported_format`, tidak dikarang.
- YDD manz01: entry name terbukti per file (mis. `head_000_r`),
  tetapi skinning/geometri ped di dalamnya belum terbukti — jangan
  klaim konversi ped dari jalur ini.
- E2E hanya bengkel (satu-satunya MLO nyata). ls_hills_house tidak
  punya MLO archetype (0 room/portal), jadi tidak ada E2E interior
  untuknya; YDR/YTD/YBN/YMAP-nya terdecode per file.
- Tekstur entity bengkel: 143/144 berpiksel; 82 diagnostic
  `interior_texture_pixels_missing` pada scan penuh mayoritas dari
  YDR eksterior dt1_* (tekstur base-game tidak ada di korpus).
