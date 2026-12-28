<div align="center">

<img src="src-tauri/icons/128x128.png" alt="GTA SA-MP Object Explorer" width="96" height="96" />

# GTA SA-MP Object Explorer

**Aplikasi desktop lokal untuk menjelajahi aset GTA San Andreas, memeriksa model 3D dan collision,
membuat scene mapping, dan mengekspor kode Pawn untuk SA-MP / open.mp.**

![Status](https://img.shields.io/badge/status-Phase%208%20complete%2C%20merge%20pending-green)
![Version](https://img.shields.io/badge/version-0.1.0-blue)
![Rust](https://img.shields.io/badge/Rust-stable-orange)
![Tauri](https://img.shields.io/badge/Tauri-2-24c8db)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6)
![Three.js](https://img.shields.io/badge/Three.js-0.188-black)
![SQLite](https://img.shields.io/badge/SQLite-local-003b57)
![Platform](https://img.shields.io/badge/platform-Windows%20%2F%20WebView2-0078d4)

</div>

---

## Daftar Isi

- [Overview](#overview)
- [Features](#features)
- [Project Status](#project-status)
- [Technology Stack](#technology-stack)
- [Requirements](#requirements)
- [Installation](#installation)
- [Running the Application](#running-the-application)
- [Architecture](#architecture)
- [Asset Processing Pipeline](#asset-processing-pipeline)
- [Database](#database)
- [Validation Results](#validation-results)
- [Known Limitations](#known-limitations)
- [Roadmap](#roadmap)
- [Documentation](#documentation)
- [Safety & Privacy](#safety--privacy)

---

## Overview

GTA SA-MP Object Explorer adalah aplikasi desktop **lokal dan offline** untuk mapper dan developer
server SA-MP / open.mp. Aplikasi membaca aset GTA San Andreas milik pengguna sendiri secara
*read-only*, mengindeksnya ke database SQLite lokal, lalu menyediakan alat untuk:

- mencari objek berdasarkan Model ID atau nama;
- menampilkan model 3D beserta teksturnya di viewport interaktif;
- memeriksa geometri collision (COL) sebuah model;
- menyusun scene mapping dengan transform gizmo;
- menghasilkan kode Pawn siap pakai dari scene yang dibuat.

Tidak ada aset GTA yang disertakan di repository ini, dan aplikasi tidak mengunduh apa pun saat
runtime. Semua data hasil pemindaian tersimpan lokal di mesin pengguna.

> [!NOTE]
> Phase 1–8 sudah selesai, divalidasi di Windows, dan di-merge ke `main`
> (merge Phase 8: `5be9593`). Phase 9 Mapping Studio Advanced selesai di
> branch `phase9` dan merge-nya ke `main` menyusul: lock + pencarian
> hierarchy, transform multi-edit, arrangement, grup lanjutan, placement,
> bookmark/autosave, import Pawn, dan validasi scene semuanya tervalidasi
> Windows; open.mp dan COL4 tetap menunggu prasyarat — lihat
> [Roadmap](#roadmap) dan [Known Limitations](#known-limitations).

---

## Features

### Asset Importer & IMG Scanner

- Memindai direktori arsip `.img` (format `VER2`) secara streaming per blok, tanpa memuat seluruh
  arsip ke memori dan tanpa mengekstrak isinya.
- Memvalidasi batas setiap entry, mendeteksi nama duplikat dan slot kosong, dan mencatat semua
  peringatan ke log impor.
- Arsip dibuka *read-only*; file GTA asli tidak pernah diubah.

### IDE Database & Model Resolver

- Mengimpor file `.ide` dari instalasi GTA dan membangun katalog definisi model
  (Model ID, nama DFF, nama TXD, kategori), termasuk discovery arsip IMG tambahan
  (misalnya `gta_int.img`) dari `gta.dat` dan `models/*.img`.
- Model ID duplikat ditandai sebagai duplikat, bukan ditimpa diam-diam; yang kalah
  tetap tersimpan dengan provenance-nya. Resolver deterministik yang sama dipakai di
  semua jalur baca (explorer, viewer, Studio, exporter, GLB, collision): kategori IDE,
  kelengkapan relasi, urutan discovery, lalu file/baris; untuk COL, nama model yang
  cocok persis menang atas header ID (header ID COL terbukti bergeser sistematis).
- Relasi DFF/TXD/COL di-resolve terhadap hasil pemindaian IMG terakhir; DFF tanpa pasangan IDE
  tidak pernah diberi Model ID karangan.
- Coverage yang basi dilacak **per kategori IDE** (map/core/gameplay/samp/unreferenced/
  unknown): batch re-impor sebagian tidak membersihkan kategori yang belum diimpor
  ulang seluruhnya, dan report discovery menghitung hanya kategori yang dipilih.

### DFF/TXD Decoder

- Parser DFF (RenderWare Clump): frame, geometry, material, referensi tekstur, vertex, normal,
  UV, dan indeks triangle.
- Decoder TXD untuk raster DXT1, DXT3, DXT5, A8R8G8B8, dan X8R8G8B8; format lain dilaporkan
  sebagai *unsupported*, bukan menghasilkan tekstur palsu.
- Parser body COL2/COL3 dan `COLL` v1 (vertex, face, face group, shadow face, sphere, box).
  `COL4` dilaporkan eksplisit sebagai *unsupported* karena belum ada sampel nyata.
- Isi arsip COL diindeks per model dengan status jujur tiga keadaan — **body-valid**,
  **header-saja** (header terbaca, body belum/tidak terdecode), dan **malformed** — dan
  angka link COL dilaporkan sebagai pasangan (body-valid, header-saja), bukan satu
  angka yang mencampur keduanya. Satu header korup menjadi model malformed per-model,
  tidak menggagalkan seluruh arsip.

### GLB Conversion Pipeline

- Mengonversi DFF + TXD menjadi GLB (glTF 2.0 binary) dengan tekstur PNG tertanam.
- Konversi koordinat terdokumentasi: GTA Z-up → glTF Y-up, UV dibalik vertikal, skala 1:1.
- Hasil konversi di-cache (SQLite + file `.glb` lokal) agar model yang sama tidak dikonversi ulang.
  Cache mengikuti **resolver winner**: kunci memuat identitas arsip sumber dan hash isi
  DFF/TXD, nama file `<entry>.<hash>.glb` tidak saling menimpa untuk nama yang bentrok
  antar-arsip, dan cache lama yang bukan winner dilaporkan basi, bukan disajikan.
  Jalur baca TXD (termasuk fallback pencarian berdasarkan isi) juga hanya membaca
  salinan winner.

### 3D Object Explorer

- Viewport Three.js dengan orbit control, preset kamera, grid, axes, dan bounding box helper.
- Mode tampilan Textured, Solid, Wireframe, Material Preview, dan Bounding Box.
- Inspector menampilkan data nyata model: Model ID, nama, file DFF/TXD, jumlah vertex/triangle/
  material/tekstur, dimensi, dan status konversi. Nilai yang tidak ada ditampilkan sebagai
  "Unknown".

### Texture Browser

- Daftar raster TXD dengan thumbnail, resolusi, format D3D, dan status alpha.
- Model IDE dapat dipilih langsung untuk melihat tekstur yang terkait.

### Collision Explorer

- Overlay collision Three.js: solid per-face material, wireframe, shadow, sphere/box, bounding
  box, dan bounding sphere.
- Status *unsupported* atau *malformed* ditampilkan eksplisit tanpa geometri karangan.

### Mapping Studio

- Editor scene 3D: tambah objek dari library, atur posisi/rotasi/skala, grouping, duplikasi,
  simpan dan buka kembali scene dari database lokal.
- Transform gizmo penuh: translate, rotate, dan scale per sumbu, uniform scale, ruang
  world/local, dan multi-selection.
- Undo/redo berbasis command untuk setiap perubahan scene.
- Rendering duplikat model memakai `InstancedMesh` (aktif di atas ambang 64 instance) sehingga
  draw call tetap rendah pada scene besar; hierarchy scene divirtualisasi (5.000 objek:
  render 248,8 → 1,0 ms, DOM 40.001 → 154 elemen pada validasi Windows Phase 6).
- **Material per slot objek** (slot 0–15): tekstur dari TXD model lain, warna ARGB,
  slot alpha/warna-saja, dan material-text (teks, ukuran material, font, warna
  font/latar, alignment; batas 2048 karakter/byte dan fontSize 255 ditolak tercatat,
  tidak terpotong diam-diam). Editor slot ada di inspector, material ikut tersimpan
  di scene, duplikasi, dan undo/redo; scene lama tanpa material tetap termuat.
- **Alat editor lanjutan (Phase 9)**: lock objek/grup, pencarian hierarchy,
  inspector multi-select + nudge + reset + uniform scale, align/distribute/
  mirror/array, rename/collapse/drag grup, click-to-place dengan ghost
  preview dan replace model, bookmark kamera + jump-to-coordinate + grid
  mengikuti kamera, autosave draft dengan recovery, import script Pawn
  menjadi scene, dan pemeriksaan scene sebelum ekspor.
- **Preview material di viewport Studio**: tekstur pengganti (exact-match dari TXD
  winner resolver), tint warna/alpha, dan teks canvas langsung terlihat, dengan
  status per slot di inspector. Preview adalah aproksimasi — batasnya dinyatakan di
  [Known Limitations](#known-limitations).

### Pawn Code Exporter

- Target ekspor: `CreateObject` (SA-MP / open.mp), `CreatePlayerObject`,
  `CreateDynamicObject`, dan `CreateDynamicObjectEx` (streamer).
- Objek bermaterial menangkap handle (`new obj_<n> = Create…(…);`) diikuti
  `SetObjectMaterial` / `SetPlayerObjectMaterial` / `SetDynamicObjectMaterial` dan
  varian `…MaterialText` per slot, dengan urutan parameter yang benar per target
  (termasuk urutan dynamic yang berbeda). Objek tanpa material menghasilkan output
  yang sama seperti sebelum fitur material.
- Presisi desimal dapat dipilih; skala hanya untuk preview karena Pawn tidak memiliki parameter
  skala objek, dan exporter memberi peringatan bila skala bukan 1. Target player di
  Studio menulis `playerid` sebagai literal sesuai field ekspor.
- **Perlindungan overwrite (Phase 8 P0-1):** ekspor `.pwn` dan
  `resolver-report.json` ke nama yang sudah ada memunculkan dialog
  **Timpa / Simpan dengan nama baru / Batal**; file lama tidak diubah sebelum
  konfirmasi eksplisit, dan Batal tidak mengubah apa pun.

---

## Project Status

| Phase | Nama | Status |
|---|---|---|
| Phase 1 | Foundation | ✅ Complete |
| Phase 2 | Asset Engine | ✅ Complete |
| Phase 2 | Advanced Decoder | ✅ Complete |
| Phase 3 | Interactive 3D Object Explorer | ✅ Complete |
| Phase 4 | Mapping Studio | ✅ Complete |
| Phase 5 | Advanced Mapping & Asset Completion | ✅ Complete — Windows validated, merged |
| Phase 6 | Asset Intelligence & Mapping Compatibility | ✅ Complete — Windows validated, merged |
| Phase 7 | Index Correctness, Material & Guards | ✅ Complete — Windows validated, merged ke `main` (`978a847`); P7-5 open.mp tetap belum terbukti |
| Phase 8 | Post-Phase 7 Audit & Development | ✅ Complete — Windows validated, merged ke `main` (`5be9593`); open.mp dan COL4 menunggu prasyarat |
| Phase 9 | Mapping Studio Advanced | ✅ Complete di branch `phase9`, merge ke `main` menyusul — P9-1…P9-6, P9-8, P9-9 Windows validated (P9-7 dilewati keputusan Bent) |

Angka validasi dapat dilihat di [Validation Results](#validation-results), dan rincian
lengkapnya di [`PHASE_5_REPORT.md`](PHASE_5_REPORT.md),
[`PHASE_6_REPORT.md`](PHASE_6_REPORT.md),
[`PHASE_7_REPORT.md`](PHASE_7_REPORT.md), dan
[`PHASE_8_REPORT.md`](PHASE_8_REPORT.md), dan
[`PHASE_9_REPORT.md`](PHASE_9_REPORT.md). Rencana Phase 9 ada di
[`PHASE_9_PLAN.md`](PHASE_9_PLAN.md).

---

## Technology Stack

| Komponen | Teknologi | Keterangan |
|---|---|---|
| Backend | Rust (stable, edition 2021) | Parser aset, database, command IPC |
| Desktop shell | Tauri 2 | Window native + WebView2 di Windows |
| Frontend | TypeScript 5.7 + Vite 6 | Vanilla DOM, tanpa framework UI |
| Rendering 3D | Three.js 0.188 | Viewer, collision overlay, Mapping Studio |
| Database | SQLite (bundled via `rusqlite`) | Lokal, WAL mode, migrasi forward-only |
| Format model | GLB / glTF 2.0 | Hasil konversi DFF + TXD untuk viewer |

---

## Requirements

Untuk menjalankan aplikasi dari source di Windows:

| Kebutuhan | Versi / Catatan |
|---|---|
| Windows | Dengan WebView2 Runtime (umumnya sudah ada di Windows 11) |
| Node.js | 20 atau lebih baru, beserta npm |
| Rust | `stable`, target `x86_64-pc-windows-msvc` — dipin per-proyek lewat [`rust-toolchain.toml`](rust-toolchain.toml) |
| MSVC Build Tools | 2022 |
| GTA San Andreas | Instalasi milik pengguna sendiri, dibaca *read-only* sebagai sumber aset |

---

## Installation

Clone repository dan instal dependency frontend:

```powershell
git clone https://github.com/Bentyaa/GTA-SA-MP-OBJECT-EXPLORER.git
cd GTA-SA-MP-OBJECT-EXPLORER
npm ci
```

`npm ci` menginstal dependency persis sesuai `package-lock.json`. Dependency Rust diunduh oleh
Cargo saat build pertama.

---

## Running the Application

Build frontend saja (type-check + bundle ke `dist/`):

```powershell
npm run build
```

Jalankan aplikasi penuh dalam mode development (Vite dev server + shell Tauri):

```powershell
npm run tauri dev
```

Build bundle rilis:

```powershell
npm run tauri build
```

Backend saja, tanpa shell Tauri:

```powershell
cd src-tauri
cargo check
cargo test
```

Test frontend yang tersedia:

```powershell
npm run test:coords
npm run test:pawn
npm run test:phase5
npm run test:material
npm run test:material-preview
npm run test:hierarchy
npm run test:runtime
npm run test:guard
npm run test:export
npm run test:export-folder
```

Script validasi Windows (aset asli, pawncc, server terisolasi) antara lain
`npm run validate:p7-1` (pasangan COL, winner nama bentrok, stale batch subset),
`npm run validate:material` (preview Studio, kompilasi material/material-text
keempat target, runtime terisolasi, lane visual), dan
`npm run validate:export-overwrite` (dialog overwrite P0-1 digerakkan lewat CDP
dan diasersikan dari file nyata di disk), dan `npm run validate:export-folder`
(folder ekspor pilihan P10-13: guard, timpa, byte identik vs default).

> [!TIP]
> Menjalankan `npm run dev` di browser biasa hanya menampilkan UI dengan banner
> "Backend lokal tidak tersedia". Fitur aset membutuhkan shell Tauri.

---

## Architecture

```text
GTA-SA-MP-OBJECT-EXPLORER/
├── src/                        # Frontend TypeScript (Vite)
│   ├── main.ts                 # Shell aplikasi dan routing
│   ├── lib/                    # Wrapper IPC, tipe data, koordinat, format
│   ├── views/                  # Dashboard, Explorer, Studio, Texture, Collision, dll.
│   ├── three/                  # Viewer Three.js dan renderer Mapping Studio
│   ├── studio/                 # Model scene, history undo/redo, exporter Pawn
│   ├── ui/                     # Komponen DOM dan shell
│   └── styles/                 # Tema visual
├── src-tauri/                  # Backend Rust + konfigurasi Tauri
│   ├── src/
│   │   ├── assets/             # Parser IMG/IDE/DFF/TXD/COL, konverter GLB, resolver
│   │   ├── db/                 # Koneksi SQLite dan migrasi
│   │   ├── commands.rs         # Command IPC frontend ↔ backend
│   │   ├── ide_catalog.rs      # Discovery dan coverage katalog IDE
│   │   └── scenes.rs           # Penyimpanan scene Mapping Studio
│   ├── migrations/             # Migrasi SQLite berurutan (0001, 0002, ...)
│   ├── icons/                  # Ikon aplikasi
│   ├── Cargo.toml
│   └── tauri.conf.json
├── scripts/                    # Script test dan validasi Windows
├── validation/                 # Bukti validasi: laporan JSON dan screenshot
├── index.html
├── package.json
└── rust-toolchain.toml
```

Frontend dan backend berkomunikasi lewat command IPC Tauri. GLB dikirim ke frontend sebagai
`ArrayBuffer` biner, bukan lewat HTTP atau `file://`.

---

## Asset Processing Pipeline

```mermaid
flowchart LR
    IMG["Arsip GTA<br/>.img"] --> SCAN["IMG Scanner"]
    IDE["File .ide"] --> PARSER["IDE Parser"]
    SCAN --> DB[("SQLite<br/>Asset Database")]
    PARSER --> DB
    DB --> DEC["DFF/TXD Decoder"]
    DEC --> GLB["GLB Converter"]
    GLB --> VIEW["3D Viewer"]
    DB --> COL["COL Parser<br/>COLL / COL2 / COL3"]
    COL --> COLEX["Collision Explorer"]
    VIEW --> STUDIO["Mapping Studio"]
    STUDIO --> PAWN["Pawn Exporter"]
```

Alur utamanya: arsip IMG dipindai dan file IDE diimpor ke database lokal, model yang dipilih
di-decode dari DFF/TXD lalu dikonversi ke GLB untuk ditampilkan. Jalur collision berjalan
terpisah dari database yang sama, dan scene dari Mapping Studio diekspor menjadi kode Pawn.

---

## Database

- **Engine:** SQLite lokal (bundled), mode WAL.
- **Lokasi:** `%APPDATA%\com.databyte.gtasamp.objectexplorer\objects.sqlite3`.
- **Migrasi:** forward-only dan idempoten, dilacak lewat `PRAGMA user_version`; SQL migrasi lama
  tidak pernah diubah (satu pengecualian komentar-saja di 0008 pada P10-13, tanpa checksum
  yang bisa mismatch), skema baru selalu aditif.
- **Isi utama:**
  - katalog aset: sumber impor, riwayat pemindaian, entry IMG, definisi IDE, dan relasi model
    beserta tier resolusi dan provenance-nya;
  - indeks isi COL per model (status body-valid/header-saja/malformed) dan status entry COL;
  - cache konversi GLB berkunci winner dan thumbnail tekstur;
  - favorit dan preset Pawn;
  - scene Mapping Studio beserta objek dan slot materialnya (tekstur/warna/teks);
  - hasil discovery, coverage katalog IDE, dan penanda stale per kategori.
- **Tanpa data contoh:** tidak ada seeder; database terisi hanya dari aset yang pengguna impor
  sendiri.

---

## Validation Results

Hasil berikut berasal dari validasi di Windows dengan aset GTA nyata; angka sintetis/
headless Linux di laporan per item tidak dihitung sebagai bukti aset nyata (lihat
[`PHASE_5_REPORT.md`](PHASE_5_REPORT.md), [`PHASE_6_REPORT.md`](PHASE_6_REPORT.md),
[`PHASE_7_REPORT.md`](PHASE_7_REPORT.md), dan
[`PHASE_8_REPORT.md`](PHASE_8_REPORT.md) untuk rincian dan metode).

Phase 6–9 (keadaan terbaru yang terbukti):

| Area | Hasil |
|---|---|
| Discovery multi-IMG (P6-1) | DFF missing **1.974 → 73**, TXD missing **2.025 → 129**; sisa 202 tidak ada di arsip ter-scan maupun file lepas, dicatat apa adanya |
| Link COL (P6-2/P6-3) | **0 → 10.662 / 14.706** definisi (hitungan header), konflik nama-vs-ID 1.303 → 0, 86 duplikat terbukti baris identik `default.ide` terimpor dua kali |
| Korektnes indeks (P7-1) | Link COL **body-valid 10.742 / 16.161** definisi pada keadaan database saat validasi itu (penyebut berubah karena IDE opt-in ikut terimpor, jadi tidak dibandingkan langsung dengan 14.706); header-saja dan malformed dilaporkan terpisah. Enam nama bentrok antar-arsip terbukti membaca bytes winner; batch IDE subset terbukti tidak membersihkan stale kategori lain |
| COLL / COL4 (P6-7) | `COLL` v1 **30 / 36** entry tiling exact, 6 known-corrupt `peds.col`, 0 malformed lain; `COL4` **0 entry di 6/6 arsip** ter-scan |
| Hierarchy 5.000 objek (P6-5) | Render **248,8 → 1,0 ms**, DOM **40.001 → 154** elemen |
| Ekspor + material (P6-4, P7-2/P7-3) | 12 ekspor Phase 6 dan ekspor material + material-text **keempat target** (samp/player/streamer/streamer-ex) terkompilasi pawncc SA-MP asli, 0 error |
| Runtime material (P7-4) | Server terisolasi: streamer/streamer-ex lulus dengan **baca-balik getter material**; samp/player observasi tanpa getter (lihat Known Limitations). Lane visual material in-game dinyatakan **cocok** |
| In-game terisolasi (P6-6) | samp/streamer/streamer-ex passed, player observed tanpa client, `fixture: false`; visual manual terstruktur cocok |
| Overwrite ekspor (Phase 8 P0-1) | Dialog Timpa / nama baru / Batal terbukti di Windows dari file nyata di disk: **12 cek, 0 gagal**, exit 0 |
| Backend Rust (Phase 8 P1-1) | `cargo test --lib` di Windows: **165 passed, 0 failed, 26 ignored**; jalur Linux dengan stub yang dibangun ulang juga lulus |
| Benchmark (Phase 8 P1-3) | Windows exit 0; 5.000 objek hierarchy **2,0 ms**, DOM **154**, draw calls **13**, **28 fps** |
| Material multi-geometry (Phase 8 P2-2) | `a51_radar_scan.dff` (2 geometry, 3 material): preview flatten lulus dan lane visual in-game dinyatakan **cocok**; bukan klaim universal semua model |
| Mapping Studio Advanced (Phase 9) | Delapan item (P9-1…P9-6, P9-8, P9-9) lulus script validasi Windows exit 0; JS headless **1.191 passed**, Rust Windows **172 passed**; round-trip import Pawn identik. P9-7 dilewati |

Phase 5 (basis awal, tetap berlaku sebagai riwayat pengukuran):

| Area | Hasil |
|---|---|
| IDE database | 60 file ditemukan, 57 diimpor, **14.706 definisi**, **14.620 Model ID unik**, coverage **97,79%** |
| Collision (COL) | **8.255 / 8.255** model supported, 0 malformed, 0 unsupported |
| Transform gizmo | **12 / 12** kasus lulus (mouse nyata di WebView2, termasuk undo/redo) |
| Skala scene | 500 / 1.000 / 2.000 objek → **101 / 70 / 50 FPS**, draw call tetap 13 |
| Ekspor Pawn | **8 file** ekspor berhasil dikompilasi dengan pawncc nyata, 0 error |
| Runtime SA-MP terisolasi | 7 objek, `fixture: false` (ekspor asli aplikasi), 0 failure |

Catatan kejujuran pengukuran:

- Working set terukur 36,6 MB adalah **proses utama aplikasi saja**; proses anak WebView2 tidak
  ikut terukur, jadi RAM total aplikasi lebih besar dari angka tersebut.
- Runtime test membuktikan server terisolasi **menerima dan menyimpan objek** hasil ekspor pada
  posisi/rotasi yang dimaksud; bukti rendering visual in-game datang dari lane visual
  manual terstruktur (Phase 6 dan material Phase 7), bukan dari runtime test itu sendiri.
- Angka link COL berubah mengikuti keadaan database (IDE mana saja yang terimpor);
  yang dibandingkan antar-run adalah pasangan body-valid/header-saja beserta
  penyebutnya, bukan satu angka lepas.

---

## Known Limitations

Batasan berikut diketahui dan dicatat apa adanya, bukan disembunyikan:

- **open.mp belum terbukti**: kompilasi dengan qawno dan runtime open.mp belum pernah
  dijalankan (perkakasnya belum tersedia); statusnya *prerequisite-missing*, bukan
  lulus. Target ekspor `CreateObject` yang sama dipakai untuk SA-MP/open.mp, tetapi
  itu bukan bukti open.mp.
- **`COL4` belum didukung** — nol sampel di 6/6 arsip ter-scan, jadi tidak ada parser
  tanpa sampel nyata; dilaporkan eksplisit sebagai *unsupported*/header-saja, tanpa
  geometri karangan.
- **6 entry `COLL` known-corrupt di `peds.col`** adalah korupsi asli file game:
  tetap malformed tanpa geometri, tidak diperbaiki diam-diam.
- **73 DFF dan 129 TXD** tidak ditemukan di arsip yang sudah dipindai maupun file
  lepas; **86 duplikat Model ID** terbukti baris identik `default.ide` yang terimpor
  dua kali dan tetap disimpan apa adanya, tidak dihapus.
- **Preview material adalah aproksimasi**, bukan janji tampilan game:
  slot di luar daftar material model **tidak terpetakan** — preview tidak mengubah
  apa pun untuk slot itu dan memberi labelnya (ekspor tetap menulis slot apa adanya);
  material-text dirender sebagai **canvas** (font/wrap bisa berbeda dari game);
  pemetaan slot flatten model **multi-geometry** terbukti cocok pada kasus
  `a51_radar_scan.dff`, tetapi belum dibuktikan untuk semua model;
  dua slot yang berbagi material hasil dedup menampilkan slot tertinggi berlabel
  konflik; tekstur preview dibatasi 1024px per sisi.
- **Target player Studio menulis `playerid` literal** sesuai field ekspor, bukan
  variabel `playerid` (generator satu objek di viewer memang memakai variabel).
- **Material samp/player baru observasi runtime**: include yang diperiksa tidak
  menyediakan getter material untuk target itu, jadi baca-balik nilai material hanya
  terbukti untuk streamer/streamer-ex; samp/player dibuktikan lewat kompilasi,
  penerimaan server terisolasi, dan lane visual, bukan getter.
- Keberadaan tekstur material di server tidak diverifikasi aplikasi; katalog TXD
  bergantung indeks lokal, model sumber yang belum terimpor hanya bisa diisi manual.
- Warna overlay collision mengikuti indeks byte material di file; nama material GTA-nya belum
  terverifikasi.
- Helper sphere/box collision dibatasi 512 per jenis per model, dengan jumlah yang terpotong
  dilaporkan di UI.

---

## Roadmap

**Phase 7** sudah di-merge ke `main` (`978a847`): korektnes indeks (P7-1),
material tekstur+warna (P7-2), material-text (P7-3), preview material di
viewport (P7-4), dan pagar/validasi/dokumentasi (P7-6), semuanya tervalidasi
di Windows. P7-5 open.mp tetap belum terbukti dan dilanjutkan sebagai item
Phase 8 yang bersyarat perkakas.

**Phase 8** selesai dan ter-merge ke `main` (`5be9593`) berdasarkan
[`PHASE_8_AUDIT_REPORT.md`](PHASE_8_AUDIT_REPORT.md) dan
[`PHASE_8_IMPLEMENTATION_PLAN.md`](PHASE_8_IMPLEMENTATION_PLAN.md).
Item yang disetujui selesai:

- **P0-1 — perlindungan overwrite ekspor** dengan dialog konfirmasi.
- **P1-2 — README** selaras status Phase 7/8.
- **P1-1 — verifikasi pengujian Rust** yang dapat diulang.
- **P1-3 — benchmark Windows pasca-merge.**
- **P2-2 — validasi material multi-geometry** dengan model asli.

**Phase 9** Mapping Studio Advanced selesai di branch `phase9`,
merge ke `main` menyusul, berdasarkan
[`PHASE_9_PLAN.md`](PHASE_9_PLAN.md) dan
[`PHASE_9_REPORT.md`](PHASE_9_REPORT.md): lock + pencarian hierarchy,
transform multi-edit, arrangement, grup lanjutan, placement,
bookmark/autosave/recovery, import Pawn, dan validasi scene —
semuanya tervalidasi Windows. P9-7 thumbnail/koleksi dilewati atas
keputusan Bent.

Berikutnya bersyarat: **open.mp** dan **COL4** menunggu
prasyarat perkakas qawno/include/server open.mp dan sampel COL4 nyata.
Tanpa itu statusnya tetap belum terbukti / *unsupported*, dinyatakan apa
adanya.

Ditunda: folder tujuan ekspor pilihan pengguna (P3-1), code-splitting
(P3-2), dan keputusan terbuka lama yang ditinjau satu per satu (P3-3).
Yang sengaja tidak dikerjakan tanpa data baru: parser `COL4` tanpa sampel,
IPL/placement import, TXD parent penuh, skinned mesh, packaging/auto-update.

Dokumen perencanaannya:

- [`PHASE_8_REPORT.md`](PHASE_8_REPORT.md) — laporan hasil Phase 8
- [`PHASE_8_IMPLEMENTATION_PLAN.md`](PHASE_8_IMPLEMENTATION_PLAN.md) — rencana dan status akhir P0–P3 Phase 8
- [`PHASE_9_PLAN.md`](PHASE_9_PLAN.md) — rencana dan status akhir Phase 9
- [`PHASE_9_REPORT.md`](PHASE_9_REPORT.md) — laporan hasil dan validasi Windows Phase 9
- [`PHASE_8_AUDIT_REPORT.md`](PHASE_8_AUDIT_REPORT.md) — audit pasca-merge Phase 7
- [`PHASE_7_PLAN.md`](PHASE_7_PLAN.md) — rencana dan status per item Phase 7 (selesai)
- [`PHASE_6_PLAN.md`](PHASE_6_PLAN.md) — rencana implementasi Phase 6 (selesai)
- [`PHASE_6_GAP_ANALYSIS.md`](PHASE_6_GAP_ANALYSIS.md) — analisis celah dari kondisi Phase 5
- [`PHASE_6_VALIDATION_PLAN.md`](PHASE_6_VALIDATION_PLAN.md) — rencana validasi Phase 6

---

## Documentation

| Dokumen | Isi |
|---|---|
| [`DEVELOPMENT_PLAN.md`](DEVELOPMENT_PLAN.md) | Rencana pengembangan keseluruhan dan batasan proyek |
| [`ASSET_ENGINE_PLAN.md`](ASSET_ENGINE_PLAN.md) | Desain asset engine: format IMG/IDE/DFF/TXD/COL |
| [`PHASE_3_PLAN.md`](PHASE_3_PLAN.md) | Rencana Phase 3 — Interactive 3D Object Explorer |
| [`PHASE_4_PLAN.md`](PHASE_4_PLAN.md) | Rencana Phase 4 — Mapping Studio |
| [`PHASE_4_REPORT.md`](PHASE_4_REPORT.md) | Laporan hasil Phase 4 |
| [`PHASE_5_PLAN.md`](PHASE_5_PLAN.md) | Rencana Phase 5 — Advanced Mapping & Asset Completion |
| [`PHASE_5_REPORT.md`](PHASE_5_REPORT.md) | Laporan hasil dan validasi Windows Phase 5 |
| [`COL_FORMAT_RESEARCH.md`](COL_FORMAT_RESEARCH.md) | Riset format collision COL2/COL3 |
| [`IDE_COVERAGE_REPORT.md`](IDE_COVERAGE_REPORT.md) | Laporan coverage katalog IDE dari run nyata |
| [`PHASE_6_PLAN.md`](PHASE_6_PLAN.md) | Rencana Phase 6 |
| [`PHASE_6_GAP_ANALYSIS.md`](PHASE_6_GAP_ANALYSIS.md) | Analisis celah untuk Phase 6 |
| [`PHASE_6_VALIDATION_PLAN.md`](PHASE_6_VALIDATION_PLAN.md) | Rencana validasi Phase 6 |
| [`PHASE_6_REPORT.md`](PHASE_6_REPORT.md) | Laporan hasil dan validasi Windows Phase 6 |
| [`PHASE_7_PLAN.md`](PHASE_7_PLAN.md) | Rencana dan status per item Phase 7 |
| [`PHASE_7_P7_1A_1D_REPORT.md`](PHASE_7_P7_1A_1D_REPORT.md) | P7-1a/1d — status COL body-valid/header-saja/malformed, ketahanan parse arsip |
| [`PHASE_7_P7_1B_REPORT.md`](PHASE_7_P7_1B_REPORT.md) | P7-1b — TXD dan cache GLB mengikuti resolver winner |
| [`PHASE_7_P7_1C_REPORT.md`](PHASE_7_P7_1C_REPORT.md) | P7-1c — coverage stale dan report per kategori |
| [`PHASE_7_P7_2_REPORT.md`](PHASE_7_P7_2_REPORT.md) | P7-2 — material tekstur + warna |
| [`PHASE_7_P7_3_REPORT.md`](PHASE_7_P7_3_REPORT.md) | P7-3 — material-text |
| [`PHASE_7_P7_4_REPORT.md`](PHASE_7_P7_4_REPORT.md) | P7-4 — preview material di viewport + validasi material |
| [`PHASE_7_P7_6_REPORT.md`](PHASE_7_P7_6_REPORT.md) | P7-6 — pagar, validasi, dan dokumentasi |
| [`PHASE_7_REPORT.md`](PHASE_7_REPORT.md) | Laporan hasil dan validasi Windows Phase 7 |
| [`PHASE_8_AUDIT_REPORT.md`](PHASE_8_AUDIT_REPORT.md) | Audit pasca-merge Phase 7 |
| [`PHASE_8_IMPLEMENTATION_PLAN.md`](PHASE_8_IMPLEMENTATION_PLAN.md) | Rencana dan status akhir implementasi Phase 8 (P0–P3) |
| [`PHASE_8_P0_1_REPORT.md`](PHASE_8_P0_1_REPORT.md) | P0-1 — perlindungan overwrite ekspor + validasi Windows |
| [`PHASE_8_P1_1_REPORT.md`](PHASE_8_P1_1_REPORT.md) | P1-1 — verifikasi backend Rust berulang |
| [`PHASE_8_P1_3_REPORT.md`](PHASE_8_P1_3_REPORT.md) | P1-3 — benchmark Windows pasca-merge |
| [`PHASE_8_P2_2_REPORT.md`](PHASE_8_P2_2_REPORT.md) | P2-2 — validasi material multi-geometry |
| [`PHASE_8_REPORT.md`](PHASE_8_REPORT.md) | Laporan hasil Phase 8 |
| [`PHASE_9_PLAN.md`](PHASE_9_PLAN.md) | Rencana dan status akhir Phase 9 |
| [`PHASE_9_REPORT.md`](PHASE_9_REPORT.md) | Laporan hasil dan validasi Windows Phase 9 |

---

## Safety & Privacy

- **Offline penuh:** tidak ada CDN, API eksternal, font, atau ikon dari internet saat runtime;
  Three.js di-bundle lokal oleh Vite.
- **Aset read-only:** arsip dan file GTA pengguna hanya dibaca, tidak pernah diubah, diekstrak,
  atau diunggah ke mana pun.
- **Database lokal:** seluruh indeks aset, cache, dan scene tersimpan di mesin pengguna.
- **CSP ketat:** `default-src 'self'` dengan koneksi hanya ke IPC Tauri lokal.
- **Capability minimal:** shell Tauri hanya memakai `core:default` untuk window utama, tanpa
  plugin filesystem/shell/network.
- Input pengguna dirender sebagai text node, dan query SQL dinamis melewati whitelist serta
  parameter binding.

---

<div align="center">

GTA SA-MP Object Explorer — alat lokal untuk mapper SA-MP / open.mp.
Grand Theft Auto adalah merek dagang pemiliknya; proyek ini tidak berafiliasi dengan Rockstar Games.

</div>
