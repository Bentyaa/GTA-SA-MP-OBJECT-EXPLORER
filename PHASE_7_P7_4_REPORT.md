# Phase 7 P7-4 — Preview material di viewport + validasi material lengkap (laporan implementasi)

> Status: terimplementasi di branch `phase7-planning` di atas P7-3
> (`449a72b`), belum di-push/merge, validasi Windows Bent menunggu
> (satu perintah di bawah menutup P7-2 + P7-3 + P7-4). Angka di bawah
> sintetis/headless Linux, bukan bukti aset nyata/WebView2/game.
> Tanpa dependensi/unduhan baru, aset read-only, guard
> `SERVER_SAMP_CEF` di semua flag path script baru.

## Pemetaan slot DFF → mesh (eksplisit, tidak dikarang)

- **Provenance eksak dari converter**: GLB kini membawa
  `extras.gtoe` per material (`dffGeometry`, `dffMaterialIndices`
  semua indeks material-list DFF yang ter-collapse dedup nama
  tekstur, `dffTextureName`) dan per mesh (`dffGeometry`). Ini perlu
  karena urutan material GLB **bukan** urutan slot DFF bila dedup
  menggabungkan material bertekstur sama dalam satu geometry.
  Cache key GLB ditambah segmen format `|glb:p7-4-v1`: baris cache
  lama tidak lagi exact-match dan dikonversi ulang saat dibuka
  (file lama ditinggal, tidak dihapus diam-diam; fallback identitas
  saat arsip tidak terbaca masih bisa menyajikan GLB lama dan
  preview-nya berlabel tanpa provenance).
- **Basis pemetaan dinyatakan per model** di inspector + laporan
  validasi:
  - `dff-single-geometry` — model 1 geometry (kasus normal objek
    map): slot N = material DFF #N geometry 0, dari provenance.
  - `dff-flattened-multi-geometry` — model multi-geometry: urutan
    flatten (geometry, lalu material-list) dipakai sebagai **asumsi
    berlabel belum terbukti di game**; cara game menomori
    materialindex lintas geometry/atomics tidak terbukti dari repo
    ini. Lane visual protokol §6 adalah tempat screenshot Bent
    membuktikan/menyangkalnya.
  - `unprovenanced-order` — GLB tanpa extras: slot N = material GLB
    urutan ke-N, berlabel belum terbukti.
  - `unmapped` — slot di luar daftar material model: preview tidak
    mengubah apa pun untuk slot itu dan menyatakannya; ekspor tetap
    menulis slot apa adanya.
  - Dua slot yang berbagi material mesh yang sama (dedup): preview
    menampilkan slot tertinggi dan memberi label konfliknya.

## Preview viewport

- Slot tekstur (modelId > 0): tekstur pengganti dimuat full-res
  (maks 1024px/sisi) dari TXD winner resolver lewat command baru
  `texture_image` — **exact-match nama raster** (tanpa fallback
  substring thumbnail), `flipY=false` + wrap repeat + sRGB sama
  seperti tekstur GLB sendiri. Tekstur tidak ada di indeks → tekstur
  asli dipertahankan (+ tint bila ada) dan berlabel; tidak ada
  tekstur pengganti karangan. Tint ARGB diterapkan sebagai warna
  material (alpha < 255 → transparan).
- Slot warna saja (modelId -1): tint di atas tekstur asli; warna 0 =
  tampilan asli. Slot alpha (modelId 0): material transparan
  opacity 0.
- Slot teks: canvas texture ukuran material (mis. 256×128), latar
  ARGB (0 = transparan), font/bold/ukuran/alignment, wrap kata,
  kode warna `{RRGGBB}` dan `~n~` diterjemahkan, kode `~x~` lain
  dibuang. Berlabel aproksimasi font/wrap — hasil game bisa beda.
- Objek tanpa material: material template persis seperti sebelum
  P7-4 (override dilepas, dibuktikan test). Slot tidak valid tidak
  diterapkan dan berlabel alasannya.
