# Perbaikan Cancel-Safety IMG Rescan & IDE Re-import

Menindaklanjuti risiko tertinggi (satu-satunya risiko tinggi) di
`PHASE_6_FINAL_AUDIT.md`: rescan IMG / re-import IDE yang dibatalkan
menghapus data indeks lama dan meng-commit hasil parsial.

- Branch: `phase6-asset-discovery` (tidak di-merge, tidak di-push)
- Commit perbaikan: `9f63526`
- File berubah: `src-tauri/src/assets/store.rs`,
  `src-tauri/src/assets/tests.rs`
- Migrasi database: **tidak ada yang baru** (lihat Kompatibilitas)

## Root cause (dari audit)

1. `import_img` menghapus `img_entries` lama di awal transaksi, lalu
   tetap commit saat scan dibatalkan. Resolver tetap memilih scan
   `completed` lama yang entry-nya sudah terhapus, dan `col_models`
   ikut terhapus lewat `ON DELETE CASCADE`.
2. `import_ide` menghapus `ide_models` lama (termasuk definisi
   duplikat/loser) sebelum impor selesai; pembatalan di tengah loop
   meng-commit definisi parsial.

## Desain perbaikan: staging di memori, swap satu transaksi

### IMG rescan (`import_img`)

1. Header divalidasi; arsip korup menghasilkan run `failed` tercatat,
   data lama tidak disentuh.
2. Baris `scan_runs` dibuat dan ter-commit di awal (status `running`),
   sehingga progres terlihat dan run yang dibatalkan/gagal tetap
   tercatat jujur.
3. Seluruh direktori di-scan ke **staging di memori**
   (`Vec<ImgEntry>`). Selama scan berjalan tidak ada baris database
   yang berubah; scan `completed` sebelumnya, `col_models`, keputusan
   resolver, dan relasi beku tetap utuh dan berfungsi.
4. Pembatalan diperiksa ulang setelah scan selesai, jadi cancel yang
   diminta saat blok terakhir tetap dihitung cancelled.
5. Hanya scan yang **selesai tanpa cancel dan tanpa truncasi** yang
   mengganti data aktif: hapus entry lama + insert staging + bangun
   ulang indeks header COL, semuanya dalam **satu transaksi**. Error
   apa pun di tahap swap me-rollback ke scan completed sebelumnya,
   indeks COL termasuk.
6. Scan cancelled / truncated / kosong / gagal: staging dibuang,
   run dicatat dengan status sebenarnya, `entries_accepted = 0`,
   tidak ada entry parsial ber-`scan_id` run tersebut, dan coverage
   **tidak** ditandai stale (tidak ada yang berubah).
7. Perubahan perilaku yang disengaja: direktori truncated (declared
   melebihi ukuran file / baca berhenti di tengah) kini berstatus
   `failed` dan tidak menggantikan scan completed sebelumnya;
   sebelumnya hasil parsialnya di-commit sebagai completed.

### IDE re-import (`import_ide`)

1. File di-parse; definisi + relasi DFF/TXD/COL (termasuk provenance
   dan tier resolusi) dihitung ke **staging di memori**. Definisi
   lama — pemenang maupun duplikat/loser — tetap utuh selama staging.
2. Cancel diperiksa sebelum tiap model dan sekali lagi setelah model
   terakhir ter-stage.
3. Hanya impor tanpa cancel yang menukar baris aktif dalam satu
   transaksi (hapus lama + insert staging + log + finish run).
   Error me-rollback ke definisi sebelumnya.
4. Impor cancelled: staging dibuang, run tercatat `cancelled`,
   `models_imported = 0`, tidak ada definisi parsial ber-`scan_id`
   run tersebut, provenance dan precedence lama tidak berubah.

Hook uji `import_img_hooked` / `import_ide_hooked` (`pub(crate)`)
memanggil callback setelah tiap entry/model ter-stage supaya test
bisa membatalkan pada tahap persis; jalur produksi memakai no-op.

## Bukti data lama utuh saat dibatalkan

Enam regression test baru di `src-tauri/src/assets/tests.rs`. Fixture:
IMG sintetis 3.000 entry (termasuk `objs.col` dengan header COL3
`house`/100 sehingga `col_models` terisi) + IDE dengan definisi
duplikat Model ID yang sama (loser kept). Test mengambil snapshot
seluruh baris aktif — `img_entries`, `col_models`, `ide_models`,
`model_assets` termasuk id, scan_id, provenance, dan tier resolusi —
sebelum re-run yang dibatalkan, lalu menuntut snapshot **identik
byte-per-byte** sesudahnya. Konten file diganti total sebelum re-run
(nama `old####` → `new####`), jadi kebocoran satu baris staging pun
akan mengubah snapshot.

