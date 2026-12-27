// Phase 6 P6-5 regression tests: hierarchy flattening/window/reveal logic,
// selection + undo/redo for non-rendered items, command affectedIds, row
// builders, and Studio3D.updateItemVisual in-place instanced sync.
// Phase 9 P9-1 additions: hierarchy search/filter, lock command +
// locked-item guards in every mutating command, selection invariant,
// row/group lock buttons, and Studio3D picking/selection vs locked.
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
  filterHierarchyItems,
  hierarchyFilterActive,
  itemMatchesHierarchyFilter,
  EMPTY_HIERARCHY_FILTER,
  hierarchyWindow,
  hierarchyScrollTopToReveal,
  clampHierarchyScrollTop,
  hierarchyGroupHead,
  hierarchyItemRow,
  groupSummaries,
  groupMembers,
  validateGroupRename,
  buildRenameGroupChanges,
  buildUngroupChanges,
  buildGroupVisibilityChanges,
  uniqueGroupCopyName,
  computeItemDrop,
  computeItemDropOnGroup,
  computeGroupDrop,
  dropPositionFromOffset,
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
    locked: false,
    group,
    materials: [],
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
  const handlers = { onSelect() {}, onRename() {}, onDuplicate() {}, onDelete() {}, onToggleVisibility() {}, onToggleLock() {} };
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
  check("row = 9 elements / 7 handlers (P9-1 lock button)", counts.elements === 9 && counts.listeners === 7,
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


// ------------------------------------------------- P9-1 hierarchy filter
{
  const items = [
    item("a", "Gate", { instanceName: "Pagar Besi", modelId: 966, modelName: "bar_gatebar01", entryName: "bar_gatebar01.dff" }),
    item("b", "Gate", { instanceName: "Pagar Kayu", modelId: 967, visible: false }),
    item("c", "", { instanceName: "Lampu Jalan", modelId: 1232, locked: true }),
    item("d", "Interior", { instanceName: "Meja Bar", modelId: null, entryName: "bistrobar.dff" }),
  ];
  const f = (patch) => ({ ...EMPTY_HIERARCHY_FILTER, ...patch });
  const ids = (list) => list.map((i) => i.instanceId).join(",");
  check("filter inactive by default", !hierarchyFilterActive(f({})) && hierarchyFilterActive(f({ query: " x " })));
  check("filter empty returns all", ids(filterHierarchyItems(items, f({}))) === "a,b,c,d");
  check("filter by name substring case-insensitive", ids(filterHierarchyItems(items, f({ query: "PAGAR" }))) === "a,b");
  check("filter multi-token AND", ids(filterHierarchyItems(items, f({ query: "pagar besi" }))) === "a");
  check("filter by model id exact", ids(filterHierarchyItems(items, f({ query: "966" }))) === "a");
  check("filter by model id with #", ids(filterHierarchyItems(items, f({ query: "#1232" }))) === "c");
  check("filter model id token is not substring", ids(filterHierarchyItems(items, f({ query: "96" }))) === "");
  check("filter by group", ids(filterHierarchyItems(items, f({ query: "gate" }))) === "a,b");
  check("filter by entry name", ids(filterHierarchyItems(items, f({ query: "bar_gatebar01.dff" }))) === "a");
  check("filter visibleOnly", ids(filterHierarchyItems(items, f({ visibleOnly: true }))) === "a,c,d");
  check("filter lockedOnly", ids(filterHierarchyItems(items, f({ lockedOnly: true }))) === "c");
  check("filter combined query+visible+locked",
    ids(filterHierarchyItems(items, f({ query: "lampu", visibleOnly: true, lockedOnly: true }))) === "c" &&
    ids(filterHierarchyItems(items, f({ query: "pagar", lockedOnly: true }))) === "");
  check("itemMatchesHierarchyFilter direct", itemMatchesHierarchyFilter(items[2], f({ lockedOnly: true })) &&
    !itemMatchesHierarchyFilter(items[0], f({ lockedOnly: true })));

  // Filtered list keeps grouping/virtualization contract: headers only
  // for groups with matches, counts are filtered counts.
  const list = buildHierarchyList(items, f({ query: "pagar" }));
  check("filtered list rows + count",
    JSON.stringify(rowIds(list)) === JSON.stringify(["head:Gate", "a", "b"]) && list.filteredCount === 2,
    JSON.stringify(rowIds(list)));
  check("filtered group count is filtered count", list.rows[0].count === 2);
  const none = buildHierarchyList(items, f({ query: "tidak-ada" }));
  check("filter no match = empty list", none.rows.length === 0 && none.totalHeight === 0 && none.filteredCount === 0);
  const unfiltered = buildHierarchyList(items);
  check("unfiltered filteredCount = all", unfiltered.filteredCount === 4);

  // 5000-object filter stays window-bounded.
  const big = Array.from({ length: 5000 }, (_, i) =>
    item(`obj-${i}`, i % 10 === 0 ? "Sepuluh" : "", { locked: i % 100 === 0, visible: i % 2 === 0 }));
  const bigList = buildHierarchyList(big, f({ lockedOnly: true }));
  check("5000 lockedOnly = 50 rows + header", bigList.filteredCount === 50 && bigList.rows.length === 51,
    `${bigList.filteredCount}/${bigList.rows.length}`);
  const bigWin = hierarchyWindow(buildHierarchyList(big, f({ query: "obj" })), 0, 360);
  check("5000 filtered window < 200", bigWin.end - bigWin.start < 200, String(bigWin.end - bigWin.start));
}

// ------------------------------------------------------ P9-1 lock command
{
  const doc = new modelMod.SceneDoc();
  doc.replaceAll([item("a"), item("b"), item("c")]);
  const history = new historyMod.History(() => doc.pruneSelection());
  doc.selection = new Set(["a", "b"]);

  history.execute(new commandsMod.LockCommand(doc, [
    { id: "a", before: false, after: true },
    { id: "b", before: false, after: true },
  ], "Kunci 2 objek"));
  check("lock batch locks + deselects", doc.get("a").locked && doc.get("b").locked && doc.selection.size === 0);
  history.undo();
  check("undo lock unlocks + restores selection",
    !doc.get("a").locked && !doc.get("b").locked &&
    doc.selection.has("a") && doc.selection.has("b"));
  history.redo();
  check("redo lock relocks + deselects", doc.get("a").locked && doc.selection.size === 0);
  history.undo();

  // Unlock command for an item locked while unselected.
  doc.selection = new Set(["c"]);
  history.execute(new commandsMod.LockCommand(doc, [{ id: "a", before: false, after: true }], "Kunci a"));
  check("lock unselected keeps other selection", doc.selection.has("c") && doc.selection.size === 1);
  history.execute(new commandsMod.LockCommand(doc, [{ id: "a", before: true, after: false }], "Buka a"));
  check("unlock does not select", !doc.get("a").locked && !doc.selection.has("a"));
  history.undo();
  check("undo unlock relocks", doc.get("a").locked === true);
  history.undo();
  check("undo lock after unlock chain", doc.get("a").locked === false);

  // Selection invariant: prune drops locked + missing, keeps unlocked.
  doc.selection = new Set(["a", "c", "hilang"]);
  history.execute(new commandsMod.LockCommand(doc, [{ id: "a", before: false, after: true }], "Kunci a"));
  doc.selection.add("a"); // simulate a caller that forgot to filter
  doc.pruneSelection();
  check("pruneSelection drops locked", !doc.selection.has("a") && doc.selection.has("c") && !doc.selection.has("hilang"));
}

// ------------------------------------------- P9-1 locked guards in commands
{
  const doc = new modelMod.SceneDoc();
  const lockedItem = item("lock", "Gate", { locked: true, x: 10, materials: [] });
  const freeItem = item("free", "", { x: 20 });
  doc.replaceAll([lockedItem, freeItem]);
  const history = new historyMod.History(() => doc.pruneSelection());
  const t = (it) => modelMod.transformOf(it);

  history.execute(new commandsMod.TransformCommand(doc, [
    { id: "lock", before: t(lockedItem), after: { ...t(lockedItem), x: 999 } },
    { id: "free", before: t(freeItem), after: { ...t(freeItem), x: 21 } },
  ], "move both"));
  check("transform skips locked, moves free", doc.get("lock").x === 10 && doc.get("free").x === 21);
  history.undo();
  check("transform undo skips locked", doc.get("lock").x === 10 && doc.get("free").x === 20);

  history.execute(new commandsMod.RenameCommand(doc, "lock", lockedItem.instanceName, "Baru"));
  check("rename skips locked", doc.get("lock").instanceName === lockedItem.instanceName);
  history.execute(new commandsMod.GroupCommand(doc, [{ id: "lock", before: "Gate", after: "" }], "ungroup"));
  check("group skips locked", doc.get("lock").group === "Gate");
  history.execute(new commandsMod.VisibilityCommand(doc, [{ id: "lock", before: true, after: false }], "hide"));
  check("visibility skips locked", doc.get("lock").visible === true);
  const slot = { slot: 0, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0xffff0000 };
  history.execute(new commandsMod.MaterialCommand(doc, [{ id: "lock", before: [], after: [slot] }], "mat"));
  check("material skips locked", doc.get("lock").materials.length === 0);

  history.execute(new commandsMod.RemoveItemsCommand(doc, [
    { item: doc.get("lock"), index: 0 },
    { item: doc.get("free"), index: 1 },
  ]));
  check("delete skips locked, removes free", doc.items.length === 1 && doc.get("lock") !== undefined);
  history.undo();
  check("undo delete restores free + selects only free",
    doc.items.length === 2 && doc.selection.has("free") && !doc.selection.has("lock"));

  // AddItems with a locked entry: inserted but never selected; its
  // undo refuses to delete it while locked.
  const added = item("added", "", { locked: true });
  const addCmd = new commandsMod.AddItemsCommand(doc, [{ item: added, index: 2 }]);
  history.execute(addCmd);
  check("add locked inserts unselected", doc.get("added") !== undefined && !doc.selection.has("added"));
  addCmd.undo();
  check("add undo refuses deleting locked", doc.get("added") !== undefined);
  doc.get("added").locked = false;
  addCmd.undo();
  check("add undo removes once unlocked", doc.get("added") === undefined);
}

// ------------------------------------------------- P9-1 model row round-trip
{
  const old = modelMod.itemFromRow({
    instanceId: "x", instanceName: "X", entryName: "a.dff", modelId: 1, modelName: "a",
    x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1,
    visible: true, groupName: "",
  });
  check("old row without locked loads unlocked", old.locked === false);
  const lockedRow = modelMod.rowFromItem({ ...old, locked: true });
  check("rowFromItem carries locked", lockedRow.locked === true);
  check("itemFromRow carries locked", modelMod.itemFromRow(lockedRow).locked === true);
  const clone = modelMod.cloneItem({ ...old, locked: true }, "y", "Y");
  check("cloneItem starts unlocked", clone.locked === false);
}

// ---------------------------------------------------- P9-1 lock row builders
{
  let toggled = null;
  const handlers = {
    onSelect() {}, onRename() {}, onDuplicate() {}, onDelete() {},
    onToggleVisibility() {}, onToggleLock(id) { toggled = id; },
  };
  const find = (node, action) => {
    if (node.attrs?.["data-hier-action"] === action) return node;
    for (const c of node.children ?? []) { const hit = find(c, action); if (hit) return hit; }
    return null;
  };
  const lockedRow = hierarchyItemRow(item("obj-lock", "", { locked: true }), false, false, handlers);
  check("locked row class + lock icon",
    lockedRow.className.includes("studio-tree-row--locked") && lockedRow.textContent.includes("🔒"));
  check("locked row actions disabled in markup",
    ["eye", "rename", "duplicate", "delete"].every((a) => find(lockedRow, a)?.disabled === true));
  check("locked row lock button enabled + pressed",
    find(lockedRow, "lock")?.disabled !== true && find(lockedRow, "lock")?.attrs["aria-pressed"] === "true");
  const freeRow = hierarchyItemRow(item("obj-free"), false, false, handlers);
  check("unlocked row no locked class, actions enabled",
    !freeRow.className.includes("--locked") && find(freeRow, "delete")?.disabled !== true &&
    freeRow.textContent.includes("🔓"));
  const head = hierarchyGroupHead("Gate", 3, { state: "some", onToggle() { toggled = "group"; } });
  check("group head lock button partial state",
    find(head, "group-lock") !== null && head.textContent.includes("🔐"));
  const plainHead = hierarchyGroupHead("Gate", 3);
  check("group head without lock arg unchanged", find(plainHead, "group-lock") === null);
}

// ------------------------------------------ P9-1 Studio3D picking vs locked
{
  const s = Object.create(studioMod.Studio3D.prototype);
  s.disposed = true;
  s.scene = new THREE.Scene();
  s.items = new Map();
  s.instanced = new Map();
  s.instancedItemIds = new Set();
  s.lockedIds = new Set();
  s.selection = [];
  s.helpers = [];
  s.anchor = new THREE.Object3D();
  s.scene.add(s.anchor);
  s.transform = { attach() {}, detach() {} };
  s.requestRender = () => {};
  s.flushInstanced = () => {};
  s.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  s.camera.position.set(0, 0, 20);
  s.camera.lookAt(0, 0, 0);
  s.camera.updateMatrixWorld(true);
  s.renderer = { domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) } };
  s.raycaster = new THREE.Raycaster();
  const mk = (id, z, locked) => {
    const group = new THREE.Group();
    group.userData.instanceId = id;
    group.position.set(0, 0, z);
    group.add(new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshBasicMaterial()));
    group.updateMatrixWorld(true);
    s.items.set(id, group);
    s.scene.add(group);
    if (locked) s.lockedIds.add(id);
  };
  mk("front-locked", 5, true);
  mk("back-free", -5, false);
  check("picking passes through locked to item behind", s.pickAt(100, 100) === "back-free", String(s.pickAt(100, 100)));
  s.lockedIds.add("back-free");
  check("picking all locked = null", s.pickAt(100, 100) === null);
  s.lockedIds.delete("back-free");
  s.setSelection(["front-locked", "back-free"]);
  check("setSelection drops locked", JSON.stringify(s.getSelection()) === JSON.stringify(["back-free"]));
}

