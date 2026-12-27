# PHASE 9 P9-6 — Environment (bookmark, koordinat, grid, autosave, recovery)

Status: **selesai di workspace Muse, belum di-commit/push, belum
tervalidasi Windows.** Menunggu validasi Bent di bawah.

## Yang dibuat

- **Bookmark kamera per scene** (baris toolbar "Area"): simpan posisi
  kamera + target orbit persis (koordinat GTA), lompat kembali persis,
  hapus, nama duplikat diberi nomor otomatis. Tersimpan di SQLite
  (migrasi aditif **0015**, tabel `scene_bookmarks`), ikut terduplikat
  saat scene diduplikat, terhapus cascade saat scene dihapus.
  Bookmark scene yang belum pernah disimpan ditahan di memori dan
  ikut tersimpan pada simpan pertama. Maksimal 100 bookmark/scene,
  nama ≤80 karakter, koordinat finite ≤±20000 — ditolak jujur, tidak
  di-clamp.
- **Jump-to-coordinate**: field X/Y/Z + tombol Lompat (Enter juga),
  atau tempel `x, y, z` di field X. Target orbit pindah persis,
  offset kamera (arah + jarak) dipertahankan. Koordinat invalid
  ditolak dengan pesan, kamera tidak bergerak.
- **Grid mengikuti kamera** (toggle "Grid Ikuti Kamera", default on):
  pusat grid mengikuti target orbit, ter-snap ke kelipatan langkah
  grid di X/Y GTA sehingga garis grid tetap di kelipatan koordinat
  dunia — tidak bergeser relatif terhadap snap. Mati = grid kembali
  ke origin seperti sebelumnya. Ukuran/langkah/visible grid lama
  tetap bekerja.
- **Autosave draft + recovery**: perubahan belum tersimpan ditulis
  sebagai draft terpisah (tabel `scene_drafts`, satu per scene +
  satu untuk kerja belum pernah disimpan) setelah 8 detik berhenti
  mengedit, atau maksimal tiap 30 detik saat mengedit terus.
  **Draft tidak pernah menimpa simpan manual.** Simpan manual
  menghapus draft scene itu dalam transaksi yang sama; membuang
  perubahan secara eksplisit (scene baru/buka scene lain) menghapus
  draft-nya; menghapus scene men-cascade draft-nya.
  Saat aplikasi dibuka, draft yang lebih baru dari simpan manual
  ditawarkan lewat modal **Pulihkan draft / Buang draft / Nanti** —
  tidak pernah diterapkan diam-diam. Draft yang lebih lama dari
  simpan manual terakhir dianggap basi dan tidak ditawarkan.
  Recovery memuat draft sebagai perubahan *belum tersimpan* (dirty);
  permanen hanya setelah simpan manual. Toggle Autosave On/Off dan
  waktu draft terakhir tampil di toolbar/status bar.
- Duplicate/rename scene dari scene manager sudah ada sejak Phase 4
  dan tetap bekerja; duplikat kini juga membawa bookmark.
- Modul murni baru `src/studio/environment.ts` (nama bookmark,
  parser koordinat, pusat grid, aturan recovery/autosave) supaya
  aturannya terkunci test headless. Tanpa dependensi baru.

## Migrasi dan kompatibilitas

- Migrasi **0015** aditif murni: dua tabel baru, data lama tidak
  disentuh. Scene lama terbuka utuh dengan bookmark kosong dan
  tanpa draft. `LATEST_VERSION` 14 → 15.
- Payload frontend lama tetap diterima (`bookmarks` opsional di
  `SceneDetail`).

## Angka (Linux headless/sintetis, bukan bukti Windows)

- `test:environment` **54 passed, 0 failed** (baru): nama bookmark
  unik/default, validasi bookmark, parser jump (spasi/koma/invalid/
  batas), pusat grid follow ter-snap, keputusan recovery (draft basi
  ditolak), aturan timing autosave.
- Seluruh JS **1.101 passed, 0 failed**
  (21+253+74+42+154+170+96+79+5+57+61+35+54).
- Build lulus (peringatan chunk lama).
- Rust Linux **172 passed, 0 failed, 26 ignored** — naik 5 dari 167:
  migrasi 0014→0015, bookmark roundtrip/duplikat/cascade, bookmark
  invalid ditolak, draft roundtrip tidak menyentuh scene + simpan
  manual menghapus draft, draft unsaved + validasi + cascade.
  **Stub linking** (`test:rust-linux`), bukan bukti GUI/WebView2.
