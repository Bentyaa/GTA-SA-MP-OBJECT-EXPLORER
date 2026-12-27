// Phase 9 P9-5 regression tests: placement snap/rotation math and
// replace-model planning + command (transform preserved, material
// slots kept only when valid on the new model, locked refused, one
// undo per batch). Headless (esbuild bundle, same pattern as
// test-arrange). Real WebView2 ghost/raycast/click behaviour is
// validated on Windows by scripts/validate-placement.mjs — not
// claimed here.
//
// Usage: node scripts/test-placement.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-placement-test-"));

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

const placement = await bundle("../src/studio/placement.ts", "placement.mjs");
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

let seq = 0;
function item(patch = {}) {
  seq += 1;
  return {
    instanceId: `obj-${seq}`,
    instanceName: `Object ${seq}`,
    entryName: "bistrobar.dff",
    modelId: 1234,
    modelName: "bistrobar",
    x: 10, y: 20, z: 3, rx: 5, ry: 6, rz: 30, sx: 1, sy: 2, sz: 1,
    visible: true, locked: false, group: "Gate", materials: [],
    ...patch,
  };
}
const texSlot = (slot) => ({
  slot, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0xff112233,
});

// ------------------------------------------------------------------- snap
{
  check("snap off keeps exact point",
    JSON.stringify(placement.snapPlacementPoint([5.3, -7.7, 2.25], null)) === "[5.3,-7.7,2.25]");
  check("snap x/y to step, z exact",
    JSON.stringify(placement.snapPlacementPoint([5.3, -7.7, 2.25], 2)) === "[6,-8,2.25]");
  check("snap step 1 rounds x/y",
    JSON.stringify(placement.snapPlacementPoint([5.4, 5.6, 0], 1)) === "[5,6,0]");
  check("snap invalid step ignored",
    JSON.stringify(placement.snapPlacementPoint([5.3, 5.3, 1], 0)) === "[5.3,5.3,1]");
  check("snap negative step ignored",
    JSON.stringify(placement.snapPlacementPoint([5.3, 5.3, 1], -2)) === "[5.3,5.3,1]");
  const nan = placement.snapPlacementPoint([Number.NaN, 1, 2], 1);
  check("snap NaN never propagates", nan.every(Number.isFinite));
  check("snap -0 normalized",
    Object.is(placement.snapPlacementPoint([-0.1, -0.1, 0], 1)[0], 0));
}

// --------------------------------------------------------------- rotation
{
  check("rotate step +15", placement.stepPlacementRotation(0, 1) === 15);
  check("rotate wraps past 360", placement.stepPlacementRotation(345, 1) === 0);
  check("rotate shift wraps below 0", placement.stepPlacementRotation(0, -1) === 345);
  check("rotate normalize negative", placement.normalizePlacementRotation(-30) === 330);
  check("rotate normalize 720", placement.normalizePlacementRotation(720) === 0);
  check("rotate normalize NaN", placement.normalizePlacementRotation(Number.NaN) === 0);
  let rz = 0;
  for (let i = 0; i < 24; i += 1) rz = placement.stepPlacementRotation(rz, 1);
  check("24 steps full turn", rz === 0);
}