- **Performa**: item bermaterial keluar dari InstancedMesh (clone
  per item), item polos tetap instanced — profil draw call scene
  polos besar tidak berubah. Override material berbagi per
  (entry, signature slot, material template, slot); tekstur
  pengganti/canvas berbagi per sumber/signature. Headless Linux:
  2000 polos + 50 bermaterial signature sama → 1 InstancedMesh +
  50 clone = 51 mesh, 1 override material; build 40,5 ms, 50 edit
  material 1,0 ms (mesin uji Linux, bukan WebView2 — angka Windows
  dari script validasi).
- Undo/redo/seleksi: `MaterialCommand` kini `affectsVisuals`
  (partial sync P6-5 yang sama), flip polos↔bermaterial memindah
  keanggotaan instancing, picking/seleksi menguji item (bukan
  entry) sehingga item bermaterial tetap ter-pick di tengah duplikat
  polos instanced. Status preview per slot tampil di inspector dan
  diperbarui saat tekstur tiba (tanpa refresh massal saat bulk sync).

## Script validasi Windows satu perintah

`scripts/validate-material.mjs` (`npm run validate:material`)
menutup validasi P7-2 + P7-3 + P7-4 sekaligus:

1. **Preview Studio (CDP)**: scene material 6 objek (polos, tekstur,
   warna, alpha, teks, gabungan 4 slot) di aplikasi nyata; nama
   tekstur sumber diambil dari provenance template aplikasi sendiri
   (TXD default `cj_barr_set_1`, TXD IDE `bar_gatebar01`/966 di DB
   Bent — bukan karangan), status preview per slot + basis pemetaan
   diasersikan, screenshot `validation/material-preview-studio.png`,
   undo/redo edit material + seleksi utuh, scale 1000 duplikat polos
   (instancedItems + draw calls < 200 + hierarchy virtual).
   Tanpa CDP: ekspor fixture berlabel, preview
   prerequisite-missing, exit 2.
2. **Kompilasi**: ekspor material+material-text keempat target
   (samp/player/streamer/streamer-ex) dibungkus gamemode dan
   dikompilasi pawncc Bent
   (`D:\Projects\GM_MAPPING\pawno\pawncc.exe`).
3. **Runtime terisolasi**: salinan server `%TEMP%\gtoe-material-<pid>`
   dari `D:\Projects\GM_MAPPING` (hanya dibaca/disalin, bind
   127.0.0.1, announce 0, port 7912); penerimaan objek + baca-balik
   posisi diasersikan samp/streamer/streamer-ex, player observasi
   tanpa client. **Getter material hanya dipanggil bila
   deklarasinya ditemukan di include Bent** (probe teks
   `a_samp.inc`/`streamer.inc`, call disusun dari deklarasi itu);
   nilai getter slot tekstur dibandingkan dengan ekspor, nilai teks
   dicatat observasi. Tanpa getter: status
   `passed-objects-only-material-observed-no-getter` — observasi,
   bukan lulus material.
4. **Lane visual** `--prepare-visual`: lane samp/streamer/player
   scene material yang sama di landasan selatan LS, viewpoint
   `/m1 /m2 /m3 /pos`, manifest
   `validation/material-visual-scene.json`, checklist protokol
   `IN_GAME_VALIDATION_PROTOCOL.md` §6 (termasuk perbandingan
   preview Studio vs in-game per slot).
5. Exit 0 lulus / 1 gagal / 2 prasyarat tidak terpenuhi (path
   `SERVER_SAMP_CEF` ditolak sebelum cek apa pun, pawncc/server/CDP/
   streamer tidak ada). `--structural-only` fixture di OS apa pun,
   berlabel bukan bukti kompilasi/runtime/preview.

Efek samping perintah Windows: scene Studio terbuka dibersihkan
(tidak disimpan), menulis `validation/material-validation.json`,
`validation/material/*.pwn/.amx`, screenshot preview; menyalin lalu
menghapus folder temp server (kecuali `--keep-temp`/gagal); cache
GLB objek yang dibuka dikonversi ulang sekali (format provenance
baru). Folder sumber server dan aset GTA hanya dibaca;
`D:\SERVER_SAMP_CEF` tidak disentuh.

