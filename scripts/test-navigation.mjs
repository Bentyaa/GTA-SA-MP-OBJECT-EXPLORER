// P12-4 navigation math (headless). Gesture behaviour in WebView2 is
// proven by scripts/validate-phase12-navigation.mjs on Windows.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-nav-test-"));
const outfile = join(tmp, "navigation.mjs");
buildSync({
  entryPoints: [resolve(__dirname, "../src/studio/navigation.ts")],
  bundle: true, format: "esm", platform: "browser", target: "es2022",
  outfile, logLevel: "silent",
});
const nav = await import(pathToFileURL(outfile).href);
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
  if (cond) passed += 1;
  else { failed += 1; console.log(`FAIL ${name} ${detail}`); }
};
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// clamp + radius
check("clamp min", nav.clampNavDistance(0) === nav.NAV_MIN_DISTANCE);
check("clamp max", nav.clampNavDistance(1e9) === nav.NAV_MAX_DISTANCE);
check("clamp NaN", nav.clampNavDistance(NaN) === nav.NAV_MIN_DISTANCE);
check("radius sphere", near(nav.boundsRadius([2, 0, 0]), 1));
check("radius floor", nav.boundsRadius([0, 0, 0]) === 0.5);

// fit: narrow viewport needs more distance than wide (aspect honoured)
const wide = nav.fitDistance(10, 50, 2);
const square = nav.fitDistance(10, 50, 1);
const narrow = nav.fitDistance(10, 50, 0.5);
check("fit narrow > square", narrow > square, `${narrow} ${square}`);
check("fit square == wide (vertical limits)", near(square, wide));
check("fit contains sphere", square * Math.sin((25 * Math.PI) / 180) >= 10);
check("fit huge scene clamped to max", nav.fitDistance(1e6, 50, 1) === nav.NAV_MAX_DISTANCE);
check("fit whole-map radius unclamped", nav.fitDistance(4500, 50, 1.6) < nav.NAV_MAX_DISTANCE);

// clip planes
const c1 = nav.clipPlanes(40);
check("clip near scales", near(c1.near, 0.08));
check("clip far covers grid", c1.far >= 40 + nav.NAV_GRID_REACH);
check("clip far not distance*200", nav.clipPlanes(9000).far < 9000 * 200);
check("clip far covers scene radius", nav.clipPlanes(100, 8000).far >= 8100);
check("clip near never eats distance", nav.clipPlanes(0.2).near <= 0.05);
check("clip far > near", nav.clipPlanes(NaN, NaN).far > nav.clipPlanes(NaN, NaN).near);

// ortho transitions round-trip
for (const d of [0.5, 10, 250, 6000]) {
  const h = nav.orthoHeightForDistance(d, 50);
  check(`ortho roundtrip ${d}`, near(nav.distanceForOrthoHeight(h, 50), d, 1e-6));
}
check("effective ortho zoom", nav.effectiveOrthoHeight(40, 2) === 20);
check("effective ortho zoom out", nav.effectiveOrthoHeight(40, 0.5) === 80);

// pan proportional: 10x distance = 10x world/px; ortho uses frustum
const pNear = nav.panWorldPerPixel({ distance: 10, viewportHeightPx: 800 });
const pFar = nav.panWorldPerPixel({ distance: 100, viewportHeightPx: 800 });
check("pan proportional to distance", near(pFar / pNear, 10, 1e-9));
check("pan ortho", near(
  nav.panWorldPerPixel({ distance: 999, viewportHeightPx: 800, orthoHeight: 40 }),
  0.05,
));

// zoom exponential/proportional
check("zoom in factor <1", nav.zoomFactorForWheel(-100) < 1);
check("zoom out factor >1", nav.zoomFactorForWheel(100) > 1);
check("zoom symmetric", near(nav.zoomFactorForWheel(-100) * nav.zoomFactorForWheel(100), 1));

// frame direction preserved, degenerate falls back to iso
check("direction preserved", near(nav.frameDirection([0, 0, 5])[2], 1));
check("direction normalized", near(Math.hypot(...nav.frameDirection([3, 4, 0])), 1));
check("direction fallback iso", nav.frameDirection([0, 0, 0])[1] > 0);
check("direction NaN fallback", nav.frameDirection([NaN, NaN, NaN]).every(Number.isFinite));

console.log(`test-navigation: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
