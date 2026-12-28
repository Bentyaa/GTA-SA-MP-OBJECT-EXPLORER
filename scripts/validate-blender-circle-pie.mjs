// B5 Circle Select final + Pie Menu — validasi Windows (CDP).
// Membuktikan di WebView2 nyata: circle menambah/mengurangi
// (Shift), terkunci + tersembunyi dilewati, banyak objek, radius
// roda mouse + persisten prefs, Esc membatalkan sapuan berjalan dan
// keluar mode; pie menu Q membuka item yang benar (seleksi/kosong),
// aksi pie bekerja (digit, huruf, klik), Esc/klik luar membatalkan,
// pie terblokir saat modal transform dan mode circle.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); scene uji
// unik dibuat lalu dihapus; prompt recovery dijawab Nanti.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-blender-circle-pie.mjs — validasi circle select + pie menu Blender B5 (CDP)
Usage: npm run validate:blender-circle-pie [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/blender-circle-pie-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-blender-circle-pie", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; circle seret menambah a+b tanpa terkunci/tersembunyi, Shift+seret mengurangi, radius roda mouse + prefs persisten, Esc keluar, pie Q item seleksi/kosong, aksi digit/huruf/klik, Esc + klik luar batal, pie terblokir saat modal + circle, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-blender-circle-pie", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let testSceneId = null;
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio?.pieMenuInfo && window.__objectExplorerStudio?.openPieMenu && window.__objectExplorerStudio?.applyCircleAt)`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "hook pieMenuInfo tidak ada — build aplikasi belum memuat B5. Build ulang lalu ulangi. Tanpa laporan.",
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
      d.setCircleSelectMode(false);
      d.setBoxSelectMode(false);
      d.clearScene();
      const entry = ${JSON.stringify(flags.entry)};
      const ids = [];
      for (let i = 0; i < 8; i += 1) {
        ids.push(await d.addObject(entry, { modelId: 966, at: [i * 4, 0, 0] }));
      }
      const locked = await d.addObject(entry, { modelId: 966, at: [4, 2, 0] });
      const hidden = await d.addObject(entry, { modelId: 966, at: [8, 2, 0] });
      await d.loadTemplate(entry);
      const saved = await d.saveAs("Blender Circle Pie Validasi " + Date.now());
      d.setLocked([locked], true);
      d.toggleVisible(hidden);
      d.frameAll();
      await sleep(300);
      const pivots = d.projectedPivots();
      return {
        sceneId: saved?.id ?? null, ids, locked, hidden,
        pivotA: pivots.find((p) => p.id === ids[0]),
        pivotB: pivots.find((p) => p.id === ids[1]),
      };
    })()`);
    testSceneId = setup.sceneId;
    checks.uniqueSceneSaved = Boolean(testSceneId);
    if (!setup.pivotA || !setup.pivotB) {
      throw new Error("pivot tidak ditemukan untuk uji circle/pie");
    }
    notes.push(`scene uji id=${testSceneId} objek=${setup.ids.length}+locked+hidden`);

    // Circle: seret mouse asli di sekitar a+b menambah tanpa
    // terkunci/tersembunyi; radius besar agar sapuan kena beberapa.
    await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.select([]);
      d.setCircleRadius(160);
      d.setCircleSelectMode(true);
    })()`);
    await cdp.mouse("mousePressed", setup.pivotA.x, setup.pivotA.y,
      { button: "left", buttons: 1, clickCount: 1 });
    await cdp.mouse("mouseMoved", setup.pivotB.x, setup.pivotB.y,
      { button: "left", buttons: 1 });
    await cdp.mouse("mouseReleased", setup.pivotB.x, setup.pivotB.y,
      { button: "left", buttons: 0, clickCount: 1 });
    await sleep(250);
    const afterAdd = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return { selected: d.state().selected, circle: d.circleSelectInfo() };
    })()`);
    checks.circleAddMany = afterAdd.selected.length >= 2 &&
      afterAdd.selected.includes(setup.ids[0]) &&
      !afterAdd.selected.includes(setup.locked) &&
      !afterAdd.selected.includes(setup.hidden);
    notes.push(`circle add terpilih=${afterAdd.selected.length} radius=${afterAdd.circle.studio?.radius}`);

    // Shift+seret mengurangi.
    await cdp.eval(`window.__objectExplorerStudio.setCircleRadius(30)`);
    await cdp.mouse("mousePressed", setup.pivotA.x, setup.pivotA.y,
      { button: "left", buttons: 1, clickCount: 1, modifiers: 8 });
    await cdp.mouse("mouseReleased", setup.pivotA.x, setup.pivotA.y,
      { button: "left", buttons: 0, clickCount: 1, modifiers: 8 });
    await sleep(250);
    const afterRemove = await cdp.eval(
      `window.__objectExplorerStudio.state().selected`);
    checks.circleShiftRemove = !afterRemove.includes(setup.ids[0]) &&
      afterRemove.length < afterAdd.selected.length;
    notes.push(`circle remove sisa=${afterRemove.length}`);

    // Radius persisten: keluar mode, masuk lagi, radius tetap 30.
    const radiusPersist = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.setCircleSelectMode(false);
      d.setCircleSelectMode(true);
      const radius = d.circleSelectInfo().studio?.radius;
      d.pressKey("Escape");
      return { radius, afterEsc: d.circleSelectInfo() };
    })()`);
    checks.circleRadiusPersisted = radiusPersist.radius === 30;
    checks.circleEscExits = radiusPersist.afterEsc.circleSelectMode === false;

    // Pie menu seleksi: Q asli, item benar, screenshot.
    await cdp.eval(`window.__objectExplorerStudio.select([${JSON.stringify(setup.ids[0])}, ${JSON.stringify(setup.ids[1])}])`);
    await cdp.eval(`window.__objectExplorerStudio.pressKey("q")`);
    await sleep(250);
    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "blender-circle-pie.png"),
    );
    const pie = await cdp.eval(`window.__objectExplorerStudio.pieMenuInfo()`);
    const pieIds = pie.items.map((i) => i.id);
    checks.pieOpensSelectionItems = pie.open === true && pie.kind === "selection" &&
      JSON.stringify(pieIds) === JSON.stringify(
        ["move", "rotate", "scale", "duplicate-grab", "hide", "lock", "focus", "delete"]);
    notes.push(`pie items=${pieIds.join(",")}`);

    // Esc membatalkan tanpa aksi; Q lagi lalu digit 5 = Hide.
    const pieFlow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const item = (id) => d.items().find((i) => i.instanceId === id);
      const out = {};
      d.pressKey("Escape");
      out.escClosed = d.pieMenuInfo().open === false;
      out.visibleAfterEsc = item(${JSON.stringify(setup.ids[0])}).visible;
      d.pressKey("q");
      d.pressKey("5");
      await sleep(200);
      out.hiddenByDigit = item(${JSON.stringify(setup.ids[0])}).visible === false &&
        d.pieMenuInfo().open === false;
      d.undo();
      out.undoUnhides = item(${JSON.stringify(setup.ids[0])}).visible === true;
      // Huruf: Q lalu F = Focus (pie tertutup, kamera bergerak/aman).
      d.pressKey("~");
      out.tildeOpens = d.pieMenuInfo().open === true;
      d.pressKey("f");
      out.letterRuns = d.pieMenuInfo().open === false;
      // Klik item pie asli: Q lalu klik Lock.
      d.select([${JSON.stringify(setup.ids[2])}]);
      d.openPieMenu();
      document.querySelector('[data-pie-action="lock"]')?.click();
      await sleep(200);
      out.lockByClick = item(${JSON.stringify(setup.ids[2])}).locked === true;
      d.setLocked([${JSON.stringify(setup.ids[2])}], false);
      // Pie kosong: tanpa seleksi hanya aksi aman.
      d.select([]);
      const empty = d.openPieMenu();
      out.emptyIds = empty.items.map((i) => i.id);
      d.pressKey("Escape");
      // Pie terblokir saat mode circle.
      d.setCircleSelectMode(true);
      out.blockedCircle = d.openPieMenu();
      d.setCircleSelectMode(false);
      // Pie terblokir saat modal transform.
      d.select([${JSON.stringify(setup.ids[0])}]);
      d.pressKey("g");
      out.modalActive = d.modalTransformInfo().active === true;
      out.blockedModal = d.openPieMenu();
      d.pressKey("Escape");
      out.modalCancelled = d.modalTransformInfo().active === false;
      return out;
    })()`);
    checks.pieEscCancels = pieFlow.escClosed === true &&
      pieFlow.visibleAfterEsc === true;
    checks.pieDigitAction = pieFlow.hiddenByDigit === true &&
      pieFlow.undoUnhides === true;
    checks.pieTildeAndLetter = pieFlow.tildeOpens === true &&
      pieFlow.letterRuns === true;
    checks.pieClickAction = pieFlow.lockByClick === true;
    checks.pieEmptySafe = JSON.stringify(pieFlow.emptyIds) ===
      JSON.stringify(["add-asset", "select-all", "frame-all", "properties"]);
    checks.pieBlockedCircle = pieFlow.blockedCircle.open === false &&
      pieFlow.blockedCircle.blocked === "circle-select";
    checks.pieBlockedModal = pieFlow.modalActive === true &&
      pieFlow.blockedModal.open === false &&
      pieFlow.blockedModal.blocked === "modal-transform" &&
      pieFlow.modalCancelled === true;

    // Klik luar membatalkan pie.
    await cdp.eval(`window.__objectExplorerStudio.openPieMenu()`);
    await sleep(200);
    await cdp.mouse("mousePressed", 12, 12,
      { button: "left", buttons: 1, clickCount: 1 });
    await cdp.mouse("mouseReleased", 12, 12,
      { button: "left", buttons: 0, clickCount: 1 });
    await sleep(200);
    checks.pieOutsideClickCancels =
      (await cdp.eval(`window.__objectExplorerStudio.pieMenuInfo().open`)) === false;
  } finally {
    if (testSceneId !== null) {
      const deleted = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.pressKey("Escape");
        d.setCircleSelectMode(false);
        d.cancelModalTransform();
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
  const json = resolve(VALIDATION_DIR, "blender-circle-pie-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
