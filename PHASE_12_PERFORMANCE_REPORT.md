# PHASE 12 PERFORMANCE REPORT — P12-5 Viewport & Frontend Performance

Tanggal: 29 Desember 2026 · Headless selesai; validasi Windows
`validate:phase12-performance` disiapkan, MANUAL REVIEW PENDING.
Performa tidak diklaim membaik hanya dari ukuran bundle.

## Audit bundle (sebelum → sesudah, byte eksak)

| Chunk | Sebelum | Sesudah | Catatan |
|---|---:|---:|---|
| index (initial JS) | 22.874 | 22.874 | shell+dashboard path saja |
| index CSS (initial) | 47.757 | 47.757 | satu theme.css |
| **Initial total** | **70.631** | **70.631** | three tidak ikut initial |
| three-core (lazy) | 602.511 | 602.511 | warning >500 kB tetap, tidak disembunyikan |
| three-examples (lazy) | 89.872 | 89.872 | Orbit/Transform/GLTF |
| studio view (lazy) | 274.869 | 277.443 | +modul navigation P12-4 |
| viewer view (lazy) | 43.488 | 43.869 | disposal P12-5 |
| Total dist assets | — | 1.181.242 | |

Kesimpulan audit: initial bundle sudah minimal (view lazy sejak
P10-13, three hanya dimuat viewer/studio). Memecah three-core lebih
jauh berisiko duplikasi instance/module; tidak dilakukan.
`scripts/bench-viewport.mjs` membuktikan **satu instance three**:
simbol `WebGLRenderer` hanya ada di chunk `three-core`
(REVISION ter-minify hilang, jadi bukan penanda yang valid).
Tidak ada CDN/dependency baru; runtime tetap offline.

## Perbaikan disposal/lifecycle

- Studio: listener `wheel` (capture) dan `contextmenu` kini
  bernama dan dilepas di `dispose()` (sebelumnya bocor);
  `renderer.forceContextLoss()` setelah dispose agar keluar-masuk
  Studio tidak menumpuk konteks WebGL hidup.
- Viewer: listener pointerdown/up bernama + dilepas;
  `forceContextLoss()` sama.
- Resize: ResizeObserver yang menembak tanpa perubahan ukuran nyata
  tidak lagi mengalokasi ulang drawing buffer (studio + viewer).
- Sudah sehat sebelumnya dan dipertahankan: render on-demand,
  template cache + LRU, instancing per entry, disposal
  geometry/material/texture template/override/preview, hierarchy
  virtualization, pixelRatio dibatasi 2.

## Benchmark headless (`npm run bench:viewport`)

CPU math per objek (komposisi matriks instance + bounds), median
7 repetisi, mesin Linux — **bukan bukti FPS/render**:

| Objek | Matrix sync median |
|---:|---:|
| 500 | 0,401 ms |
| 1.000 | 0,629 ms |
| 5.000 | 2,914 ms |

Draw call model instancing: 1 per entry+material, bukan per objek
(dibuktikan nyata di Windows oleh script di bawah).

## Test & validasi Windows

- Seluruh suite JS: **2.244 passed / 34 suite, 0 failed**;
  `tsc --noEmit` bersih; build lulus (warning three-core dicatat).
- Windows: `npm run validate:phase12-performance` — scene
  500/1.000/5.000 objek WebView2 nyata: FPS, frame/render ms,
  draw calls, triangles, DOM nodes, baris hierarchy ter-render,
  heap JS bila tersedia, ukuran bundle dist, JSON+screenshot,
  exit 0/1/2 (structural-only exit 0 terverifikasi headless).
  Asersi hanya struktural (jumlah objek, draw calls <200,
  hierarchy tervirtualisasi); angka performa dilaporkan apa adanya.
  Belum dijalankan di Windows Bent.
