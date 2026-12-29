// P12-3 Modal Transform Snap — validasi Windows (CDP 9222).
// Snap grid modal G/R/S mengikuti prefs gizmo (POS/ROT/SCL), Ctrl
// toggle sementara, angka ketik persis tidak ter-snap, snap
// permukaan scene/grid hanya grab horizontal (bukan tanah GTA),
// indikator membedakan grid vs permukaan, batal bersih, terkunci
// tidak berubah. Mouse asli CDP untuk preview snap.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); scene uji
// unik dibuat lalu dihapus; prompt recovery dijawab Nanti; prefs
// snap/pivot Bent dipulihkan di akhir.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase12-snap.mjs — validasi P12-3 modal snap (CDP)
Usage: npm run validate:phase12-snap [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/phase12-snap-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase12-snap", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; grid snap grab/rotate/scale mouse, Ctrl toggle, angka persis, permukaan horizontal saja, indikator, batal, terkunci, screenshot, scene uji dihapus, prefs dipulihkan.`);
  process.exit(0);
}

await runMain("validate-phase12-snap", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let testSceneId = null;
  let screenshot = null;
  let prefsWas = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio?.pivotSnapInfo)`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "hook pivotSnapInfo tidak ada — build aplikasi belum memuat P12-3. Build ulang lalu ulangi. Tanpa laporan.",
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
      const prefsWas = d.pivotSnapInfo();
      d.clearScene();
      const mover = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [0, 0, 5] });
      const platform = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [20, 0, 0] });
      const locked = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [60, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const saved = await d.saveAs("Phase12 Snap Validasi " + Date.now());
      d.setLocked([locked], true);
      d.setPivotMode("median");
      d.setSnapValues(1, 15, 0.1);
      d.setSnap(true);
      d.setSurfaceSnap(false);
      const rect = document.querySelector(".studio-canvas-host")?.getBoundingClientRect();
      return {
        sceneId: saved?.id ?? null, mover, platform, locked, prefsWas,
        strip: d.pivotSnapInfo().strip,
        canvasCenter: rect
          ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          : null,
      };
    })()`);
    testSceneId = setup.sceneId;
    prefsWas = setup.prefsWas;
    if (!setup.canvasCenter) throw new Error("canvas tidak ditemukan untuk uji mouse");
    const { x: cx, y: cy } = setup.canvasCenter;
    const mover = setup.mover;
    const itemEval = `window.__objectExplorerStudio.items().find((i) => i.instanceId === ${JSON.stringify(mover)})`;
    checks.uniqueSceneSaved = Boolean(testSceneId);
    checks.stripSnapGridActive = setup.strip?.snapGrid === true &&
      setup.strip?.snapSurface === false;

    // Grab mouse axis X: 47px = 2,35 unit -> snap POS 1 => +2.
    await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.select([${JSON.stringify(mover)}]);
      d.feedModalKey("g"); d.feedModalKey("x");
      return d.modalTransformInfo();
    })()`);
    await cdp.mouse("mouseMoved", cx, cy, { button: "none" });
    await sleep(150);
    await cdp.mouse("mouseMoved", cx + 47, cy, { button: "none" });
    await sleep(250);
    const grabSnap = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return { item: ${itemEval}, info: d.modalTransformInfo() };
    })()`);
    checks.grabGridSnap = Math.abs(grabSnap.item.x - 2) < 1e-6;
    checks.indicatorGridSnap = String(grabSnap.info?.indicator ?? "")
      .includes("snap grid ON") && grabSnap.info?.snap === true;
    notes.push(`grab snap x=${grabSnap.item.x} indikator=${grabSnap.info?.indicator}`);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "phase12-snap.png"));

    // Ctrl toggle off sementara: gerak ke 94px = 4,7 tanpa snap.
    await cdp.eval(`window.__objectExplorerStudio.feedModalKey("Control")`);
    await cdp.mouse("mouseMoved", cx + 94, cy, { button: "none" });
    await sleep(250);
    const ctrlOff = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return { item: ${itemEval}, info: d.modalTransformInfo() };
    })()`);
    checks.ctrlToggleOff = Math.abs(ctrlOff.item.x - 4.7) < 1e-6 &&
      ctrlOff.info?.snap === false;
    // Esc batal bersih ke posisi awal, prefs snap tetap on.
    await cdp.eval(`window.__objectExplorerStudio.feedModalKey("Escape")`);
    const afterCancel = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return { item: ${itemEval}, info: d.pivotSnapInfo() };
    })()`);
    checks.cancelClean = Math.abs(afterCancel.item.x - 0) < 1e-9 &&
      Math.abs(afterCancel.item.z - 5) < 1e-9 &&
      afterCancel.info.snapEnabled === true;

    // Angka ketik persis tidak ter-snap walau snap on.
    const typed = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.select([${JSON.stringify(mover)}]);
      for (const k of ["g", "x", "2", ".", "3", "7", "Enter"]) d.feedModalKey(k);
      const item = ${itemEval};
      d.undo();
      return { x: item.x, backX: (${itemEval}).x };
    })()`);
    checks.typedExactNotSnapped = Math.abs(typed.x - 2.37) < 1e-9 &&
      Math.abs(typed.backX - 0) < 1e-9;

    // Rotate mouse 47px = 23,5° -> snap ROT 15 => 30; Esc batal.
    await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.select([${JSON.stringify(mover)}]);
      d.feedModalKey("r");
      return true;
    })()`);
    await cdp.mouse("mouseMoved", cx, cy, { button: "none" });
    await sleep(150);
    await cdp.mouse("mouseMoved", cx + 47, cy, { button: "none" });
    await sleep(250);
    const rotSnap = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const rz = (${itemEval}).rz;
      d.feedModalKey("Escape");
      return { rz, backRz: (${itemEval}).rz };
    })()`);
    checks.rotateGridSnap = Math.abs(rotSnap.rz - 30) < 1e-6 &&
      Math.abs(rotSnap.backRz - 0) < 1e-9;

    // Scale mouse 47px = faktor 1,235 -> snap SCL 0,1 => 1,2; Esc.
    await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.select([${JSON.stringify(mover)}]);
      d.feedModalKey("s");
      return true;
    })()`);
    await cdp.mouse("mouseMoved", cx, cy, { button: "none" });
    await sleep(150);
    await cdp.mouse("mouseMoved", cx + 47, cy, { button: "none" });
    await sleep(250);
    const scaleSnap = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const sx = (${itemEval}).sx;
      d.feedModalKey("Escape");
      return { sx, backSx: (${itemEval}).sx };
    })()`);
    checks.scaleGridSnap = Math.abs(scaleSnap.sx - 1.2) < 1e-6 &&
      Math.abs(scaleSnap.backSx - 1) < 1e-9;

    // Snap permukaan: grab horizontal 400px = +20 x ke atas platform;
    // z menempel permukaan scene/grid di bawah anchor (dihitung dari
    // surfaceHitsBelow yang sama), bukan tanah GTA.
    const surfaceSetup = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.setSnap(false);
      d.setSurfaceSnap(true);
      const hits = d.surfaceHitsBelow(20, 0, 5, [${JSON.stringify(mover)}]);
      const below = hits.filter((h) => h.z <= 5.001)
        .sort((p, q) => q.z - p.z)[0];
      d.select([${JSON.stringify(mover)}]);
      d.feedModalKey("g"); d.feedModalKey("x");
      return { hits, expectedZ: below ? below.z : 0,
        info: d.modalTransformInfo() };
    })()`);
    notes.push(`permukaan hits=${JSON.stringify(surfaceSetup.hits)} expectedZ=${surfaceSetup.expectedZ}`);
    await cdp.mouse("mouseMoved", cx, cy, { button: "none" });
    await sleep(150);
    await cdp.mouse("mouseMoved", cx + 400, cy, { button: "none" });
    await sleep(300);
    const surface = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return { item: ${itemEval}, info: d.modalTransformInfo(),
        locked: d.items().find((i) => i.instanceId === ${JSON.stringify(setup.locked)}) };
    })()`);
    checks.surfaceSnapHorizontal =
      Math.abs(surface.item.x - 20) < 1e-6 &&
      Math.abs(surface.item.z - surfaceSetup.expectedZ) < 1e-6;
    checks.indicatorSurfaceDistinct = String(surface.info?.indicator ?? "")
      .includes("snap permukaan ON") &&
      String(surface.info?.indicator ?? "").includes("snap grid off");
    checks.lockedUnchanged = surface.locked?.x === 60 && surface.locked?.z === 0;
    await cdp.eval(`window.__objectExplorerStudio.feedModalKey("Escape")`);
    const surfaceCancel = await cdp.eval(`(() => ${itemEval})()`);
    checks.surfaceCancelClean = Math.abs(surfaceCancel.x - 0) < 1e-9 &&
      Math.abs(surfaceCancel.z - 5) < 1e-9;
  } finally {
    if (testSceneId !== null) {
      const deleted = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.cancelModalTransform();
        d.setPivotMode(${JSON.stringify(prefsWas?.pivotMode ?? "median")});
        d.setSnapValues(${JSON.stringify(prefsWas?.snapTranslate ?? 1)},
          ${JSON.stringify(prefsWas?.snapRotate ?? 15)},
          ${JSON.stringify(prefsWas?.snapScale ?? 0.1)});
        d.setSnap(${JSON.stringify(prefsWas?.snapEnabled ?? false)});
        d.setSurfaceSnap(${JSON.stringify(prefsWas?.surfaceSnapEnabled ?? false)});
        d.clearScene();
        return d.deleteScene(${JSON.stringify(testSceneId)});
      })()`).catch(() => false);
      checks.testSceneDeleted = typeof deleted === "number" && deleted >= 1;
      notes.push(`deleteScene hasil=${JSON.stringify(deleted)} prefs dipulihkan`);
    }
  }
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  for (const note of notes) console.log(`catatan: ${note}`);
  const report = { checks, notes, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "phase12-snap-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
