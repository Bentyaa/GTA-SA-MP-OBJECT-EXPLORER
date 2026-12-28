# Phase 10 — Laporan Akhir (Mapping Workflow & Editor Refinement)

Status: **implementasi Stage 1–9 selesai di working tree, belum
di-commit/push/merge** — publikasi menunggu instruksi terpisah Bent.
Validasi Windows/WebView2, cargo Windows, dan penilaian manual Bent
**seluruhnya masih pending**: angka di laporan ini adalah headless
Linux (JS) dan Rust stub-linking, **bukan bukti Windows**. Tidak ada
fitur yang dinyatakan tervalidasi Windows.

Baseline: `main` `02d085a`, JS 1.251 passed, Rust Windows 175 passed,
migrasi sampai 0016. Keputusan Bent terkunci di `PHASE_10_PLAN.md`
diikuti persis; P10-9 thumbnail/koleksi dilewati sesuai keputusan.

## 1. Ringkasan fitur terpilih

- **P10-1 Recovery saat startup** (Stage 1): modal "Pulihkan draft
  autosave?" dicek saat startup aplikasi (dashboard), bukan hanya
  masuk Mapping Studio. Satu jalur bersama dashboard+Studio, gate
  per versi draft mencegah modal ganda dalam satu sesi, Pulihkan
  dari dashboard membuka Studio dengan draft dirty, Buang menghapus
  draft saja (simpan manual utuh), kegagalan IPC tampil jujur
  (modal error + Coba lagi), menutup modal = Nanti. Draft tidak
  pernah diterapkan diam-diam, tidak pernah menimpa simpan manual.
- **P10-2 Copy-paste antar scene** (Stage 2): clipboard internal
  model data tunggal `gtoe-object-clipboard` v1 (properti lengkap,
  material deep-copy, grup, visibility, posisi absolut+relatif
  jangkar centroid), bertahan antar scene dalam sesi. Ctrl+C
  melewati terkunci (terhitung), **Ctrl+V = Paste in Place**
  (keputusan terkunci), Tempel di Kamera alternatif, instance baru
  nama unik tidak terkunci, hasil tempel terpilih, satu undo.
  RemoveBuilding tidak ikut (data scene).
- **P10-3 Box select** (Stage 2): tombol mode khusus toolbar
  (keputusan terkunci), klik kiri menggambar kotak, kriteria jujur
  pivot terproyeksi di dalam kotak, terkunci/tak terlihat/di
  belakang kamera dilewati, Shift/Ctrl+seret menambah, Esc keluar,
  gizmo nonaktif selama mode, eksklusif dengan mode letak, pan/zoom
  tetap. Seleksi tidak masuk undo, tidak memutasi objek.
- **P10-4 Preset + riwayat ekspor** (Stage 3): dialog Export Pawn
  membuka dari preset per scene (semua kontrol), fallback pengaturan
  global terakhir lalu default lama persis; perubahan kontrol
  langsung tersimpan. Riwayat per scene (10 tampil, 50 disimpan)
  tercatat hanya setelah file .pwn benar-benar tertulis — Batal
  timpa tidak tercatat. Preset hanya mengisi kontrol; isi/format
  Pawn, player literal, perlindungan timpa+fingerprint+guard tidak
  berubah. Duplikat scene menyalin preset, bukan riwayat.
- **P10-5 Penanda 3D RemoveBuilding** (Stage 3): bola tembus
  pandang oranye-merah skala=radius persis (lantai visual 0,1),
  satu InstancedMesh 1 draw call, toggle toolbar persisten, klik
  penanda membuka daftar terfokus. Objek selalu menang picking;
  penanda tidak ikut seleksi/placement/box-select/ekspor objek.
- **P10-6 Pencarian asset lanjutan** (Stage 4): filter server-side
  kategori/section IDE + status DFF/TXD/COL resolved/missing/
  unknown atas definisi pemenang resolver, facets dengan count,
  urutan whitelist stabil (nama/Model ID/ukuran), paginasi+total
  jujur, `queryMs` tampil, badge kategori/section/status/definisi/
  relasi basi. Duplikat kalah tidak dihapus; teks tetap cocok
  definisi kalah. Tanpa thumbnail (P10-9 dilewati).
