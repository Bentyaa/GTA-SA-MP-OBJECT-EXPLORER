# IN_GAME_VALIDATION_PROTOCOL.md — Protokol visual manual P6-6

> Protokol bukti visual in-game untuk ekspor Pawn (Phase 6 P6-6,
> 27 Desember 2026). Bukti visual **hanya** screenshot + catatan Bent
> mengikuti protokol ini. Otomasi server-side
> (`scripts/validate-runtime.mjs`) membuktikan objek diterima server
> salinan dan nilai tersimpan cocok — itu **bukan** bukti objek tampil
> di game. Tidak ada automasi client GTA; script hanya menyiapkan
> server salinan terisolasi, Bent yang connect dan menilai.
>
> Label bukti yang dipakai laporan proyek:
> **server-side otomatis** (script, salinan `%TEMP%`) ·
> **visual manual terstruktur** (dokumen ini) ·
> **belum teruji** (dinyatakan apa adanya, tidak diklaim).

## 1. Prasyarat

- Windows, aplikasi Tauri branch ini berjalan dengan
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`
  (untuk ekspor nyata via CDP; tanpa CDP script memakai fixture
  berlabel — hasil visualnya tetap dicatat sebagai fixture, bukan
  ekspor aplikasi).
- Entry DFF scene uji tersedia di database aplikasi. Default mode
  visual: `bar_gatebar01.dff`, Model ID 966 — terbukti ada di database
  Bent (screenshot Phase 5, collision ter-decode dari `barriers.col`)
  dan jauh lebih terlihat untuk orientasi/tekstur/collision daripada
  `flowera` yang sangat kecil. Ganti dengan
  `--entry <nama.dff> --model-id <id>` bila perlu dan catat pilihan
  itu di catatan hasil. Model harus yang memang ada di IDE Bent —
  jangan mengarang Model ID.
- Folder server sumber (default `D:\Projects\GM_MAPPING`) berisi
  `samp-server.exe` + `pawno\`. Plugin streamer
  (`plugins\streamer.dll` + `pawno\include\streamer.inc`) hanya bila
  lane streamer ikut diuji; bila tidak ada, lane itu ditandai
  prerequisite-missing di manifest dan checklist-nya dilewati dengan
  catatan, bukan dianggap lulus.
- Client SA-MP Bent sendiri. Script tidak mengubah konfigurasi
  Windows/client; menambahkan `127.0.0.1:7911` ke Favorites client
  adalah langkah manual Bent dan bisa dihapus sesudahnya.
- **PERINGATAN:** mode CDP membersihkan scene Studio yang terbuka
  (tidak disimpan). Pakai scene sekali pakai.

Pagar yang selalu berlaku: server hanya dari salinan
`%TEMP%\gtoe-runtime-visual-<pid>`, bind `127.0.0.1`, `announce 0`,
port uji 7911, penolakan path `SERVER_SAMP_CEF` untuk semua flag path,
aset sumber hanya dibaca/disalin, cleanup sendiri sesudah berhenti.
Server produksi tidak disentuh.

## 2. Persiapan scene uji

```
npm run validate:runtime -- --prepare-visual
```

Opsi yang relevan: `--entry`, `--model-id`, `--server-dir`,
`--streamer-plugin`, `--streamer-include`, `--port`, `--keep-temp`.
Script mengekspor scene baku per target dari aplikasi (atau fixture
berlabel), menyusun gamemode visual, mengompilasi dengan pawncc
salinan, menulis manifest `validation/in-game-visual-scene.json`
(scene, panggilan ekspor persis, viewpoint, provenance fixture/nyata),
lalu menjalankan server salinan dan menunggu. Connect dari client ke
`127.0.0.1:7911`. Berhenti: tekan **Enter** (atau Ctrl+C) di terminal
script — hanya server salinan itu yang dihentikan dan folder temp
dibersihkan (kecuali `--keep-temp` atau ada kegagalan).

### Scene baku (8 objek per lane)

Lokasi: **apron Los Santos International Airport**, base
**(1600, -2300)**, groundZ **13.5**. Dasar koordinat: contoh spawn
bandara LS terdokumentasi `AddPlayerClass(265, 1630.6813,
-2259.4365, 13.4938, ...)` "at the Los Santos Airport" (arsip forum
SA-MP, diakses 27 Des 2026,
<https://sampforum.blast.hk/showthread.php?tid=112462&pid=481117>) dan
pusat bandara X 1486 Y -2274
(<https://gtatoday.com/maps/gta-san-andreas/los-santos-international-airport>).
Base dibulatkan ke apron datar di barat daya anchor itu; tinggi tanah
persis tiap offset **tidak diklaim** — objek ditaruh groundZ+0.5 dan
pemain groundZ+1.5 supaya variasi kecil tidak mengubur objek atau
menjatuhkan pemain menembus map.

> Run visual pertama (27 Des 2026) **gagal**: scene lama di sekitar
> origin (x 0..24, z=1, daerah farm) berada di bawah permukaan tanah,
> karakter jatuh menembus map, objek flowera kecil terlihat melayang,
> checklist tidak bisa dijalankan. Bukti server-side run yang sama
> tetap passed (samp/streamer/streamer-ex, fixture false) — yang
> gagal hanya penempatan scene visual, dan itu yang diperbaiki di
> sini. Run ulang menunggu.

Teleport viewpoint memakai `SetPlayerPos` eksplisit dengan z ground
apron + margin, **bukan** `SetPlayerPosFindZ`: native itu ada
(dokumentasi open.mp dan mirror wiki SA-MP), tetapi keduanya
mendokumentasikan kegagalan (z menjadi 0, di bawah tanah) bila tujuan
jauh dari posisi pemain — persis kasus `/far` di protokol ini.

Satu lane per target supaya salinan samp/streamer/player tidak
tumpang tindih: **samp base y+0**, **streamer base y+20**,
**player base y+40** (streamer-ex berbagi lane streamer; bukti visual
ex tidak terpisah). Objek player dibuat di `OnPlayerConnect` dengan
variabel `playerid` (literal ekspor diganti konteks connect, jumlah
adaptasi tercatat di manifest).

| # | Posisi lane samp (x, y, z) | Rotasi (rx, ry, rz) | Tujuan cek |
|---|---|---|---|
| 1 | 1600, -2300, 14 | 0, 0, 0 | acuan tegak; collision jalan menabrak palang |
| 2 | 1606, -2300, 14 | 0, 0, 90 | orientasi rz=90 |
| 3 | 1612, -2300, 14 | 0, 0, 270 | orientasi rz=270 (normalisasi ekspor) |
| 4 | 1618, -2300, 14 | 30, 0, 0 | miring rx=30 |
| 5 | 1624, -2300, 18.5 | 0, 0, 45 | melayang ground+5, rz=45 |
| 6 | 1594, -2300, 14 | 0, 0, 180 | orientasi rz=180 |
| 7 | 2050, -2300, 14 | 0, 0, 0 | jauh base x+450 di apron timur: streaming |
| 8 | 1603, -2292, 14 | 0, 0, 0 | tekstur jarak dekat |

Spawn: (1609, -2312, 15) menghadap barisan lane samp, interior 0,
virtual world 0. Perintah in-game (teleport di server salinan saja):

| Perintah | Tujuan |
|---|---|
| `/v1` | pandangan awal lane samp |
| `/v2` | dekat objek rz=90 lane samp (orientasi + tekstur) |
| `/v3` | objek melayang lane samp |
| `/v4` | pandangan lane streamer (base y+20) |
| `/v5` | pandangan lane player (base y+40) |
| `/far` | dekat objek jauh lane streamer base x+450 (stream-in) |
| `/near` | kembali ke spawn (objek jauh harus stream-out) |
| `/pos` | cetak posisi/sudut/interior/world ke chat + log server |

Konvensi sudut hadap viewpoint diasumsikan 0 = utara (+Y), bertambah
searah jarum jam. Bila arah hadap saat teleport ternyata berbeda,
putar kamera manual, catat koreksinya di catatan hasil — jangan
menganggap viewpoint salah sebagai kegagalan ekspor.

## 3. Checklist visual (isi per lane yang jalan)

Untuk tiap lane (samp / streamer / player) catat **lulus / gagal /
tidak bisa dinilai** + bukti screenshot. "Tidak bisa dinilai" adalah
hasil yang sah (mis. model terlalu simetris untuk orientasi).

1. **Objek tampil** — dari viewpoint lane (`/v1`, `/v4`, `/v5`):
   7 objek dekat terlihat (objek jauh #7 memang di luar pandangan).
   Hitung yang terlihat; catat yang hilang.
2. **Orientasi** — objek #2 (rz=90), #3 (rz=270), #6 (rz=180)
   berputar sesuai sudut relatif terhadap #1; #4 miring rx=30;
   #5 melayang dan berputar 45°. Screenshot `/v2` dan `/v3`.
3. **Tekstur** — dekati objek #8/#1 sampai tekstur terbaca:
   tekstur sesuai model (tidak putih/hitam/acak), tidak ada tekstur
   tertukar. Screenshot jarak dekat.
4. **Collision terasa** — jalan menabrak objek #1 dari selatan:
   player tertahan palang barrier (tidak tembus). Catat perilaku
   persisnya, termasuk apakah palang terlihat melayang/terkubur
   sebagian terhadap apron — itu catatan penempatan/model, bukan
   otomatis kegagalan ekspor.
5. **Streaming menjauh/mendekat** (terutama lane streamer):
   - Dari spawn, objek jauh streamer (#7, x=2050, y=-2280) **tidak**
     terlihat/ter-stream (jarak > stream distance 300).
   - `/far`: objek jauh streamer muncul sesudah teleport mendekat.
   - `/near`: kembali ke spawn; objek jauh hilang lagi.
   - Bandingkan lane samp: objek global samp tidak memakai stream
     distance streamer; catat apa yang terlihat dari spawn ke arah
     x=2050 (draw distance default game berlaku).
   - Lane player: objek hanya untuk player yang connect (Bent);
     tidak ada player kedua di protokol ini, jadi visibilitas
     antar-player **belum teruji** dan dicatat begitu.
6. **Stabilitas client** — tidak crash saat connect, teleport
   berulang `/v1`→`/far`→`/near`, dan disconnect. Catat crash/warning
   client apa adanya bila ada.

## 4. Screenshot dan catatan yang dikirim balik

Simpan screenshot di `validation/in-game/` dengan nama:

```
<YYYY-MM-DD>-<lane>-<cek>.png
contoh: 2026-12-27-samp-tampil.png
        2026-12-27-streamer-streaming-far.png
        2026-12-27-player-orientasi.png
