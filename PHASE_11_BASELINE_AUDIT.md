# Phase 11 — Baseline Audit Asset Engine (P11-0)

Tanggal: 29 Desember 2026. Baseline main `82aad73` (Phase 10 +
Blender B1–B5 ter-merge, bukti Windows `6eb2645`).
Audit ini read-only terhadap source; angka sampel diambil dari
bukti validasi yang sudah ada di repo, bukan klaim baru.

## Baseline test yang dijalankan ulang

- JS: **2.072 passed, 0 failed, 30 suite** (seluruh `test:*`
  kecuali `test:rust-linux`).
- `tsc --noEmit`: bersih.
- `npm run build`: lulus (warning chunk three-core lama tetap).
- Rust: lihat `PHASE_11_DFF_REPORT.md` (dijalankan setelah P11-1,
  stub linking Linux dinyatakan jujur; baseline Windows Phase 10
  cargo 194 passed).

## Inventaris format

| Format | Status | Bukti sampel | Catatan |
|---|---|---|---|
| IMG VER2 | Fully | 6 archive ditemukan, gta3.img 896,5 MB + gta_int.img 143,1 MB (P6-1) | Scan cancel-safe staging, discovery dari gta.dat |
| IDE | Fully | 57/60 file terimpor awal, 16.161 definisi di DB Bent | Kategori/section, duplikat dipertahankan |
| DFF Clump | Partial → diperkuat P11-1 | 12.964 DFF terindeks; multi-geometry fixture + `a51_radar_scan.dff` nyata | Morph >1 dulu hanya pertama; skin/2DFX belum dicatat; material-list reference belum diresolusi — ketiganya ditutup P11-1 |
| DFF non-Clump (2DFX/PLG root) | Unsupported (dicatat) | 11 file dilewati pada korpus lama | Bukan Clump, memang bukan model |
| TXD DXT1/DXT3 | Fully | 2.759 TXD terindeks | Decoder + fixture |
| TXD DXT5 | Unverified | Decoder ada, korpus nyata belum terbukti | Target P11-2 |
| TXD A8R8G8B8/X8R8G8B8 | Fully | Fixture + korpus | 16-bit/palette belum terbukti ada |
| Texture mask | Partial | Nama mask terbaca mulai P11-1 | Komposisi mask belum diimplementasikan (P11-2) |
| COL2/COL3 | Fully | 10.155 model body-valid dari 251/251 entry, tiling exact | Sphere/box/vertex/face/face-group/shadow |
| COLL v1 | Partial | 30/36 tiling exact, 6 known-corrupt peds.col | Corrupt dicatat malformed, tidak dihitung resolved |
| COL4 | Unsupported — BLOCKED | 0 sampel di 6 archive | Jangan menebak format |
| GLB output | Fully | Cache berkunci resolver winner + hash isi | Provenance per geometry/material |
| Material slot 0–15 | Fully | Preview + compile 4 target + getter readback + visual in-game cocok | materialindex multi-geometry: fixture + 1 model nyata, bukan universal |
| Pawn import | Partial | Fixture + ekspor sendiri + 1 file Texture Studio nyata 351 objek | Bukan klaim semua gamemode |
| open.mp compile | BLOCKED | qawno/include tidak tersedia | Jangan unduh otomatis |

## Batas parser saat audit

- DFF: vertices/triangles maks 2.000.000, frames 100.000, UV set
  maks 8; belum ada cap payload di `parse`, cap geometri/material/
  morph/atomic, cap children chunk — ditambah P11-1.
- TXD: textures maks 8.192, dimensi maks 8.192, pixel bytes maks
  64 MiB.
- COL: entry maks 64 MiB, vertices 200.000, faces 400.000,
  face groups 10.000, spheres/boxes 50.000.
- Chunk RW: bounds-checked, child overrun parent = corrupt.

## Risiko utama

1. Material-list reference slot membuat indeks material segitiga
   bergeser diam-diam (ditutup P11-1).
2. Morph target tambahan hilang diam-diam (ditutup P11-1).
3. Skin/2DFX tidak tercatat sehingga diagnostic tidak bisa
   menjelaskan model ped/efek (dicatat P11-1, preview belum skin).
4. DXT5 dan mask composition belum terbukti korpus (P11-2).
5. Satu file rusak tidak boleh menghentikan scan library —
   pola per-model malformed sudah ada di COL, DFF per-entry.

## Area perbaikan Phase 11

P11-1 DFF (tahap ini), P11-2 TXD/mask, P11-3 material
reconstruction, P11-4 collision viewer, P11-5 GLB validator,
P11-6 resolver diagnostic, P11-7 corpus validation/performance,
P11-8 validasi final. COL4 dan open.mp tetap BLOCKED tanpa
sampel/toolchain nyata.