- **P10-7 Shortcut, panel bantuan, riwayat undo** (Stage 4):
  registry tunggal 25+ entri membangkitkan handler dan panel
  (tidak bisa berbeda), semua pintasan lama persis, baru H
  sembunyi/tampil, L kunci seleksi, Ctrl+Shift+V paste kamera,
  `?` panel. Panel "Pintasan & Riwayat" dengan lompat riwayat
  undo/redo (klik entri/Awal). Guard modal/typing dipertahankan;
  terkunci tidak pernah berubah oleh H/L.
- **P10-8 Drop to surface + snap permukaan** (Stage 5): Turunkan
  ke Permukaan per objek ke mesh scene terlihat (terkunci termasuk)
  atau grid z=0 — dinyatakan bukan tanah GTA asli; sesama seleksi
  dikecualikan, tidak pernah menaikkan, terkunci dilewati
  terhitung, hanya Z berubah, satu undo. Snap permukaan gizmo
  toggle persisten **bawaan mati**, hanya sumbu horizontal, multi
  bergeser sebagai satu.
- **P10-9 Thumbnail/koleksi: DILEWATI** atas keputusan Bent.
- **P10-10 Nested groups** (Stage 6): jalur grup bersarang pada tag
  grup yang sudah ada (pemisah U+001F, maks 8 tingkat), nama datar
  lama = satu grup tingkat atas identik. Hierarchy pohon rekursif
  (header leluhur, indentasi, hitungan rekursif, collapse subpohon,
  filter jalur), semua aksi grup rekursif satu undo dengan terkunci
  dilewati terhitung (rename/pilih/visibility/lock/duplicate/
  delete/ungroup/drag), siklus dan bentrok nama saudara ditolak,
  ekspor komentar `// Group: A / B / C` dan impor round-trip,
  clipboard membawa jalur apa adanya.
- **P10-11 Template/prefab grup** (Stage 7): template global
  persisten menyimpan **persis payload clipboard P10-2** (tidak ada
  format kedua), divalidasi backend saat simpan dan muat, nama
  duplikat ditolak tidak menimpa diam-diam, dialog simpan/sisip di
  kamera/sisip di tempat/rename/hapus, sisipan instance baru nama
  unik tidak terkunci terpilih satu undo, struktur bersarang +
  material utuh.
- **P10-12 Measurement tool** (Stage 8): mode Ukur toolbar, klik
  A→B pada permukaan objek (terkunci termasuk) atau grid z=0 tanpa
  snap, label jarak+delta persis, pratinjau hover, klik ketiga
  mulai baru, Esc bersih, eksklusif dengan mode letak/box select,
  pan/zoom tetap. Sementara saja: tidak masuk seleksi/undo/draft/
  simpan/ekspor.
- **P10-13 Housekeeping + folder ekspor pilihan** (Stage 9): folder
  ekspor dapat dipilih pengguna (persisten, validasi backend,
  folder dibuat + dibuktikan bisa ditulis), guard
  `SERVER_SAMP_CEF` diperkuat termasuk symlink/junction dan dinilai
  ulang saat menulis, penolakan tidak mengubah pengaturan dan
  tidak menulis diam-diam ke folder lama; perlindungan timpa +
  fingerprint + preset/riwayat utuh di folder mana pun; isi Pawn
  byte-identik terbukti golden hash. Code-splitting per rute +
  vendor chunk; komentar migrasi 0008 diluruskan (komentar saja,
  tanpa checksum); warning unused import `tests_glb.rs` dihapus.

## 2. Daftar stage dan status

| Stage | Item | Status implementasi | Bukti Windows |
|---|---|---|---|
| 0 | Finalisasi rencana | Selesai | — |
| 1 | P10-1 | Selesai, laporan stage 1 | Pending Bent |
| 2 | P10-2 + P10-3 | Selesai, laporan stage 2 | Pending Bent |
| 3 | P10-4 + P10-5 | Selesai, laporan stage 3 | Pending Bent |
| 4 | P10-6 + P10-7 | Selesai, laporan stage 4 | Pending Bent |
| 5 | P10-8 | Selesai, laporan stage 5 | Pending Bent |
| 6 | P10-10 | Selesai, laporan stage 6 | Pending Bent |
| 7 | P10-11 | Selesai, laporan stage 7 | Pending Bent |
| 8 | P10-12 | Selesai, laporan stage 8 | Pending Bent |
| 9 | P10-13 | Selesai, laporan stage 9 | Pending Bent |

