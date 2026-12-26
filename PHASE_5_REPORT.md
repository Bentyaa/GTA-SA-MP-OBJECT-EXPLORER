# PHASE_5_REPORT.md — Advanced Mapping & Asset Completion

> Status jujur: implementasi Phase 5 **selesai ditulis dan tervalidasi di
> workspace Linux** (unit test Rust, test headless Three.js, build frontend,
> build Rust). Phase 5 **belum boleh disebut selesai penuh** sampai validasi
> Windows di §12 dijalankan terhadap instalasi GTA, WebView2, pawncc, dan
> server SA-MP terisolasi milik Bent, lalu file hasilnya dikirim balik.
>
> Branch lokal: `phase5-completion` (dari `main` = `5eff8b8`). Tidak ada push
> ke GitHub. Tidak ada file yang dihapus, tidak ada dependensi baru di luar
> lockfile, tidak ada migrasi DB baru, aset GTA tidak diubah, dan
> `D:\SERVER_SAMP_CEF` tidak disentuh (script validasi pun menolak path itu).

## Ringkasan per prioritas

| Prioritas | Hasil |
|---|---|
| 1. IDE database | Sudah ada dari commit awal (`ide_catalog.rs`, view `#/ide`, migrasi `0006`, command `ide_discover`/`ide_latest_discovery`/`ide_coverage`). Phase 5 ini memperbaiki resolusi path discovery + menambah `scripts/ide-coverage-report.mjs` dan `IDE_COVERAGE_REPORT.md` (status: belum dijalankan di Windows). |
| 2. COL2/COL3 body parser | Sudah ada dari commit awal. Phase 5 ini: `COLL` v1/`COL4` menjadi model *unsupported* eksplisit (tidak lagi menggagalkan seluruh arsip), fixture test face-group diperbaiki ke urutan nyata (records dulu, count terakhir), dokumentasi format dikoreksi. |
| 3. Collision viewer | Baru: command `collision_payload`, overlay Three.js (solid per-face material, wireframe, shadow, sphere/box, bbox + bounding sphere), panel inspector + toggle di viewer, status unsupported/malformed eksplisit, collision explorer dan decoder view menampilkan statistik/status body nyata. |
| 4. Transform gizmos | `gizmoProbe` diperluas: translate/rotate/scale X/Y/Z, uniform scale, local/world, multi-selection (bentuk lama tetap kompatibel). Script `validate-gizmo.mjs` (mouse CDP nyata, 12 kasus, undo/redo). |
| 5. Performa mapping | `InstancedMesh` untuk duplikat model (ambang 64, hysteresis lepas <32, picking `instanceId`, outline/framing dari AABB, dispose aman). Script `validate-scale.mjs` benchmark 500/1000/2000. |
| 6. Validasi ekspor Pawn | `validate-pawn-compile.mjs`: kompilasi nyata dengan pawncc lokal Bent (4 target, presisi 0/3/6, negative test) + mode `--structural-only` yang jelas-jelas bukan bukti kompilasi. |
| 7. Runtime SA-MP terisolasi | `validate-runtime.mjs`: salinan server di `%TEMP%`, port uji 7911, `announce 0`, `bind 127.0.0.1`, bandingkan `GetObjectPos`/`GetObjectRot`. Menolak `SERVER_SAMP_CEF`. |

Commit lokal (urutan kronologis):

```text
14a6a7e Phase 5: fix IDE discovery path resolution (separators + case)
69265e4 Phase 5 Priority 3: collision_payload command + Three.js collision viewer
e11a56f Phase 5 Priority 4/5: full gizmo probe + InstancedMesh mapping
bcb2dc8 Phase 5: Windows validation scripts (IDE/COL/gizmo/scale/pawn/runtime)
dc27559 Phase 5: headless gizmo/instancing/collision tests + face-group doc fix
9bc5a7c Phase 5: fix CreateDynamicObjectEx arg count in pawn validator (14)
(+ commit laporan ini)
```

