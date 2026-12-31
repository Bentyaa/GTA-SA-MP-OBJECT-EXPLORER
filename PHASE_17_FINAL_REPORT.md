# Phase 17 Final Report — Compatibility & Final Validation

Status keseluruhan: **PARTIAL** (bukan COMPLETE: konversi MLO
asli BLOCKED, open.mp BLOCKED, visual MANUAL_REVIEW_REQUIRED).
Baseline main `f541726`, branch `phase17-validation`, lokal
uncommitted (snapshot workflow), tanpa push/merge di stage ini.

| Task | Status | Bukti |
|---|---|---|
| 1 Baseline audit | PASS | PHASE_17_BASELINE_AUDIT.md |
| 2 MLO asli bengkel_free2 | PARTIAL | 37 file, 34 RSC7 inflate persis, Room1–5 string di YTYP |
| 2 Archetype XML asli | UNVERIFIED | 0 file XML di zip |
| 3 Konversi GTA V→SA asli | BLOCKED | geometri RSC7 biner belum terdekode, IR 0 vertex, tidak ada DFF karangan |
| 4 Visual | MANUAL_REVIEW_REQUIRED | PHASE_17_VISUAL_VALIDATION.md, tanpa screenshot headless |
| 5 open.mp | BLOCKED | toolchain absen, inspeksi saja |
| 6 Three.js | PASS | satu instance, three-core 603,88 kB lazy |
| 7 Production safety | PASS | guard diperbaiki+regression test, produksi tidak disentuh |
| 8 Performance | PARTIAL | hierarchy/MLO sintetis terukur, FPS WebView2 pending |
| 9 Regression | PASS | Rust 268, JS 2.289/36, tsc bersih, build ok |
| 10/11 Docs+final | PARTIAL | evidence JSON, SHA-256 sumber 37/37 tidak berubah |

Detail: PHASE_17_REAL_MLO_REPORT.md,
PHASE_17_VISUAL_VALIDATION.md, PHASE_17_OPENMP_COMPATIBILITY.md,
PHASE_17_THREEJS_AUDIT.md, PHASE_17_PRODUCTION_SAFETY.md,
PHASE_17_PERFORMANCE_REPORT.md, validation/phase17/results.json.

Regresi exact stage 2: Rust Linux stub **268 passed, 0 failed,
34 ignored** (bukan bukti WebView2); JS **2.289 passed/36 suites**
(nested-groups sempat gagal timing 100,8 ms saat compile paralel,
rerun 48/48 — flake beban, bukan assertion dilonggarkan);
tsc bersih; build ok. Harness baru
`gta5::tests_phase17::phase17_real_bengkel_probe` (ignored,
env PHASE17_SRC/OUT) menjalankan reader/converter asli pada
aset bengkel read-only.

Manual Bent berikutnya: (1) ekspor XML CodeWalker/Sollumz
bengkel + DDS sidecar, jalankan `validate:phase17-real-mlo`;
(2) visual WebView2 checklist; (3) qawno/open.mp bila ingin
klaim open.mp; (4) validasi Windows cargo+script Phase 17.

## Proposal lanjutan: decoder RSC7 biner native

Agar konversi MLO GTA V tidak lagi mensyaratkan ekspor XML
CodeWalker, diusulkan decoder struktur biner RSC7 di dalam
aplikasi: probe split segmen system/graphics + pointer,
lalu YTD → YDR → YBN → YTYP (archetype MLO) → YMAP,
mengisi model/IR yang sudah ada sehingga converter Phase
14/16 tidak berubah. CodeWalker berubah peran menjadi alat
validasi ground-truth sekali jalan (diff biner vs XML file
yang sama: bengkel, ls_hills_house, Sollumz), bukan
prasyarat produksi. RPF terenkripsi tetap UNSUPPORTED.
Estimasi kasar 9–13 sesi; selesai hanya terbukti bila
paket hasil konversi biner bengkel lulus uji in-game DL.
Detail: [PHASE_17_RSC7_DECODER_PROPOSAL.md](PHASE_17_RSC7_DECODER_PROPOSAL.md).
