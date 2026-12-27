// Phase 6 P6-5 — headless hierarchy/selection/undo benchmark (Linux).
//
// Measures what can be measured honestly without WebView2, separating:
//   flatten      buildHierarchyList() grouping/flattening (real code)
//   fullRender   building EVERY hierarchy row element (pre-virtualization
//                behaviour) with the real row builders
//   windowRender building only the virtualized window (viewport 360px,
//                overscan 8, scrolled to the middle)
//   selection    SceneDoc selection set + selectedItems() + Studio3D
//                setSelection() for one item (real three/studio code,
//                headless stubs like test-phase5)
//   syncVisuals  the view's syncVisuals loop replicated over real
//                Studio3D.syncItem()/itemIds()/hasVisual() + setSelection
//   flush        Studio3D.flushInstanced() rebuild for one entry (all
//                items share one entry, so instancing is active)
//   undoCmd      History undo/redo of one TransformCommand, command only
//                (listener = no-op)
//   undoFull / undoWindow
//                undo + hierarchy re-render (full vs windowed), i.e. what
//                the history listener used to cost vs costs now, minus
//                toolbar/inspector/status and minus syncVisuals (measured
//                separately above)
//
// DOM caveat: there is no jsdom in the dependencies and none is installed.
// Row building runs against a minimal fake DOM (createElement /
// addEventListener / appendChild only), so fullRender/windowRender numbers
// are the JS element+handler construction cost ONLY — a lower bound that
// excludes browser layout, style, paint and GC of a real 40k-element tree.
// Element/handler counts are exact. Real WebView2 numbers come from
// scripts/validate-hierarchy.mjs on Windows; nothing here claims them.
//
// Usage: node scripts/bench-hierarchy.mjs [--counts 500,1000,2000,5000]
// Output: table on stdout + JSON summary line. Exit 0 always (benchmark,
// not a gate) unless it crashes.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import * as THREE from "three";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-hierarchy-bench-"));

function bundle(entry, name) {
  const outfile = join(tmp, name);
  buildSync({
    entryPoints: [resolve(__dirname, entry)],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    outfile,
    logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}

// ------------------------------------------------------------- fake DOM
// Just enough for src/ui/dom.ts el()/replace(): createElement,
// addEventListener, setAttribute, appendChild/removeChild/firstChild,
// className, textContent. Counts are exact; timing excludes layout/paint.
class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.listeners = 0;
    this.attrs = {};
    this.className = "";
    this._text = "";
    this.style = {};
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    return child;
  }
  addEventListener() {
    this.listeners += 1;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent ?? "").join("");
  }
}
globalThis.Node = FakeNode;
globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => {
    const node = new FakeNode("#text");
    node._text = String(text);
    return node;
  },
};

function countTree(node) {
  let elements = 0;
  let handlers = 0;
  const walk = (n) => {
    if (n.tagName !== "#TEXT") elements += 1;
    handlers += n.listeners ?? 0;
    for (const c of n.children ?? []) walk(c);
  };
  walk(node);
  return { elements, handlers };
}

const hierarchyMod = await bundle("../src/studio/hierarchy.ts", "hierarchy.mjs");
const modelMod = await bundle("../src/studio/model.ts", "model.mjs");
const commandsMod = await bundle("../src/studio/commands.ts", "commands.mjs");
const historyMod = await bundle("../src/studio/history.ts", "history.mjs");
const studioMod = await bundle("../src/three/studio.ts", "studio3d.mjs");
const domMod = await bundle("../src/ui/dom.ts", "dom.mjs");

const {
  buildHierarchyList,
  hierarchyWindow,
  hierarchyGroupHead,
  hierarchyItemRow,
  HIERARCHY_OVERSCAN,
} = hierarchyMod;

const countsArg = process.argv.find((a) => a.startsWith("--counts="))?.slice("--counts=".length);
const counts = (countsArg ? countsArg.split(",").map(Number) : [500, 1000, 2000, 5000]).filter(
  (n) => Number.isInteger(n) && n > 0,
);
const VIEWPORT = 360;

function makeItems(n) {
  const items = [];
  for (let i = 0; i < n; i += 1) {
    items.push({
      instanceId: `obj-${i}`,
      instanceName: `bistrobar ${i + 1}`,
      entryName: "bistrobar.dff",
      modelId: 1010,
      modelName: "bistrobar",
      x: (i % 71) * 8,
      y: Math.floor(i / 71) * 8,
      z: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      sx: 1,
      sy: 1,
      sz: 1,
      visible: true,
      locked: i % 100 === 0,
      group: "",
      materials: [],
    });
  }
  return items;
}

const handlers = {
  onSelect() {},
  onRename() {},
  onDuplicate() {},
  onDelete() {},
  onToggleVisibility() {},
  onToggleLock() {},
};

