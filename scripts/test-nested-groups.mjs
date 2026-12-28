// Phase 10 P10-10 regression tests: nested group paths, recursive
// hierarchy/group operations, cycle refusal, locked-member safety,
// clipboard + Pawn export/import round-trips, old flat-scene identity.
// Headless pure logic; real WebView2 behaviour is validated on Windows
// by scripts/validate-nested-groups.mjs — not claimed here.
//
// Usage: node scripts/test-nested-groups.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-nested-groups-test-"));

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

// hierarchy.ts builds DOM rows; a minimal document stub is enough for
// the pure functions exercised here (same pattern as test-hierarchy).
globalThis.document = {
  createElement: () => ({
    style: {},
    setAttribute() {},
    appendChild() {},
    addEventListener() {},
  }),
};

const groups = await bundle("../src/studio/groups.ts", "groups.mjs");
const hierarchy = await bundle("../src/studio/hierarchy.ts", "hierarchy.mjs");
const model = await bundle("../src/studio/model.ts", "model.mjs");
const commands = await bundle("../src/studio/commands.ts", "commands.mjs");
const historyMod = await bundle("../src/studio/history.ts", "history.mjs");
const clipboard = await bundle("../src/studio/clipboard.ts", "clipboard.mjs");
const pawn = await bundle("../src/studio/pawn.ts", "pawn.mjs");
const pawnImport = await bundle("../src/studio/pawn-import.ts", "pawn-import.mjs");

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const S = groups.GROUP_PATH_SEPARATOR;
const P = (...segments) => segments.join(S);
let seq = 0;
function item(overrides = {}) {
  seq += 1;
  return {
    instanceId: `item-${seq}`,
    instanceName: `obj_${seq}`,
    entryName: "test.dff",
    modelId: 1000 + seq,
    modelName: "test",
    x: seq, y: 0, z: 10,
    rx: 0, ry: 0, rz: 0,
    sx: 1, sy: 1, sz: 1,
    visible: true,
    locked: false,
    group: "",
    materials: [],
    ...overrides,
  };
}

// ------------------------------------------------------------ path helpers
check("flat name is one segment", groups.groupDepth("Gate") === 1);
check("flat name with slash stays leaf", groups.groupDepth("Rumah / Dapur") === 1);
check("display joins segments", groups.groupDisplayPath(P("Rumah", "Dapur")) === "Rumah / Dapur");
check("display round-trips", groups.groupPathFromDisplay("Rumah / Dapur") === P("Rumah", "Dapur"));
check("leaf/parent", groups.groupLeafName(P("A", "B", "C")) === "C" &&
  groups.groupParentPath(P("A", "B", "C")) === P("A", "B"));
check("at-or-below", groups.isGroupAtOrBelow(P("A", "B"), "A") &&
  !groups.isGroupAtOrBelow("AB", "A") && !groups.isGroupAtOrBelow("A", P("A", "B")));
check("validate empty segment", groups.validateGroupPath(P("A", "")) !== null);
check("validate depth", groups.validateGroupPath(P(...Array(9).fill("G"))) !== null);
check("validate flat ok", groups.validateGroupPath("Rumah / Dapur") === null);
check("sanitize invalid to ungrouped", groups.sanitizeGroupPath(P("A", "")) === "");

// ------------------------------------------------------------ tree fixture
const a = item({ instanceId: "a", group: P("Rumah", "Lantai 1", "Dapur") });
const b = item({ instanceId: "b", group: P("Rumah", "Lantai 1") });
const c = item({ instanceId: "c", group: "Rumah" });
const d = item({ instanceId: "d", group: P("Rumah", "Garasi"), locked: true });
const e = item({ instanceId: "e", group: "Gate" });
const f = item({ instanceId: "f", group: "" });
const items = [a, b, c, d, e, f];

const summaries = hierarchy.groupSummaries(items);
check("summaries include ancestors",
  summaries.map((s) => s.group).join("|") ===
    [P("Rumah"), P("Rumah", "Lantai 1"), P("Rumah", "Lantai 1", "Dapur"),
     P("Rumah", "Garasi"), "Gate"].join("|"),
  summaries.map((s) => s.group).join("|"));
const rumah = summaries.find((s) => s.group === "Rumah");
check("summary recursive members", rumah.memberIds.join() === "a,b,c,d");
check("summary direct members", rumah.directIds.join() === "c");
check("groupMembers recursive",
  hierarchy.groupMembers(items, P("Rumah", "Lantai 1")).map((i) => i.instanceId).join() === "a,b");

const list = hierarchy.buildHierarchyList(items);
const rowKinds = list.rows.map((r) => (r.kind === "group" ? `G:${groups.groupDisplayPath(r.group)}@${r.depth}` : `i:${r.item.instanceId}@${r.depth}`));
check("tree row order",
  rowKinds.join("|") === [
    "G:Rumah@1", "i:c@1",
    "G:Rumah / Lantai 1@2", "i:b@2",
    "G:Rumah / Lantai 1 / Dapur@3", "i:a@3",
    "G:Rumah / Garasi@2", "i:d@2",
    "G:Gate@1", "i:e@1", "i:f@0",
  ].join("|"), rowKinds.join("|"));
