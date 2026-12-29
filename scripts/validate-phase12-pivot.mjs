// P12-2 Transform Pivot System — validasi Windows (CDP 9222).
// Median Point (bawaan) vs Individual Origins: rotate/scale modal
// multi-objek, selector strip + menu Object, objek terkunci tidak
// ikut pivot/berubah, satu undo, batal persis, simpan+muat ulang.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); scene uji
// unik dibuat lalu dihapus; prompt recovery dijawab Nanti; prefs
// pivot/snap Bent dipulihkan di akhir.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase12-pivot.mjs — validasi P12-2 pivot (CDP)
Usage: npm run validate:phase12-pivot [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/phase12-pivot-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase12-pivot", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; median rotate/scale multi, individual, selector strip/menu, terkunci, satu undo, batal persis, simpan+muat, screenshot, scene uji dihapus, prefs dipulihkan.`);
  process.exit(0);
}

await runMain("validate-phase12-pivot", async () => {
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
        "hook pivotSnapInfo tidak ada — build aplikasi belum memuat P12-2. Build ulang lalu ulangi. Tanpa laporan.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    const flow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modalBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Nanti");
      if (modalBtn) { modalBtn.click(); await sleep(200); }
      d.setAutosave(false);
      await d.cancelPlacement();
      const prefsWas = d.pivotSnapInfo();
      d.setSnap(false);
      d.setSurfaceSnap(false);
      d.clearScene();
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [0, 0, 0] });
      const b = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [10, 0, 0] });
      const c = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [100, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const saved = await d.saveAs("Phase12 Pivot Validasi " + Date.now());
      d.setLocked([c], true);
      const item = (id) => d.items().find((i) => i.instanceId === id);
      const near = (x, y) => Math.abs(x - y) < 1e-6;
      const keys = (...ks) => { for (const k of ks) d.feedModalKey(k); };
      const out = { sceneId: saved?.id ?? null, a, b, c, prefsWas };

      // Selector strip: klik Median -> aktif; menu Object checked.
      document.querySelector("[data-pivot-median]")?.click();
      await sleep(200);
      out.stripMedian = d.pivotSnapInfo();
      out.menuMedianChecked = d.blenderLayout().menuItems
        .find((m) => m.id === "object-pivot-median")?.checked;
      // Median rotate 90: a(0,0)->(5,-5), b(10,0)->(5,5), rz 90.
      d.select([a, b]);
      keys("r", "9", "0");
      out.modalInfo = d.modalTransformInfo();
      keys("Enter");
      out.medianRotate = near(item(a).x, 5) && near(item(a).y, -5) &&
        near(item(b).x, 5) && near(item(b).y, 5) &&
        near(item(a).rz, 90) && near(item(b).rz, 90);
      out.lockedUnchanged = item(c).x === 100 && item(c).rz === 0;
      // Satu undo mengembalikan keduanya, redo menerapkan lagi.
      d.undo();
      out.oneUndo = near(item(a).x, 0) && near(item(b).x, 10) && near(item(a).rz, 0);
      d.redo();
      out.redo = near(item(a).y, -5) && near(item(b).y, 5);
      // Individual Origins lewat strip: rotate -90 posisi tetap.
      document.querySelector("[data-pivot-individual]")?.click();
      await sleep(200);
      out.stripIndividual = d.pivotSnapInfo();
      d.select([a, b]);
      keys("r", "-", "9", "0", "Enter");
      out.individualRotate = near(item(a).x, 5) && near(item(a).y, -5) &&
        near(item(b).x, 5) && near(item(b).y, 5) && near(item(a).rz, 0);
      // Median scale 2: offset dari pivot (5,0) berlipat.
      d.setPivotMode("median");
      d.select([a, b]);
      keys("s", "2", "Enter");
      out.medianScale = near(item(a).y, -10) && near(item(b).y, 10) &&
        near(item(a).sx, 2) && near(item(b).sx, 2);
      // Batal persis tanpa undo entry.
      const beforeCancel = { a: { ...item(a) }, b: { ...item(b) } };
      keys("r", "4", "5");
      out.cancelPreview = !near(item(a).y, beforeCancel.a.y);
      keys("Escape");
      out.cancelExact = ["x","y","z","rx","ry","rz","sx","sy","sz"]
        .every((k) => item(a)[k] === beforeCancel.a[k] && item(b)[k] === beforeCancel.b[k]);
      // Simpan + muat ulang: hasil median persisten.
      await d.save();
      await d.openScene(out.sceneId);
      await sleep(400);
      const ra = d.items().find((i) => i.instanceId === a);
      const rb = d.items().find((i) => i.instanceId === b);
      out.reloadPersisted = Boolean(ra && rb) &&
        near(ra.y, -10) && near(rb.y, 10) && near(ra.sx, 2);
      out.finalInfo = d.pivotSnapInfo();
      return out;
    })()`);
    testSceneId = flow.sceneId;
    prefsWas = flow.prefsWas;
    notes.push(`scene uji id=${testSceneId} modal=${JSON.stringify(flow.modalInfo)}`);
    checks.uniqueSceneSaved = Boolean(testSceneId);
    checks.stripMedianActive = flow.stripMedian?.pivotMode === "median" &&
      flow.stripMedian?.strip?.pivotMedian === true &&
      flow.stripMedian?.strip?.pivotIndividual === false;
    checks.menuMedianChecked = flow.menuMedianChecked === "true";
    checks.indicatorPivot = String(flow.modalInfo?.indicator ?? "")
      .includes("Median Point") && flow.modalInfo?.pivot?.x === 5;
    checks.medianRotate = flow.medianRotate === true;
    checks.lockedUnchanged = flow.lockedUnchanged === true;
    checks.oneUndoRedo = flow.oneUndo === true && flow.redo === true;
    checks.stripIndividualActive = flow.stripIndividual?.pivotMode === "individual" &&
      flow.stripIndividual?.strip?.pivotIndividual === true;
    checks.individualRotate = flow.individualRotate === true;
    checks.medianScale = flow.medianScale === true;
    checks.cancelExact = flow.cancelPreview === true && flow.cancelExact === true;
    checks.reloadPersisted = flow.reloadPersisted === true;

    // Screenshot indikator modal median aktif.
    await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const ids = d.items().filter((i) => !i.locked).map((i) => i.instanceId);
      d.select(ids);
      d.feedModalKey("r");
      d.feedModalKey("3");
      d.feedModalKey("0");
      return d.modalTransformInfo();
    })()`);
    await sleep(300);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "phase12-pivot.png"));
    await cdp.eval(`window.__objectExplorerStudio.cancelModalTransform()`);
  } finally {
    if (testSceneId !== null) {
      const deleted = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.cancelModalTransform();
        d.setPivotMode(${JSON.stringify(prefsWas?.pivotMode ?? "median")});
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
  const json = resolve(VALIDATION_DIR, "phase12-pivot-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
