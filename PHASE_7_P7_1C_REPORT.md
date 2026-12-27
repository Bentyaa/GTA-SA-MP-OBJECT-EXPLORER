# PHASE_7_P7_1C_REPORT.md — Coverage stale per kategori + report per kategori

> Implementasi P7-1c, 27 Desember 2026, branch `phase7-planning`.
> Basis: `PHASE_7_PLAN.md` P7-1c dan `PHASE_6_FINAL_AUDIT.md` risiko
> sedang 4. Angka di laporan ini sintetis/headless (fixture) kecuali
> disebut lain; klaim korpus menunggu validasi Windows Bent.

## Desain

- **Stale per kategori (migrasi aditif 0011).** Tabel baru
  `coverage_stale_categories` (map/core/gameplay/samp/unreferenced/
  unknown) dengan `stale_after_run_id`: watermark `scan_runs` saat
  kategori ditandai basi. Marker global `coverage_state` tetap ditulis
  sebagai turunan (basi bila ada kategori basi) agar build Phase 6 yang
  di-downgrade tetap jujur, tetapi bukan lagi otoritatif. Stale global
  lama di-seed konservatif ke semua kategori (kategori terdampak dulu
  tidak tercatat) dengan alasan yang menyebut asal pra-P7-1c; migrasi
  tidak membersihkan apa pun diam-diam.
- **Aturan pembersihan satu-satunya.** Kategori hanya bersih bila tidak
  lagi memegang definisi, atau **semua** source IDE yang memegang
  definisi di kategori itu punya impor IDE `completed` dengan run id >
  watermark (benar-benar diimpor ulang setelah set arsip berubah).
  Batch subset — kategori dikecualikan, satu file IDE dalam kategori
  tidak diimpor, impor IDE gagal/dibatalkan, atau scan gagal berhenti
  sebelum IDE — tidak membersihkan kategori yang tidak tuntas.
  Pembersihan dievaluasi setelah batch dan setelah impor IDE manual
  yang tuntas; gagal menentukan source terdampak = tidak ada yang
  dibersihkan (fail-closed).
- **Penandaan.** Scan IMG `completed` menandai hanya kategori yang
  benar-benar memegang relasi frozen. Scan gagal/dibatalkan mengubah
  nol baris arsip, jadi tidak menandai basi baru; basi lama tetap
  bertahan. Tanpa definisi IDE sama sekali tidak ada yang frozen,
  jadi tidak ada kategori basi (perubahan perilaku jujur dari marker
  global lama, yang menandai basi bahkan sebelum impor IDE pertama).
- **Report discovery memfilter kategori.** Hitungan DFF/TXD
  resolved/missing, daftar+total missing, dan newly-resolved hanya
  mencakup definisi berkategori terpilih (map/core/gameplay, samp/
  unreferenced opt-in; unknown tidak dipilih flag mana pun).
  `definitionsIncluded`/`definitionsExcluded` menyatakan populasinya.
  Kategori definisi memakai bukti resolver yang sama (snapshot, catatan
  impor, heuristik path, unknown). Bentrok nama antar-arsip tetap
  level arsip, tidak difilter kategori, dan dinyatakan begitu.
- **Entry parsial/cancelled tidak tampil completed.** Report arsip
  memuat `status` run terbaru apa adanya, `entries`/`byExtension`
  hanya dari scan `completed` terakhir, dan `partialEntries` terpisah
  untuk baris entry milik run non-completed (warisan pra-cancel-safety).
  Aturan yang sama di resolver (`LATEST_IMG_SCAN` kini completed-only;
  sebelumnya arsip cancelled-only ikut ter-resolve), `entry_exists`,
  hitungan entry discovery, dan unresolved-DFF coverage. Entry browser
  mentah dan hitungan overview tetap menampilkan baris tersimpan apa
  adanya (dengan `scan_id`), tanpa klaim completed.
- **Completeness resolver ditandai basi.** `IdeDefinition.relationsStale`
  benar bila kategori definisi basi; `describe()`, alasan keputusan
  (termasuk definisi tunggal), `ResolverEvidence.staleCategories`,
  tabel duplikat IDE, dan laporan script menyebutnya eksplisit
  ("relasi frozen BASI", peringatan kategori). Urutan presedensi
  P6-3 Bent tidak diubah — yang berubah hanya tidak lagi diam-diam.

## Angka sintetis (fixture, bukan korpus)

- `cargo check --tests`: lulus, 1 warning warisan (`tests_glb.rs`).
- `cargo test --lib`: **152 lulus, 0 gagal, 26 ignored** (baseline
  sebelum perubahan 146/0/26; +6 test regresi P7-1c). Linking Linux
  memakai stub kosong di `/tmp/stublibs` + stub `.pc` di `/tmp/stubpc`
  hanya untuk library sistem Tauri/GTK yang tidak ada; hasil
  membuktikan logika Rust + fixture sintetis, bukan Tauri/WebView2
  dan bukan perilaku Windows.
- `npm run build`: lulus, 42 modul, peringatan chunk warisan.
  `node --check` kedua script laporan yang diubah: lulus.
- Test JS: coords 21 + pawn 126 + phase5 41 + hierarchy 45 + runtime
  100 = **333 lulus, 0 gagal**.
- Fixture multi-kategori (map 2 file/3 definisi, core 1, samp 1,
  unreferenced 1, unknown 1): report default terhitung 4 definisi,
  terbuang 3, DFF 2/2, TXD 2/2; opt-in samp+unreferenced terhitung 6,
  terbuang 1 (unknown), DFF 4/2, TXD 3/3. Scan IMG tunggal membuat
  tepat 5 kategori basi (gameplay bersih); batch subset (rescan +
  1 dari 2 file map) membersihkan **0** kategori; melengkapi file map
  kedua membersihkan map saja; impor manual core membersihkan core
  saja; batch samp membersihkan samp saja, menyisakan
  unreferenced+unknown dengan alasan global yang menyebut persis itu.
  Batch scan dibatalkan dan impor IDE dibatalkan/gagal mempertahankan
  semua basi; arsip cancelled tampil `cancelled` dengan entry completed
  lama utuh. Baris entry warisan cancelled/failed: report
  `entries=0, partialEntries=1` (belum pernah completed) dan
  `entries=1, partialEntries=2` (campuran), resolver/`entry_exists`
  mengabaikannya. Migrasi 0010→0011: 6 kategori ter-seed basi,
  watermark = max run id, marker global utuh.

## Batasan dan yang belum terbukti

- Belum ada validasi Windows/korpus: angka kategori instalasi asli,
  rescan parsial di aplikasi nyata, dan tampilan WebView2 menunggu
  Bent. Langkah yang disarankan: jalankan aplikasi hasil build ini,
  `node scripts/img-discovery-report.mjs --discover-only` (periksa
  kategori basi + definisi terhitung/terbuang), lalu satu rescan IMG
  tanpa re-impor samp/unreferenced dan buktikan kategori itu tetap
  basi di panel + JSON, dan `node scripts/resolver-report.mjs`
  untuk `staleCategories`. Bukti JSON + Markdown masuk repo.
- Kategori IDE yang berubah karena snapshot discovery baru (tanpa
  re-impor) dapat memindahkan definisi antar-kategori; watermark
  per kategori tetap berlaku apa adanya dan kategori tanpa definisi
  dibersihkan pada refresh berikutnya. Ini dinyatakan, bukan ditebak.
- Tidak ada dependensi/unduhan baru, aset GTA tidak disentuh,
  `D:\SERVER_SAMP_CEF` tidak disentuh, migrasi aditif saja.
