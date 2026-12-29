# Phase 11 P11-7 — Asset Validation & Performance

Tanggal: 29 Desember 2026 · Branch: `phase11-asset-engine` · Status: headless selesai, validasi Windows pending

## Sistem validasi corpus

`corpus_report` (command Tauri, read-only) mengagregat index yang
sudah ada — tanpa membaca byte aset, tanpa memuat library utuh:

- Definisi IDE: total, Model ID unik, Model ID duplikat.
- Entry IMG (scan completed terbaru per arsip, bounds-ok) per
  ekstensi + total; entry bounds-invalid; entry terflag duplikat;
  nama entry konflik antar-arsip.
- Index COL per kelas body: body-valid (`ok`), header-only,
  malformed, unsupported (termasuk COL4 bila muncul — tetap
  unsupported tanpa sampel nyata terverifikasi).
- Dependensi hilang per definisi dari relasi tersimpan: DFF, TXD,
  COL (body-valid saja), definisi lengkap 3/3, sampel nama
  (maks 50) untuk DFF/TXD hilang.
- Konversi: `conversion_cache` per status; kegagalan konversi =
  status ≠ `ok`. **Kegagalan preview tidak dicatat terpisah di mana
  pun, jadi dilaporkan `null`** — tidak dikarang dari angka lain.
- `processingMs` waktu agregat dan `batchSize` tercatat di laporan.

### Desain incremental / tidak memblokir

- Definisi dibaca per batch 500 baris (`LIMIT/OFFSET` urut id);
  yang tinggal di memori hanya counter + sampel ter-cap.
- Agregat entry/COL/konversi adalah `COUNT/GROUP BY` SQL atas index,
  bukan parsing file. Byte DFF/TXD/COL tidak dibaca sama sekali.
- Baris malformed mengklasifikasi ke counter; tidak ada baris rusak
  yang menghentikan laporan (fixture membuktikan bounds-invalid,
  COL malformed/unsupported terhitung, bukan crash).
- Cache: GLB cache key berversi + hash (P7-1b) dan thumbnail cache
  tidak disentuh; corpus report tidak menulis cache apa pun.
- Catatan jujur: relasi frozen bisa basi untuk kategori stale
  (P7-1c) — angka missing mengikuti relasi tersimpan dan catatan
  laporan menyebutnya; bukti segar butuh impor ulang kategori itu.

## Benchmark

`corpus_benchmark` / `synthetic_benchmark(&[100, 500, 1000])`:
per aset satu keputusan definisi (dengan duplikat samp yang kalah)
+ satu keputusan entry (duplikat kalah) melalui fungsi precedence
asli. Headless, tanpa DB/file. Angka run lokal tercatat di hasil
test `synthetic_benchmark_100_500_1000` dan akan tercatat nyata di
JSON validasi Windows Bent (library + mesin aslinya).

Tidak ada klaim performa library besar dari benchmark sintetis ini:
itu mengukur biaya keputusan resolver saja. Waktu corpus nyata
adalah `processingMs` dari `corpus_report` di mesin Bent.

## Hasil test headless

- Rust (`npm run test:rust-linux`, stub-linking — bukan bukti
  GUI/WebView2): **219 passed, 0 failed, 26 ignored** (termasuk 4
  test baru diagnostic/corpus/benchmark).
- tsc bersih; build lulus (warning chunk three-core lama tetap).
- JS terkait: pawn 253 passed, material 74 passed.
- Script Windows structural-only exit 0 terverifikasi.

## Validasi Windows pending

`npm run validate:phase11-resolver-corpus` — read-only (tidak ada
scene/data diubah): corpus nyata Bent, benchmark 100/500/1000,
diagnostic 4 sampel nyata, pemenang diagnostic == `model_details`,
JSON + screenshot, exit 0/1/2.
