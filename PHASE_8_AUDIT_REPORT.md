# PHASE_8_AUDIT_REPORT.md — Audit pasca-Phase 7

Audit read-only 2026-12-28 terhadap isi Phase 7 ter-merge ke `main`
(`978a847` + `300534f`); clone audit berada di isi yang sama sebelum merge.
Tidak ada implementasi diubah, tidak ada commit/push/merge, tidak ada unduhan,
aset GTA dan `D:\SERVER_SAMP_CEF` tidak disentuh.

## 1. Regresi Phase 1–7 (Linux headless, dijalankan audit ini)

| Perintah | Hasil aktual |
|---|---|
| `npm run test:coords` | 21 lulus, 0 gagal |
| `npm run test:pawn` | 253 lulus, 0 gagal |
| `npm run test:material` | 74 lulus, 0 gagal |
| `npm run test:phase5` | 42 lulus, 0 gagal |
| `npm run test:hierarchy` | 59 lulus, 0 gagal |
| `npm run test:runtime` | 170 lulus, 0 gagal |
| `npm run test:guard` | 96 lulus, 0 gagal |
| `npm run test:material-preview` | 75 lulus, 0 gagal (2000 polos + 50 material build 36,1 ms headless) |
| `npm run build` | lulus 2,76 s; peringatan chunk >500 kB (index 923 kB) |
| `cargo test --lib` / `cargo check` | **tidak dapat dijalankan**: pustaka sistem Tauri Linux (gdk-3.0/gdk_pixbuf) tidak ada di lingkungan audit; stub sesi lama sudah tidak tersedia. Bukan kegagalan kode, tetapi backend Rust tidak terverifikasi ulang di audit ini |

Total JS: **790 cek lulus, 0 gagal**. Ini bukti headless/sintetis. Bukti
Windows asli Phase 7 tetap yang tercatat di repo: P7-1 (COL 10.742 body-valid
dari 16.161 definisi, 6/6 winner), material (compile 4 target, getter
readback streamer/streamer-ex, visual in-game cocok), P7-6 (guard 96, pawn 253,
pawn-compile 20 file, runtime/hierarchy/studio/coll-col4 lulus). Scan/index,
DFF/TXD/COL, viewer, texture inspector, studio, gizmo, undo/redo, scene
save/load tidak dijalankan ulang terhadap aset asli di audit ini — statusnya
"terbukti di Phase 5–7, regresi headless hijau", bukan bukti baru.

## 2. Export safety — temuan

- **Overwrite senyap terbukti dari kode**: `export_pawn_file`
  (`src-tauri/src/commands.rs`) menulis `std::fs::write` ke
  `Documents/GTA SA-MP Object Explorer/exports/<nama-scene>.pwn` tanpa cek
  keberadaan dan tanpa konfirmasi UI (`src/views/studio.ts` langsung toast
  sukses). Ekspor scene bernama sama menimpa ekspor sebelumnya tanpa jejak.
  `export_resolver_report` sama: `resolver-report.json` selalu ditimpa.
- Reproduksi: ekspor scene "mapping" dua kali dengan isi berbeda; file kedua
  menggantikan pertama, tidak ada peringatan.
- Path traversal aman: nama file disanitasi ke leaf (separator, `:` dll.
  menjadi `_`, panjang dibatasi, konten maks 8 MB), tujuan tetap di folder
  exports Documents — tidak bisa diarahkan keluar workspace oleh pengguna,
  tetapi juga tidak bisa memilih folder tujuan.
- Guard produksi (`lib-guard.mjs`) melindungi script validasi, bukan jalur
  ekspor aplikasi; karena tujuan ekspor tetap dan tersanitasi, risiko produksi
  rendah, risiko kehilangan ekspor lama nyata.
- Rekomendasi: konfirmasi overwrite atau nama berstempel waktu/versi, dan
  tampilkan path tujuan sebelum menulis (lihat plan P0-1).

## 3. Material preview

Terbukti (Windows Phase 7): single-geometry (`dff-single-geometry`), tekstur
pengganti dari TXD winner resolver, tint ARGB, slot di luar daftar material
berlabel tidak diterapkan, ekspor slot tetap ditulis apa adanya, visual
in-game cocok untuk lane uji.
Belum terbukti: pemetaan slot multi-geometry memakai urutan flatten DFF
(`dff-flattened-multi-geometry`, diasumsikan, berlabel di inspector, belum
dibuktikan screenshot in-game model multi-geometry); material-text canvas
aproksimasi font/wrap, kode `~x~` dibuang; konsistensi viewport vs ekspor
terbukti untuk kasus uji, bukan untuk semua model. Getter readback hanya
streamer/streamer-ex; samp/player observasi.

## 4. COL dan kompatibilitas aset

Parser COL2/COL3/COLL body-valid vs header-only vs malformed terpisah dan
tervalidasi korpus Windows (10.155 model body-valid, 0 malformed di indeks;
COLL 30/36 tiling exact). Enam known-corrupt `peds.col` tetap malformed
berlabel, tidak dihitung resolved — benar, jangan diubah. COL4: 0 sampel di
6/6 arsip, unsupported eksplisit. Resolver name-first dengan provenance,
coverage stale per kategori, keduanya tervalidasi P7-1. Risiko tersisa:
model multi-geometry dan COL4 tanpa sampel tidak bisa ditutup tanpa data baru.

## 5. open.mp readiness

Belum tervalidasi: qawno tidak ditemukan di lokasi yang diperiksa Phase 6/7,
compile open.mp selalu `skipped-by-flag`/`prerequisite-missing`, runtime
open.mp tidak pernah dijalankan. Kebutuhan: qawno pawncc + include open.mp,
server open.mp terisolasi, lalu compile 20 ekspor yang sama + runtime lane.
Tidak ada unduhan dilakukan. Target `CreateObject` yang sama bukan bukti.

## 6. Performance

Bukti repo (Windows WebView2): hierarchy 5.000 objek render virtual 1,0 ms,
DOM 154 elemen, selection 2,9 ms, undo 3,5 ms, draw calls 13; studio 500
objek fps 100, heap 24,3 MB. Audit ini hanya headless Linux (material-preview
di atas); tidak ada benchmark Windows baru, jadi tidak ada regresi performa
yang terbukti maupun tersangkal di audit ini. Chunk JS 923 kB peringatan build.

## 7. Dokumentasi

README akurat soal fitur dan Known Limitations, tetapi usang soal status:
baris 60–63 dan tabel Phase 7 masih "berjalan di branch phase7-planning
(belum di-merge), P7-6 masih berjalan" padahal sudah ter-merge dan P7-6
tervalidasi. Laporan fase konsisten dengan bukti; tidak ditemukan klaim
validasi dari inspeksi kode saja selain yang memang berlabel.

## Risiko dan keterbatasan ringkas

P0: overwrite ekspor senyap. P1: backend Rust tidak terverifikasi ulang di
Linux tanpa pustaka sistem; README status usang. P2: open.mp, multi-geometry
preview, COL4. P3: chunk size, pilihan folder ekspor.
