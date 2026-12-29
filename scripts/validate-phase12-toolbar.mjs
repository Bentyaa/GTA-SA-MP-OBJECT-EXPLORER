// P12-1 Toolbar/Header Finalization — validasi Windows (CDP 9222).
// Membuktikan di WebView2 nyata: toolbar lima baris lama hilang
// (satu strip pengaturan ramping), semua command lama terjangkau
// dari menu header File/Edit/Add/Object/Select/View + tool rail
// dengan status aktif/checked yang benar, Add Asset panel tetap ada,
// screenshot workspace penuh.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); scene uji
// unik dibuat lalu dihapus; prompt recovery dijawab Nanti.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase12-toolbar.mjs — validasi P12-1 toolbar/header (CDP)
Usage: npm run validate:phase12-toolbar [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/phase12-toolbar-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase12-toolbar", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; strip ramping, inventaris menu, toggle checked, tool rail aktif, Add Asset, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-phase12-toolbar", async () => {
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
        "hook blenderLayout tidak ada — build aplikasi belum memuat P12-1. Build ulang lalu ulangi. Tanpa laporan.",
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
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const saved = await d.saveAs("Phase12 Toolbar Validasi " + Date.now());
      d.select([a]);
      await sleep(400);
      return { a, sceneId: saved?.id ?? null, layout: d.blenderLayout() };
    })()`);
    testSceneId = setup.sceneId;
    notes.push(`scene uji id=${testSceneId} toolbarHeight=${setup.layout.toolbarHeight}`);
    checks.uniqueSceneSaved = Boolean(testSceneId);
    checks.menusPresent = JSON.stringify(setup.layout.menus) ===
      JSON.stringify(["File", "Edit", "Add", "Object", "Select", "View"]);
    // Satu strip ramping, bukan lima baris (~170px).
    checks.slimSettingsStrip = setup.layout.settingsStrip === true &&
      setup.layout.toolbarHeight > 0 && setup.layout.toolbarHeight <= 64;
    checks.toolRailPresent = setup.layout.toolButtons === 8;

    // Inventaris menu: id command lama semua ada.
    const requiredIds = [
      "file-export", "file-autosave", "edit-undo", "edit-redo",
      "edit-paste", "add-remove-building", "object-gizmo-move",
      "object-gizmo-rotate", "object-gizmo-scale", "object-space-world",
      "object-space-local", "object-snap", "object-surface-snap",
      "select-box", "select-circle", "select-measure", "view-grid",
      "view-axes", "view-rb-markers", "view-grid-follow", "view-add-asset",
    ];
    const presentIds = new Set(
      setup.layout.menuItems.map((m) => m.id).filter(Boolean),
    );
    const missing = requiredIds.filter((id) => !presentIds.has(id));
    checks.menuInventoryComplete = missing.length === 0;
    if (missing.length) notes.push(`menu id hilang: ${missing.join(", ")}`);
    notes.push(`menu items=${setup.layout.menuItems.length}`);

    // Toggle nyata lewat menu: View > Grid off lalu on lagi,
    // checked state mengikuti; Object > Snap Gizmo toggle.
    const toggleFlow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const clickItem = async (menu, id) => {
        document.querySelector('[data-blender-menu-btn="' + menu + '"]')?.click();
        await sleep(200);
        document.querySelector('[data-menu-item="' + id + '"]')?.click();
        await sleep(250);
      };
      const itemState = (id) =>
        d.blenderLayout().menuItems.find((m) => m.id === id);
      const gridBefore = itemState("view-grid")?.checked;
      await clickItem("View", "view-grid");
      const gridAfter = itemState("view-grid")?.checked;
      await clickItem("View", "view-grid");
      const gridRestored = itemState("view-grid")?.checked;
      const snapBefore = itemState("object-snap")?.checked;
      await clickItem("Object", "object-snap");
      const snapAfter = itemState("object-snap")?.checked;
      await clickItem("Object", "object-snap");
      const snapRestored = itemState("object-snap")?.checked;
      return { gridBefore, gridAfter, gridRestored, snapBefore, snapAfter, snapRestored };
    })()`);
    notes.push(`toggle=${JSON.stringify(toggleFlow)}`);
    checks.menuTogglesWork =
      toggleFlow.gridAfter !== toggleFlow.gridBefore &&
      toggleFlow.gridRestored === toggleFlow.gridBefore &&
      toggleFlow.snapAfter !== toggleFlow.snapBefore &&
      toggleFlow.snapRestored === toggleFlow.snapBefore;

    // Tool rail aktif: klik Rotate menyalakan tombolnya; Box Select
    // menyalakan tombol box dan mematikan cursor.
    const railFlow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      document.querySelector('[data-blender-tool][title^="Rotate"]')?.click();
      await sleep(250);
      const afterRotate = d.blenderLayout().activeTools;
      document.querySelector('[data-blender-tool][title^="Select Box"]')?.click();
      await sleep(250);
      const afterBox = d.blenderLayout().activeTools;
      document.querySelector('[data-blender-tool][title^="Cursor"]')?.click();
      await sleep(250);
      const afterCursor = d.blenderLayout().activeTools;
      document.querySelector('[data-blender-tool][title^="Move"]')?.click();
      await sleep(250);
      return { afterRotate, afterBox, afterCursor,
        mode: d.environmentInfo().viewport?.gizmoMode ?? null };
    })()`);
    notes.push(`rail=${JSON.stringify(railFlow)}`);
    checks.toolRailActiveState =
      railFlow.afterRotate.includes(4) &&
      railFlow.afterBox.includes(0) && !railFlow.afterBox.includes(2) &&
      railFlow.afterCursor.includes(2) && !railFlow.afterCursor.includes(0) &&
      railFlow.mode === "translate";

    // Esc menutup menu terbuka; aria-expanded mengikuti.
    const escFlow = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const btn = document.querySelector('[data-blender-menu-btn="Edit"]');
      btn?.click();
      await sleep(200);
      const expanded = btn?.getAttribute("aria-expanded");
      btn?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(200);
      const dd = document.querySelector('[data-blender-menu="Edit"]');
      return { expanded, closed: dd?.hidden === true,
        expandedAfter: btn?.getAttribute("aria-expanded") };
    })()`);
    checks.menuEscCloses = escFlow.expanded === "true" &&
      escFlow.closed && escFlow.expandedAfter === "false";

    // Add Asset panel tetap ada dan bisa dilipat dari View menu.
    const addAsset = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const panel = [...document.querySelectorAll(".panel-title")]
        .some((n) => n.textContent.trim() === "Add Asset");
      d.setAddAssetCollapsed(true);
      await sleep(200);
      const folded = d.blenderLayout().addAssetCollapsed === true;
      d.setAddAssetCollapsed(false);
      await sleep(200);
      return { panel, folded, reopened: d.blenderLayout().addAssetCollapsed === false };
    })()`);
    checks.addAssetKept = addAsset.panel && addAsset.folded && addAsset.reopened;

    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "phase12-toolbar.png"));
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
  const json = resolve(VALIDATION_DIR, "phase12-toolbar-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