const rumahRow = list.rows.find((r) => r.kind === "group" && r.group === "Rumah");
check("header recursive count", rumahRow.count === 4 && rumahRow.memberCount === 4 && rumahRow.directCount === 1);

const collapsed = hierarchy.buildHierarchyList(items, hierarchy.EMPTY_HIERARCHY_FILTER, new Set(["Rumah"]));
check("collapse ancestor hides subtree",
  collapsed.rows.filter((r) => r.kind === "item").map((r) => r.item.instanceId).join() === "e,f");
const filtered = hierarchy.buildHierarchyList(items,
  { query: "dapur", visibleOnly: false, lockedOnly: false }, new Set(["Rumah"]));
check("filter shows match with ancestors, ignores collapse",
  filtered.rows.some((r) => r.kind === "item" && r.item.instanceId === "a") &&
  filtered.rows.filter((r) => r.kind === "group").length === 3);

// Old flat scene renders identically to pre-P10-10 semantics.
const flat = [item({ instanceId: "x1", group: "Gate" }), item({ instanceId: "x2", group: "Rumah / Dapur" }),
  item({ instanceId: "x3", group: "" })];
const flatList = hierarchy.buildHierarchyList(flat);
check("old flat scene identical rows",
  flatList.rows.map((r) => (r.kind === "group" ? `G:${r.group}` : r.item.instanceId)).join("|") ===
    "G:Gate|x1|G:Rumah / Dapur|x2|x3");

// ------------------------------------------------------------ rename/nest
check("rename sibling clash refused",
  hierarchy.validateGroupRename(items, P("Rumah", "Garasi"), "Lantai 1") !== null);
check("rename same leaf other parent ok",
  hierarchy.validateGroupRename(items, "Gate", "Garasi") === null);
const renamed = hierarchy.buildRenameGroupChanges(items, "Rumah", "Villa");
check("rename remaps subtree, locked skipped",
  renamed.changes.length === 3 && renamed.lockedSkippedIds.join() === "d" &&
  renamed.changes.find((ch) => ch.id === "a").after === P("Villa", "Lantai 1", "Dapur"));

const nestCycle = hierarchy.buildNestGroupChanges(items, "Rumah", P("Rumah", "Lantai 1"));
check("nest into own subgroup refused (cycle)", nestCycle.error !== null && nestCycle.changes.length === 0);
const nestSelf = hierarchy.buildNestGroupChanges(items, "Rumah", "Rumah");
check("nest into itself refused", nestSelf.error !== null);
const nestClash = hierarchy.buildNestGroupChanges(
  [...items, item({ instanceId: "g", group: P("Gate", "Rumah") })], "Rumah", "Gate");
check("nest sibling clash refused", nestClash.error !== null);
const nested = hierarchy.buildNestGroupChanges(items, "Gate", P("Rumah", "Lantai 1"));
check("nest moves subtree",
  nested.error === null && nested.changes.length === 1 &&
  nested.changes[0].after === P("Rumah", "Lantai 1", "Gate"));
const promoted = hierarchy.buildNestGroupChanges(items, P("Rumah", "Lantai 1"), "");
check("promote to top level",
  promoted.error === null &&
  promoted.changes.find((ch) => ch.id === "a").after === P("Lantai 1", "Dapur"));
const deepItems = [item({ instanceId: "deep", group: P("1", "2", "3", "4", "5", "6", "7") }),
  item({ instanceId: "host", group: P("H1", "H2") })];
check("nest beyond depth refused",
  hierarchy.buildNestGroupChanges(deepItems, "1", P("H1", "H2")).error !== null);

// ------------------------------------------------------------ ungroup/copy
const ungrouped = hierarchy.buildUngroupChanges(items, P("Rumah", "Lantai 1"));
check("ungroup promotes direct+subgroups one level",
  ungrouped.changes.find((ch) => ch.id === "b").after === "Rumah" &&
  ungrouped.changes.find((ch) => ch.id === "a").after === P("Rumah", "Dapur"));
const ungroupTop = hierarchy.buildUngroupChanges(items, "Rumah");
check("ungroup top: direct ungrouped, subgroups top-level, locked stays",
  ungroupTop.changes.find((ch) => ch.id === "c").after === "" &&
  ungroupTop.changes.find((ch) => ch.id === "b").after === "Lantai 1" &&
  ungroupTop.lockedSkippedIds.join() === "d");
check("unique copy sibling path",
  hierarchy.uniqueGroupCopyName(items, P("Rumah", "Garasi")) === P("Rumah", "Garasi copy"));

// ------------------------------------------------------------ visibility/drag
const vis = hierarchy.buildGroupVisibilityChanges(items, "Rumah");
check("visibility recursive, locked skipped",
  vis.changes.map((ch) => ch.id).join() === "a,b,c" && vis.lockedSkippedIds.join() === "d");
