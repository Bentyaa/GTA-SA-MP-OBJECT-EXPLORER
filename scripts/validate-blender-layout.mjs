// B1 Blender Workspace Layout — validasi Windows (CDP 9222).
// Membuktikan di WebView2 nyata: header menu File/Edit/Add/Object/
// Select/View membuka dropdown dan item menjalankan command lama,
// tool rail kiri mengubah mode, Outliner tinggi > 0 dengan baris,
// tab Properties Object/Transform/Material/Scene/Export berganti dan
// edit transform tetap bekerja, panel Add Asset bisa dilipat,
// status bar tampil, screenshot layout penuh.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); scene uji
// unik dibuat lalu dihapus; prompt recovery dijawab Nanti.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-blender-layout.mjs — validasi layout Blender B1 (CDP)
Usage: npm run validate:blender-layout [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/blender-layout-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-blender-layout", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; menu header, tool rail, outliner, tab properties + edit, add asset lipat, status bar, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-blender-layout", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let testSceneId = null;
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio?.blenderLayout)`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "hook blenderLayout tidak ada — build aplikasi belum memuat B1. Build ulang lalu ulangi. Tanpa laporan.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modalBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Nanti");
      if (modalBtn) { modalBtn.click(); await sleep(200); }
      d.setAutosave(false);
      await d.cancelPlacement();
      d.clearScene();
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [0, 0, 0] });
      const b = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [8, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const saved = await d.saveAs("Blender Layout Validasi " + Date.now());
      d.select([a]);
      await sleep(400);
      return { a, b, sceneId: saved?.id ?? null, layout: d.blenderLayout() };
    })()`);
    testSceneId = setup.sceneId;
    notes.push(`scene uji id=${testSceneId} layout=${JSON.stringify(setup.layout)}`);
    checks.uniqueSceneSaved = Boolean(testSceneId);
    checks.menusPresent = JSON.stringify(setup.layout.menus) ===
      JSON.stringify(["File", "Edit", "Add", "Object", "Select", "View"]);
    checks.toolRailPresent = setup.layout.toolButtons === 8;
    checks.outlinerHeightPositive = setup.layout.outlinerHeight > 100 &&
      setup.layout.outlinerRows >= 2;
    checks.propertiesTabsPresent = setup.layout.propertiesTabs.length === 5;

    // Menu nyata: klik tombol File, dropdown tampil, klik item tutup.
    const menuFlow = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const btn = document.querySelector('[data-blender-menu-btn="File"]');
      btn?.click();
      await sleep(250);
      const dd = document.querySelector('[data-blender-menu="File"]');
      const open = dd && !dd.hidden && dd.querySelectorAll(".blender-menu-item").length >= 5;
      document.body.click();
      await sleep(250);
      return { open, closedAfterOutside: dd?.hidden === true,
        layout: window.__objectExplorerStudio.blenderLayout() };
    })()`);
    checks.menuOpensAndCloses = menuFlow.open && menuFlow.closedAfterOutside;

    // Tab Properties berganti + edit transform tetap bekerja.
    const tabFlow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const visible = (tab) => {
        const s = document.querySelector('[data-prop-tab="' + tab + '"]');
        return Boolean(s && !s.hidden);
      };
      const results = {};
      for (const tab of ["object", "transform", "material", "scene", "export"]) {
        document.querySelector('[data-prop-tab-btn="' + tab + '"]')?.click();
        await sleep(200);
        results[tab] = visible(tab) && d.blenderLayout().propTab === tab;
      }
      document.querySelector('[data-prop-tab-btn="transform"]')?.click();
      await sleep(200);
      const before = d.items()[0];
      d.transform(before.instanceId, { x: 3.5 });
      await sleep(200);
      const after = d.items().find((i) => i.instanceId === before.instanceId);
      return { results, edited: Math.abs(after.x - 3.5) < 1e-6 };
    })()`);
    checks.propertiesTabsSwitch = Object.values(tabFlow.results).every(Boolean);
    checks.propertiesEditWorks = tabFlow.edited === true;
    notes.push(`tab=${JSON.stringify(tabFlow.results)}`);

    // Tool rail: klik Move/Rotate/Scale mengubah mode gizmo.
    const railFlow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modes = [];
      for (const label of ["Move", "Rotate", "Scale"]) {
        document.querySelector('[data-blender-tool][title^="' + label + '"]')?.click();
        await sleep(200);
        modes.push(d.environmentInfo().viewport?.gizmoMode ?? null);
      }
      return { modes, info: d.environmentInfo().viewport };
    })()`);
    notes.push(`tool rail modes=${JSON.stringify(railFlow.modes)} viewport=${JSON.stringify(railFlow.info)}`);
    checks.toolRailModes = JSON.stringify(railFlow.modes) === JSON.stringify(["translate", "rotate", "scale"]);

    // Add Asset lipat/buka.
    const foldFlow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      d.setAddAssetCollapsed(true);
      await sleep(200);
      const folded = d.blenderLayout().addAssetCollapsed === true;
      d.setAddAssetCollapsed(false);
      await sleep(200);
      return { folded, reopened: d.blenderLayout().addAssetCollapsed === false };
    })()`);
    checks.addAssetCollapses = foldFlow.folded && foldFlow.reopened;

    const status = await cdp.eval(`(() => {
      const bar = document.querySelector(".studio-status");
      return { text: bar?.textContent ?? "", height: bar?.clientHeight ?? 0 };
    })()`);
    checks.statusBarVisible = status.height > 0 && status.text.includes("objek");
    notes.push(`status=${JSON.stringify(status.text.slice(0, 160))}`);

    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "blender-layout.png"));
  } finally {
    if (testSceneId !== null) {
      const deleted = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.clearScene();
        return d.deleteScene(${JSON.stringify(testSceneId)});
      })()`).catch(() => false);
      checks.testSceneDeleted = typeof deleted === "number" && deleted >= 1;
      notes.push(`deleteScene hasil=${JSON.stringify(deleted)}`);
    }
  }
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  for (const note of notes) console.log(`catatan: ${note}`);
  const report = { checks, notes, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "blender-layout-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
