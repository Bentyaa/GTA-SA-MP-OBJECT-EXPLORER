// Phase 9 P9-2 regression tests: advanced transform batch math —
// common/mixed values, only-edited-field batch edits, relative Δ
// position, uniform-scale lock (proportional), reset per part,
// keyboard nudge steps/modifiers, locked items never changing, and
// one undo step per batch through TransformCommand + History.
// Headless (esbuild bundle, same pattern as test-hierarchy). Real
// WebView2 inspector/keyboard behaviour is validated on Windows by
// scripts/validate-advanced-transform.mjs — not claimed here.
//
// Usage: node scripts/test-transform.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-transform-test-"));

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

const te = await bundle("../src/studio/transform-edit.ts", "transform-edit.mjs");
const model = await bundle("../src/studio/model.ts", "model.mjs");
const commands = await bundle("../src/studio/commands.ts", "commands.mjs");
const historyMod = await bundle("../src/studio/history.ts", "history.mjs");

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const near = (a, b) => Math.abs(a - b) <= 1e-9;

let seq = 0;
function item(patch = {}) {
  seq += 1;
  return {
    instanceId: `obj-${seq}`,
    instanceName: `Object ${seq}`,
    entryName: "bistrobar.dff",
    modelId: 1234,
    modelName: "bistrobar",
    x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1,
    visible: true, locked: false, group: "", materials: [],
    ...patch,
  };
}

// ---------------------------------------------------------- common/mixed
{
  const a = item({ x: 10, y: 1, z: 5, rz: 90 });
  const b = item({ x: 20, y: 1, z: 5, rz: 90 });
  const c = item({ x: 30, y: 2, z: 5, rz: 45 });
  const common = te.commonTransformValues([a, b, c]);
  check("common x mixed", common.x.mixed === true && common.x.value === null);
  check("common y mixed", common.y.mixed === true);
  check("common z shared", common.z.mixed === false && common.z.value === 5);
  check("common rz mixed", common.rz.mixed === true);
  check("common sx shared 1", common.sx.mixed === false && common.sx.value === 1);
  const single = te.commonTransformValues([a]);
  check("single never mixed", Object.values(single).every((v) => !v.mixed));
  check("single x value", single.x.value === 10);
  const empty = te.commonTransformValues([]);
  check("empty nulls", Object.values(empty).every((v) => !v.mixed && v.value === null));
  const eps = te.commonTransformValues([item({ x: 1 }), item({ x: 1.00005 })]);
  check("within eps shared", eps.x.mixed === false);
}

// ------------------------------------------------------------ input parse
check("parse empty null", te.parseTransformInput("") === null);
check("parse spaces null", te.parseTransformInput("   ") === null);
check("parse invalid null", te.parseTransformInput("abc") === null);
check("parse infinity null", te.parseTransformInput("Infinity") === null);
check("parse number", te.parseTransformInput(" -12.5 ") === -12.5);
check("parse zero", te.parseTransformInput("0") === 0);

// ------------------------------------------- batch: only edited field moves
{
  const a = item({ x: 10, y: 1, z: 5 });
  const b = item({ x: 20, y: 2, z: 5 });
  const changes = te.buildBatchTransformChanges([a, b], { z: 99 });
  check("batch z two changes", changes.length === 2);
  check("batch z applied", changes.every((ch) => ch.after.z === 99));
  check(
    "batch z keeps own x/y",
    changes[0].after.x === 10 && changes[0].after.y === 1 &&
      changes[1].after.x === 20 && changes[1].after.y === 2,
  );
  check("batch before recorded", changes[0].before.z === 5 && changes[1].before.z === 5);
  const noop = te.buildBatchTransformChanges([a, b], { z: 5 });
  check("batch noop empty", noop.length === 0);
  const mixedSet = te.buildBatchTransformChanges([a, b], { x: 7 });
  check("mixed field set all", mixedSet.length === 2 && mixedSet.every((ch) => ch.after.x === 7));
}

// ------------------------------------------------------------- locked skip
{
  const a = item({ x: 1 });
  const locked = item({ x: 2, locked: true });
  const changes = te.buildBatchTransformChanges([a, locked], { x: 50 });
  check("locked skipped", changes.length === 1 && changes[0].id === a.instanceId);
  check("all locked empty", te.buildBatchTransformChanges([locked], { x: 50 }).length === 0);
  check("locked reset skipped", te.buildResetChanges([locked], "pos").length === 0);
  check("locked nudge skipped", te.buildNudgeChanges([locked], "arrowright", 1).length === 0);
}

// --------------------------------------------------------- relative Δ mode
{
  const a = item({ x: 10, y: 0 });
  const b = item({ x: 20, y: 5 });
  const changes = te.buildBatchTransformChanges(
    [a, b],
    { x: 2.5 },
    { relativeKeys: new Set(["x"]) },
  );
  check(
    "relative adds per item",
    changes[0].after.x === 12.5 && changes[1].after.x === 22.5,
  );
  check("relative keeps y", changes[0].after.y === 0 && changes[1].after.y === 5);
  const zero = te.buildBatchTransformChanges([a, b], { x: 0 }, { relativeKeys: new Set(["x"]) });
  check("relative zero noop", zero.length === 0);
}

