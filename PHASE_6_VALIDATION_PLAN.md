# PHASE_6_VALIDATION_PLAN.md — Asset Intelligence & Mapping Compatibility

> Rencana validasi Phase 6 (27 Desember 2026), pasangan
> `PHASE_6_PLAN.md` dan `PHASE_6_GAP_ANALYSIS.md`. Belum ada yang
> dijalankan; dokumen ini menentukan bukti apa yang harus kembali
> sebelum tiap item boleh disebut selesai.

## Konvensi yang dipertahankan dari Phase 1–5

- Exit code script: `0` lulus, `1` validasi gagal, `2` prasyarat/usage
  tidak terpenuhi; tidak ada laporan sukses bila prasyarat tidak ada;
  `--help` exit 0.
- Bukti dibedakan tegas dan dilabeli: unit/headless offline ≠ korpus
  nyata Windows ≠ WebView2 CDP ≠ kompilasi pawncc ≠ runtime server ≠
  visual in-game manual. Fixture dilabeli `fixture: true/false`; mode
  structural-only dilabeli bukan kompilasi; test ignored tidak dihitung
  lulus; screenshot phase lama tidak diklaim sebagai bukti Phase 6.
- Baseline vs akhir untuk setiap angka yang berubah (coverage, link,
  FPS, output ekspor), termasuk kegagalan pre-existing yang dilabeli apa
  adanya.
- Bug yang ditemukan validasi dicatat, diperbaiki, dan run ulang —
  bukan disembunyikan.
- Pagar lingkungan: aset GTA read-only; server hanya dari salinan
  `%TEMP%`, port uji, `announce 0`, `bind 127.0.0.1`; script menolak
  `D:\SERVER_SAMP_CEF` dan path produksi; scene/temp uji dibuat dan
  dibersihkan sendiri; script yang membersihkan scene aktif memberi
  peringatan lebih dulu.
- Bukti disimpan di `validation/` sebagai JSON (+ PNG/log bila relevan)
  dan dikirim balik beserta output terminal + exit code untuk script
  mana pun yang gagal.

## Baseline regresi wajib (semua item)

Sebelum item Phase 6 pertama dan sesudah tiap item, hasil berikut tidak
boleh memburuk tanpa dinyatakan sebagai perubahan perilaku yang
disetujui:

| Pemeriksaan | Baseline Phase 5 |
|---|---|
| `npm run build` | Lulus (chunk >500 kB warning saja) |
| `node scripts/test-coords.mjs` | 21 passed, 0 failed |
| `node scripts/test-pawn.mjs` | 39 passed, 0 failed |
| `node scripts/test-phase5.mjs` | 41 passed, 0 failed |
| `cargo check` / `cargo test` | Lulus; 84 passed, 0 failed, 26 ignored di Linux (jumlah test Rust total 111, 27 ignored termasuk probe) |
| Script validasi Phase 5 | IDE coverage, COL korpus, gizmo 12/12, scale, pawn-compile, runtime — angka di `PHASE_5_REPORT.md` |
| Migrasi DB | DB Phase 5 (user_version 6) terbuka tanpa kehilangan data; migrasi baru aditif |

Catatan lingkungan: `cargo test` penuh di workspace Linux Muse bisa
gagal link karena library sistem Tauri; dalam kasus itu `cargo check
--tests` dilaporkan apa adanya dan test Rust dijalankan di Windows Bent
— tidak diklaim lulus dari Linux.

## Kriteria keberhasilan per item

### P6-1. Asset discovery multi-IMG

Terukur bila semua berikut terpenuhi:

1. Daftar IMG terdeteksi dari instalasi Bent tercatat (nama, ukuran,
   status scan), termasuk pernyataan eksplisit arsip mana yang tidak
   ada.
2. Setelah scan semua IMG terpilih + re-impor IDE dengan urutan benar,
   laporan discovery menunjukkan perubahan angka dari baseline Phase 5:
   DFF missing dari 1.974 dan TXD missing dari 2.025 turun sejauh aset
   memang ditemukan; sisa missing terdaftar per file IDE asal.
3. Setiap aset yang tetap missing diklasifikasikan: tidak ada di arsip
   mana pun yang terdeteksi / ada di direktori lepas / definisi menunjuk
   nama yang tidak ditemukan. Tidak ada missing yang hilang dari laporan
   tanpa penjelasan.
4. Bentrok nama antar-arsip terdaftar lengkap (nama, arsip-arsipnya)
   sebagai input P6-3; tidak ada bentrok yang diselesaikan diam-diam di
   tahap ini.
5. Coverage menyatakan kategori IDE yang ikut (samp/unreferenced ya/
   tidak) dan urutan scan/impor; angka basi tidak ditampilkan sebagai
   angka kini.
6. Tes regresi: fixture multi-IMG sintetis (dua arsip, nama bentrok,
   entry duplikat) untuk discovery, urutan scan→impor, dan invalidasi
   status basi.

### P6-2. Indeks isi COL dan relasi aset

