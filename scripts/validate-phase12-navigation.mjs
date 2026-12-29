// P12-4 navigation refinement — validasi Windows (CDP 9222).
// Orbit centre/focus/frame-all objek jauh, clip near/far, transisi
// persp<->ortho mempertahankan tinggi terlihat (termasuk zoom roda di
// ortho), numpad view, tombol mouse Blender tetap.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); recovery
// dijawab Nanti. Exit: 0 lulus · 1 gagal · 2 prasyarat.
import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase12-navigation.mjs — validasi P12-4 navigasi (CDP)
Usage: npm run validate:phase12-navigation [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/phase12-navigation-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);
assertNoForbiddenPathsOrExit("validate-phase12-navigation", {
  "folder validation": VALIDATION_DIR,
});
if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; objek jauh ±2500, frame-all, focus, clip, ortho zoom+balik, numpad 1/3/7/5, tombol mouse, screenshot.`);
  process.exit(0);
}

await runMain("validate-phase12-navigation", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let screenshot = null;
  await gotoStudio(cdp);
  const hasHook = await cdp.eval(
    `Boolean(window.__objectExplorerStudio?.cameraInfo)`,
  );
  if (!hasHook) {
    throw new PrereqError("hook cameraInfo tidak ada — build belum memuat P12-4. Tanpa laporan.");
  }
  console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
  const flow = await cdp.eval(`(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const modalBtn = [...document.querySelectorAll(".modal button")]
      .find((b) => b.textContent.trim() === "Nanti");
    if (modalBtn) { modalBtn.click(); await sleep(200); }
    d.setAutosave(false);
    await d.cancelPlacement();
    d.clearScene();
    const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [-2500, -2500, 10] });
    const b = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [2500, 2500, 10] });
    await d.loadTemplate(${JSON.stringify(flags.entry)});
    const out = { a, b };
    // Frame-all scene selebar peta: target di tengah, jarak besar tapi
    // tidak ter-clamp maxDistance, far menutupi scene+grid.
    out.frameAll = d.frameAll();
    await sleep(300);
    out.afterFrameAll = d.cameraInfo();
    // Focus objek jauh: orbit centre pindah ke objek itu.
    d.select([b]);
    out.focus = d.focusSelected();
    await sleep(300);
    out.afterFocus = d.cameraInfo();
    // Numpad 1/3/7 preset + 5 ortho toggle lewat handler keyboard asli.
    // Registry matches key+code (top-row digits excluded): dispatch
    // both, like a real numpad press. Code-only events never match.
    const key = (k, code) => d.pressKey(k, { code });
    key("1", "Numpad1"); await sleep(200); out.front = d.cameraInfo();
    key("3", "Numpad3"); await sleep(200); out.right = d.cameraInfo();
    key("7", "Numpad7"); await sleep(200); out.top = d.cameraInfo();
    const perspHeight = 2 * out.top.distance * Math.tan((50 * Math.PI) / 360);
    key("5", "Numpad5"); await sleep(200); out.ortho = d.cameraInfo();
    out.perspHeight = perspHeight;
    // Zoom roda di ortho (event wheel asli ke canvas), lalu balik
    // perspektif: tinggi terlihat harus dipertahankan, bukan snap.
    const canvas = document.querySelector(".studio-viewport canvas, canvas");
    out.canvasFound = Boolean(canvas);
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      for (let i = 0; i < 5; i += 1) {
        canvas.dispatchEvent(new WheelEvent("wheel", {
          deltaY: -100, bubbles: true, cancelable: true,
          clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
        }));
        await sleep(80);
      }
    }
    await sleep(300);
    out.orthoZoomed = d.cameraInfo();
    key("5", "Numpad5"); await sleep(300);
    out.backPersp = d.cameraInfo();
    out.backHeight = 2 * out.backPersp.distance * Math.tan((50 * Math.PI) / 360);
    out.viewport = d.viewportInfo ? d.viewportInfo() : (d.circleSelectInfo ? d.circleSelectInfo().viewport : null);
    d.select([]);
    d.frameAll();
    await sleep(300);
    return out;
  })()`);
  notes.push(JSON.stringify(flow));
  const near = (x, y, tol) => Math.abs(x - y) <= tol;
  checks.frameAllOk = flow.frameAll?.ok === true;
  checks.frameAllTargetCenter =
    near(flow.afterFrameAll?.target?.[0] ?? 9e9, 0, 60) &&
    near(flow.afterFrameAll?.target?.[1] ?? 9e9, 0, 60);
  checks.frameAllDistanceUnclamped =
    (flow.afterFrameAll?.distance ?? 0) > 3000 &&
    (flow.afterFrameAll?.distance ?? 9e9) < 20000;
  checks.clipFarCoversScene = (flow.afterFrameAll?.far ?? 0) >= 8000;
  checks.clipNearSane =
    (flow.afterFrameAll?.near ?? 0) > 0 &&
    (flow.afterFrameAll?.near ?? 9e9) < (flow.afterFrameAll?.distance ?? 0) * 0.25 + 1;
  checks.focusFarObject =
    flow.focus?.ok === true &&
    near(flow.afterFocus?.target?.[0] ?? 0, 2500, 60) &&
    near(flow.afterFocus?.target?.[1] ?? 0, 2500, 60);
  checks.numpadPresetsMoveCamera =
    JSON.stringify(flow.front?.camera) !== JSON.stringify(flow.right?.camera) &&
    JSON.stringify(flow.right?.camera) !== JSON.stringify(flow.top?.camera);
  checks.orthoHeightPreserved =
    flow.ortho?.projection === "orthographic" &&
    near(flow.ortho?.orthoFrustumHeight ?? 0, flow.perspHeight, flow.perspHeight * 0.05);
  checks.orthoWheelZoom =
    flow.canvasFound === true &&
    (flow.orthoZoomed?.orthoFrustumHeight ?? 9e9) < (flow.ortho?.orthoFrustumHeight ?? 0);
  checks.backPerspHeightPreserved =
    flow.backPersp?.projection === "perspective" &&
    near(flow.backHeight, flow.orthoZoomed?.orthoFrustumHeight ?? -1,
      (flow.orthoZoomed?.orthoFrustumHeight ?? 1) * 0.08);
  const nav = flow.viewport?.navigation;
  checks.navigationConfig =
    nav?.maxDistance === 20000 && nav?.zoomToCursor === false && nav?.damping === true;
  checks.mouseButtonsBlender =
    flow.viewport?.mouseButtons?.MIDDLE === "rotate" &&
    flow.viewport?.mouseButtons?.RIGHT === "pan" &&
    flow.viewport?.screenSpacePanning === false;
  screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "phase12-navigation.png"));
  await cdp.eval(`window.__objectExplorerStudio.clearScene()`);
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  const report = { checks, notes, flow, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "phase12-navigation-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) { console.log("GAGAL (exit 1)"); process.exitCode = 1; }
  else console.log("LULUS (exit 0)");
});
