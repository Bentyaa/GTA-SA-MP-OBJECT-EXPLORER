# PHASE_8_P0_1_REPORT.md — Export Overwrite Protection

Keputusan Bent: dialog konfirmasi, bukan timestamp. Belum di-commit/push/merge.

## Perilaku

- File tujuan belum ada: ekspor langsung, tanpa dialog.
- Sudah ada: dialog **Timpa / Simpan dengan nama baru / Batal**.
  - Timpa: hanya setelah konfirmasi eksplisit, dan hanya bila file masih
    sama dengan yang ditampilkan dialog (fingerprint ukuran + waktu ubah);
    file yang berubah memunculkan dialog baru.
  - Nama baru: diminta lewat prompt, dicek tabrakan; nama yang juga sudah
    ada memunculkan dialog lagi.
  - Batal: tidak ada panggilan tulis, file lama dan file lain tidak berubah.
- Berlaku untuk ekspor `.pwn` Studio dan `resolver-report.json`.

## Anti-race

- Penulisan tanpa overwrite memakai `create_new` atomik: target yang sudah
  ada menghasilkan `conflict` tanpa disentuh, tidak ada celah
  periksa-lalu-tulis.
- Overwrite menulis ke file sementara di folder yang sama lalu rename,
  dengan fingerprint diperiksa sebelum dan sesudah penulisan sementara.
- Sanitasi nama, batas 8 MB (kini juga resolver report), dan guard segmen
  `SERVER_SAMP_CEF` dipertahankan.

## File berubah

- `src-tauri/src/commands.rs` — inti `write_export_file`, hasil terstruktur
  `written|conflict`, kedua perintah ekspor, test backend.
- `src/lib/export-file.ts` (baru) — dialog tiga pilihan + loop nama baru.
- `src/lib/scenes.ts`, `src/lib/api.ts` — wrapper IPC baru.
- `src/views/studio.ts`, `src/views/ide.ts` — memakai dialog.
- `scripts/test-export.mjs` (baru), `package.json` — `test:export`.

## Pengujian (Linux headless/sintetis, file sementara terisolasi)

Sepuluh kasus spesifikasi tercakup test backend `ten_spec_cases` dan test
dialog: ekspor pertama, nama sama konflik utuh, Timpa (termasuk fingerprint
basi ditolak), nama baru, Batal tanpa panggilan tulis, nama baru bentrok,
nama tidak valid tersanitasi tanpa traversal, path guard ditolak, konten
>8 MB ditolak, UI+backend.

- `cargo test --lib`: **165 lulus, 0 gagal, 26 ignored** (stub linking
  pustaka Tauri Linux dinyatakan apa adanya).
- JS: coords 21, pawn 253, material 74, phase5 42, hierarchy 59,
  runtime 170, guard 96, material-preview 75, export 5 — **795 lulus**.
- `npm run build`: lulus (45 modul, peringatan chunk lama).

## Validasi Windows (menunggu Bent, setelah push disetujui)

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git pull
npm run test:export
npm run tauri dev
```

Di aplikasi: ekspor `.pwn` dua kali dengan nama scene sama — ekspor kedua
wajib memunculkan dialog; uji Timpa, nama baru (termasuk nama yang sudah
ada), dan Batal sambil memeriksa isi file lama tidak berubah saat Batal.
Ulangi untuk tombol ekspor resolver JSON. Kirim screenshot dialog dan
penilaian cocok/tidak.
