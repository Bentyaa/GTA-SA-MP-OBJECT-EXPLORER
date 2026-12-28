// B4 Blender Context Menu + Object Workflow — validasi Windows (CDP).
// Membuktikan di WebView2 nyata: klik kanan tanpa seret membuka menu
// konteks yang benar (single/many/locked/empty), kanan-seret tetap
// pan tanpa menu, Shift+D duplikat+Grab+konfirmasi (material utuh),
// X/Delete konfirmasi batal+hapus, M Move to Collection bersarang,
// P separate, Ctrl+J join grup, F2 rename, Shift+A Add Asset,
// menu terkunci aman + unlock bekerja, undo/redo.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); scene uji
// unik dibuat lalu dihapus; prompt recovery dijawab Nanti.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-blender-context-menu.mjs — validasi menu konteks Blender B4 (CDP)
Usage: npm run validate:blender-context-menu [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/blender-context-menu-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-blender-context-menu", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; klik kanan menu single/many/locked/empty, kanan-seret pan tanpa menu, Shift+D duplikat+Grab angka+Enter (material utuh, undo bertahap), X batal + Delete hapus + undo/redo, M Collection bersarang, P separate, Ctrl+J join, F2 rename, Shift+A Add Asset, unlock dari menu terkunci, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-blender-context-menu", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let testSceneId = null;
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio?.contextMenuInfo && window.__objectExplorerStudio?.openContextMenuAt)`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "hook contextMenuInfo tidak ada — build aplikasi belum memuat B4. Build ulang lalu ulangi. Tanpa laporan.",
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
      const a = await d.addObject(entry, { modelId: 966, at: [0, 0, 0] });
      const b = await d.addObject(entry, { modelId: 966, at: [10, 0, 0] });
      const c = await d.addObject(entry, { modelId: 966, at: [20, 0, 0] });
      const locked = await d.addObject(entry, { modelId: 966, at: [30, 0, 0] });
      await d.loadTemplate(entry);
      d.setMaterials(a, [
        { slot: 0, modelId: 966, txdName: "validationtxd", textureName: "validationtexture", colorARGB: 0xFF112233 },
      ]);
      const saved = await d.saveAs("Blender Context Menu Validasi " + Date.now());
      d.setLocked([locked], true);
      // addObject leaves every added object selected; right-clicking a
      // member of a multi-selection correctly keeps the many menu, so
      // select only a first for the single-menu check.
      d.select([a]);
      d.frameAll();
      await sleep(300);
      const pivots = d.projectedPivots();
      const rect = document.querySelector(".studio-canvas-host")?.getBoundingClientRect();
      return {
        sceneId: saved?.id ?? null, a, b, c, locked,
        pivotA: pivots.find((p) => p.id === a),
        pivotLocked: pivots.find((p) => p.id === locked),
        canvas: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
        camera: d.cameraInfo(),
      };
    })()`);
    testSceneId = setup.sceneId;
    checks.uniqueSceneSaved = Boolean(testSceneId);
    if (!setup.pivotA || !setup.pivotLocked || !setup.canvas) {
      throw new Error("pivot/canvas tidak ditemukan untuk uji menu konteks");
    }
    notes.push(`scene uji id=${testSceneId} pivotA=${JSON.stringify(setup.pivotA)}`);

    // Klik kanan asli di objek a: menu single terbuka, a terpilih.
    // Cari titik yang pickAt-nya benar-benar mengenai a (geometri
    // objek tetangga bisa menutupi pivot persis).
    const clickA = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const px = ${setup.pivotA.x}, py = ${setup.pivotA.y};
      for (let r = 0; r <= 60; r += 6) {
        for (let dx = -r; dx <= r; dx += 6) {
          for (let dy = -r; dy <= r; dy += 6) {
            if (d.pickAt(px + dx, py + dy) === ${JSON.stringify(setup.a)}) {
              return { x: px + dx, y: py + dy, pick: d.pickAt(px + dx, py + dy) };
            }
          }
        }
      }
      return { x: px, y: py, pick: d.pickAt(px, py) };
    })()`);
    notes.push(`titik klik a=${JSON.stringify(clickA)}`);
    await cdp.mouse("mousePressed", clickA.x, clickA.y,
      { button: "right", buttons: 2, clickCount: 1 });
    await cdp.mouse("mouseReleased", clickA.x, clickA.y,
      { button: "right", buttons: 0, clickCount: 1 });
    await sleep(300);
    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "blender-context-menu.png"),
    );
    const single = await cdp.eval(`window.__objectExplorerStudio.contextMenuInfo()`);
    const singleIds = single.items.map((i) => i.id);
    checks.rightClickSingleMenu = single.open === true && single.kind === "single" &&
      ["move", "rotate", "scale", "duplicate-grab", "rename", "move-collection",
       "hide", "lock", "focus", "properties", "delete"].every((id) => singleIds.includes(id)) &&
      single.selected.includes(setup.a);
    notes.push(`menu single kind=${single.kind} selected=${JSON.stringify(single.selected)} items=${singleIds.join(",")}`);
    await cdp.eval(`window.__objectExplorerStudio.closeContextMenu()`);

    // Kanan-seret: pan bekerja, menu TIDAK terbuka.
    const camBefore = await cdp.eval(`window.__objectExplorerStudio.cameraInfo()`);
    const cx = setup.canvas.left + setup.canvas.width / 2;
    const cy = setup.canvas.top + setup.canvas.height / 2;
    await cdp.mouse("mousePressed", cx, cy, { button: "right", buttons: 2, clickCount: 1 });
    await cdp.mouse("mouseMoved", cx - 90, cy, { button: "right", buttons: 2 });
    await sleep(200);
    await cdp.mouse("mouseReleased", cx - 90, cy, { button: "right", buttons: 0, clickCount: 1 });
    await sleep(300);
    const afterDrag = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return { camera: d.cameraInfo(), menu: d.contextMenuInfo() };
    })()`);
    checks.rightDragPansNoMenu =
      JSON.stringify(afterDrag.camera.target) !== JSON.stringify(camBefore.target) &&
      afterDrag.menu.open === false;
    notes.push(`pan target ${JSON.stringify(camBefore.target)} -> ${JSON.stringify(afterDrag.camera.target)}`);

    const flow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const item = (id) => d.items().find((i) => i.instanceId === id);
      const out = {};
      const a = ${JSON.stringify(setup.a)};
      const b = ${JSON.stringify(setup.b)};
      const c = ${JSON.stringify(setup.c)};
      const locked = ${JSON.stringify(setup.locked)};

      // Menu many: rename nonaktif, join aktif.
      d.select([a, b]);
      const pivot = d.projectedPivots().find((p) => p.id === a);
      out.many = d.openContextMenuAt(pivot.x, pivot.y);
      out.manyOk = out.many.kind === "many" &&
        out.many.items.find((i) => i.id === "rename")?.enabled === false &&
        out.many.items.find((i) => i.id === "join-group")?.enabled === true;
      d.closeContextMenu();

      // Menu empty di sudut canvas tanpa seleksi.
      d.select([]);
      const rect = document.querySelector(".studio-canvas-host").getBoundingClientRect();
      out.empty = d.openContextMenuAt(rect.left + 6, rect.top + 6);
      out.emptyOk = out.empty.kind === "empty" &&
        out.empty.items.some((i) => i.id === "add-asset") &&
        !out.empty.items.some((i) => i.id === "delete");
      d.closeContextMenu();

      // Shift+D: duplikat a+b, Grab aktif, angka 5 + Enter.
      const countBefore = d.items().length;
      const axBefore = item(a).x;
      d.select([a, b]);
      d.pressKey("D", { shiftKey: true });
      out.afterShiftD = {
        count: d.items().length,
        modal: d.modalTransformInfo(),
        selected: d.transformInfo().selected,
      };
      const clones = out.afterShiftD.selected;
      out.cloneMaterial = clones.map((id) => d.materials(id));
      d.pressKey("5");
      d.pressKey("Enter");
      out.afterGrab = {
        modal: d.modalTransformInfo(),
        cloneX: clones.map((id) => item(id)?.x),
        originalAx: item(a).x,
      };
      out.shiftDOk = out.afterShiftD.count === countBefore + 2 &&
        out.afterShiftD.modal.active === true &&
        out.afterGrab.modal.active === false &&
        out.afterGrab.originalAx === axBefore;
      out.materialPreserved = out.cloneMaterial.some((m) =>
        m?.length === 1 && m[0].textureName === "validationtexture");
      // Undo Grab dulu (duplikat tetap), lalu undo duplikat.
      d.undo();
      out.undoGrabKeepsClones = clones.every((id) => item(id));
      d.undo();
      out.undoDuplicateRemoves = clones.every((id) => !item(id));
      d.redo();
      out.redoDuplicate = clones.every((id) => item(id));
      d.undo();

      // X: konfirmasi muncul, Batal mempertahankan objek.
      d.select([c]);
      d.pressKey("x");
      await sleep(250);
      out.deleteDialog = Boolean(document.querySelector(".modal"));
      [...document.querySelectorAll(".modal button")]
        .find((btn) => btn.textContent.trim() === "Batal")?.click();
      await sleep(250);
      out.deleteCancelKeeps = Boolean(item(c));
      // Delete: konfirmasi Hapus benar-benar menghapus; undo/redo.
      d.select([c]);
      d.pressKey("Delete");
      await sleep(250);
      [...document.querySelectorAll(".modal button")]
        .find((btn) => btn.textContent.trim() === "Hapus")?.click();
      await sleep(250);
      out.deleteConfirmRemoves = !item(c);
      d.undo();
      out.deleteUndoRestores = Boolean(item(c));
      d.redo();
      out.deleteRedoRemoves = !item(c);
      d.undo();

      // M: Collection bersarang baru.
      d.select([a, b]);
      d.pressKey("m");
      await sleep(250);
      const newInput = document.querySelector("[data-move-collection-new]");
      out.moveDialog = Boolean(newInput);
      if (newInput) {
        newInput.value = "Rumah Uji / Dapur";
        document.querySelector("[data-move-collection-create]")?.click();
      }
      await sleep(250);
      out.groupAfterM = [item(a).groupName, item(b).groupName];
      out.moveCollectionOk = out.groupAfterM.every(
        (g) => g.split("\\u001f").join(" / ") === "Rumah Uji / Dapur");
      // P: separate satu tingkat.
      d.select([a, b]);
      d.pressKey("p");
      out.groupAfterP = [item(a).groupName, item(b).groupName];
      out.separateOk = out.groupAfterP.every((g) => g === "Rumah Uji");
      // Ctrl+J: join a+b+c ke grup baru yang sama.
      d.select([a, b, c]);
      d.pressKey("j", { ctrlKey: true });
      out.groupAfterJoin = [item(a).groupName, item(b).groupName, item(c).groupName];
      out.joinOk = out.groupAfterJoin.every(
        (g) => g && g === out.groupAfterJoin[0] && g !== "Rumah Uji");
      d.undo();
      out.joinUndo = item(c).groupName === "" && item(a).groupName === "Rumah Uji";

      // F2 rename.
      d.select([a]);
      d.pressKey("F2");
      await sleep(250);
      const renameInput = document.querySelector(".modal input");
      out.renameDialog = Boolean(renameInput);
      if (renameInput) {
        renameInput.value = "Nama B4";
        [...document.querySelectorAll(".modal button")]
          .find((btn) => btn.textContent.trim() === "Rename")?.click();
      }
      await sleep(250);
      out.renameOk = item(a).instanceName === "Nama B4";
      d.undo();

      // Shift+A: panel Add Asset terbuka + fokus pencarian.
      d.setAddAssetCollapsed(true);
      d.pressKey("A", { shiftKey: true });
      await sleep(250);
      out.addAsset = {
        collapsed: d.blenderLayout().addAssetCollapsed,
        focused: document.activeElement?.getAttribute("aria-label") === "Cari objek",
      };
      out.addAssetOk = out.addAsset.collapsed === false && out.addAsset.focused === true;

      out.lockedStillLocked = item(locked).locked === true;
      return out;
    })()`);
    checks.manyMenu = flow.manyOk === true;
    checks.emptyMenu = flow.emptyOk === true;
    checks.shiftDDuplicateGrab = flow.shiftDOk === true;
    checks.duplicateMaterialPreserved = flow.materialPreserved === true;
    checks.undoGrabKeepsDuplicate = flow.undoGrabKeepsClones === true;
    checks.undoRedoDuplicate = flow.undoDuplicateRemoves === true && flow.redoDuplicate === true;
    checks.deleteDialogCancel = flow.deleteDialog === true && flow.deleteCancelKeeps === true;
    checks.deleteConfirmUndoRedo = flow.deleteConfirmRemoves === true &&
      flow.deleteUndoRestores === true && flow.deleteRedoRemoves === true;
    checks.moveToCollectionNested = flow.moveDialog === true && flow.moveCollectionOk === true;
    checks.separateP = flow.separateOk === true;
    checks.joinCtrlJUndo = flow.joinOk === true && flow.joinUndo === true;
    checks.renameF2 = flow.renameDialog === true && flow.renameOk === true;
    checks.addAssetShiftA = flow.addAssetOk === true;
    notes.push(`Shift+D cloneX=${JSON.stringify(flow.afterGrab?.cloneX)} grupM=${JSON.stringify(flow.groupAfterM)} grupJoin=${JSON.stringify(flow.groupAfterJoin)}`);

    // Menu terkunci: klik kanan asli di pivot locked (frame dulu,
    // pivot berubah setelah pan/undo).
    const lockedPivot = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.frameAll();
      return d.projectedPivots().find((p) => p.id === ${JSON.stringify(setup.locked)});
    })()`);
    await sleep(300);
    await cdp.mouse("mousePressed", lockedPivot.x, lockedPivot.y,
      { button: "right", buttons: 2, clickCount: 1 });
    await cdp.mouse("mouseReleased", lockedPivot.x, lockedPivot.y,
      { button: "right", buttons: 0, clickCount: 1 });
    await sleep(300);
    const lockedMenu = await cdp.eval(`window.__objectExplorerStudio.contextMenuInfo()`);
    const lockedIds = lockedMenu.items.map((i) => i.id);
    checks.lockedMenuSafe = lockedMenu.open === true && lockedMenu.kind === "locked" &&
      JSON.stringify(lockedIds) === JSON.stringify(["unlock", "focus", "properties"]);
    notes.push(`menu locked items=${lockedIds.join(",")}`);
    const unlocked = await cdp.eval(`(() => {
      document.querySelector('[data-context-action="unlock"]')?.click();
      const d = window.__objectExplorerStudio;
      const item = d.items().find((i) => i.instanceId === ${JSON.stringify(setup.locked)});
      return { locked: item?.locked, menu: d.contextMenuInfo() };
    })()`);
    checks.unlockFromMenu = unlocked.locked === false && unlocked.menu.open === false;
  } finally {
    if (testSceneId !== null) {
      const deleted = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.closeContextMenu();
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
  const json = resolve(VALIDATION_DIR, "blender-context-menu-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