## 3. Semua file berubah (gabungan, deduplikasi)

Baru (source): `src/lib/recovery.ts`, `src/studio/clipboard.ts`,
`src/studio/box-select.ts`, `src/studio/export-preset.ts`,
`src/studio/remove-building-markers.ts`, `src/studio/shortcuts.ts`,
`src/studio/surface.ts`, `src/studio/groups.ts`,
`src/studio/templates.ts`, `src/studio/measurement.ts`,
`src/lib/export-folder.ts`, `src-tauri/src/templates.rs`.

Baru (migrasi): `src-tauri/migrations/0017_export_presets_history.sql`,
`0018_nested_groups.sql`, `0019_group_templates.sql`,
`0020_app_settings.sql`.

Baru (test/script): `scripts/test-clipboard-box.mjs`,
`test-export-preset.mjs`, `test-remove-building-markers.mjs`,
`test-shortcuts-history.mjs`, `test-surface.mjs`,
`test-nested-groups.mjs`, `test-templates.mjs`,
`test-measurement.mjs`, `test-export-folder.mjs`,
`validate-recovery-startup.mjs`, `validate-clipboard-box.mjs`,
`validate-export-preset-markers.mjs`,
`validate-asset-search-shortcuts.mjs`, `validate-surface.mjs`,
`validate-nested-groups.mjs`, `validate-templates.mjs`,
`validate-measurement.mjs`, `validate-export-folder.mjs`.

Baru (dokumen): `PHASE_10_PLAN.md`, `PHASE_10_STAGE_1_REPORT.md`
s.d. `PHASE_10_STAGE_9_REPORT.md`, laporan akhir ini.

Diubah: `src/main.ts`, `src/views/studio.ts`, `src/three/studio.ts`,
`src/studio/environment.ts`, `src/studio/viewport.ts`,
`src/studio/library.ts`, `src/studio/history.ts`,
`src/studio/hierarchy.ts`, `src/studio/model.ts`,
`src/studio/pawn.ts` (komentar jalur grup saja),
`src/studio/pawn-import.ts`, `src/studio/clipboard.ts` (sanitasi
jalur, Stage 6), `src/studio/shortcuts.ts` (entri measure, Stage 8),
`src/lib/types.ts`, `src/lib/scenes.ts`, `src/lib/export-file.ts`,
`src/styles/theme.css`, `vite.config.ts`, `package.json`,
`README.md`, `scripts/test-environment.mjs`,
`scripts/test-shortcuts-history.mjs` (Stage 8),
`src-tauri/src/scenes.rs`, `src-tauri/src/commands.rs`,
`src-tauri/src/lib.rs`, `src-tauri/src/db/migrations.rs`,
`src-tauri/src/assets/explorer.rs`,
`src-tauri/src/assets/tests_explorer.rs`,
`src-tauri/src/assets/tests_glb.rs` (unused import),
`src-tauri/migrations/0008_phase6_col_index.sql` (komentar saja).

## 4. Semua migrasi database

Semua aditif; scene lama tetap terbuka di tiap langkah (teruji test
migrasi berurutan):

- **0017** `scene_export_presets`, `export_global_preset`,
  `scene_export_history` (cascade hapus scene).
- **0018** `scene_groups` mematerialkan pohon grup; grup datar lama
  menjadi baris tingkat atas identik.
- **0019** `group_templates` global, mulai kosong.
- **0020** `app_settings` kosong = perilaku folder default lama
  persis.

## 5. Hasil test akhir (dipisah per bukti)

- **JavaScript headless Linux: 1.776 passed, 0 failed, 26 suite**
  (Stage 9). Progresi: 1.251 → 1.262 → 1.300 → 1.366 → 1.598 →
  1.632 → 1.680 → 1.713 → 1.745 → **1.776**. `npx tsc --noEmit`
  bersih dan `npm run build` lulus di tiap stage.
- **Rust Linux stub-linking: 195 passed, 0 failed, 26 ignored**
  (Stage 9; progresi 179 → 184 → 186 → 191 → 195; Stage 1/2/5/8
  backend tidak berubah). Stub linking bukan bukti GUI/WebView2.
  **Cargo Windows pending Bent**, diharapkan 195 passed (test
  symlink khusus Unix tidak jalan di Windows).
