# Phase 10 Stage 1 — P10-1 Recovery saat Startup

Status: **implementasi selesai di workspace, belum di-commit/push**
(otorisasi Bent: publikasi menunggu instruksi terpisah). Bukti
Windows/WebView2 dan uji tutup paksa manual Bent **masih pending** —
angka headless Linux di bawah bukan bukti Windows.

## Yang dibuat

- Modal "Pulihkan draft autosave?" sekarang dicek saat **startup
  aplikasi** (dashboard/rute non-Studio pertama), bukan hanya saat
  masuk Mapping Studio. Rute awal `#/studio` tetap ditawari Studio
  sendiri.
- Satu jalur bersama: finder draft, modal Pulihkan/Buang/Nanti, dan
  gate sesi dipakai dashboard dan Studio (`src/lib/recovery.ts`).
  Gate per versi draft (`draftKey@updatedAt`): modal yang sama tidak
  muncul dua kali dalam satu sesi — Nanti di dashboard tidak
  memunculkan modal lagi saat masuk Studio; draft lain/lebih baru
  tetap boleh ditawarkan.
- **Pulihkan dari dashboard** membuka Mapping Studio dengan draft
  termuat sebagai perubahan belum tersimpan (dirty), tanpa modal
  kedua. Simpan manual tidak berubah sampai Bent menyimpan manual.
- **Buang draft** menghapus draft saja; scene tersimpan manual utuh.
  Di dashboard hasil Buang/gagal tampil sebagai banner info jujur.
- **Kegagalan IPC tidak lagi ditelan diam**: di dashboard muncul
  modal "Gagal memeriksa draft autosave" dengan pesan error dan
  tombol Coba lagi; di Studio muncul toast error dan error tercatat
  di `environmentInfo().recovery.error`. Draft tidak diubah.
- Menutup modal (X/Esc/klik luar) setara Nanti: tidak mengubah apa
  pun dan tidak ditawarkan lagi sesi ini.
- Perilaku lama dipertahankan: draft identik dengan scene terbuka
  dan tidak dirty dibersihkan tanpa modal (hanya bila belum pernah
  ditawarkan sesi ini); draft tidak pernah diterapkan diam-diam dan
  tidak pernah menimpa simpan manual.

## File dibuat/diubah

- Baru: `src/lib/recovery.ts` (finder, modal bersama, gate sesi,
  pending recovery, modal error), `scripts/validate-recovery-startup.mjs`,
  laporan ini.
- Diubah: `src/main.ts` (cek startup + banner hasil + hook validasi
  `__objectExplorerRecovery`), `src/views/studio.ts` (memakai jalur
  bersama, error jujur, konsumsi pending recovery, info recovery di
  debug hook), `src/studio/environment.ts` (logika murni
  `RecoveryPromptGate`, `recoveryPromptKey`,
  `selectRecoverableDrafts`), `scripts/test-environment.mjs`
  (+11 cek), `package.json` (`validate:recovery-startup`).
- Migrasi database: **tidak ada** (tetap sampai 0016). Backend Rust
  tidak berubah. Tanpa dependensi baru.

## Test (Linux headless, bukan bukti Windows)

- `test:environment` **65 passed, 0 failed** (54 lama + 11 baru:
  gate sesi, kunci versi draft, seleksi draft recoverable/stale/
  unsaved/scene hilang).
- Seluruh JS: **1.262 passed, 0 failed** (baseline 1.251 + 11 baru;
  coords 21, pawn 253, material 74, phase5 42, hierarchy 154,
  runtime 170, guard 96, material-preview 79, export 5, transform
  57, arrange 61, placement 35, environment 65, pawn-import 55,
  scene-check 35, remove-building 32, viewport 28).
- `npx tsc --noEmit` bersih; `npm run build` lulus (peringatan chunk
  >500 kB lama, wilayah P10-13).
- Rust: tidak dijalankan karena backend tidak berubah.
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0 tanpa menulis file, tanpa CDP exit 2
  tanpa laporan.

## Validasi Windows (siap, hasil pending)

Aplikasi jalan dengan port 9222, scene sekali pakai bersih (script
membersihkan scene terbuka, memuat ulang halaman ke dashboard,
membuat+menghapus scene uji unik sendiri, prompt draft Bent dijawab
Nanti):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
npm run validate:recovery-startup
```

15 cek diharapkan LULUS exit 0: modal di dashboard setelah reload,
Nanti tanpa pengulangan sesi (dashboard + Studio) dan draft tetap
ada, Buang dari dashboard membuktikan simpan manual utuh (objek
kembali x=0, tidak dirty), Pulihkan dari dashboard memuat draft
dirty (x=44) di Studio tanpa modal kedua. Bukti:
`validation/recovery-startup-validation.json` +
`validation/recovery-startup.png` (screenshot modal dashboard).

## Regression ditemukan/diperbaiki

- Celah asal P10-1 terbukti dari kode: `checkRecovery` hanya di init
  Studio dan `catch { return [] }` menelan kegagalan IPC. Keduanya
  diperbaiki di stage ini.
- Tidak ada regression test lama yang gagal (1.262/1.262 lulus).

## Keterbatasan dan pengujian manual pending

- **Pending Bent (manual)**: tutup paksa nyata — scene sementara,
  simpan manual, geser objek, tunggu indikator `draft <waktu>`,
  End Task, buka aplikasi: modal harus tampil di dashboard;
  screenshot; lalu uji Buang (simpan manual utuh) dan/atau Pulihkan
  (draft dirty). Reload script membuktikan bootstrap yang sama,
  bukan crash nyata.
- **Pending Windows**: hasil `validate:recovery-startup` di WebView2
  Bent belum ada; stage ini belum dinyatakan tervalidasi Windows.
- Hanya draft recoverable teratas yang belum ditawarkan sesi ini yang
  dimodalkan; draft berikutnya ditawarkan pada cek berikutnya
  (masuk Studio / startup berikutnya), bukan antrean modal sekaligus.
