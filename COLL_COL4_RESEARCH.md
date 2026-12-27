# COLL_COL4_RESEARCH.md — Riset COLL v1 & COL4 (Phase 6, P6-7)

> **Status: parser COLL v1 terimplementasi dari layout terdokumentasi,
> klaim dukungan menunggu validasi korpus Windows Bent.** Semua konstanta/
> offset COLL v1 di dokumen ini berasal dari dokumentasi format publik dan
> **belum terverifikasi lokal** sampai script
> `scripts/validate-coll-col4.mjs` dijalankan terhadap instalasi asli Bent
> dan seluruh populasi COLL lulus tiling exact. COL4 tetap
> `unsupported: COL4` — tidak ada sampel sejauh ini.
>
> Keputusan Bent (27 Desember 2026): parser COLL v1 tetap dibuat, dengan
> syarat validasi korpus di atas sebelum dukungan dinyatakan terbukti.

## 1. Populasi yang diketahui (data repo, bukan tebakan)

Sumber: `COL_FORMAT_RESEARCH.md` + `validation/col-research.json`
(8.269 entry dari `models/gta3.img` + `models/coll/*.col` instalasi Bent,
di-scan Phase 4):

| Magic | Entry | Keterangan |
|---|---|---|
| `COLL` (v1) | 14 | Semua legacy di `models/coll/*.col`, bukan objek map |
| `COL2` | 762 | Body terbukti korpus (Phase 5, Windows) |
| `COL3` | 7.493 | Body terbukti korpus (Phase 5, Windows) |
| `COL4` | **0** | Belum pernah terlihat di arsip yang ter-scan sejauh itu |

14 entry COLL v1 tersebut: 8 ped (`cop`, `playert`, `mwat`, `fbi`, `army`,
`medic`, `fireman`, `male01`), 1 kendaraan (`airtrain`), dan 5
senjata/proyektil (`molotov`, `grenade`, `TearGas`, `missile`, `satchel`).

Yang **belum** terbukti: apakah COL4 (atau COLL tambahan) muncul di arsip
lain hasil discovery P6-1 (`gta_int.img`, `cutscene.img`, `player.img`,
`carrec.img`, `script.img`). Pencarian itu bagian dari script validasi
P6-7; sebelum script itu dijalankan di Windows, pernyataan yang jujur
adalah "COL4: 0 dari 8.269 entry ter-scan (gta3.img + models/coll),
pencarian multi-IMG masih perlu".

Sampel COLL asli hanya ada di PC Bent; workspace ini tidak punya aset GTA
asli dan tidak mengunduh sampel/aset apa pun.

## 2. Sumber layout COLL v1

Dokumentasi format publik, diakses 27 Desember 2026:

1. GTA Wiki, "Collision File" — https://thegta.wiki/wiki/collision-file/
2. GTAMods Wiki, "Collision File" (revisi lama, `oldid=11178`) —
   https://gtamods.com/mediawiki/index.php?title=Collision_File&oldid=11178&printable=yes

Kedua halaman sepakat soal seluruh layout v1 di bawah (keduanya tampak
satu garis keturunan dokumentasi, jadi ini **satu** sumber efektif, bukan
dua bukti independen). Dokumentasi yang sama untuk COL2/COL3 sudah
terbukti byte-for-byte di korpus Bent (8.255/8.255 tiling exact,
`COL_FORMAT_RESEARCH.md`), yang menaikkan kepercayaan pada tabel v1-nya
tetapi **tidak** menggantikan pembuktian lokal v1.

## 3. Layout COLL v1 yang diimplementasikan

Semua field multi-byte little-endian. Kolom "Status lokal" berlaku untuk
setiap baris: **belum terverifikasi lokal** sampai korpus Bent membuktikan
tiling exact seluruh populasi (lihat §5).

### 3.1 Header (72 byte, berakhir 0x48)

| Offset | Ukuran | Tipe | Field | Sumber | Status lokal |
|---|---|---|---|---|---|
| 0x00 | 4 | char[4] | FourCC `COLL` | [1][2] + korpus repo (14 entry dikenali) | Magic terbukti ada di korpus; isi entry belum |
| 0x04 | 4 | u32 | Ukuran payload (entry − 8) | [1][2]; pola sama terbukti di 8.269 entry semua versi | Walk container terbukti; body belum |
| 0x08 | 22 | char[22] | Nama model (NUL-padded) | [1][2]; nama 14 entry terbaca benar di riset Phase 4 | Nama terbukti; sisanya belum |
| 0x1E | 2 | u16 | Model ID header ("game model index, if not valid name is used" [2]) | [1][2] | **Belum terverifikasi lokal** — dibaca apa adanya, tidak dikarang; relasi tetap nama-dulu (P6-3) sehingga ID yang salah/tidak valid tercatat sebagai selisih, bukan dipakai diam-diam |
| 0x20 | 4 | f32 | Bounding sphere radius | [1][2] `TBounds` v1: `radius, center, min, max` (urutan berbeda dari COL2/COL3!) | Belum terverifikasi lokal |
| 0x24 | 12 | f32[3] | Bounding sphere center | [1][2] | Belum terverifikasi lokal |
| 0x30 | 12 | f32[3] | Bounding box min | [1][2] | Belum terverifikasi lokal |
| 0x3C | 12 | f32[3] | Bounding box max | [1][2] | Belum terverifikasi lokal |
| **0x48** | | | **Akhir header COLL v1** (tidak ada counts/flags/offset seperti COL2/COL3) | [1][2] | Belum terverifikasi lokal |

### 3.2 Body (sekuensial, tanpa offset)

