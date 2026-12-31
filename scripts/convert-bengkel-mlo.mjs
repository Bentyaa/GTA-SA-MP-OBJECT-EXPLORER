// Konversi MLO nyata bengkel_free2 memakai aplikasi (Phase 17).
// Alur jujur: precheck sumber READ-ONLY -> inventaris + penemuan XML
// archetype (CMloArchetypeDef). Tanpa archetype XML: BLOCKED exit 2,
// tanpa output palsu (geometri biner RSC7 belum ter-decode). Dengan
// XML: jalankan validate-phase17-real-mlo.mjs mode penuh (butuh app
// + CDP 9222), teruskan exit code-nya, cetak paket in-game + langkah
// pasang ke server test 0.3.DL lokal. Produksi tidak pernah disentuh.
// Exit: 0 sukses/structural · 1 validasi gagal · 2 prasyarat/BLOCKED.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CDP_FLAG_SPEC, parseFlags } from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INGAME_PACKAGE = join(REPO_ROOT, "validation", "phase17", "bengkel_free2", "ingame-package");

const USAGE = `convert-bengkel-mlo.mjs — konversi MLO bengkel_free2 via aplikasi
Usage: npm run convert:bengkel-mlo [-- --source <path>]
Flags:
  --source <path>     Folder MLO (default D:\\New-Project\\bengkel_free2)
  --structural-only   Cetak rencana lalu exit 0 tanpa menyentuh apa pun
  --cdp-host/--cdp-port  Diteruskan ke validasi (default 127.0.0.1:9222)
Hasil: validation/phase17/bengkel_free2/{export,ingame-package}/ bila XML ada.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  source: { type: "string", default: "D:\\New-Project\\bengkel_free2" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("convert-bengkel-mlo", { source: flags.source });

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada sumber/CDP yang disentuh.");
  console.log(`rencana: precheck ${flags.source} (read-only) -> inventaris + cari XML CMloArchetypeDef ->`);
  console.log("  tanpa archetype XML: BLOCKED exit 2 + daftar ekspor CodeWalker/Sollumz, tanpa output palsu;");
  console.log("  dengan XML: validate-phase17-real-mlo mode penuh (app CDP 9222) -> ekspor -> paket in-game -> langkah pasang DL.");
  process.exit(0);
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
console.log(`sumber (read-only): ${flags.source}`);
console.log(`inventaris: ${files.length} file — ` +
  Object.entries(byExt).sort().map(([e, n]) => `${e} ${n}`).join(", "));
console.log(`XML: ${xmlFiles.length}, archetype MLO (CMloArchetypeDef): ${archetypeXml.length}` +
  (archetypeXml.length ? ` (${archetypeXml.join(", ")})` : ""));

if (archetypeXml.length === 0) {
  console.error("");
  console.error("BLOCKED (exit 2): tidak ada XML archetype MLO (CMloArchetypeDef) di sumber.");
  console.error("File .ytyp/.ydr/.ybn/.ymap/.ytd yang ada adalah biner RSC7; geometri di");
  console.error("dalamnya belum ter-decode aplikasi, jadi konversi tidak bisa jalan dan");
  console.error("tidak ada DFF/TXD/paket in-game yang dibuat (tidak dikarang).");
  console.error("");
  console.error("Ekspor dulu dari CodeWalker / Sollumz (Blender) di Windows, lalu letakkan");
  console.error(`hasilnya berdampingan di folder sumber (${flags.source}):`);
  console.error("  1. .ytyp  -> XML archetype MLO (wajib berisi CMloArchetypeDef, mis. int_noyagarage_main.ytyp.xml)");
  console.error("  2. .ydr   -> XML per drawable/shell/room/prop (mis. noyagarage_shell.ydr.xml, int_noyagarage_room1.ydr.xml, ...)");
  console.error("  3. .ybn   -> XML bounds/collision (mis. noyagarage.ybn.xml)");
  console.error("  4. .ytd   -> tekstur sebagai DDS sidecar per tekstur (mis. bengkelgratisnew.ytd + folder .dds-nya)");
  console.error("  5. .ymap  -> XML instance/penempatan MLO (mis. noyagarage.ymap.xml)");
  console.error("");
  console.error("Setelah XML+DDS ada di folder sumber, jalankan lagi:");
  console.error("  npm run convert:bengkel-mlo");
  process.exit(2);
}

console.log("");
console.log("Archetype XML ditemukan — konversi via aplikasi (CDP). Pastikan app jalan dulu");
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