- **Windows WebView2: belum ada hasil sama sekali.** Sembilan
  script validasi siap (total 168 cek diharapkan), semuanya baru
  lulus syntax/`--help`/`--structural-only` exit 0 dan tanpa CDP
  exit 2 tanpa laporan di Linux.
- **Manual Bent / in-game: belum dilakukan** untuk item Phase 10
  mana pun.

## 6. Validasi Windows untuk Bent (berurutan)

Backend dan migrasi 0017–0020 berubah: **restart aplikasi dulu**
dari kode ini agar migrasi jalan pada database Bent, aplikasi jalan
dengan port 9222, scene sekali pakai bersih (semua script
membersihkan scene terbuka, membuat+menghapus scene uji uniknya
sendiri, prompt recovery Bent dijawab Nanti, preferensi yang diubah
dipulihkan):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
npm run tauri dev
```

Di terminal kedua, berurutan:

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
cargo test --manifest-path src-tauri\Cargo.toml
npm run validate:recovery-startup
npm run validate:clipboard-box
npm run validate:export-preset-markers
npm run validate:asset-search-shortcuts
npm run validate:surface
npm run validate:nested-groups
npm run validate:templates
npm run validate:measurement
npm run validate:export-folder
```

Diharapkan: cargo **195 passed**; script berturut-turut **15, 16,
16, 26, 15, 26, 21, 17, 16 cek LULUS exit 0** (total 168). Bukti
yang akan dihasilkan (belum ada): `validation/*-validation.json` +
screenshot PNG per script (`recovery-startup`, `clipboard-box`,
`export-preset-markers`, `asset-search-shortcuts`, `surface`,
`nested-groups`, `templates`, `measurement`, `export-folder`).
Catatan script terakhir: bila file ekspor senama sudah ada di folder
default, cek byte dinyatakan gagal dengan catatan tanpa menimpa file
bukan buatannya — hapus/rename file itu lalu ulangi.

Urutan ini disengaja: cargo+migrasi dulu (fondasi data), recovery
awal (bootstrap startup), lalu workflow per stage, folder ekspor
terakhir (menyentuh pengaturan persisten, dipulihkan script).

## 7. Regression ditemukan dan diperbaiki

- Stage 2: harness hierarchy headless tanpa `getHelper` Transform
  Controls — optional call, hierarchy kembali 154/154.
- Stage 3: `presetDirty` sempat di helper dialog salah — ketahuan
  `tsc`, dipindah ke helper ekspor.
- Stage 4: run Rust gagal massal karena `/tmp` tmpfs penuh sisa
  fixture (bukan kode); label L diluruskan.
- Stage 6: test migrasi gagal compile borrow — `drop(stmt)`.
- Stage 8: test shortcut diperbarui untuk entri `escape-measure`
  (bukan dilonggarkan).
- Stage 9: menghapus `use std::io::Write` gagal kompilasi (dipakai
  `writeln!`); yang unused `Ordering`. Code-splitting `three/src`
  per subdirektori menghasilkan circular-chunk warning — ditolak.
- Tidak ada regression test lama yang gagal pada hasil akhir:
  1.776/1.776 JS, 195/195 Rust stub.

## 8. Keterbatasan dan pending manual per item

- **Semua item**: bukti WebView2, cargo Windows (stage backend),
  migrasi pada database Bent sebenarnya, dan penilaian manual
  pending. Rasa gestur box select/surface snap/measurement, visual
  penanda RB, enam select filter di pane sempit, panel pintasan,
  indentasi/drag nested, dialog template, navigasi lazy-route, dan
  folder pilihan pribadi Bent belum dinilai Bent.
- P10-1: tutup paksa nyata + modal di dashboard + Buang/Pulihkan
  manual pending; hanya draft teratas per cek yang dimodalkan.
- P10-2: clipboard hanya sesi aplikasi; RemoveBuilding tidak ikut.
- P10-3: kriteria pivot, bukan bounding box.
- P10-4: riwayat hanya ekspor .pwn scene tersimpan.
- P10-5: radius < 0,1 digambar 0,1 (data tetap asli).
- P10-6: filter DFF missing/unknown selalu kosong (katalog hanya
  entry DFF ada); status TXD dari relasi tersimpan tier nama IDE;
  queryMs indeks asli Bent belum terbukti.
- P10-7: lompat riwayat menandai dirty konservatif.
- P10-8: permukaan mesh scene+grid, bukan tanah GTA; pivot bukan
  dasar bounding box; raycast snap 5.000 objek belum diukur.
