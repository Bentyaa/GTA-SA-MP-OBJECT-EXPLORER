# Phase 18 — Baseline Audit (Stage 1, Task 0)

Tanggal audit: 2027-01-01. Cakupan stage ini: fondasi decoder RSC7 biner
+ YTD biner. Tanpa commit/push, tanpa download/dependensi baru, sumber
bengkel read-only, produksi tidak disentuh.

## 1. Branch / commit / worktree (apa adanya di clone ini)

- Branch aktif di clone Muse: `phase7-planning`, HEAD `28b2a45`
  ("Phase 7 report: index correctness, material, guards").
- Baseline yang disebut parent (`main` `5113e1b`, `manual-visual-fix`
  `c82cf22`) **tidak ada sebagai commit di clone ini**
  (`git log 5113e1b` / `c82cf22` → unknown revision; `main` lokal masih
  `5eff8b8` initial commit). Yang ada adalah **file-file hasil phase
  5–17 sebagai perubahan worktree belum ter-commit**: 49 file modified
  ter-track + total 256 entri `git status --short` (termasuk laporan
  phase, script validasi, migrasi 0014–0020, dan modul
  `src-tauri/src/gta5/`, `convert14/`, `convert16/` sebagai untracked).
- Konsekuensi: audit ini memverifikasi **isi file worktree**, bukan
  commit. Tidak ada file lama yang diubah stage ini kecuali titik
  integrasi minimal yang dicatat di laporan stage; tidak ada commit,
  push, atau penghapusan.

## 2. Peta modul relevan

### `src-tauri/src/gta5/` (reader GTA V, terpisah dari engine GTA SA)

| File | Isi | Status sebelum Phase 18 |
|---|---|---|
| `mod.rs` (85) | `SupportStatus`, `Provenance`, `Diagnostic`, `limits` | fondasi |
| `resource.rs` (212) | identifikasi kind, header RSC7 16 B, inflate, PSIN, deteksi XML | `segment_split_unproven` |
| `segment.rs` (106) | ukuran inflate + ekstraksi name-string | `segment_inner_unproven` |
| `inflate.rs` (276) | DEFLATE murni | terbukti 34/34 bengkel |
| `cwxml.rs` (582) | deep-parse XML CodeWalker/Sollumz → `model.rs` | jalur XML saja |
| `model.rs` (175) | `Drawable`, `TextureInfo`, `MapData`, `MapTypes`, `BoundsNode`, `ParsedResource`, `DeepParse` | struct tujuan decoder biner |
| `mlo.rs` (776) | archetype/room/portal/entity dari XML | fixture-proven, archetype asli UNVERIFIED |
| `browser.rs` (890) | GTA V Asset Browser + dependency graph wiring | — |
| `graph.rs` (216), `rpf.rs` (246) | dependency graph; TOC RPF7 (enkripsi retail UNSUPPORTED) | — |
| `tests*.rs` | unit test gta5 (termasuk `tests_phase17.rs`) | — |

### `src-tauri/src/convert14/` + `convert16/` (hilir, tidak ditulis ulang)

- `convert14/`: IR (`ir.rs`), geometri/material/collision, tekstur
  (`texture.rs`: decode DDS sidecar BC1/BC2/BC3 + A8R8G8B8 lewat
  `assets::txd::decode_rgba8`; BC7/ATI/BC4/BC5 Unsupported), ekspor
  DFF/TXD/COL (COL3 tertanam, terbukti in-game kubus Phase 14),
  `pipeline.rs` (load → convert → inspect → export; biner RSC7 masuk
  sebagai `ParsedResource::Undecoded` + `binary_resource_undecoded`).
- `convert16/`: konversi interior MLO, manifest + filterscript Pawn,
  batch cancel/retry/isolation.

Celah yang diisi Phase 18 persis satu lapis: **struktur dalam segmen
RSC7** (split system/graphics, pointer virtual, layout struct per
format). Proposal tahapannya ada di `PHASE_17_RSC7_DECODER_PROPOSAL.md`;
stage ini = Tahap 0 (probe segmen/pointer + fondasi reader) dan
Tahap 1 (YTD) dari proposal itu.

## 3. Korpus validasi

`validation/phase17/bengkel_free2/source/bengkel_free2/stream/`
(read-only): 35 file = 16 YDR v165, 11 YMAP v2, 5 YBN v43, 1 YTD v13
(`bengkelgratisnew.ytd`, SHA-256
`5a11914800d5b1c485fa8e146aab10d3a3decd260772e451d329e6b107ae58d0`),
1 YTYP v2, 1 YMF PSIN. 34 file RSC7 ter-inflate persis.

## 4. Baseline test relevan

- `npm run test:rust-linux -- gta5` (cargo stub Linux, filter `gta5`)
  sebelum perubahan kode stage ini: **21 passed, 0 failed,
  4 ignored** (probe real-sample env-gated), 277 filtered out.
  Script stub membuktikan unit test Rust, bukan GUI; bukti native
  tetap `cargo test` di Windows Bent.
- Probe format: `validation/phase18/probe_rsc7.py` (read-only,
  exit 0/1) — bukti di `RSC7_BINARY_FORMAT_NOTES.md`.

## 5. Pagar stage ini

- Sumber bengkel dan aset asli tidak dimodifikasi; probe hanya membaca.
- Tidak ada data karangan: field yang belum terbukti = diagnostic /
  hipotesis tertulis, bukan nilai tebakan.
- Parser bounded & panic-free: semua baca ter-bounds-check, array
  ter-cap, offset/field masuk diagnostic.
- Status format tidak naik melebihi bukti: YTD biner naik ke
  PARTIALLY_SUPPORTED (metadata + referensi piksel terbukti pada
  korpus bengkel), format biner lain tetap seperti sebelumnya.
