<div align="center">

<img src="src-tauri/icons/128x128.png" alt="GTA SA-MP Object Explorer" width="96" height="96" />

# GTA SA-MP Object Explorer

**Aplikasi desktop lokal untuk menjelajahi aset GTA San Andreas, memeriksa model 3D dan collision,
membuat scene mapping, dan mengekspor kode Pawn untuk SA-MP / open.mp.**

![Status](https://img.shields.io/badge/status-Phase%205%20complete-2ea44f)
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
> Phase 1–5 sudah selesai; Phase 5 telah divalidasi di Windows dan di-merge ke `main`.
> Phase 6 saat ini masih tahap perencanaan — lihat [Roadmap](#roadmap).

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
  (Model ID, nama DFF, nama TXD, kategori).
- Model ID duplikat ditandai sebagai duplikat, bukan ditimpa diam-diam.
- Relasi DFF/TXD/COL di-resolve terhadap hasil pemindaian IMG terakhir; DFF tanpa pasangan IDE
  tidak pernah diberi Model ID karangan.

### DFF/TXD Decoder

- Parser DFF (RenderWare Clump): frame, geometry, material, referensi tekstur, vertex, normal,
  UV, dan indeks triangle.
- Decoder TXD untuk raster DXT1, DXT3, DXT5, A8R8G8B8, dan X8R8G8B8; format lain dilaporkan
  sebagai *unsupported*, bukan menghasilkan tekstur palsu.
- Parser body COL2/COL3 (vertex, face, face group, shadow face, sphere, box). `COLL` v1 dan
  `COL4` dilaporkan eksplisit sebagai *unsupported*.

### GLB Conversion Pipeline

- Mengonversi DFF + TXD menjadi GLB (glTF 2.0 binary) dengan tekstur PNG tertanam.
- Konversi koordinat terdokumentasi: GTA Z-up → glTF Y-up, UV dibalik vertikal, skala 1:1.
- Hasil konversi di-cache (SQLite + file `.glb` lokal) agar model yang sama tidak dikonversi ulang.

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
  draw call tetap rendah pada scene besar.

### Pawn Code Exporter

- Target ekspor: `CreateObject` (SA-MP / open.mp), `CreatePlayerObject`,
  `CreateDynamicObject`, dan `CreateDynamicObjectEx` (streamer).
- Presisi desimal dapat dipilih; skala hanya untuk preview karena Pawn tidak memiliki parameter
  skala objek, dan exporter memberi peringatan bila skala bukan 1.

---

## Project Status

| Phase | Nama | Status |
|---|---|---|
| Phase 1 | Foundation | ✅ Complete |
| Phase 2 | Asset Engine | ✅ Complete |
| Phase 2 | Advanced Decoder | ✅ Complete |
| Phase 3 | Interactive 3D Object Explorer | ✅ Complete |
| Phase 4 | Mapping Studio | ✅ Complete |
| Phase 5 | Advanced Mapping & Asset Completion | ✅ Complete — Windows validated |
| Phase 6 | Asset Intelligence & Mapping Compatibility | 📝 Planning |

Angka validasi Phase 5 dapat dilihat di [Validation Results](#validation-results), dan rincian
lengkapnya di [`PHASE_5_REPORT.md`](PHASE_5_REPORT.md).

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
```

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
    DB --> COL["COL Parser<br/>COL2 / COL3"]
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
- **Migrasi:** forward-only dan idempoten, dilacak lewat `PRAGMA user_version`; migrasi lama
  tidak pernah diubah, skema baru selalu aditif.
- **Isi utama:**
  - katalog aset: sumber impor, riwayat pemindaian, entry IMG, definisi IDE, dan relasi model;
  - cache konversi GLB dan thumbnail tekstur;
  - favorit dan preset Pawn;
  - scene Mapping Studio beserta objeknya;
  - hasil discovery dan coverage katalog IDE.
- **Tanpa data contoh:** tidak ada seeder; database terisi hanya dari aset yang pengguna impor
  sendiri.

---

## Validation Results

Hasil berikut berasal dari validasi Phase 5 di Windows dengan aset GTA nyata
(lihat [`PHASE_5_REPORT.md`](PHASE_5_REPORT.md) untuk rincian dan metode):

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
  posisi/rotasi yang dimaksud; test itu **bukan** bukti rendering visual in-game.

---

## Known Limitations

Batasan berikut diketahui dan dicatat apa adanya, bukan disembunyikan:

- **287 DFF** belum ter-resolve ke definisi IDE.
- **1.974 DFF interior** dan **2.025 TXD interior** tidak ditemukan di arsip yang sudah dipindai
  (polanya file interior seperti `int_*` dan `gen_int*`).
- **86 Model ID duplikat** pada definisi IDE.
- Link COL pada definisi IDE masih **0**; collision saat ini di-resolve lewat pemindaian arsip
  berdasarkan nama/Model ID.
- **`COLL` v1 dan `COL4` belum didukung** — dilaporkan eksplisit sebagai *unsupported*, tanpa
  geometri karangan.
- Hierarchy Mapping Studio pada **2.000 objek belum divirtualisasi** (DOM 2.000 baris).
- Warna overlay collision mengikuti indeks byte material di file; nama material GTA-nya belum
  terverifikasi.
- Helper sphere/box collision dibatasi 512 per jenis per model, dengan jumlah yang terpotong
  dilaporkan di UI.

---

## Roadmap

**Phase 6 — Asset Intelligence & Mapping Compatibility** saat ini masih tahap **perencanaan**
dan belum diimplementasikan. Fokus rencananya: discovery aset yang hilang, resolver konflik
Model ID, relasi aset yang dapat ditelusuri ke sumbernya, audit kompatibilitas ekspor Pawn,
validasi in-game terisolasi, virtualisasi hierarchy, dan riset format `COLL`/`COL4` sebelum ada
klaim dukungan.

Dokumen perencanaannya:

- [`PHASE_6_PLAN.md`](PHASE_6_PLAN.md) — rencana implementasi Phase 6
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
| [`PHASE_6_PLAN.md`](PHASE_6_PLAN.md) | Rencana Phase 6 (perencanaan) |
| [`PHASE_6_GAP_ANALYSIS.md`](PHASE_6_GAP_ANALYSIS.md) | Analisis celah untuk Phase 6 (perencanaan) |
| [`PHASE_6_VALIDATION_PLAN.md`](PHASE_6_VALIDATION_PLAN.md) | Rencana validasi Phase 6 (perencanaan) |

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
