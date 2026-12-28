# Perbaikan Grid Tanpa Ujung + Pan Klik Kanan

Saran Bent 2026-12-28 setelah uji recovery berhasil: (1) grid dibuat
tanpa ujung; (2) klik kanan tahan + geser menggeser bangunan, padahal
seharusnya menggeser kamera (pan) — klik kiri rotate sudah benar dan
tetap dipertahankan. Belum di-commit/push; menunggu validasi Windows
Bent. Tanpa dependensi baru, tanpa migrasi, Rust tidak berubah.

## Diagnosis klik kanan (dari kode, jujur)

Klik kanan sebenarnya **sudah** terikat PAN di OrbitControls
(`src/three/studio.ts`, konfigurasi placement P9-5 menyatakan
`RIGHT: THREE.MOUSE.PAN`, dan di luar mode letak itu juga bawaan
OrbitControls). Tidak ada jalur drag objek untuk klik kanan: picking
aplikasi menolak `event.button !== 0` (`onPointerDown`/`onPointerUp`)
dan TransformControls sendiri menolak pointer selain tombol kiri.
Jadi posisi objek di data scene tidak pernah berubah oleh klik kanan.

Yang membuat bangunan **tampak** bergeser ada dua:

1. **Grid lama adalah petak berukuran tetap** (`THREE.GridHelper`,
   default 100×100) yang pusatnya mengikuti target kamera (P9-6 grid
   follow). Saat pan, kamera dan target bergerak, dan petak grid ikut
   berpindah bersama target — grid tampak diam di layar, bangunan
   tampak meluncur di atas grid. Di video Bent tepi petak grid juga
   terlihat jelas, sesuai saran grid tanpa ujung.
2. **`screenSpacePanning` bawaan OrbitControls adalah `true`**, jadi
   pan vertikal menggeser target kamera naik/turun mengikuti layar,
   bukan menyusuri tanah — untuk editor mapping itu terbaca sebagai
   bangunan ikut kegeser naik/turun.

## Yang diubah

- Modul murni baru `src/studio/viewport.ts`: aturan tombol mouse
  (`orbitMouseButtons`), `ORBIT_SCREEN_SPACE_PANNING = false`, layout
  grid tanpa ujung (`endlessGridLayout`), dan faktor fade
  (`gridFadeFactor`). Diuji headless.
- `src/three/studio.ts`:
  - Konfigurasi tombol dinyatakan eksplisit sejak konstruktor: kiri
    rotate, tengah dolly, kanan pan; mode letak kiri mati, kanan
    tetap pan (perilaku P9-5 sama, sekarang dari satu aturan murni).
  - `screenSpacePanning = false`: pan klik kanan menyusuri bidang
    tanah, target Z tidak berubah. `enablePan` eksplisit, context
    menu dicegah di canvas agar pan tidak terganggu.
  - Grid diganti satu bidang shader: garis minor pada kelipatan
    `step`, garis major pada 10×`step`, garis sumbu dunia cyan,
    semuanya dihitung dari **koordinat dunia** sehingga garis
    bergerak bersama dunia saat pan (bukan diam mengikuti kamera),
    dan memudar mengikuti jarak dari target kamera. Satu draw call.
    Grid tidak pernah ikut raycast picking/placement (target raycast
    hanya item scene + bidang matematika z=0; `raycast` grid juga
    dimatikan eksplisit).
  - `gridInfo()` diperluas (`endless`, `extent`, `fadeStart`,
    `fadeEnd`, `fadeCenterGta`) dan `viewportInfo()` baru untuk
    validasi; `environmentInfo()` debug hook menyertakannya.
- Klik kiri rotate, roda zoom, gizmo drag klik kiri pada handle, dan
  klik objek untuk memilih tidak diubah jalurnya.

## Perilaku grid dan batas jujurnya

- Garis selalu pada kelipatan koordinat dunia dari langkah grid yang
  diatur; mengubah langkah langsung dihormati shader.
- Jangkauan fade membesar mengikuti jarak kamera (zoom out terlihat
  lebih jauh), dengan ukuran grid preferensi sebagai jangkauan
  minimum (fadeEnd minimal 2× ukuran grid).
- Toggle grid follow P9-6 tetap berfungsi: follow **on** pusat bidang
  mengikuti target ter-snap langkah; follow **off** pusat bidang
  kembali ke origin. Bedanya dari grid lama: garis terkunci
  koordinat dunia dan fade selalu berpusat di target, bidang membesar
  menutupi lingkaran fade dari origin — jadi follow off tidak lagi
  memotong grid di tepi petak, yang berubah hanya pusat bidangnya.
- **Batas jujur:** ini bidang besar + fade jarak, bukan tak hingga
  secara matematis. fadeEnd dibatasi maksimum 15.000 satuan; di luar
  itu garis hilang sepenuhnya (memudar, bukan terpotong tepi).
  Secara visual dari sudut pandang normal tidak ada ujung petak yang
  terlihat, tetapi klaim "tanpa ujung" adalah klaim visual, bukan
  geometris.

## Angka test (Linux headless, bukan bukti Windows)

- `test:viewport` **28 passed, 0 failed** (tombol normal/letak, pan
  tanah, layout follow on/off, snap pusat, fade zoom/gridSize/batas
  maksimum, input rusak finite, faktor fade).
- Seluruh JS **1.251 passed, 0 failed** (coords 21, pawn 253,
  material 74, phase5 42, hierarchy 154, runtime 170, guard 96,
  material-preview 79, export 5, transform 57, arrange 61, placement
  35, environment 54, pawn-import 55, scene-check 35, remove-building
  32, viewport 28).
- `npm run build` lulus (peringatan chunk >500 kB lama, bukan dari
  perubahan ini).
- Script validasi: `node --check` lulus, `--structural-only` exit 0
  tanpa menulis file, tanpa CDP exit 2 tanpa laporan.
- Rust tidak berubah, cargo tidak dijalankan.

## Belum terbukti

- Bukti WebView2 apa pun: rasa pan klik kanan di tangan Bent,
  tampilan grid tanpa ujung dari sudut pandangnya, dan tidak adanya
  regresi gizmo/klik pilih di aplikasi nyata — semuanya menunggu run
  validasi Windows di bawah + penilaian visual Bent dari screenshot.

## Validasi Windows Bent

Setelah parent push ke main. Backend Rust tidak berubah, jadi restart
aplikasi hanya perlu bila aplikasi yang berjalan masih build lama;
aplikasi harus jalan dengan port 9222 dan scene sekali pakai bersih
(scene Studio terbuka dibersihkan script, scene uji unik dibuat lalu
dihapus, prompt recovery dijawab Nanti, preferensi grid-follow dan
autosave dipulihkan):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout main
git pull
npm run validate:grid-pan
```

Diharapkan LULUS exit 0 (15 cek): drag kanan sungguhan menggeser
target+posisi kamera dengan target Z tetap dan objek persis tidak
berubah, drag kiri memutar azimuth, klik memilih, gizmo drag + undo,
grid endless struktural + screenshot di koordinat jauh
(`validation/grid-pan.png`).

## File snapshot push

`src/studio/viewport.ts`, `src/three/studio.ts`, `src/views/studio.ts`,
`package.json`, `scripts/test-viewport.mjs`,
`scripts/validate-grid-pan.mjs`, `GRID_PAN_FIX_REPORT.md`.