// ------------------------------------------------------------ uniform scale
{
  const a = item({ sx: 2, sy: 1, sz: 4 });
  const changes = te.buildBatchTransformChanges([a], { sx: 4 }, { uniformScale: true });
  check("uniform one change", changes.length === 1);
  check(
    "uniform proportional",
    changes[0].after.sx === 4 && changes[0].after.sy === 2 && changes[0].after.sz === 8,
  );
  const b = item({ sx: 2, sy: 3, sz: 1 });
  const multi = te.buildBatchTransformChanges([a, b], { sy: 6 }, { uniformScale: true });
  // a: factor 6/1=6 -> 12,6,24. b: factor 6/3=2 -> 4,6,2.
  check(
    "uniform multi per-item factor",
    multi[0].after.sx === 12 && multi[0].after.sy === 6 && multi[0].after.sz === 24 &&
      multi[1].after.sx === 4 && multi[1].after.sy === 6 && multi[1].after.sz === 2,
  );
  const off = te.buildBatchTransformChanges([a], { sx: 4 });
  check(
    "uniform off single axis",
    off[0].after.sx === 4 && off[0].after.sy === 1 && off[0].after.sz === 4,
  );
  const tiny = te.buildBatchTransformChanges([item({ sx: 1, sy: 1, sz: 1 })], { sx: 0 });
  check("scale floor clamp", tiny[0].after.sx === 0.001);
  const neg = te.buildBatchTransformChanges([item({ sx: -2, sy: 1, sz: 1 })], { sx: -4 }, { uniformScale: true });
  check(
    "uniform negative driver",
    neg[0].after.sx === -4 && neg[0].after.sy === 2 && neg[0].after.sz === 2,
  );
}

// ------------------------------------------------------------------- reset
{
  const a = item({ x: 10, y: -3, z: 7, rx: 10, ry: 20, rz: 30, sx: 2, sy: 2, sz: 2 });
  const b = item({ x: 0, y: 0, z: 0, rx: 5, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 });
  const pos = te.buildResetChanges([a, b], "pos");
  check("reset pos only changed", pos.length === 1 && pos[0].id === a.instanceId);
  check(
    "reset pos zeroes keeps rot/scale",
    pos[0].after.x === 0 && pos[0].after.y === 0 && pos[0].after.z === 0 &&
      pos[0].after.rz === 30 && pos[0].after.sx === 2,
  );
  const rot = te.buildResetChanges([a, b], "rot");
  check("reset rot both", rot.length === 2 && rot.every((ch) => ch.after.rx === 0 && ch.after.ry === 0 && ch.after.rz === 0));
  const scale = te.buildResetChanges([a, b], "scale");
  check("reset scale one", scale.length === 1 && scale[0].after.sx === 1);
}

// ------------------------------------------------------------------- nudge
check("nudge right +x step", te.nudgeDelta("arrowright", 2).x === 2);
check("nudge left -x", te.nudgeDelta("arrowleft", 2).x === -2);
check("nudge up +y", te.nudgeDelta("arrowup", 0.5).y === 0.5);
check("nudge down -y", te.nudgeDelta("arrowdown", 0.5).y === -0.5);
check("nudge pageup +z", te.nudgeDelta("pageup", 1).z === 1);
check("nudge pagedown -z", te.nudgeDelta("pagedown", 1).z === -1);
check("nudge shift x10", te.nudgeDelta("arrowright", 1, { shiftKey: true }).x === 10);
check("nudge alt x0.1", near(te.nudgeDelta("arrowright", 1, { altKey: true }).x, 0.1));
check(
  "nudge shift+alt cancels",
  near(te.nudgeDelta("arrowright", 3, { shiftKey: true, altKey: true }).x, 3),
);
check("nudge bad step fallback 1", te.nudgeDelta("arrowright", 0).x === 1);
check("isNudgeKey", te.isNudgeKey("arrowup") && !te.isNudgeKey("w"));
{
  const a = item({ x: 10, z: 3 });
  const b = item({ x: 20, z: 9 });
  const changes = te.buildNudgeChanges([a, b], "pageup", 2);
  check(
    "nudge batch relative z",
    changes[0].after.z === 5 && changes[1].after.z === 11 &&
      changes[0].after.x === 10 && changes[1].after.x === 20,
  );
}

// ---------------------------------------------- one undo per batch (100)
{
  const doc = new model.SceneDoc();
  const items = [];
  for (let i = 0; i < 100; i += 1) {
    const it = item({ x: i, z: i % 7 });
    items.push(it);
    doc.insert(it);
  }
  doc.selection = new Set(items.map((it) => it.instanceId));
  const history = new historyMod.History(() => {});
  const changes = te.buildBatchTransformChanges(items, { z: 42 });
  history.execute(new commands.TransformCommand(doc, changes, "Ubah Z 100 objek"));
  check("100 batch applied", items.every((it) => it.z === 42));
  check("100 batch one undo depth", history.depth().undo === 1);
  history.undo();
  check(
    "100 batch undo restores",
    items.every((it, i) => it.z === i % 7 && it.x === i),
  );
  history.redo();
  check("100 batch redo", items.every((it) => it.z === 42));

  // Nudge merge: three presses, one undo step, exact total.
  const nudgeItems = items.slice(0, 3);
  const beforeX = nudgeItems.map((it) => it.x);
  for (let press = 0; press < 3; press += 1) {
    const ch = te.buildNudgeChanges(nudgeItems, "arrowright", 1);
    history.execute(
      new commands.TransformCommand(doc, ch, "Geser 3 objek", "nudge:test"),
    );
  }
  check(
    "nudge x3 exact",
    nudgeItems.every((it, i) => it.x === beforeX[i] + 3),
  );
  check("nudge merged one extra undo", history.depth().undo === 2);
  history.undo();
  check(
    "nudge merged undo all",
    nudgeItems.every((it, i) => it.x === beforeX[i]),
  );
}

console.log(`test-transform: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