Body v1 tidak punya tabel offset: section berurutan, masing-masing
diawali count `u32`. Urutan dan ukuran record dari [1][2], semuanya
**belum terverifikasi lokal**:

| Urutan | Count | Record | Layout record |
|---|---|---|---|
| 1. Spheres | u32 | 20 B | `radius f32`, `center f32[3]`, `surface TSurface` (4×u8: material, flag, brightness, light) — urutan radius-dulu berbeda dari COL2/COL3 |
| 2. Unknown | u32 | — | "number of unk. data (0)" [1][2]; diduga lines yang tak pernah dipakai. Ukuran record tidak terdokumentasi → count ≠ 0 diperlakukan malformed, tidak ditebak |
| 3. Boxes | u32 | 28 B | `min f32[3]`, `max f32[3]`, `surface TSurface` (sama seperti COL2/COL3) |
| 4. Vertices | u32 | 12 B | `f32[3]` mentah (bukan fixed-point i16/128 seperti COL2/COL3) |
| 5. Faces | u32 | 16 B | `a, b, c u32`, `surface TSurface`; material = `surface[0]`, light = `surface[3]` dipetakan ke bentuk face payload yang ada |

Tidak ada face groups dan tidak ada shadow mesh di v1 [1][2]. Tidak ada
flags field; `flags` payload dilaporkan 0 apa adanya.

### 3.3 Aturan parser (sama ketatnya dengan COL2/COL3)

- **Tiling exact wajib:** walk sekuensial harus berakhir tepat di akhir
  entry; semua region terhitung (5 count + array-nya). Sisa byte atau
  count yang melewati akhir entry = `malformed: …`, geometri tidak
  digambar. (Lebih ketat dari COL2/COL3 yang menoleransi trailing bytes
  sebagai warning; untuk v1 yang belum terbukti, trailing bytes adalah
  sinyal layout salah, jadi ditolak sampai korpus membuktikan lain.)
- Entry malformed dilaporkan per model (`body_status = "malformed: …"`,
  `body = None`), tidak membatalkan arsip dan tidak ditebak.
- Batas memori/count sama dengan COL2/COL3 (`MAX_SPHERES`, `MAX_BOXES`,
  `MAX_VERTICES`, `MAX_FACES`, `MAX_ENTRY_BYTES`).
- Sphere: center/radius finite, radius ≥ 0, flag surface ≤ 1 (aturan
  TSurface yang sama seperti korpus COL2/COL3). Box: finite, min ≤ max.
  Vertex: finite; di luar bbox header dihitung sebagai warning (bukan
  malformed), sama seperti COL2/COL3. Face: indeks < jumlah vertex dan
  ≤ 65.535 (payload face yang ada memakai u16; indeks lebih besar
  ditolak malformed, tidak dipotong).
- Header terpotong (< 0x48) atau bounding value non-finite = malformed,
  bukan error arsip, selama size field memungkinkan entry dilewati.
- Indeks header (`col_models`): COLL kini `header-indexed` seperti
  COL2/COL3 (header ter-walk, body belum tentu valid), sehingga relasi
  nama-dulu P6-3 memperlakukannya sebagai kandidat supported. Baris
  indeks lama berstatus `unsupported: COLL v1` di DB Bent berubah hanya
  setelah scan ulang/backfill + relink — tidak ada migrasi diam-diam.

## 4. COL4

- Populasi: **0 entry** dari 8.269 ter-scan; pencarian di seluruh arsip
  ter-discovery P6-1 masih perlu (script validasi P6-7).
- Dokumentasi [1] menyebut COL4 sebagai format versi 4 yang direncanakan
  lalu dibatalkan: header seperti COL3 ditambah satu `u32` tak dikenal di
  akhir header, sisa loader-nya ada di engine SA tetapi tidak bisa dimuat
  lewat cara konvensional. Itu keterangan dokumentasi, bukan sampel.
- Keputusan: **COL4 tetap `unsupported: COL4`** secara jujur. Tidak ada
  parser tebakan. Bila scan multi-IMG menemukan entry COL4 asli, itu
  temuan baru yang dilaporkan apa adanya (script menghitungnya per
  arsip) dan riset dibuka lagi dengan sampel nyata; bila tidak ditemukan,
  hasil akhirnya "tidak ada sampel di instalasi ini, tetap unsupported" —
  hasil yang sah menurut rencana P6-7.

## 5. Keputusan parser & syarat klaim dukungan

Parser COLL v1 layak ditulis sekarang (keputusan Bent 27 Des 2026)
karena: populasinya diketahui persis (14 entry legacy), layoutnya
terdokumentasi lengkap dan konsisten dengan bagian COL2/COL3 yang sudah
terbukti, dan bentuk geometrinya (sphere/box/vertex/face) sama dengan
payload collision yang ada.

Klaim "COLL v1 didukung" **belum** boleh dinyatakan sampai:

1. `scripts/validate-coll-col4.mjs` dijalankan di Windows terhadap
   instalasi asli Bent (default `D:\GTA\GTA SAMP ORI`, `--gta-dir` untuk
   override), dan
2. seluruh populasi COLL dari `models/coll/*.col` lulus tiling exact
   dengan laporan per entry (sphere/box/vertex/face counts), dan
3. pencarian COL4 di 6 arsip ter-discovery P6-1 selesai dengan total per
   arsip tercatat (0 pun hasil yang sah, asal ter-scan sungguhan).

Test fixture sintetis di repo (berlabel sintetis, dibangun dari layout
§3) membuktikan parser mengikuti layout terdokumentasi dan menolak yang
malformed; test itu **bukan** bukti korpus.
