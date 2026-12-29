// P12-2 pivot + P12-3 modal snap regression tests (pure logic +
// command/history/model roundtrip). Real WebView2 interaction is
// validated on Windows by validate-phase12-pivot/snap — not here.
// Usage: node scripts/test-pivot-snap.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-pivot-snap-test-"));
function bundle(entry, name) {
  const outfile = join(tmp, name);
  buildSync({
    entryPoints: [resolve(__dirname, entry)],
    bundle: true, format: "esm", platform: "browser",
    target: "es2022", outfile, logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}
const mt = await bundle("../src/studio/modal-transform.ts", "modal.mjs");
const cmd = await bundle("../src/studio/commands.ts", "commands.mjs");
const hist = await bundle("../src/studio/history.ts", "history.mjs");
const model = await bundle("../src/studio/model.ts", "model.mjs");
const sc = await bundle("../src/studio/shortcuts.ts", "shortcuts.mjs");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) passed += 1;
  else { failed += 1; console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const T = (x, y, z, extra = {}) => ({
  x, y, z, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1, ...extra,
});
const feed = (state, keys, baseSnap = false) => {
  let s = state;
  for (const k of keys) {
    const shift = k.startsWith("Shift+");
    s = mt.feedModalKey(s, shift ? k.slice(6) : k, shift, baseSnap).state;
  }
  return s;
};

// --- median pivot ---
check("median empty origin", JSON.stringify(mt.medianPivot([])) === '{"x":0,"y":0,"z":0}');
const two = [T(0, 0, 0), T(10, 4, 2)];
const piv = mt.medianPivot(two);
check("median two", piv.x === 5 && piv.y === 2 && piv.z === 1);
const many = [T(0, 0, 0), T(3, 0, 0), T(6, 9, 3), T(-3, 3, 6)];
const pivMany = mt.medianPivot(many);
check("median many", near(pivMany.x, 1.5) && near(pivMany.y, 3) && near(pivMany.z, 2.25));

// --- median rotate 90 rz: positions orbit, own rz gains 90 ---
const rot90 = mt.modalDelta(feed(mt.createModalState("rotate"), ["9", "0"]));
const a = mt.applyModalDeltaWithPivot(two[0], rot90, "median", piv);
const b = mt.applyModalDeltaWithPivot(two[1], rot90, "median", piv);
// offset (-5,-2) rotated +90 about Z -> (2,-5); pos (7,-3). other (3,7)
check("median rotate a pos", near(a.x, 7, 1e-9) && near(a.y, -3, 1e-9) && near(a.z, 0), JSON.stringify(a));
check("median rotate b pos", near(b.x, 3, 1e-9) && near(b.y, 7, 1e-9) && near(b.z, 2), JSON.stringify(b));
check("median rotate own rz", a.rz === 90 && b.rz === 90);
check("median rotate keeps centroid",
  near((a.x + b.x) / 2, piv.x) && near((a.y + b.y) / 2, piv.y));
// individual: positions unchanged
const ai = mt.applyModalDeltaWithPivot(two[0], rot90, "individual", piv);
check("individual rotate pos fixed", ai.x === 0 && ai.y === 0 && ai.rz === 90);
// single item median == individual
const single = T(7, -3, 2, { rz: 10 });
const sPiv = mt.medianPivot([single]);
const sMed = mt.applyModalDeltaWithPivot(single, rot90, "median", sPiv);
const sInd = mt.applyModalDeltaWithPivot(single, rot90, "individual", sPiv);
check("single median==individual", JSON.stringify(sMed) === JSON.stringify(sInd));
// axis rotate rx orbits YZ
const rotX = mt.modalDelta(feed(mt.createModalState("rotate"), ["x", "9", "0"]));
const ax = mt.applyModalDeltaWithPivot(T(5, 12, 1), rotX, "median", piv);
// offset (0,10,0) rotX90 -> (0,0,10) approx (GTA right-handed)
check("median rotate rx orbit", near(ax.x, 5) && near(ax.y, 2, 1e-9) && near(ax.z, 11, 1e-9), JSON.stringify(ax));

// --- median scale x2 / axis scale / differing rotation+scale ---
const scale2 = mt.modalDelta(feed(mt.createModalState("scale"), ["2"]));
const sa = mt.applyModalDeltaWithPivot(two[0], scale2, "median", piv);
check("median scale pos", sa.x === -5 && sa.y === -2 && sa.z === -1 && sa.sx === 2);
const scaleX3 = mt.modalDelta(feed(mt.createModalState("scale"), ["x", "3"]));
const sb = mt.applyModalDeltaWithPivot(two[1], scaleX3, "median", piv);
check("median axis scale", sb.x === 20 && sb.y === 4 && sb.sx === 3 && sb.sy === 1);
const diff = [T(0, 0, 0, { rz: 30, sx: 2 }), T(10, 0, 0, { rz: -45, sx: 0.5, sy: 3 })];
const dPiv = mt.medianPivot(diff);
const da = mt.applyModalDeltaWithPivot(diff[0], rot90, "median", dPiv);
const db = mt.applyModalDeltaWithPivot(diff[1], rot90, "median", dPiv);
check("differing rot preserved+90", da.rz === 120 && db.rz === 45);
check("differing scale untouched by rotate", da.sx === 2 && db.sx === 0.5 && db.sy === 3);
const ds = mt.applyModalDeltaWithPivot(diff[1], scale2, "median", dPiv);
check("differing scale multiplied", ds.sx === 1 && ds.sy === 6 && ds.x === 15);
// grab identical both modes
const grab = mt.modalDelta(feed(mt.createModalState("grab"), ["y", "5"]));
check("grab same both modes",
  JSON.stringify(mt.applyModalDeltaWithPivot(two[0], grab, "median", piv)) ===
  JSON.stringify(mt.applyModalDeltaWithPivot(two[0], grab, "individual", piv)));
// negative typed scale clamped, existing negative sign kept
const neg = mt.modalDelta(feed(mt.createModalState("scale"), ["-", "2"]));
check("negative factor clamped 0.01", neg.scaleX === 0.01);
const negItem = mt.applyModalDeltaWithPivot(T(0, 0, 0, { sx: -2 }), scale2, "median", piv);
check("existing negative scale sign kept", negItem.sx === -4);

// --- grid snap mouse only ---
const snap = { translate: 1, rotate: 15, scale: 0.1 };
const gMouse = { ...mt.createModalState("grab"), mouseDx: 47, mouseDy: -13 };
const gSnap = mt.modalDelta(gMouse, { snap });
check("grab snap dx", near(gSnap.dx, 2), JSON.stringify(gSnap)); // 47*.05=2.35 -> 2
check("grab snap dy", near(gSnap.dy, 1)); // 13*.05=.65 -> 1
const gNoSnap = mt.modalDelta(gMouse);
check("grab no snap raw", near(gNoSnap.dx, 2.35) && near(gNoSnap.dy, 0.65));
const gAxis = mt.modalDelta({ ...feed(mt.createModalState("grab"), ["z"]), mouseDy: -47 }, { snap });
check("grab axis z snap", near(gAxis.dz, 2) && gAxis.dx === 0);
const gPlane = mt.modalDelta({ ...feed(mt.createModalState("grab"), ["Shift+z"]), mouseDx: 47, mouseDy: -13 }, { snap });
check("grab plane snap both", near(gPlane.dx, 2) && near(gPlane.dy, 1) && gPlane.dz === 0);
// typed numeric never snapped
const gTyped = mt.modalDelta(feed(mt.createModalState("grab"), ["x", "2", ".", "3", "7"]), { snap });
check("typed grab exact not snapped", near(gTyped.dx, 2.37));
const rMouse = mt.modalDelta({ ...mt.createModalState("rotate"), mouseDx: 47 }, { snap });
check("rotate snap 15", rMouse.drz === 30); // 23.5 -> 30
const rTyped = mt.modalDelta(feed(mt.createModalState("rotate"), ["2", "3", ".", "5"]), { snap });
check("typed rotate exact", rTyped.drz === 23.5);
const sMouse = mt.modalDelta({ ...mt.createModalState("scale"), mouseDx: 47 }, { snap });
check("scale snap 0.1 grid", near(sMouse.scaleX, 1.2), JSON.stringify(sMouse)); // .235 -> .2
const sTyped = mt.modalDelta(feed(mt.createModalState("scale"), ["1", ".", "2", "3"]), { snap });
check("typed scale exact", near(sTyped.scaleX, 1.23));
check("snap invalid increment unchanged", mt.snapToIncrement(2.37, 0) === 2.37 &&
  mt.snapToIncrement(2.37, -1) === 2.37 && mt.snapToIncrement(-0.4, 1) === 0);
// Ctrl override toggling vs base
let st = mt.createModalState("grab");
check("snap follows base off", mt.modalSnapEffective(st, false) === false);
check("snap follows base on", mt.modalSnapEffective(st, true) === true);
st = feed(st, ["Control"], false);
check("ctrl turns on from off", mt.modalSnapEffective(st, false) === true);
st = feed(st, ["Control"], false);
check("ctrl turns back off", mt.modalSnapEffective(st, false) === false);
st = feed(mt.createModalState("grab"), ["Control"], true);
check("ctrl turns off from on", mt.modalSnapEffective(st, true) === false);
// indicator mentions pivot+snap kinds distinctly
const ind = mt.modalIndicatorText(mt.createModalState("grab"),
  { pivotMode: "median", snap: true, surfaceSnap: true });
check("indicator pivot/snap/surface", ind.includes("Median Point") &&
  ind.includes("snap grid ON") && ind.includes("snap permukaan ON"), ind);
check("registry modal-snap single", sc.SHORTCUTS.filter((d) => d.id === "modal-snap").length === 1);

// --- locked excluded + one undo + cancel exact + save/load ---
const doc = new model.SceneDoc();
const mk = (id, x, locked = false) => ({
  instanceId: id, instanceName: id, entryName: "bistrobar.dff",
  modelId: 966, modelName: "bistrobar", x, y: 0, z: 0,
  rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1,
  visible: true, locked, group: "", materials: [],
});
doc.items = [mk("a", 0), mk("b", 10), mk("lock", 100, true)];
const unlocked = doc.items.filter((i) => !i.locked);
const before = new Map(unlocked.map((i) => [i.instanceId, model.transformOf(i)]));
const pivot = mt.medianPivot([...before.values()]);
check("locked excluded from pivot", pivot.x === 5);
const changes = unlocked.map((i) => ({
  id: i.instanceId,
  before: before.get(i.instanceId),
  after: mt.applyModalDeltaWithPivot(before.get(i.instanceId), rot90, "median", pivot),
}));
for (const c of changes) model.applyTransform(doc.get(c.id), c.after);
const history = new hist.History(() => {});
history.pushApplied(new cmd.TransformCommand(doc, changes, "Putar 2 objek (modal)"));
check("confirm one undo entry", history.canUndo() && history.timeline().labels.length === 1,
  JSON.stringify(history.timeline()));
check("locked untouched", doc.get("lock").x === 100 && doc.get("lock").rz === 0);
history.undo();
check("undo restores exact", doc.get("a").x === 0 && doc.get("b").x === 10 && doc.get("a").rz === 0);
history.redo();
check("redo reapplies", near(doc.get("a").y, -5) && near(doc.get("b").y, 5));
// cancel = reapply snapshot exactly, no history entry
const h2 = new hist.History(() => {});
for (const [id, t] of before) model.applyTransform(doc.get(id), { ...t });
check("cancel exact no undo", doc.get("a").x === 0 && !h2.canUndo());
// save/load roundtrip of median result
for (const c of changes) model.applyTransform(doc.get(c.id), c.after);
const rows = doc.toRows();
const loaded = rows.map((r) => model.itemFromRow(r));
check("save/load roundtrip median result",
  near(loaded[0].y, -5) && near(loaded[1].y, 5) && loaded[0].rz === 90 &&
  loaded[2].x === 100);

console.log(`pivot-snap: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