function renderRows(list, start, end, selection) {
  const host = new FakeNode("div");
  const blocks = [];
  for (let i = start; i < end; i += 1) {
    const row = list.rows[i];
    blocks.push(
      row.kind === "group"
        ? hierarchyGroupHead(row.group, row.count)
        : hierarchyItemRow(row.item, row.grouped, selection.has(row.item.instanceId), handlers),
    );
  }
  domMod.replace(host, domMod.el("div", { class: "studio-tree" }, ...blocks));
  return host;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Times fn over `reps` runs after 2 warmups; returns median ms. */
function timeMedian(fn, reps) {
  fn();
  fn();
  const samples = [];
  for (let i = 0; i < reps; i += 1) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  return median(samples);
}

function makeStudio3dStub(items) {
  const s = Object.create(studioMod.Studio3D.prototype);
  s.disposed = true; // requestRender() becomes a no-op, as in test-phase5
  s.scene = new THREE.Scene();
  s.items = new Map();
  s.templates = new Map();
  s.instanced = new Map();
  s.entryCounts = new Map([["bistrobar.dff", items.length]]);
  // P7-4 material-preview fields + P9-1 lock set (harness parity with
  // test-hierarchy.mjs; without these flushInstanced crashes).
  s.plainEntryCounts = new Map([["bistrobar.dff", items.length]]);
  s.instancedItemIds = new Set();
  s.itemMaterials = new Map();
  s.itemPreviewStatuses = new Map();
  s.overrideMaterials = new Map();
  s.previewTextures = new Map();
  s.textureStates = new Map();
  s.texturePromises = new Map();
  s.textureWaiters = new Map();
  s.loadTexture = null;
  s.events = { onError() {} };
  s.lockedIds = new Set(items.filter((i) => i.locked).map((i) => i.instanceId));
  s.dirtyInstanced = new Set();
  s.instancedFlushQueued = false;
  s.selection = [];
  s.helpers = [];
  s.anchor = new THREE.Object3D();
  s.transform = { detach() {}, attach() {} };
  s.raycaster = new THREE.Raycaster();
  s.camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 1000);
  const geometry = new THREE.BoxGeometry(2, 2, 2);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const templateRoot = new THREE.Group();
  templateRoot.add(new THREE.Mesh(geometry, material));
  s.templates.set("bistrobar.dff", {
    root: templateRoot,
    stats: { meshes: 1, triangles: 12, vertices: 24, materials: 1, textures: 0 },
    refs: items.length,
    disposed: false,
    primitives: [{ geometry, material, localMatrix: new THREE.Matrix4() }],
    localBox: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)),
    hasMaterialArray: false,
    materials: [material],
    slotMap: {
      basis: "dff-single-geometry",
      geometryCount: 1,
      materialCount: 1,
      bySlot: new Map([[0, [0]]]),
    },
  });
  for (const item of items) {
    const group = new THREE.Group();
    group.userData.instanceId = item.instanceId;
    group.userData.entryName = item.entryName;
    group.userData.template = s.templates.get(item.entryName);
    group.position.set(item.x, 0, -item.y);
    group.visible = true;
    group.updateMatrixWorld(true);
    s.items.set(item.instanceId, group);
    s.scene.add(group);
  }
  s.flushInstanced(); // activate instancing before timing (dirty via sync below)
  s.markInstancedDirty("bistrobar.dff");
  s.flushInstanced();
  return s;
}

