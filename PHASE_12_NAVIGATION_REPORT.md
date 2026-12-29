# PHASE 12 NAVIGATION REPORT — P12-4 Viewport Navigation Refinement

Tanggal: 29 Desember 2026 · Headless selesai; validasi Windows
`validate:phase12-navigation` disiapkan, MANUAL REVIEW PENDING.

## Audit temuan (baseline)

1. Fit/framing hanya memakai FOV vertikal — viewport sempit (panel
   terbuka) memotong objek di kiri/kanan.
2. `frameSelection` selalu menyentak kamera ke arah iso tetap;
   focus/frame-all mempertahankan arah. Tidak konsisten.
3. `maxDistance` 9.000 dapat men-clamp hasil fit scene selebar peta.
4. Far plane `distance*200` (1,8 juta di zoom-out maksimum) membuang
   presisi depth → risiko z-fighting; near tidak konsisten antar jalur.
5. Zoom roda di ortho mengubah `camera.zoom`, tetapi kembali ke
   perspektif mempertahankan jarak lama → tampilan menyentak balik
   ke skala sebelum ortho.
6. Clip plane tidak mengikuti zoom/pan biasa, hanya framing/bookmark.

## Perbaikan

Modul murni baru `src/studio/navigation.ts` (tanpa dependensi,
diuji headless): `fitDistance` sadar aspect (FOV pembatas
vertikal/horizontal), `boundsRadius`, `clipPlanes`,
`orthoHeightForDistance`/`distanceForOrthoHeight` (round-trip),
`effectiveOrthoHeight`, `panWorldPerPixel`, `zoomFactorForWheel`,
`frameDirection`, clamp jarak 0,2–20.000.

`Studio3D` (`src/three/studio.ts`):

- Orbit centre: focus/frame-all/frame-selection memakai arah kamera
  saat ini (`frameDirection`, fallback iso hanya bila degenerat);
  target = pusat bounds seleksi/semua objek.
- Clipping: `updateClipPlanes` pada setiap perubahan orbit +
  framing/bookmark/jump/preset. Near ∝ jarak (maks ¼ jarak), far
  menutupi scene + jangkauan grid 15 km, bukan lagi `distance*200`.
- `maxDistance` 9.000 → 20.000 agar fit scene selebar peta selesai
  tanpa clamp; `minDistance` tetap 0,2.
- Transisi persp↔ortho mempertahankan tinggi dunia terlihat di
  target dua arah, termasuk setelah zoom roda di ortho (jarak
  perspektif dihitung dari tinggi efektif ortho).
- Zoom/pan proporsional dinyatakan eksplisit: dolly eksponensial,
  pan diskalakan OrbitControls menurut jarak/frustum;
  `zoomToCursor=false` agar orbit centre tidak bergeser saat zoom.
  `panWorldPerPixel` terekspos di `cameraInfo`.
- Gesture dipertahankan persis: tengah orbit, Shift+tengah pan,
  kanan pan menyusuri tanah, roda zoom, numpad 1/3/7/5/./Home
  lewat registry shortcut tunggal (tidak diubah).
- `cameraInfo` kini juga melaporkan near/far/zoom/panWorldPerPixel
  dan tinggi ortho efektif; `viewportInfo.navigation` melaporkan
  konfigurasi orbit untuk validasi.

## Test

- `scripts/test-navigation.mjs`: **31 passed, 0 failed** (fit aspect
  sempit>persegi, sphere termuat, clamp, clip, round-trip ortho,
  pan proporsional 10×, zoom simetris, arah dipertahankan).
- Seluruh suite JS: **2.244 passed / 34 suite, 0 failed**;
  `tsc --noEmit` bersih; build lulus.
- Windows: `npm run validate:phase12-navigation` (objek jauh ±2.500,
  frame-all/focus/clip, numpad asli, zoom roda ortho + balik,
  tombol mouse, JSON+screenshot, exit 0/1/2; structural-only exit 0
  terverifikasi headless). Belum dijalankan di Windows Bent.
