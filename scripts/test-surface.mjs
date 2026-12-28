// Phase 10 P10-8 regression tests: drop-to-surface planning and
// gizmo surface-snap decisions (pure logic). Real WebView2 raycast
// against stacked scene meshes is validated on Windows by
// scripts/validate-surface.mjs — not claimed here.
//
// Usage: node scripts/test-surface.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-surface-test-"));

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

const surface = await bundle("../src/studio/surface.ts", "surface.mjs");
const model = await bundle("../src/studio/model.ts", "model.mjs");
const commands = await bundle("../src/studio/commands.ts", "commands.mjs");
const historyMod = await bundle("../src/studio/history.ts", "history.mjs");

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

let seq = 0;
function item(overrides = {}) {
  seq += 1;
  return {
    instanceId: `item-${seq}`,
    instanceName: `obj_${seq}`,
    entryName: "test.dff",
    modelId: 1000 + seq,
    modelName: "test",
    x: 0, y: 0, z: 10,
    rx: 0, ry: 0, rz: 0,
    sx: 1, sy: 1, sz: 1,
    visible: true,
    locked: false,
    group: "",
    materials: [],
    ...overrides,
  };
}
const hit = (z, hitId = "roof") => ({ z, surface: "object", hitId });

// chooseDropSurface
check("roof below chosen", surface.chooseDropSurface([hit(4)], 10)?.z === 4);
check("highest below wins", surface.chooseDropSurface([hit(2), hit(6), hit(4)], 10)?.z === 6);
check("roof above pivot ignored, grid fallback",
  surface.chooseDropSurface([hit(20)], 10)?.surface === "grid");
check("no hit above grid drops to z=0",
  surface.chooseDropSurface([], 10)?.z === 0);
check("resting on grid is grid z=0",
  surface.chooseDropSurface([], 0)?.z === 0);
check("below grid no hit returns null (never raised)",
  surface.chooseDropSurface([], -5) === null);
check("below grid with floor below chosen",
  surface.chooseDropSurface([hit(-8)], -5)?.z === -8);
check("hit within epsilon above counts as resting surface",
  surface.chooseDropSurface([hit(10.0005)], 10)?.z === 10.0005);
check("non-finite pivot null", surface.chooseDropSurface([hit(1)], NaN) === null);
check("non-finite hit ignored", surface.chooseDropSurface([hit(NaN)], 10)?.surface === "grid");

// buildDropPlan
{
  const a = item({ z: 10 });
  const plan = surface.buildDropPlan([a], () => [hit(3.25)]);
  check("drop change z exact", plan.changes.length === 1 && plan.changes[0].after.z === 3.25);
  check("drop preserves x/y/rot/scale",
    plan.changes[0].after.x === a.x && plan.changes[0].after.rz === a.rz);
  check("drop records surface+hitId",
    plan.changes[0].surface === "object" && plan.changes[0].hitId === "roof");
}
{
  const resting = item({ z: 3.25 });
  const plan = surface.buildDropPlan([resting], () => [hit(3.25)]);
  check("already resting unchanged",
    plan.changes.length === 0 && plan.restingIds.length === 1);
}
{
  const locked = item({ z: 10, locked: true });
  const plan = surface.buildDropPlan([locked], () => [hit(0)]);
  check("locked skipped counted",
    plan.changes.length === 0 && plan.lockedSkippedIds.length === 1);
}
{
  const below = item({ z: -5 });
  const plan = surface.buildDropPlan([below], () => []);
  check("below grid no surface unchanged",
    plan.changes.length === 0 && plan.noSurfaceIds.length === 1);
}
{
  // Multi: each drops independently; surfaceFor receives each item.
  const a = item({ x: 0, z: 10 });
  const b = item({ x: 50, z: 8 });
  const plan = surface.buildDropPlan([a, b], (it) =>
    it.x === 0 ? [hit(4, "roofA")] : []);
  check("multi independent drops",
    plan.changes.length === 2 &&
    plan.changes[0].after.z === 4 &&
    plan.changes[1].after.z === 0 &&
    plan.changes[1].surface === "grid");
}

// One undo for the batch through real History + TransformCommand.
{
  const doc = new model.SceneDoc();
  const a = item({ z: 10 });
  const b = item({ z: 9 });
  doc.items.push(a, b);
  const history = new historyMod.History(() => {});
  const plan = surface.buildDropPlan([a, b], () => [hit(2)]);
  history.execute(new commands.TransformCommand(
    doc,
    plan.changes.map(({ id, before, after }) => ({ id, before, after })),
    "Turunkan ke permukaan",
  ));
  check("batch applied", a.z === 2 && b.z === 2);
  history.undo();
  check("one undo restores both", a.z === 10 && b.z === 9);
  history.redo();
  check("redo reapplies both", a.z === 2 && b.z === 2);
}

// Locked item in a command batch is never mutated (defence in depth).
{
  const doc = new model.SceneDoc();
  const locked = item({ z: 10, locked: true });
  doc.items.push(locked);
  const cmd = new commands.TransformCommand(doc, [{
    id: locked.instanceId,
    before: { x: 0, y: 0, z: 10, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 },
    after: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 },
  }], "drop");
  cmd.execute();
  check("locked never mutated by command", locked.z === 10);
}

// shouldSurfaceSnap: Three axis names, Y = GTA Z vertical.
check("snap off never", surface.shouldSurfaceSnap(false, "translate", "X") === false);
check("snap horizontal X", surface.shouldSurfaceSnap(true, "translate", "X") === true);
check("snap horizontal Z", surface.shouldSurfaceSnap(true, "translate", "Z") === true);
check("snap plane XZ", surface.shouldSurfaceSnap(true, "translate", "XZ") === true);
check("no snap vertical Y (lift)", surface.shouldSurfaceSnap(true, "translate", "Y") === false);
check("no snap XY lift plane", surface.shouldSurfaceSnap(true, "translate", "XY") === false);
check("no snap rotate mode", surface.shouldSurfaceSnap(true, "rotate", "X") === false);
check("no snap scale mode", surface.shouldSurfaceSnap(true, "scale", "X") === false);
check("no snap null axis", surface.shouldSurfaceSnap(true, "translate", null) === false);

// snappedAnchorZ
check("anchor sticks to roof", surface.snappedAnchorZ([hit(4)], 10) === 4);
check("anchor sticks to grid", surface.snappedAnchorZ([], 10) === 0);
check("anchor below grid unchanged", surface.snappedAnchorZ([], -5) === -5);
check("anchor not raised to roof above", surface.snappedAnchorZ([hit(20)], 10) === 0);

console.log(`test-surface: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