- P10-10: grup kosong tidak persisten; nama daun berisi ` / `
  ambigu saat impor komentar; nest lewat tombol/prompt, bukan drop
  tengah header.
- P10-11: nama duplikat ditolak (hapus dulu untuk memperbarui);
  payload versi lain ditolak, belum ada migrasi antar versi.
- P10-12: satu pengukuran aktif, tidak tersimpan; tidak menempel
  pivot, bukan tanah GTA.
- P10-13: folder diketik/ditempel (tanpa pemilih grafis, tanpa
  dependensi baru); ekspor resolver ikut folder pilihan.
- Di luar Phase 10 tetap belum terbukti: open.mp tanpa toolchain,
  COL4 tanpa sampel, materialindex multi-geometry universal.

## 9. Kriteria belum terpenuhi penuh

- **Warning chunk**: muat awal turun 1.073.249 B → 22.812 B, tetapi
  chunk vendor `three-core` 602.511 B masih > 500 kB, jadi kriteria
  rencana "tanpa warning lama" belum terpenuhi penuh. Batas warning
  tidak dinaikkan; memecah three per subdirektori ditolak karena
  circular-chunk + risiko inisialisasi.
- **Seluruh kriteria bukti Windows/manual** tiap stage belum
  terpenuhi sampai Bent menjalankan urutan validasi di atas dan
  memberi penilaian manualnya. Implementasi + headless selesai;
  "tervalidasi" belum boleh diklaim.

## 10. Kompatibilitas scene lama dan keamanan ekspor

- Scene lama: grup datar identik, preset None+riwayat kosong,
  template kosong, folder default persis, preferensi baru default
  aman (snap permukaan mati), payload clipboard lama tersanitasi;
  test migrasi 0016→0017→0018→0019→0020 menjaga objek scene lama.
- Ekspor: isi/format Pawn tidak berubah (golden hash byte-identik
  tiga target Stage 9, player literal tetap), timpa hanya setelah
  konfirmasi + fingerprint, Batal tidak mengubah apa pun dan tidak
  mencatat riwayat, guard produksi termasuk junction dinilai saat
  set dan saat menulis, penolakan tidak menulis diam-diam.
- Objek terkunci tidak dimutasi jalur Phase 10 mana pun (copy,
  box, H/L, drop, grup rekursif, template — semua melewati +
  terhitung, command juga menolak). Draft tidak menimpa simpan
  manual. Tanpa dependensi baru, CDN, atau API eksternal.

## 11. Baseline vs akhir

| Ukuran | Baseline `02d085a` | Akhir Phase 10 |
|---|---|---|
| JS headless | 1.251 passed | **1.776 passed, 26 suite** (+525) |
| Rust | 175 passed (Windows) | 195 passed (Linux stub; Windows pending) |
| Migrasi | 0016 | **0020** (4 aditif) |
| Chunk muat awal | 1.073.249 B | **22.812 B** (three-core 602.511 B tersisa) |
| Script validasi baru | — | 9 script, 168 cek diharapkan |
| Bukti Windows Phase 10 | — | **Belum ada, pending Bent** |

## 12. Rekomendasi kesiapan Phase 11/12

Phase 10 **selesai secara teknis di working tree** dan siap
divalidasi Bent dengan urutan bagian 6. Rekomendasi: jangan mulai
Phase 11/12 sebelum (1) cargo Windows + sembilan script lulus di
mesin Bent, (2) penilaian manual gestur/visual Bent masuk dan
perbaikan rasa bila ada selesai, dan (3) Bent memberi instruksi
publikasi (commit/push/merge) — fondasi nested groups + template +
preset adalah permukaan yang akan disentuh asset engine Phase 11,
jadi membuktikan dulu di WebView2 + database asli jauh lebih murah
daripada menemukan regresinya di tengah Phase 11. Setelah gerbang
itu, Phase 11 (asset engine & compatibility) layak direncanakan;
Phase 12 (1.0 finalization) sesudahnya, termasuk keputusan akhir
soal warning chunk three-core.

## 13. Status publikasi

Belum commit, belum push, belum merge, branch tidak diubah.
Publikasi menunggu instruksi terpisah Bent. Berhenti di sini;
Phase 11/12/13 tidak dimulai otomatis.
