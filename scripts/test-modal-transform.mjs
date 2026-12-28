// Blender B2 regression tests: modal transform state machine, numeric
// parsing/rejection, axis/plane constraint math, mouse preview
// mapping, uniform-scale lock, and the shortcut-registry entries
// (pure logic). Real WebView2 keys/mouse are validated on Windows by
// scripts/validate-blender-transform.mjs — not claimed here.
//
// Usage: node scripts/test-modal-transform.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-modal-transform-test-"));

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

const mt = await bundle("../src/studio/modal-transform.ts", "modal-transform.mjs");
const sc = await bundle("../src/studio/shortcuts.ts", "shortcuts.mjs");

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const near = (a, b) => Math.abs(a - b) < 1e-9;
const feed = (state, keys) => {
  let s = state;
  let last = null;
  for (const k of keys) {
    const shift = k.startsWith("Shift+");
    last = mt.feedModalKey(s, shift ? k.slice(6) : k, shift);
    s = last.state;
  }
  return { state: s, last };
};
const base = { x: 10, y: 20, z: 3, rx: 1, ry: 2, rz: 30, sx: 1, sy: 2, sz: 1 };

// --- numeric parsing ---
check("parse int", mt.parseModalNumber("5") === 5);
check("parse negative decimal", near(mt.parseModalNumber("-2.5"), -2.5));
check("parse trailing dot", mt.parseModalNumber("5.") === 5);
check("parse leading dot", near(mt.parseModalNumber(".5"), 0.5));
for (const bad of ["", "-", ".", "-.", "1.2.3", "abc", "1a", "--1", "1e3", "NaN", "Infinity"]) {
  check(`parse rejects ${JSON.stringify(bad)}`, mt.parseModalNumber(bad) === null);
}

// --- key feeding ---
{
  const { state } = feed(mt.createModalState("grab"), ["x", "5"]);
  check("G X 5 axis+numeric", state.axis === "x" && state.numeric === "5");
  const d = mt.modalDelta(state);
  check("G X 5 delta x only", d.dx === 5 && d.dy === 0 && d.dz === 0);
}
{
  const { state } = feed(mt.createModalState("grab"), ["Shift+x", "4"]);
  check("Shift+X plane yz", state.plane === "x" && state.axis === null);
  const d = mt.modalDelta(state);
  check("plane numeric both axes", d.dx === 0 && d.dy === 4 && d.dz === 4);
}
{
  const { state } = feed(mt.createModalState("grab"), ["x", "x"]);
  check("same axis toggles off", state.axis === null && state.plane === null);
  const again = feed(state, ["Shift+y", "Shift+y"]).state;
  check("same plane toggles off", again.plane === null);
  const swapped = feed(mt.createModalState("grab"), ["x", "Shift+z"]).state;
  check("plane replaces axis", swapped.axis === null && swapped.plane === "z");
}
{
  const { state } = feed(mt.createModalState("grab"), ["-", "2", ".", "5"]);
  check("typed -2.5", state.numeric === "-2.5" && near(mt.modalDelta(state).dx, -2.5));
  const toggled = feed(state, ["-"]).state;
  check("minus toggles sign", toggled.numeric === "2.5");
  const erased = feed(toggled, ["Backspace", "Backspace"]).state;
  check("backspace edits", erased.numeric === "2");
}
{
  const start = feed(mt.createModalState("grab"), ["1", ".", "2"]).state;
  const dup = mt.feedModalKey(start, ".");
  check("second dot invalid, state kept", dup.action === "invalid" && dup.state.numeric === "1.2");
  const letter = mt.feedModalKey(start, "q");
  check("letter invalid unhandled", letter.action === "invalid" && letter.handled === false);
}
{
  const s = mt.createModalState("grab");
  check("enter confirms", mt.feedModalKey(s, "Enter").action === "confirm");
  check("escape cancels", mt.feedModalKey(s, "Escape").action === "cancel");
  const switched = feed(s, ["x", "5", "r"]).state;
  check("mode switch keeps constraint+value",
    switched.mode === "rotate" && switched.axis === "x" && switched.numeric === "5");
}

