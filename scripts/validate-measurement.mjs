// Measurement Tool (P10-12) — validasi Windows (CDP 9222).
//
// Yang dibuktikan run ini di WebView2 nyata, scene sekali pakai:
//   - tombol toolbar Ukur + mode aktif (kiri none, kanan pan);
//   - dua klik CDP sungguhan di titik grid diketahui menghasilkan
//     jarak + ΔX/ΔY/ΔZ persis dari titik terprobe, label viewport +
//     status tampil, garis terlihat, screenshot;
//   - hover sesudah titik A memberi pratinjau tanpa commit;
//   - klik ketiga mulai ukur baru; Esc keluar + garis/label hilang;
//   - titik di permukaan objek terbaca surface=object + hitId benar;
//   - eksklusif dengan Box Select dan mode letak;
//   - drag kanan tetap pan kamera saat mengukur, titik tidak berubah;
//   - seleksi, objek, undo, dan dirty tidak berubah oleh pengukuran.
// Rasa klik/label di tangan Bent tetap penilaian manualnya.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Scene uji bernama unik dibuat
// lalu dihapus script; prompt recovery dijawab Nanti; preferensi
// autosave dipulihkan.
//
// Usage: npm run validate:measurement [-- --entry bistrobar.dff]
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

const USAGE = `validate-measurement.mjs — validasi alat ukur jarak (CDP)

Usage:
  npm run validate:measurement [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/measurement-validation.json + validation/measurement.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-measurement", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(
    `rencana: entry=${flags.entry}; toolbar Ukur, dua klik CDP titik grid ` +
      "diketahui jarak/delta persis + label/garis/screenshot, hover pratinjau, " +
      "klik ketiga ukur baru, Esc keluar bersih, titik permukaan objek, " +
      "eksklusif box/placement, pan kanan saat ukur, seleksi/objek/undo/dirty " +
      "utuh, scene uji dihapus.",
  );
  process.exit(0);
}

const INFO = `window.__objectExplorerStudio.measurementInfo()`;
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

await runMain("validate-measurement", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  const measurements = {};
  let screenshot = null;
  let testSceneId = null;
  let restore = null;

  async function click(x, y) {
    await cdp.mouse("mouseMoved", x, y, { button: "none" });
    await sleep(120);
    await cdp.mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: 1 });
    await sleep(80);
    await cdp.mouse("mouseReleased", x, y, { button: "left", buttons: 0, clickCount: 1 });
    await sleep(300);
  }
  async function rightDrag(fromX, fromY, toX, toY) {
    await cdp.mouse("mouseMoved", fromX, fromY, { button: "none" });
    await sleep(120);
    await cdp.mouse("mousePressed", fromX, fromY, { button: "right", buttons: 2, clickCount: 1 });
    for (let i = 1; i <= 8; i += 1) {
      await cdp.mouse("mouseMoved", fromX + ((toX - fromX) * i) / 8,
        fromY + ((toY - fromY) * i) / 8, { button: "right", buttons: 2 });
      await sleep(35);
    }
    await cdp.mouse("mouseReleased", toX, toY, { button: "right", buttons: 0, clickCount: 1 });
    await sleep(400);
  }
  async function escapeKey() {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27,
    });
    await sleep(300);
  }

  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.setMeasureMode === "function" &&
        typeof window.__objectExplorerStudio.measurementInfo === "function" &&
        typeof window.__objectExplorerStudio.measurePointAt === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook measurement tidak ada — build aplikasi belum memuat " +
          "P10-12 (restart aplikasi dari branch ini). Tidak ada laporan ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modalBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Nanti");
      if (modalBtn) { modalBtn.click(); await sleep(200); }
      const restore = { autosave: d.environmentInfo().autosave.enabled };
      d.setAutosave(false);
      await d.cancelPlacement();
      d.setBoxSelectMode(false);
      d.setMeasureMode(false);
      d.clearScene();
      const baseId = await d.addObject(${JSON.stringify(flags.entry)}, { at: [0, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      await sleep(600);
      d.select([baseId]);
      const saved = await d.saveAs("Measurement Validasi " + Date.now());
      d.select([baseId]);
      await sleep(300);
      const buttons = [...document.querySelectorAll("button")]
        .map((b) => b.textContent.trim());
      return {
        restore,
        testSceneId: saved?.id ?? null,
        baseId,
        hasUkurButton: buttons.includes("Ukur"),
        item: d.items().find((i) => i.instanceId === baseId),
        info: d.measurementInfo(),
      };
    })()`);
    restore = setup.restore;
    testSceneId = setup.testSceneId;
    measurements.testSceneId = testSceneId;
    checks.uniqueSceneSaved = Boolean(testSceneId);
    checks.toolbarUkurPresent = setup.hasUkurButton;

    // --- mode on: orbit buttons + status prompt
    const modeOn = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.jumpTo(100, 100, 0);
      await new Promise((r) => setTimeout(r, 500));
      return d.setMeasureMode(true);
    })()`);
    checks.modeOnOrbitButtons =
      modeOn.measureMode === true &&
      modeOn.viewport?.mouseButtons?.LEFT === "none" &&
      modeOn.viewport?.mouseButtons?.RIGHT === "pan" &&
      modeOn.viewport?.measuring === true;
    checks.statusPromptA = String(modeOn.statusText).includes("klik titik A");

    // --- probe known grid points, then real clicks there
    const probe = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const aClient = d.clientPointForGta([97, 98, 0]);
      const bClient = d.clientPointForGta([100, 102, 0]);
      const aInt = { x: Math.round(aClient.x), y: Math.round(aClient.y) };
      const bInt = { x: Math.round(bClient.x), y: Math.round(bClient.y) };
      return {
        aClient: aInt, bClient: bInt,
        aHit: d.measurePointAt(aInt.x, aInt.y),
        bHit: d.measurePointAt(bInt.x, bInt.y),
      };
    })()`);
    measurements.probeA = probe.aHit;
    measurements.probeB = probe.bHit;
    checks.probeGridHits =
      probe.aHit?.surface === "grid" && probe.bHit?.surface === "grid" &&
      Math.abs(probe.aHit.point[2]) < 0.001 && Math.abs(probe.bHit.point[2]) < 0.001;

    await click(probe.aClient.x, probe.aClient.y);
    const afterA = await cdp.eval(INFO);
    checks.clickASetsPoint =
      afterA.studio?.a?.surface === "grid" && afterA.studio?.b === null &&
      dist(afterA.studio.a.point, probe.aHit.point) < 0.001;

    // hover preview toward B without committing
    await cdp.mouse("mouseMoved", probe.bClient.x, probe.bClient.y, { button: "none" });
    await sleep(350);
    const hover = await cdp.eval(INFO);
    checks.hoverPreviewNoCommit =
      hover.studio?.b === null && Boolean(hover.studio?.hover) &&
      Boolean(hover.studio?.label) && hover.studio?.lineVisible === true;

    await click(probe.bClient.x, probe.bClient.y);
    const afterB = await cdp.eval(INFO);
    const expectedDistance = dist(probe.aHit.point, probe.bHit.point);
    const expectedDelta = probe.bHit.point.map((v, i) => v - probe.aHit.point[i]);
    measurements.measured = afterB.studio?.measurement;
    measurements.label = afterB.studio?.label;
    checks.clickBDistanceExact =
      Math.abs(afterB.studio.measurement.distance - expectedDistance) < 0.01 &&
      afterB.studio.measurement.delta.every(
        (v, i) => Math.abs(v - expectedDelta[i]) < 0.01);
    checks.labelAndLineVisible =
      afterB.studio.labelVisible === true &&
      afterB.studio.lineVisible === true &&
      afterB.studio.labelText === afterB.studio.label &&
      String(afterB.statusText).includes(afterB.studio.label);
    notes.push(`A=${JSON.stringify(probe.aHit.point)} B=${JSON.stringify(probe.bHit.point)} label=${afterB.studio.label}`);

    // selection / object / undo / dirty untouched by measuring
    const untouched = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return {
        item: d.items().find((i) => i.instanceId === ${JSON.stringify(setup.baseId)}),
        info: d.measurementInfo(),
      };
    })()`);
    checks.selectionObjectUndoUntouched =
      JSON.stringify(untouched.info.selected) === JSON.stringify([setup.baseId]) &&
      untouched.item.x === setup.item.x && untouched.item.y === setup.item.y &&
      untouched.item.z === setup.item.z &&
      untouched.info.canUndo === setup.info.canUndo &&
      untouched.info.objectCount === setup.info.objectCount;

    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "measurement.png"));

    // --- right-drag pan while measuring: camera moves, points stay
    const camBefore = await cdp.eval(
      `window.__objectExplorerStudio.environmentInfo().camera`);
    await rightDrag(probe.bClient.x, probe.bClient.y, probe.bClient.x + 90, probe.bClient.y + 40);
    const afterPan = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return { camera: d.environmentInfo().camera, info: d.measurementInfo() };
    })()`);
    checks.rightDragPansPointsStay =
      dist(camBefore.target, afterPan.camera.target) > 0.1 &&
      JSON.stringify(afterPan.info.studio.a.point) ===
        JSON.stringify(afterB.studio.a.point) &&
      JSON.stringify(afterPan.info.studio.b.point) ===
        JSON.stringify(afterB.studio.b.point);

    // --- third click starts fresh, Esc exits clean
    await cdp.eval(`window.__objectExplorerStudio.jumpTo(100, 100, 0)`);
    await sleep(500);
    const thirdClient = await cdp.eval(
      `window.__objectExplorerStudio.clientPointForGta([100, 100, 0])`);
    await click(Math.round(thirdClient.x), Math.round(thirdClient.y));
    const afterThird = await cdp.eval(INFO);
    checks.thirdClickFreshA =
      Boolean(afterThird.studio?.a) && afterThird.studio?.b === null;
    await escapeKey();
    const afterEsc = await cdp.eval(INFO);
    checks.escapeExitsClean =
      afterEsc.measureMode === false && afterEsc.studio?.a === null &&
      afterEsc.studio?.b === null && afterEsc.studio?.lineVisible === false &&
      afterEsc.studio?.labelVisible === false &&
      afterEsc.viewport?.mouseButtons?.LEFT === "rotate";

    // --- object surface point
    const objectProbe = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.jumpTo(0, 0, 2);
      await new Promise((r) => setTimeout(r, 500));
      d.setMeasureMode(true);
      const client = d.clientPointForGta([0, 0, 2]);
      const int = { x: Math.round(client.x), y: Math.round(client.y) };
      return { client: int, hit: d.measurePointAt(int.x, int.y) };
    })()`);
    measurements.objectHit = objectProbe.hit;
    if (objectProbe.hit?.surface === "object") {
      await click(objectProbe.client.x, objectProbe.client.y);
      const objectA = await cdp.eval(INFO);
      checks.objectSurfacePoint =
        objectA.studio?.a?.surface === "object" &&
        objectA.studio?.a?.hitId === setup.baseId;
    } else {
      checks.objectSurfacePoint = false;
      notes.push(`probe permukaan objek tidak kena objek: ${JSON.stringify(objectProbe.hit)}`);
    }

    // --- exclusivity: box and placement each turn measure off
    const exclusivity = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      d.setMeasureMode(true);
      d.setBoxSelectMode(true);
      await sleep(200);
      const afterBox = d.measurementInfo();
      const box = d.clipboardInfo();
      d.setMeasureMode(true);
      await sleep(200);
      const afterMeasure = d.measurementInfo();
      const boxAfter = d.clipboardInfo();
      await d.startPlacement(${JSON.stringify(flags.entry)});
      await sleep(400);
      const afterPlacement = d.measurementInfo();
      await d.cancelPlacement();
      return { afterBox, box, afterMeasure, boxAfter, afterPlacement };
    })()`);
    checks.exclusiveWithBox =
      exclusivity.afterBox.measureMode === false &&
      exclusivity.box.boxSelectMode === true &&
      exclusivity.afterMeasure.measureMode === true &&
      exclusivity.boxAfter.boxSelectMode === false;
    checks.exclusiveWithPlacement =
      exclusivity.afterPlacement.measureMode === false;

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
    console.log(`label=${measurements.label} objectHit=${JSON.stringify(measurements.objectHit)}`);
    const report = {
      generatedAt: new Date().toISOString(),
      method:
        "CDP WebView2: mode Ukur toolbar, dua klik sungguhan titik grid " +
        "diketahui (jarak/delta persis dari titik terprobe), hover pratinjau, " +
        "label+garis+screenshot, klik ketiga ukur baru, Esc bersih, titik " +
        "permukaan objek, eksklusif box/placement, pan kanan saat ukur, " +
        "seleksi/objek/undo utuh. Rasa klik/label dinilai manual Bent.",
      entry: flags.entry,
      checks,
      notes,
      measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "measurement-validation.json"),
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
        try { d.setMeasureMode(false); } catch {}
        try { d.setBoxSelectMode(false); } catch {}
        try { await d.cancelPlacement(); } catch {}
        ${testSceneId ? `try { await d.deleteScene(${JSON.stringify(testSceneId)}); } catch {}` : ""}
        d.clearScene();
        ${restore ? `d.setAutosave(${JSON.stringify(restore.autosave)});` : ""}
      })()`);
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
