// Phase 9 P9-4 — validasi Advanced Groups: rename grup, collapse/
// expand, aksi per grup (pilih, visibility, lock, duplicate, delete,
// ungroup), drag reorder objek dan grup dalam hierarchy virtual
// (Windows, via CDP port 9222, pola Phase 5-9).
//
// Yang dibuktikan run ini di WebView2 nyata:
//   - rename grup menolak nama kosong/sama/nama grup lain (tidak
//     menggabungkan diam-diam); anggota terkunci tetap di nama lama;
//   - collapse hanya state tampilan: baris logis menyusut, dokumen/
//     urutan/ekspor tidak berubah, filter mengabaikan collapse agar
//     hasil pencarian tetap terlihat, chevron DOM membuka lagi;
//   - aksi grup memilih/menyembunyikan/menduplikat/menghapus/ungroup
//     hanya anggota tidak terkunci, satu undo per operasi;
//   - drag HTML5 nyata (DragEvent + DataTransfer) pada baris objek
//     dan header grup mengubah urutan dokumen, undo mengembalikan;
//   - grup beranggota terkunci menolak dipindah utuh;
//   - scene besar (default 5000) satu grup ter-collapse = 1 baris
//     logis, DOM tetap terbatas.
// Yang TIDAK dibuktikan: drag mouse fisik Bent (event sintetis di
// sini memakai jalur handler yang sama) dan prompt rename manual.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai.
//
// Usage: npm run validate:advanced-groups [-- --entry bistrobar.dff]
//        [--count 5000] [--structural-only]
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

