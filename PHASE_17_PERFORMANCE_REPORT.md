# Phase 17 Performance (stage 1, headless Linux)
Hierarchy bench (scripts/bench-hierarchy.mjs) n=500: flatten 0.093ms,
filterQuery 0.365ms, fullRender 6.10ms, windowRender 0.612ms,
selection 0.074ms, undo+window 0.340ms; n=5000 fullRender 79.4ms,
windowRender 0.305ms (28 rows), selection 0.181ms, undo+window 1.74ms.
MLO benchmark sintetis Phase 16: 1r/100e 2.64ms, 5r/500e 11.16ms,
10r/1000e 80.47ms, 25r/1000e 20.74ms, 0 failures.
Viewport FPS/draw calls 100-5000 objek: butuh WebView2 Windows
(bench:viewport / validate:phase12-performance) — belum diukur di
stage ini, tidak dikarang. Build frontend 4.79s.
