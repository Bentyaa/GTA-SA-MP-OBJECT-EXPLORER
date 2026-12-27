// Phase 6 P6-5 — hierarchy virtualization benchmark + validation (Windows,
// via CDP, pola Phase 5).
//
// For each count (default 500/1000/2000/5000): clearScene, addMany(entry),
// loadTemplate, then measure in the real WebView2, baseline vs virtualized
// in the SAME build (debug hook setHierarchyVirtualization(false) renders
// every row = pre-P6-5 behaviour):
//   renderMs       refreshHierarchy() (measureHierarchyRender, median)
//   renderedRows / renderedElements / logicalRows (hierarchyInfo)
//   selectMs       select([last]) incl. reveal scroll (median, alternating
//                  first/last so every sample really changes selection)
//   undoMs         undo/redo of one transform, per operation (median)
//   syncVisualsMs  full syncVisuals() + flushInstanced() timed separately
//   scrollMs       scrollHierarchyTo(mid/0) window render (virtualized)
//   drawCalls/fps  renderer stats + measure(30), Phase 5 comparison
//
// Functional assertions (at the largest count): logical total correct while
// rendered rows < 200; selecting the last item reveals + renders its row;
// after scrolling away it stays selected with a correct inspector;
// transform undo/redo and delete/undo work for a non-rendered item AND
// reach its 3D visual (partial sync: readBack transform + visual count,
// P7-6 — the instanced-slot matrix itself is covered headless by
// test-hierarchy.mjs, no debug hook exposes it here);
// grouping adds a header row and undoes cleanly; scroll position survives
// multi-select and undo; focus survives a rebuild and falls back to the
// list container when the focused row leaves the window.
//
// WARNING: clears the current studio scene; run with a disposable scene
// open. No scene is saved by this script.
//
// Usage: node scripts/validate-hierarchy.mjs [--counts 500,1000,2000,5000]
//        [--entry bistrobar.dff]
// Exit codes: 0 pass · 1 assertion failed · 2 CDP prerequisite missing
// (no report written in that case).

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