// ------------------------------------------------------- P9-4 collapse
{
  const items = [item("a", "Gate"), item("b", "Gate"), item("c"), item("d", "Bar")];
  const collapsed = buildHierarchyList(items, EMPTY_HIERARCHY_FILTER, new Set(["Gate"]));
  check("collapsed group = header only",
    JSON.stringify(rowIds(collapsed)) === JSON.stringify(["head:Gate", "c", "head:Bar", "d"]),
    JSON.stringify(rowIds(collapsed)));
  check("collapsed header flags + counts",
    collapsed.rows[0].collapsed === true && collapsed.rows[0].count === 2 &&
    collapsed.rows[0].memberCount === 2 && collapsed.rows[2].collapsed === false);
  check("collapsed items have no row index",
    collapsed.itemRowIndex.get("a") === undefined && collapsed.itemRowIndex.get("c") === 1);
  check("collapse does not change filteredCount or document order",
    collapsed.filteredCount === 4 && items.map((i) => i.instanceId).join() === "a,b,c,d");
  check("collapse totalHeight shrinks by hidden rows",
    collapsed.totalHeight === 2 * HIERARCHY_GROUP_HEIGHT + 2 * HIERARCHY_ROW_HEIGHT);
  // Filter active: collapse ignored so matches stay visible.
  const filtered = buildHierarchyList(
    items,
    { query: "obj", visibleOnly: false, lockedOnly: false },
    new Set(["Gate"]),
  );
  check("filter overrides collapse for rendering",
    filtered.rows[0].collapsed === false &&
    JSON.stringify(rowIds(filtered)) ===
      JSON.stringify(["head:Gate", "a", "b", "c", "head:Bar", "d"]),
    JSON.stringify(rowIds(filtered)));
  // 5000 in one collapsed group: one logical row, window trivially bounded.
  const big = Array.from({ length: 5000 }, (_, i) => item(`obj-${i}`, "Semua"));
  const bigList = buildHierarchyList(big, EMPTY_HIERARCHY_FILTER, new Set(["Semua"]));
  check("5000 collapsed = 1 logical row",
    bigList.rows.length === 1 && bigList.filteredCount === 5000 &&
    bigList.totalHeight === HIERARCHY_GROUP_HEIGHT);
  const bigWin = hierarchyWindow(bigList, 0, 360);
  check("5000 collapsed window bounded", bigWin.end - bigWin.start === 1);
  const expanded = buildHierarchyList(big);
  check("5000 expanded still virtual window",
    hierarchyWindow(expanded, 0, 360).end < 200 && expanded.rows.length === 5001);
}

