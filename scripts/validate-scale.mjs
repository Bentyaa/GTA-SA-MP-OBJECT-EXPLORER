// Phase 5 — mapping scale benchmark 500/1000/2000 (Windows, via CDP).
//
// For each count: clearScene, addMany(entry), loadTemplate, frame,
// measure(45) FPS/render time, stats (draw calls, triangles, JS heap),
// working set of the app process (Windows PowerShell Get-Process; null +
// reason when not found — never a hard failure), saveAs a test scene and
// openScene it again (timed), verify object count and a transform sample.
// Test scenes are deleted (deleteScene) and the studio cleared at the end.
//
// Picking is NOT tested here (recorded as such in the JSON).
//
// Draw-call assertion: with InstancedMesh the renderer calls must stay far
// below one-call-per-instance — asserted < 200 for counts >= 1000. The raw
// numbers are always reported as measured, pass or fail.
//
// WARNING: clears the current studio scene; run with a disposable scene open.
//
// Usage: node scripts/validate-scale.mjs [--counts 500,1000,2000]
//        [--entry bistrobar.dff] [--process gta-sa-mp-object-explorer]
// Exit codes: 0 pass · 1 assertion failed · 2 CDP prerequisite missing.

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  VALIDATION_DIR,
  connectCdp,
  gotoStudio,
  parseFlags,
  runMain,
  sleep,
  writeJson,
} from "./lib-cdp.mjs";

const USAGE = `validate-scale.mjs — benchmark skala mapping 500/1000/2000 (CDP)

Usage:
  node scripts/validate-scale.mjs [flags]

Flags:
  --counts <list>     Daftar jumlah objek, pisah koma (default 500,1000,2000)
  --entry <name>      Entry DFF yang diduplikasi (default bistrobar.dff)
  --spacing <n>       Jarak antar instance (default 8)
  --process <name>    Nama proses aplikasi untuk working set di Windows
                      (default gta-sa-mp-object-explorer, tanpa .exe)
${CDP_USAGE}

PERINGATAN: scene studio yang sedang terbuka dibersihkan; scene uji dihapus
setelah benchmark. Picking TIDAK diuji di script ini.
Hasil: validation/scale-validation.json + validation/scale-<count terbesar>.png.
Assert: draw calls < 200 untuk count >= 1000 (InstancedMesh).`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    counts: { type: "string", default: "500,1000,2000" },
    entry: { type: "string", default: "bistrobar.dff" },
    spacing: { type: "number", default: 8 },
    process: { type: "string", default: "gta-sa-mp-object-explorer" },
  },
  USAGE,
);

const counts = flags.counts.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
if (counts.length === 0) {
  console.error(`--counts tidak valid: ${flags.counts}`);
  process.exit(2);
}

/** Working set via PowerShell Get-Process. Null + reason, never throws. */
function workingSet(processName) {
  if (process.platform !== "win32") {
    return { bytes: null, processes: [], reason: `bukan Windows (platform=${process.platform})` };
  }
  const safeName = processName.replace(/[^A-Za-z0-9._-]/g, "");
  const script =
    `Get-Process -Name '${safeName}' -ErrorAction SilentlyContinue | ` +
    `Select-Object Id,ProcessName,WorkingSet64 | ConvertTo-Json -Compress`;
  const res = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    timeout: 15000,
    windowsHide: true,
  });
  if (res.error) return { bytes: null, processes: [], reason: `PowerShell gagal: ${res.error.message}` };
  const out = (res.stdout ?? "").trim();
  if (!out) {
    return {
      bytes: null,
      processes: [],
      reason: `proses '${processName}' tidak ditemukan via Get-Process (nama salah? pakai --process)`,
    };
  }
  try {
    const parsed = JSON.parse(out);
    const list = (Array.isArray(parsed) ? parsed : [parsed]).map((p) => ({
      pid: p.Id,
      name: p.ProcessName,
      workingSetBytes: p.WorkingSet64,
    }));
    return { bytes: list.reduce((sum, p) => sum + (p.workingSetBytes ?? 0), 0), processes: list, reason: null };
  } catch (error) {
    return { bytes: null, processes: [], reason: `output Get-Process tidak ter-parse: ${error.message}` };
  }
}

