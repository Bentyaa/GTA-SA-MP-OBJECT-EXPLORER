# Phase 11 P11-6 — Asset Resolver & Library Intelligence

Tanggal: 29 Desember 2026 · Branch: `phase11-asset-engine` · Status: headless selesai, validasi Windows pending

## Audit resolver yang sudah ada

Resolver P6-3 sudah matang dan tidak diubah urutan keputusannya:

- **Definisi IDE duplikat** (Model ID sama / nama sama): kategori
  map/core/gameplay di atas samp/unreferenced → kelengkapan relasi
  DFF/TXD/COL → urutan discovery gta.dat → penentu stabil file+baris.
  Yang kalah tetap tersimpan dan terlihat di keputusan.
- **Entry duplikat antar-arsip** (DFF/TXD/COL nama sama): urutan
  discovery arsip gta.dat → path arsip + index entry. Hanya entry
  bounds-ok dari scan completed terbaru per arsip yang bisa menang;
  scan parsial/batal/gagal tidak pernah mewakili arsip.
- **COL name-first**: nama model persis menang walau header Model ID
  berbeda; header ID hanya dipakai bila nama tidak ditemukan.
  Selisih header, ID menunjuk model lain, dan nama cocok banyak
  model COL dicatat sebagai provenance, bukan disembunyikan.
- **Cache GLB** (P7-1b): key berversi memuat identitas entry pemenang
  + hash byte DFF/TXD, jadi reimport/rescan yang mengganti pemenang
  tidak pernah menyajikan GLB pemenang lama; baris cache lama tidak
  dihapus diam-diam, hanya tidak disajikan.
- **Reimport**: relasi frozen per kategori ditandai stale (P7-1c)
  dan disebut di alasan keputusan; kelengkapan basi tidak dipakai
  diam-diam.
- Laporan agregat sudah ada: `resolver_decisions` (paginasi duplikat
  + konflik entry), `resolver_report`, ekspor JSON terjaga.

Kekurangan yang ditemukan audit: belum ada satu permukaan per-model
yang menjawab sekaligus "kenapa DFF/TXD/COL ini yang terpilih, apa
yang hilang, apa konfliknya, apa yang tidak didukung". Provenance di
`model_details` kaya tetapi tersebar per field.

## Yang ditambahkan

Modul baru `src-tauri/src/diagnostic.rs` (read-only, tidak memutuskan
apa pun sendiri — pemenang selalu dari `resolver`/`col_index`):

- `model_diagnostic(entryName)` → `ModelDiagnostic`:
  - keputusan IDE lengkap (pemenang, yang kalah, faktor penentu, alasan),
  - keputusan entry DFF dan TXD (pemenang, duplikat yang kalah, faktor),
  - diagnostic COL name-first (status, provenance, pilihan, selisih
    header, ID menunjuk lain, nama multi-model, jumlah kandidat),
  - `missing[]` dependensi hilang yang diketahui,
  - `conflicts[]` duplikat/selisih (yang kalah tetap tersimpan),
  - `unsupported[]` data tidak didukung (mis. COL unsupported/COL4),
  - `notes[]` kejujuran status (tanpa definisi IDE = tidak diketahui,
    bukan dinyatakan hilang; relasi stale disebut).
- Command Tauri `model_diagnostic`, tipe + API TypeScript
  (`ModelDiagnostic`, `modelDiagnostic()`).
- Panel **"Diagnostic resolver (P11-6)"** di inspector viewer di
  bawah Provenance: pemenang DFF/TXD + faktor, status COL, lalu
  baris Hilang/Konflik/Tidak didukung. Kegagalan mengambil diagnostic
  tidak pernah memblokir preview.

## Jaminan tidak berubah

- Urutan precedence, name-first COL, dan pemenang tidak diubah;
  diagnostic hanya merakit hasil resolver yang sama.
- Duplikat tidak dihapus, Model ID tidak diubah/dikarang.
- Tanpa migrasi, tanpa dependensi baru, ekspor Pawn tidak disentuh.
- Fixture regresi: diagnostic model tak dikenal jujur (tidak
  diketahui ≠ hilang), klasifikasi corpus + diagnostic `house`
  (TXD hilang disebut, COL `name+id` resolved). Script Windows
  membuktikan pemenang diagnostic == `model_details` pada sampel nyata.

## Validasi

- Rust: lihat `PHASE_11_VALIDATION_PERFORMANCE_REPORT.md` (satu run gabungan).
- Windows pending: `npm run validate:phase11-resolver-corpus`
  (read-only, JSON + screenshot, exit 0/1/2).
