// CDP-driven runtime validation for the Phase 4 Mapping Studio.
//
// Usage: node scripts/validate-studio.mjs
// Requires the Tauri app running with
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
// and a database already scanned in Phase 2 (gta3.img + default.ide).
// Writes validation/studio-validation.json + screenshots to ./validation.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../validation");
mkdirSync(OUT_DIR, { recursive: true });

const CDP_PORT = Number(process.env.CDP_PORT || 9222);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = true) {
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
    if (res.exceptionDetails) throw new Error(`eval failed: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
    return res.result?.value;
  }
  async screenshot(name) {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    const buf = Buffer.from(res.data, "base64");
    writeFileSync(resolve(OUT_DIR, name), buf);
    return { file: name, bytes: buf.length };
  }
}

async function connect() {
  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("No page target found on CDP");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", (e) => rej(new Error(String(e.error ?? "ws error"))), { once: true });
  });
  const cdp = new Cdp(ws);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Network.enable");
  return cdp;
}

async function waitFor(cdp, expression, timeoutMs = 30000, label = expression) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await cdp.eval(expression);
      if (value) return value;
    } catch {
      // keep polling while the view boots
    }
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${label}`);
}

const failures = [];
function expect(name, condition, detail) {
  if (condition) return true;
  failures.push(`${name}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  return false;
}
function near(a, b, eps = 1e-3) {
  return typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= eps;
}

async function main() {
  const report = { startedAt: new Date().toISOString(), checks: [], screenshots: [], perf: [], export: {}, scene: {} };
  const cdp = await connect();

  await cdp.eval(`window.location.hash = "#/studio"`);
  await waitFor(cdp, `Boolean(window.__objectExplorerStudio && window.__objectExplorerStudio.ready())`, 20000, "studio ready");
  await waitFor(cdp, `document.querySelector(".studio-canvas-host canvas") !== null`, 10000, "studio canvas");
  await sleep(600);
  report.screenshots.push(await cdp.screenshot("studio-01-empty.png"));

  // A: placement + coordinate round-trip through the real Three.js group.
  const setup = await cdp.eval(`(async () => {
    const d = window.__objectExplorerStudio;
    d.clearScene();
    const bistro = await d.addObject("bistrobar.dff", { modelId: null });
    const flower = await d.addObject("flowera.dff", { modelId: 325, modelName: "flowera" });
    const tpl = await d.loadTemplate("bistrobar.dff");
    await d.loadTemplate("flowera.dff");
    return { bistro, flower, state: d.state(), tpl, items: d.items() };
  })()`);
  expect("add two objects", setup.state.objectCount === 2, setup.state);
  expect("bistrobar placed without modelId (no fabrication)", setup.items[0].modelId === null, setup.items[0]);
  expect("flowera keeps real Model ID 325", setup.items[1].modelId === 325, setup.items[1]);
  expect("bistrobar template parsed", Boolean(setup.tpl && setup.tpl.meshes >= 1), setup.tpl);
  report.checks.push({ step: "place", objectCount: setup.state.objectCount, templates: setup.state.templates });
  await sleep(500);
  report.screenshots.push(await cdp.screenshot("studio-02-two-objects.png"));

  const roundtrip = await cdp.eval(`(() => {
    const d = window.__objectExplorerStudio;
    const target = d.items()[0].instanceId;
    d.transform(target, { x: 1234.5, y: -678.25, z: 12.75, rx: 10, ry: 20, rz: 30 });
    return { back: d.readBack(target) };
  })()`);
  expect(
    "GTA -> Three -> GTA position round-trip in WebView",
    near(roundtrip.back.x, 1234.5) && near(roundtrip.back.y, -678.25) && near(roundtrip.back.z, 12.75),
    roundtrip.back,
  );
  expect(
    "GTA -> Three -> GTA rotation round-trip (ZXY degrees)",
    near(roundtrip.back.rx, 10, 0.01) && near(roundtrip.back.ry, 20, 0.01) && near(roundtrip.back.rz, 30, 0.01),
    roundtrip.back,
  );
  report.checks.push({ step: "coord-roundtrip", readBack: roundtrip.back });

  // Move / rotate / scale + undo / redo through commands.
  const edits = await cdp.eval(`(() => {
    const d = window.__objectExplorerStudio;
    const item = d.items()[1];
    const id = item.instanceId;
    const before = { x: item.x, y: item.y, z: item.z, rz: item.rz, sy: item.sy };
    d.transform(id, { x: 5, y: 6, z: 1.5, rz: 45, sy: 2 });
    const moved = d.readBack(id);
    const undoLabel = d.undo();
    const afterUndo = d.items().find((i) => i.instanceId === id);
    const redoLabel = d.redo();
    const afterRedo = d.readBack(id);
    return { id, before, moved, undoLabel, afterUndo, redoLabel, afterRedo };
  })()`);
  expect("move/rotate/scale applied", near(edits.moved.x, 5) && near(edits.moved.rz, 45) && near(edits.moved.sy, 2), edits.moved);
  expect(
    "undo restores previous transform",
    near(edits.afterUndo.x, edits.before.x, 0.01) &&
      near(edits.afterUndo.y, edits.before.y, 0.01) &&
      near(edits.afterUndo.z, edits.before.z, 0.01) &&
      near(edits.afterUndo.rz, edits.before.rz, 0.01) &&
      near(edits.afterUndo.sy, edits.before.sy, 0.01),
    { undo: edits.afterUndo, before: edits.before },
  );
  expect("redo re-applies transform", near(edits.afterRedo.x, 5) && near(edits.afterRedo.sy, 2), edits.afterRedo);
  expect("undo/redo labels present", Boolean(edits.undoLabel && edits.redoLabel), edits);
  report.checks.push({ step: "edit-undo-redo", undoLabel: edits.undoLabel, redoLabel: edits.redoLabel });

  // B: multi-select, duplicate, group/ungroup, rename, hide, delete, undo.
  const groupOps = await cdp.eval(`(() => {
    const d = window.__objectExplorerStudio;
    const ids = d.items().map((i) => i.instanceId);
    d.select(ids);
    const multi = d.state().selected.length;
    d.duplicateSelected();
    const afterDup = d.state().objectCount;
    const cloneSel = d.state().selected.length;
    d.groupSelected();
    const grouped = d.items().filter((i) => i.groupName).length;
    d.ungroupSelected();
    const ungrouped = d.items().filter((i) => i.groupName).length;
    d.rename(ids[0], "Renamed Object");
    const renamed = d.items().find((i) => i.instanceId === ids[0]).instanceName;
    d.toggleVisible(ids[0]);
    const hidden = d.items().find((i) => i.instanceId === ids[0]).visible;
    d.deleteSelected();
    const afterDelete = d.state().objectCount;
    const undoLabel = d.undo();
    const afterUndoDelete = d.state().objectCount;
    return { multi, afterDup, cloneSel, grouped, ungrouped, renamed, hidden, afterDelete, undoLabel, afterUndoDelete };
  })()`);
  expect("multi-select of 2 objects", groupOps.multi === 2, groupOps.multi);
  expect("duplicate adds 2 clones and selects them", groupOps.afterDup === 4 && groupOps.cloneSel === 2, groupOps);
  expect("group tags 2 objects", groupOps.grouped === 2, groupOps.grouped);
  expect("ungroup clears group tags", groupOps.ungrouped === 0, groupOps.ungrouped);
  expect("rename applied", groupOps.renamed === "Renamed Object", groupOps.renamed);
  expect("hide toggled", groupOps.hidden === false, groupOps.hidden);
  expect("delete removes selection", groupOps.afterDelete === 2, groupOps.afterDelete);
  expect("undo delete restores clones", groupOps.afterUndoDelete === 4, groupOps.afterUndoDelete);
  report.checks.push({ step: "group-rename-hide-delete", ...groupOps });

  // C: hierarchy + inspector + status DOM.
  // P6-5/P7-6: hierarchy is virtualized, so rows === objectCount only
  // holds when the whole list fits the viewport. Assert the exact
  // virtualization contract instead of the old weak rows <= objectCount:
  // this scene is ungrouped (group ops above end ungrouped), so logical
  // rows are exactly the items in document order, the window starts at
  // 0, rendered DOM rows are exactly the window slice (ids, in order),
  // and the selected row is exactly the one rendered active. With only
  // 4 rows and overscan 8 the window is always the full list here, at
  // any viewport height. Large-scene proof is validate-hierarchy.mjs.
  const dom = await cdp.eval(`(() => {
    const d = window.__objectExplorerStudio;
    const selectedId = d.items()[0].instanceId;
    d.select([selectedId]);
    const rowNodes = Array.from(document.querySelectorAll(".studio-tree-row"));
    const inspectorEl = document.querySelector(".studio-inspector");
    const inspector = inspectorEl?.textContent ?? "";
    // Structured inspector facts, not a text prefix: since P7-2 the
    // material section sits between Transform and Model Information, so
    // any fixed-length slice of textContent cuts off before the Model ID
    // row. Read the actual headings, kv rows and field labels instead.
    const headings = Array.from(inspectorEl?.querySelectorAll(".inspector-title") ?? []).map((n) =>
      (n.textContent ?? "").trim(),
    );
    const kvRows = {};
    for (const row of inspectorEl?.querySelectorAll(".inspector-row") ?? []) {
      const label = row.querySelector("dt")?.textContent?.trim();
      const value = row.querySelector("dd")?.textContent?.trim();
      if (label) kvRows[label] = value ?? null;
    }
    const fieldLabels = Array.from(inspectorEl?.querySelectorAll(".studio-field > span") ?? []).map((n) =>
      (n.textContent ?? "").trim(),
    );
    const status = document.querySelector(".studio-status")?.textContent ?? "";
    const info = typeof d.hierarchyInfo === "function" ? d.hierarchyInfo() : null;
    return {
      rows: rowNodes.length,
      rowIds: rowNodes.map((n) => n.dataset.hierId ?? null),
      itemIds: d.items().map((i) => i.instanceId),
      selectedId,
      selectedModelId: d.items()[0].modelId,
      inspector: inspector.slice(0, 500),
      headings,
      kvRows,
      fieldLabels,
      status,
      objectCount: d.state().objectCount,
      info,
    };
  })()`);
  expect(
    "hierarchy exact virtualization contract (logical/window/rendered ids)",
    dom.info !== null &&
      dom.objectCount === 4 &&
      dom.info.logicalItems === dom.objectCount &&
      dom.info.logicalRows === dom.objectCount &&
      dom.info.renderedGroupHeads === 0 &&
      dom.info.totalHeight === dom.objectCount * 30 && // 30 = HIERARCHY_ROW_HEIGHT, no group heads
      dom.info.windowStart === 0 &&
      dom.rows === dom.info.renderedRows &&
      dom.rows === dom.info.windowEnd - dom.info.windowStart &&
      JSON.stringify(dom.rowIds) ===
        JSON.stringify(dom.itemIds.slice(dom.info.windowStart, dom.info.windowEnd)) &&
      new Set(dom.rowIds).size === dom.rows &&
      JSON.stringify(dom.info.selectedRendered) === JSON.stringify([dom.selectedId]) &&
      dom.rows === dom.objectCount &&
      dom.info.windowEnd === dom.info.logicalRows,
    dom,
  );
  expect(
    "inspector shows Model ID + GTA transform section",
    dom.headings.includes("Transform (GTA / SA-MP)") &&
      dom.headings.includes("Model Information") &&
      Object.prototype.hasOwnProperty.call(dom.kvRows, "Model ID") &&
      ["X", "Y", "Z", "RX", "RY", "RZ", "SX", "SY", "SZ"].every((label) => dom.fieldLabels.includes(label)),
    { headings: dom.headings, kvRows: dom.kvRows, fieldLabels: dom.fieldLabels },
  );
  // Selected item is bistrobar with modelId null (asserted at placement):
  // the Model ID row itself must say Unknown, not merely contain the word
  // somewhere else in the inspector.
  expect(
    "inspector marks unknown model id honestly",
    dom.selectedModelId === null && dom.kvRows["Model ID"] === "Unknown",
    { selectedModelId: dom.selectedModelId, modelIdRow: dom.kvRows["Model ID"] ?? null },
  );
  expect("status bar reports object count", /\d+ objek/.test(dom.status), dom.status);
  report.checks.push({ step: "dom", rows: dom.rows, hierarchy: dom.info, status: dom.status });

  // D: save -> clear -> reload, then compare persisted state.
  const persisted = await cdp.eval(`(async () => {
    const d = window.__objectExplorerStudio;
    const before = d.items();
    const saved = await d.saveAs("Phase4 Validation");
    const savedState = d.state();
    d.clearScene();
    await d.openScene(saved.id);
    const after = d.items();
    return { before, after, saved, savedState, afterState: d.state() };
  })()`);
  report.scene.saved = persisted.saved;
  report.scene.afterReload = persisted.afterState;
  expect("scene saved to SQLite", Boolean(persisted.saved && persisted.saved.id > 0 && persisted.saved.objectCount === 4), persisted.saved);
  expect("dirty cleared after save", persisted.savedState.dirty === false, persisted.savedState);
  expect("reloaded scene restores object count", persisted.afterState.objectCount === 4, persisted.afterState);
  expect(
    "reloaded items match saved transforms + model references",
    JSON.stringify(persisted.before) === JSON.stringify(persisted.after),
    { before: persisted.before.length, after: persisted.after.length },
  );
  report.checks.push({ step: "save-reload", scene: persisted.saved });

  // E: Pawn export — all four targets + scale/skip reporting.
  const pawn = await cdp.eval(`(() => {
    const d = window.__objectExplorerStudio;
    const items = d.items();
    const flowerClone = items.find((i) => i.modelId === 325 && i.instanceName !== items[1].instanceName);
    if (flowerClone) d.transform(flowerClone.instanceId, { sx: 1.5 });
    const streamer = d.exportPawn("streamer", "all", 3);
    const samp = d.exportPawn("samp", "all", 3);
    const player = d.exportPawn("player", "all", 2);
    const ex = d.exportPawn("streamer-ex", "all", 2);
    return { streamer, samp, player, ex };
  })()`);
  report.export = {
    streamer: { exported: pawn.streamer.exported, skipped: pawn.streamer.skipped, warnings: pawn.streamer.warnings },
    samp: { exported: pawn.samp.exported },
    player: { exported: pawn.player.exported },
    ex: { exported: pawn.ex.exported },
    streamerCode: pawn.streamer.code,
  };
  expect("streamer export: exported/skipped/scale warning", pawn.streamer.exported === 2 && pawn.streamer.skipped === 2 && pawn.streamer.warnings >= 1, report.export.streamer);
  expect("streamer code has #include <streamer>", pawn.streamer.code.includes("#include <streamer>"));
  expect(
    "CreateDynamicObject uses real Model ID + 12 args",
    /CreateDynamicObject\(325, -?[\d.]+(?:, -?[\d.]+){5}, -1, -1, -1, 300\.000, 0\.000\);/.test(pawn.streamer.code),
  );
  expect("streamer code never invents Model IDs (no NaN / undefined / null)", !/NaN|undefined|null/.test(pawn.streamer.code.split("// ---")[0]));
  expect(
    "skipped objects are reported as comments",
    /\/\/ SKIPPED \[/.test(pawn.streamer.code) && /Model ID tidak diketahui/.test(pawn.streamer.code),
  );
  expect("scale is reported, not silently dropped", /scale preview-only|skala \(1\.500/.test(pawn.streamer.code), pawn.streamer.code.slice(-400));
  expect("CreateObject (samp) target", /^CreateObject\(325, /m.test(pawn.samp.code) && pawn.samp.code.includes("#include <a_samp>"));
  expect("CreatePlayerObject target", /^CreatePlayerObject\(0, 325, /m.test(pawn.player.code));
  expect(
    "CreateDynamicObjectEx target",
    /^CreateDynamicObjectEx\(325, .*\{-1\}, \{-1\}, \{-1\}, \{-1\}, 0\);/m.test(pawn.ex.code),
    pawn.ex.code.split(/\r?\n/).find((l) => l.startsWith("CreateDynamicObjectEx")),
  );
  report.checks.push({ step: "pawn-export", exported: pawn.streamer.exported, skipped: pawn.streamer.skipped, warnings: pawn.streamer.warnings });

  // F: real raycast picking through CDP mouse input on a single framed object.
  const pickId = await cdp.eval(`(async () => {
    const d = window.__objectExplorerStudio;
    d.clearScene();
    const id = await d.addObject("flowera.dff", { modelId: 325, modelName: "flowera", at: [0, 0, 1] });
    await d.loadTemplate("flowera.dff");
    d.transform(id, { rz: 30 });
    d.select([]);
    d.frame();
    const canvas = document.querySelector(".studio-canvas-host canvas");
    const rect = canvas.getBoundingClientRect();
    return { id, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
  })()`);
  await sleep(700);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pickId.cx, y: pickId.cy, button: "none" });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pickId.cx, y: pickId.cy, button: "left", clickCount: 1 });
  await sleep(60);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pickId.cx, y: pickId.cy, button: "left", clickCount: 1 });
  await sleep(400);
  const picked = await cdp.eval(`window.__objectExplorerStudio.state().selected`);
  expect("viewport click picks the object under the cursor", picked.length === 1 && picked[0] === pickId.id, { picked, want: pickId.id });
  report.checks.push({ step: "picking", picked });
  report.screenshots.push(await cdp.screenshot("studio-03-selected-gizmo.png"));

  // F2: drag the real Translate gizmo X handle with CDP mouse input.
  // Use the spec-form probe (same contract as validate-gizmo.mjs): press
  // ON the handle shaft (pressX/pressY), drag along the axis' screen
  // direction to dragX/dragY. The legacy gizmoProbe("x", px) form returns
  // tx/ty = the drag TARGET beyond the handle, so pressing there misses
  // the picker, and moving horizontally ignores the axis screen direction
  // — that combination dragged nothing on Windows (x stayed 0).
  const beforeDrag = await cdp.eval(`(() => {
    const d = window.__objectExplorerStudio;
    d.setMode("translate", "world");
    return { item: d.items()[0], probe: d.gizmoProbe({ mode: "translate", axis: "x", pixels: 56 }) };
  })()`);
  let drag = { moved: false };
  const probe = beforeDrag.probe;
  const probeOk =
    probe &&
    probe.mode === "translate" &&
    probe.axis === "x" &&
    [probe.pressX, probe.pressY, probe.dragX, probe.dragY].every((v) => Number.isFinite(v));
  if (probeOk) {
    const p = probe;
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.pressX, y: p.pressY, button: "none" });
    await sleep(150);
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.pressX, y: p.pressY, button: "left", buttons: 1, clickCount: 1 });
    await sleep(100);
    for (let i = 1; i <= 8; i += 1) {
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: p.pressX + ((p.dragX - p.pressX) * i) / 8,
        y: p.pressY + ((p.dragY - p.pressY) * i) / 8,
        button: "left",
        buttons: 1,
      });
      await sleep(35);
    }
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.dragX, y: p.dragY, button: "left", buttons: 0, clickCount: 1 });
    await sleep(350);
    drag = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const item = d.items()[0];
      const undo = d.undo();
      const restored = d.items()[0];
      d.redo();
      return { x: item.x, y: item.y, z: item.z, undo, restoredX: restored.x, finalX: d.items()[0].x };
    })()`);
  }
  expect(
    "gizmo X-axis drag moves the object",
    Boolean(probeOk) &&
      Math.abs(drag.x - beforeDrag.item.x) > 0.05 &&
      near(drag.y, beforeDrag.item.y, 0.02) &&
      near(drag.z, beforeDrag.item.z, 0.02),
    { before: beforeDrag.item, probe, drag },
  );
  expect(
    "gizmo drag is one undo step and redo restores it",
    Boolean(drag.undo) && near(drag.restoredX, beforeDrag.item.x, 1e-3) && near(drag.finalX, drag.x, 1e-3),
    drag,
  );
  report.checks.push({ step: "gizmo-drag", before: beforeDrag.item.x, after: drag.x, undoLabel: drag.undo });

  // G: real header menu + modal dialogs (Export Pawn / Scenes),
  // screenshots. P12-1: commands live in File menu, not a toolbar.
  await cdp.eval(`(() => {
    document.querySelector('[data-blender-menu-btn="File"]')?.click();
    const btn = Array.from(document.querySelectorAll('[data-blender-menu="File"] .blender-menu-item')).find((b) => (b.textContent || "").includes("Export Pawn"));
    btn?.click();
  })()`);
  await sleep(400);
  const exportDialog = await cdp.eval(`(() => {
    const pre = document.querySelector(".studio-export-preview")?.textContent ?? "";
    return { modal: Boolean(document.querySelector(".modal")), preview: pre.slice(0, 300), summary: document.querySelector(".studio-export-summary")?.textContent ?? "" };
  })()`);
  expect("Export dialog opens from File menu with live preview", exportDialog.modal && exportDialog.preview.includes("CreateDynamicObject"), exportDialog);
  report.screenshots.push(await cdp.screenshot("studio-04-export-dialog.png"));
  await cdp.eval(`document.querySelector(".modal-close")?.click()`);
  await sleep(200);

  await cdp.eval(`(() => {
    document.querySelector('[data-blender-menu-btn="File"]')?.click();
    const btn = Array.from(document.querySelectorAll('[data-blender-menu="File"] .blender-menu-item')).find((b) => (b.textContent || "").trim() === "Scenes…");
    btn?.click();
  })()`);
  await sleep(700);
  const scenesDialog = await cdp.eval(`(() => ({
    modal: Boolean(document.querySelector(".modal")),
    rows: document.querySelectorAll(".studio-scene-row").length,
    hasValidationScene: Array.from(document.querySelectorAll(".studio-scene-name")).some((n) => (n.textContent || "").includes("Phase4 Validation")),
  }))()`);
  expect("Scenes dialog lists saved scenes", scenesDialog.modal && scenesDialog.rows >= 1 && scenesDialog.hasValidationScene, scenesDialog);
  report.screenshots.push(await cdp.screenshot("studio-05-scene-manager.png"));
  await cdp.eval(`document.querySelector(".modal-close")?.click()`);
  await sleep(200);

  // H: performance scenes 10 / 50 / 100 / 250 / 500 instances.
  for (const n of [10, 50, 100, 250, 500]) {
    const row = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.clearScene();
      const t0 = performance.now();
      await d.addMany("bistrobar.dff", ${n}, { modelId: null, spacing: 8 });
      await d.loadTemplate("bistrobar.dff");
      const addMs = performance.now() - t0;
      d.select([]);
      d.frame();
      await new Promise((r) => setTimeout(r, 400));
      const stats = d.stats();
      const fps = await d.measure(45);
      const t1 = performance.now();
      const saved = await d.saveAs("Phase4 Scale ${n}");
      const saveMs = performance.now() - t1;
      return { n: ${n}, addMs, stats, fps, saveMs, savedId: saved?.id ?? null };
    })()`);
    await sleep(400);
    report.screenshots.push(await cdp.screenshot(`studio-06-scale-${n}.png`));
    const reload = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.clearScene();
      const t = performance.now();
      await d.openScene(${row.savedId});
      await d.loadTemplate("bistrobar.dff");
      const loadMs = performance.now() - t;
      return { loadMs, count: d.state().objectCount, visuals: d.stats().visuals };
    })()`);
    report.perf.push({ ...row, reload });
    expect(`${n} instances placed and persisted`, reload.count === n && reload.visuals === n, reload);
  }

  // I: cleanup validation scenes + reset view state.
  const cleanup = await cdp.eval(`(async () => {
    const d = window.__objectExplorerStudio;
    const scenes = await d.listScenes();
    const created = scenes.filter((s) => s.name.startsWith("Phase4 "));
    for (const s of created) await d.deleteScene(s.id);
    const remaining = await d.listScenes();
    return { deleted: created.map((s) => s.name), totalScenes: remaining.length + created.length, remaining: remaining.length };
  })()`);
  report.cleanup = cleanup;
  expect("validation scenes removed from DB", cleanup.deleted.length === 6, cleanup);

  report.finishedAt = new Date().toISOString();
  report.failureCount = failures.length;
  report.failures = failures;
  writeFileSync(resolve(OUT_DIR, "studio-validation.json"), JSON.stringify(report, null, 2));

  console.log(
    JSON.stringify(
      {
        checks: report.checks.length,
        failures: failures.length,
        screenshots: report.screenshots.map((s) => s.file),
        perf: report.perf.map((p) => ({
          n: p.n,
          addMs: Math.round(p.addMs),
          calls: p.stats.renderer.calls,
          triangles: p.stats.renderer.triangles,
          geometries: p.stats.renderer.geometries,
          templates: p.stats.templates,
          fps: Math.round(p.fps.fps),
          renderMs: +p.fps.renderMs.toFixed(2),
          saveMs: Math.round(p.saveMs),
          loadMs: Math.round(p.reload.loadMs),
          heapMB: p.stats.memory ? +(p.stats.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
        })),
        export: { exported: report.export.streamer?.exported, skipped: report.export.streamer?.skipped, warnings: report.export.streamer?.warnings },
        scene: { saved: report.scene.saved?.name, objectCount: report.scene.saved?.objectCount },
      },
      null,
      2,
    ),
  );

  if (failures.length > 0) {
    for (const f of failures) console.error("  FAIL", f);
    process.exit(1);
  }

  // Best-effort reload so the app re-bootstraps on a clean studio. WebView2 may
  // not answer the CDP reload command, so do not await it indefinitely.
  try {
    await Promise.race([cdp.send("Page.reload"), sleep(1500)]);
  } catch {
    // ignore: the report is already written
  }
  console.log("studio validation passed");
  process.exit(0);
}

main().catch((error) => {
  console.error("studio validation failed:", error);
  for (const f of failures) console.error("  FAIL", f);
  process.exit(1);
});
