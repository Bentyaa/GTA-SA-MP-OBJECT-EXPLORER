// Phase 9 P9-3 regression tests: arrangement math — align per axis
// (min/center/max on positions), distribute evenly with fixed
// endpoints, mirror across the centroid plane (position + GTA ZXY
// rotation F·R·F + scale sign flip), linear array with composed
// rotation offset, locked items excluded from changes AND reference
// values, and one undo step per operation through the real commands.
// Headless (esbuild bundle, same pattern as test-transform). Real
// WebView2 toolbar behaviour is validated on Windows by
// scripts/validate-arrangement.mjs — not claimed here.
//
// Usage: node scripts/test-arrange.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-arrange-test-"));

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

const arrange = await bundle("../src/studio/arrange.ts", "arrange.mjs");
const model = await bundle("../src/studio/model.ts", "model.mjs");
const commands = await bundle("../src/studio/commands.ts", "commands.mjs");
const historyMod = await bundle("../src/studio/history.ts", "history.mjs");
const coords = await bundle("../src/lib/coords.ts", "coords.mjs");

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
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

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
const byId = (changes) => new Map(changes.map((c) => [c.id, c]));

// ------------------------------------------------------------------ align
{
  const a = item({ x: 10, y: 1, z: 5 });
  const b = item({ x: 20, y: 2, z: 6 });
  const c = item({ x: 44, y: 3, z: 7 });

  const min = arrange.buildAlignChanges([a, b, c], "x", "min");
  check("align min reference", min.reference === 10);
  check("align min changes only movers", min.changes.length === 2);
  check("align min b,c to 10", byId(min.changes).get(b.instanceId).after.x === 10 &&
    byId(min.changes).get(c.instanceId).after.x === 10);
  check("align keeps other axes", byId(min.changes).get(b.instanceId).after.y === 2 &&
    byId(min.changes).get(b.instanceId).after.z === 6);

  const max = arrange.buildAlignChanges([a, b, c], "x", "max");
  check("align max reference", max.reference === 44);
  check("align max a,b to 44", byId(max.changes).get(a.instanceId).after.x === 44 &&
    byId(max.changes).get(b.instanceId).after.x === 44);

  const center = arrange.buildAlignChanges([a, b, c], "x", "center");
  check("align center reference is extremes mean", center.reference === 27);
  check("align center all move", center.changes.length === 3 &&
    center.changes.every((ch) => ch.after.x === 27));

  const zAlign = arrange.buildAlignChanges([a, b, c], "z", "min");
  check("align z min", zAlign.reference === 5 &&
    byId(zAlign.changes).get(c.instanceId).after.z === 5);

  const single = arrange.buildAlignChanges([a], "x", "max");
  check("align needs 2 unlocked", single.changes.length === 0 && single.reference === null);

  // Locked item must not become the reference.
  const locked = item({ x: 1000, locked: true });
  const withLocked = arrange.buildAlignChanges([a, b, locked], "x", "max");
  check("align max ignores locked reference", withLocked.reference === 20);
  check("align reports locked skipped",
    withLocked.lockedSkippedIds.length === 1 &&
    withLocked.lockedSkippedIds[0] === locked.instanceId);
  check("align never changes locked",
    !withLocked.changes.some((ch) => ch.id === locked.instanceId));
}

// ------------------------------------------------------------- distribute
{
  const a = item({ x: 0 });
  const b = item({ x: 3 });
  const c = item({ x: 7 });
  const d = item({ x: 30 });
  // Input order shuffled: sorting is by coordinate, endpoints fixed.
  const result = arrange.buildDistributeChanges([c, a, d, b], "x");
  check("distribute step", result.reference === 10);
  const map = byId(result.changes);
  check("distribute endpoints fixed", !map.has(a.instanceId) && !map.has(d.instanceId));
  check("distribute b to 10", map.get(b.instanceId).after.x === 10);
  check("distribute c to 20", map.get(c.instanceId).after.x === 20);

  const two = arrange.buildDistributeChanges([a, b], "x");
  check("distribute needs 3 unlocked", two.changes.length === 0 && two.reference === null);

  const locked = item({ x: 900, locked: true });
  const withLocked = arrange.buildDistributeChanges([a, b, c, locked], "x");
  check("distribute ignores locked endpoint", withLocked.reference === 3.5);
  check("distribute locked skipped reported", withLocked.lockedSkippedIds.length === 1);

  // Equal coordinates: stable, step 0, no changes.
  const e1 = item({ y: 5 });
  const e2 = item({ y: 5 });
  const e3 = item({ y: 5 });
  const flat = arrange.buildDistributeChanges([e1, e2, e3], "y");
  check("distribute flat no changes", flat.changes.length === 0 && flat.reference === 0);
}