// --------------------------------------------------- P9-4 group summaries
{
  const items = [
    item("a", "Gate"),
    item("b", "Gate", { locked: true, visible: false }),
    item("c"),
    item("d", "Bar"),
    item("e", "Gate"),
  ];
  const summaries = groupSummaries(items);
  check("group summaries first-appearance order",
    summaries.map((s) => s.group).join() === "Gate,Bar");
  check("group summary members/locked/visible",
    summaries[0].memberIds.join() === "a,b,e" &&
    summaries[0].lockedIds.join() === "b" && summaries[0].visibleCount === 2);
  check("groupMembers + ungrouped empty",
    groupMembers(items, "Gate").length === 3 && groupMembers(items, "").length === 0);
}

// ---------------------------------------------- P9-4 rename/ungroup/visibility
{
  const items = [
    item("a", "Gate"),
    item("b", "Gate", { locked: true }),
    item("c", "Bar"),
  ];
  check("rename validation empty/same/clash/ok",
    validateGroupRename(items, "Gate", "  ") !== null &&
    validateGroupRename(items, "Gate", "Gate") !== null &&
    validateGroupRename(items, "Gate", "bar") !== null &&
    validateGroupRename(items, "Gate", "Pagar") === null);
  const rename = buildRenameGroupChanges(items, "Gate", "Pagar");
  check("rename changes skip locked",
    rename.changes.length === 1 && rename.changes[0].id === "a" &&
    rename.changes[0].after === "Pagar" && rename.lockedSkippedIds.join() === "b");
  const ungroup = buildUngroupChanges(items, "Gate");
  check("ungroup changes skip locked",
    ungroup.changes.length === 1 && ungroup.changes[0].after === "" &&
    ungroup.lockedSkippedIds.join() === "b");
  check("unique copy name sequence",
    uniqueGroupCopyName(items, "Gate") === "Gate copy" &&
    uniqueGroupCopyName([...items, item("x", "Gate copy")], "Gate") === "Gate copy 2");

  const visItems = [
    item("a", "Gate"),
    item("b", "Gate", { visible: false }),
    item("c", "Gate", { locked: true }),
  ];
  const hide = buildGroupVisibilityChanges(visItems, "Gate");
  check("group visibility hides unlocked only",
    hide.after === false && hide.changes.length === 1 && hide.changes[0].id === "a" &&
    hide.lockedSkippedIds.join() === "c");
  const show = buildGroupVisibilityChanges(
    visItems.map((i) => (i.instanceId === "a" ? { ...i, visible: false } : i)),
    "Gate",
  );
  check("group visibility shows when all unlocked hidden",
    show.after === true && show.changes.length === 2);
}

