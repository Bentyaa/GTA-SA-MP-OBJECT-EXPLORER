# Phase 11 — P11-2 TXD dan Texture Compatibility

Tanggal: 29 Desember 2026. Branch `phase11-asset-engine`.

## Audit format

Decoder yang sudah ada: DXT1, DXT3, DXT5, A8R8G8B8, X8R8G8B8.
Format lain dikembalikan `Ok(None)` (unsupported jujur, bukan
piksel karangan). Palette (P8) tetap unsupported: layout palette
di TXD RenderWare belum terbukti dari sampel, tidak ditebak.

## Bug ditemukan dan diperbaiki

**DXT5 alpha cabang a0 ≤ a1 salah**: indeks 6/7 seharusnya
0/255, kode lama menghitung interpolasi dan underflow `u16`
pada indeks 7. Diperbaiki ke rumus BC3 standar; fixture
pixel-exact membuktikan kedua cabang
(a0>a1: 255,0,218,182,145,109,72,36;
a0≤a1: 0,255,51,102,153,204,0,255).
DXT5 korpus nyata tetap **Unverified** sampai sensus Windows
`validate:phase11-txd-material` menemukan sampelnya.

## Decoder baru (fixture sintetis pixel-exact)

- 16-bit: R5G6B5, X1R5G5B5, A1R5G5B5 (alpha 1-bit), A4R4G4B4.
- A8: putih + alpha.
- Channel order BGRA→RGBA, X8 alpha dipaksa opaque, DXT3 alpha
  nibble ×17, DXT1 clip ukuran bukan kelipatan 4, truncated
  ditolak. Orientasi: baris atas dulu, V dibalik di GLB
  (1−v) seperti sebelumnya; tidak ada pitch padding pada format
  ini (baris rapat), dibuktikan fixture 2×2/4×1.
- Mipmap: hanya level 0 didekode, GPU membangun chain sendiri;
  `levels` dilaporkan, `level0_bytes` memvalidasi kecukupan
  data. Level >0 tidak diklaim didekode.

## Mask composition

Nama mask dari DFF (P11-1) menang, lalu field mask raster TXD.
Komposisi `alpha = min(alpha diffuse, nilai mask)`; nilai mask
dari channel alpha bila bervariasi, selain itu luminansi
(konvensi mask grayscale GTA SA). Dimensi harus sama persis —
mismatch = diagnostic, tekstur asli dipertahankan, tidak ada
resize diam-diam. Mask tidak ditemukan = diagnostic bernama.
Mask tidak diemisikan sebagai tekstur GLB. Tidak diasumsikan
semua tekstur bermask: hanya material yang menyebut mask.

## Texture inspector

`TextureEntry` kini membawa `txdName`, `maskName`, `dataSize`,
`decoderStatus` (supported/unsupported/truncated dari
`level0_bytes` vs data tersedia), selain nama raster, dimensi,
format, mipmap count, hint alpha (`format_has_alpha`). UI
Texture Browser menampilkan semuanya. Cache/resolver tidak
berubah: hanya TXD winner yang dibaca, tidak ada substitusi
nama mirip.

## Test

Fixture baru `tests_txd_p11.rs` (7 test). Angka cargo/JS/build
final ada di laporan material dan ringkasan tahap.
Script Windows `npm run validate:phase11-txd-material`:
sensus format raster TXD nyata, field inspector, thumbnail,
preview material, JSON+screenshot, exit 0/1/2.
**Validasi Windows pending**, belum diklaim lulus.

## File

Dibuat: `PHASE_11_TXD_REPORT.md`, `PHASE_11_MATERIAL_REPORT.md`,
`src-tauri/src/assets/tests_txd_p11.rs`,
`scripts/validate-phase11-txd-material.mjs`.
Diubah: `src-tauri/src/assets/txd.rs`, `convert.rs`, `glb.rs`,
`explorer.rs`, `mod.rs`, `tests_decoder.rs`, `src/lib/types.ts`,
`src/views/textures.ts`, `package.json`.