await runMain("validate-scale", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const rows = [];
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    for (const n of counts) {
      const row = { count: n, failures: [] };
      rows.push(row);
      let savedId = null;
      try {
        const bench = await cdp.eval(`(async () => {
          const d = window.__objectExplorerStudio;
          d.clearScene();
          const t0 = performance.now();
          const ids = await d.addMany(${JSON.stringify(flags.entry)}, ${n}, { modelId: null, spacing: ${flags.spacing} });
          await d.loadTemplate(${JSON.stringify(flags.entry)});
          const addMs = performance.now() - t0;
          d.select([]);
          d.frame();
          await new Promise((r) => setTimeout(r, 500));
          const stats = d.stats();
          const measure = await d.measure(45);
          const items = d.items();
          const sampleIdx = [0, Math.floor(items.length / 2), items.length - 1];
          const sample = sampleIdx.map((i) => items[i]);
          const t1 = performance.now();
          const saved = await d.saveAs(${JSON.stringify(`Phase5 Scale ${n} ${stamp}`)});
          const saveMs = performance.now() - t1;
          const hierarchy = typeof d.hierarchyInfo === "function" ? d.hierarchyInfo() : null;
          return { added: ids.length, addMs, stats, measure, sample, saved, saveMs, objectCount: d.state().objectCount, hierarchy };
        })()`);
        savedId = bench.saved?.id ?? null;
        row.addMs = bench.addMs;
        row.stats = bench.stats;
        row.measure = bench.measure;
        row.saveMs = bench.saveMs;
        row.savedScene = bench.saved;
        row.workingSet = workingSet(flags.process);
        if (bench.added !== n || bench.objectCount !== n) {
          row.failures.push(`count ${n}: added=${bench.added} objectCount=${bench.objectCount}`);
        }
        const calls = bench.stats?.renderer?.calls;
        row.drawCalls = calls ?? null;
        // P6-5: hierarchy is virtualized — logical total must stay correct
        // while rendered DOM rows stay bounded (was: every row in DOM).
        row.hierarchy = bench.hierarchy;
        if (!bench.hierarchy || bench.hierarchy.logicalItems !== n) {
          row.failures.push(
            `count ${n}: hierarchy logicalItems=${bench.hierarchy?.logicalItems} (debug hook hierarchyInfo hilang?)`,
          );
        } else if (n >= 1000 && !(bench.hierarchy.renderedRows < 200)) {
          row.failures.push(
            `count ${n}: hierarchy renderedRows=${bench.hierarchy.renderedRows} tidak < 200 — virtualisasi tidak efektif`,
          );
        }
        if (n >= 1000 && !(typeof calls === "number" && calls < 200)) {
          row.failures.push(
            `count ${n}: draw calls ${calls} tidak < 200 — InstancedMesh tidak efektif / belum aktif`,
          );
        }
        if (n === Math.max(...counts)) {
          await sleep(400);
          screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, `scale-${n}.png`));
          row.screenshot = screenshot;
        }
        if (!savedId) {
          row.failures.push(`count ${n}: saveAs gagal (${JSON.stringify(bench.saved)})`);
        } else {
          const reload = await cdp.eval(`(async () => {
            const d = window.__objectExplorerStudio;
            d.clearScene();
            const t = performance.now();
            await d.openScene(${savedId});
            await d.loadTemplate(${JSON.stringify(flags.entry)});
            const loadMs = performance.now() - t;
            const items = d.items();
            const sampleIdx = [0, Math.floor(items.length / 2), items.length - 1];
            return {
              loadMs,
              objectCount: d.state().objectCount,
              visuals: d.stats().visuals,
              sample: sampleIdx.map((i) => items[i]),
            };
          })()`);
          row.loadMs = reload.loadMs;
          row.reloadedCount = reload.objectCount;
          row.reloadedVisuals = reload.visuals;
          if (reload.objectCount !== n) {
            row.failures.push(`count ${n}: setelah openScene objectCount=${reload.objectCount}`);
          }
          // Transform sample must survive save/reopen (compare by position in
          // list; instanceName included so a reordered list is visible).
          bench.sample.forEach((before, i) => {
            const after = reload.sample[i];
            const keys = ["x", "y", "z", "rx", "ry", "rz", "sx", "sy", "sz"];
            const mismatch = keys.filter((k) => Math.abs((before?.[k] ?? NaN) - (after?.[k] ?? NaN)) > 1e-3);
            if (!after || mismatch.length > 0) {
              row.failures.push(
                `count ${n}: sampel transform ${i} berubah setelah reopen (${mismatch.join(",") || "hilang"})`,
              );
            }
          });
          row.sampleBefore = bench.sample;
          row.sampleAfter = reload.sample;
        }
      } catch (error) {
        row.failures.push(`count ${n}: ${error?.message ?? error}`);
      } finally {
        if (savedId) {
          try {
            await cdp.eval(`window.__objectExplorerStudio.deleteScene(${savedId})`);
            row.testSceneDeleted = true;
          } catch (error) {
            row.testSceneDeleted = false;
            row.failures.push(`count ${n}: deleteScene(${savedId}) gagal: ${error?.message ?? error}`);
          }
        }
        try {
          await cdp.eval(`window.__objectExplorerStudio.clearScene()`);
        } catch {
          // best-effort cleanup
        }
      }
      failures.push(...row.failures);
      console.log(
        `${row.failures.length === 0 ? "ok  " : "FAIL"} count=${n} ` +
          `calls=${row.drawCalls} triangles=${row.stats?.renderer?.triangles} ` +
          `fps=${row.measure ? Math.round(row.measure.fps) : "-"} renderMs=${row.measure?.renderMs?.toFixed(2)} ` +
          `heapMB=${row.stats?.memory ? (row.stats.memory.usedJSHeapSize / 1048576).toFixed(1) : "-"} ` +
          `workingSetMB=${row.workingSet?.bytes ? (row.workingSet.bytes / 1048576).toFixed(1) : `null (${row.workingSet?.reason})`} ` +
          `saveMs=${row.saveMs?.toFixed(0)} loadMs=${row.loadMs?.toFixed(0)}`,
      );
      for (const f of row.failures) console.error(`     ${f}`);
    }

    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      spacing: flags.spacing,
      counts,
      pickingTested: false,
      pickingNote: "Picking instance ter-instancing tidak diuji di script ini.",
      drawCallAssertion: "calls < 200 untuk count >= 1000",
      screenshot,
      rows,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(resolve(VALIDATION_DIR, "scale-validation.json"), report);
    console.log(JSON.stringify({ counts, failures: failures.length, json: jsonPath, screenshot: screenshot?.file ?? null }, null, 2));
    return failures.length > 0 ? 1 : 0;
  } finally {
    cdp.close();
  }
});