const results = [];
for (const n of counts) {
  const items = makeItems(n);
  const doc = new modelMod.SceneDoc();
  doc.replaceAll(items.map((i) => ({ ...i })));
  const list = buildHierarchyList(doc.items);
  const midScroll = Math.max(0, list.totalHeight / 2 - VIEWPORT / 2);
  const win = hierarchyWindow(list, midScroll, VIEWPORT, HIERARCHY_OVERSCAN);
  const selection = new Set([doc.items[n - 1].instanceId]);
  const reps = n <= 500 ? 30 : n <= 1000 ? 20 : n <= 2000 ? 12 : 6;

  const flattenMs = timeMedian(() => buildHierarchyList(doc.items), reps * 4);
  // P9-1: filtered flatten (query matches all; lockedOnly matches 1%).
  const filterQueryMs = timeMedian(
    () => buildHierarchyList(doc.items, { query: "bistrobar", visibleOnly: false, lockedOnly: false }),
    reps * 4,
  );
  const filterLockedMs = timeMedian(
    () => buildHierarchyList(doc.items, { query: "", visibleOnly: false, lockedOnly: true }),
    reps * 4,
  );

  let fullTree = null;
  const fullRenderMs = timeMedian(() => {
    fullTree = renderRows(list, 0, list.rows.length, selection);
  }, reps);
  const fullCounts = countTree(fullTree);

  let winTree = null;
  const windowRenderMs = timeMedian(() => {
    const w = hierarchyWindow(list, midScroll, VIEWPORT, HIERARCHY_OVERSCAN);
    winTree = renderRows(list, w.start, w.end, selection);
  }, reps * 4);
  const winCounts = countTree(winTree);

  // Selection of the last item: doc set + selectedItems + Studio3D helpers.
  const s = makeStudio3dStub(doc.items);
  const lastId = doc.items[n - 1].instanceId;
  const selectionMs = timeMedian(() => {
    doc.selection = new Set([lastId]);
    doc.selectedItems();
    s.setSelection([lastId]);
  }, reps * 4);

  // syncVisuals loop (view code replicated over real Studio3D methods).
  const syncVisualsMs = timeMedian(() => {
    const ids = new Set(doc.items.map((item) => item.instanceId));
    for (const existing of s.itemIds()) {
      if (!ids.has(existing)) s.removeItem(existing);
    }
    for (const item of doc.items) {
      if (s.hasVisual(item.instanceId)) s.syncItem(item);
      else s.addItem(item);
    }
    s.setSelection(Array.from(doc.selection));
  }, reps);
  // Instanced rebuild triggered by syncItem's markInstancedDirty.
  const flushMs = timeMedian(() => {
    s.markInstancedDirty("bistrobar.dff");
    s.flushInstanced();
  }, reps);
  // Partial sync (P6-5): one changed id through syncItem + setSelection,
  // then the instanced flush it dirties. This is the undo/redo visual cost
  // after the intervention, vs syncVisualsMs + flushMs before it.
  const midItem = doc.items[Math.floor(n / 2)];
  const syncPartialMs = timeMedian(() => {
    s.updateItemVisual(midItem);
    s.setSelection(Array.from(doc.selection));
  }, reps * 4);
  const syncPartialFlushMs = timeMedian(() => {
    s.updateItemVisual(midItem);
    s.setSelection(Array.from(doc.selection));
    s.flushInstanced();
  }, reps);

  // Undo/redo of one transform: command only, then + hierarchy re-render.
  const target = doc.items[Math.floor(n / 2)];
  const before = modelMod.transformOf(target);
  const after = { ...before, x: before.x + 1 };
  const mkHistory = (listener) => {
    const h = new historyMod.History(listener);
    h.execute(new commandsMod.TransformCommand(doc, [{ id: target.instanceId, before, after }], "bench"));
    return h;
  };
  const undoSamples = { cmd: [], full: [], window: [] };
  for (const [key, listener] of [
    ["cmd", () => {}],
    ["full", () => renderRows(buildHierarchyList(doc.items), 0, n, doc.selection)],
    [
      "window",
      () => {
        const l = buildHierarchyList(doc.items);
        const w = hierarchyWindow(l, midScroll, VIEWPORT, HIERARCHY_OVERSCAN);
        renderRows(l, w.start, w.end, doc.selection);
      },
    ],
  ]) {
    const h = mkHistory(listener);
    h.undo();
    h.redo(); // warmup
    for (let i = 0; i < reps; i += 1) {
      const t0 = performance.now();
      h.undo();
      h.redo();
      undoSamples[key].push((performance.now() - t0) / 2); // per undo-or-redo
    }
  }

  const row = {
    count: n,
    logicalRows: list.rows.length,
    flattenMs,
    filterQueryMs,
    filterLockedMs,
    fullRenderMs,
    fullElements: fullCounts.elements,
    fullHandlers: fullCounts.handlers,
    windowRows: win.end - win.start,
    windowRenderMs,
    windowElements: winCounts.elements,
    windowHandlers: winCounts.handlers,
    selectionMs,
    syncVisualsMs,
    flushInstancedMs: flushMs,
    syncPartialMs,
    syncPartialFlushMs,
    undoCmdMs: median(undoSamples.cmd),
    undoFullRenderMs: median(undoSamples.full),
    undoWindowRenderMs: median(undoSamples.window),
  };
  results.push(row);
  console.log(
    `n=${n} flatten=${flattenMs.toFixed(3)}ms filterQuery=${filterQueryMs.toFixed(3)}ms ` +
      `filterLocked=${filterLockedMs.toFixed(3)}ms fullRender=${fullRenderMs.toFixed(2)}ms ` +
      `(${fullCounts.elements} el, ${fullCounts.handlers} handlers) ` +
      `windowRender=${windowRenderMs.toFixed(3)}ms (${row.windowRows} rows, ${winCounts.elements} el) ` +
      `selection=${selectionMs.toFixed(3)}ms syncVisuals=${syncVisualsMs.toFixed(2)}ms ` +
      `flush=${flushMs.toFixed(2)}ms syncPartial+flush=${syncPartialFlushMs.toFixed(2)}ms undoCmd=${row.undoCmdMs.toFixed(3)}ms ` +
      `undo+full=${row.undoFullRenderMs.toFixed(2)}ms undo+window=${row.undoWindowRenderMs.toFixed(3)}ms`,
  );
}

console.log(
  "catatan: DOM palsu minimal (tanpa layout/style/paint WebView2); angka render = biaya konstruksi elemen+handler saja (batas bawah), hitungan elemen/handler eksak.",
);
console.log(JSON.stringify({ viewport: VIEWPORT, overscan: HIERARCHY_OVERSCAN, results }, null, 2));
