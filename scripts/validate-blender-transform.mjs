// B2 Blender Modal Transform — validasi Windows (CDP 9222).
// Membuktikan di WebView2 nyata: G/R/S modal, kunci sumbu X/Y/Z,
// bidang Shift+X, angka persis (termasuk negatif/desimal), input
// tidak valid ditolak, Enter + klik kiri konfirmasi, Esc + klik
// kanan batal memulihkan persis tanpa undo entry, satu undo per
// konfirmasi, multi-select, objek terkunci tidak berubah, preview
// mouse, transform berulang. Kunci dikirim lewat handler keydown
// asli (feedModalKey), klik lewat event mouse CDP asli.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); scene uji
// unik dibuat lalu dihapus; prompt recovery dijawab Nanti.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-blender-transform.mjs — validasi transform modal Blender B2 (CDP)
Usage: npm run validate:blender-transform [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/blender-transform-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-blender-transform", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; G/R/S angka+sumbu+bidang, Enter/klik konfirmasi, Esc/klik-kanan batal persis, satu undo, multi-select, terkunci, negatif/desimal, input invalid, preview mouse, berulang, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-blender-transform", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let testSceneId = null;
  let screenshot = null;
  let snapWas = null;
  let surfaceWas = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio?.modalTransformInfo)`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "hook modalTransformInfo tidak ada — build aplikasi belum memuat B2. Build ulang lalu ulangi. Tanpa laporan.",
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
      d.clearScene();
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [0, 0, 0] });
      const b = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [8, 0, 0] });
      const c = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [16, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const saved = await d.saveAs("Blender Transform Validasi " + Date.now());
      d.setUniformScale(false);
      // P12-3: modal snap mengikuti prefs; matikan agar preview
      // mouse B2 deterministik apa pun prefs Bent.
      out.snapWas = d.state().snap;
      out.surfaceWas = d.surfaceInfo().surfaceSnapEnabled;
      d.setSnap(false);
      d.setSurfaceSnap(false);
      const item = (id) => d.items().find((i) => i.instanceId === id);
      const near = (x, y) => Math.abs(x - y) < 1e-6;
      const keys = (...ks) => { for (const k of ks) {
        if (k.startsWith("Shift+")) d.feedModalKey(k.slice(6), { shiftKey: true });
        else d.feedModalKey(k);
      } };
      const out = { sceneId: saved?.id ?? null, a, b, c };

      // G X 5 Enter: sumbu X persis, indikator tampil saat modal.
      d.select([a]);
      keys("g", "x", "5");
      out.indicator = d.modalTransformInfo();
      out.previewX = item(a).x;
      keys("Enter");
      out.grabAxisX = near(item(a).x, 5) && near(item(a).y, 0) && near(item(a).z, 0)
        && d.modalTransformInfo().active === false;
      // G Y 3, G Z 2.
      keys("g", "y", "3", "Enter");
      out.grabAxisY = near(item(a).y, 3) && near(item(a).x, 5);
      keys("g", "z", "2", "Enter");
      out.grabAxisZ = near(item(a).z, 2) && near(item(a).y, 3);
      // G tanpa sumbu angka = X (semantik terdokumentasi) + berulang.
      keys("g", "1", "Enter");
      keys("g", "1", "Enter");
      out.grabNoAxisRepeated = near(item(a).x, 7);
      // R 90, S 2.
      keys("r", "9", "0", "Enter");
      out.rotateTyped = near(item(a).rz, 90) && near(item(a).rx, 0);
      keys("s", "2", "Enter");
      out.scaleTyped = near(item(a).sx, 2) && near(item(a).sy, 2) && near(item(a).sz, 2);
      // Shift+X bidang YZ: y+1 z+1, x tetap.
      keys("g", "Shift+x", "1", "Enter");
      out.planeShiftX = near(item(a).x, 7) && near(item(a).y, 4) && near(item(a).z, 3);
      // Negatif desimal.
      keys("g", "x", "-", "2", ".", "5", "Enter");
      out.negativeDecimal = near(item(a).x, 4.5);
      // Input tidak valid: titik kedua ditolak, numeric tetap 1.23.
      keys("g", "x", "1", ".", "2", ".", "3");
      out.invalidNumeric = d.modalTransformInfo().numeric;
      out.invalidRejected = out.invalidNumeric === "1.23";
      keys("Escape");
      out.afterInvalidCancelX = item(a).x;
      // Esc batal: pulih persis, undo berikutnya adalah konfirmasi
      // sebelumnya (batal tidak membuat undo entry).
      const beforeEsc = { ...item(a) };
      keys("g", "x", "9");
      out.escPreviewMoved = near(item(a).x, beforeEsc.x + 9);
      keys("Escape");
      const afterEsc = item(a);
      out.escCancelExact = ["x","y","z","rx","ry","rz","sx","sy","sz"]
        .every((k) => afterEsc[k] === beforeEsc[k]);
      out.undoAfterCancelLabel = d.undo();
      out.cancelNoUndoEntry = /modal/.test(out.undoAfterCancelLabel ?? "")
        && near(item(a).x, beforeEsc.x + 2.5);
      d.redo();
      // Satu undo per konfirmasi multi-select.
      d.select([a, b]);
      const ax = item(a).x, bx = item(b).x;
      keys("g", "x", "4", "Enter");
      out.multiSelect = near(item(a).x, ax + 4) && near(item(b).x, bx + 4);
      d.undo();
      out.oneUndoMulti = near(item(a).x, ax) && near(item(b).x, bx);
      d.redo();
      // Terkunci: tidak ikut berubah; seleksi hanya terkunci tidak
      // memulai modal.
      d.setLocked([c], true);
      d.select([a]);
      const cx = item(c).x;
      keys("g", "x", "6", "Enter");
      out.lockedUnchanged = item(c).x === cx && item(c).locked === true;
      d.select([c]);
      out.lockedOnlyNoModal = d.startModalTransform("grab") === false
        && d.modalTransformInfo().active === false;
      d.setLocked([c], false);
      const rect = document.querySelector(".studio-canvas-host")?.getBoundingClientRect();
      out.canvasCenter = rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : null;
      out.finalA = { ...item(a) };
      return out;
    })()`);
    testSceneId = flow.sceneId;
    snapWas = flow.snapWas;
    surfaceWas = flow.surfaceWas;
    notes.push(`scene uji id=${testSceneId} indikator=${JSON.stringify(flow.indicator)}`);
    notes.push(`numeric invalid=${flow.invalidNumeric} undoSetelahBatal=${flow.undoAfterCancelLabel}`);
    checks.uniqueSceneSaved = Boolean(testSceneId);
    checks.indicatorVisible = flow.indicator?.active === true &&
      flow.indicator?.barVisible === true &&
      String(flow.indicator?.barText ?? "").includes("sumbu X");
    checks.previewBeforeConfirm = Math.abs(flow.previewX - 5) < 1e-6;
    checks.grabAxisX = flow.grabAxisX === true;
    checks.grabAxisY = flow.grabAxisY === true;
    checks.grabAxisZ = flow.grabAxisZ === true;
    checks.grabNoAxisRepeated = flow.grabNoAxisRepeated === true;
    checks.rotateTyped = flow.rotateTyped === true;
    checks.scaleTyped = flow.scaleTyped === true;
    checks.planeShiftX = flow.planeShiftX === true;
    checks.negativeDecimal = flow.negativeDecimal === true;
    checks.invalidRejected = flow.invalidRejected === true &&
      Math.abs(flow.afterInvalidCancelX - 4.5) < 1e-6;
    checks.escCancelExact = flow.escPreviewMoved === true && flow.escCancelExact === true;
    checks.cancelNoUndoEntry = flow.cancelNoUndoEntry === true;
    checks.multiSelect = flow.multiSelect === true;
    checks.oneUndoMulti = flow.oneUndoMulti === true;
    checks.lockedUnchanged = flow.lockedUnchanged === true;
    checks.lockedOnlyNoModal = flow.lockedOnlyNoModal === true;

    // Mouse asli CDP: preview gerak, klik kiri konfirmasi, klik
    // kanan batal.
    if (!flow.canvasCenter) throw new Error("canvas tidak ditemukan untuk uji mouse");
    const { x: cx, y: cy } = flow.canvasCenter;
    const mouseSetup = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.select([${JSON.stringify(flow.a)}]);
      const before = d.items().find((i) => i.instanceId === ${JSON.stringify(flow.a)});
      d.feedModalKey("g");
      d.feedModalKey("x");
      return { x: before.x, active: d.modalTransformInfo().active };
    })()`);
    await cdp.mouse("mouseMoved", cx, cy, { button: "none" });
    await sleep(150);
    await cdp.mouse("mouseMoved", cx + 100, cy, { button: "none" });
    await sleep(250);
    const mousePreview = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const item = d.items().find((i) => i.instanceId === ${JSON.stringify(flow.a)});
      return { x: item.x, info: d.modalTransformInfo() };
    })()`);
    checks.mousePreview = mouseSetup.active === true &&
      Math.abs(mousePreview.x - (mouseSetup.x + 5)) < 1e-6;
    notes.push(`mouse preview x=${mousePreview.x} dari ${mouseSetup.x} info=${JSON.stringify(mousePreview.info)}`);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "blender-transform.png"));
    await cdp.mouse("mousePressed", cx + 100, cy, { button: "left", buttons: 1, clickCount: 1 });
    await cdp.mouse("mouseReleased", cx + 100, cy, { button: "left", buttons: 0, clickCount: 1 });
    await sleep(300);
    const afterClick = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const item = d.items().find((i) => i.instanceId === ${JSON.stringify(flow.a)});
      return { x: item.x, active: d.modalTransformInfo().active,
        selected: d.transformInfo().selected };
    })()`);
    checks.leftClickConfirm = afterClick.active === false &&
      Math.abs(afterClick.x - (mouseSetup.x + 5)) < 1e-6 &&
      afterClick.selected.includes(flow.a);
    // Klik kanan batal memulihkan persis.
    await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.feedModalKey("g"); d.feedModalKey("x"); d.feedModalKey("9");
      return d.modalTransformInfo().active;
    })()`);
    await cdp.mouse("mousePressed", cx, cy, { button: "right", buttons: 2, clickCount: 1 });
    await cdp.mouse("mouseReleased", cx, cy, { button: "right", buttons: 0, clickCount: 1 });
    await sleep(300);
    const afterRight = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const item = d.items().find((i) => i.instanceId === ${JSON.stringify(flow.a)});
      return { x: item.x, active: d.modalTransformInfo().active };
    })()`);
    checks.rightClickCancel = afterRight.active === false &&
      Math.abs(afterRight.x - afterClick.x) < 1e-9;
    notes.push(`klik kiri x=${afterClick.x} klik kanan batal x=${afterRight.x}`);
  } finally {
    if (testSceneId !== null) {
      const deleted = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.cancelModalTransform();
        d.setSnap(${JSON.stringify(snapWas ?? false)});
        d.setSurfaceSnap(${JSON.stringify(surfaceWas ?? false)});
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
  const json = resolve(VALIDATION_DIR, "blender-transform-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
