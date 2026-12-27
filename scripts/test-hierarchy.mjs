// Phase 6 P6-5 regression tests: hierarchy flattening/window/reveal logic,
// selection + undo/redo for non-rendered items, command affectedIds, row
// builders, and Studio3D.updateItemVisual in-place instanced sync.
// Headless (esbuild bundle + minimal fake DOM for the row builders, same
// pattern as test-phase5). Real DOM scroll/focus behaviour is validated on
// Windows by scripts/validate-hierarchy.mjs — not claimed here.
//
// Usage: node scripts/test-hierarchy.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import * as THREE from "three";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-hierarchy-test-"));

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

// Minimal fake DOM for src/ui/dom.ts el() (see bench-hierarchy.mjs).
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

const hierarchyMod = await bundle("../src/studio/hierarchy.ts", "hierarchy.mjs");
const modelMod = await bundle("../src/studio/model.ts", "model.mjs");
const commandsMod = await bundle("../src/studio/commands.ts", "commands.mjs");
const historyMod = await bundle("../src/studio/history.ts", "history.mjs");
const studioMod = await bundle("../src/three/studio.ts", "studio3d.mjs");

const {
  buildHierarchyList,
  hierarchyWindow,
  hierarchyScrollTopToReveal,
  clampHierarchyScrollTop,
  hierarchyGroupHead,
  hierarchyItemRow,
  HIERARCHY_ROW_HEIGHT,
  HIERARCHY_GROUP_HEIGHT,
  HIERARCHY_OVERSCAN,
} = hierarchyMod;

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
}

function item(id, group = "", extra = {}) {
  return {
    instanceId: id,
    instanceName: `obj ${id}`,
    entryName: "bistrobar.dff",
    modelId: 1010,
    modelName: "bistrobar",
    x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1,
    visible: true,
    group,
    ...extra,
  };
}
const rowIds = (list) =>
  list.rows.map((r) => (r.kind === "group" ? `head:${r.group}` : r.item.instanceId));

// ------------------------------------------------------------ flattening
{
  const empty = buildHierarchyList([]);
  check("empty list", empty.rows.length === 0 && empty.totalHeight === 0);

  // Interleaved groups: visual order must match the pre-virtualization
  // renderer (groups in first-appearance order, doc order inside a group).
  const items = [item("a", "g1"), item("b"), item("c", "g1"), item("d", "g2"), item("e")];
  const list = buildHierarchyList(items);
  check(
    "grouped order preserved",
    JSON.stringify(rowIds(list)) === JSON.stringify(["head:g1", "a", "c", "b", "e", "head:g2", "d"]),
    JSON.stringify(rowIds(list)),
  );
  check("group counts", list.rows[0].count === 2 && list.rows[5].count === 1);
  check(
    "tops/heights accumulate",
    list.rows[0].top === 0 &&
      list.rows[0].height === HIERARCHY_GROUP_HEIGHT &&
      list.rows[1].top === HIERARCHY_GROUP_HEIGHT &&
      list.rows[1].height === HIERARCHY_ROW_HEIGHT &&
      list.totalHeight === 2 * HIERARCHY_GROUP_HEIGHT + 5 * HIERARCHY_ROW_HEIGHT,
    String(list.totalHeight),
  );
  check(
    "itemRowIndex maps every item",
    list.itemRowIndex.get("a") === 1 && list.itemRowIndex.get("e") === 4 && list.itemRowIndex.get("d") === 6,
  );
  check(
    "grouped flag only under a header",
    list.rows[1].grouped === true && list.rows[3].grouped === false && list.rows[6].grouped === true,
  );
}