1. Indeks isi COL terisi untuk semua arsip COL ter-scan; jumlah model
   terindeks cocok dengan walk header independen (untuk `gta3.img`:
   8.255 model COL2/COL3 dari korpus Phase 5, ditambah arsip baru bila
   ada).
2. Link COL definisi IDE tidak lagi 0: angka ter-resolve dilaporkan
   beserta sisa yang tidak ter-resolve dan alasannya (tidak ada di
   indeks / konflik nama vs ID / versi unsupported).
3. Konflik nama-vs-Model ID dilaporkan sebagai konflik, bukan dipilih
   diam-diam; jumlahnya tercatat.
4. `model_details` tidak lagi memindai semua arsip COL per panggilan
   bila indeks tersedia; waktu respons dicatat sebelum/sesudah pada
   model yang sama.
5. Viewer menampilkan provenance: arsip DFF/TXD, file/section/baris
   IDE, arsip COL; screenshot Windows membuktikannya.
6. 287 DFF unresolved terklasifikasi penuh (tanpa IDE / kategori opt-in
   / nama tidak sama), jumlah per kelas tercatat; tidak ada Model ID
   yang diberikan dari klasifikasi ini.
7. Tes regresi: migrasi 0006→0007 pada DB fixture berisi data,
   indeks arsip berkelompok, konflik nama/ID, fallback DB tanpa indeks,
   relasi TXD per tingkat resolusi.

### P6-3. Model ID resolver dan precedence nama

1. Aturan precedence tertulis disetujui Bent sebelum implementasi dan
   dirujuk dari kode/laporan.
2. Ke-86 Model ID duplikat (atau jumlah kini setelah P6-1) masing-masing
   punya keputusan tercatat: definisi terpilih, alasan, definisi lain
   yang tetap tersimpan. Nol definisi terhapus.
3. Hasil resolver deterministik: menjalankan ulang impor/resolusi dari
   keadaan yang sama menghasilkan keputusan yang sama persis (dibuktikan
   test + run ulang Windows).
4. Satu aturan yang sama terbukti dipakai impor, coverage, explorer,
   viewer, studio, exporter; perbedaan perilaku dari Phase 5 terdaftar
   sebagai baseline vs akhir.
5. Bentrok nama antar-arsip dari P6-1 semuanya punya pemenang menurut
   aturan yang sama, tercatat.
6. Tes regresi: fixture duplikat lintas file, overlap SAMP-vs-map,
   bentrok nama dua arsip, determinisme urutan impor berbeda.

### P6-4. Audit mapping compatibility

1. Tabel audit per target (samp/player/streamer/streamer-ex × SA-MP/
   open.mp) selesai dan disetujui sebelum perubahan format apa pun:
   signatur, rentang, batas objek, model invalid, stream/draw distance,
   material/collision tersedia atau tidak.
2. Exporter menolak/memperingatkan dengan alasan tercatat untuk:
   modelId di luar rentang audit, koordinat non-finite, rotasi di luar
   normalisasi, world/interior/player/area/priority di luar rentang,
   jarak negatif. Nol nilai diubah diam-diam.
3. Satu generator Pawn (atau varian terdokumentasi); perbedaan
   drawdistance viewer vs studio terputuskan dan teruji.
4. Kompilasi nyata lulus di pawncc SA-MP **dan** pawncc open.mp lokal
   Bent untuk 4 target × presisi 0/3/6 + negative test, exit 0/1 sesuai
   harapan, `.amx` terbentuk.
5. Keputusan material/collision tercatat: diimplementasikan dengan tes
   kompilasi + runtime, atau dinyatakan belum didukung dengan
   peringatan ekspor. Tidak ada keadaan menggantung.
6. Test headless baru menutup celah lama: Ex area/priority, grup
   interleaved, modelId 0, non-finite, jarak negatif,
   skipInvisible=false. Output lama yang berubah terdaftar sebagai
   perubahan perilaku.

### P6-5. UI performance hierarchy

1. Pengukuran awal tercatat: waktu seleksi, undo, rebuild hierarchy,
   `syncVisuals` pada 500/1.000/2.000/5.000 objek, terpisah per
   komponen. Keputusan intervensi merujuk angka ini.
2. Setelah virtualisasi: baris DOM ter-render terbatas (threshold
   konkret ditetapkan dari pengukuran, mis. < 200 baris pada 5.000
   objek) sementara total logis, seleksi (termasuk item tak
   ter-render), grouping, undo/redo, dan inspector tetap benar —
   dibuktikan script validasi skala baru, bukan hanya screenshot.
3. Seleksi dari viewport men-scroll baris tujuan; scroll position dan
   fokus tidak hilang saat rebuild; header grup tetap pada urutan
   visual yang sama seperti sebelum virtualisasi.
4. Benchmark render Phase 5 tidak memburuk: draw call tetap 13 pada
   2.000 objek duplikat, FPS dan save/load dicatat ulang.
5. Asersi validasi lama `rows === objectCount` diganti sadar dengan
   asersi virtualisasi; perubahan itu tercatat di laporan.
6. Tes regresi: selection multi, toggle visibility, rename/duplicate/
   delete dari baris ter-render dan tak ter-render, undo/redo lintas
   scroll, inspector single/multi.

