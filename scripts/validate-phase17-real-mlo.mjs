// Phase 17 — validasi MLO NYATA (bengkel_free2) di Windows Bent.
// Sumber READ-ONLY: inventaris + SHA-256 sebelum/sesudah, penemuan
// XML archetype, analisis/rekonstruksi/konversi via hook aplikasi
// (CDP 9222), ekspor ke validation/phase17/bengkel_free2/export,
// read-back file hasil, paket in-game bila ekspor berhasil.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan PASS palsu).

import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync,
  statSync, writeFileSync,
} from "node:fs";
import { extname, join, relative, resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, parseFlags, runMain, waitFor, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase17-real-mlo.mjs — MLO nyata Phase 17 (CDP)
Usage: npm run validate:phase17-real-mlo [-- --source <path>]
Flags:
  --source <path>     Folder MLO nyata (default D:\\New-Project\\bengkel_free2)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP/sumber
${CDP_USAGE}
Hasil: validation/phase17/bengkel_free2/{inventory,report}.json + export/.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  source: { type: "string", default: "D:\\New-Project\\bengkel_free2" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

const OUT_ROOT = resolve(VALIDATION_DIR, "phase17", "bengkel_free2");
const EXPORT_DIR = join(OUT_ROOT, "export");
assertNoForbiddenPathsOrExit("validate-phase17-real-mlo", {
  source: flags.source, output: OUT_ROOT,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP/sumber yang disentuh.");
  console.log(`rencana: inventaris+SHA256 ${flags.source} -> XML discovery -> interiorAnalyze/Export -> ${EXPORT_DIR} -> read-back -> SHA256 ulang -> paket in-game bila sukses.`);
  process.exit(0);
}

function inventory(root) {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const st = statSync(path);
      if (st.isDirectory()) walk(path);
      else {
        const bytes = readFileSync(path);
        files.push({
          path: relative(root, path), bytes: st.size,
          mtime: st.mtime.toISOString(),
          sha256: createHash("sha256").update(bytes).digest("hex"),
          magic: bytes.subarray(0, 4).toString("latin1").replace(/[^\x20-\x7e]/g, "."),
        });
      }
    }
  };
  walk(root);
  return files;
}

await runMain("validate-phase17-real-mlo", async () => {
  if (!existsSync(flags.source)) {
    throw new PrereqError(`folder sumber tidak ada: ${flags.source} — tanpa laporan.`);
  }
  mkdirSync(EXPORT_DIR, { recursive: true });
  const before = inventory(flags.source);
  const xmlFiles = before.filter((f) => extname(f.path).toLowerCase() === ".xml");
  const mloXml = xmlFiles.filter((f) =>
    readFileSync(join(flags.source, f.path), "utf8").includes("CMloArchetypeDef"));
  writeJson(join(OUT_ROOT, "inventory.json"),
    { source: flags.source, files: before, xmlFiles: xmlFiles.map((f) => f.path),
      mloArchetypeXml: mloXml.map((f) => f.path) });
  console.log(`inventaris: ${before.length} file, XML ${xmlFiles.length}, archetype MLO XML ${mloXml.length}`);

  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  await cdp.eval(`window.location.hash = "#/gta5"`);
  await waitFor(cdp, `Boolean(window.__objectExplorerGta5?.interiorAnalyze)`, 20000,
    "hook interior").catch(() => {
      throw new PrereqError("hook interior tidak ada — build aplikasi belum memuat Phase 16/17.");
    });

  const result = await cdp.eval(`(async () => {
    const d = window.__objectExplorerGta5;
    const analysis = await d.interiorAnalyze(${JSON.stringify(flags.source)});
    const exported = await d.interiorExport(${JSON.stringify(flags.source)}, ${JSON.stringify(EXPORT_DIR)});
    return {
      rooms: analysis.rooms.length,
      roomNames: analysis.rooms.map((r) => r.name),
      objects: analysis.budget.object_count,
      unresolved: analysis.budget.unresolved_entities,
      overall: analysis.overall_status,
      properties: analysis.properties,
      written: exported.files.filter((f) => f.status === "written")
        .map((f) => ({ name: f.file_name, bytes: f.bytes })),
      blocked: exported.files.filter((f) => f.status !== "written")
        .map((f) => ({ name: f.file_name, status: f.status })),
      roundTripOk: exported.roundTripOk, pawnFile: exported.pawnFile,
      manifest: exported.manifest,
    };
  })()`);

  // Read-back: setiap file tertulis ada, tidak kosong, manifest valid.
  const readBack = result.written.map((f) => {
    const path = join(EXPORT_DIR, f.name);
    const ok = existsSync(path) && statSync(path).size > 0;
    let jsonOk = null;
    if (ok && f.name.endsWith(".json")) {
      try { JSON.parse(readFileSync(path, "utf8")); jsonOk = true; }
      catch { jsonOk = false; }
    }
    return { ...f, existsNonEmpty: ok, jsonOk };
  });

  // Paket in-game terisolasi bila ada DFF+TXD+pawn tertulis.
  let ingamePackage = null;
  const dffTxd = result.written.filter((f) => /\.(dff|txd|col)$/i.test(f.name));
  if (dffTxd.length > 0 && result.pawnFile) {
    const pkg = join(OUT_ROOT, "ingame-package");
    mkdirSync(join(pkg, "models"), { recursive: true });
    mkdirSync(join(pkg, "filterscripts"), { recursive: true });
    for (const f of dffTxd) copyFileSync(join(EXPORT_DIR, f.name), join(pkg, "models", f.name));
    copyFileSync(join(EXPORT_DIR, result.pawnFile), join(pkg, "filterscripts", result.pawnFile));
    writeFileSync(join(pkg, "README.md"),
      "# Paket uji in-game Phase 17 (MLO nyata bengkel_free2)\n\n" +
      "Salin models/* ke models/ server 0.3.DL lokal (BUKAN produksi), " +
      "compile filterscripts/*.pwn, tambahkan ke server.cfg, restart, " +
      "connect, jalankan command teleport di filterscript. " +
      "Periksa geometri/tekstur/collision, screenshot apa adanya.\n");
    ingamePackage = pkg;
  }

  const after = inventory(flags.source);
  const sourceUnchanged = JSON.stringify(before.map((f) => [f.path, f.sha256]))
    === JSON.stringify(after.map((f) => [f.path, f.sha256]));

  const checks = {
    inventoryNonEmpty: before.length > 0,
    sourceUnchanged,
    analyzed: result.rooms >= 1 || result.objects >= 1,
    exportWritten: result.written.some((f) => f.name.endsWith(".dff")),
    readBackOk: readBack.every((f) => f.existsNonEmpty && f.jsonOk !== false),
    roundTripOk: result.roundTripOk === true,
  };
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  const report = {
    source: flags.source, fileCount: before.length,
    xmlDiscovery: { xml: xmlFiles.map((f) => f.path),
      mloArchetypeXml: mloXml.map((f) => f.path),
      status: mloXml.length ? "REAL_XML_FOUND" : "UNVERIFIED_NO_REAL_XML" },
    result, readBack, sourceUnchanged, ingamePackage,
    checks, failures: failures.length,
  };
  writeJson(join(OUT_ROOT, "report.json"), report);
  console.log(JSON.stringify({ failures: failures.length, overall: result.overall,
    rooms: result.rooms, written: result.written.length, ingamePackage }, null, 2));
  console.log(failures.length ? "GAGAL (exit 1)" : "LULUS (exit 0)");
  if (failures.length) process.exitCode = 1;
});