// ----------------------------------------------------------------- mirror
{
  const a = item({ x: 0, y: 10, rz: 30 });
  const b = item({ x: 20, y: 10, rz: 30 });
  const result = arrange.buildMirrorChanges([a, b], "x");
  check("mirror x centroid", result.reference === 10);
  const map = byId(result.changes);
  check("mirror x positions swap", map.get(a.instanceId).after.x === 20 &&
    map.get(b.instanceId).after.x === 0);
  check("mirror x rz 30 -> -30", near(map.get(a.instanceId).after.rz, -30, 1e-6));
  check("mirror x sx sign flips", map.get(a.instanceId).after.sx === -1);
  check("mirror x sy,sz kept", map.get(a.instanceId).after.sy === 1 &&
    map.get(a.instanceId).after.sz === 1);
  check("mirror x y kept", map.get(a.instanceId).after.y === 10);

  // Mirror Y: rz 30 -> 150? F·Rz(30)·F with F=diag(1,-1,1) is Rz(-30)
  // composed... verify against the matrix identity directly instead of
  // a hand-derived Euler: R' must equal F·R·F as matrices.
  const c = item({ x: 5, y: 0, rx: 10, ry: 20, rz: 30 });
  const d = item({ x: 5, y: 40, rx: 10, ry: 20, rz: 30 });
  const my = arrange.buildMirrorChanges([c, d], "y");
  const afterC = byId(my.changes).get(c.instanceId).after;
  check("mirror y position", afterC.y === 40 && my.reference === 20);
  check("mirror y sy sign flips", afterC.sy === -1);
  const rBefore = coords.gtaEulerToMat3(10, 20, 30);
  const fY = [1, 0, 0, 0, -1, 0, 0, 0, 1];
  const expected = coords.mat3Multiply(coords.mat3Multiply(fY, rBefore), fY);
  const rAfter = coords.gtaEulerToMat3(afterC.rx, afterC.ry, afterC.rz);
  check("mirror y rotation matrix is F·R·F",
    expected.every((v, i) => near(v, rAfter[i], 1e-6)),
    `expected ${expected} got ${rAfter}`);

  // Mirror Z (horizontal plane): rx flips sign for a pure rx rotation.
  const e = item({ z: 0, rx: 25 });
  const f = item({ z: 10, rx: 25 });
  const mz = arrange.buildMirrorChanges([e, f], "z");
  const afterE = byId(mz.changes).get(e.instanceId).after;
  check("mirror z position", afterE.z === 10 && mz.reference === 5);
  check("mirror z rx 25 -> -25", near(afterE.rx, -25, 1e-6));
  check("mirror z sz sign flips", afterE.sz === -1);

  // Double mirror returns the original transform.
  const g = item({ x: 3, y: 4, z: 5, rx: 10, ry: 20, rz: 30, sx: 2, sy: 1, sz: 1 });
  const h = item({ x: 13, y: 4, z: 5, rx: 0, ry: 0, rz: 0 });
  const once = arrange.buildMirrorChanges([g, h], "x");
  const gOnce = { ...g, ...byId(once.changes).get(g.instanceId).after };
  const hOnce = { ...h, ...byId(once.changes).get(h.instanceId).after };
  const twice = arrange.buildMirrorChanges([gOnce, hOnce], "x");
  const gTwice = byId(twice.changes).get(g.instanceId).after;
  check("mirror twice restores position", near(gTwice.x, 3) && near(gTwice.y, 4));
  check("mirror twice restores rotation",
    near(gTwice.rx, 10, 1e-6) && near(gTwice.ry, 20, 1e-6) && near(gTwice.rz, 30, 1e-6));
  check("mirror twice restores scale sign", gTwice.sx === 2);

  // Locked item does not shift the centroid and never changes.
  const locked = item({ x: 1000, locked: true });
  const withLocked = arrange.buildMirrorChanges([a, b, locked], "x");
  check("mirror centroid ignores locked", withLocked.reference === 10);
  check("mirror locked skipped reported", withLocked.lockedSkippedIds.length === 1);

  // Single item mirrors in place.
  const solo = item({ x: 7, rz: 45 });
  const soloResult = arrange.buildMirrorChanges([solo], "x");
  const soloAfter = soloResult.changes[0].after;
  check("mirror single in place", soloAfter.x === 7 && near(soloAfter.rz, -45, 1e-6) &&
    soloAfter.sx === -1);
}