- Script validasi: syntax/`--help`/`--structural-only` exit 0,
  tanpa CDP exit 2 tanpa laporan.

## Validasi Windows Bent

Aplikasi berjalan dengan port 9222, scene sekali pakai (scene uji
unik + draft-nya dibuat lalu dihapus script, preferensi
grid/autosave dipulihkan, prompt recovery yang sudah tampil dijawab
"Nanti" agar draft Bent tidak disentuh):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase9
git pull
npm run validate:environment
cd src-tauri
cargo test --lib
```

Yang diharapkan: semua cek `ok`, `LULUS (exit 0)`, hasil di
`validation\environment-validation.json` + `environment.png`;
cargo **172 passed, 0 failed, 26 ignored**.

Uji manual tambahan yang tidak bisa dibuktikan script — prompt
recovery setelah crash nyata:

1. Buka scene, ubah objek, tunggu ±10 detik sampai status bar
   menampilkan "draft autosave …".
2. Tutup paksa aplikasi (Task Manager) tanpa menyimpan.
3. Buka lagi aplikasi dan Mapping Studio: modal "Pulihkan draft
   autosave?" harus tampil. **Pulihkan draft** memuat perubahan
   sebagai belum tersimpan; scene tersimpan manual tidak berubah
   sampai Bent menekan Simpan.

## Belum terbukti

- Bukti WebView2/Windows apa pun untuk P9-6 (menunggu run di atas).
- Prompt recovery setelah tutup paksa nyata (uji manual di atas).
- Rasa grid-follow saat orbit manual dan bookmark di scene sangat
  besar belum diuji manual.

## File snapshot push

`src/studio/environment.ts`, `src/three/studio.ts`,
`src/views/studio.ts`, `src/styles/theme.css`, `src/lib/types.ts`,
`src/lib/scenes.ts`, `src-tauri/migrations/0015_phase9_bookmarks_drafts.sql`,
`src-tauri/src/scenes.rs`, `src-tauri/src/commands.rs`,
`src-tauri/src/lib.rs`, `src-tauri/src/db/migrations.rs`,
`package.json`, `scripts/test-environment.mjs`,
`scripts/validate-environment.mjs`, `PHASE_9_P9_6_REPORT.md`.

## Koreksi validasi Windows (2026-12-28)

Run Windows pertama: semua cek lulus kecuali
`bookmarkSurvivesReload`; autosave/recovery lulus dan cargo
172 passed. Penyebabnya asersi script, bukan produk:
`save_bookmarks` mengganti seluruh baris bookmark scene
(DELETE+INSERT dalam satu transaksi), sehingga id bookmark
berubah setiap tambah/hapus. Script membandingkan id hasil
reload dengan id saat bookmark pertama dibuat, padahal id itu
sudah digantikan oleh operasi duplikat dan hapus sesudahnya;
bookmark-nya sendiri tetap ada (catatan akhir run menunjukkan
bookmark "Area Uji" id=1 target [100,200,10]).

Perbaikan script: id dan kamera ditangkap ulang tepat sebelum
reload, lalu dibandingkan dengan hasil reload; keduanya dicatat
di notes. Asersi tidak dilonggarkan. Pemeriksaan Linux:
syntax lulus, `--structural-only` exit 0, `test:environment`
54 passed.

Run Windows kedua: `bookmarkSurvivesReload` lulus (id 12 sama
sebelum/sesudah reload), tetapi `bookmarkDuplicateNumbered`
gagal dan catatan akhir menunjukkan bookmark pertama yang
dibuat bernama "Area Uji 2". Penyebabnya sisa bookmark run
sebelumnya: hook debug `clearScene` tidak membersihkan
bookmark di memori dan Save As membawanya ke scene uji baru,
jadi tambah pertama sudah ternomor 2 dan duplikatnya 3.
Perilaku produk untuk alur nyata benar (scene baru
membersihkan bookmark; Save As membawa bookmark seperti
duplikat scene). Perbaikan script: nama bookmark unik per
run (`Area Uji <timestamp>`), duplikat diharapkan
`<nama> 2`, dan `bookmarkPersisted` kini juga menuntut nama
persis itu, sehingga script idempoten antar-run tanpa
melonggarkan asersi. Pemeriksaan Linux: syntax lulus,
`--structural-only` exit 0, `test:environment` 54 passed.
