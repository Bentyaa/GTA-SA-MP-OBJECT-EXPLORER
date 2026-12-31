# Phase 18 — Ground Truth vs XML Pairs

Inventaris: `ground_truth/INVENTORY.md` + `inventory.json`
(15 pasangan biner↔XML fixture Sollumz/szio; korpus nyata tanpa XML).

| Format | Pasangan XML | Hasil perbandingan |
|---|---|---|
| YDR | 3 | test_drawable 8v/12i, model_with_simple_bounds 48v/72i + bounds Box field-per-field, model_with_embedded_textures 24v/36i + tekstur 64x64 DXT5 — posisi/UV/colour/index/shader/param cocok persis (normal sampah pada fixture dilaporkan apa adanya) |
| YTD | 1 | txd.ytd: 1 tekstur test_image 64x64 DXT5 mip 1 cocok; piksel level-0 terdecode |
| YBN | 1 | test_bounds: Composite→GeometryBVH, 1 Capsule r=0,25, 2 vertex (set sama, urutan beda), 1 material, flags cocok |
| YDD | 1 | test_drawable_dictionary: 2 entry nama cocok; geometri tidak dibandingkan (belum terdecode) |
| YFT | 9 | **tidak terdecode** — pasangan ada tapi di luar cakupan decoder ini |
| YMAP | 0 | 13 XML saja + 30 biner saja: layout biner ditopang tabel meta self-describing + hash skema + konsistensi internal, BUKAN perbandingan XML |
| YTYP | 0 | 0 XML: sama seperti YMAP; room/portal bengkel ditopang string tertanam + portalCount + attachedObjects menutup 0–11 tepat sekali + cross-check hash stem |

Probe reproduksibel (read-only, exit 0, output di evidence/):
`probe_rsc7.py` PASS, `probe_ydr.py` ALL CHECKS PASSED,
`probe_ytyp_ymap.py` PASS. Probe Rust ignored ground-truth/korpus
ada di `gta5/tests_phase18*.rs` (env-gated).