// ------------------------------------------------------------------ array
{
  const a = item({ x: 10, y: 0, z: 5, rz: 0, sx: 2 });
  const result = arrange.buildArrayCopies([a], {
    count: 3,
    offset: { x: 6, y: 0, z: 0 },
  });
  check("array no error", result.error === null);
  check("array copy count", result.copies.length === 3);
  check("array positions k·offset",
    result.copies[0].transform.x === 16 &&
    result.copies[1].transform.x === 22 &&
    result.copies[2].transform.x === 28);
  check("array keeps z and scale",
    result.copies.every((copy) => copy.transform.z === 5 && copy.transform.sx === 2));
  check("array steps 1-based",
    result.copies.map((copy) => copy.step).join(",") === "1,2,3");

  // Rotation offset composes: rz 15 per step from rz 10.
  const b = item({ rz: 10 });
  const rotated = arrange.buildArrayCopies([b], {
    count: 3,
    offset: { x: 0, y: 6, z: 0 },
    rotationOffset: { rx: 0, ry: 0, rz: 15 },
  });
  check("array rz composes per step",
    near(rotated.copies[0].transform.rz, 25, 1e-6) &&
    near(rotated.copies[1].transform.rz, 40, 1e-6) &&
    near(rotated.copies[2].transform.rz, 55, 1e-6));

  // Multi-source: copies per source, locked source skipped.
  const c = item({ x: 100 });
  const locked = item({ x: 500, locked: true });
  const multi = arrange.buildArrayCopies([a, c, locked], {
    count: 2,
    offset: { x: 0, y: 0, z: 3 },
  });
  check("array multi copies", multi.copies.length === 4);
  check("array locked source skipped",
    multi.lockedSkippedIds.length === 1 &&
    !multi.copies.some((copy) => copy.sourceId === locked.instanceId));

  // Refusals are whole, never partial.
  check("array count 0 refused",
    arrange.buildArrayCopies([a], { count: 0, offset: { x: 1, y: 0, z: 0 } }).error !== null);
  check("array count fractional refused",
    arrange.buildArrayCopies([a], { count: 2.5, offset: { x: 1, y: 0, z: 0 } }).error !== null);
  check("array count over max refused",
    arrange.buildArrayCopies([a], { count: 501, offset: { x: 1, y: 0, z: 0 } }).error !== null);
  check("array non-finite offset refused",
    arrange.buildArrayCopies([a], { count: 2, offset: { x: NaN, y: 0, z: 0 } }).error !== null);
  const many = Array.from({ length: 5 }, () => item({}));
  const overCap = arrange.buildArrayCopies(many, {
    count: 500,
    offset: { x: 1, y: 0, z: 0 },
  });
  check("array total cap refused whole", overCap.error !== null && overCap.copies.length === 0);
  check("array all locked refused",
    arrange.buildArrayCopies([locked], { count: 2, offset: { x: 1, y: 0, z: 0 } }).error !== null);
}

// ------------------------------------------------------- one undo per op
{
  const doc = new model.SceneDoc();
  const history = new historyMod.History(() => {});
  const items = [item({ x: 0 }), item({ x: 3 }), item({ x: 7 }), item({ x: 30 })];
  for (const it of items) doc.insert(it);

  const dist = arrange.buildDistributeChanges(items, "x");
  history.execute(new commands.TransformCommand(doc, dist.changes, "Distribute X"));
  check("distribute applied", doc.get(items[1].instanceId).x === 10 &&
    doc.get(items[2].instanceId).x === 20);
  history.undo();
  check("distribute one undo restores all",
    doc.get(items[1].instanceId).x === 3 && doc.get(items[2].instanceId).x === 7);
  history.redo();
  check("distribute redo", doc.get(items[1].instanceId).x === 10);

  const mirror = arrange.buildMirrorChanges(doc.items, "x");
  history.execute(new commands.TransformCommand(doc, mirror.changes, "Mirror X"));
  const mirroredX = doc.items.map((it) => it.x);
  history.undo();
  check("mirror one undo restores all",
    doc.get(items[1].instanceId).x === 10 && doc.get(items[2].instanceId).x === 20);
  history.redo();
  check("mirror redo", doc.items.every((it, i) => it.x === mirroredX[i]));

  // Array through AddItemsCommand: one undo removes every copy.
  const source = doc.items[0];
  const arrayResult = arrange.buildArrayCopies([source], {
    count: 5,
    offset: { x: 6, y: 0, z: 0 },
  });
  const base = doc.items.length;
  const entries = arrayResult.copies.map((copy, i) => ({
    item: {
      ...source,
      ...copy.transform,
      instanceId: `copy-${i}`,
      instanceName: `Copy ${i}`,
      locked: false,
      materials: [],
    },
    index: base + i,
  }));
  history.execute(new commands.AddItemsCommand(doc, entries));
  check("array applied", doc.items.length === base + 5);
  history.undo();
  check("array one undo removes all copies", doc.items.length === base);
  history.redo();
  check("array redo restores copies", doc.items.length === base + 5);
}

console.log(`test-arrange: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