const USAGE = `validate-hierarchy.mjs — benchmark + validasi virtualisasi hierarchy P6-5 (CDP)

Usage:
  node scripts/validate-hierarchy.mjs [flags]

Flags:
  --counts <list>     Daftar jumlah objek, pisah koma (default 500,1000,2000,5000)
  --entry <name>      Entry DFF yang diduplikasi (default bistrobar.dff)
${CDP_USAGE}

PERINGATAN: scene studio yang sedang terbuka dibersihkan (tidak disimpan).
Baseline vs virtualisasi diukur di build yang sama lewat debug hook
setHierarchyVirtualization. Hasil: validation/hierarchy-validation.json
+ validation/hierarchy-<count terbesar>.png.
Assert: baris ter-render virtualisasi < 200, total logis benar, seleksi/
undo/delete item tak ter-render benar, draw calls < 200 untuk count >= 1000.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    counts: { type: "string", default: "500,1000,2000,5000" },
    entry: { type: "string", default: "bistrobar.dff" },
  },
  USAGE,
);

const counts = flags.counts.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
if (counts.length === 0) {
  console.error(`--counts tidak valid: ${flags.counts}`);
  process.exit(2);
}
const maxCount = Math.max(...counts);

/** In-page benchmark for one count. Returns summaries only (no item list). */
function benchExpression(n, entry, functional) {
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

    const measureMode = (virtualized) => {
      d.setHierarchyVirtualization(virtualized);
      d.scrollHierarchyTo(0);
      d.select([]);
      const renderMs = median([0,1,2,3,4].map(() => d.measureHierarchyRender()));
      const info = d.hierarchyInfo();
      // Selection alternating first/last: every sample changes selection
      // and (virtualized) reveals the target row.
      const selectMs = timeMedian((i) => d.select([i % 2 === 0 ? lastId : firstId]), 5);
      const afterSelectLast = (() => { d.select([lastId]); return d.hierarchyInfo(); })();
      // Undo/redo of one transform on the middle item, per operation.
      const midBefore = d.items().find((it) => it.instanceId === midId);
      d.transform(midId, { x: midBefore.x + 1 });
      const undoSamples = [];
      for (let i = 0; i < 5; i += 1) {
        let t0 = performance.now(); d.undo(); undoSamples.push(performance.now() - t0);
        t0 = performance.now(); d.redo(); undoSamples.push(performance.now() - t0);
      }
      d.undo(); // leave transform undone
      const scrollMs = virtualized
        ? timeMedian((i) => d.scrollHierarchyTo(i % 2 === 0 ? info.totalHeight / 2 : 0), 5)
        : null;
      d.scrollHierarchyTo(0);
      d.select([]);
      return {
        virtualized,
        renderMs,
        renderedRows: info.renderedRows,
        renderedElements: info.renderedElements,
        logicalRows: info.logicalRows,
        logicalItems: info.logicalItems,
        clientHeight: info.clientHeight,
        scrollHeight: info.scrollHeight,
        selectMs,
        selectLastRendered: afterSelectLast.selectedRendered.includes(lastId),
        selectLastScrollTop: afterSelectLast.scrollTop,
        undoMs: median(undoSamples),
        scrollMs,
      };
    };

    const baseline = measureMode(false);
    const virtualized = measureMode(true);

    // syncVisuals + instanced flush, timed separately (same synchronous
    // block so the queued microtask flush cannot run in between).
    const syncSamples = [];
    const flushSamples = [];
    for (let i = 0; i < 3; i += 1) {
      syncSamples.push(d.measureSyncVisuals());
      const t0 = performance.now();
      d.flushInstanced();
      flushSamples.push(performance.now() - t0);
    }
    const stats = d.stats();
    const measure = await d.measure(30);

    const result = {
      count: ${n},
      added: ids.length,
      baseline,
      virtualized,
      syncVisualsMs: median(syncSamples),
      flushInstancedMs: median(flushSamples),
      drawCalls: stats && stats.renderer ? stats.renderer.calls : null,
      triangles: stats && stats.renderer ? stats.renderer.triangles : null,
      fps: measure ? measure.fps : null,
      renderFrameMs: measure ? measure.renderMs : null,
      heapBytes: stats && stats.memory ? stats.memory.usedJSHeapSize : null,
      checks: {},
    };

    if (${functional ? "true" : "false"}) {
      const checks = result.checks;
      const itemX = (id) => d.items().find((it) => it.instanceId === id)?.x;

      // Select last -> revealed + rendered; scroll away -> still selected,
      // inspector still shows it, row no longer rendered.
      d.select([lastId]);
      let info = d.hierarchyInfo();
      checks.selectLastRevealsRow = info.selectedRendered.includes(lastId) && info.scrollTop > 0;
      d.scrollHierarchyTo(0);
      info = d.hierarchyInfo();
      const inspectorName = document.querySelector(".studio-inspector input")?.value ?? null;
      const lastName = d.items().find((it) => it.instanceId === lastId)?.instanceName;
      checks.nonRenderedStaysSelected =
        d.state().selected.includes(lastId) && !info.selectedRendered.includes(lastId);
      checks.inspectorShowsNonRendered = inspectorName === lastName;

      // Transform undo/redo for the non-rendered last item, including
      // the visual partial sync (P7-6): the item is outside the rendered
      // window, yet its Three.js visual must follow every step.
      // readBack reads the visual group's transform back in GTA coords;
      // stats().visuals is the live visual count.
      const x0 = itemX(lastId);
      const nearX = (id, want) => {
        const back = d.readBack(id);
        return back !== null && Math.abs(back.x - want) <= 1e-3;
      };
      checks.transformWhileNonRendered =
        !d.hierarchyInfo().selectedRendered.includes(lastId) && nearX(lastId, x0);
      d.transform(lastId, { x: x0 + 10 });
      checks.transformNonRendered = itemX(lastId) === x0 + 10;
      checks.visualTransformNonRendered =
        nearX(lastId, x0 + 10) && d.stats().visuals === ${n};
      d.undo();
      checks.undoNonRendered = itemX(lastId) === x0;
      checks.visualUndoNonRendered = nearX(lastId, x0);
      d.redo();
      checks.redoNonRendered = itemX(lastId) === x0 + 10;
      checks.visualRedoNonRendered = nearX(lastId, x0 + 10);
      d.undo();
      checks.visualUndoAgainNonRendered = nearX(lastId, x0);

      // Delete + undo of the non-rendered selected item, visual included:
      // delete removes the visual, undo recreates it at the same place.
      d.select([lastId]);
      d.scrollHierarchyTo(0);
      checks.deleteWhileNonRendered =
        !d.hierarchyInfo().selectedRendered.includes(lastId);
      d.deleteSelected();
      checks.deleteNonRendered = d.state().objectCount === ${n} - 1;
      checks.visualDeleteNonRendered =
        d.readBack(lastId) === null && d.stats().visuals === ${n} - 1;
      d.undo();
      checks.undoDeleteNonRendered =
        d.state().objectCount === ${n} && d.state().selected.includes(lastId);
      checks.visualUndoDeleteNonRendered =
        nearX(lastId, x0) && d.stats().visuals === ${n};

      // Grouping: header row appears in logical list, undo removes it.
      d.select([firstId, ids[1]]);
      d.groupSelected();
      d.scrollHierarchyTo(0);
      info = d.hierarchyInfo();
      checks.groupHeaderRow = info.logicalRows === ${n} + 1 && info.renderedGroupHeads >= 1;
      d.undo();
      checks.undoGroup = d.hierarchyInfo().logicalRows === ${n};

      // Scroll position survives multi-select and undo/redo.
      const midScroll = d.hierarchyInfo().totalHeight / 2;
      d.scrollHierarchyTo(midScroll);
      const scrollBefore = d.hierarchyInfo().scrollTop;
      d.select([firstId, lastId]);
      checks.scrollSurvivesMultiSelect = Math.abs(d.hierarchyInfo().scrollTop - scrollBefore) <= 1;
      d.transform(midId, { x: itemX(midId) + 1 });
      d.undo();
      checks.scrollSurvivesUndo = Math.abs(d.hierarchyInfo().scrollTop - scrollBefore) <= 1;

      // Focus: focused row survives rebuild; scrolling it out of the
      // window moves focus to the list container, not <body>.
      d.scrollHierarchyTo(0);
      d.select([firstId]);
      const firstRow = document.querySelector('[data-hier-id="' + firstId + '"][data-hier-action="row"]');
      if (firstRow) firstRow.focus();
      d.select([firstId]);
      checks.focusSurvivesRebuild =
        document.activeElement?.dataset?.hierId === firstId;
      d.scrollHierarchyTo(d.hierarchyInfo().totalHeight / 2);
      checks.focusFallsBackToList =
        document.activeElement?.classList?.contains("studio-hierarchy") === true;

      // Real scroll event path (not just the debug hook): set scrollTop,
      // wait two frames, window must have moved.
      const host = document.querySelector(".studio-hierarchy");
      const startBefore = d.hierarchyInfo().windowStart;
      host.scrollTop = 0;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await sleep(100);
      checks.scrollEventRerenders = d.hierarchyInfo().windowStart < startBefore;

      d.select([lastId]); // leave revealed selection for the screenshot
    }
    return result;
  })()`;
}

