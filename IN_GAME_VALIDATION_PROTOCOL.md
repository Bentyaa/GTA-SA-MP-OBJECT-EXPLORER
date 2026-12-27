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

Lokasi: **garis tengah landasan pacu selatan (09R/27L) Los Santos
International Airport**, base **(1500, -2593)**, groundZ **13.5**.
Dasar keterbukaan titik ini (bukan sekadar anchor spawn bandara):
ujung landasan terdokumentasi 09R (1396, -2593, 14) dan 27L
(2074, -2593, 14), lebar 35 m, landasan utara di y=-2494
(<https://basdon.net/article.php?title=Los_Santos_Airport&from=SALS>,
diakses 27 Des 2026); checkpoint bandara LS
(1789.4841, -2593.2522, 13.5469) berada di garis tengah yang sama
(<https://sampforum.blast.hk/archive/index.php?thread-154745.html>);
gedung terminal berada sekitar y=-2286 (penempatan IPL `airpurt2_las`
1756.09, -2286.5, <https://citwiki.com/CITtools/Objects/4831/>) —
lebih dari 250 m di utara base. Lane y+0 di atas aspal landasan
selatan, lane y+20 dan y+40 di tanah terbuka antara dua landasan
(masih 59 m di selatan garis tengah landasan utara), objek jauh
x+450 = 1950 tetap di landasan selatan yang sama (berakhir x=2074).
Tinggi tanah persis tiap offset **tidak diklaim** — objek ditaruh
groundZ+0.5 dan pemain groundZ+1.5.

Model `bar_gatebar01` berukuran 7,27 m × 0,5 m × 1,0 m dan punya
collision (<https://citwiki.com/CITtools/Objects/category/barriers/>,
<https://solsroleplay.com/dev/gtasa_samp_model_id/model/966-bar_gatebar01/>);
jarak antar objek dekat dibuat 10 m supaya palang tidak tumpang
tindih dan viewpoint didekatkan, jadi orientasi/tekstur/collision
bisa dinilai.

> Run visual pertama (27 Des 2026) **gagal**: scene lama di sekitar
> origin (x 0..24, z=1, daerah farm) berada di bawah permukaan tanah,
> karakter jatuh menembus map, checklist tidak bisa dijalankan.
> Run visual kedua (27 Des 2026) juga **gagal**: base (1600, -2300)
> yang dibulatkan dari anchor spawn bandara ternyata di dalam gedung
> terminal, objek tertanam di dinding dan hanya kotak merah kecil
> yang terlihat. Anchor spawn membuktikan bandaranya, bukan tanah
> terbukanya — base sekarang dijangkar ke garis tengah landasan.
> Bukti server-side tetap passed (samp/streamer/streamer-ex, fixture
> false) — yang gagal hanya penempatan scene visual. Run ulang
> menunggu.

Teleport viewpoint memakai `SetPlayerPos` eksplisit dengan z ground
landasan + margin, **bukan** `SetPlayerPosFindZ`: native itu ada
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
| 1 | 1500, -2593, 14 | 0, 0, 0 | acuan tegak; collision jalan menabrak palang |
| 2 | 1510, -2593, 14 | 0, 0, 90 | orientasi rz=90 |
| 3 | 1520, -2593, 14 | 0, 0, 270 | orientasi rz=270 (normalisasi ekspor) |
| 4 | 1530, -2593, 14 | 30, 0, 0 | miring rx=30 |
| 5 | 1540, -2593, 18.5 | 0, 0, 45 | melayang ground+5, rz=45 |
| 6 | 1490, -2593, 14 | 0, 0, 180 | orientasi rz=180 |
| 7 | 1950, -2593, 14 | 0, 0, 0 | jauh base x+450 di landasan yang sama: streaming |
| 8 | 1505, -2585, 14 | 0, 0, 0 | tekstur jarak dekat |

Spawn: (1515, -2601, 15) menghadap barisan lane samp, interior 0,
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
   sebagian terhadap landasan — itu catatan penempatan/model, bukan
   otomatis kegagalan ekspor.
5. **Streaming menjauh/mendekat** (terutama lane streamer):
   - Dari spawn, objek jauh streamer (#7, x=1950, y=-2573) **tidak**
     terlihat/ter-stream (jarak > stream distance 300).
   - `/far`: objek jauh streamer muncul sesudah teleport mendekat.
   - `/near`: kembali ke spawn; objek jauh hilang lagi.
   - Bandingkan lane samp: objek global samp tidak memakai stream
     distance streamer; catat apa yang terlihat dari spawn ke arah
     x=1950 (draw distance default game berlaku).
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

## 6. Lane visual material (P7-2/P7-3/P7-4)

Perluasan protokol untuk material tekstur+warna, material-text, dan
preview viewport. Bukti tetap screenshot + catatan Bent; otomasi
(`scripts/validate-material.mjs`) membuktikan preview Studio
(status per slot + screenshot CDP), kompilasi pawncc, dan penerimaan
server salinan — itu **bukan** bukti material tampil di game.

### Persiapan

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
# jalankan aplikasi Tauri branch phase7-planning, scene sekali pakai terbuka, lalu:
npm run validate:material
npm run validate:material -- --prepare-visual
```

Perintah pertama: preview Studio (scene preview 7 objek — 5 objek
slot 0, gabungan slot 0-1 di dalam daftar material model, dan satu
probe slot tak terpetakan berlabel; screenshot
`validation/material-preview-studio.png`, undo/redo, scale 1000 plain),
kompilasi ekspor keempat target dengan pawncc
`D:\Projects\GM_MAPPING\pawno\pawncc.exe`, runtime server salinan
`%TEMP%\gtoe-material-<pid>` dari sumber `D:\Projects\GM_MAPPING`
(bind 127.0.0.1, announce 0, port 7912). Getter material dibaca balik
hanya bila deklarasinya ada di include Bent (di-probe script); tanpa
getter statusnya observasi, bukan lulus. Perintah kedua menyiapkan
lane visual di server salinan dan menunggu Enter; connect client ke
`127.0.0.1:7912`. **PERINGATAN:** mode CDP membersihkan scene Studio
yang terbuka (tidak disimpan).

### Scene material per lane (6 objek, jarak 10 m dari base)

Lane sama seperti §2: samp base y+0, streamer y+20, player y+40
(streamer-ex berbagi lane streamer; bukti visual ex tidak terpisah).
Model default `bar_gatebar01.dff` / 966. Objek per lane dari x=1500:

| # | x lane samp | Material | Tujuan cek |
|---|---|---|---|
| 1 | 1500 | — | acuan polos |
| 2 | 1510 | slot 0 tekstur (TXD `cj_barr_set_1`, nama tekstur dari provenance template aplikasi) | tekstur pengganti tampil, orientasi UV tidak terbalik |
| 3 | 1520 | slot 0 warna saja merah `0xFFFF0000` (modelId -1) | tint merah di atas tekstur asli |
| 4 | 1530 | slot 0 alpha (modelId 0) | transparan/tidak terlihat, collision tetap terasa bila ditabrak |
| 5 | 1540 | slot 0 teks `EVOSTATE P7-4` 256×128 font 48 tengah latar hitam | teks terbaca, tidak terbalik/cermin |
| 6 | 1550 | 4 slot: tekstur+tint, warna alpha `0x80FF0000`, alpha, teks escaping | gabungan slot; bandingkan dengan preview Studio |

Viewpoint: `/m1` lane samp, `/m2` lane streamer, `/m3` lane player,
`/pos` posisi. Objek player dibuat di `OnPlayerConnect` (literal
playerid ekspor + baris material diadaptasi ke variabel, terhitung di
manifest `validation/material-visual-scene.json`).

### Checklist per lane (lulus / gagal / tidak bisa dinilai + screenshot)

1. **Acuan vs tekstur** — objek #2 teksturnya berbeda dari #1 sesuai
   nama tekstur di manifest; tidak putih/hitam/acak, tidak terbalik
   vertikal. Screenshot dekat #1+#2.
2. **Warna** — #3 merah jelas; catat bila vertex lighting hilang
   (perilaku game yang dinyatakan audit).
3. **Alpha** — #4 tidak terlihat dari `/m1`; jalan menabrak posisinya:
   collision terasa atau tidak, catat apa adanya.
4. **Teks** — #5 terbaca `EVOSTATE P7-4`, orientasi benar, latar
   hitam; #6 teks dua baris dengan quote/persen/backslash tampil
   sesuai ekspor. Screenshot dekat.
5. **Konsistensi preview** — bandingkan screenshot Studio
   (`material-preview-studio.png`) dengan lane samp: slot yang sama
   harus mengenai bagian mesh yang sama. Bila pemetaan slot di game
   berbeda dari preview (terutama model multi-geometry), catat slot
   dan bagian mesh persisnya — itu temuan pemetaan, bukan kegagalan
   ekspor. Basis pemetaan preview ada di
   `validation/material-validation.json` (`preview.statuses`).
6. **Stabilitas client** — tidak crash saat connect/teleport
   `/m1`→`/m2`→`/m3`/disconnect.

Screenshot ke `validation/in-game/` dengan nama
`<YYYY-MM-DD>-material-<lane>-<cek>.png`, minimal per lane:
`tekstur`, `warna-alpha`, `teks`. Catatan hasil mengikuti format §4
ditambah: nama tekstur/TXD dari manifest, getter ditemukan/tidak di
laporan `material-validation.json`, dan perbandingan preview vs
in-game per slot. Kirim balik bersama
`validation/material-validation.json` dan
`validation/material-visual-scene.json`.