// ---------------------------------------------------------------- window
{
  const items = Array.from({ length: 5000 }, (_, i) => item(`obj-${i}`));
  const list = buildHierarchyList(items);
  const viewport = 360;

  const top = hierarchyWindow(list, 0, viewport);
  check("window at top starts at 0", top.start === 0 && top.topSpacer === 0);
  check(
    "window at top bounded",
    top.end === Math.ceil(viewport / HIERARCHY_ROW_HEIGHT) + HIERARCHY_OVERSCAN,
    String(top.end),
  );

  const midScroll = list.totalHeight / 2;
  const mid = hierarchyWindow(list, midScroll, viewport);
  const rendered = mid.end - mid.start;
  check("window mid bounded (<200 rows at 5000)", rendered <= 29 && rendered < 200, String(rendered));
  check(
    "spacers + rendered heights = total",
    mid.topSpacer + rendered * HIERARCHY_ROW_HEIGHT + mid.bottomSpacer === list.totalHeight,
  );
  check(
    "window covers the viewport",
    list.rows[mid.start].top <= midScroll &&
      list.rows[mid.end - 1].top + HIERARCHY_ROW_HEIGHT >= midScroll + viewport,
  );

  const beyond = hierarchyWindow(list, list.totalHeight * 2, viewport);
  check("scroll beyond end clamps to last rows", beyond.end === 5000 && beyond.bottomSpacer === 0);
  const negative = hierarchyWindow(list, -500, viewport);
  check("negative scroll clamps to top", negative.start === 0);
  const noViewport = hierarchyWindow(list, 0, 0);
  check("zero viewport falls back, still renders", noViewport.end > 0 && noViewport.end < 100);
  const noOverscan = hierarchyWindow(list, 0, viewport, 0);
  check("overscan 0 renders visible only", noOverscan.end === Math.ceil(viewport / HIERARCHY_ROW_HEIGHT));
  check(
    "clampHierarchyScrollTop bounds",
    clampHierarchyScrollTop(list, -1, viewport) === 0 &&
      clampHierarchyScrollTop(list, 1e9, viewport) === list.totalHeight - viewport &&
      clampHierarchyScrollTop(list, Number.NaN, viewport) === 0,
  );

  // Group header inside the window when scrolled to a group boundary.
  const grouped = buildHierarchyList([
    ...Array.from({ length: 100 }, (_, i) => item(`a-${i}`, "Alpha")),
    ...Array.from({ length: 100 }, (_, i) => item(`b-${i}`, "Beta")),
  ]);
  const betaHead = grouped.rows.findIndex((r) => r.kind === "group" && r.group === "Beta");
  const win = hierarchyWindow(grouped, grouped.rows[betaHead].top, viewport, 0);
  check("window at group boundary includes header", win.start === betaHead);
}

// ---------------------------------------------------------------- reveal
{
  const items = Array.from({ length: 5000 }, (_, i) => item(`obj-${i}`));
  const list = buildHierarchyList(items);
  const viewport = 360;

  const lastIndex = list.itemRowIndex.get("obj-4999");
  const revealLast = hierarchyScrollTopToReveal(list, lastIndex, 0, viewport);
  check(
    "reveal last item scrolls to bottom",
    revealLast === list.totalHeight - viewport,
    String(revealLast),
  );
  const win = hierarchyWindow(list, revealLast, viewport);
  check("revealed last item is rendered", lastIndex >= win.start && lastIndex < win.end);

  const visibleIndex = 5;
  check(
    "reveal already-visible row keeps scroll",
    hierarchyScrollTopToReveal(list, visibleIndex, 0, viewport) === 0,
  );
  const above = hierarchyScrollTopToReveal(list, 10, 5000, viewport);
  check("reveal row above aligns to top", above === list.rows[10].top);
  const belowIndex = 1000;
  const below = hierarchyScrollTopToReveal(list, belowIndex, 0, viewport);
  check(
    "reveal row below aligns to bottom",
    below === list.rows[belowIndex].top + HIERARCHY_ROW_HEIGHT - viewport,
  );
  check(
    "reveal unknown index keeps clamped scroll",
    hierarchyScrollTopToReveal(list, 99999, 300, viewport) === 300,
  );
}

