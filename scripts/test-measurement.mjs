// Phase 10 P10-12 regression tests: measurement math/state, orbit
// mouse-button exclusivity, and the Esc shortcut context (pure
// logic). Real WebView2 clicks/raycast/label are validated on
// Windows by scripts/validate-measurement.mjs — not claimed here.
//
// Usage: node scripts/test-measurement.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-measurement-test-"));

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

const m = await bundle("../src/studio/measurement.ts", "measurement.mjs");
const vp = await bundle("../src/studio/viewport.ts", "viewport.mjs");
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
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- exact distance / delta (3-4-12 triangle = 13)
const tri = m.measureBetween([0, 0, 0], [3, 4, 12]);
check("jarak 3-4-12 persis 13", tri.distance === 13);
check("delta bertanda persis", eq(tri.delta, [3, 4, 12]));
check("abs delta persis", eq(tri.absDelta, [3, 4, 12]));
check("horizontal 3-4 persis 5", tri.horizontal === 5);
const rev = m.measureBetween([3, 4, 12], [0, 0, 0]);
check("arah balik delta negatif, jarak sama",
  eq(rev.delta, [-3, -4, -12]) && rev.distance === 13);
const same = m.measureBetween([10, -20, 5], [10, -20, 5]);
check("titik sama jarak 0", same.distance === 0 && eq(same.delta, [0, 0, 0]));
const neg = m.measureBetween([-100.5, 200.25, -3], [100.5, -200.25, 3]);
check("koordinat negatif/pecahan persis",
  eq(neg.delta, [201, -400.5, 6]) &&
  Math.abs(neg.distance - Math.hypot(201, 400.5, 6)) < 1e-6);
check("non-finite ditolak null, bukan NaN",
  m.measureBetween([0, 0, NaN], [1, 1, 1]) === null &&
  m.measureBetween([0, 0, 0], [Infinity, 0, 0]) === null);
check("-0 dinormalisasi", eq(m.measureBetween([-0, -0, -0], [0, 0, 0]).delta, [0, 0, 0]));

// --- label exact
check("label persis",
  m.formatMeasurement(tri) === "Jarak 13.000 · ΔX +3.000 ΔY +4.000 ΔZ +12.000",
  m.formatMeasurement(tri));
check("label delta negatif persis",
  m.formatMeasurement(rev) === "Jarak 13.000 · ΔX -3.000 ΔY -4.000 ΔZ -12.000");

// --- click state A -> B -> fresh A; invalid hit untouched
const hitA = { point: [0, 0, 0], surface: "grid", hitId: null };
const hitB = { point: [3, 4, 12], surface: "object", hitId: "item-1" };
const hitC = { point: [9, 9, 9], surface: "grid", hitId: null };
let state = { ...m.EMPTY_MEASURE_STATE };
check("state awal kosong, belum ada pengukuran",
  state.a === null && state.b === null && m.stateMeasurement(state) === null);
state = m.nextMeasureState(state, hitA);
check("klik 1 = titik A", eq(state.a.point, [0, 0, 0]) && state.b === null);
state = m.nextMeasureState(state, hitB);
check("klik 2 = titik B + pengukuran 13",
  eq(state.b.point, [3, 4, 12]) && m.stateMeasurement(state).distance === 13);
check("hitId permukaan objek dipertahankan", state.b.hitId === "item-1");
state = m.nextMeasureState(state, hitC);
check("klik 3 mulai ukur baru di titik itu",
  eq(state.a.point, [9, 9, 9]) && state.b === null);
const beforeInvalid = state;
state = m.nextMeasureState(state, { point: [NaN, 0, 0], surface: "grid", hitId: null });
check("hit invalid tidak mengubah state",
  eq(state.a.point, beforeInvalid.a.point) && state.b === null);
check("hit grid hitId dipaksa null",
  m.normalizeMeasureHit({ point: [1, 2, 0], surface: "grid", hitId: "x" }).hitId === null);
check("status teks A dan selesai",
  m.formatMeasureState({ a: hitA, b: null }).includes("titik A (0.000, 0.000, 0.000)") &&
  m.formatMeasureState({ a: hitA, b: hitB }).includes("Jarak 13.000") &&
  m.formatMeasureState(m.EMPTY_MEASURE_STATE).includes("klik titik A"));

// --- orbit buttons: measure owns left, pan/zoom stay; normal restored
const measuring = vp.orbitMouseButtons(false, false, true);
check("mode ukur kiri none, tengah rotate, kanan pan",
  measuring.LEFT === "none" && measuring.MIDDLE === "rotate" && measuring.RIGHT === "pan");
check("normal kiri rotate lagi", vp.orbitMouseButtons(false, false, false).LEFT === "rotate");
check("placement/box tetap kiri none",
  vp.orbitMouseButtons(true).LEFT === "none" &&
  vp.orbitMouseButtons(false, true).LEFT === "none");

// --- Esc shortcut context: measure Esc beats clear-selection only in mode
const esc = { key: "Escape" };
check("Esc mode ukur = escape-measure",
  sc.matchShortcut(esc, { measure: true }) === "escape-measure");
check("Esc biasa tetap batalkan seleksi",
  sc.matchShortcut(esc, {}) === "escape-clear-selection");
check("Esc placement/box tidak berubah",
  sc.matchShortcut(esc, { placement: true }) === "escape-placement" &&
  sc.matchShortcut(esc, { boxSelect: true }) === "escape-box-select");
check("registry memuat escape-measure sekali",
  sc.SHORTCUTS.filter((d) => d.id === "escape-measure").length === 1);
check("panel bantuan memuat Esc mode Ukur",
  sc.shortcutGroups().some((g) =>
    g.shortcuts.some((d) => d.id === "escape-measure" && d.label.includes("Ukur"))));

console.log(`test-measurement: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