const USAGE = `validate-advanced-groups.mjs — validasi P9-4 advanced groups (CDP)

Usage:
  npm run validate:advanced-groups [-- flags]

Flags:
  --entry <name>      Entry DFF yang diduplikasi (default bistrobar.dff)
  --count <n>         Jumlah objek scene besar (default 5000)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/advanced-groups-validation.json +
validation/advanced-groups.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    count: { type: "number", default: 5000 },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-advanced-groups", {
  "folder validation": VALIDATION_DIR,
});

if (!Number.isInteger(flags.count) || flags.count < 100) {
  console.error(`--count tidak valid: ${flags.count} (minimal 100)`);
  process.exit(2);
}

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry} count=${flags.count}`);
  console.log(
    "cek: rename grup + penolakan clash/kosong, collapse vs filter/ekspor, " +
      "aksi grup skip locked satu undo, drag HTML5 objek+grup, grup locked " +
      "menolak pindah, collapse scene besar 1 baris logis.",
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
function validationExpression(entry, count) {
  return `(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const checks = {};
    const notes = [];
    const item = (id) => d.items().find((it) => it.instanceId === id);
    const order = () => d.groupInfo().order;
    const sameOrder = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    d.setHierarchyVirtualization(true);
    d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
    d.clearScene();
    const ids = await d.addMany(${JSON.stringify(entry)}, 12, { modelId: null, spacing: 8 });
    await d.loadTemplate(${JSON.stringify(entry)});
    d.frame();
    await sleep(400);
    const [a, b, c, e, f, g, h, i] = ids;

    // --- buat dua grup + rename
    d.select([a, b, c]);
    d.groupSelected();
    const autoGate = item(a).groupName;
    checks.renameGroup = d.renameGroup(autoGate, "Gate") === true &&
      item(a).groupName === "Gate" && item(c).groupName === "Gate";
    d.select([e, f]);
    d.groupSelected();
    const autoBar = item(e).groupName;
    d.renameGroup(autoBar, "Bar");
    checks.renameClashRefused = d.renameGroup("Gate", "bar") === false &&
      item(a).groupName === "Gate";
    checks.renameEmptyRefused = d.renameGroup("Gate", "   ") === false &&
      item(a).groupName === "Gate";

    // --- anggota terkunci dilewati aksi grup
    d.setLocked([c], true);
    d.selectGroup("Gate");
    checks.selectGroupSkipsLocked =
      JSON.stringify(d.state().selected.slice().sort()) ===
      JSON.stringify([a, b].sort());
    d.toggleGroupVisibility("Gate");
    checks.groupVisibilitySkipsLocked =
      item(a).visible === false && item(b).visible === false && item(c).visible === true;
    d.toggleGroupVisibility("Gate");
    checks.groupVisibilityShowsAgain = item(a).visible === true && item(b).visible === true;
    checks.renameSkipsLocked = d.renameGroup("Gate", "Pagar") === true &&
      item(a).groupName === "Pagar" && item(c).groupName === "Gate";
    d.undo();
    checks.renameUndoOneStep = item(a).groupName === "Gate" && item(c).groupName === "Gate";

    // --- duplicate / delete / ungroup per grup, satu undo
    const countBeforeDup = d.state().objectCount;
    const copies = d.duplicateGroup("Bar");
    checks.duplicateGroup = copies.length === 2 &&
      d.state().objectCount === countBeforeDup + 2 &&
      copies.every((id) => item(id).groupName === "Bar copy") &&
      JSON.stringify(d.state().selected.slice().sort()) ===
        JSON.stringify(copies.slice().sort());
    d.undo();
    checks.duplicateGroupUndo = d.state().objectCount === countBeforeDup &&
      copies.every((id) => item(id) === undefined);
    d.deleteGroup("Bar");
    checks.deleteGroup = item(e) === undefined && item(f) === undefined;
    d.undo();
    checks.deleteGroupUndo = item(e)?.groupName === "Bar" && item(f)?.groupName === "Bar";
    d.ungroupGroup("Gate");
    checks.ungroupSkipsLocked =
      item(a).groupName === "" && item(b).groupName === "" && item(c).groupName === "Gate";
    d.undo();
    checks.ungroupUndo = item(a).groupName === "Gate" && item(b).groupName === "Gate";

    // --- drag reorder lewat debug hook (jalur yang sama dengan drop)
    const order0 = order();
    checks.moveItemOntoGroupHead = d.moveItemInHierarchy(g, { group: "Gate" }, "after") === true &&
      item(g).groupName === "Gate" &&
      order().indexOf(g) === order().indexOf(c) + 1;
    d.undo();
    checks.moveItemUndo = sameOrder(order(), order0) && item(g).groupName === "";
    checks.moveItemOntoUngrouped = d.moveItemInHierarchy(a, { itemId: h }, "after") === true &&
      item(a).groupName === "" && order().indexOf(a) === order().indexOf(h) + 1;
    d.undo();
    checks.moveGroupBefore = d.moveGroupInHierarchy("Bar", { group: "Gate" }, "before") === true &&
      order().indexOf(e) < order().indexOf(a);
    d.undo();
    checks.moveGroupUndo = sameOrder(order(), order0);
    checks.moveLockedGroupRefused =
      d.moveGroupInHierarchy("Gate", { group: "Bar" }, "after") === false &&
      sameOrder(order(), order0);
    checks.moveLockedItemRefused =
      d.moveItemInHierarchy(c, { itemId: h }, "after") === false && sameOrder(order(), order0);

    // --- collapse: tampilan saja, filter mengabaikannya
    const exportBefore = d.exportPawn("streamer", "all").code;
    const rowsBefore = d.hierarchyInfo().logicalRows;
    d.setGroupCollapsed("Gate", true);
    let info = d.hierarchyInfo();
    checks.collapseShrinksRows = info.logicalRows === rowsBefore - 3 &&
      info.collapsedGroups.includes("Gate") && sameOrder(order(), order0);
    checks.collapseExportUnchanged = d.exportPawn("streamer", "all").code === exportBefore;
    d.scrollHierarchyTo(0);
    await sleep(100);
    const chevron = document.querySelector(
      '[data-hier-group="Gate"][data-hier-action="group-collapse"]');
    checks.collapseChevronRendered = chevron !== null &&
      chevron.getAttribute("aria-expanded") === "false";
    info = d.setHierarchyFilter({ query: item(a).instanceName, visibleOnly: false, lockedOnly: false });
    checks.filterOverridesCollapse = info.renderedRows >= 1 &&
      info.collapsedGroups.includes("Gate");
    d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
    d.scrollHierarchyTo(0);
    await sleep(100);
    document.querySelector('[data-hier-group="Gate"][data-hier-action="group-collapse"]')?.click();
    await sleep(50);
    checks.chevronExpands = !d.hierarchyInfo().collapsedGroups.includes("Gate") &&
      d.hierarchyInfo().logicalRows === rowsBefore;

    // --- drag HTML5 sintetis pada baris + header (handler nyata)
    d.scrollHierarchyTo(0);
    await sleep(100);
    const dragBetween = (sourceEl, targetEl, fraction) => {
      const rect = targetEl.getBoundingClientRect();
      const clientY = rect.top + rect.height * fraction;
      const dt = new DataTransfer();
      sourceEl.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
      targetEl.dispatchEvent(new DragEvent("dragover", {
        bubbles: true, cancelable: true, dataTransfer: dt, clientY,
      }));
      targetEl.dispatchEvent(new DragEvent("drop", {
        bubbles: true, cancelable: true, dataTransfer: dt, clientY,
      }));
      sourceEl.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
    };
    const rowH = document.querySelector('[data-hier-id="' + h + '"][data-hier-action="row"]');
    const rowI = document.querySelector('[data-hier-id="' + i + '"][data-hier-action="row"]');
    checks.dragRowsRendered = rowH !== null && rowI !== null &&
      rowH.getAttribute("draggable") === "true";
    if (rowH && rowI) {
      dragBetween(rowH, rowI, 0.9);
      await sleep(50);
      checks.html5ItemDragReorders = order().indexOf(h) === order().indexOf(i) + 1;
      d.undo();
      checks.html5ItemDragUndo = sameOrder(order(), order0);
    }
    d.scrollHierarchyTo(0);
    await sleep(100);
    const headBar = document.querySelector('[data-hier-group="Bar"][data-hier-action="group-head"]');
    const headGate = document.querySelector('[data-hier-group="Gate"][data-hier-action="group-head"]');
    checks.dragHeadsRendered = headBar !== null && headGate !== null &&
      headBar.getAttribute("draggable") === "true";
    if (headBar && headGate) {
      dragBetween(headBar, headGate, 0.1);
      await sleep(50);
      checks.html5GroupDragReorders = order().indexOf(e) < order().indexOf(a);
      d.undo();
      checks.html5GroupDragUndo = sameOrder(order(), order0);
    }
    notes.push("urutan akhir sama dengan awal: " + sameOrder(order(), order0));

    // --- scene besar: satu grup ter-collapse tetap virtual
    d.clearScene();
    d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
    const bigIds = await d.addMany(${JSON.stringify(entry)}, ${count}, { modelId: null, spacing: 8 });
    await d.loadTemplate(${JSON.stringify(entry)});
    d.select(bigIds);
    d.groupSelected();
    const bigGroup = item(bigIds[0]).groupName;
    const t0 = performance.now();
    d.setGroupCollapsed(bigGroup, true);
    const collapseMs = performance.now() - t0;
    info = d.hierarchyInfo();
    checks.bigCollapsedOneRow = info.logicalRows === 1 && info.renderedRows === 0 &&
      info.renderedGroupHeads === 1 && info.renderedElements < 200;
    d.setGroupCollapsed(bigGroup, false);
    info = d.hierarchyInfo();
    const renderMs = d.measureHierarchyRender();
    checks.bigExpandedVirtual = info.logicalRows === ${count} + 1 &&
      info.renderedRows < 200 && info.renderedElements < 2000;
    d.setGroupCollapsed(bigGroup, true);
    await sleep(200);

    return {
      checks,
      notes,
      measurements: {
        count: ${count},
        collapseMs,
        renderMs,
        renderedRows: d.hierarchyInfo().renderedRows,
        renderedElements: d.hierarchyInfo().renderedElements,
      },
    };
  })()`;
}

await runMain("validate-advanced-groups", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.groupInfo === "function" &&
        typeof window.__objectExplorerStudio.renameGroup === "function" &&
        typeof window.__objectExplorerStudio.moveGroupInHierarchy === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook groupInfo/renameGroup/moveGroupInHierarchy tidak ada — build aplikasi " +
          "belum memuat P9-4. Build ulang aplikasi dari branch ini lalu ulangi. " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry, flags.count)),
      180000,
      "validasi advanced groups",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    const m = result.measurements ?? {};
    console.log(
      `scene besar: count=${m.count} collapse=${m.collapseMs?.toFixed(1)}ms ` +
        `render=${m.renderMs?.toFixed(1)}ms rows=${m.renderedRows} elements=${m.renderedElements}`,
    );
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "advanced-groups.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      count: flags.count,
      method:
        "CDP WebView2: rename grup + penolakan clash/kosong, collapse vs filter/ekspor, " +
        "aksi grup skip locked satu undo, drag HTML5 sintetis objek+grup, grup locked " +
        "menolak pindah, collapse scene besar 1 baris logis. Scene studio dibersihkan.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "advanced-groups-validation.json"),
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