## 1. IDE coverage

**Tervalidasi di Linux:** logika discovery/coverage lewat unit test Rust
(`ide_catalog::tests`: 3 test lulus, termasuk fixture instalasi sintetis
dengan `gta.dat` bergaya Windows `DATA\MAPS\a\one.IDE` terhadap file nyata
`data/maps/a/one.ide`). Bug yang ditemukan dan diperbaiki: resolusi referensi
`gta.dat` dulu mengganti `/` menjadi `\` sehingga discovery gagal total di
filesystem case-sensitive; sekarang separator dinormalisasi ke `/` dan ada
fallback jalan komponen case-insensitive. Ini juga membuat discovery lebih
toleran di Windows bila case path di `gta.dat` tidak sama persis dengan disk.

**Menunggu Windows:** angka coverage nyata. `IDE_COVERAGE_REPORT.md` saat ini
berstatus *belum dijalankan* dan tidak memuat angka karangan; angka dari
`PHASE_5_PLAN.md` (54 baris `IDE`, 14.258 definisi, ID 615…18630) dikutip di
sana sebagai fakta rencana, bukan hasil run. Jalankan
`npm run report:ide-coverage` (§12) untuk menimpanya dengan data nyata +
`validation/ide-coverage.json`. Kategori `samp` dan `unreferenced` bersifat
opt-in (`--include-samp`, `--include-unreferenced`) sesuai rencana; tanpa flag
itu yang diimpor adalah kategori `map`/`core`/`gameplay` yang ada di disk.

## 2. Model ID coverage

**Tervalidasi di Linux:** tidak ada fabrikasi Model ID di kode baru.
`collision_payload` melaporkan `modelId` persis dari header COL (untuk `COLL`
v1 dibaca dari offset `0x1E`; itu satu-satunya field header yang dibaca
karena layout header lain belum terverifikasi). Coverage report menghitung
duplikat dan DFF tanpa IDE sebagai *unresolved*, bukan mengarang ID dari nama
file.

**Menunggu Windows:** persentase Model ID ter-resolve terhadap DB nyata Bent
(16.316 entry IMG menurut rencana) hanya bisa keluar dari run
`ide-coverage-report.mjs` setelah impor IDE selesai.

## 3. COL2/COL3 parser validation

**Tervalidasi di Linux:**

- Unit test sintetis parser (sudah ada + ditambah): COL2 spheres/boxes, COL2
  mesh tanpa group, COL3 dengan face group + pad + shadow, malformed
  (terlalu kecil, offset keluar entry, count raksasa, index vertex out of
  range, group count melebihi limit, shadow offset mundur, float non-finite,
  padding invalid, entry terpotong, magic asing).
- Baru: arsip campuran `COL3` + `COLL` + `COL4` — entry unsupported tidak
  menggagalkan arsip, `body_status` eksplisit (`unsupported: COLL v1` /
  `unsupported: COL4`), `body = None`, tidak ada geometri palsu, bbox/bounding
  sphere tidak digambar karena layout header-nya belum terverifikasi.
- Koreksi format penting: blok face group adalah
  `[records × 28 B][count u32]` (count **terakhir**, dibaca di
  `faceStart − 4`), bukan count-first seperti bunyi lama
  `COL_FORMAT_RESEARCH.md`. Fixture test lama yang count-first diperbaiki;
  parser Rust-nya sendiri sudah benar sejak awal. Dokumentasi dikoreksi.
- `collision_payload`: cap `MAX_PAYLOAD_FACES = 120_000` face (mesh + shadow)
  per entry dengan error jelas di atas cap (korpus riset: entry terbesar
  16.788 face, jadi cap tidak akan kena di korpus nyata). Unit test payload:
  geometri + total, malformed/unsupported tanpa geometri, fallback rentang
  material ke surface byte sphere/box, cap menghitung mesh + shadow.
- Baseline jujur: `cargo test` di `main` **tidak ter-compile** di rustc
  workspace ini (`error[E0282]` di `col.rs:798`, `Vec::new()` tanpa anotasi
  tipe di test). Itu bug pre-existing yang diperbaiki di branch ini, bukan
  regresi.

**Menunggu Windows:** validasi korpus nyata — `validate-col.mjs` memanggil
`collision_payload` untuk semua entry `.col` di DB lewat IPC dan
membandingkan total dengan `validation/col-research.json` (8.269 model dari
219 file riset = 216 entry IMG + 3 file legacy `models/coll/*.col`; script
melaporkan subset IMG dan legacy terpisah, tidak mencampur diam-diam).
Target rencana: 0 malformed, total face/vertex/group/shadow/sphere/box sama.

## 4. Collision Viewer validation

**Tervalidasi di Linux (headless, kode asli):** `scripts/test-phase5.mjs`
membundle `src/three/viewer.ts` dengan esbuild dan menjalankan builder overlay
aslinya: model terpilih cocok per nama (case-insensitive, ekstensi diabaikan),
statistik face/sphere/box/shadow, layer solid/wireframe/shadow terbentuk,
konversi koordinat GTA `(x,y,z)` → Three `(x,z,−y)` terverifikasi per-vertex,
toggle opsi berlaku, model unsupported menghasilkan status eksplisit tanpa
geometri dan tanpa bounds, clear membuang semua layer. Sphere/box dibatasi
512 helper per jenis dengan hitungan drawn/truncated dilaporkan di
`collisionInfo()`.

Detail implementasi: solid per-face berwarna deterministik dari byte material
(label UI jujur: warna per indeks material di file; nama material belum
terverifikasi), opacity 0.55, wireframe dari edge unik, shadow overlay
oranye/merah (default mati), bbox + bounding sphere hanya untuk COL2/COL3,
toggle tampil/solid/wireframe/bounds/sembunyikan model/shadow, statistik di
inspector, dispose geometri/material saat ganti model. Pilihan model:
cocok nama → model supported pertama → model pertama.

**Menunggu Windows:** screenshot WebView2 + rasa toggle di aplikasi nyata.
Ambil screenshot viewer dengan collision menyala (mis. model bistro) dan kirim
balik; belum ada screenshot collision dari run ini.

## 5. Transform gizmo validation

**Tervalidasi di Linux (headless, kode asli):** `gizmoProbe` bentuk baru
`{mode, axis, pixels?, angleDeg?}` diuji di `test-phase5.mjs`: translate
X/Y/Z (press di shaft handle, drag tepat sepanjang sumbu layar), bentuk lama
`gizmoProbe("x", 45)` tetap bekerja, rotate X/Y/Z (press di ring, drag
tangensial 35°), scale X/Y/Z (press di handle, drag menjauh, selalu local
space sesuai TransformControls), uniform scale (press di tengah), dan local
space dengan rotasi GTA `rz=90` (handle local X mengikuti sumbu terotasi,
bukan world X). Pemetaan sumbu: Three X = GTA X, Three Y = GTA Z,
Three Z = −GTA Y.

**Menunggu Windows:** `validate-gizmo.mjs` menggerakkan mouse CDP nyata di
`#/studio`: 12 kasus (translate/rotate/scale × X/Y/Z, uniform, local space,
multi-select 2 objek) dengan asersi semantik per sumbu GTA, undo mengembalikan
transform persis, redo menerapkan lagi, menulis
`validation/gizmo-validation.json` + `.png`. Perhatian: script membersihkan
scene yang sedang terbuka (scene tersimpan tidak dihapus).

## 6. Pawn compiler validation

**Tervalidasi di Linux:**

- `node scripts/test-pawn.mjs`: **39 passed, 0 failed** (regresi exporter).
- Mode `--structural-only` dijalankan di salinan `/tmp`: 8 file fixture,
  0 kegagalan setelah perbaikan bug yang ditemukan run ini — validator dulu
  mengharapkan `CreateDynamicObjectEx` 13 argumen, padahal exporter
  (`src/studio/pawn.ts`, sesuai signature streamer.inc) mengeluarkan **14**
  (modelid + 6 koordinat/rotasi + streamdistance + drawdistance + 4 array +
  priority). Diperbaiki ke 14. Jumlah argumen target lain diverifikasi manual
  terhadap exporter: `CreateObject` 8, `CreatePlayerObject` 9,
  `CreateDynamicObject` 12 (14 dengan area/priority).
- Tanpa pawncc, script keluar dengan kode 2 dan pesan prasyarat jelas —
  bukan sukses palsu.

**Menunggu Windows:** kompilasi nyata `validate-pawn-compile.mjs` dengan
`D:\Projects\GM_MAPPING\pawno\pawncc.exe` + `a_samp.inc`/`streamer.inc`:
ekspor asli dari aplikasi (4 target presisi 3, streamer/samp juga presisi
0/6, komentar grup, peringatan skala, objek ter-skip), dibungkus gamemode
minimal, negative test (argumen kurang harus gagal compile), hasil di
`validation/pawn-compile.json` + `validation/pawn/*.pwn`. Asumsi yang perlu
dibuktikan di sana: pawncc menerima flag menempel `-i<dir>` dan `-o<file.amx>`.

## 7. Mapping runtime compatibility

**Tervalidasi di Linux:** hanya jalur gagal-aman — di Linux script keluar
kode 2 ("hanya Windows"), dan `--server-dir 'D:\SERVER_SAMP_CEF\server'`
ditolak kode 2 sebelum cek platform. Tidak ada server yang dijalankan dari
sini.

**Menunggu Windows:** `validate-runtime.mjs` menyalin selektif `*.exe`/`*.dll`/
`pawno/` ke `%TEMP%\gtoe-runtime-<pid>`, `server.cfg` port 7911,
`announce 0`, `query 0`, `maxplayers 1`, `bind 127.0.0.1`, password rcon acak
lokal; objek dari ekspor `samp` aplikasi bila CDP tersedia (≥6 objek termasuk
rotasi negatif/desimal/>180) atau fixture 7 objek berlabel jelas;
`OnGameModeInit` membuat objek lalu mencetak `GetObjectPos`/`GetObjectRot`/
`IsValidObject`; perbandingan toleransi 1e-3, rotasi modulo 360; hanya proses
anaknya sendiri yang dimatikan; folder temp dihapus saat sukses. Batasan yang
harus diingat: ini membuktikan penerimaan/penyimpanan objek di sisi server,
**bukan** rendering visual in-game.

## 8. Performance benchmarks

**Tervalidasi di Linux (headless, kode asli):** jalur InstancedMesh diuji di
`test-phase5.mjs` dengan 70 duplikat: aktivasi di atas ambang 64, 1
InstancedMesh per primitif, matriks slot = matriks item × matriks lokal
primitif (transform akurat), `pickAt` me-resolve `instanceId` ke id item,
item tersembunyi zero-scaled dan tidak ter-pick, pelepasan di bawah
hysteresis 32 mengembalikan clone per-instance. Template dengan material
array tetap per-instance (InstancedMesh tidak bisa membawa material
array/group dengan benar). `InstancedMesh.dispose()` hanya membuang buffer
instance; geometri/material/tekstur template tetap milik template.

**Menunggu Windows:** angka FPS/draw call/triangle/heap/working set/save-reopen
500/1000/2000 objek dari `validate-scale.mjs` di GPU Bent
(`validation/scale-validation.json` + screenshot). Script mengasertakan draw
call <200 untuk ≥1000 objek duplikat dan selalu melaporkan angka mentah.
Catatan jujur: script saat ini mencatat `pickingTested: false` (picking
instanced baru teruji headless, belum lewat mouse CDP), dan rendering DOM
hierarchy 2000 baris belum dioptimasi — benchmark akan menunjukkan apakah itu
jadi bottleneck. Belum ada angka benchmark dari run Linux ini; tidak dikarang.

## 9. RAM measurements

**Belum terukur.** Tidak ada pengukuran RAM aplikasi dari workspace Linux
(binary Linux 207 MB debug bukan representasi WebView2 Windows).
`validate-scale.mjs` mengambil working set proses Windows via PowerShell
`Get-Process` (default proses `gta-sa-mp-object-explorer`; bila tidak
ditemukan dicatat `null` + alasan, benchmark tidak digagalkan) dan JS heap
dari CDP. Angka RAM resmi menunggu run Windows itu.

## 10. Screenshots

Tidak ada screenshot baru dari run Linux ini (tidak ada WebView2/GPU di sini);
screenshot lama di `validation/` adalah milik phase sebelumnya dan tidak
diklaim sebagai bukti Phase 5. Screenshot yang akan dihasilkan script Windows:
`validation/gizmo-validation.png`, `validation/scale-2000.png` (atau jumlah
terbesar). Screenshot collision viewer masih manual — ambil dari aplikasi
dengan overlay collision menyala.

## 11. Remaining limitations

1. **Semua validasi Windows belum jalan**: korpus IDE/COL nyata, mouse gizmo
   WebView2, benchmark GPU + RAM, kompilasi pawncc, runtime SA-MP terisolasi,
   screenshot collision. Phase 5 belum selesai penuh sampai bukti itu kembali.
2. `COLL` v1 dan `COL4`: hanya nama (+ model ID untuk COLL) yang dibaca;
   body dan header geometry tidak didecode karena layout belum terverifikasi
   terhadap korpus. Statusnya eksplisit unsupported, bukan ditebak.
3. Warna collision per indeks byte material; nama material GTA belum
   diverifikasi, label UI menyatakan itu apa adanya.
4. Sphere/box helper dibatasi 512 per jenis per model (truncation dilaporkan).
5. Payload collision dibatasi 120.000 face per entry (error jelas, tidak
   truncate diam-diam).
6. Primitif sphere/box tetap terlihat selama root collision menyala, walau
   toggle solid/wireframe mati — keputusan saat ini: primitif adalah geometri
   collision itu sendiri.
7. Hierarchy DOM 2000 baris belum divirtualisasi; `syncVisuals()` mengiterasi
   semua item (rebuild instanced di-batch per microtask, jadi bukan O(n²)
   rebuild, tapi loop-nya sendiri linear).
8. Race template async: bila template selesai load setelah banyak item
   ditambah, jalur attach memeriksa ambang/status instanced; perlu dibuktikan
   di benchmark Windows 2000 objek.
9. Asumsi flag pawncc `-i<dir>`/`-o<file>` dan nama proses untuk working set
   perlu dibuktikan di Windows; keduanya gagal dengan pesan jelas bila salah.
10. 26 test Rust berstatus *ignored* (probe yang butuh aset GTA asli) — tidak
    dijalankan di sini dan tidak dihitung sebagai lulus.
11. Binary yang ter-build di sini adalah Linux debug; build Windows MSVC +
    WebView2 belum pernah dijalankan untuk branch ini.

## Hasil test: baseline vs akhir

Baseline diambil sebelum mengubah kode (frontend) dan dari worktree `main`
(Rust, setelah toolchain tersedia). Lingkungan Linux: Node 24.22.1,
npm 10.9.4, rustc/cargo 1.101.0 (`RUSTUP_TOOLCHAIN=stable-x86_64-unknown-linux-gnu`,
`CARGO_BUILD_JOBS=2`; `rust-toolchain.toml` tidak diubah), dependensi Tauri
Linux via apt (webkit2gtk-4.1, gtk+-3.0, libsoup-3.0, librsvg2,
libayatana-appindicator3, patchelf). `npm ci` dari lockfile: 25 package.
Tidak ada dependensi baru.

| Perintah | Baseline (`main`) | Akhir (`phase5-completion`) |
|---|---|---|
| `npm run build` | lulus (JS ±837 kB, gzip ±217 kB) | lulus (JS 854,27 kB, gzip 222,34 kB; CSS 34,79 kB) |
| `node scripts/test-coords.mjs` | 21 passed, 0 failed | 21 passed, 0 failed |
| `node scripts/test-pawn.mjs` | 39 passed, 0 failed | 39 passed, 0 failed |
| `node scripts/test-phase5.mjs` | — (baru) | **41 passed, 0 failed** |
| `cargo check` | lulus | lulus |
| `cargo test` | **gagal compile** `E0282` di `col.rs:798` (pre-existing) | **84 passed, 0 failed, 26 ignored** |
| `cargo build` | tidak dijalankan di baseline | lulus (binary Linux debug 207 MB) |
| 6 script validasi `--help` | — (baru) | semua exit 0 |
| 6 script tanpa prasyarat Windows | — (baru) | semua exit 2, pesan jelas, tidak ada laporan palsu |
| `validate-pawn-compile --structural-only` (di `/tmp`) | — | 8 file, 0 kegagalan (setelah fix argumen Ex) |

Peringatan yang masih ada: chunk Vite >500 kB (bukan kegagalan) dan satu
`unused import: Ordering` di `src/assets/tests_glb.rs` (pre-existing, di test).

## 12. Langkah validasi Windows untuk Bent

Urutan aman yang disarankan. Script hanya membaca aset GTA; yang mengubah
state adalah impor IDE ke DB aplikasi dan scene studio yang sedang terbuka
(script gizmo/scale membersihkan scene aktif — simpan dulu pekerjaanmu).
Jangan arahkan script apa pun ke `D:\SERVER_SAMP_CEF`.

1. Ambil kode: unzip `GTA-SA-MP-OBJECT-EXPLORER-phase5.zip` ke folder baru
   (atau `git apply` patch-nya di clone-mu, lalu checkout branch hasil apply).
   Jalankan `npm ci`.
2. Jalankan aplikasi dengan CDP WebView2:
   ```powershell
   $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
   npm run tauri dev
   ```
   Pastikan DB sudah ter-scan `gta3.img` (entry `.col`/`.dff` ada).
3. IDE coverage (impor map/core/gameplay):
   `npm run report:ide-coverage`
   Bila ingin sekalian SA-MP: `node scripts/ide-coverage-report.mjs --include-samp`
4. Korpus COL: `npm run validate:col`
5. Gizmo mouse: `npm run validate:gizmo` (scene aktif dibersihkan di akhir).
6. Benchmark: `npm run validate:scale` (500/1000/2000; scene uji dibuat dan
   dihapus sendiri oleh script).
7. Kompilasi Pawn nyata: `npm run validate:pawn-compile`
   (default pawncc `D:\Projects\GM_MAPPING\pawno\pawncc.exe`; ganti dengan
   `--pawncc <path>` / env `PAWNCC` bila perlu).
8. Runtime terisolasi: `npm run validate:runtime`
   (default sumber `D:\Projects\GM_MAPPING`; server hanya jalan dari salinan
   `%TEMP%`, port 7911).
9. Screenshot manual collision viewer dengan overlay menyala.

File yang dikirim balik untuk menutup Phase 5:

- `IDE_COVERAGE_REPORT.md` (hasil run) + `validation/ide-coverage.json`
- `validation/col-validation.json`
- `validation/gizmo-validation.json` + `validation/gizmo-validation.png`
- `validation/scale-validation.json` + `validation/scale-2000.png`
- `validation/pawn-compile.json` (+ `validation/pawn/*.pwn` bila ada gagal)
- `validation/runtime-validation.json`
- screenshot collision viewer manual
- output terminal + exit code untuk script mana pun yang gagal

Exit code script: `0` lulus, `1` validasi gagal, `2` prasyarat/usage tidak
terpenuhi. Tidak ada script yang menulis laporan sukses bila prasyaratnya
tidak ada.
