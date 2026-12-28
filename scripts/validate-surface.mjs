// Drop to surface + snap permukaan gizmo (P10-8) — validasi Windows
// (CDP 9222).
//
// Yang dibuktikan run ini di WebView2 nyata, scene sekali pakai:
//   - objek melayang di atas objek lain turun tepat ke permukaan
//     mesh di bawahnya (Z akhir = tinggi permukaan terprobe);
//   - drop lagi saat sudah menempel tidak berubah;
//   - satu undo mengembalikan, redo menurunkan lagi;
//   - tanpa bangunan di bawah turun ke grid z=0 (mesh diri sendiri
//     tidak dihitung permukaan);
//   - multi-seleksi turun sendiri-sendiri, satu undo untuk semua;
//   - objek terkunci dilewati terhitung dan tidak berubah;
//   - toggle Snap Permukaan bawaan bisa dimatikan/dinyalakan dari
//     toolbar state; drag gizmo horizontal dengan snap on menempel
//     ke permukaan di posisi akhir, dengan snap off Z tidak berubah.
// Permukaan = mesh objek scene terlihat + grid z=0, BUKAN tanah GTA
// asli. Rasa snap di tangan Bent tetap penilaian manualnya.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Scene uji bernama unik dibuat
// lalu dihapus script; prompt recovery dijawab Nanti; preferensi
// autosave/snap permukaan dipulihkan.
//
// Usage: npm run validate:surface [-- --entry bistrobar.dff]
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

