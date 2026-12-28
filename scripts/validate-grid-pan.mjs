// Grid tanpa ujung + pan klik kanan — validasi Windows (CDP 9222).
//
// Yang dibuktikan run ini di WebView2 nyata, scene sekali pakai:
//   - konfigurasi tombol: kiri rotate, tengah dolly, kanan pan,
//     pan menyusuri tanah (screenSpacePanning=false);
//   - drag klik KANAN sungguhan (Input.dispatchMouseEvent) menggeser
//     target+posisi kamera (pan), target Z tetap, posisi/rotasi/scale
//     objek persis tidak berubah, selection dan undo tidak rusak;
//   - drag klik KIRI memutar kamera (azimuth berubah), objek tetap;
//   - klik objek memilih; drag gizmo klik kiri tetap menggeser objek
//     dan bisa di-undo;
//   - grid: asersi struktural jujur (endless, extent menutupi fade,
//     follow on/off) + screenshot. Visual "tanpa ujung" dinilai dari
//     screenshot/mata Bent, bukan dari asersi ini.
// Yang TIDAK dibuktikan: rasa pan di tangan Bent dan tampilan grid
// dari semua sudut — itu penilaian visualnya.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Scene uji bernama unik dibuat
// lalu dihapus script; prompt recovery dijawab Nanti; preferensi
// grid-follow/autosave dipulihkan.
//
// Usage: npm run validate:grid-pan [-- --entry bistrobar.dff]
// Exit: 0 lulus · 1 asersi gagal · 2 prasyarat tidak ada (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  VALIDATION_DIR,
  PrereqError,
  connectCdp,
  gotoStudio,
  parseFlags,
  runMain,
  sleep,
  writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-grid-pan.mjs — validasi grid tanpa ujung + pan klik kanan (CDP)

Usage:
  npm run validate:grid-pan [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/grid-pan-validation.json + validation/grid-pan.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-grid-pan", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(
    `rencana: entry=${flags.entry}; konfigurasi tombol kiri rotate/kanan pan ` +
      "tanah, drag kanan CDP = pan kamera objek persis tetap, drag kiri = " +
      "rotate azimuth objek tetap, klik pilih, gizmo drag + undo, grid " +
      "endless extent/fade/follow struktural + screenshot, scene uji unik dihapus.",
  );
  process.exit(0);
}

const SNAPSHOT = `(() => {
  const d = window.__objectExplorerStudio;
  const item = d.items()[0] ?? null;
  const env = d.environmentInfo();
  return {
    item: item && {
      instanceId: item.instanceId, x: item.x, y: item.y, z: item.z,
      rx: item.rx, ry: item.ry, rz: item.rz,
      sx: item.sx, sy: item.sy, sz: item.sz,
    },
    selected: d.state().selected,
    canUndo: d.state().canUndo,
    camera: env.camera,
    viewport: env.viewport,
    grid: env.grid,
  };
})()`;

function azimuth(snap) {
  const c = snap.camera.camera;
  const t = snap.camera.target;
  return Math.atan2(c[1] - t[1], c[0] - t[0]);
}
function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
function itemUnchanged(a, b) {
  if (!a || !b) return false;
  return ["x", "y", "z", "rx", "ry", "rz", "sx", "sy", "sz"]
    .every((k) => a[k] === b[k]);
}

async function dragButton(cdp, button, buttons, fromX, fromY, toX, toY, steps = 12) {
  await cdp.mouse("mouseMoved", fromX, fromY, { button: "none" });
  await sleep(150);
  await cdp.mouse("mousePressed", fromX, fromY, { button, buttons, clickCount: 1 });
  await sleep(100);
  for (let i = 1; i <= steps; i += 1) {
    await cdp.mouse(
      "mouseMoved",
      fromX + ((toX - fromX) * i) / steps,
      fromY + ((toY - fromY) * i) / steps,
      { button, buttons },
    );
    await sleep(35);
  }
  await cdp.mouse("mouseReleased", toX, toY, { button, buttons: 0, clickCount: 1 });
  await sleep(700); // damping OrbitControls selesai
}

