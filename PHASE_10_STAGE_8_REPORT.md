# Phase 10 Stage 8 — P10-12 Measurement Tool

Status: implementasi + test headless selesai di workspace. Validasi
Windows/WebView2 **pending Bent** — angka di bawah adalah headless
Linux, bukan bukti Windows. Backend/Rust tidak berubah, tanpa migrasi,
tanpa dependensi baru. Tidak ada commit/push/merge.

## Yang dibuat

- **Modul murni baru `src/studio/measurement.ts`**: jarak 3D, delta
  bertanda + absolut per sumbu, jarak horizontal, state klik
  A → B → klik ketiga mulai ukur baru, hit invalid ditolak tanpa
  mengubah state, label persis
  `Jarak 13.000 · ΔX +3.000 ΔY +4.000 ΔZ +12.000`, teks status
  untuk semua state. Non-finite menghasilkan null, tidak pernah NaN.
- **Mode Ukur toolbar** (`src/views/studio.ts`): tombol segmen
  **Ukur** di samping Box Select, toast petunjuk, status bar
  menampilkan prompt titik A / titik A terpasang + pratinjau hover /
  hasil akhir persis. Pintasan **Esc** keluar mode + menghapus
  garis lewat registry shortcut yang sama dengan panel bantuan
  (`escape-measure`, konteks `measure` di `src/studio/shortcuts.ts`).
- **Viewport** (`src/three/studio.ts`): klik kiri memasang titik A
  lalu B pada permukaan objek scene terlihat (instanced dan
  **terkunci termasuk** — mengukur tidak memutasi) atau bidang grid
  z=0. Raycast memakai jalur placement yang sama dengan snap
  dipaksa mati untuk panggilan itu, jadi titik **persis tanpa snap**
  dan target hanya item/instanced — grid shader, sumbu, ghost,
  gizmo, dan penanda RemoveBuilding tidak pernah kena. Hover
  sesudah A menampilkan garis pratinjau + label tanpa commit.
  Garis kuning + titik ujung cyan/kuning + label sprite di tengah
  garis (canvas, depthTest mati, ukuran mengikuti jarak kamera)
  selalu terbaca; semuanya objek viewport sementara, bukan item
  scene — tidak masuk seleksi, undo, draft, simpan, atau ekspor.
- **Eksklusivitas mode dinyatakan dan ditegakkan dua lapis**
  (view + Studio3D): mode Ukur, mode letak, dan Box Select saling
  eksklusif — menyalakan satu mematikan yang lain (placement
  menang di lapis Three bila dipanggil langsung). Selama mengukur
  klik kiri orbit mati (`orbitMouseButtons(..., measuring)` di
  `src/studio/viewport.ts`), gizmo nonaktif + helper disembunyikan,
  kursor crosshair; **pan klik kanan, dolly tengah, dan zoom roda
  tetap jalan**, titik ukur tidak berubah saat pan. Keluar mode /
  Esc / dispose membersihkan garis, titik, dan label (geometri,
  material, tekstur label dibuang).

## File dibuat/diubah

- Baru: `src/studio/measurement.ts`, `scripts/test-measurement.mjs`,
  `scripts/validate-measurement.mjs`, laporan ini.
- Diubah: `src/three/studio.ts`, `src/views/studio.ts`,
  `src/studio/viewport.ts`, `src/studio/shortcuts.ts`,
  `scripts/test-shortcuts-history.mjs` (daftar ID + konteks measure),
  `package.json` (`test:measurement`, `validate:measurement`).
- Migrasi: tidak ada. Format Pawn: tidak berubah.

## Test (headless Linux, bukan bukti Windows)

- `test:measurement` **27 passed, 0 failed**: segitiga 3-4-12 jarak
  persis 13, delta bertanda/absolut, horizontal 5, arah balik,
  titik sama 0, koordinat negatif/pecahan, non-finite null, -0,
  label persis, state A→B→klik ketiga fresh, hit invalid utuh,
  hitId grid dipaksa null, teks status, tombol orbit mode ukur
  (kiri none/tengah dolly/kanan pan) + normal rotate lagi, Esc
  konteks measure menang hanya di mode, registry/panel bantuan.
- `test:shortcuts-history` **237 passed** (232 + 5 cek entri baru),
  `test:viewport` **28 passed**.
- Seluruh JS: **1.745 passed, 0 failed** (25 suite; Stage 7 1.713
  + 27 measurement + 5 shortcut baru).
- Build `npm run build` lulus (peringatan chunk >500 kB lama tetap).
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0, tanpa CDP exit 2 tanpa laporan.
- Rust tidak dijalankan: backend tidak berubah.

## Validasi Windows (pending Bent)

Aplikasi jalan dengan port 9222, scene sekali pakai bersih (script
membersihkan scene terbuka, membuat scene uji unik lalu menghapusnya,
prompt recovery dijawab Nanti, preferensi autosave dipulihkan):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
npm run validate:measurement
```

Diharapkan LULUS exit 0 (17 cek): toolbar Ukur, mode + tombol orbit,
prompt status, probe titik grid, klik A, hover pratinjau tanpa
commit, klik B jarak/delta persis dari titik terprobe, label+garis
terlihat, seleksi/objek/undo utuh, screenshot
`validation/measurement.png`, pan kanan saat ukur titik tetap,
klik ketiga fresh, Esc bersih + kiri rotate lagi, titik permukaan
objek `surface=object` + hitId benar, eksklusif Box Select dan
mode letak, scene uji dihapus. Laporan
`validation/measurement-validation.json`.

## Regression ditemukan/diperbaiki

- Test shortcut lama menolak registry baru (daftar ID persis +
  konteks sintetis) — diperbarui untuk entri `escape-measure`,
  bukan dilonggarkan; 237/237 lulus.
- Tidak ada regression test lama lain yang gagal (1.745/1.745 JS).

## Keterbatasan dan pengujian manual pending

- Bukti WebView2 apa pun belum ada: klik sungguhan, raycast
  permukaan/grid, label sprite, dan screenshot menunggu run
  `validate:measurement` Bent di Windows.
- Penilaian manual Bent pending: rasa klik A/B, keterbacaan label
  pada zoom jauh/dekat, dan apakah garis cukup jelas di atas objek
  terang.
- Titik ukur adalah titik raycast permukaan/grid persis; alat ini
  tidak menempel ke pivot objek dan tidak mengukur tanah GTA asli
  (grid z=0 / mesh scene saja, sama seperti placement/surface).
- Satu pengukuran aktif saja; tidak ada riwayat pengukuran, tidak
  tersimpan ke scene — sesuai ruang lingkup rencana (sementara,
  Esc menghapus).