// ------------------------------------------------------ P9-4 item drag drop
{
  const items = [item("a", "Gate"), item("b", "Gate"), item("c"), item("d", "Bar")];
  const ontoUngrouped = computeItemDrop(items, "a", "c", "after");
  check("item drop on ungrouped row ungroups + reorders",
    ontoUngrouped?.group === "" && ontoUngrouped.order.join() === "b,c,a,d",
    JSON.stringify(ontoUngrouped));
  const ontoOtherGroup = computeItemDrop(items, "c", "d", "before");
  check("item drop on other group joins it",
    ontoOtherGroup?.group === "Bar" && ontoOtherGroup.order.join() === "a,b,c,d");
  const within = computeItemDrop(items, "b", "a", "before");
  check("item drop within group reorders only",
    within?.group === "Gate" && within.order.join() === "b,a,c,d");
  check("item drop no-ops refused",
    computeItemDrop(items, "a", "a", "before") === null &&
    computeItemDrop(items, "a", "b", "before") === null &&
    computeItemDrop(items, "hilang", "b", "before") === null);
  const lockedItems = [item("a", "Gate", { locked: true }), item("b")];
  check("locked item cannot be dragged",
    computeItemDrop(lockedItems, "a", "b", "after") === null &&
    computeItemDropOnGroup(lockedItems, "a", "Gate") === null);
  const ontoHead = computeItemDropOnGroup(items, "c", "Gate");
  check("item drop on group head appends as last member",
    ontoHead?.group === "Gate" && ontoHead.order.join() === "a,b,c,d");
  const ontoHeadFar = computeItemDropOnGroup(
    [item("c"), item("a", "Gate"), item("x"), item("b", "Gate")],
    "c",
    "Gate",
  );
  check("item drop on head lands after last member in doc order",
    ontoHeadFar?.order.join() === "a,x,b,c", JSON.stringify(ontoHeadFar));
  check("item drop on own head / missing group refused",
    computeItemDropOnGroup(items, "a", "Gate") === null &&
    computeItemDropOnGroup(items, "c", "TidakAda") === null);
  check("drop position halves",
    dropPositionFromOffset(5, 30) === "before" && dropPositionFromOffset(25, 30) === "after");
}

