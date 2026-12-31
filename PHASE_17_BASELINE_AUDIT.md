# Phase 17 Baseline Audit (stage 1)
Baseline main ter-merge: PR #13 09ecea4 (Phase 15/16), laporan f541726.
Clone lokal snapshot-style (branch phase7-planning, konten = main).
Verifikasi laporan vs kode: gta5/mlo.rs, convert14/, convert16/pipeline.rs,
preview interior, script validate phase13-16 — semua ada sesuai laporan.
Phase 13/14/15/16 tetap PARTIAL. Keterbatasan: archetype XML asli tidak
ada (bengkel_free2 biner RSC7 saja, lihat inventaris), binary RSC7
geometry belum terdekode, open.mp toolchain absen, visual MANUAL_REVIEW.
MLO nyata bengkel_free2: 37 file (16 YDR,11 YMAP,5 YBN,1 YTD,1 YTYP,1 YMF),
34 RSC7 + 1 PSIN, semua RSC7 ter-inflate persis; ytyp memuat string
Room1..Room5 (bukti nama room dari data, bukan tebakan nama file).
Inventaris+SHA256: validation/phase17/bengkel_free2/inventory.json,
probe: rsc7-probe.json. Sumber tidak ditulis.
