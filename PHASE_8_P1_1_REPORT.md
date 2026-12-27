# PHASE_8_P1_1_REPORT.md — Verifikasi backend Rust berulang

## Masalah

`cargo test --lib` di Linux gagal sebelum kompilasi: crate `*-sys`
Tauri 2 mencari pustaka sistem (`gdk-3.0`, `gtk+-3.0`,
`webkit2gtk-4.1`, dan kawan-kawannya) lewat pkg-config, dan pustaka
itu tidak terpasang di lingkungan audit/CI. Stub manual sesi lama
sudah hilang, jadi backend Rust tidak terverifikasi ulang pada audit
Phase 8. Test unit backend sendiri tidak memanggil GTK/WebKit.

## Solusi

`scripts/cargo-test-linux.mjs` (npm: `npm run test:rust-linux`)
membangun stub dari nol setiap run di direktori sementara:

- file `.pc` stub untuk 36 paket sistem yang dicari crate `*-sys`
  Tauri di Linux (gdk/gtk/webkit/javascriptcore/soup/cairo/pango/
  atk/glib/x11/dbus/appindicator/rsvg dan sejenisnya),
- shared library `.so` kosong untuk tiap paket,
- lalu `cargo test --lib` dengan `PKG_CONFIG_PATH`,
  `LD_LIBRARY_PATH`, dan `RUSTFLAGS` menunjuk stub tersebut,
  toolchain `stable-x86_64-unknown-linux-gnu` (file
  `rust-toolchain.toml` tidak diubah), stub dihapus setelah run.

Tidak ada unduhan, tidak ada perubahan perilaku aplikasi, tidak ada
perubahan `Cargo.toml`.

## Hasil Linux (2026-12-28)

```text
node scripts/cargo-test-linux.mjs
test result: ok. 165 passed; 0 failed; 26 ignored
exit 0
```

Dijalankan dari keadaan bersih (stub lama dihapus lebih dulu).
Run pertama menemukan satu paket yang belum tercakup
(`gdk-x11-3.0` dari `gdkx11-sys`); daftar paket dilengkapi dan run
berikutnya lulus penuh.

## Kejujuran cakupan

Ini bukti test unit Rust lulus dengan **linking stub**. Ini bukan
bukti GUI, WebView2, atau GTK berjalan. Bukti utama tetap
`cargo test` native di Windows.

## Validasi Windows untuk Bent (bukti utama)

```powershell
cd D:\New-Project\GTA-SA-MP-OBJECT-EXPLORER
git checkout phase8
git pull
cd src-tauri
cargo test --lib
```

Yang diharapkan: `165 passed; 0 failed; 26 ignored`. Kirim output
lengkapnya, terutama baris `test result`.
