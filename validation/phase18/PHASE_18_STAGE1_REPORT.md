# Phase 18 Stage 1 — Laporan (Task 0, 1, 2, 3A)

## Hasil ringkas

Fondasi decoder RSC7 biner + decoder YTD biner selesai dan terbukti
pada korpus bengkel nyata. Tanpa commit/push, tanpa dependensi baru,
sumber bengkel tidak berubah (SHA-256 YTD sebelum/sesudah sama:
`5a11914800d5b1c485fa8e146aab10d3a3decd260772e451d329e6b107ae58d0`).

## Task 0 — Baseline audit

`PHASE_18_BASELINE_AUDIT.md`. Catatan penting: commit baseline
`5113e1b`/`c82cf22` tidak ada di clone ini (branch `phase7-planning`
HEAD `28b2a45`); file phase 5–17 hadir sebagai worktree belum
ter-commit (256 entri status). Baseline test sebelum perubahan:
`npm run test:rust-linux -- gta5` = 21 passed, 4 ignored.

## Task 1 — Format research

`RSC7_BINARY_FORMAT_NOTES.md` + probe reproduksibel
`probe_rsc7.py` (exit 0). Bukti utama:

- Formula flags→ukuran segmen eksak 34/34 file:
  `size=(512<<(f&0xF))*(16*units+rev4((f>>24)&0xF))`,
  `units=16*f[4]+8*f[5..6]+4*f[7..10]+2*f[11..16]+f[17..23]`.
  YTD: system 65.536 + graphics 34.603.008 = 34.668.544.
  Segmen tidak selalu kelipatan 8 KiB (lamp system 36.864).
- Pointer virtual: u32 dalam slot 8 byte, `0x5`=system,
  `0x6`=graphics, 28 bit bawah offset; terbukti terstruktur di YTD
  (271 pointer tekstur/nama system in-bounds, 271 pointer piksel
  graphics in-bounds). Scan buta tidak dipercaya (false positive
  data float).
- YTD root: array hash +0x20 dan array pointer tekstur +0x30
  (atArray 16 B: ptr, count u16, capacity u16), count 271/271,
  hash terurut, `joaat(lower(name))==hash` 271/271.
- Struct tekstur 0x90 B: nama +0x28, w/h +0x50, depth/stride +0x54,
  format +0x58, mips +0x5D, data +0x70.
- Fakta vs hipotesis dipisah tertulis; makna bit 28–31 flags dan
  beberapa field konstan belum dibuktikan dan tidak dipakai.

## Task 2 — Decoder foundation

`src-tauri/src/gta5/rsc7bin.rs` (baru): `segment_size`,
`Segments::split` (menolak split yang tidak eksak), `Reader` LE
ter-bounds-check (`u8/u16/u32/i32/f32/bytes`), `VirtualPtr` +
resolve system/graphics (tag, segmen, bounds, high-u32 nol),
`cstring` ter-cap 512, `array_header` + `check_array_bounds`
ter-cap, `ParseError` berisi code/field/offset, `joaat`.
Panic-free: semua kegagalan jadi diagnostic.

Diagnostic lama diperbarui jujur: `resource.rs`
`segment_split_unproven` → `segment_split`/`segment_size_mismatch`
dengan ukuran nyata; `segment.rs` →
`segment_split_proven_inner_unproven`.

## Task 3A — YTD binary decode

`src-tauri/src/gta5/ytdbin.rs` (baru): parse dictionary v13
(versi lain = diagnostic `ytd_version_unproven`, tidak diparse
paksa) → `YtdTexture` (nama, hash, dims, depth, stride, format,
mips, offset piksel graphics, level0 bytes, status piksel) dan
integrasi model: `parse_ytd_binary` → `DeepParse`
`ParsedResource::TextureDictionary` berisi `TextureInfo` yang sudah
ada, status PARTIALLY_SUPPORTED.

`bengkelgratisnew.ytd`: **271 tekstur** — DXT1 201, DXT5 63,
A8R8G8B8 (0x15) 7; mips {1:24, 4:10, 5:43, 6:47, 7:88, 8:55, 9:4};
semua referensi piksel Decodable dan in-bounds; diagnostics kosong.
BC7 tidak ada di korpus: format BC7/tak dikenal =
`ytd_texture_format_unsupported` per tekstur, metadata tetap,
piksel tidak dikarang.

Decode piksel level-0: `convert14::texture::decode_ytd_level0`
memakai decoder BC1/BC2/BC3 + A8R8G8B8 yang sudah terbukti
(`assets::txd::decode_rgba8`), cap RGBA 64 MiB. Pipeline convert14
kini merutekan `.ytd` biner ke decoder ini (bukan lagi
`binary_resource_undecoded`); format biner lain tetap Undecoded.
Orientasi piksel vs ground-truth CodeWalker belum terverifikasi —
dinyatakan di diagnostic `ytd_binary_decoded`.

## Test

- `tests_phase18.rs` (baru): formula flags vs nilai bengkel, split
  mismatch, reader bounds/pointer/string/array malformed, YTD
  sintetis (DXT1 + BC7), YTD malformed (magic, versi, truncasi,
  flags bohong), decode BC1 merah + BC7 unsupported, probe korpus
  nyata env-gated (`PHASE18_SRC`, ignored).
- `npm run test:rust-linux -- phase18`: **7 passed, 1 ignored**.
- Probe nyata: `PHASE18_SRC=.../stream npm run test:rust-linux --
  -- phase18_real_bengkel_probe --ignored --nocapture`:
  **1 passed** (34/34 split eksak, YTD 271 tekstur, diagnostics
  kosong).
- Regresi penuh: `npm run test:rust-linux`: **275 passed,
  0 failed, 35 ignored**.
- TS tidak disentuh, `tsc` tidak diperlukan.
- Satu warning lama tak terkait (`convert16/mod.rs` unused_mut)
  tetap ada, bukan dari stage ini.

## Belum terbukti / stage berikutnya

Layout biner YDR/YBN/YTYP/YMAP, makna bit 28–31 flags, layout mip
chain di graphics (hanya level-0 yang diklaim), orientasi piksel vs
ekspor CodeWalker, versi YTD selain 13. Status format lain tidak
naik.