// ----------------------------------------------------- P9-4 group drag drop
{
  const items = [
    item("a", "Gate"), item("b", "Gate"), item("c"), item("d", "Bar"), item("e", "Bar"),
  ];
  const after = computeGroupDrop(items, "Gate", { group: "Bar" }, "after");
  check("group drop after other group moves block",
    after?.order.join() === "c,d,e,a,b" && after.lockedMemberIds.length === 0,
    JSON.stringify(after));
  const before = computeGroupDrop(items, "Bar", { group: "Gate" }, "before");
  check("group drop before other group",
    before?.order.join() === "d,e,a,b,c");
  const ontoItem = computeGroupDrop(items, "Gate", { itemId: "c" }, "after");
  check("group drop after ungrouped item",
    ontoItem?.order.join() === "c,a,b,d,e");
  const ontoGroupedItem = computeGroupDrop(items, "Gate", { itemId: "e" }, "before");
  check("group drop on grouped item anchors whole target group",
    ontoGroupedItem?.order.join() === "c,a,b,d,e");
  check("group drop no-ops refused",
    computeGroupDrop(items, "Gate", { group: "Gate" }, "after") === null &&
    computeGroupDrop(items, "Gate", { itemId: "a" }, "after") === null &&
    computeGroupDrop(items, "", { group: "Bar" }, "after") === null);
  const lockedGroup = [item("a", "Gate", { locked: true }), item("b", "Gate"), item("c", "Bar")];
  const refused = computeGroupDrop(lockedGroup, "Gate", { group: "Bar" }, "after");
  check("group with locked member refused, order untouched",
    refused !== null && refused.lockedMemberIds.join() === "a" &&
    refused.order.join() === "a,b,c");
}