## Test (Linux, sintetis/headless)

- `test:material-preview` **75 lulus** (baru: basis pemetaan
  single/multi/unprovenanced/unmapped + dedup, plan fallback jujur,
  parse segmen teks + layout wrap/alignment/clip, override
  diterapkan/dibagi/dilepas persis, konflik dedup berlabel, tekstur
  load/missing, canvas teks, instancing 70 polos + 1 bermaterial
  picking keduanya, flip polos↔bermaterial, skala 2000+50).
- `test:runtime` **153 lulus** (100 lama + 53 material: parse ekspor
  keempat target, fixture shape, probe getter, gamemode runtime,
  evaluasi getter cocok/mismatch/tanpa-getter/player, adaptasi
  player visual).
- `test:material` 74, `test:pawn` 184, `test:coords` 21,
  `test:hierarchy` 45, `test:phase5` 41 — semua lulus (harness
  instancing diperbarui field preview).
- `validate-material --structural-only` exit 0 (4 target, 6 objek,
  8 slot per target); guard `SERVER_SAMP_CEF` exit 2; non-Windows
  tanpa flag exit 2. Artefak fixture tidak di-commit.
- `validate-pawn-compile --structural-only` tetap 0 kegagalan
  (artefak validation dikembalikan, tidak menimpa bukti Windows).
- `npm run build` lulus.
- `cargo test --lib` **164 lulus, 0 gagal, 26 ignored** (161 + 3
  baru: provenance extras termasuk dedup [0,2]/[1], cache pra-P7-4
  dikonversi ulang, `texture_image` exact-match saja). Stub
  pkg-config `/tmp` seperti sesi sebelumnya; tidak ada file stub di
  repo.

## Batasan / belum terbukti

- Semua bukti Windows menunggu Bent: preview di WebView2 + aset
  asli, kompilasi pawncc, runtime server salinan, getter di include
  Bent ada/tidak, dan visual in-game (tekstur/warna/alpha/teks per
  lane). Belum ada klaim terbukti di Windows/game.
- Pemetaan multi-geometry adalah asumsi flatten berlabel; model
  uji default 1 geometry tidak membuktikannya.
- Preview teks aproksimasi (font/wrap/vertikal game tidak terbukti);
  tint alpha dan warna mengubah vertex lighting di game (audit
  §5.1) tidak ditiru preview.
- Tekstur preview maks 1024px/sisi (downscale nearest di atas itu);
  keberadaan tekstur di server tidak diverifikasi aplikasi.
- Semantik `SetDynamicObjectMaterial(Text)` khusus streamer tetap
  belum terverifikasi upstream; runtime script membuktikan
  penerimaan server salinan Bent apa adanya.

## Koreksi dari run Windows pertama (bukti `08a1c14`, 28 Des 2026)

Run pertama Bent: kompilasi 4 target lulus, runtime
streamer/streamer-ex `passed-with-getter-readback`, samp/player
observasi; preview gagal hanya pada objek gabungan slot 2 dan 3.
Penyebabnya desain scene uji, bukan bug preview produksi:
`bar_gatebar01` hanya punya 2 material, jadi slot 2/3 memang di
luar daftar dan preview berlabel tidak menerapkannya, sementara
ekspor/runtime tetap sah menulis slot SA-MP 0-3. Perbaikan:
scene preview dipisah dari scene ekspor/runtime
(`materialPreviewSceneObjects`) — objek gabungan memakai slot
0 (tekstur+tint) dan 1 (teks escaping) di dalam daftar material
model, ditambah satu probe slot == jumlah material yang
diasersikan sebagai perilaku berlabel yang diharapkan
(`applied=false`, catatan "di luar daftar material"); slot di
luar daftar selain probe itu tetap kegagalan. Scene
ekspor/runtime/visual tidak berubah (6 objek, gabungan 4 slot).
`test:runtime` naik 153 → 160 dengan cek scene preview untuk
jumlah material 0/1/2/16. Run ulang Windows menunggu Bent.