// ------------------------------------------- selection/undo off-window
{
  const doc = new modelMod.SceneDoc();
  doc.replaceAll(Array.from({ length: 5000 }, (_, i) => item(`obj-${i}`)));
  const list = buildHierarchyList(doc.items);
  const win = hierarchyWindow(list, 0, 360);
  const lastId = "obj-4999";
  check("last item starts outside rendered window", list.itemRowIndex.get(lastId) >= win.end);

  const seen = [];
  const history = new historyMod.History((cmd) => seen.push(cmd));
  doc.selection = new Set([lastId]);
  check(
    "non-rendered item selectable + inspector source works",
    doc.selectedItems().length === 1 && doc.selectedItems()[0].instanceId === lastId,
  );

  const before = modelMod.transformOf(doc.get(lastId));
  const after = { ...before, x: 123.5 };
  history.execute(
    new commandsMod.TransformCommand(doc, [{ id: lastId, before, after }], "move last"),
  );
  check("transform applies to non-rendered item", doc.get(lastId).x === 123.5);
  history.undo();
  check("undo restores non-rendered item", doc.get(lastId).x === before.x);
  history.redo();
  check("redo reapplies to non-rendered item", doc.get(lastId).x === 123.5);
  check(
    "history listener receives command with affectedIds",
    seen.length === 3 && seen.every((c) => c.affectedIds?.[0] === lastId),
  );

  // Delete + undo of a non-rendered item restores it and its selection.
  doc.selection = new Set([lastId]);
  history.execute(
    new commandsMod.RemoveItemsCommand(doc, [{ item: doc.get(lastId), index: doc.indexOf(lastId) }]),
  );
  check("delete removes non-rendered item", doc.items.length === 4999 && !doc.get(lastId));
  history.undo();
  check(
    "undo delete restores item at index + selection",
    doc.items.length === 5000 &&
      doc.items[4999].instanceId === lastId &&
      doc.selection.has(lastId),
  );

  // affectedIds / affectsVisuals contract per command type.
  const rename = new commandsMod.RenameCommand(doc, lastId, "a", "b");
  check("rename: affectedIds + no visual sync", rename.affectedIds[0] === lastId && rename.affectsVisuals === false);
  const group = new commandsMod.GroupCommand(doc, [{ id: lastId, before: "", after: "G" }], "g");
  check("group: affectedIds + no visual sync", group.affectedIds[0] === lastId && group.affectsVisuals === false);
  const vis = new commandsMod.VisibilityCommand(doc, [{ id: lastId, before: true, after: false }], "v");
  check("visibility: affectedIds, visuals affected", vis.affectedIds[0] === lastId && vis.affectsVisuals !== false);
  const add = new commandsMod.AddItemsCommand(doc, [{ item: item("new-1"), index: 5000 }]);
  check("add: affectedIds", add.affectedIds[0] === "new-1");
}

// ------------------------------------------------------------ row builders
{
  const handlers = { onSelect() {}, onRename() {}, onDuplicate() {}, onDelete() {}, onToggleVisibility() {} };
  const row = hierarchyItemRow(item("obj-1"), true, true, handlers);
  const count = (node) => {
    let elements = node.tagName === "#TEXT" ? 0 : 1;
    let listeners = node.listeners ?? 0;
    for (const c of node.children) {
      const sub = count(c);
      elements += sub.elements;
      listeners += sub.listeners;
    }
    return { elements, listeners };
  };
  const counts = count(row);
  check("row = 8 elements / 6 handlers (as before)", counts.elements === 8 && counts.listeners === 6,
    JSON.stringify(counts));
  check(
    "row classes + data attrs",
    row.className.includes("studio-tree-row--active") &&
      row.className.includes("studio-tree-row--grouped") &&
      row.attrs["data-hier-id"] === "obj-1" &&
      row.attrs["data-hier-action"] === "row",
  );
  const head = hierarchyGroupHead("Alpha", 42);
  check(
    "group head markup",
    head.className === "studio-group-head" && head.attrs["data-hier-group"] === "Alpha" &&
      head.textContent.includes("Alpha") && head.textContent.includes("42"),
  );
  const hiddenRow = hierarchyItemRow(item("obj-2", "", { visible: false }), false, false, handlers);
  check("hidden row eye + no active class",
    hiddenRow.textContent.includes("○") && !hiddenRow.className.includes("--active"));
}