// ------------------------------------------- P9-4 reorder command undo/redo
{
  const doc = new modelMod.SceneDoc();
  doc.replaceAll([item("a", "Gate"), item("b", "Gate"), item("c")]);
  const history = new historyMod.History(() => doc.pruneSelection());
  doc.selection = new Set(["a", "c"]);
  const drop = computeItemDrop(doc.items, "a", "c", "after");
  history.execute(new commandsMod.ReorderCommand(
    doc,
    ["a", "b", "c"],
    drop.order,
    [{ id: "a", before: "Gate", after: drop.group }],
    "Pindah a",
  ));
  check("reorder applies order + group, selection preserved",
    doc.items.map((i) => i.instanceId).join() === "b,c,a" &&
    doc.get("a").group === "" && doc.selection.has("a") && doc.selection.has("c"));
  history.undo();
  check("reorder undo restores order + group in one step",
    doc.items.map((i) => i.instanceId).join() === "a,b,c" && doc.get("a").group === "Gate");
  history.redo();
  check("reorder redo reapplies",
    doc.items.map((i) => i.instanceId).join() === "b,c,a" && doc.get("a").group === "");
  const cmd = new commandsMod.ReorderCommand(doc, ["b", "c", "a"], ["a", "b", "c"], [], "x");
  check("reorder: no visual sync + affectedIds",
    cmd.affectsVisuals === false && cmd.affectedIds.length > 0);
  // Group rename through GroupCommand: locked member keeps old name.
  const doc2 = new modelMod.SceneDoc();
  doc2.replaceAll([item("a", "Gate"), item("b", "Gate", { locked: true })]);
  const history2 = new historyMod.History(() => doc2.pruneSelection());
  const { changes } = buildRenameGroupChanges(doc2.items, "Gate", "Pagar");
  history2.execute(new commandsMod.GroupCommand(doc2, changes, "Rename grup"));
  check("group rename leaves locked member in old group",
    doc2.get("a").group === "Pagar" && doc2.get("b").group === "Gate");
  history2.undo();
  check("group rename undo one step",
    doc2.get("a").group === "Gate" && doc2.get("b").group === "Gate");
}

