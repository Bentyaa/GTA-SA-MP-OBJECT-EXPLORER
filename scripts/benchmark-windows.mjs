// Phase 8 P1-3 — benchmark Windows pasca-merge (CDP port 9222).
//
// Satu perintah mengukur scene 500/1.000/5.000 objek di WebView2 nyata:
// hierarchy render/DOM (virtualisasi), selection, undo/redo terpisah,
// viewport render time/draw calls/fps, dan memory heap. Hasil dibandingkan
// otomatis dengan benchmark repo sebelumnya (validation/
// hierarchy-validation.json) per metrik: nilai lama, nilai baru, delta %.
//
// Perbandingan bersifat informasional (mesin dan beban latar berbeda);
// kegagalan hanya dari asersi struktural: jumlah logis benar, baris
// ter-render < 200, draw calls < 200.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai.
//
// Usage: npm run benchmark:windows [-- --counts 500,1000,5000]
//        [--entry bistrobar.dff] [--structural-only]
// Exit: 0 lulus · 1 asersi gagal · 2 prasyarat tidak ada (tanpa laporan).

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  VALIDATION_DIR,
  PrereqError,
  connectCdp,
  gotoStudio,
  parseFlags,
  runMain,
  sleep,
  writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `benchmark-windows.mjs — benchmark Windows P1-3 (CDP)

Usage:
  npm run benchmark:windows [-- flags]

Flags:
  --counts <list>     Jumlah objek, pisah koma (default 500,1000,5000)
  --entry <name>      Entry DFF yang diduplikasi (default bistrobar.dff)
  --structural-only   Cetak rencana + baseline repo lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).
Hasil: validation/benchmark-windows.json, dibandingkan dengan
validation/hierarchy-validation.json (benchmark repo sebelumnya).`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    counts: { type: "string", default: "500,1000,5000" },
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("benchmark-windows", { "folder validation": VALIDATION_DIR });

const counts = flags.counts.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
if (counts.length === 0) {
  console.error(`--counts tidak valid: ${flags.counts}`);
  process.exit(2);
}

/** Metrik yang dibandingkan: [kunci, label, pengambil dari baris hasil]. */
const METRICS = [
  ["hierarchyRenderMs", "hierarchy render (ms)", (r) => r.hierarchyRenderMs],
  ["renderedRows", "baris ter-render", (r) => r.renderedRows],
  ["renderedElements", "elemen DOM hierarchy", (r) => r.renderedElements],
  ["selectMs", "selection (ms)", (r) => r.selectMs],
  ["undoMs", "undo (ms)", (r) => r.undoMs],
  ["redoMs", "redo (ms)", (r) => r.redoMs],
  ["renderFrameMs", "viewport render (ms)", (r) => r.renderFrameMs],
  ["drawCalls", "draw calls", (r) => r.drawCalls],
  ["fps", "fps", (r) => r.fps],
  ["heapMB", "heap JS (MB)", (r) => r.heapMB],
];

/** Normalisasi baris hierarchy-validation.json lama ke bentuk metrik sama. */
function baselineRow(row) {
  if (!row) return null;
  const v = row.virtualized ?? {};
  return {
    count: row.count,
    hierarchyRenderMs: v.renderMs ?? null,
    renderedRows: v.renderedRows ?? null,
    renderedElements: v.renderedElements ?? null,
    selectMs: v.selectMs ?? null,
    undoMs: v.undoMs ?? null,
    redoMs: null, // benchmark lama mengukur undo/redo gabungan per operasi
    renderFrameMs: row.renderFrameMs ?? null,
    drawCalls: row.drawCalls ?? null,
    fps: row.fps ?? null,
    heapMB: row.heapBytes ? row.heapBytes / 1048576 : null,
  };
}

function loadBaseline() {
  const path = resolve(VALIDATION_DIR, "hierarchy-validation.json");
  if (!existsSync(path)) return { path, generatedAt: null, byCount: new Map() };
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    const byCount = new Map();
    for (const row of data.rows ?? []) byCount.set(row.count, baselineRow(row));
    return { path, generatedAt: data.generatedAt ?? null, byCount };
  } catch {
    return { path, generatedAt: null, byCount: new Map() };
  }
}

function compare(current, baseline) {
  const out = {};
  for (const [key, , get] of METRICS) {
    const now = get(current);
    const before = baseline ? get(baseline) : null;
    out[key] = {
      before,
      now,
      deltaPct:
        typeof before === "number" && typeof now === "number" && before !== 0
          ? ((now - before) / before) * 100
          : null,
    };
  }
  return out;
}