### P6-6. In-game validation terisolasi

1. Otomasi server-side diperluas: streamer/player/Ex dan server open.mp
   lulus setara runtime Phase 5 (objek diterima, pos/rot cocok
   toleransi 1e-3, `fixture: false`), dari salinan `%TEMP%` dengan
   pagar penuh; model invalid menghasilkan penolakan/laporan yang
   diharapkan, bukan crash diam-diam.
2. Protokol visual manual dijalankan Bent pada scene uji baku:
   checklist tampil/orientasi/tekstur/collision/streaming terisi,
   screenshot in-game terlampir, koordinat dan ekspor yang dipakai
   tercatat sehingga bisa diulang.
3. Laporan memisahkan tiga label: bukti server-side otomatis, bukti
   visual manual terstruktur, dan yang belum teruji. Tidak ada klaim
   visual dari bukti server-side.
4. Nol sentuhan ke `D:\SERVER_SAMP_CEF`/produksi: script menolak path
   itu (negative test path wajib), server uji hanya bind lokal port
   uji, cleanup terbukti.

### P6-7. COLL/COL4 research

1. Populasi sampel tercatat: jumlah entry COLL dan COL4 yang ditemukan
   di seluruh arsip ter-discovery, per file asal. Bila COL4 nol,
   kesimpulan "tetap unsupported karena tidak ada sampel" adalah hasil
   akhir yang sah dan tercatat.
2. Dokumen riset menyatakan layout yang terverifikasi dengan standar
   tiling exact atas seluruh populasi, field yang belum terverifikasi,
   dan keputusan lanjut/tidak — sebelum kode parser apa pun ditulis.
3. Bila parser ditulis: validasi korpus penuh atas populasi sampel
   (0 malformed yang tidak dijelaskan, total geometri cocok walk
   independen), status unsupported hanya diganti untuk versi yang
   terbukti, dan viewer tidak menggambar geometri yang belum
   terverifikasi.
4. Tes regresi: fixture sintetis per versi, arsip campuran
   COLL/COL2/COL3/COL4, entry rusak tetap malformed eksplisit dan tidak
   fatal bagi arsip.

## Validasi Windows yang dibutuhkan dari Bent

Urutan aman umum untuk tiap putaran validasi (perintah persis diberikan
saat itemnya dikerjakan; pola di bawah adalah kontraknya):

1. `git pull` branch kerja Phase 6; `git status --short` harus bersih
   sebelum mulai, supaya perubahan hasil validasi terlihat jelas.
2. Bila backend Rust berubah: restart aplikasi dengan
   `$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'`
   lalu `npm run tauri dev`; perubahan frontend/script cukup reload Vite.
3. Simpan scene penting sebelum script apa pun yang membersihkan scene
   aktif (gizmo/scale/pawn/runtime dan penerusnya di Phase 6).
4. Jalankan script item terkait; tempel output terminal utuh + exit code
   ke chat, termasuk bila gagal. Kegagalan adalah data, bukan untuk
   diulang diam-diam.
5. Kirim balik file bukti per item: JSON/PNG di `validation/`, laporan
   yang tertimpa hasil run nyata (mis. `IDE_COVERAGE_REPORT.md`),
   screenshot manual yang diminta protokol, dan file ekspor `.pwn` bila
   kompilasi gagal.

Kebutuhan spesifik per item:

| Item | Dari Bent |
|---|---|
| P6-1 | Daftar `models/*.img` di instalasi; menjalankan discovery + scan batch + re-impor IDE; output + laporan discovery |
| P6-2 | Run indeks/coverage ulang; screenshot viewer dengan provenance; output + JSON |
| P6-3 | Persetujuan aturan precedence; run ulang resolusi untuk bukti determinisme |
| P6-4 | Path pawncc SA-MP dan open.mp + include; run kompilasi dua compiler; keputusan material/collision |
| P6-5 | Run benchmark hierarchy/skala di GPU Bent; screenshot scene besar |
| P6-6 | Server salinan untuk SA-MP dan open.mp; menjalankan protokol visual in-game + screenshot |
| P6-7 | Konfirmasi file `models/coll/*.col` dan arsip lain yang boleh dibaca read-only untuk riset |

## Pemisahan bukti offline vs nyata (ringkas)

| Klaim | Bukti minimum |
|---|---|
| Logika discovery/resolver/relasi benar | Unit test fixture sintetis + run Windows pada instalasi asli |
| Aset interior ditemukan | Laporan discovery Windows sebelum/sesudah, bukan fixture |
| Link COL benar | Indeks vs walk independen + coverage Windows + screenshot viewer |
| Ekspor kompatibel | Audit sumber resmi + kompilasi pawncc SA-MP dan open.mp nyata |
| Objek tampil in-game | Protokol visual manual Bent; bukti server-side tidak cukup |
| Hierarchy cepat | Benchmark Windows skala besar, bukan headless |
| COLL/COL4 didukung | Dokumen riset tiling exact + parser + validasi korpus populasi penuh |
