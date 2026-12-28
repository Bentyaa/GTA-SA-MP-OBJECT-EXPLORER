// B3 Blender Selection + View — validasi Windows (CDP 9222).
// Membuktikan di WebView2 nyata: A/Alt+A, B box mode, C circle
// select (seret mouse asli menambah, Shift+seret mengurangi, Esc dan
// klik kanan keluar, terkunci dilewati), H/Alt+H/Shift+H + satu
// undo, numpad 1/3/7 preset kamera, Numpad 5 ortho toggle nyata,
// Numpad . fokus seleksi, Home frame all, tengah-drag orbit,
// Shift+tengah pan, kanan-drag pan dipertahankan.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); scene uji
// unik dibuat lalu dihapus; prompt recovery dijawab Nanti.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-blender-shortcuts.mjs — validasi shortcut seleksi/view Blender B3 (CDP)
Usage: npm run validate:blender-shortcuts [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/blender-shortcuts-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-blender-shortcuts", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; A/Alt+A, B mode+Esc, C seret tambah/Shift kurang/Esc/klik-kanan keluar, H/Alt+H/Shift+H+undo, numpad 1/3/7/5/., Home, tengah orbit, Shift+tengah pan, kanan pan, terkunci dilewati, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-blender-shortcuts", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let testSceneId = null;
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio?.circleSelectInfo && window.__objectExplorerStudio?.cameraInfo)`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "hook circleSelectInfo/cameraInfo tidak ada — build aplikasi belum memuat B3. Build ulang lalu ulangi. Tanpa laporan.",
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
      d.setCircleSelectMode(false);
      d.setBoxSelectMode(false);
      d.clearScene();
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [0, 0, 0] });
      const b = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [8, 0, 0] });
      const c = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [16, 0, 0] });
      const locked = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [24, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const saved = await d.saveAs("Blender Shortcuts Validasi " + Date.now());
      d.setLocked([locked], true);
      const item = (id) => d.items().find((i) => i.instanceId === id);
      const out = { sceneId: saved?.id ?? null, a, b, c, locked };

      // A memilih semua tidak terkunci; Alt+A membatalkan.
      d.pressKey("a");
      out.selectAll = [...d.transformInfo().selected].sort();
      out.selectAllOk = out.selectAll.length === 3 && !out.selectAll.includes(locked);
      d.pressKey("a", { altKey: true });
      out.deselectAllOk = d.transformInfo().selected.length === 0;

      // B masuk box mode, Esc keluar tanpa mengubah seleksi.
      d.pressKey("b");
      out.boxModeOn = d.clipboardInfo().boxSelectMode === true;
      d.pressKey("Escape");
      out.boxModeEsc = d.clipboardInfo().boxSelectMode === false;

      // H sembunyi seleksi, Alt+H tampilkan semua, Shift+H
      // sembunyikan tak terpilih, satu undo memulihkan.
      d.select([a]);
      d.pressKey("h");
      out.hideSelected = item(a).visible === false && item(b).visible === true;
      d.pressKey("h", { altKey: true });
      out.unhideAll = item(a).visible === true;
      d.select([a]);
      d.pressKey("H", { shiftKey: true });
      out.hideUnselected = item(a).visible === true &&
        item(b).visible === false && item(c).visible === false &&
        item(locked).visible === true;
      d.undo();
      out.hideOneUndo = item(b).visible === true && item(c).visible === true;

      // View preset numpad: posisi kamera relatif target.
      d.frameAll();
      d.pressKey("1", { code: "Numpad1" });
      out.front = d.cameraInfo();
      out.frontOk = out.front.camera[1] < out.front.target[1] - 1 &&
        Math.abs(out.front.camera[0] - out.front.target[0]) < 0.01;
      d.pressKey("3", { code: "Numpad3" });
      out.right = d.cameraInfo();
      out.rightOk = out.right.camera[0] > out.right.target[0] + 1 &&
        Math.abs(out.right.camera[1] - out.right.target[1]) < 0.01;
      d.pressKey("7", { code: "Numpad7" });
      out.top = d.cameraInfo();
      out.topOk = out.top.camera[2] > out.top.target[2] + out.top.distance * 0.9;
      // Digit baris atas tidak memicu preset.
      const beforeDigit = d.cameraInfo();
      d.pressKey("1", { code: "Digit1" });
      const afterDigit = d.cameraInfo();
      out.topRowDigitIgnored =
        JSON.stringify(beforeDigit.camera) === JSON.stringify(afterDigit.camera);

      // Numpad 5 ortho nyata, target dipertahankan, kembali perspektif.
      const targetBefore = d.cameraInfo().target;
      d.pressKey("5", { code: "Numpad5" });
      out.ortho = d.cameraInfo();
      out.orthoOk = out.ortho.projection === "orthographic" &&
        JSON.stringify(out.ortho.target) === JSON.stringify(targetBefore) &&
        out.ortho.orthoFrustumHeight > 0;
      d.pressKey("5", { code: "Numpad5" });
      out.perspBack = d.cameraInfo().projection === "perspective";

      // Numpad . fokus seleksi; Home frame all.
      d.select([a]);
      d.pressKey(".", { code: "NumpadDecimal" });
      out.focus = d.cameraInfo();
      out.focusOk = Math.abs(out.focus.target[0] - 0) < 4;
      d.pressKey("Home");
      out.frameAll = d.cameraInfo();
      out.frameAllOk = out.frameAll.target[0] > 6 && out.frameAll.target[0] < 20;

      // Siapkan circle: kamera frame all, pivot a/b untuk mouse asli.
      d.select([]);
      d.setCircleRadius(45);
      const pivots = d.projectedPivots();
      out.pivotA = pivots.find((p) => p.id === a);
      out.pivotB = pivots.find((p) => p.id === b);
      out.pivotLocked = pivots.find((p) => p.id === locked);
      const rect = document.querySelector(".studio-canvas-host")?.getBoundingClientRect();
      out.canvasCenter = rect
        ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
        : null;
      return out;
    })()`);
    testSceneId = flow.sceneId;
    notes.push(`scene uji id=${testSceneId} front=${JSON.stringify(flow.front)}`);
    notes.push(`ortho=${JSON.stringify(flow.ortho)} fokus=${JSON.stringify(flow.focus)} frameAll=${JSON.stringify(flow.frameAll)}`);
    checks.uniqueSceneSaved = Boolean(testSceneId);
    checks.selectAllUnlockedOnly = flow.selectAllOk === true;
    checks.deselectAll = flow.deselectAllOk === true;
    checks.boxModeBAndEsc = flow.boxModeOn === true && flow.boxModeEsc === true;
    checks.hideSelectedH = flow.hideSelected === true;
    checks.unhideAllAltH = flow.unhideAll === true;
    checks.hideUnselectedShiftH = flow.hideUnselected === true;
    checks.hideOneUndo = flow.hideOneUndo === true;
    checks.viewFront = flow.frontOk === true;
    checks.viewRight = flow.rightOk === true;
    checks.viewTop = flow.topOk === true;
    checks.topRowDigitIgnored = flow.topRowDigitIgnored === true;
    checks.orthoToggle = flow.orthoOk === true && flow.perspBack === true;
    checks.focusSelected = flow.focusOk === true;
    checks.frameAllHome = flow.frameAllOk === true;

    if (!flow.canvasCenter || !flow.pivotA || !flow.pivotB) {
      throw new Error("canvas/pivot tidak ditemukan untuk uji circle");
    }
    // C mode + seret mouse asli dari pivot a ke pivot b: keduanya
    // terpilih, terkunci tidak.
    await cdp.eval(`window.__objectExplorerStudio.pressKey("c")`);
    await cdp.mouse("mouseMoved", flow.pivotA.x, flow.pivotA.y, { button: "none" });
    await sleep(120);
    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "blender-shortcuts.png"),
    );
    await cdp.mouse("mousePressed", flow.pivotA.x, flow.pivotA.y,
      { button: "left", buttons: 1, clickCount: 1 });
    await cdp.mouse("mouseMoved", flow.pivotB.x, flow.pivotB.y,
      { button: "left", buttons: 1 });
    await sleep(150);
    await cdp.mouse("mouseReleased", flow.pivotB.x, flow.pivotB.y,
      { button: "left", buttons: 0, clickCount: 1 });
    await sleep(250);
    const afterCircle = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return { selected: d.transformInfo().selected, info: d.circleSelectInfo() };
    })()`);
    checks.circleDragAdds = afterCircle.selected.includes(flow.a) &&
      afterCircle.selected.includes(flow.b) &&
      !afterCircle.selected.includes(flow.locked) &&
      afterCircle.info.circleSelectMode === true;
    notes.push(`circle seret terpilih=${JSON.stringify(afterCircle.selected)}`);

    // Shift+seret di pivot b mengurangi b.
    await cdp.mouse("mousePressed", flow.pivotB.x, flow.pivotB.y,
      { button: "left", buttons: 1, clickCount: 1, modifiers: 8 });
    await sleep(150);
    await cdp.mouse("mouseReleased", flow.pivotB.x, flow.pivotB.y,
      { button: "left", buttons: 0, clickCount: 1, modifiers: 8 });
    await sleep(250);
    const afterShift = await cdp.eval(
      `window.__objectExplorerStudio.transformInfo().selected`,
    );
    checks.circleShiftRemoves = !afterShift.includes(flow.b) &&
      afterShift.includes(flow.a);
    notes.push(`circle shift terpilih=${JSON.stringify(afterShift)}`);

    // Esc keluar mode, seleksi yang sudah dibuat tetap.
    const afterEsc = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.pressKey("Escape");
      return { selected: d.transformInfo().selected, info: d.circleSelectInfo() };
    })()`);
    checks.circleEscExitsKeepsSelection =
      afterEsc.info.circleSelectMode === false &&
      afterEsc.selected.includes(flow.a);

    // Klik kanan keluar mode juga.
    await cdp.eval(`window.__objectExplorerStudio.pressKey("c")`);
    const { x: cx, y: cy } = flow.canvasCenter;
    await cdp.mouse("mousePressed", cx, cy, { button: "right", buttons: 2, clickCount: 1 });
    await cdp.mouse("mouseReleased", cx, cy, { button: "right", buttons: 0, clickCount: 1 });
    await sleep(250);
    const afterRight = await cdp.eval(
      `window.__objectExplorerStudio.circleSelectInfo()`,
    );
    checks.circleRightClickExits = afterRight.circleSelectMode === false;
    // Klik kanan yang sama membuka menu konteks B4 di atas canvas;
    // tutup dulu agar seret kamera berikutnya mengenai canvas.
    const menuAfterRight = await cdp.eval(
      `window.__objectExplorerStudio.contextMenuInfo()`,
    );
    await cdp.eval(`window.__objectExplorerStudio.closeContextMenu()`);
    await sleep(200);
    notes.push(`menu konteks setelah klik kanan circle=${JSON.stringify(menuAfterRight.open)} (ditutup sebelum seret kamera)`);

    // Tengah-drag orbit: kamera bergerak, target tetap.
    const camBefore = await cdp.eval(`window.__objectExplorerStudio.cameraInfo()`);
    await cdp.mouse("mousePressed", cx, cy, { button: "middle", buttons: 4, clickCount: 1 });
    await cdp.mouse("mouseMoved", cx + 120, cy + 40, { button: "middle", buttons: 4 });
    await sleep(200);
    await cdp.mouse("mouseReleased", cx + 120, cy + 40, { button: "middle", buttons: 0, clickCount: 1 });
    await sleep(300);
    const camOrbit = await cdp.eval(`window.__objectExplorerStudio.cameraInfo()`);
    checks.middleDragOrbit =
      JSON.stringify(camOrbit.camera) !== JSON.stringify(camBefore.camera) &&
      JSON.stringify(camOrbit.target) === JSON.stringify(camBefore.target);
    notes.push(`orbit tengah kamera=${JSON.stringify(camOrbit.camera)} target=${JSON.stringify(camOrbit.target)}`);

    // Shift+tengah pan: target bergerak.
    await cdp.mouse("mousePressed", cx, cy,
      { button: "middle", buttons: 4, clickCount: 1, modifiers: 8 });
    await cdp.mouse("mouseMoved", cx + 100, cy, { button: "middle", buttons: 4, modifiers: 8 });
    await sleep(200);
    await cdp.mouse("mouseReleased", cx + 100, cy,
      { button: "middle", buttons: 0, clickCount: 1, modifiers: 8 });
    await sleep(300);
    const camPan = await cdp.eval(`window.__objectExplorerStudio.cameraInfo()`);
    checks.shiftMiddlePan =
      JSON.stringify(camPan.target) !== JSON.stringify(camOrbit.target);
    notes.push(`pan shift+tengah target=${JSON.stringify(camPan.target)}`);

    // Kanan-drag pan dipertahankan.
    await cdp.mouse("mousePressed", cx, cy, { button: "right", buttons: 2, clickCount: 1 });
    await cdp.mouse("mouseMoved", cx - 80, cy, { button: "right", buttons: 2 });
    await sleep(200);
    await cdp.mouse("mouseReleased", cx - 80, cy, { button: "right", buttons: 0, clickCount: 1 });
    await sleep(300);
    const camRightPan = await cdp.eval(`window.__objectExplorerStudio.cameraInfo()`);
    checks.rightDragPanKept =
      JSON.stringify(camRightPan.target) !== JSON.stringify(camPan.target);
    const viewport = await cdp.eval(
      `window.__objectExplorerStudio.circleSelectInfo().viewport`,
    );
    checks.mouseButtonsBlender = viewport?.mouseButtons?.MIDDLE === "rotate" &&
      viewport?.mouseButtons?.RIGHT === "pan" &&
      viewport?.mouseButtons?.LEFT === "rotate";
    notes.push(`tombol mouse=${JSON.stringify(viewport?.mouseButtons)}`);
  } finally {
    if (testSceneId !== null) {
      const deleted = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.setCircleSelectMode(false);
        d.setOrthographic(false);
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
  const json = resolve(VALIDATION_DIR, "blender-shortcuts-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