const baseline = loadBaseline();

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: counts=${counts.join(",")} entry=${flags.entry}`);
  console.log(
    `baseline repo: ${baseline.path} generatedAt=${baseline.generatedAt ?? "tidak ada"} ` +
      `counts tersedia=${[...baseline.byCount.keys()].join(",") || "tidak ada"}`,
  );
  for (const n of counts) {
    const b = baseline.byCount.get(n);
    console.log(
      b
        ? `  count=${n} baseline render=${b.hierarchyRenderMs?.toFixed(1)}ms DOM=${b.renderedElements} ` +
            `select=${b.selectMs?.toFixed(1)}ms undo=${b.undoMs?.toFixed(1)}ms calls=${b.drawCalls} fps=${b.fps?.toFixed(0)}`
        : `  count=${n} baseline tidak tersedia, perbandingan dilewati berlabel`,
    );
  }
  process.exit(0);
}

function benchExpression(n, entry) {
  return `(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const median = (values) => {
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const timeMedian = (fn, reps) => {
      const samples = [];
      for (let i = 0; i < reps; i += 1) {
        const t0 = performance.now();
        fn(i);
        samples.push(performance.now() - t0);
      }
      return median(samples);
    };

    d.setHierarchyVirtualization(true);
    d.clearScene();
    const ids = await d.addMany(${JSON.stringify(entry)}, ${n}, { modelId: null, spacing: 8 });
    await d.loadTemplate(${JSON.stringify(entry)});
    d.select([]);
    d.frame();
    await sleep(500);
    const firstId = ids[0];
    const lastId = ids[ids.length - 1];
    const midId = ids[Math.floor(ids.length / 2)];

    d.scrollHierarchyTo(0);
    const hierarchyRenderMs = median([0,1,2,3,4].map(() => d.measureHierarchyRender()));
    const info = d.hierarchyInfo();
    const selectMs = timeMedian((i) => d.select([i % 2 === 0 ? lastId : firstId]), 5);
    d.select([]);

    const mid = d.items().find((it) => it.instanceId === midId);
    d.transform(midId, { x: mid.x + 1 });
    const undoSamples = [];
    const redoSamples = [];
    for (let i = 0; i < 5; i += 1) {
      let t0 = performance.now(); d.undo(); undoSamples.push(performance.now() - t0);
      t0 = performance.now(); d.redo(); redoSamples.push(performance.now() - t0);
    }
    d.undo();

    const stats = d.stats();
    const measure = await d.measure(30);
    return {
      count: ${n},
      added: ids.length,
      logicalItems: info.logicalItems,
      hierarchyRenderMs,
      renderedRows: info.renderedRows,
      renderedElements: info.renderedElements,
      selectMs,
      undoMs: median(undoSamples),
      redoMs: median(redoSamples),
      renderFrameMs: measure ? measure.renderMs : null,
      drawCalls: stats && stats.renderer ? stats.renderer.calls : null,
      triangles: stats && stats.renderer ? stats.renderer.triangles : null,
      fps: measure ? measure.fps : null,
      heapMB: stats && stats.memory ? stats.memory.usedJSHeapSize / 1048576 : null,
    };
  })()`;
}

await runMain("benchmark-windows", async () => {
  console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const rows = [];
  const failures = [];
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio && typeof window.__objectExplorerStudio.hierarchyInfo === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook hierarchyInfo tidak ada — build aplikasi belum memuat hook benchmark. " +
          "Build ulang aplikasi dari branch ini lalu ulangi. Tidak ada laporan yang ditulis.",
      );
    }
    for (const n of counts) {
      const row = { count: n, failures: [] };
      rows.push(row);
      try {
        const bench = await cdp.eval(benchExpression(n, flags.entry));
        Object.assign(row, bench);
        const expect = (name, condition, detail) => {
          if (!condition) row.failures.push(`count ${n}: ${name} (${detail})`);
        };
        expect("added/logicalItems", bench.added === n && bench.logicalItems === n,
          `added=${bench.added} logicalItems=${bench.logicalItems}`);
        expect("baris ter-render < 200", bench.renderedRows < 200,
          `renderedRows=${bench.renderedRows}`);
        expect("draw calls < 200", typeof bench.drawCalls === "number" && bench.drawCalls < 200,
          `drawCalls=${bench.drawCalls}`);
        row.comparison = compare(bench, baseline.byCount.get(n) ?? null);
      } catch (error) {
        if (error instanceof PrereqError) throw error;
        row.failures.push(`count ${n}: ${error?.message ?? error}`);
      } finally {
        try {
          await cdp.eval(
            `window.__objectExplorerStudio.setHierarchyVirtualization(true); window.__objectExplorerStudio.clearScene();`,
          );
        } catch {
          // best-effort cleanup
        }
      }
      failures.push(...row.failures);
      if (row.comparison) {
        const fmt = (key, digits = 1) => {
          const c = row.comparison[key];
          const now = typeof c.now === "number" ? c.now.toFixed(digits) : "-";
          const delta = c.deltaPct === null ? "" : ` (${c.deltaPct >= 0 ? "+" : ""}${c.deltaPct.toFixed(0)}%)`;
          return `${now}${delta}`;
        };
        console.log(
          `${row.failures.length === 0 ? "ok  " : "FAIL"} count=${n} ` +
            `hierarchy=${fmt("hierarchyRenderMs")}ms DOM=${fmt("renderedElements", 0)} ` +
            `select=${fmt("selectMs")}ms undo=${fmt("undoMs")}ms redo=${fmt("redoMs")}ms ` +
            `render=${fmt("renderFrameMs", 2)}ms calls=${fmt("drawCalls", 0)} ` +
            `fps=${fmt("fps", 0)} heap=${fmt("heapMB")}MB  [delta vs benchmark repo]`,
        );
      } else {
        console.log(`FAIL count=${n} (benchmark gagal, lihat failures)`);
      }
      for (const f of row.failures) console.error(`     ${f}`);
    }

    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      counts,
      method:
        "Median pengulangan di WebView2 nyata, virtualisasi aktif; undo dan redo diukur terpisah. " +
        "Perbandingan informasional terhadap hierarchy-validation.json repo (mesin/beban bisa berbeda); " +
        "kegagalan hanya dari asersi struktural. Scene dibersihkan, tidak disimpan.",
      baseline: { file: "validation/hierarchy-validation.json", generatedAt: baseline.generatedAt },
      rows,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(resolve(VALIDATION_DIR, "benchmark-windows.json"), report);
    console.log(JSON.stringify({ counts, failures: failures.length, json: jsonPath }, null, 2));
    console.log(failures.length === 0 ? "LULUS (exit 0)" : "GAGAL (exit 1)");
    return failures.length > 0 ? 1 : 0;
  } finally {
    cdp.close();
  }
});