```

Minimal per lane yang jalan: `tampil`, `orientasi`, `tekstur`;
lane streamer tambah `streaming-far` dan `streaming-near`.
Screenshot collision bila perilaku tertahannya terlihat.

Catatan hasil (satu file teks/Markdown, atau pesan chat terstruktur)
memuat:

```
Tanggal/jam:
Branch/commit aplikasi:
Entry + Model ID scene:            (default bar_gatebar01.dff / 966)
Ekspor: nyata via CDP / fixture    (dari manifest)
Lane yang jalan:                   samp / streamer / player
Lane prerequisite-missing:         (bila ada, alasannya)
Checklist per lane: tampil / orientasi / tekstur / collision /
  streaming / stabilitas — lulus|gagal|tidak bisa dinilai + catatan
Koordinat /pos di tiap viewpoint:  (salin dari chat)
Koreksi arah hadap viewpoint:      (bila ada)
Screenshot terlampir:              (daftar nama file)
Temuan lain / crash / keanehan:
```

Kirim balik bersama `validation/in-game-visual-scene.json` (manifest
scene + sesi) dan, untuk otomasi server-side,
`validation/runtime-validation.json` dari run
`npm run validate:runtime` biasa.

## 5. Interpretasi hasil

- Lane lulus checklist = bukti visual manual untuk target itu pada
  scene/model tersebut. Bukan bukti untuk semua model/parameter.
- Lane gagal = temuan nyata: catat objek/cek persisnya, jangan
  mengubah scene di tengah jalan; perbaikan diverifikasi dengan
  mengulang protokol yang sama.
- Lane prerequisite-missing / tidak bisa dinilai tetap **belum
  teruji** sampai protokol diulang dengan prasyarat/model yang cukup.
- Hasil server-side otomatis dan visual manual dilaporkan terpisah;
  yang satu tidak menaikkan label yang lain.