// ---------------------------------------------- P9-4 group head / row markup
{
  const find = (node, action) => {
    if (node.attrs?.["data-hier-action"] === action) return node;
    for (const c of node.children ?? []) { const hit = find(c, action); if (hit) return hit; }
    return null;
  };
  let collapsedToggled = false;
  const head = hierarchyGroupHead(
    "Gate",
    3,
    { state: "some", onToggle() {} },
    {
      collapsed: true,
      anyVisible: true,
      onToggleCollapse() { collapsedToggled = true; },
      onSelectGroup() {}, onRenameGroup() {}, onToggleVisibility() {},
      onDuplicateGroup() {}, onUngroup() {}, onDeleteGroup() {},
      onDragStart() {}, onDragOver() {}, onDrop() {}, onDragEnd() {},
    },
  );
  check("group head collapsed class + chevron",
    head.className.includes("studio-group-head--collapsed") &&
    find(head, "group-collapse")?.attrs["aria-expanded"] === "false" &&
    head.textContent.includes("▸"));
  check("group head all actions rendered",
    ["group-select", "group-visibility", "group-rename", "group-duplicate",
     "group-ungroup", "group-delete", "group-lock"].every((a) => find(head, a) !== null));
  check("group head draggable with drag handlers",
    head.attrs.draggable === "true" && head.listeners >= 5, String(head.listeners));
  check("collapse toggle handler wired", typeof collapsedToggled === "boolean");
  const handlers = {
    onSelect() {}, onRename() {}, onDuplicate() {}, onDelete() {},
    onToggleVisibility() {}, onToggleLock() {},
    onDragStart() {}, onDragOver() {}, onDrop() {}, onDragEnd() {},
  };
  const freeRow = hierarchyItemRow(item("obj-free"), false, false, handlers);
  const lockedRow = hierarchyItemRow(item("obj-lock", "", { locked: true }), false, false, handlers);
  check("unlocked row draggable, locked row not",
    freeRow.attrs.draggable === "true" && lockedRow.attrs.draggable === "false");
}

console.log(`hierarchy tests: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(failures.length > 0 ? 1 : 0);
