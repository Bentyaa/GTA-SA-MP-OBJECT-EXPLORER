# PHASE 12 SNAP REPORT — P12-3 Modal Transform Snap

Tanggal: 29 Desember 2026 · Baseline: Phase 11 + P12-1 + P12-2
lokal (belum push) · MANUAL REVIEW PENDING (visual Bent).

## Audit baseline

Snap gizmo P9/P10: toggle `snapEnabled` **bawaan mati**, nilai
POS 1 / ROT 15 / SCL 0,1 di strip pengaturan. Snap permukaan
P10-8: toggle terpisah, bawaan mati, hanya drag gizmo Move
horizontal, permukaan = mesh scene terlihat atau grid z=0 —
**bukan tanah GTA asli** (aplikasi tidak memuat terrain GTA).
Modal B2 belum mengenal snap sama sekali.

## Implementasi

- **Snap grid modal** mengikuti toggle + nilai POS/ROT/SCL yang
  sama dengan gizmo (satu sumber, tanpa setting kedua). Bawaan
  mati sesuai baseline — rasa drag yang sudah disetujui tidak
  berubah. Grab mouse ter-snap per sumbu ke POS, rotate mouse ke
  ROT, scale mouse ke kisi faktor 1 + k·SCL. Kunci sumbu/bidang
  tetap berlaku; komponen di luar constraint tetap nol.
- **Angka ketik persis tidak pernah ter-snap** (2,37 tetap 2,37
  walau snap on), untuk grab/rotate/scale.
- **Ctrl saat modal** men-toggle snap hanya untuk modal itu
  (pola Blender); prefs persisten tidak berubah. Terdaftar di
  registry shortcut tunggal sebagai `modal-snap` (konteks modal),
  muncul di panel bantuan; tidak ada daftar shortcut kedua.
- **Snap permukaan modal**: toggle permukaan yang sama kini juga
  berlaku pada grab modal **mouse horizontal** (sumbu Z dan
  bidang yang menggerakkan Z tidak pernah snap — aturan P10-8
  yang sama, supaya objek selalu bisa diangkat). Anchor median
  seleksi menempel ke permukaan scene/grid di bawahnya
  (`surfaceHitsBelow` + `snappedAnchorZ`, seleksi dikeluarkan
  dari target), seluruh seleksi bergeser dz yang sama. Angka
  ketik tidak terpengaruh. Ini geometri scene saja, tidak pernah
  diklaim tanah GTA.
- Indikator modal + status bar membedakan keduanya secara
  eksplisit, mis. `snap grid ON + snap permukaan ON (Ctrl)`.
  Strip pengaturan kini punya tombol Grid/Permukaan berstatus
  aktif di samping nilai POS/ROT/SCL; menu Object checked tetap.
- Objek terkunci tidak pernah berubah; batal memulihkan snapshot
  persis; konfirmasi satu undo. Ekspor Pawn tidak disentuh.

## Bukti headless

- `scripts/test-pivot-snap.mjs` (**43 passed**, bersama P12-2):
  grab/rotate/scale snap mouse, sumbu + bidang, angka ketik
  persis, increment invalid aman, Ctrl override dua arah,
  indikator grid vs permukaan, registry `modal-snap` tunggal.
  `test-shortcuts-history` diperbarui untuk id baru: **394 passed**.
- Script B2 lama `validate-blender-transform.mjs` kini mematikan
  snap di setup dan memulihkan prefs Bent di akhir, supaya
  preview mouse-nya deterministik apa pun prefs.
- Full JS: **2.213 passed / 33 suite, 0 failed**; tsc bersih;
  build lulus (warning chunk three-core lama tetap, P12-5).

## Validasi Windows (pending Bent)

`npm run validate:phase12-snap` — CDP WebView2 + mouse asli:
grab 47px ter-snap +2, Ctrl off jadi 4,7, batal bersih, angka
2,37 persis, rotate ter-snap 30°, scale ter-snap 1,2, permukaan
horizontal menempel sesuai `surfaceHitsBelow`, indikator
terbedakan, terkunci utuh, screenshot, scene uji dihapus, prefs
dipulihkan. Exit 0/1/2, JSON + PNG di `validation/`.
Structural-only exit 0 terverifikasi headless; hasil Windows
belum diklaim.
