// B3 circle select pure criteria tests (headless, esbuild bundle).
// Usage: node scripts/test-circle-select.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-circle-select-test-"));
const outfile = join(tmp, "circle-select.mjs");
buildSync({
  entryPoints: [resolve(__dirname, "../src/studio/circle-select.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile,
  logLevel: "silent",
});
const cs = await import(pathToFileURL(outfile).href);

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
const pivot = (id, x, y, extra = {}) => ({
  id, x, y, locked: false, visible: true, ...extra,
});

const pivots = [
  pivot("a", 100, 100),
  pivot("b", 130, 100),
  pivot("c", 200, 100),
  pivot("locked", 105, 100, { locked: true }),
  pivot("hidden", 102, 100, { visible: false }),
  pivot("behind", null, null),
  pivot("nan", Number.NaN, 100),
];
check("radius 50 kena a+b saja", eq(cs.circleSelectIds(pivots, 100, 100, 50), ["a", "b"]));
check("tepi lingkaran inklusif", eq(cs.circleSelectIds(pivots, 100, 100, 30), ["a", "b"]));
check("radius kecil hanya a", eq(cs.circleSelectIds(pivots, 100, 100, 29), ["a"]));
check("pusat jauh kosong", eq(cs.circleSelectIds(pivots, 900, 900, 60), []));
check("pusat NaN kosong", eq(cs.circleSelectIds(pivots, Number.NaN, 0, 60), []));
check("radius NaN jatuh ke default", cs.clampCircleRadius(Number.NaN) === cs.CIRCLE_RADIUS_DEFAULT);
check("radius clamp bawah", cs.clampCircleRadius(1) === cs.CIRCLE_RADIUS_MIN);
check("radius clamp atas", cs.clampCircleRadius(9999) === cs.CIRCLE_RADIUS_MAX);
check("roda ke atas membesar", cs.circleRadiusFromWheel(60, -100) > 60);
check("roda ke bawah mengecil", cs.circleRadiusFromWheel(60, 100) < 60);
check("roda NaN aman", cs.circleRadiusFromWheel(60, Number.NaN) === 60);
check("add union tanpa duplikat urutan stabil",
  eq(cs.combineCircleSelection(["b", "x"], ["a", "b"], "add"), ["b", "x", "a"]));
check("remove membuang yang kena",
  eq(cs.combineCircleSelection(["a", "b", "x"], ["a", "b"], "remove"), ["x"]));
check("remove kosong tidak mengubah",
  eq(cs.combineCircleSelection(["a"], [], "remove"), ["a"]));
check("add kosong tidak mengubah",
  eq(cs.combineCircleSelection(["a"], [], "add"), ["a"]));
check("pointInCircle diagonal", cs.pointInCircle(103, 104, 100, 100, 5) === true);
check("pointInCircle luar", cs.pointInCircle(104, 104, 100, 100, 5) === false);

// B5: banyak objek + performa scene besar (proyeksi linear).
const many = Array.from({ length: 5000 }, (_, i) =>
  pivot("m" + i, (i % 100) * 10, Math.floor(i / 100) * 10,
    i % 10 === 0 ? { locked: true } : i % 10 === 1 ? { visible: false } : {}));
const t0 = performance.now();
const hitMany = cs.circleSelectIds(many, 500, 250, 120);
const elapsed = performance.now() - t0;
check("5000 pivot: hasil tanpa terkunci/tersembunyi",
  hitMany.length > 100 && hitMany.every((id) => {
    const n = Number(id.slice(1)); return n % 10 !== 0 && n % 10 !== 1;
  }), `hit=${hitMany.length}`);
check("5000 pivot cepat (<50ms headless)", elapsed < 50, `${elapsed.toFixed(2)}ms`);
const removedMany = cs.combineCircleSelection(hitMany, hitMany.slice(0, 50), "remove");
check("remove banyak objek", removedMany.length === hitMany.length - 50);
check("add idempoten sapuan ulang",
  eq(cs.combineCircleSelection(hitMany, hitMany, "add"), hitMany));

console.log(`test-circle-select: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
