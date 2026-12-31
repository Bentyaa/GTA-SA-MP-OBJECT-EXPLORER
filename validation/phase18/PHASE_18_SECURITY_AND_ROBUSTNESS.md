# Phase 18 — Security & Robustness

- Semua decoder bounded/panic-free: reader bounds-checked, pointer
  virtual divalidasi (tag segmen, offset, high-u32 nol), cstring
  ter-cap 512, array ter-cap, count shader/parameter/model/geometry/
  vertex/index ter-cap, split segmen harus eksak. Kegagalan =
  diagnostic berkode + offset/field, bukan panic/karangan.
- Test malformed yang ada (suite hijau): fondasi rsc7bin
  (pointer/array/string OOB), `ytd_binary_malformed_inputs`,
  `ydr_binary_malformed_inputs`, `ybn_binary_malformed_inputs`,
  `ydd_binary_malformed_inputs` (termasuk count di atas cap),
  `malformed_meta_is_diagnostic_not_panic` (YTYP/YMAP). Versi tak
  terbukti (YTD≠13, YDR/YDD≠165, meta≠2) ditolak diagnostic.
- Sumber read-only: SHA-256 ketiga korpus identik sebelum/sesudah
  scan dan E2E (evidence JSON). Export no-silent-overwrite
  (semantik Phase 8), folder produksi SERVER_SAMP_CEF ditolak
  sebelum dibuat (guard test Phase 17 tetap hijau).
- Tidak ada download/dependensi baru, tidak ada commit/push,
  produksi tidak disentuh. Nama hash yang tak ter-resolve tetap
  hash; piksel/collision yang hilang tetap hilang + diagnostic.
- Risiko sisa: file hostile sangat besar dibatasi cap input
  512 MiB + cap RGBA 64 MiB/tekstur; decode korpus penuh di debug
  lambat tapi terbatas. RPF terenkripsi retail tetap UNSUPPORTED.