const dropCycle = hierarchy.computeGroupDrop(items, "Rumah", { group: P("Rumah", "Garasi") }, "after");
check("group drag into own subgroup refused cycle", dropCycle?.cycle === true);
const dropLocked = hierarchy.computeGroupDrop(items, "Rumah", { group: "Gate" }, "after");
check("group drag with locked descendant refused", dropLocked.lockedMemberIds.join() === "d");
const dropOkItems = items.filter((i) => i.instanceId !== "d");
const dropOk = hierarchy.computeGroupDrop(dropOkItems, "Rumah", { group: "Gate" }, "after");
check("group drag moves whole subtree block",
  dropOk.order.join() === "e,f,a,b,c" || dropOk.order.join() === "e,a,b,c,f",
  dropOk.order.join());
const itemDrop = hierarchy.computeItemDropOnGroup(items, "f", P("Rumah", "Lantai 1", "Dapur"));
check("item drop on subgroup joins it",
  itemDrop.group === P("Rumah", "Lantai 1", "Dapur"));

// ------------------------------------------------------------ undo one step
{
  const doc = new model.SceneDoc();
  doc.items = items.map((i) => ({ ...i, materials: [] }));
  const history = new historyMod.History(() => {});
  const changes = hierarchy.buildNestGroupChanges(doc.items, "Gate", "Rumah").changes;
  history.execute(new commands.GroupCommand(doc, changes, "nest"));
  check("nest applied", doc.get("e").group === P("Rumah", "Gate"));
  history.undo();
  check("nest one undo restores", doc.get("e").group === "Gate");
  history.redo();
  check("nest redo reapplies", doc.get("e").group === P("Rumah", "Gate"));
  // Locked item in changes is never mutated by the command itself.
  history.execute(new commands.GroupCommand(doc,
    [{ id: "d", before: P("Rumah", "Garasi"), after: "Lain" }], "locked"));
  check("locked never mutated by GroupCommand", doc.get("d").group === P("Rumah", "Garasi"));
}

// ------------------------------------------------------------ clipboard
{
  const copied = clipboard.serializeClipboard([a, b, d]);
  check("clipboard skips locked, keeps nested paths",
    copied.copied === 2 && copied.skippedLocked === 1 &&
    copied.payload.items[0].group === P("Rumah", "Lantai 1", "Dapur"));
  const parsed = clipboard.parseClipboardPayload(JSON.parse(JSON.stringify(copied.payload)));
  let n = 0;
  const pasted = clipboard.buildPasteItems(parsed, {
    mode: "in-place", takenNames: [], newId: () => `paste-${++n}`,
  });
  check("paste preserves nested structure",
    pasted[0].group === P("Rumah", "Lantai 1", "Dapur") && pasted[1].group === P("Rumah", "Lantai 1"));
  const tampered = JSON.parse(JSON.stringify(copied.payload));
  tampered.items[0].group = P("A", "");
  const parsedTampered = clipboard.parseClipboardPayload(tampered);
  check("tampered invalid group sanitized", parsedTampered.items[0].group === "");
}

// ------------------------------------------------------------ pawn round-trip
{
  const exportItems = [a, b, e].map((i) => ({
    instanceId: i.instanceId, instanceName: i.instanceName, entryName: i.entryName,
    modelId: i.modelId, modelName: i.modelName, x: i.x, y: i.y, z: i.z,
    rx: 0, ry: 0, rz: 0, visible: true, groupName: i.group, materials: [],
  }));
  const res = pawn.exportPawn(exportItems, {
    target: "streamer", precision: 3, comments: true, groupComments: true, sceneName: "Uji",
  });
  check("export comment states group path",
    res.code.includes("// Group: Rumah / Lantai 1 / Dapur") &&
    res.code.includes("// Group: Rumah / Lantai 1") &&
    res.code.includes("// Group: Gate"), res.code.slice(0, 400));
  const imported = pawnImport.parsePawnImport(res.code);
  check("import reads nested groups back",
    imported.objects.length === 3 &&
    imported.objects[0].groupName === P("Rumah", "Lantai 1", "Dapur") &&
    imported.objects[2].groupName === "Gate",
    JSON.stringify(imported.objects.map((o) => o.groupName)));
}

// ------------------------------------------------------------ 5.000 perf shape
{
  const big = [];
  for (let i = 0; i < 5000; i += 1) {
    big.push(item({ instanceId: `big-${i}`, group: P(`Blok ${i % 25}`, `Lantai ${Math.floor(i / 25) % 5}`) }));
  }
  const t0 = performance.now();
  const bigList = hierarchy.buildHierarchyList(big);
  const elapsed = performance.now() - t0;
  check("5000 nested flatten bounded", bigList.rows.length === 5000 + 25 + 125,
    `${bigList.rows.length} rows`);
  check("5000 nested flatten fast", elapsed < 100, `${elapsed.toFixed(1)}ms`);
  const win = hierarchy.hierarchyWindow(bigList, 0, 360);
  check("5000 window DOM-bounded", win.end - win.start < 60, `${win.end - win.start}`);
}

console.log(`nested-groups tests: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
