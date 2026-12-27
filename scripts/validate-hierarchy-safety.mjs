// Phase 9 P9-1 — validasi Hierarchy Safety: lock objek + pencarian/
// filter hierarchy (Windows, via CDP port 9222, pola Phase 5-8).
//
// Yang dibuktikan run ini di WebView2 nyata:
//   - objek terkunci tidak bisa dipilih (debug select + klik baris
//     hierarchy), digeser (transform), di-rename, visibility-nya
//     diubah, materialnya diubah, diduplikat, atau dihapus;
//   - lock/unlock undo/redo benar, termasuk seleksi yang pulih;
//   - lock grup mengunci/membuka semua anggota grup;
//   - filter nama/Model ID/grup, visible-only, locked-only benar dan
//     seleksi tidak rusak oleh filter;
//   - status locked tersimpan: scene disimpan, dibuka ulang, locked
//     tetap, lalu scene uji dihapus lagi;
//   - scene besar (default 5000) terfilter tetap virtual
//     (baris ter-render < 200) dan render hierarchy terukur.
// Yang TIDAK dibuktikan di sini: picking viewport dengan mouse nyata
// (pickAt headless tercakup test-hierarchy.mjs; klik nyata Bent di
// viewport tetap bukti manual) dan ekspor objek terkunci (perlu
// --model-id nyata; tanpa itu cek ekspor dilewati berlabel).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Scene uji simpan/muat dibuat
// dengan nama unik lalu dihapus script.
//
// Usage: npm run validate:hierarchy-safety [-- --entry bistrobar.dff]
//        [--count 5000] [--model-id <id nyata>] [--structural-only]
// Exit: 0 lulus · 1 asersi gagal · 2 prasyarat tidak ada (tanpa laporan).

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

