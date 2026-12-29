// P12-5 viewport/frontend performance — validasi Windows (CDP 9222).
// Scene 500/1.000/5.000 objek di WebView2 nyata: FPS, render ms,
// draw calls, DOM nodes, heap (bila tersedia), ukuran bundle dist.
// Kegagalan hanya dari asersi struktural; angka performa dilaporkan
// apa adanya, tidak diklaim membaik dari ukuran bundle saja.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); recovery
// dijawab Nanti. Exit: 0 lulus · 1 gagal · 2 prasyarat.
import { existsSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase12-performance.mjs — validasi P12-5 performa (CDP)
Usage: npm run validate:phase12-performance [-- flags]
Flags:
  --counts <list>     Jumlah objek (default 500,1000,5000)
  --entry <name>      Entry DFF (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/phase12-performance-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  counts: { type: "string", default: "500,1000,5000" },
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);
assertNoForbiddenPathsOrExit("validate-phase12-performance", {
  "folder validation": VALIDATION_DIR,
});
const counts = flags.counts.split(",").map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0);
if (counts.length === 0) { console.error("--counts tidak valid"); process.exit(2); }
if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: counts=${counts.join(",")} entry=${flags.entry}; FPS/render/draw/DOM/heap per count, bundle dist, screenshot.`);
  process.exit(0);
}

function bundleSizes() {
  const dir = resolve(VALIDATION_DIR, "..", "dist", "assets");
  if (!existsSync(dir)) return null;
  return readdirSync(dir).map((name) => ({
    name, bytes: statSync(resolve(dir, name)).size,
  })).sort((a, b) => b.bytes - a.bytes);
}

await runMain("validate-phase12-performance", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  let screenshot = null;
  await gotoStudio(cdp);
  const hasHook = await cdp.eval(
    `Boolean(window.__objectExplorerStudio?.stats && window.__objectExplorerStudio?.measure)`,
  );
  if (!hasHook) throw new PrereqError("hook stats/measure tidak ada. Tanpa laporan.");
  console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
  const rows = [];
  for (const n of counts) {
    const row = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modalBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Nanti");
      if (modalBtn) { modalBtn.click(); await sleep(200); }
      d.setAutosave(false);
      await d.cancelPlacement();
      d.setHierarchyVirtualization(true);
      d.clearScene();
      const t0 = performance.now();
      const ids = await d.addMany(${JSON.stringify(flags.entry)}, ${n}, { modelId: null, spacing: 8 });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const buildMs = performance.now() - t0;
      d.select([]);
      d.frameAll();
      await sleep(600);
      const stats = d.stats();
      const measure = await d.measure(60);
      const hier = d.hierarchyInfo();
      return {
        count: ${n}, added: ids.length, buildMs,
        objects: stats.objects, visuals: stats.visuals,
        templates: stats.templates, instanced: stats.instanced,
        drawCalls: stats.renderer.calls, triangles: stats.renderer.triangles,
        geometries: stats.renderer.geometries, textures: stats.renderer.textures,
        fps: measure.fps, frameMs: measure.frameMs,
        worstMs: measure.worstMs, renderMs: measure.renderMs,
        domNodes: document.querySelectorAll("*").length,
        hierarchyRenderedRows: hier.renderedRows,
        hierarchyDomElements: hier.renderedElements,
        heapBytes: stats.memory?.usedJSHeapSize ?? null,
      };
    })()`);
    rows.push(row);
    console.log(`count=${n} fps=${row.fps?.toFixed(1)} render=${row.renderMs?.toFixed(2)}ms ` +
      `calls=${row.drawCalls} dom=${row.domNodes} heap=${row.heapBytes ?? "n/a"}`);
    checks[`count${n}Objects`] = row.objects === n && row.added === n;
    checks[`count${n}DrawCallsBounded`] = row.drawCalls > 0 && row.drawCalls < 200;
    checks[`count${n}HierarchyVirtualized`] = row.hierarchyRenderedRows < 200;
    checks[`count${n}Measured`] = row.fps > 0 && row.renderMs >= 0;
  }
  screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "phase12-performance.png"));
  await cdp.eval(`window.__objectExplorerStudio.clearScene()`);
  const bundle = bundleSizes();
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  const report = { checks, rows, bundle, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "phase12-performance-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) { console.log("GAGAL (exit 1)"); process.exitCode = 1; }
  else console.log("LULUS (exit 0)");
});