// ---------------------------------------------------------- replace plan
{
  const target = { entryName: "bar_gatebar01.dff", modelId: 966, modelName: "bar_gatebar01" };
  const a = item({ materials: [texSlot(0), texSlot(1), texSlot(5)] });
  const plan = placement.buildReplaceModelPlan(a, target, 2);
  check("replace plan created", plan.change !== null && plan.error === null);
  check("replace keeps valid slots", JSON.stringify(plan.keptSlots) === "[0,1]");
  check("replace drops invalid slot reported", JSON.stringify(plan.droppedSlots) === "[5]");
  check("replace after materials filtered",
    plan.change.after.materials.map((m) => m.slot).join(",") === "0,1");
  check("replace before snapshot complete",
    plan.change.before.entryName === "bistrobar.dff" &&
    plan.change.before.materials.length === 3);
  check("replace plan does not mutate item",
    a.entryName === "bistrobar.dff" && a.materials.length === 3);

  const unknown = placement.buildReplaceModelPlan(a, target, null);
  check("replace unknown count drops all + flags",
    unknown.materialCountUnknown === true &&
    unknown.keptSlots.length === 0 &&
    unknown.droppedSlots.length === 3);

  const zero = placement.buildReplaceModelPlan(a, target, 0);
  check("replace zero-material model drops all",
    zero.keptSlots.length === 0 && zero.droppedSlots.length === 3 &&
    zero.materialCountUnknown === false);

  const locked = placement.buildReplaceModelPlan(item({ locked: true }), target, 4);
  check("replace locked refused", locked.change === null && /terkunci/.test(locked.error));

  const same = placement.buildReplaceModelPlan(a, {
    entryName: "bistrobar.dff", modelId: 1234, modelName: "bistrobar",
  }, 4);
  check("replace same entry refused", same.change === null && same.error !== null);

  const empty = placement.buildReplaceModelPlan(a, {
    entryName: "", modelId: null, modelName: "",
  }, 4);
  check("replace empty target refused", empty.change === null);
}

// ------------------------------------------------------- replace command
{
  const doc = new model.SceneDoc();
  const a = item({ materials: [texSlot(0), texSlot(5)] });
  const b = item({ x: -4, materials: [texSlot(1)] });
  const locked = item({ locked: true, materials: [texSlot(0)] });
  doc.replaceAll([a, b, locked]);
  doc.selection = new Set([a.instanceId, b.instanceId]);
  const history = new historyMod.History(() => {});
  const target = { entryName: "bar_gatebar01.dff", modelId: 966, modelName: "bar_gatebar01" };
  const plans = [a, b, locked].map((it) =>
    placement.buildReplaceModelPlan(it, target, 2));
  const changes = plans.filter((p) => p.change).map((p) => p.change);
  check("batch plans skip locked", changes.length === 2);
  history.execute(new commands.ReplaceModelCommand(doc, changes, "Ganti model"));
  check("batch replaced both",
    doc.get(a.instanceId).entryName === "bar_gatebar01.dff" &&
    doc.get(b.instanceId).entryName === "bar_gatebar01.dff" &&
    doc.get(a.instanceId).modelId === 966);
  check("batch transform preserved",
    doc.get(a.instanceId).x === 10 && doc.get(a.instanceId).rz === 30 &&
    doc.get(a.instanceId).sy === 2 && doc.get(b.instanceId).x === -4);
  check("batch name/group/visible preserved",
    doc.get(a.instanceId).instanceName === a.instanceName &&
    doc.get(a.instanceId).group === "Gate" &&
    doc.get(a.instanceId).visible === true);
  check("batch materials filtered per item",
    doc.get(a.instanceId).materials.map((m) => m.slot).join(",") === "0" &&
    doc.get(b.instanceId).materials.map((m) => m.slot).join(",") === "1");
  check("batch locked untouched",
    doc.get(locked.instanceId).entryName === "bistrobar.dff" &&
    doc.get(locked.instanceId).materials.length === 1);
  history.undo();
  check("batch one undo restores entry+materials",
    doc.get(a.instanceId).entryName === "bistrobar.dff" &&
    doc.get(a.instanceId).materials.length === 2 &&
    doc.get(b.instanceId).entryName === "bistrobar.dff");
  history.redo();
  check("batch redo reapplies",
    doc.get(a.instanceId).entryName === "bar_gatebar01.dff" &&
    doc.get(a.instanceId).materials.length === 1);

  // Command-level lock guard: even a hand-built change for a locked
  // item must not apply.
  const forged = [{
    id: locked.instanceId,
    before: { entryName: "bistrobar.dff", modelId: 1234, modelName: "bistrobar", materials: [texSlot(0)] },
    after: { entryName: "bar_gatebar01.dff", modelId: 966, modelName: "bar_gatebar01", materials: [] },
  }];
  history.execute(new commands.ReplaceModelCommand(doc, forged, "Forged"));
  check("command skips locked execute",
    doc.get(locked.instanceId).entryName === "bistrobar.dff");
  history.undo();
  check("command skips locked undo",
    doc.get(locked.instanceId).entryName === "bistrobar.dff");
}

console.log(`test-placement: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
