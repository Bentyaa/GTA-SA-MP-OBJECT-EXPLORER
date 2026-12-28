// Grid tanpa ujung + tombol mouse viewport (saran Bent 2026-12-28).
// Headless: aturan murni src/studio/viewport.ts. Perilaku mouse dan
// visual grid di WebView2 nyata dibuktikan scripts/validate-grid-pan.mjs
// di Windows — tidak diklaim di sini.
//
// Usage: node scripts/test-viewport.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-viewport-test-"));
const outfile = join(tmp, "viewport.mjs");
buildSync({
  entryPoints: [resolve(__dirname, "../src/studio/viewport.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile,
  logLevel: "silent",
});
const vp = await import(pathToFileURL(outfile).href);

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log(`FAIL ${name} ${detail}`);
  }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// --- tombol mouse: kanan selalu pan, tidak ada drag objek
const normal = vp.orbitMouseButtons(false);
check("normal kiri rotate", normal.LEFT === "rotate");
check("normal tengah rotate ala Blender (Shift+tengah pan)", normal.MIDDLE === "rotate");
check("normal kanan pan", normal.RIGHT === "pan");
const placing = vp.orbitMouseButtons(true);
check("letak kiri mati", placing.LEFT === "none");
check("letak tengah rotate", placing.MIDDLE === "rotate");
check("letak kanan tetap pan", placing.RIGHT === "pan");
check("pan menyusuri tanah", vp.ORBIT_SCREEN_SPACE_PANNING === false);
const boxing = vp.orbitMouseButtons(false, true);
check("box kiri mati tengah rotate kanan pan",
  boxing.LEFT === "none" && boxing.MIDDLE === "rotate" && boxing.RIGHT === "pan");
const circling = vp.orbitMouseButtons(false, false, false, true);
check("circle kiri mati tengah rotate kanan pan",
  circling.LEFT === "none" && circling.MIDDLE === "rotate" && circling.RIGHT === "pan");
const measuring = vp.orbitMouseButtons(false, false, true);
check("ukur kiri mati tengah rotate kanan pan",
  measuring.LEFT === "none" && measuring.MIDDLE === "rotate" && measuring.RIGHT === "pan");

// --- layout grid: follow on, pusat ter-snap langkah
const a = vp.endlessGridLayout({
  follow: true, target: [10.4, -3.6, 5], cameraDistance: 40, step: 1, gridSize: 100,
});
check("follow pusat snap", a.center[0] === 10 && a.center[1] === -4, JSON.stringify(a.center));
check("fade pusat target persis", a.fadeCenter[0] === 10.4 && a.fadeCenter[1] === -3.6);
check("fadeEnd dari jarak kamera", near(a.fadeEnd, 240), String(a.fadeEnd));
check("fadeStart 55%", near(a.fadeStart, a.fadeEnd * 0.55));
check("extent menutupi fade", a.extent >= 2 * a.fadeEnd);
check("step dihormati", a.step === 1);

// zoom out: fade membesar mengikuti jarak kamera
const far = vp.endlessGridLayout({
  follow: true, target: [0, 0, 0], cameraDistance: 1000, step: 5, gridSize: 100,
});
check("zoom out fade membesar", near(far.fadeEnd, 6000), String(far.fadeEnd));
check("step besar dihormati", far.step === 5);
check("pusat snap langkah 5", far.center[0] === 0 && far.center[1] === 0);

// gridSize preferensi = jangkauan minimum
const sized = vp.endlessGridLayout({
  follow: true, target: [0, 0, 0], cameraDistance: 10, step: 1, gridSize: 500,
});
check("gridSize jangkauan minimum", near(sized.fadeEnd, 1000), String(sized.fadeEnd));

// batas jujur: fadeEnd tidak melebihi maksimum
const capped = vp.endlessGridLayout({
  follow: true, target: [0, 0, 0], cameraDistance: 9000, step: 1, gridSize: 5000,
});
check("fadeEnd dibatasi maksimum", capped.fadeEnd === vp.GRID_FADE_END_MAX);

// follow off: pusat origin, fade tetap target, bidang tetap menutupi
const off = vp.endlessGridLayout({
  follow: false, target: [1500, -2593, 13.5], cameraDistance: 60, step: 2, gridSize: 100,
});
check("follow off pusat origin", off.center[0] === 0 && off.center[1] === 0);
check("follow off fade di target", off.fadeCenter[0] === 1500 && off.fadeCenter[1] === -2593);
const need = 2 * (Math.hypot(1500, -2593) + off.fadeEnd);
check("follow off extent menutupi fade", near(off.extent, need), `${off.extent} vs ${need}`);

// input rusak tidak menghasilkan NaN
const bad = vp.endlessGridLayout({
  follow: true, target: [NaN, Infinity, 0], cameraDistance: NaN, step: 0, gridSize: -5,
});
check("input rusak tetap finite",
  [...bad.center, ...bad.fadeCenter, bad.fadeStart, bad.fadeEnd, bad.extent, bad.step]
    .every(Number.isFinite), JSON.stringify(bad));
check("step minimum 0.1", bad.step === 0.1);

// --- faktor fade
check("fade penuh di dalam", vp.gridFadeFactor(50, 100, 200) === 1);
check("fade hilang di luar", vp.gridFadeFactor(250, 100, 200) === 0);
check("fade tengah smoothstep", near(vp.gridFadeFactor(150, 100, 200), 0.5));
check("fade monoton turun",
  vp.gridFadeFactor(120, 100, 200) > vp.gridFadeFactor(180, 100, 200));
check("fade jarak NaN nol", vp.gridFadeFactor(NaN, 100, 200) === 0);

console.log(`test-viewport: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
