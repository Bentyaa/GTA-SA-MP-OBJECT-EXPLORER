# Phase 10 Stage 2 — P10-2 Copy-Paste + P10-3 Box Select

Status: **implementasi selesai di workspace, belum di-commit/push**
(otorisasi Bent: publikasi menunggu instruksi terpisah). Bukti
Windows/WebView2 dan rasa gestur manual Bent **masih pending** —
angka headless Linux di bawah bukan bukti Windows.

## Yang dibuat

### P10-2 Copy-paste antar scene

- Clipboard internal aplikasi (`src/studio/clipboard.ts`): model
  data tunggal `gtoe-object-clipboard` v1 berisi properti objek
  lengkap, material deep-copy, grup, visibility, posisi absolut +
  relatif terhadap jangkar centroid. Model ini fondasi template
  P10-11 dan wajib dipertahankan; `parseClipboardPayload`
  memvalidasi bentuk yang sama untuk pemuatan template nanti.
- Clipboard tingkat modul: bertahan antar scene dan antar kunjungan
  Studio dalam sesi aplikasi. Bukan clipboard OS, jadi copy teks di
  input tetap bekerja (handler mengabaikan target mengetik).
- **Ctrl+C** menyalin seleksi; objek terkunci dilewati dan dihitung
  di toast; seleksi kosong/semua terkunci = toast jujur dan
  clipboard lama tidak ditimpa diam-diam. RemoveBuilding tidak ikut
  (data scene, dinyatakan di tooltip tombol Salin).
- **Ctrl+V = Paste in Place** (keputusan terkunci): posisi persis
  salinan. Tombol **Tempel di Kamera**: jangkar salinan di target
  kamera, susunan relatif utuh. Paste membuat instance baru (id
  baru, nama unik terhadap scene + sesama paste, tidak terkunci),
  memilih hasil tempel, dan satu `AddItemsCommand` = **satu undo**
  untuk seluruh paste. Clipboard kosong = toast jujur.
- Tombol toolbar Salin / Tempel (n) / Tempel di Kamera.

### P10-3 Box select mode toolbar

- Tombol mode khusus **Box Select** di toolbar (keputusan terkunci,
  bukan Shift+drag utama). Saat aktif klik kiri menggambar kotak di
  layar; klik kanan pan dan roda zoom tetap; gizmo nonaktif selama
  mode agar kotak tidak pernah meraih handle; saling eksklusif
  dengan mode letak P9-5 (masuk satu keluar yang lain).
- Kriteria jujur dinyatakan di UI/toast/status: objek terpilih bila
  **pivot terproyeksi** di dalam kotak, bukan bounding box penuh.
  Objek terkunci dan tak terlihat dilewati; di belakang kamera
  dilewati. Seret biasa mengganti seleksi, **Shift/Ctrl+seret
  menambah**. Klik sekecil ≤4 px tidak mengubah seleksi. **Esc**
  membatalkan kotak dan keluar mode. Seleksi tidak masuk undo dan
  tidak memutasi objek.
- Proyeksi pivot linear satu kali per objek (`projectedPivots`),
  kriteria murni di `src/studio/box-select.ts`; uji 5.000 pivot
  headless jauh di bawah anggaran frame.

## File dibuat/diubah

- Baru: `src/studio/clipboard.ts`, `src/studio/box-select.ts`,
  `scripts/test-clipboard-box.mjs`,
  `scripts/validate-clipboard-box.mjs`, laporan ini.
- Diubah: `src/views/studio.ts` (copy/paste/box mode, toolbar,
  Ctrl+C/Ctrl+V, Esc box, status bar, debug hook
  `clipboardInfo/copySelected/pasteClipboard/setBoxSelectMode/
  projectedPivots`), `src/three/studio.ts` (mode box, overlay kotak,
  proyeksi pivot, gizmo mati selama mode), `src/studio/viewport.ts`
  (`orbitMouseButtons` menerima mode box), `package.json`
  (`test:clipboard-box`, `validate:clipboard-box`).
- Migrasi database: **tidak ada** (tetap sampai 0016). Backend Rust
  tidak berubah. Tanpa dependensi baru. Format Pawn tidak berubah.

## Test (Linux headless, bukan bukti Windows)

- `test:clipboard-box` **38 passed, 0 failed**: serialize locked
  dilewati/anchor/relatif, deep-copy material, parse payload
  roundtrip + penolakan bentuk salah, paste in place persis + nama
  unik, paste at camera relatif utuh, clipboard internal deep-copy,
  satu undo/redo paste lewat command nyata, kriteria kotak
  pivot/terkunci/sembunyi/belakang/tepi, replace vs additive,
  5.000 pivot cepat, tombol mouse mode box.
- Seluruh JS: **1.300 passed, 0 failed** (Stage 1: 1.262 + 38 baru;
  coords 21, pawn 253, material 74, phase5 42, hierarchy 154,
  runtime 170, guard 96, material-preview 79, export 5, transform
  57, arrange 61, placement 35, environment 65, pawn-import 55,
  scene-check 35, remove-building 32, viewport 28,
  clipboard-box 38).
- `npx tsc --noEmit` bersih; `npm run build` lulus (peringatan
  chunk >500 kB lama, wilayah P10-13).
- Rust: tidak dijalankan karena backend tidak berubah.
- Script validasi: `node --check` lulus, `--help` exit 0,
  `--structural-only` exit 0 tanpa menulis file, tanpa CDP exit 2
  tanpa laporan.

## Validasi Windows (siap, hasil pending)

Aplikasi jalan dengan port 9222, scene sekali pakai bersih (script
membersihkan scene terbuka, membuat+menghapus dua scene uji unik
sendiri, prompt recovery dijawab Nanti, autosave dipulihkan;
clipboard aplikasi ditimpa isi uji):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
npm run validate:clipboard-box
```

16 cek diharapkan LULUS exit 0: salin 2 objek grup+material di
scene A, paste in place di scene B persis + grup/material/nama
unik + satu undo/redo + hasil tempel terpilih, paste at camera
relatif utuh, box select drag CDP sungguhan memilih tepat pivot di
dalam kotak (terkunci + tak terlihat dilewati, objek jauh di luar),
objek/undo utuh, Shift+seret menambah, keluar mode memulihkan
rotate klik kiri. Bukti:
`validation/clipboard-box-validation.json` +
`validation/clipboard-box.png`.

## Regression ditemukan/diperbaiki

- `test:hierarchy` sempat gagal: harness headless men-stub
  TransformControls tanpa `getHelper`, dan `setSelection` baru
  memanggilnya untuk menyembunyikan gizmo selama mode box.
  Diperbaiki dengan optional call; hierarchy kembali 154/154.
- Tidak ada regression test lama lain yang gagal (1.300/1.300).

## Keterbatasan dan pengujian manual pending

- **Pending Windows**: hasil `validate:clipboard-box` di WebView2
  Bent belum ada; stage ini belum dinyatakan tervalidasi Windows.
- **Pending manual Bent**: rasa gestur box select (kotak, Shift
  menambah, Esc) dan copy-paste antar scene aslinya.
- Kriteria kotak adalah pivot terproyeksi, bukan bounding box:
  objek besar yang badannya masuk kotak tetapi pivotnya di luar
  tidak terpilih — dinyatakan di UI, bukan disembunyikan.
- Clipboard hanya hidup dalam sesi aplikasi (tidak persisten antar
  restart); template persisten adalah P10-11 dengan model data
  yang sama.
