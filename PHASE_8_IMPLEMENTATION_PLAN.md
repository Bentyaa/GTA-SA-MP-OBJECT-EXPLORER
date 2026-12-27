# PHASE_8_IMPLEMENTATION_PLAN.md

Berdasarkan `PHASE_8_AUDIT_REPORT.md`. Belum ada yang diimplementasikan;
menunggu persetujuan Bent per item.

## P0 — Critical correctness and safety

### P0-1 Konfirmasi overwrite ekspor
- Tujuan: ekspor `.pwn` dan `resolver-report.json` tidak menimpa file senama
  tanpa sepengetahuan pengguna.
- File: `src-tauri/src/commands.rs` (`export_pawn_file`,
  `export_resolver_report`), `src/views/studio.ts`, `src/lib/scenes.ts`.
- Risiko regresi: alur ekspor berubah; scene tanpa konflik harus tetap sekali klik.
- Acceptance: file tujuan ada → dialog timpa/batal/nama baru; batal tidak
  mengubah file; pilihan tercatat di toast; sanitasi nama dan batas 8 MB tetap.
- Test: unit Rust cek keberadaan, test UI headless, validasi Windows ekspor
  dua kali scene sama.
- Dependency: keputusan Bent soal perilaku default (dialog vs stempel waktu).

## P1 — Core functionality

### P1-1 Verifikasi backend Rust berulang
- Tujuan: `cargo test` dapat dijalankan di lingkungan audit/CI tanpa stub rapuh.
- File: dokumentasi build, `src-tauri/Cargo.toml` bila perlu feature.
- Risiko regresi: rendah bila hanya dokumentasi/tooling.
- Acceptance: perintah terdokumentasi menghasilkan angka tes persis.
- Test: jalankan di Linux bersih dan Windows Bent.
- Dependency: izin memasang pustaka sistem bila dipilih jalur itu.

### P1-2 README status Phase 7/8
- Tujuan: hapus status "belum di-merge, P7-6 berjalan", samakan roadmap.
- File: `README.md`.
- Risiko regresi: tidak ada (dokumentasi).
- Acceptance: tidak ada klaim usang; Known Limitations tetap jujur.
- Test: baca ulang terhadap `PHASE_7_REPORT.md`.
- Dependency: tidak ada.

### P1-3 Benchmark Windows pasca-merge
- Tujuan: angka 500/1.000/5.000 objek, selection, undo, render, memory di main.
- File: `scripts/validate-hierarchy.mjs`, `scripts/validate-studio.mjs` (pakai ulang).
- Risiko regresi: tidak ada (validasi saja, scene sekali pakai).
- Acceptance: JSON bukti baru ter-commit, dibandingkan angka Phase 6/7.
- Test: run Windows Bent.
- Dependency: waktu validasi Bent.

## P2 — Compatibility and advanced features

### P2-1 open.mp validation
- Tujuan: compile qawno + runtime open.mp terisolasi untuk ekspor yang sama.
- File: `scripts/validate-pawn-compile.mjs`, `scripts/validate-runtime.mjs`.
- Risiko regresi: rendah; jalur SA-MP tidak berubah.
- Acceptance: status open.mp lulus dari bukti, atau tetap skipped berlabel.
- Test: 20 ekspor compile qawno, runtime lane open.mp.
- Dependency: Bent menyediakan qawno/include/server open.mp atau menyetujui unduhan.

### P2-2 Preview multi-geometry terbukti
- Tujuan: buktikan atau koreksi pemetaan slot flatten dengan model multi-geometry asli.
- File: `src/studio/material-preview.ts`, `src-tauri/src/assets/convert.rs`.
- Risiko regresi: preview single-geometry tidak boleh berubah.
- Acceptance: screenshot Studio vs in-game model multi-geometry cocok, atau
  label asumsi dipertahankan dengan bukti penyangkal.
- Test: test-material-preview + visual Windows.
- Dependency: model multi-geometry pilihan dari korpus Bent.

### P2-3 COL4 (menunggu sampel)
- Tujuan: parser COL4 hanya bila sampel nyata ditemukan.
- File: `src-tauri/src/assets/col.rs`.
- Risiko regresi: indeks COL lain tidak berubah.
- Acceptance: tiling exact pada korpus sampel; tanpa sampel tetap unsupported.
- Test: validate-coll-col4 diperluas.
- Dependency: file COL4 asli dari Bent.

## P3 — Optional improvements

### P3-1 Folder tujuan ekspor pilihan pengguna
- Tujuan: dialog simpan dengan guard path produksi.
- File: `src-tauri/src/commands.rs`, `src/views/studio.ts`.
- Risiko regresi: sanitasi dan guard harus tetap; default lama dipertahankan.
- Acceptance: tujuan di luar Documents bekerja, `SERVER_SAMP_CEF` ditolak.
- Test: unit guard + Windows.
- Dependency: P0-1 selesai dulu.

### P3-2 Code-splitting chunk JS
- Tujuan: hilangkan peringatan chunk 923 kB.
- File: konfigurasi Vite, entry views.
- Risiko regresi: lazy load view bisa mengubah perilaku navigasi.
- Acceptance: build tanpa peringatan, semua view tetap terbuka.
- Test: build + validate-studio.
- Dependency: tidak ada.

### P3-3 Keputusan terbuka lama
- Player literal vs `playerid`, ekspos `skipInvisible` di UI, komentar migrasi
  0008. Masing-masing keputusan Bent sebelum implementasi.