await runMain("validate-hierarchy", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const rows = [];
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio && typeof window.__objectExplorerStudio.hierarchyInfo === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook hierarchyInfo tidak ada — build aplikasi belum memuat P6-5. " +
          "Build ulang aplikasi dari branch ini lalu ulangi. Tidak ada laporan yang ditulis.",
      );
    }
    for (const n of counts) {
      const row = { count: n, failures: [] };
      rows.push(row);
      try {
        const bench = await cdp.eval(benchExpression(n, flags.entry, n === maxCount));
        Object.assign(row, bench);
        const expect = (name, condition, detail) => {
          if (!condition) row.failures.push(`count ${n}: ${name} (${detail})`);
        };
        expect("added/objectCount", bench.added === n && bench.virtualized.logicalItems === n,
          `added=${bench.added} logicalItems=${bench.virtualized.logicalItems}`);
        expect("baseline renders every row", bench.baseline.renderedRows === n,
          `renderedRows=${bench.baseline.renderedRows}`);
        expect("virtualized logical rows correct", bench.virtualized.logicalRows === n,
          `logicalRows=${bench.virtualized.logicalRows}`);
        expect("virtualized rendered rows < 200", bench.virtualized.renderedRows < 200,
          `renderedRows=${bench.virtualized.renderedRows}`);
        expect("virtualized rendered rows bounded by window",
          bench.virtualized.renderedRows < bench.baseline.renderedRows || n < 200,
          `virtualized=${bench.virtualized.renderedRows} baseline=${bench.baseline.renderedRows}`);
        expect("select last reveals row (virtualized)", bench.virtualized.selectLastRendered === true,
          `scrollTop=${bench.virtualized.selectLastScrollTop}`);
        if (n >= 1000) {
          expect("draw calls < 200", typeof bench.drawCalls === "number" && bench.drawCalls < 200,
            `drawCalls=${bench.drawCalls}`);
        }
        for (const [name, ok] of Object.entries(bench.checks ?? {})) {
          expect(`functional ${name}`, ok === true, `checks.${name}=${ok}`);
        }
        if (n === maxCount) {
          await sleep(400);
          screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, `hierarchy-${n}.png`));
          row.screenshot = screenshot;
        }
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
      const b = row.baseline;
      const v = row.virtualized;
      console.log(
        `${row.failures.length === 0 ? "ok  " : "FAIL"} count=${n} ` +
          (b && v
            ? `render baseline=${b.renderMs.toFixed(1)}ms/${b.renderedRows}rows/${b.renderedElements}el ` +
              `virtual=${v.renderMs.toFixed(1)}ms/${v.renderedRows}rows/${v.renderedElements}el ` +
              `select baseline=${b.selectMs.toFixed(1)}ms virtual=${v.selectMs.toFixed(1)}ms ` +
              `undo baseline=${b.undoMs.toFixed(1)}ms virtual=${v.undoMs.toFixed(1)}ms ` +
              `scroll=${v.scrollMs?.toFixed(1)}ms syncVisuals=${row.syncVisualsMs?.toFixed(1)}ms ` +
              `flush=${row.flushInstancedMs?.toFixed(1)}ms calls=${row.drawCalls} fps=${row.fps ? Math.round(row.fps) : "-"}`
            : "(benchmark gagal, lihat failures)"),
      );
      for (const f of row.failures) console.error(`     ${f}`);
    }

    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      counts,
      method:
        "Baseline (virtualisasi mati, semua baris di DOM) vs virtualisasi di build yang sama; " +
        "median dari pengulangan di WebView2. Scene studio dibersihkan, tidak ada scene disimpan.",
      screenshot,
      rows,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(resolve(VALIDATION_DIR, "hierarchy-validation.json"), report);
    console.log(JSON.stringify({ counts, failures: failures.length, json: jsonPath, screenshot: screenshot?.file ?? null }, null, 2));
    return failures.length > 0 ? 1 : 0;
  } finally {
    cdp.close();
  }
});