const USAGE = `validate-surface.mjs — validasi drop to surface + snap permukaan (CDP)

Usage:
  npm run validate:surface [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/surface-validation.json + validation/surface.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-surface", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(
    `rencana: entry=${flags.entry}; scene bertumpuk drop ke atap Z persis, ` +
      "menempel tidak berubah, undo/redo, drop grid z=0 tanpa permukaan diri, " +
      "multi satu undo, terkunci dilewati, toggle snap permukaan, drag gizmo " +
      "horizontal snap on menempel / off Z tetap, screenshot, scene uji dihapus.",
  );
  process.exit(0);
}

const ITEM = (id) => `(() => {
  const d = window.__objectExplorerStudio;
  return d.items().find((i) => i.instanceId === ${JSON.stringify(id)}) ?? null;
})()`;

await runMain("validate-surface", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  const measurements = {};
  let screenshot = null;
  let testSceneId = null;
  let restore = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.dropToSurface === "function" &&
        typeof window.__objectExplorerStudio.surfaceHitsBelow === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook surface tidak ada — build aplikasi belum memuat " +
          "P10-8 (restart aplikasi dari branch ini). Tidak ada laporan ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modalBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Nanti");
      if (modalBtn) { modalBtn.click(); await sleep(200); }
      const restore = {
        autosave: d.environmentInfo().autosave.enabled,
        surfaceSnap: d.surfaceInfo().surfaceSnapEnabled,
      };
      d.setAutosave(false);
      d.setSurfaceSnap(false);
      await d.cancelPlacement();
      d.clearScene();
      const baseId = await d.addObject(${JSON.stringify(flags.entry)}, { at: [0, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      await sleep(600);
      const hits = d.surfaceHitsBelow(0, 0, 100, []);
      const topZ = hits.length ? Math.max(...hits.map((h) => h.z)) : null;
      const saved = await d.saveAs("Surface Validasi " + Date.now());
      const buttons = [...document.querySelectorAll("button")]
        .map((b) => b.textContent.trim());
      return {
        restore,
        testSceneId: saved?.id ?? null,
        baseId,
        hits,
        topZ,
        hasDropButton: buttons.includes("Turunkan ke Permukaan"),
        hasSnapToggle: buttons.some((t) => t.startsWith("Snap Permukaan")),
        snapInfo: d.surfaceInfo(),
      };
    })()`);
    restore = setup.restore;
    testSceneId = setup.testSceneId;
    measurements.testSceneId = testSceneId;
    measurements.roofTopZ = setup.topZ;
    checks.uniqueSceneSaved = Boolean(testSceneId);
    checks.roofSurfaceProbed = setup.hits.length > 0 && Number.isFinite(setup.topZ);
    checks.toolbarButtonsPresent = setup.hasDropButton && setup.hasSnapToggle;
    checks.snapToggleOffState =
      setup.snapInfo.surfaceSnapEnabled === false &&
      setup.snapInfo.studio?.enabled === false;
    notes.push(`atap terprobe topZ=${setup.topZ} hits=${setup.hits.length}`);

    const topZ = setup.topZ;
    const floatZ = topZ + 20;

    // --- drop ke atap
    const drop1 = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const id = await d.addObject(${JSON.stringify(flags.entry)}, { at: [0, 0, ${floatZ}] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      await sleep(500);
      d.select([id]);
      const plan = d.dropToSurface();
      await sleep(300);
      const item = d.items().find((i) => i.instanceId === id);
      return { id, plan, item };
    })()`);
    measurements.dropRoofZ = drop1.item?.z;
    checks.dropToRoofExact =
      drop1.plan.changes.length === 1 &&
      drop1.plan.changes[0].surface === "object" &&
      drop1.plan.changes[0].hitId === setup.baseId &&
      Math.abs(drop1.item.z - topZ) < 0.01;

    // --- drop lagi: sudah menempel
    const drop2 = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const plan = d.dropToSurface();
      const item = d.items().find((i) => i.instanceId === ${JSON.stringify(drop1.id)});
      return { plan, z: item?.z };
    })()`);
    checks.dropRestingUnchanged =
      drop2.plan.changes.length === 0 &&
      drop2.plan.restingIds.length === 1 &&
      Math.abs(drop2.z - topZ) < 0.01;

    // --- undo/redo drop
    await cdp.eval(`window.__objectExplorerStudio.undo()`);
    await sleep(300);
    const afterUndo = await cdp.eval(ITEM(drop1.id));
    checks.dropUndoRestores = Math.abs(afterUndo.z - floatZ) < 0.01;
    await cdp.eval(`window.__objectExplorerStudio.redo()`);
    await sleep(300);
    const afterRedo = await cdp.eval(ITEM(drop1.id));
    checks.dropRedoReapplies = Math.abs(afterRedo.z - topZ) < 0.01;

    // --- drop ke grid (jauh dari bangunan, mesh diri dikecualikan)
    const gridDrop = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const id = await d.addObject(${JSON.stringify(flags.entry)}, { at: [200, 200, 15] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      await sleep(500);
      d.select([id]);
      const plan = d.dropToSurface();
      await sleep(300);
      const item = d.items().find((i) => i.instanceId === id);
      return { id, plan, item };
    })()`);
    checks.dropToGridZero =
      gridDrop.plan.changes.length === 1 &&
      gridDrop.plan.changes[0].surface === "grid" &&
      gridDrop.item.z === 0;

    // --- multi-seleksi satu undo
    const multi = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { at: [210, 200, 12] });
      const b = await d.addObject(${JSON.stringify(flags.entry)}, { at: [220, 200, 9] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      await sleep(500);
      d.select([a, b]);
      const plan = d.dropToSurface();
      await sleep(300);
      const items = d.items();
      const za = items.find((i) => i.instanceId === a)?.z;
      const zb = items.find((i) => i.instanceId === b)?.z;
      d.undo();
      await sleep(300);
      const items2 = d.items();
      return {
        plan, za, zb,
        zaUndo: items2.find((i) => i.instanceId === a)?.z,
        zbUndo: items2.find((i) => i.instanceId === b)?.z,
      };
    })()`);
    checks.multiDropOneUndo =
      multi.plan.changes.length === 2 &&
      multi.za === 0 && multi.zb === 0 &&
      multi.zaUndo === 12 && multi.zbUndo === 9;

    // --- terkunci dilewati
    const locked = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const id = ${JSON.stringify(drop1.id)};
      d.transform(id, { z: ${floatZ} });
      await sleep(200);
      d.setLocked([id], true);
      await sleep(200);
      const plan = d.dropItemsToSurface([id]);
      const item = d.items().find((i) => i.instanceId === id);
      d.setLocked([id], false);
      await sleep(200);
      return { plan, z: item?.z, locked: item?.locked };
    })()`);
    checks.lockedSkippedUnchanged =
      locked.plan.changes.length === 0 &&
      locked.plan.lockedSkippedIds.length === 1 &&
      Math.abs(locked.z - floatZ) < 0.01;

    // --- gizmo snap ON: drag horizontal menempel permukaan akhir
    await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      d.select([${JSON.stringify(drop1.id)}]);
      d.dropToSurface();
      d.setSurfaceSnap(true);
      d.setMode("translate");
      d.jumpTo(0, 0, ${topZ});
      await sleep(500);
    })()`);
    const beforeSnapDrag = await cdp.eval(ITEM(drop1.id));
    const probe = await cdp.eval(
      `window.__objectExplorerStudio.gizmoProbe({ mode: "translate", axis: "x", pixels: 70 })`,
    );
    if (probe && [probe.pressX, probe.pressY, probe.dragX, probe.dragY].every(Number.isFinite)) {
      await cdp.drag(probe.pressX, probe.pressY, probe.dragX, probe.dragY, 10);
    }
    await sleep(400);
    const snapResult = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const item = d.items().find((i) => i.instanceId === ${JSON.stringify(drop1.id)});
      const hits = d.surfaceHitsBelow(item.x, item.y, ${floatZ}, [item.instanceId]);
      const below = hits.filter((h) => h.z <= ${topZ} + 0.001);
      // Di bawah grid tidak pernah dinaikkan (kontrak snap): tanpa
      // permukaan di bawah pivot, Z tetap seperti sebelum drag.
      const expected = below.length ? Math.max(...below.map((h) => h.z)) : ${beforeSnapDrag.z};
      return { item, expected, info: d.surfaceInfo() };
    })()`);
    measurements.snapDragFrom = [beforeSnapDrag.x, beforeSnapDrag.y, beforeSnapDrag.z];
    measurements.snapDragTo = [snapResult.item.x, snapResult.item.y, snapResult.item.z];
    measurements.snapExpectedZ = snapResult.expected;
    checks.gizmoSnapOnSticks =
      snapResult.info.surfaceSnapEnabled === true &&
      Math.hypot(
        snapResult.item.x - beforeSnapDrag.x,
        snapResult.item.y - beforeSnapDrag.y,
      ) > 0.1 &&
      Math.abs(snapResult.item.z - snapResult.expected) < 0.05;

    // --- gizmo snap OFF: Z melayang tidak berubah saat drag horizontal
    await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      d.setSurfaceSnap(false);
      d.transform(${JSON.stringify(drop1.id)}, { x: 0, y: 0, z: ${floatZ} });
      d.select([${JSON.stringify(drop1.id)}]);
      d.jumpTo(0, 0, ${floatZ});
      await sleep(500);
    })()`);
    const probe2 = await cdp.eval(
      `window.__objectExplorerStudio.gizmoProbe({ mode: "translate", axis: "x", pixels: 70 })`,
    );
    if (probe2 && [probe2.pressX, probe2.pressY, probe2.dragX, probe2.dragY].every(Number.isFinite)) {
      await cdp.drag(probe2.pressX, probe2.pressY, probe2.dragX, probe2.dragY, 10);
    }
    await sleep(400);
    const offResult = await cdp.eval(ITEM(drop1.id));
    measurements.snapOffDragTo = [offResult.x, offResult.y, offResult.z];
    checks.gizmoSnapOffKeepsZ =
      Math.hypot(offResult.x, offResult.y) > 0.1 &&
      Math.abs(offResult.z - floatZ) < 0.05;

    await cdp.eval(`window.__objectExplorerStudio.jumpTo(0, 0, ${topZ})`);
    await sleep(500);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "surface.png"));

    if (testSceneId) {
      await cdp.eval(
        `window.__objectExplorerStudio.deleteScene(${JSON.stringify(testSceneId)})`,
      );
      testSceneId = null;
    }
    checks.testSceneDeleted = true;

    const failures = Object.entries(checks)
      .filter(([, ok]) => ok !== true)
      .map(([name, ok]) => `checks.${name}=${ok}`);
    for (const [name, ok] of Object.entries(checks)) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
    }
    for (const note of notes) console.log(`catatan: ${note}`);
    console.log(
      `topZ=${measurements.roofTopZ} dropZ=${measurements.dropRoofZ} ` +
        `snapTo=${JSON.stringify(measurements.snapDragTo)} expectedZ=${measurements.snapExpectedZ}`,
    );
    const report = {
      generatedAt: new Date().toISOString(),
      method:
        "CDP WebView2 scene bertumpuk: drop ke atap mesh Z persis, " +
        "menempel tidak berubah, undo/redo, drop grid z=0 (diri " +
        "dikecualikan), multi satu undo, terkunci dilewati, drag gizmo " +
        "horizontal snap on menempel permukaan akhir / off Z tetap, " +
        "screenshot. Permukaan = mesh scene + grid, bukan tanah GTA; " +
        "rasa snap dinilai manual Bent.",
      entry: flags.entry,
      checks,
      notes,
      measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "surface-validation.json"),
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
      await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        if (!d) return;
        ${testSceneId ? `try { await d.deleteScene(${JSON.stringify(testSceneId)}); } catch {}` : ""}
        d.clearScene();
        ${restore ? `d.setAutosave(${JSON.stringify(restore.autosave)}); d.setSurfaceSnap(${JSON.stringify(restore.surfaceSnap)});` : ""}
      })()`);
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