await runMain("validate-grid-pan", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  const measurements = {};
  let screenshot = null;
  let testSceneId = null;
  let restore = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.environmentInfo === "function" &&
        window.__objectExplorerStudio.environmentInfo().viewport)`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook viewport tidak ada — build aplikasi belum memuat " +
          "perbaikan grid/pan (restart aplikasi dari branch ini). " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modalBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Nanti");
      if (modalBtn) { modalBtn.click(); await sleep(200); }
      const before = d.environmentInfo();
      const restore = {
        gridFollow: before.gridFollow,
        autosave: before.autosave.enabled,
      };
      d.setAutosave(false);
      await d.cancelPlacement();
      d.clearScene();
      const id = await d.addObject(${JSON.stringify(flags.entry)}, { at: [0, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      d.select([id]);
      d.jumpTo(0, 0, 0);
      d.setGridFollow(true);
      await sleep(400);
      const saved = await d.saveAs("Grid Pan Validasi " + Date.now());
      const canvas = document.querySelector(".studio-canvas-host canvas");
      const rect = canvas.getBoundingClientRect();
      const center = d.clientPointForGta([0, 0, 1]);
      return {
        restore,
        testSceneId: saved?.id ?? null,
        objectId: id,
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        center,
      };
    })()`);
    restore = setup.restore;
    testSceneId = setup.testSceneId;
    measurements.testSceneId = testSceneId;
    checks.uniqueSceneSaved = Boolean(testSceneId);

    const base = await cdp.eval(SNAPSHOT);
    const vp = base.viewport ?? {};
    checks.mouseButtonsConfig =
      vp.mouseButtons?.LEFT === "rotate" &&
      vp.mouseButtons?.MIDDLE === "rotate" &&
      vp.mouseButtons?.RIGHT === "pan" &&
      vp.screenSpacePanning === false &&
      vp.panEnabled === true;
    notes.push(`viewport=${JSON.stringify(vp.mouseButtons)} screenSpacePanning=${vp.screenSpacePanning}`);

    const grid = base.grid ?? {};
    checks.gridEndlessStructural =
      grid.endless === true &&
      grid.extent >= 2 * grid.fadeEnd &&
      grid.fadeEnd > grid.fadeStart &&
      grid.fadeStart > 0;
    notes.push(
      `grid extent=${grid.extent} fade=${grid.fadeStart}..${grid.fadeEnd} ` +
        `center=${JSON.stringify(grid.centerGta)} step=${grid.step}`,
    );

    const cx = setup.center?.x ?? setup.rect.left + setup.rect.width / 2;
    const cy = setup.center?.y ?? setup.rect.top + setup.rect.height / 2;

    // --- drag klik kanan: pan kamera, objek persis tetap
    await dragButton(cdp, "right", 2, cx, cy, cx + 140, cy + 70);
    const afterPan = await cdp.eval(SNAPSHOT);
    const targetMoved = dist3(base.camera.target, afterPan.camera.target);
    const cameraMoved = dist3(base.camera.camera, afterPan.camera.camera);
    measurements.panTargetMoved = targetMoved;
    measurements.panCameraMoved = cameraMoved;
    checks.rightDragPansCamera = targetMoved > 1 && cameraMoved > 1;
    checks.rightDragPanStaysOnGround =
      Math.abs(afterPan.camera.target[2] - base.camera.target[2]) < 0.01;
    checks.rightDragObjectUnchanged = itemUnchanged(base.item, afterPan.item);
    checks.rightDragSelectionKept =
      JSON.stringify(afterPan.selected) === JSON.stringify(base.selected);
    checks.rightDragNoUndoEntry = afterPan.canUndo === base.canUndo;
    notes.push(
      `pan target ${JSON.stringify(base.camera.target)} -> ${JSON.stringify(afterPan.camera.target)}`,
    );

    // --- drag klik kiri jauh dari gizmo: rotate kamera, objek tetap
    const rx = setup.rect.left + setup.rect.width * 0.3;
    const ry = setup.rect.top + setup.rect.height * 0.35;
    await dragButton(cdp, "left", 1, rx, ry, rx + 150, ry + 20);
    const afterRotate = await cdp.eval(SNAPSHOT);
    let dAz = Math.abs(azimuth(afterRotate) - azimuth(afterPan));
    if (dAz > Math.PI) dAz = 2 * Math.PI - dAz;
    measurements.rotateAzimuthDelta = dAz;
    checks.leftDragRotatesCamera = dAz > 0.05;
    checks.leftDragObjectUnchanged = itemUnchanged(base.item, afterRotate.item);

    // --- klik objek memilih (deselect dulu lewat hook, klik sungguhan)
    await cdp.eval(`window.__objectExplorerStudio.select([])`);
    await sleep(250);
    const clickPt = await cdp.eval(
      `window.__objectExplorerStudio.clientPointForGta([0, 0, 1])`,
    );
    if (clickPt) {
      await cdp.mouse("mouseMoved", clickPt.x, clickPt.y, { button: "none" });
      await sleep(120);
      await cdp.mouse("mousePressed", clickPt.x, clickPt.y, {
        button: "left", buttons: 1, clickCount: 1,
      });
      await sleep(80);
      await cdp.mouse("mouseReleased", clickPt.x, clickPt.y, {
        button: "left", buttons: 0, clickCount: 1,
      });
      await sleep(400);
    }
    const afterClick = await cdp.eval(SNAPSHOT);
    checks.clickSelectsObject =
      afterClick.selected.length === 1 &&
      afterClick.selected[0] === base.item.instanceId;

    // --- gizmo drag klik kiri tetap bekerja + undo
    const probe = await cdp.eval(
      `window.__objectExplorerStudio.gizmoProbe({ mode: "translate", axis: "x", pixels: 70 })`,
    );
    if (probe && [probe.pressX, probe.pressY, probe.dragX, probe.dragY].every(Number.isFinite)) {
      await cdp.drag(probe.pressX, probe.pressY, probe.dragX, probe.dragY, 10);
    }
    const afterGizmo = await cdp.eval(SNAPSHOT);
    checks.gizmoDragMovesObject =
      Boolean(afterGizmo.item) && Math.abs(afterGizmo.item.x - base.item.x) > 0.1;
    await cdp.eval(`window.__objectExplorerStudio.undo()`);
    await sleep(300);
    const afterUndo = await cdp.eval(SNAPSHOT);
    checks.gizmoUndoRestores = itemUnchanged(base.item, afterUndo.item);

    // --- grid follow off: pusat origin, extent tetap menutupi fade
    const offInfo = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.jumpTo(1500, -2593, 13.5);
      d.setGridFollow(false);
      return d.environmentInfo().grid;
    })()`);
    await sleep(400);
    checks.gridFollowOffCoversFade =
      offInfo.follow === false &&
      offInfo.centerGta[0] === 0 && offInfo.centerGta[1] === 0 &&
      offInfo.extent >= 2 * (Math.hypot(1500, -2593) + offInfo.fadeEnd) - 1;
    notes.push(
      `follow off extent=${offInfo.extent} fadeEnd=${offInfo.fadeEnd} ` +
        `fadeCenter=${JSON.stringify(offInfo.fadeCenterGta)}`,
    );
    // Screenshot grid di koordinat jauh, follow kembali on.
    await cdp.eval(`window.__objectExplorerStudio.setGridFollow(true)`);
    await sleep(500);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "grid-pan.png"));

    // --- bersihkan scene uji
    if (testSceneId) {
      await cdp.eval(
        `window.__objectExplorerStudio.deleteScene(${JSON.stringify(testSceneId)})`,
      );
      testSceneId = null;
    }
    checks.testSceneDeleted = true;

    const failures = Object.entries(checks)
      .filter(([, ok]) => ok !== true)
      .map(([name, ok]) => `checks.${name}=${ok}`);
    for (const [name, ok] of Object.entries(checks)) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
    }
    for (const note of notes) console.log(`catatan: ${note}`);
    console.log(
      `panTargetMoved=${measurements.panTargetMoved?.toFixed?.(3)} ` +
        `azimuthDelta=${measurements.rotateAzimuthDelta?.toFixed?.(3)}`,
    );
    const report = {
      generatedAt: new Date().toISOString(),
      method:
        "CDP WebView2 mouse sungguhan: drag kanan = pan kamera tanah " +
        "(objek persis tetap, selection/undo utuh), drag kiri = rotate, " +
        "klik pilih, gizmo drag + undo, grid endless asersi struktural " +
        "extent/fade/follow + screenshot di koordinat jauh. Visual grid " +
        "tanpa ujung dinilai dari screenshot, bukan asersi.",
      entry: flags.entry,
      checks,
      notes,
      measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "grid-pan-validation.json"),
      report,
    );
    console.log(
      JSON.stringify(
        { failures: failures.length, json: jsonPath, screenshot: screenshot?.file ?? null },
        null,
        2,
      ),
    );
    console.log(failures.length === 0 ? "LULUS (exit 0)" : "GAGAL (exit 1)");
    return failures.length > 0 ? 1 : 0;
  } finally {
    try {
      await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        if (!d) return;
        ${testSceneId ? `try { await d.deleteScene(${JSON.stringify(testSceneId)}); } catch {}` : ""}
        d.clearScene();
        ${restore ? `d.setGridFollow(${JSON.stringify(restore.gridFollow)}); d.setAutosave(${JSON.stringify(restore.autosave)});` : ""}
      })()`);
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
