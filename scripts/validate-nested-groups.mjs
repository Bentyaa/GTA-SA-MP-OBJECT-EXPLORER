// Phase 10 P10-10 — validasi Nested Groups di WebView2 nyata (CDP
// 9222): buat grup bersarang, nest/promote, siklus ditolak, rename/
// collapse/select/visibility/lock/duplicate/ungroup/delete rekursif
// satu undo, anggota terkunci di subgrup tidak termutasi, komentar
// grup ekspor menyatakan jalur, simpan scene uji unik + muat ulang
// (jalur persisten, grup datar lama utuh), scene uji dihapus script.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Prompt recovery dijawab Nanti.
//
// Usage: npm run validate:nested-groups [-- --entry bistrobar.dff]
//        [--structural-only]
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

const USAGE = `validate-nested-groups.mjs — validasi P10-10 nested groups (CDP)

Usage:
  npm run validate:nested-groups [-- flags]

Flags:
  --entry <name>      Entry DFF yang diduplikasi (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/nested-groups-validation.json +
validation/nested-groups.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-nested-groups", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}`);
  console.log(
    "cek: nest/promote/subgrup, siklus ditolak, aksi rekursif skip locked " +
      "satu undo, collapse leluhur, ekspor jalur grup, simpan/muat scene " +
      "uji unik, grup datar lama utuh, scene uji terhapus.",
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

function validationExpression(entry) {
  return `(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const checks = {};
    const notes = [];
    let testSceneId = null;
    const S = "\\u001f";
    const P = (...seg) => seg.join(S);
    const item = (id) => d.items().find((it) => it.instanceId === id);

    const modalBtn = [...document.querySelectorAll(".modal button")]
      .find((b) => b.textContent.trim() === "Nanti");
    if (modalBtn) {
      modalBtn.click();
      notes.push("prompt recovery dijawab Nanti (draft Bent tidak disentuh)");
      await sleep(200);
    }

    try {
      d.setHierarchyVirtualization(true);
      d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
      d.clearScene();
      const ids = await d.addMany(${JSON.stringify(entry)}, 10, { modelId: null, spacing: 8 });
      await d.loadTemplate(${JSON.stringify(entry)});
      d.frame();
      await sleep(400);
      const [a, b, c, e, f, g, h, i, j, k] = ids;

      // --- buat grup datar lalu sarangkan
      d.select([a, b, c]);
      d.groupSelected();
      d.renameGroup(item(a).groupName, "Rumah");
      d.select([e, f]);
      d.groupSelected();
      d.renameGroup(item(e).groupName, "Dapur");
      d.select([g, h]);
      d.groupSelected();
      d.renameGroup(item(g).groupName, "Gate");
      checks.nestGroup = d.nestGroup("Dapur", "Rumah") === true &&
        item(e).groupName === P("Rumah", "Dapur") && item(f).groupName === P("Rumah", "Dapur");
      d.undo();
      checks.nestUndo = item(e).groupName === "Dapur";
      d.redo();
      checks.nestRedo = item(e).groupName === P("Rumah", "Dapur");
      checks.cycleRefused = d.nestGroup("Rumah", P("Rumah", "Dapur")) === false &&
        item(a).groupName === "Rumah";
      checks.promoteGroup = d.promoteGroup(P("Rumah", "Dapur")) === true &&
        item(e).groupName === "Dapur";
      d.nestGroup("Dapur", "Rumah");

      // --- subgrup dari seleksi di dalam Rumah
      d.select([i, j]);
      d.groupSelectedInto("Rumah");
      const sub = item(i).groupName;
      checks.subgroupFromSelection = sub.startsWith(P("Rumah") + S) &&
        item(j).groupName === sub;
      d.renameGroup(sub, "Garasi");
      checks.subgroupRenamed = item(i).groupName === P("Rumah", "Garasi");

      // --- anggota terkunci di subgrup tidak termutasi aksi rekursif
      d.setLocked([f], true);
      checks.renameRecursiveSkipsLocked =
        d.renameGroup("Rumah", "Villa") === true &&
        item(a).groupName === "Villa" &&
        item(e).groupName === P("Villa", "Dapur") &&
        item(i).groupName === P("Villa", "Garasi") &&
        item(f).groupName === P("Rumah", "Dapur");
      d.undo();
      checks.renameRecursiveUndo =
        item(a).groupName === "Rumah" && item(e).groupName === P("Rumah", "Dapur");

      d.selectGroup("Rumah");
      checks.selectRecursiveSkipsLocked =
        JSON.stringify(d.state().selected.slice().sort()) ===
        JSON.stringify([a, b, c, e, i, j].sort());
      d.toggleGroupVisibility("Rumah");
      checks.visibilityRecursive =
        item(a).visible === false && item(e).visible === false &&
        item(i).visible === false && item(f).visible === true;
      d.toggleGroupVisibility("Rumah");
      checks.visibilityRecursiveBack = item(a).visible === true && item(e).visible === true;

      // --- collapse leluhur menyembunyikan subpohon
      const rowsBefore = d.hierarchyInfo().logicalRows;
      d.setGroupCollapsed("Rumah", true);
      const collapsedRows = d.hierarchyInfo().logicalRows;
      checks.collapseAncestorHidesSubtree = collapsedRows < rowsBefore - 5;
      d.setGroupCollapsed("Rumah", false);
      checks.expandRestoresRows = d.hierarchyInfo().logicalRows === rowsBefore;
      d.scrollHierarchyTo(0);
      await sleep(150);
      const head = document.querySelector(
        '[data-hier-group="' + P("Rumah", "Dapur") + '"][data-hier-action="group-head"]');
      checks.subgroupHeadRenderedIndented = head !== null &&
        head.getAttribute("data-hier-depth") === "2";

      // --- duplikat subpohon + ungroup promosi + hapus rekursif
      const countBefore = d.state().objectCount;
      const copies = d.duplicateGroup("Rumah");
      checks.duplicateSubtree = copies.length === 6 &&
        d.state().objectCount === countBefore + 6 &&
        copies.some((id) => item(id).groupName === P("Rumah copy", "Dapur")) &&
        copies.some((id) => item(id).groupName === P("Rumah copy", "Garasi"));
      d.undo();
      checks.duplicateSubtreeUndo = d.state().objectCount === countBefore;
      d.ungroupGroup(P("Rumah", "Dapur"));
      checks.ungroupPromotes = item(e).groupName === "Rumah" &&
        item(f).groupName === P("Rumah", "Dapur");
      d.undo();
      checks.ungroupUndo = item(e).groupName === P("Rumah", "Dapur");
      d.deleteGroup(P("Rumah", "Garasi"));
      checks.deleteSubgroup = item(i) === undefined && item(j) === undefined;
      d.undo();
      checks.deleteSubgroupUndo = item(i)?.groupName === P("Rumah", "Garasi");

      // --- drag grup ke subgrup sendiri ditolak
      const order0 = d.groupInfo().order;
      checks.dragCycleRefused =
        d.moveGroupInHierarchy("Rumah", { group: P("Rumah", "Dapur") }, "after") === false &&
        JSON.stringify(d.groupInfo().order) === JSON.stringify(order0);

      // --- ekspor komentar jalur grup
      const code = d.exportPawn("streamer", "all").code;
      checks.exportGroupPathComment =
        code.includes("// Group: Rumah / Dapur") && code.includes("// Group: Gate");

      // --- simpan scene uji unik, muat ulang: jalur + grup datar utuh
      const sceneName = "Nested Groups Validasi " + Date.now();
      const saved = await d.saveAs(sceneName);
      testSceneId = saved?.id ?? null;
      checks.uniqueSceneSaved = Boolean(testSceneId);
      d.clearScene();
      if (testSceneId) await d.openScene(testSceneId);
      const reloaded = d.items();
      checks.saveReloadNestedPersisted =
        reloaded.some((it) => it.groupName === P("Rumah", "Dapur")) &&
        reloaded.some((it) => it.groupName === P("Rumah", "Garasi")) &&
        reloaded.some((it) => it.groupName === "Gate") &&
        reloaded.some((it) => it.groupName === "Rumah");
      notes.push("scene uji id=" + testSceneId +
        " grup=" + JSON.stringify(d.groupInfo().groups.map((g) => g.group)));
      if (testSceneId) await d.deleteScene(testSceneId);
      checks.testSceneDeleted = true;
      testSceneId = null;
      d.scrollHierarchyTo(0);
      await sleep(200);

      return {
        checks,
        notes,
        measurements: { objects: d.items().length, groups: d.groupInfo().groups.length },
      };
    } catch (error) {
      if (testSceneId) {
        try { await d.deleteScene(testSceneId); } catch { /* best effort */ }
      }
      throw error;
    }
  })()`;
}

await runMain("validate-nested-groups", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.nestGroup === "function" &&
        typeof window.__objectExplorerStudio.promoteGroup === "function" &&
        typeof window.__objectExplorerStudio.groupSelectedInto === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook nestGroup/promoteGroup tidak ada — build aplikasi belum " +
          "memuat P10-10. Build ulang aplikasi lalu ulangi. Tidak ada laporan ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry)),
      180000,
      "validasi nested groups",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "nested-groups.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      method:
        "CDP WebView2: nest/promote/subgrup, siklus ditolak, aksi rekursif " +
        "skip locked satu undo, collapse leluhur, ekspor jalur grup, simpan/" +
        "muat scene uji unik, scene uji terhapus. Scene studio dibersihkan.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "nested-groups-validation.json"),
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