// --- delta semantics ---
{
  const d = mt.modalDelta(feed(mt.createModalState("grab"), ["7"]).state);
  check("grab numeric no axis = X", d.dx === 7 && d.dy === 0 && d.dz === 0);
  const r = mt.modalDelta(feed(mt.createModalState("rotate"), ["9", "0"]).state);
  check("rotate numeric no axis = rz", r.drz === 90 && r.drx === 0 && r.dry === 0);
  const rx = mt.modalDelta(feed(mt.createModalState("rotate"), ["x", "4", "5"]).state);
  check("rotate X 45 = rx", rx.drx === 45 && rx.drz === 0);
  const s = mt.modalDelta(feed(mt.createModalState("scale"), ["2"]).state);
  check("scale numeric factor all axes", s.scaleX === 2 && s.scaleY === 2 && s.scaleZ === 2);
  const sx = mt.modalDelta(feed(mt.createModalState("scale"), ["x", "3"]).state);
  check("scale X axis only", sx.scaleX === 3 && sx.scaleY === 1 && sx.scaleZ === 1);
  const su = mt.modalDelta(feed(mt.createModalState("scale"), ["x", "3"]).state, { uniformScale: true });
  check("uniform lock spreads axis scale", su.scaleX === 3 && su.scaleY === 3 && su.scaleZ === 3);
  const sp = mt.modalDelta(feed(mt.createModalState("scale"), ["Shift+z", "2"]).state);
  check("scale plane xy", sp.scaleX === 2 && sp.scaleY === 2 && sp.scaleZ === 1);
  const neg = mt.modalDelta(feed(mt.createModalState("scale"), ["-", "2"]).state);
  check("negative scale factor clamped", neg.scaleX === 0.01);
}
{
  // Mouse preview mapping.
  const g = { ...mt.createModalState("grab"), mouseDx: 100, mouseDy: -40 };
  const d = mt.modalDelta(g, { worldPerPixel: 0.05 });
  check("mouse grab dx->x, up->y", near(d.dx, 5) && near(d.dy, 2) && d.dz === 0);
  const gz = mt.modalDelta({ ...g, axis: "z" }, { worldPerPixel: 0.05 });
  check("mouse grab Z uses screen up", gz.dz === 2 && gz.dx === 0);
  const gp = mt.modalDelta({ ...g, plane: "z" }, { worldPerPixel: 0.05 });
  check("mouse grab plane z = xy", near(gp.dx, 5) && near(gp.dy, 2) && gp.dz === 0);
  const r = mt.modalDelta({ ...mt.createModalState("rotate"), mouseDx: 60 });
  check("mouse rotate 0.5deg/px", r.drz === 30);
  const s = mt.modalDelta({ ...mt.createModalState("scale"), mouseDx: 200 });
  check("mouse scale factor", near(s.scaleX, 2));
  const typed = mt.modalDelta({ ...g, numeric: "3" }, { worldPerPixel: 0.05 });
  check("typed value overrides mouse", typed.dx === 3 && typed.dy === 0);
  const intermediate = mt.modalDelta({ ...g, numeric: "-" }, { worldPerPixel: 0.05 });
  check("intermediate numeric falls back to mouse", near(intermediate.dx, 5));
}
{
  const after = mt.applyModalDelta(base, mt.modalDelta(feed(mt.createModalState("grab"), ["y", "5"]).state));
  check("apply grab y", after.y === 25 && after.x === 10 && after.rz === 30);
  const scaled = mt.applyModalDelta(base, mt.modalDelta(feed(mt.createModalState("scale"), ["2"]).state));
  check("apply scale multiplies", scaled.sx === 2 && scaled.sy === 4 && scaled.sz === 2);
  const zero = mt.applyModalDelta(base, mt.modalDelta(mt.createModalState("grab")));
  check("zero delta identity (cancel restore basis)",
    Object.keys(base).every((k) => zero[k] === base[k]));
}
check("indicator text", mt.modalIndicatorText(feed(mt.createModalState("grab"), ["x", "5"]).state)
  .includes("sumbu X") && mt.modalIndicatorText(mt.createModalState("scale")).includes("Scale"));

// --- shortcut registry integration ---
const ids = sc.SHORTCUTS.map((s) => s.id);
for (const id of ["modal-grab", "modal-rotate", "modal-scale", "escape-modal",
  "modal-axis", "modal-numeric", "modal-confirm"]) {
  check(`registry has ${id}`, ids.includes(id));
}
const ready = { modalReady: true };
check("G starts grab when ready", sc.matchShortcut({ key: "g" }, ready) === "modal-grab");
check("G inert without selection context", sc.matchShortcut({ key: "g" }, {}) === null);
check("Ctrl+G still group", sc.matchShortcut({ key: "g", ctrlKey: true }, ready) === "group");
check("R modal rotate wins over gizmo when ready",
  sc.matchShortcut({ key: "r" }, ready) === "modal-rotate");
check("R gizmo scale without selection", sc.matchShortcut({ key: "r" }, {}) === "gizmo-scale");
check("R placement rotate wins over modal",
  sc.matchShortcut({ key: "r" }, { placement: true, modalReady: true }) === "placement-rotate");
check("S starts scale when ready", sc.matchShortcut({ key: "s" }, ready) === "modal-scale");
check("Ctrl+S still save", sc.matchShortcut({ key: "s", ctrlKey: true }, ready) === "save");
const inModal = { modalTransform: true };
check("Esc cancels modal first", sc.matchShortcut({ key: "Escape" }, { ...inModal, boxSelect: true }) === "escape-modal");
check("X axis in modal", sc.matchShortcut({ key: "x" }, inModal) === "modal-axis");
check("digit numeric in modal", sc.matchShortcut({ key: "5" }, inModal) === "modal-numeric");
check("Enter confirms in modal", sc.matchShortcut({ key: "Enter" }, inModal) === "modal-confirm");
check("X is delete-x outside modal (B4), axis inside", sc.matchShortcut({ key: "x" }, {}) === "delete-x");

console.log(`\nmodal-transform tests: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
