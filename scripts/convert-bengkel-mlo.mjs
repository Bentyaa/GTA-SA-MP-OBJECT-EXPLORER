// Konversi MLO nyata bengkel_free2 (Phase 18: jalur BINER utama).
// Decoder RSC7 biner YTYP/YMAP/YDR/YTD/YBN sudah terbukti pada
// korpus bengkel, jadi XML archetype TIDAK lagi wajib: folder stream
// biner (.ytyp + .ydr + .ytd + .ybn) langsung dikonversi via
// convert16 (IR -> DFF/TXD/COL + manifest + Pawn) melalui harness
// Rust ignored env-gated. Jalur XML lama (CodeWalker/Sollumz +
// aplikasi CDP) tetap didukung dengan --xml.
// Exit: 0 sukses/structural/rencana · 1 validasi gagal · 2 BLOCKED.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CDP_FLAG_SPEC, parseFlags } from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INGAME_PACKAGE = join(REPO_ROOT, "validation", "phase17", "bengkel_free2", "ingame-package");
const EXPORT_DIR = join(REPO_ROOT, "validation", "phase18", "export");
const EVIDENCE_DIR = join(REPO_ROOT, "validation", "phase18", "evidence");

const USAGE = `convert-bengkel-mlo.mjs — konversi MLO bengkel_free2 (biner RSC7, Phase 18)
Usage: npm run convert:bengkel-mlo [-- --source <path>] [--run] [--xml]
Flags:
  --source <path>     Folder MLO/stream (default D:\\New-Project\\bengkel_free2)
  --run               Jalankan harness Rust E2E sekarang (export ke validation/phase18/export)
  --xml               Paksa jalur XML lama via aplikasi CDP (butuh archetype XML)
  --structural-only   Cetak rencana lalu exit 0 tanpa menyentuh apa pun
  --cdp-host/--cdp-port  Diteruskan ke validasi XML (default 127.0.0.1:9222)
Jalur biner TIDAK butuh XML: .ytyp/.ydr/.ytd/.ybn biner cukup.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  source: { type: "string", default: "D:\\New-Project\\bengkel_free2" },
  run: { type: "boolean", default: false },
  xml: { type: "boolean", default: false },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("convert-bengkel-mlo", { source: flags.source });

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada sumber/CDP yang disentuh.");
  console.log(`rencana: precheck ${flags.source} (read-only) -> inventaris ->`);
  console.log("  jalur BINER (default, Phase 18): .ytyp biner ada -> XML TIDAK wajib;");
  console.log("    harness Rust phase18_bengkel_e2e_export (env PHASE18_BENGKEL_DIR/");
  console.log("    PHASE18_EXPORT_DIR/PHASE18_EVIDENCE_DIR) -> DFF/TXD/COL+manifest+Pawn");
  console.log("    ke validation/phase18/export + evidence JSON + round-trip re-read;");
  console.log("    sebelum harness, file generate lama dikenal (model .dff/.txd/.col");
  console.log("    termasuk *_v{n}/*_v{n}_part{n} dan nama lama tanpa versi, *_manifest.json,");
  console.log("    *_compatibility.md, *_interior.pwn) di folder export persis itu");
  console.log("    dihapus agar re-export tidak conflict; file lain tidak disentuh;");
  console.log("  jalur XML (--xml): archetype XML CMloArchetypeDef wajib -> aplikasi CDP ->");
  console.log("    validate-phase17-real-mlo mode penuh -> paket in-game -> langkah pasang DL;");
  console.log("  tanpa .ytyp biner dan tanpa archetype XML: BLOCKED exit 2, tanpa output palsu.");
  process.exit(0);
}

// Re-export: file hasil run sebelumnya di EXPORT_DIR membuat pipeline
// melaporkan "conflict" dan Pawn tidak tertulis. Bersihkan HANYA file
// generate dikenal (level atas saja, tanpa rekursi) di folder export
// persis ini sebelum harness jalan: model .dff/.txd/.col apa pun
// basenamenya — nama lama tanpa versi, *_v{n}.* cache-versioning DL,
// dan *_v{n}_part{n}.* hasil split — plus *_manifest.json,
// *_compatibility.md, *_interior.pwn. File lain (mis. catatan .md
// pengguna) tidak disentuh. Tolak bila path resolve ke tempat lain /
// symlink / terlarang.
const GENERATED_MODEL_EXTS = new Set([".dff", ".txd", ".col"]);
const GENERATED_SUFFIXES = ["_manifest.json", "_compatibility.md", "_interior.pwn"];
function isGeneratedExportFile(name) {
  const lower = name.toLowerCase();
  return GENERATED_MODEL_EXTS.has(extname(lower))
    || GENERATED_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}
function cleanGeneratedExportDir() {
  const expected = resolve(REPO_ROOT, "validation", "phase18", "export");
  if (resolve(EXPORT_DIR) !== expected) {
    console.error(`BLOCKED (exit 2): folder export resolve ke ${resolve(EXPORT_DIR)}, bukan ${expected}; pembersihan ditolak.`);
    process.exit(2);
  }
  assertNoForbiddenPathsOrExit("convert-bengkel-mlo", { export: EXPORT_DIR });
  if (!existsSync(EXPORT_DIR)) {
    console.log("export bersih: folder belum ada, 0 file lama dihapus.");
    return;
  }
  const real = resolve(realpathSync(EXPORT_DIR));
  const sameReal = process.platform === "win32"
    ? real.toLowerCase() === expected.toLowerCase() : real === expected;
  if (lstatSync(EXPORT_DIR).isSymbolicLink() || !sameReal) {
    console.error(`BLOCKED (exit 2): ${EXPORT_DIR} symlink/resolve ke tempat lain; pembersihan ditolak.`);
    process.exit(2);
  }
  let removed = 0;
  for (const name of readdirSync(EXPORT_DIR)) {
    if (!isGeneratedExportFile(name)) continue;
    const path = join(EXPORT_DIR, name);
    if (!lstatSync(path).isFile()) continue;
    unlinkSync(path);
    removed++;
  }
  console.log(`export bersih: ${removed} file hasil generate lama dihapus dari ${EXPORT_DIR}.`);
}

function inventory(root) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(relative(root, path));
    }
  };
  walk(root);
  return files;
}

if (!existsSync(flags.source) || !statSync(flags.source).isDirectory()) {
  console.error(`BLOCKED (exit 2): folder sumber tidak ada/bukan folder: ${flags.source}`);
  console.error("Letakkan MLO di sana atau pakai --source <path>. Tidak ada output yang dibuat.");
  process.exit(2);
}

const files = inventory(flags.source);
const byExt = {};
for (const f of files) {
  const ext = extname(f).toLowerCase() || "(tanpa ekstensi)";
  byExt[ext] = (byExt[ext] ?? 0) + 1;
}
const xmlFiles = files.filter((f) => extname(f).toLowerCase() === ".xml");
const archetypeXml = xmlFiles.filter((f) => {
  try { return readFileSync(join(flags.source, f), "utf8").includes("CMloArchetypeDef"); }
  catch { return false; }
});
const binaryYtyp = files.filter((f) => extname(f).toLowerCase() === ".ytyp");
const binaryYdr = files.filter((f) => extname(f).toLowerCase() === ".ydr");
console.log(`sumber (read-only): ${flags.source}`);
console.log(`inventaris: ${files.length} file — ` +
  Object.entries(byExt).sort().map(([e, n]) => `${e} ${n}`).join(", "));
console.log(`biner: YTYP ${binaryYtyp.length}, YDR ${binaryYdr.length}; ` +
  `XML: ${xmlFiles.length}, archetype MLO (CMloArchetypeDef): ${archetypeXml.length}`);

// ---- Jalur BINER (default Phase 18): XML tidak wajib. ----
if (!flags.xml && binaryYtyp.length > 0) {
  console.log("");
  console.log("Jalur BINER Phase 18: archetype dibaca dari .ytyp RSC7 biner,");
  console.log("geometri .ydr, piksel .ytd, collision .ybn — XML tidak diperlukan.");
  console.log(`Export tujuan: ${EXPORT_DIR}`);
  console.log(`Evidence:      ${EVIDENCE_DIR}`);
  if (!flags.run) {
    console.log("");
    console.log("Rencana saja (belum dijalankan). Jalankan dengan:");
    console.log("  npm run convert:bengkel-mlo -- --source <folder-stream> --run");
    console.log("atau manual (PowerShell, dari root repo):");
    console.log(`  $env:PHASE18_BENGKEL_DIR='${flags.source}'`);
    console.log(`  $env:PHASE18_EXPORT_DIR='${EXPORT_DIR}'`);
    console.log(`  $env:PHASE18_EVIDENCE_DIR='${EVIDENCE_DIR}'`);
    console.log("  cargo test --manifest-path src-tauri/Cargo.toml phase18_bengkel_e2e_export -- --ignored --nocapture");
    process.exit(0);
  }
  cleanGeneratedExportDir();
  const env = {
    ...process.env,
    PHASE18_BENGKEL_DIR: flags.source,
    PHASE18_EXPORT_DIR: EXPORT_DIR,
    PHASE18_EVIDENCE_DIR: EVIDENCE_DIR,
  };
  const child = spawnSync("cargo", [
    "test", "--manifest-path", join(REPO_ROOT, "src-tauri", "Cargo.toml"),
    "phase18_bengkel_e2e_export", "--", "--ignored", "--nocapture",
  ], { cwd: REPO_ROOT, stdio: "inherit", env });
  const code = child.status ?? 1;
  if (code === 0) {
    console.log("");
    console.log(`Export biner selesai: ${EXPORT_DIR} (DFF/TXD/COL+manifest+Pawn, round-trip lulus).`);
    console.log("Pasang ke server test 0.3.DL lokal — BUKAN produksi: salin .dff/.txd ke models\\,");
    console.log(".pwn ke filterscripts\\ lalu compile DARI folder filterscripts\\, daftarkan di");
    console.log("server.cfg, restart, connect, command teleport ada di filterscript (/bengkel).");
  } else {
    console.error(`Harness biner berhenti exit ${code} — lihat output di atas; tidak ada paket palsu.`);
  }
  process.exit(code);
}

// ---- Jalur XML lama (tetap didukung). ----
if (archetypeXml.length === 0) {
  console.error("");
  console.error("BLOCKED (exit 2): tidak ada .ytyp biner dan tidak ada XML archetype MLO");
  console.error("(CMloArchetypeDef) di sumber, jadi konversi tidak bisa jalan dan tidak ada");
  console.error("DFF/TXD/paket in-game yang dibuat (tidak dikarang). Sediakan folder stream");
  console.error("biner (.ytyp/.ydr/.ytd/.ybn) untuk jalur Phase 18, atau ekspor XML");
  console.error("CodeWalker/Sollumz untuk jalur --xml.");
  process.exit(2);
}

console.log("");
console.log("Jalur XML: archetype XML ditemukan — konversi via aplikasi (CDP). Pastikan app jalan dulu");
console.log("di terminal lain (biarkan terbuka):");
console.log("  cd D:\\New-Project\\GTA-SA-MP-OBJECT-EXPLORER");
console.log("  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'");
console.log("  npm run tauri dev");
console.log("");
console.log("Menjalankan validasi/konversi Phase 17 mode penuh...");

const child = spawnSync(process.execPath, [
  join(REPO_ROOT, "scripts", "validate-phase17-real-mlo.mjs"),
  "--source", flags.source,
  "--cdp-host", flags["cdp-host"], "--cdp-port", String(flags["cdp-port"]),
], { cwd: REPO_ROOT, stdio: "inherit" });
const code = child.status ?? 1;

if (code === 0 && existsSync(INGAME_PACKAGE)) {
  console.log("");
  console.log(`Paket in-game: ${INGAME_PACKAGE}`);
  console.log("Pasang ke server test 0.3.DL lokal (D:\\New-Project\\server-dl-p14test) — BUKAN produksi:");
  console.log("  1. Salin isi ingame-package\\models\\* ke D:\\New-Project\\server-dl-p14test\\models\\");
  console.log("  2. Salin ingame-package\\filterscripts\\*.pwn ke ...\\server-dl-p14test\\filterscripts\\");
  console.log("     lalu compile DARI folder filterscripts\\ (pawncc menulis .amx ke folder kerja;");
  console.log("     .pwn di root server gagal: fatal error 100, a_samp tidak ditemukan).");
  console.log("  3. Tambahkan nama filterscript ke baris `filterscripts` di server.cfg.");
  console.log("  4. Restart server DL, connect client 0.3.DL, jalankan command teleport di filterscript.");
  console.log("  5. Periksa geometri/tekstur/collision; screenshot apa adanya.");
} else if (code === 0) {
  console.log("");
  console.log("Validasi lulus tetapi paket in-game tidak terbentuk (tidak ada DFF+TXD+pawn");
  console.log("tertulis) — lihat validation/phase17/bengkel_free2/report.json, jangan dikarang.");
} else {
  console.error("");
  console.error(`Konversi/validasi berhenti exit ${code} — lihat output di atas; tidak ada paket palsu.`);
}
process.exit(code);
