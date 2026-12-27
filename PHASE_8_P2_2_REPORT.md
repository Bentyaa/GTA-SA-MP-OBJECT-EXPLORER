# PHASE_8_P2_2_REPORT.md — Validasi material multi-geometry

## Kesimpulan jujur

Provenance konverter **eksak** per geometry dan indeks material-list,
dibuktikan fixture DFF multi-geometry sintetis yang strukturnya sah.
Pemetaan preview **flatten** (geometry, lalu material-list) terkunci
test di kedua sisi. Yang **belum terbukti** adalah penomoran
`materialindex` game lintas geometry: dokumentasi resmi SA-MP hanya
menyatakan slot 0–15 tanpa aturan lintas atomic, dan satu
reimplementasi pihak ketiga (San Andreas Online) mengklaim slot N
diterapkan ke material N di **setiap** atomic — klaim yang bertentangan
dengan flatten dan tidak bisa diputuskan dari repo ini. Label
inspector kini menyebut kedua kemungkinan itu sebagai belum terbukti.
Keputusan akhirnya dari screenshot in-game Bent dengan model
multi-geometry yang sama.

## Bukti fixture (Linux)

Fixture baru di `tests_p7_4.rs`: geometry 0 = [alphatex, betatex],
geometry 1 = [gamatex, alphatex, gamatex], dua frame/atomic.

- Nama tekstur sama di dua geometry tetap dua material GLB terpisah.
- Duplikat di dalam geometry 1 dedup dengan indeks [0, 2] tercatat.
- Provenance persis: (0,[0],alpha), (0,[1],beta), (1,[0,2],gama),
  (1,[1],alpha); dua mesh dengan `dffGeometry` 0 dan 1.
- Slot flatten terkunci: 0 alpha/g0, 1 beta/g0, 2 gama/g1,
  3 alpha/g1, 4 gama/g1 lagi — dicerminkan persis di
  `test-material-preview` (79 lulus, 0 gagal).
- Build lulus. `npm run test:rust-linux`: 166 lulus, 0 gagal, 26 ignored
  (linking stub Tauri, dinyatakan apa adanya).

## Validasi Windows satu perintah

Aplikasi berjalan dengan port 9222, scene sekali pakai (script
membersihkan scene terbuka tanpa menyimpan):

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase8
git pull
npm run validate:multi-geometry
```

Script memilih model multi-geometry nyata pertama dari indeks
(template dimuat sampai `geometryCount > 1`, batas `--max-tries`),
menerapkan warna berbeda per slot flatten, screenshot preview,
membandingkan status dengan provenance hitung ulang, dan memeriksa
baris material ekspor streamer. Hasil:
`validation\multi-geometry-validation.json` +
`validation\multi-geometry-preview.png`. Exit 0/1/2 jujur; tanpa
model multi-geometry dalam batas coba, exit 2 tanpa laporan sukses.

## Bukti in-game penentu

Script mencetak model terpilih dan perintah lane visualnya:

```powershell
npm run validate:material -- --prepare-visual --entry <entry terpilih> --model-id <modelId terpilih>
```

Connect ke 127.0.0.1:7912, bandingkan warna per slot di game dengan
screenshot preview Studio. Cocok berarti flatten benar; warna slot
yang sama muncul di kedua geometry berarti penomoran per-atomic yang
benar dan pemetaan preview harus diperbaiki sebelum label asumsi
dicabut.

Koreksi run Windows pertama: script berhenti senyap setelah peringatan scene karena permintaan explorer_models kekurangan field wajib query dan tidak ada timeout/log progres. Diperbaiki: query disertakan, log per halaman pencarian, timeout berlabel 30-120 detik per panggilan CDP, dan exit code dikembalikan eksplisit.