// ------------------------------------- updateItemVisual in-place sync
{
  const s = Object.create(studioMod.Studio3D.prototype);
  s.disposed = true;
  s.scene = new THREE.Scene();
  s.items = new Map();
  s.templates = new Map();
  s.instanced = new Map();
  s.entryCounts = new Map([["bistrobar.dff", 70]]);
  // P7-4 material preview fields (all items plain in this harness).
  s.plainEntryCounts = new Map([["bistrobar.dff", 70]]);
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
  s.dirtyInstanced = new Set();
  s.instancedFlushQueued = false;
  s.selection = [];
  s.helpers = [];
  const geometry = new THREE.BoxGeometry(2, 2, 2);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const templateRoot = new THREE.Group();
  templateRoot.add(new THREE.Mesh(geometry, material));
  s.templates.set("bistrobar.dff", {
    root: templateRoot,
    stats: { meshes: 1, triangles: 12, vertices: 24, materials: 1, textures: 0 },
    refs: 70,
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
  const items = Array.from({ length: 70 }, (_, i) => item(`item-${i}`, "", { x: i * 10 }));
  for (const it of items) {
    const group = new THREE.Group();
    group.userData.instanceId = it.instanceId;
    group.userData.entryName = it.entryName;
    group.userData.template = s.templates.get(it.entryName);
    group.position.set(it.x, 0, 0);
    group.visible = true;
    group.updateMatrixWorld(true);
    s.items.set(it.instanceId, group);
    s.scene.add(group);
  }
  s.markInstancedDirty("bistrobar.dff");
  s.flushInstanced();
  check("instancing active for updateItemVisual test", s.instancedInfo().activeEntries === 1);

  const moved = { ...items[3], x: 999 };
  s.updateItemVisual(moved);
  const mesh = s.instanced.get("bistrobar.dff").meshes[0];
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(3, m);
  const pos = new THREE.Vector3().setFromMatrixPosition(m);
  check("updateItemVisual moves instanced slot in place", Math.abs(pos.x - 999) < 1e-4, String(pos.x));
  check("updateItemVisual does not dirty entry for rebuild", s.dirtyInstanced.size === 0);
  check("updateItemVisual clears stale boundingSphere", mesh.boundingSphere === null);

  s.updateItemVisual({ ...moved, visible: false });
  mesh.getMatrixAt(3, m);
  check("updateItemVisual hides slot (zero matrix)", Math.abs(m.elements[0]) < 1e-9);
  s.updateItemVisual(moved);
  mesh.getMatrixAt(3, m);
  check("updateItemVisual unhides slot", Math.abs(new THREE.Vector3().setFromMatrixPosition(m).x - 999) < 1e-4);
}

// --------------------- P7-6: exact window contract (validate-studio basis)
{
  // Ungrouped small scene (the validate-studio shape): logical rows are
  // exactly the items, a fitting viewport renders the full window, and
  // rendered ids are exactly the document-order slice.
  const items = [item("a"), item("b"), item("c"), item("d")];
  const list = buildHierarchyList(items);
  check("small ungrouped: logicalRows == items, totalHeight == 4*rowHeight",
    list.rows.length === 4 && list.totalHeight === 4 * HIERARCHY_ROW_HEIGHT);
  const fit = hierarchyWindow(list, 0, 360);
  check("small ungrouped fitting viewport: window is the full list",
    fit.start === 0 && fit.end === 4 && fit.topSpacer === 0 && fit.bottomSpacer === 0);
  check("small ungrouped rendered ids == document slice",
    JSON.stringify(list.rows.slice(fit.start, fit.end).map((r) => r.item.instanceId)) ===
      JSON.stringify(["a", "b", "c", "d"]));
  // Viewport shorter than the list: strict prefix window, exact size
  // (visible rows + overscan), never the weak rows <= objectCount.
  const short = hierarchyWindow(list, 0, HIERARCHY_ROW_HEIGHT, 0);
  check("short viewport renders exactly the visible prefix",
    short.start === 0 && short.end === 1 && short.end - short.start < list.rows.length &&
      short.bottomSpacer === 3 * HIERARCHY_ROW_HEIGHT,
    JSON.stringify(short));

  // Grouped window accounting: rendered item rows + group heads in the
  // window always sum to end-start, spacers + rendered heights = total,
  // at several scroll positions (the identity validate scripts rely on).
  const groupedItems = [
    ...Array.from({ length: 100 }, (_, i) => item(`a-${i}`, "Alpha")),
    ...Array.from({ length: 100 }, (_, i) => item(`b-${i}`, "Beta")),
    ...Array.from({ length: 50 }, (_, i) => item(`u-${i}`)),
  ];
  const grouped = buildHierarchyList(groupedItems);
  check("grouped logical rows = items + 2 heads",
    grouped.rows.length === 252 &&
      grouped.totalHeight === 250 * HIERARCHY_ROW_HEIGHT + 2 * HIERARCHY_GROUP_HEIGHT);
  for (const scroll of [0, 1000, grouped.totalHeight / 2, grouped.totalHeight]) {
    const win = hierarchyWindow(grouped, scroll, 360);
    const slice = grouped.rows.slice(win.start, win.end);
    const heads = slice.filter((r) => r.kind === "group").length;
    const renderedHeight = slice.reduce((sum, r) => sum + r.height, 0);
    check(`window accounting exact at scroll ${scroll}`,
      slice.length === win.end - win.start &&
        slice.filter((r) => r.kind === "item").length + heads === slice.length &&
        win.topSpacer + renderedHeight + win.bottomSpacer === grouped.totalHeight &&
        new Set(slice.filter((r) => r.kind === "item").map((r) => r.item.instanceId)).size ===
          slice.length - heads,
      JSON.stringify(win));
  }
}

// ------------- P7-6: visual partial sync for a far non-rendered slot
{
  // Same harness shape as updateItemVisual above, but the moved item is
  // the last slot (outside any hierarchy window at 5000-scale scenes):
  // its instanced matrix must follow move/hide/unhide in place, and no
  // other slot may move (partial sync touches only the affected item).
  const s = Object.create(studioMod.Studio3D.prototype);
  s.disposed = true;
  s.scene = new THREE.Scene();
  s.items = new Map();
  s.templates = new Map();
  s.instanced = new Map();
  s.entryCounts = new Map([["bistrobar.dff", 70]]);
  s.plainEntryCounts = new Map([["bistrobar.dff", 70]]);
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
  s.dirtyInstanced = new Set();
  s.instancedFlushQueued = false;
  s.selection = [];
  s.helpers = [];
  const geometry = new THREE.BoxGeometry(2, 2, 2);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const templateRoot = new THREE.Group();
  templateRoot.add(new THREE.Mesh(geometry, material));
  s.templates.set("bistrobar.dff", {
    root: templateRoot,
    stats: { meshes: 1, triangles: 12, vertices: 24, materials: 1, textures: 0 },
    refs: 70,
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
  const items = Array.from({ length: 70 }, (_, i) => item(`item-${i}`, "", { x: i * 10 }));
  for (const it of items) {
    const group = new THREE.Group();
    group.userData.instanceId = it.instanceId;
    group.userData.entryName = it.entryName;
    group.userData.template = s.templates.get(it.entryName);
    group.position.set(it.x, 0, 0);
    group.visible = true;
    group.updateMatrixWorld(true);
    s.items.set(it.instanceId, group);
    s.scene.add(group);
  }
  s.markInstancedDirty("bistrobar.dff");
  s.flushInstanced();
  const mesh = s.instanced.get("bistrobar.dff").meshes[0];
  const slotX = (slot) => {
    const m = new THREE.Matrix4();
    mesh.getMatrixAt(slot, m);
    return new THREE.Vector3().setFromMatrixPosition(m).x;
  };
  const last = items[69];
  s.updateItemVisual({ ...last, x: 12345 });
  check("far slot visual moves in place (partial sync)",
    Math.abs(slotX(69) - 12345) < 1e-3 && s.dirtyInstanced.size === 0, String(slotX(69)));
  check("neighbour slots untouched by partial sync",
    Math.abs(slotX(68) - 680) < 1e-4 && Math.abs(slotX(0) - 0) < 1e-4,
    `${slotX(68)} ${slotX(0)}`);
  check("far slot group transform follows (readBack source)",
    Math.abs(s.items.get("item-69").position.x - 12345) < 1e-3);
  s.updateItemVisual({ ...last, x: 12345, visible: false });
  const hidden = new THREE.Matrix4();
  mesh.getMatrixAt(69, hidden);
  check("far slot hide zeroes only its matrix",
    Math.abs(hidden.elements[0]) < 1e-9 && Math.abs(slotX(68) - 680) < 1e-4);
  s.updateItemVisual({ ...last, x: 690 });
  check("far slot unhide/undo restores matrix",
    Math.abs(slotX(69) - 690) < 1e-4, String(slotX(69)));
}

console.log(`hierarchy tests: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(failures.length > 0 ? 1 : 0);