const USAGE = `validate-hierarchy-safety.mjs — validasi P9-1 lock + filter hierarchy (CDP)

Usage:
  npm run validate:hierarchy-safety [-- flags]

Flags:
  --entry <name>      Entry DFF yang diduplikasi (default bistrobar.dff)
  --count <n>         Jumlah objek scene besar (default 5000)
  --model-id <n>      Model ID nyata untuk cek ekspor objek terkunci
                      (default 0 = cek ekspor dilewati berlabel)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/hierarchy-safety-validation.json +
validation/hierarchy-safety.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    count: { type: "number", default: 5000 },
    "model-id": { type: "number", default: 0 },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-hierarchy-safety", {
  "folder validation": VALIDATION_DIR,
});

if (!Number.isInteger(flags.count) || flags.count < 100) {
  console.error(`--count tidak valid: ${flags.count} (minimal 100)`);
  process.exit(2);
}

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(
    `rencana: entry=${flags.entry} count=${flags.count} modelId=${flags["model-id"] || "dilewati"}`,
  );
  console.log(
    "cek: lock menolak select/transform/rename/visibility/material/duplicate/delete, " +
      "undo/redo lock, lock grup, filter nama/model/grup/visible/locked, " +
      "simpan-muat locked, filter scene besar tetap virtual.",
  );
  process.exit(0);
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`timeout ${ms} ms: ${label}`)), ms),
    ),
  ]);
}

/** In-page validation. Returns checks + measurements only. */
function validationExpression(entry, count, modelId) {
  return `(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const checks = {};
    const notes = [];
    const item = (id) => d.items().find((it) => it.instanceId === id);

    d.setHierarchyVirtualization(true);
    d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
    d.clearScene();
    const ids = await d.addMany(${JSON.stringify(entry)}, 12, {
      modelId: ${modelId > 0 ? modelId : "null"},
      spacing: 8,
    });
    await d.loadTemplate(${JSON.stringify(entry)});
    d.frame();
    await sleep(400);
    const [a, b, c, e] = ids;

    // --- lock menolak semua jalur edit
    d.select([a]);
    d.lockSelected();
    checks.lockDeselects = item(a).locked === true && d.state().selected.length === 0;
    d.select([a]);
    checks.lockedNotSelectable = d.state().selected.length === 0;
    const ax = item(a).x;
    checks.lockedTransformRefused = d.transform(a, { x: ax + 50 }) === false && item(a).x === ax;
    checks.lockedRenameRefused = d.rename(a, "Nama Baru") === false && item(a).instanceName !== "Nama Baru";
    const aVisible = item(a).visible;
    d.toggleVisible(a);
    checks.lockedVisibilityRefused = item(a).visible === aVisible;
    checks.lockedMaterialRefused = d.setMaterials(a, [{
      slot: 0, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0xffff0000,
    }]) === false && (item(a).materials ?? []).length === 0;
    const countBefore = d.state().objectCount;
    d.duplicateSelected();
    d.deleteSelected();
    checks.lockedDuplicateDeleteRefused = d.state().objectCount === countBefore && item(a) !== undefined;

    // Klik baris hierarchy terkunci tidak mengubah seleksi.
    d.select([b]);
    d.scrollHierarchyTo(0);
    await sleep(100);
    const lockedRow = document.querySelector('[data-hier-id="' + a + '"][data-hier-action="row"]');
    const lockBtn = document.querySelector('[data-hier-id="' + a + '"][data-hier-action="lock"]');
    checks.lockedRowRendered = lockedRow !== null && lockBtn?.getAttribute("aria-pressed") === "true";
    if (lockedRow) lockedRow.click();
    await sleep(50);
    checks.lockedRowClickKeepsSelection =
      JSON.stringify(d.state().selected) === JSON.stringify([b]);

    // --- undo/redo lock + seleksi pulih
    d.select([b]);
    d.toggleLock(b);
    checks.toggleLockLocks = item(b).locked === true && d.state().selected.length === 0;
    d.undo();
    checks.undoLockRestoresSelection = item(b).locked === false && d.state().selected.includes(b);
    d.redo();
    checks.redoLockRelocks = item(b).locked === true && d.state().selected.length === 0;
    d.undo();

    // --- lock grup
    d.select([c, e]);
    d.groupSelected();
    // d.items() memetakan lewat rowFromItem: field grupnya groupName,
    // bukan group (group hanya ada di SceneItem internal). Memakai
    // .group menghasilkan undefined dan toggleGroupLock(undefined)
    // tidak menemukan anggota — penyebab FAIL groupLockAll run pertama.
    const groupName = item(c).groupName;
    checks.groupCreated = typeof groupName === "string" && groupName !== "" &&
      item(e).groupName === groupName;
    d.toggleGroupLock(groupName);
    checks.groupLockAll = item(c).locked === true && item(e).locked === true &&
      d.state().selected.length === 0;
    notes.push("grup " + groupName + ": c.locked=" + item(c).locked +
      " e.locked=" + item(e).locked + " terpilih=" + d.state().selected.length);
    d.toggleGroupLock(groupName);
    checks.groupUnlockAll = item(c).locked === false && item(e).locked === false;

    // --- filter hierarchy
    d.select([b]);
    let info = d.setHierarchyFilter({ query: item(a).instanceName, visibleOnly: false, lockedOnly: false });
    checks.filterByName = info.filteredItems >= 1 && info.renderedRows >= 1 &&
      d.state().selected.includes(b);
    info = d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: true });
    checks.filterLockedOnly = info.filteredItems === 1 && info.lockedCount === 1;
    d.toggleVisible(b);
    info = d.setHierarchyFilter({ query: "", visibleOnly: true, lockedOnly: false });
    checks.filterVisibleOnly = info.filteredItems === d.state().objectCount - 1;
    d.toggleVisible(b);
    info = d.setHierarchyFilter({ query: "tidak-ada-objek-ini", visibleOnly: false, lockedOnly: false });
    checks.filterNoMatch = info.filteredItems === 0 && info.renderedRows === 0;
    info = d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
    checks.filterCleared = info.filteredItems === d.state().objectCount;

    // --- ekspor objek terkunci (hanya dengan Model ID nyata)
    if (${modelId > 0 ? "true" : "false"}) {
      const exported = d.exportPawn("streamer", "all");
      checks.lockedStillExported = exported.exported === d.state().objectCount;
    } else {
      notes.push("cek ekspor dilewati: --model-id tidak diberikan");
    }

    // --- simpan / muat ulang: locked persisten (migrasi 0014)
    const sceneName = "P9-1 Hierarchy Safety " + Date.now();
    const saved = await d.saveAs(sceneName);
    checks.saveAsOk = saved !== null && typeof saved.id === "number";
    if (saved) {
      const opened = await d.openScene(saved.id);
      checks.reloadLockedPreserved = opened === true && item(a)?.locked === true &&
        d.hierarchyInfo().lockedCount === 1;
      await d.deleteScene(saved.id);
      notes.push("scene uji " + saved.id + " dihapus lagi");
    }

    // --- scene besar: filter tetap virtual
    d.clearScene();
    d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
    const bigIds = await d.addMany(${JSON.stringify(entry)}, ${count}, { modelId: null, spacing: 8 });
    await d.loadTemplate(${JSON.stringify(entry)});
    d.setLocked(bigIds.filter((_, i) => i % 100 === 0), true);
    const t0 = performance.now();
    info = d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: true });
    const filterMs = performance.now() - t0;
    const expectedLocked = bigIds.filter((_, i) => i % 100 === 0).length;
    checks.bigLockedOnly = info.filteredItems === expectedLocked && info.renderedRows < 200;
    info = d.setHierarchyFilter({ query: ${JSON.stringify(entry.replace(/\.dff$/i, ""))}, visibleOnly: false, lockedOnly: false });
    checks.bigQueryVirtual = info.filteredItems === ${count} && info.renderedRows < 200 &&
      info.renderedElements < 2000;
    const renderMs = d.measureHierarchyRender();
    d.scrollHierarchyTo(info.totalHeight / 2);
    const scrollBefore = d.hierarchyInfo().scrollTop;
    d.select([bigIds[1], bigIds[2]]);
    checks.bigScrollSurvivesMultiSelect =
      Math.abs(d.hierarchyInfo().scrollTop - scrollBefore) <= 1;
    d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: true });
    await sleep(200);

    return {
      checks,
      notes,
      measurements: {
        count: ${count},
        expectedLocked,
        filterMs,
        renderMs,
        renderedRows: d.hierarchyInfo().renderedRows,
        renderedElements: d.hierarchyInfo().renderedElements,
      },
    };
  })()`;
}

await runMain("validate-hierarchy-safety", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.toggleLock === "function" &&
        typeof window.__objectExplorerStudio.setHierarchyFilter === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook toggleLock/setHierarchyFilter tidak ada — build aplikasi belum memuat P9-1. " +
          "Build ulang aplikasi dari branch ini lalu ulangi. Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry, flags.count, flags["model-id"])),
      180000,
      "validasi hierarchy safety",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    const m = result.measurements ?? {};
    console.log(
      `scene besar: count=${m.count} locked=${m.expectedLocked} ` +
        `filter=${m.filterMs?.toFixed(1)}ms render=${m.renderMs?.toFixed(1)}ms ` +
        `rows=${m.renderedRows} elements=${m.renderedElements}`,
    );
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "hierarchy-safety.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      count: flags.count,
      modelId: flags["model-id"] || null,
      method:
        "CDP WebView2: lock menolak select/transform/rename/visibility/material/duplicate/delete, " +
        "undo/redo lock, lock grup, filter hierarchy, simpan-muat locked (scene uji dihapus), " +
        "filter scene besar tetap virtual. Scene studio dibersihkan, tidak ada scene pengguna disimpan.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "hierarchy-safety-validation.json"),
      report,
    );
    console.log(
      JSON.stringify(
        { failures: failures.length, json: jsonPath, screenshot: screenshot?.file ?? null },
        null,
        2,
      ),
    );
    console.log(failures.length === 0 ? "LULUS (exit 0)" : "GAGAL (exit 1)");
    return failures.length > 0 ? 1 : 0;
  } finally {
    try {
      await cdp.eval(
        `window.__objectExplorerStudio.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
         window.__objectExplorerStudio.clearScene();`,
      );
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
