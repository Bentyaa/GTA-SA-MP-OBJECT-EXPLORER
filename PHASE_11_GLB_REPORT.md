# Phase 11 — P11-5 GLB Pipeline & Geometry Correctness

Tanggal: 29 Desember 2026. Branch `phase11-asset-engine`.
Tanpa commit/push per instruksi Bent (push di akhir rangkaian).

## Bug nyata yang ditemukan audit

Di `build_glb` (`src-tauri/src/assets/glb.rs`) dan converter
(`convert.rs`), semuanya provable dari kode:

1. Primitive kosong dan mesh kosong **dibuang diam-diam**
   (`continue`), dan node dibangun dari daftar `translations`
   sehingga indeks mesh node bisa bergeser ke mesh yang salah.
2. Accessor NORMAL/TEXCOORD count memakai
   `max(len, positions)` padahal data yang ditulis selalu
   sepanjang positions — count bisa berbohong.
3. `colors` dengan panjang tidak cocok dibuang diam-diam.
4. Indeks material/tekstur/index vertex di luar rentang tidak
   divalidasi; posisi non-finite menghasilkan min/max tidak valid.
5. Payload tekstur RGBA tidak konsisten membuat PNG writer
   panic (slice di luar rentang).
6. Converter: geometri tanpa segitiga hilang tanpa catatan;
   slot material segitiga di luar rentang di-clamp diam-diam ke
   material terakhir; frame/transform diasumsikan
   `frame_index == geometry_index`, padahal atomic yang
   memetakan geometry→frame.

## Perbaikan

- `validate_glb_model(&GlbModel) -> Vec<String>`: semua masalah
  di atas jadi error eksplisit; `build_glb` menolak dengan daftar
  masalah, tidak ada geometri dibuang/diremap diam-diam. Array
  atribut kosong tetap legal (default diisi/ COLOR_0 diomit),
  non-kosong harus sama persis dengan positions. Translations
  kosong (= nol) atau tepat sejumlah mesh.
- Node kini satu per mesh; accessor count tepat positions;
  total length dicek overflow u32.
- `validate_glb(&[u8]) -> GlbValidation`: validator byte GLB —
  header/chunk, referensi node→mesh, primitive→material/accessor,
  material→texture→image, accessor→bufferView→rentang BIN,
  kesesuaian count POSITION/NORMAL/TEXCOORD_0/COLOR_0, rentang
  index, min/max POSITION vs data aktual, hitungan mesh/
  primitive/material/texture/vertex/triangle, primitive
  ber-COLOR_0, primitive ber-provenance `extras.gtoe`, bounds Y-up.
- Converter: frame/transform dari atomic yang mereferensikan
  geometry (fallback indeks geometry hanya bila tidak ada
  atomic), geometri kosong dan clamp slot material dicatat
  sebagai warning terhitung, dan **setiap GLB hasil konversi
  divalidasi ulang dari byte-nya** — tidak valid = konversi
  gagal, tidak masuk cache. Selisih mesh GLB vs geometri DFF
  dicatat.
- Provenance P7-4 (`dffGeometry`, `dffMaterialIndices`,
  `dffTextureName`) tidak berubah; ekspor Pawn tidak disentuh.

## Fixture (`tests_col_glb_p11.rs`)

- Variasi korpus sintetis: multi-geometry (2 mesh), multi-material
  (3), material bertekstur + tanpa tekstur + sintetis tanpa
  material list, vertex colors di satu primitive, translations
  berbeda — validator: valid, 3 primitive, 9 vertex, 3 triangle,
  1 color primitive, 3 provenance primitive, bounds Y-up tepat.
- Penolakan: primitive/mesh kosong, material/tekstur/index di
  luar rentang, normals 5≠3, colors parsial, translations
  mismatch, NaN, payload tekstur rusak.
- Validator byte menangkap: truncated, magic rusak, index korup
  di BIN.

Satu model multi-geometry nyata (`a51_radar_scan.dff`) + fixture
tidak diklaim membuktikan semua model; validasi Windows memuat
sampel nyata lewat `loadTemplate`.

## Test

- Rust `npm run test:rust-linux`: **215 passed, 0 failed, 26 ignored** (stub linking
  Linux, bukan bukti Windows/WebView2; +5 fixture tahap ini).
- JS: `test:collision-inspect` 13 passed; suite material/
  material-preview/pawn: material 74, material-preview 79, pawn 253 — semua passed.
- `tsc --noEmit` bersih; `npm run build`: lulus (warning chunk three-core lama tetap).
- Windows: `npm run validate:phase11-collision-glb` disiapkan,
  structural-only exit 0. **Pending di Windows Bent.**

## Batas jujur

- UV set kedua dst. tetap tidak dibawa (hanya TEXCOORD_0 dari
  UV set pertama) — tercatat sejak baseline, belum diubah.
- Morph target/skin dari P11-1 belum masuk GLB (diagnostic saja).
- Cache GLB lama tidak divalidasi ulang; hanya konversi baru.
