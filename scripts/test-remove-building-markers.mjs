// RemoveBuilding marker layout tests (P10-5, pure, headless):
// exact radius/centre, visual minimum only below the floor, invalid
// entries skipped without shifting the original entry index.
// InstancedMesh rendering, toggle, and click picking (object wins,
// marker fallback) are Three.js behaviour validated in the real
// WebView2 — not claimed here.
//
// Usage: node scripts/test-remove-building-markers.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-remove-building-markers-test-"));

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

const markers = await bundle(
  "../src/studio/remove-building-markers.ts",
  "remove-building-markers.mjs",
);
const { markerLayout } = markers;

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

// ------------------------------------------------------------ constants
check("colour constant", markers.REMOVE_BUILDING_MARKER_COLOR === 0xff5a26);
check("opacity constant", markers.REMOVE_BUILDING_MARKER_OPACITY === 0.28);
check("min radius constant", markers.REMOVE_BUILDING_MARKER_MIN_RADIUS === 0.1);

// ------------------------------------------------------- exact layout
{
  const empty = markerLayout([]);
  check("empty: no slots, none skipped",
    empty.slots.length === 0 && empty.skipped === 0);

  // Bent's HOUSE_BENT.txt entry shape: radius 0.25 drawn exact.
  const r = markerLayout([
    { modelId: 706, x: 485.078, y: -172.141, z: 32.07, radius: 0.25 },
    { modelId: 1234, x: -2000.5, y: 1500.25, z: -10, radius: 300 },
  ]);
  check("two slots, none skipped", r.slots.length === 2 && r.skipped === 0);
  check("centre exact GTA copy",
    eq(r.slots[0].center, [485.078, -172.141, 32.07]),
    JSON.stringify(r.slots[0]));
  check("radius 0.25 exact scale", r.slots[0].scale === 0.25);
  check("large radius 300 exact scale", r.slots[1].scale === 300);
  check("indices in entry order",
    eq(r.slots.map((s) => s.index), [0, 1]));
}

// ------------------------------------------------------- visual minimum
{
  const r = markerLayout([
    { modelId: 1, x: 0, y: 0, z: 0, radius: 0.05 },
    { modelId: 2, x: 1, y: 0, z: 0, radius: 0.1 },
    { modelId: 3, x: 2, y: 0, z: 0, radius: 0.100001 },
    { modelId: 4, x: 3, y: 0, z: 0, radius: 0.000001 },
  ]);
  check("below floor drawn at minimum 0.1", r.slots[0].scale === 0.1);
  check("at floor exact 0.1", r.slots[1].scale === 0.1);
  check("above floor exact, not floored", r.slots[2].scale === 0.100001);
  check("tiny radius floored, still a slot",
    r.slots[3].scale === 0.1 && r.skipped === 0);
}

// ------------------------------------------------------------- invalid
{
  const valid = { modelId: 706, x: 10, y: 20, z: 30, radius: 5 };
  const r = markerLayout([
    valid,                                                            // 0 ok
    { modelId: 706, x: Number.NaN, y: 0, z: 0, radius: 5 },           // 1
    { modelId: 706, x: 0, y: Number.POSITIVE_INFINITY, z: 0, radius: 5 }, // 2
    { modelId: 706, x: 0, y: 0, z: Number.NEGATIVE_INFINITY, radius: 5 }, // 3
    { modelId: 706, x: 0, y: 0, z: 0, radius: Number.NaN },           // 4
    { modelId: 706, x: 0, y: 0, z: 0, radius: Number.POSITIVE_INFINITY }, // 5
    { modelId: 706, x: 0, y: 0, z: 0, radius: 0 },                    // 6
    { modelId: 706, x: 0, y: 0, z: 0, radius: -5 },                   // 7
    { modelId: 999, x: -1, y: -2, z: -3, radius: 2.5 },               // 8 ok
  ]);
  check("7 invalid skipped, counted", r.skipped === 7, `skipped=${r.skipped}`);
  check("2 valid slots remain", r.slots.length === 2);
  check("skipped entries do not shift index mapping",
    eq(r.slots.map((s) => s.index), [0, 8]),
    JSON.stringify(r.slots.map((s) => s.index)));
  check("surviving slot data exact",
    eq(r.slots[1].center, [-1, -2, -3]) && r.slots[1].scale === 2.5);

  const allBad = markerLayout([
    { modelId: 1, x: Number.NaN, y: 0, z: 0, radius: 1 },
    { modelId: 2, x: 0, y: 0, z: 0, radius: 0 },
  ]);
  check("all invalid: no slots, skipped = entries",
    allBad.slots.length === 0 && allBad.skipped === 2);

  const withNull = markerLayout([null, valid]);
  check("null entry skipped, next index preserved",
    withNull.skipped === 1 && withNull.slots.length === 1 &&
    withNull.slots[0].index === 1);
}

// ---------------------------------------------- purity / modelId scope
{
  const entries = [
    { modelId: 0, x: 1, y: 2, z: 3, radius: 0.05 },
    { modelId: 706, x: 4, y: 5, z: 6, radius: 7 },
  ];
  const before = JSON.stringify(entries);
  const r = markerLayout(entries);
  check("input entries not mutated", JSON.stringify(entries) === before);
  // Marker layout judges only centre/radius; modelId validity is the
  // exporter's job (pawn.ts removeBuildingSkipReason).
  check("modelId not judged by marker layout",
    r.slots.length === 2 && r.skipped === 0 && r.slots[0].scale === 0.1);
  r.slots[0].center[0] = 999;
  check("slot centre is a copy, not the entry",
    entries[0].x === 1);
}

console.log(
  `test-remove-building-markers: ${passed} passed, ${failed} failed`,
);
process.exit(failed === 0 ? 0 : 1);