| Test | Cakupan |
| --- | --- |
| `img_cancel_at_any_stage_keeps_previous_scan_intact` | Cancel setelah 1, 1.500, dan 2.999 entry ter-stage; snapshot identik; run `cancelled` tanpa entry parsial; resolver `house.dff` dan `col_models` tetap resolve |
| `img_cancel_before_start_keeps_previous_scan_intact` | Cancel sebelum scan mulai |
| `img_corrupt_or_truncated_rescan_keeps_previous_scan_intact` | Header korup (error + run failed) dan direktori truncated (status failed, accepted 0); snapshot identik |
| `img_completed_rescan_replaces_previous_scan` | Scan normal menggantikan data lama: 3.000 entry, nama lama 0, indeks COL terbangun ulang |
| `ide_cancel_at_any_stage_keeps_previous_definitions_intact` | Cancel setelah 1, 15, dan 29 model ter-stage; snapshot identik termasuk duplikat/loser dan provenance; run `cancelled` tanpa definisi parsial |
| `ide_completed_reimport_replaces_previous_definitions` | Re-import normal menggantikan definisi dan relasi tanpa duplikasi |

## Hasil test (dijalankan 27 Des 2026, workspace Linux)

- `cargo check --tests`: lulus (1 warning lama `tests_glb.rs`).
- `cargo test`: **125 passed, 0 failed, 26 ignored** (sebelumnya 119;
  +6 test cancel-safety). Kejujuran stub: linking memakai stub
  library Tauri di `/tmp/stublibs` + pkg-config stub `/tmp/stubpc`
  (webkit/soup/javascriptcore kosong, sisanya symlink library sistem)
  karena library GUI Linux tidak tersedia; test-nya nyata, GUI tidak
  teruji di Linux.
- Test JS: coords **21**, pawn **126**, phase5 **41**, hierarchy
  **45**, runtime **100** — semua 0 gagal.
- `npm run build`: lulus (warning chunk >500 kB lama tetap ada).
- Fixture seluruhnya sintetis di direktori temp; tidak ada aset GTA
  asli, database pengguna, atau `D:\SERVER_SAMP_CEF` yang disentuh.
  Tidak ada dependensi baru.

## Kompatibilitas database dan migrasi

- **Tidak ada migrasi baru.** Perbaikan hanya mengubah urutan dan
  transaksi penulisan pada skema yang sama (`scan_runs`,
  `img_entries`, `col_models`, `ide_models`, `model_assets`).
  `LATEST_VERSION` tetap 9; database Phase 5/6 yang ada langsung
  kompatibel, tidak perlu backfill/relink tambahan untuk perbaikan
  ini.
- Database yang sudah terlanjur kehilangan entry akibat cancel
  sebelum perbaikan ini tidak dipulihkan otomatis; full rescan
  completed arsip tersebut tetap cara memulihkannya.

## Batasan jujur

- Staging menahan direktori IMG / definisi IDE di memori selama scan
  (3.000 entry pada fixture; `gta3.img` nyata ±16 ribu entry, kecil).
  Arsip hipotetis jutaan entry akan memakai memori sebanding.
- Cancel saat tahap swap transaksi (setelah scan selesai) tidak
  membatalkan swap; swap adalah satu transaksi SQLite singkat dan
  atomik — hasilnya completed utuh atau rollback utuh, tidak pernah
  parsial.
- Bukti di atas dari fixture sintetis + test suite Linux. Perilaku
  tombol cancel di WebView2 nyata belum direproduksi di Windows.

## Langkah validasi Windows (disarankan, belum dijalankan)

Setelah Bent menyetujui push dan pull di Windows:

1. Buka aplikasi, pastikan arsip (mis. `gta3.img`) dan IDE sudah
   ter-scan completed; catat angka coverage/entry.
2. Jalankan rescan arsip yang sama, batalkan di tengah; periksa
   entry, coverage, dan model COL tetap seperti sebelum rescan,
   dan run tercatat `cancelled`.
3. Ulangi untuk re-import IDE: batalkan di tengah, periksa definisi
   dan relasi tidak berubah.
4. Jalankan rescan/re-import sampai selesai; periksa data terganti
   normal.
