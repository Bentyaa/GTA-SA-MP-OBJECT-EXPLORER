// Verifikasi backend Rust di Linux tanpa pustaka sistem Tauri (P1-1).
//
// Masalah: `cargo test --lib` di Linux gagal sebelum kompilasi karena
// crate *-sys Tauri mencari gdk-3.0/gtk+-3.0/webkit2gtk-4.1 lewat
// pkg-config, dan pustaka sistem itu tidak terpasang di lingkungan
// audit/CI. Test unit backend sendiri tidak memanggil GTK/WebKit.
//
// Cara script ini: membangun stub pkg-config (.pc) dan stub shared
// library (.so kosong) untuk pustaka sistem tersebut di direktori
// sementara, lalu menjalankan `cargo test --lib` dengan
// PKG_CONFIG_PATH/LD_LIBRARY_PATH/RUSTFLAGS menunjuk stub itu.
// Stub dibangun ulang dari nol setiap run, jadi tidak ada keadaan
// rapuh yang tertinggal antar-sesi. Tidak ada unduhan.
//
// Kejujuran cakupan: ini membuktikan test unit Rust lulus dengan
// linking stub. Ini BUKAN bukti GUI/WebView2/GTK berjalan; bukti
// utama tetap `cargo test` native di Windows Bent.
//
// Pakai: node scripts/cargo-test-linux.mjs [-- extra cargo args]
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const sep = argv.indexOf("--");
const extra = sep === -1 ? argv : [...argv.slice(0, sep), "--", ...argv.slice(sep + 1)];

// Pustaka sistem yang dicari crate *-sys Tauri 2 di Linux.
const PACKAGES = [
  "gdk-3.0", "gtk+-3.0", "webkit2gtk-4.1", "javascriptcoregtk-4.1",
  "libsoup-3.0", "gdk-pixbuf-2.0", "cairo", "cairo-gobject", "pango",
  "pangocairo", "atk", "glib-2.0", "gobject-2.0", "gio-2.0",
  "gmodule-2.0", "gthread-2.0", "harfbuzz", "gdk-x11-3.0",
  "gtk+-x11-3.0", "x11", "xext", "xfixes", "xcursor", "xdamage",
  "xcomposite", "xrandr", "xi", "xrender", "xinerama", "dbus-1",
  "libnotify", "appindicator3-0.1", "ayatana-appindicator3-0.1",
  "libayatana-appindicator3-0.1", "librsvg-2.0", "libxml-2.0",
];

const stubRoot = mkdtempSync(join(tmpdir(), "gtoe-tauri-stubs-"));
const pcDir = join(stubRoot, "pkgconfig");
const libDir = join(stubRoot, "lib");
mkdirSync(pcDir);
mkdirSync(libDir);
mkdirSync(join(libDir, "include"));

try {
  for (const pkg of PACKAGES) {
    const lib = pkg.replace(/[^a-z0-9]/g, "");
    writeFileSync(join(pcDir, `${pkg}.pc`), [
      `prefix=${libDir}`,
      `libdir=${libDir}`,
      `includedir=${join(libDir, "include")}`,
      `Name: ${pkg}`,
      "Description: stub for cargo test without system Tauri libraries",
      "Version: 99.0",
      `Libs: -L${libDir} -l${lib}`,
      `Cflags: -I${join(libDir, "include")}`,
      "",
    ].join("\n"));
    execFileSync("gcc", ["-shared", "-fPIC", "-o", join(libDir, `lib${lib}.so`), "-x", "c", "/dev/null"]);
  }
  console.log(`stub Tauri dibangun dari nol di ${stubRoot} (${PACKAGES.length} paket)`);
  console.log("catatan: linking stub, bukan bukti GUI/WebView2/GTK berjalan");

  const cargo = process.env.CARGO || join(process.env.HOME || "", ".cargo", "bin", "cargo");
  const result = spawnSync(cargo, ["test", "--lib", ...extra], {
    cwd: join(root, "src-tauri"),
    stdio: "inherit",
    env: {
      ...process.env,
      PKG_CONFIG_PATH: pcDir,
      LD_LIBRARY_PATH: libDir,
      RUSTFLAGS: `-L ${libDir}`,
      RUSTUP_TOOLCHAIN: process.env.RUSTUP_TOOLCHAIN || "stable-x86_64-unknown-linux-gnu",
      CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS || "2",
    },
  });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(stubRoot, { recursive: true, force: true });
}
