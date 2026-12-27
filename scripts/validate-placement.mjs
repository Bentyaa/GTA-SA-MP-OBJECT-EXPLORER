// Phase 9 P9-5 — validasi Placement Tools: click-to-place dari
// library dengan ghost preview mengikuti permukaan/grid, place mode
// berulang, R rotasi 15°, Esc batal, snap x/y, drag library→
// viewport, dan replace model mempertahankan transform (Windows,
// via CDP port 9222, pola Phase 5-9).
//
// Yang dibuktikan run ini di WebView2 nyata:
//   - klik baris library masuk mode letak (banner tampil), ghost
//     template termuat dan mengikuti titik grid terproyeksi;
//   - klik viewport menaruh objek persis di titik ghost, mode tetap
//     aktif (berulang), satu undo per penempatan;
//   - R memutar ghost 15° dan objek berikutnya terpasang rz=15;
//   - klik permukaan objek scene menaruh pivot persis di titik hit
//     permukaan (bukan grid);
//   - snap aktif: x/y ter-snap ke langkah, z permukaan tetap persis;
//   - Esc keluar mode tanpa menambah objek;
//   - drag HTML5 library→viewport menaruh sekali lalu keluar mode;
//   - replace model: entry/modelId berubah, transform/nama/grup
//     tetap, slot material valid dipertahankan dan yang tidak valid
//     dilaporkan dibuang, satu undo mengembalikan, objek terkunci
//     menolak diganti.
// Yang TIDAK dibuktikan: klik mouse fisik Bent (event PointerEvent
// sintetis di sini memakai jalur handler yang sama) dan rasa ghost
// saat orbit manual.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Preferensi snap dipulihkan.
//
// Usage: npm run validate:placement [-- --entry bistrobar.dff]
//        [--replace-entry bar_gatebar01.dff] [--structural-only]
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

const USAGE = `validate-placement.mjs — validasi P9-5 placement tools (CDP)

Usage:
  npm run validate:placement [-- flags]

Flags:
  --entry <name>          Entry DFF yang diletakkan (default bistrobar.dff)
  --replace-entry <name>  Entry tujuan replace model (default bar_gatebar01.dff)
  --structural-only       Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/placement-validation.json + validation/placement.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "replace-entry": { type: "string", default: "bar_gatebar01.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-placement", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry} replace-entry=${flags["replace-entry"]}`);
  console.log(
    "cek: klik library masuk mode letak + ghost, klik grid persis + berulang + " +
      "satu undo, R rotasi 15, permukaan objek persis, snap x/y z persis, Esc " +
      "tanpa tambah, drag library sekali letak, replace model transform tetap " +
      "+ slot dibuang dilaporkan + locked menolak.",
  );
  process.exit(0);
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`timeout ${ms} ms: ${label}`)), ms),
    ),
  ]);
}

/** In-page validation. Returns checks + measurements only. */
function validationExpression(entry, replaceEntry) {
  return `(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const checks = {};
    const notes = [];
    const item = (id) => d.items().find((it) => it.instanceId === id);
    const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;
    const canvas = () => document.querySelector(".studio-canvas-host canvas");
    const pointer = (type, pt) => {
      canvas().dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, button: 0,
        clientX: pt.x, clientY: pt.y, pointerId: 1, pointerType: "mouse",
      }));
    };
    const clickAt = async (pt) => {
      pointer("pointermove", pt);
      await sleep(60);
      pointer("pointerdown", pt);
      pointer("pointerup", pt);
      await sleep(120);
    };
    const key = (k, shiftKey = false) => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true, cancelable: true, key: k, shiftKey,
      }));
    };

    const snapWas = d.state().snap;
    const snapStepWas = d.placementInfo().snapStep;
    d.setSnap(false);
    d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
    await d.cancelPlacement();
    d.clearScene();
    const baseId = await d.addObject(${JSON.stringify(entry)}, { at: [0, 0, 0] });
    await d.loadTemplate(${JSON.stringify(entry)});
    d.select([baseId]);
    d.frame();
    await sleep(500);

    // --- klik baris library masuk mode letak
    const row = document.querySelector("[data-lib-entry]");
    checks.libraryRowRendered = row !== null;
    let placedEntry = ${JSON.stringify(entry)};
    if (row) {
      row.click();
      await sleep(600);
      placedEntry = d.placementInfo().entryName;
      checks.libraryClickStartsPlacement =
        d.placementInfo().active === true && placedEntry === row.dataset.libEntry;
      checks.placementBarVisible = d.placementInfo().barVisible === true;
      await d.cancelPlacement();
    }
    await d.startPlacement(${JSON.stringify(entry)});
    await sleep(400);
    checks.ghostTemplateLoaded = d.placementInfo().studio.ghostLoaded === true;

    // Titik uji dipilih dari probe raycast nyata, bukan asumsi ukuran
    // model: run Windows pertama membuktikan titik tetap [9,9]/[-9,-9]
    // menembus permukaan bistrobar/duplikatnya (hit object, bukan grid),
    // dan permukaan base tertutup duplikat yang terpasang lebih dulu.
    const insideCanvas = (pt) => {
      if (!pt) return false;
      const r = canvas().getBoundingClientRect();
      return pt.x >= r.left + 4 && pt.x <= r.right - 4 &&
        pt.y >= r.top + 4 && pt.y <= r.bottom - 4;
    };
    const probeGta = (target) => {
      const pt = d.clientPointForGta(target);
      if (!insideCanvas(pt)) return null;
      const hit = d.placementPointAt(pt.x, pt.y);
      return hit ? { target, pt, hit } : null;
    };
    const farFromItems = (target, min = 8) => d.items().every(
      (it) => Math.hypot(it.x - target[0], it.y - target[1]) >= min);
    const findGrid = (label) => {
      for (const radius of [13, 16, 20, 25, 32, 42, 55]) {
        for (let k = 0; k < 24; k += 1) {
          const a = (-45 + k * 15) * Math.PI / 180;
          const target = [
            Math.round(radius * Math.cos(a) * 1000) / 1000,
            Math.round(radius * Math.sin(a) * 1000) / 1000, 0];
          if (!farFromItems(target)) continue;
          const p = probeGta(target);
          if (p && p.hit.surface === "grid" &&
              near(p.hit.rawPoint[0], target[0], 0.05) &&
              near(p.hit.rawPoint[1], target[1], 0.05)) {
            notes.push(label + " target=" + JSON.stringify(target) +
              " hit=" + JSON.stringify(p.hit));
            return p;
          }
        }
      }
      notes.push(label + ": tidak ada titik grid bebas di dalam canvas");
      return null;
    };

    // --- permukaan objek dulu, sebelum duplikat menutup base
    let surfProbe = probeGta([0, 0, 0]);
    if (!surfProbe || surfProbe.hit.surface !== "object" ||
        surfProbe.hit.hitId !== baseId) {
      const center = d.clientPointForGta([0, 0, 0]);
      outer: for (let ring = 8; ring <= 200; ring += 8) {
        for (let k = 0; k < 16; k += 1) {
          const a = k * Math.PI / 8;
          const pt = { x: center.x + ring * Math.cos(a),
                       y: center.y + ring * Math.sin(a) };
          if (!insideCanvas(pt)) continue;
          const hit = d.placementPointAt(pt.x, pt.y);
          if (hit?.surface === "object" && hit.hitId === baseId) {
            surfProbe = { target: [0, 0, 0], pt, hit };
            break outer;
          }
        }
      }
    }
    const surfPt = surfProbe?.pt ?? d.clientPointForGta([0, 0, 0]);
    pointer("pointermove", surfPt);
    await sleep(100);
    let info = d.placementInfo();
    checks.ghostOnObjectSurface = info.hit?.surface === "object" &&
      info.hit?.hitId === baseId;
    const surfPoint = info.hit ? [...info.hit.point] : null;
    notes.push("permukaan hit=" + JSON.stringify(info.hit));
    const countBeforeSurf = d.state().objectCount;
    await clickAt(surfPt);
    const onSurface = d.items().at(-1);
    checks.surfacePlacementExact = d.state().objectCount === countBeforeSurf + 1 &&
      surfPoint !== null && onSurface &&
      near(onSurface.x, surfPoint[0], 0.001) &&
      near(onSurface.y, surfPoint[1], 0.001) &&
      near(onSurface.z, surfPoint[2], 0.001);
    notes.push("titik permukaan: " + JSON.stringify(surfPoint));

    // --- ghost mengikuti grid, klik menaruh persis, mode berulang
    const gridProbe = findGrid("grid1");
    const gridPt = gridProbe?.pt ?? d.clientPointForGta([9, -9, 0]);
    const gridTarget = gridProbe?.target ?? [9, -9, 0];
    pointer("pointermove", gridPt);
    await sleep(100);
    info = d.placementInfo();
    checks.ghostOnGrid = info.hit?.surface === "grid" &&
      near(info.hit.point[0], gridTarget[0], 0.05) &&
      near(info.hit.point[1], gridTarget[1], 0.05) &&
      near(info.hit.point[2], 0, 0.001);
    const count0 = d.state().objectCount;
    const ids0 = new Set(d.items().map((it) => it.instanceId));
    await clickAt(gridPt);
    const first = d.items().find((it) => !ids0.has(it.instanceId));
    checks.clickPlacesExact = d.state().objectCount === count0 + 1 && first &&
      near(first.x, gridTarget[0], 0.05) && near(first.y, gridTarget[1], 0.05) &&
      near(first.z, 0, 0.001) && first.rz === 0;
    checks.placeModeRepeats = d.placementInfo().active === true &&
      d.placementInfo().placedCount === 2;
    const gridProbe2 = findGrid("grid2");
    await clickAt(gridProbe2?.pt ?? d.clientPointForGta([-9, 6, 0]));
    checks.secondPlacement = d.state().objectCount === count0 + 2 &&
      d.placementInfo().placedCount === 3;
    d.undo();
    checks.oneUndoPerPlacement = d.state().objectCount === count0 + 1;
    d.redo();
    checks.redoPlacement = d.state().objectCount === count0 + 2;

    // --- R rotasi 15 derajat
    key("r");
    await sleep(60);
    checks.rRotatesGhost15 = d.placementInfo().rotationDeg === 15;
    const gridProbe3 = findGrid("grid3");
    const gridTarget3 = gridProbe3?.target ?? [9, -9, 0];
    await clickAt(gridProbe3?.pt ?? d.clientPointForGta([9, -9, 0]));
    const rotated = d.items().at(-1);
    checks.rotatedPlacementRz15 = rotated && rotated.rz === 15 &&
      near(rotated.x, gridTarget3[0], 0.05) && near(rotated.y, gridTarget3[1], 0.05);
    key("R", true);
    await sleep(60);
    checks.shiftRRotatesBack = d.placementInfo().rotationDeg === 0;

    // --- snap x/y, z permukaan tetap persis
    d.setSnap(true, 2);
    await sleep(60);
    let snapProbe = null;
    snapSearch: for (const radius of [14, 18, 22, 28, 36, 46]) {
      for (let k = 0; k < 24; k += 1) {
        const a = (-45 + k * 15) * Math.PI / 180;
        const target = [
          Math.round((radius * Math.cos(a) + 0.3) * 10) / 10,
          Math.round((radius * Math.sin(a) - 0.7) * 10) / 10, 0];
        if (!farFromItems(target)) continue;
        const p = probeGta(target);
        if (p && p.hit.surface === "grid" &&
            near(p.hit.rawPoint[0], target[0], 0.05) &&
            near(p.hit.rawPoint[1], target[1], 0.05)) {
          snapProbe = p;
          break snapSearch;
        }
      }
    }
    const snapTarget = snapProbe?.target ?? [5.3, -7.7, 0];
    const snapExpected = [Math.round(snapTarget[0] / 2) * 2,
                          Math.round(snapTarget[1] / 2) * 2];
    pointer("pointermove", snapProbe?.pt ?? d.clientPointForGta([5.3, -7.7, 0]));
    await sleep(100);
    info = d.placementInfo();
    notes.push("snap target=" + JSON.stringify(snapTarget) +
      " hit=" + JSON.stringify(info.hit));
    checks.snapGridXY = snapProbe !== null && info.hit !== null &&
      info.hit.surface === "grid" &&
      near(info.hit.point[0], snapExpected[0], 0.001) &&
      near(info.hit.point[1], snapExpected[1], 0.001);
    pointer("pointermove", surfPt);
    await sleep(100);
    info = d.placementInfo();
    checks.snapKeepsSurfaceZ = info.hit?.surface === "object" &&
      near(info.hit.point[2], info.hit.rawPoint[2], 0.001) &&
      info.hit.point[0] % 2 === 0;
    d.setSnap(false);
    await sleep(60);

    // --- Esc batal tanpa menambah
    const countBeforeEsc = d.state().objectCount;
    key("Escape");
    await sleep(150);
    checks.escExitsNoAdd = d.placementInfo().active === false &&
      d.state().objectCount === countBeforeEsc &&
      d.placementInfo().barVisible === false;

    // --- drag library ke viewport: sekali letak lalu keluar
    const dragEntry = {
      entryName: ${JSON.stringify(entry)}, modelId: null,
      modelName: ${JSON.stringify(entry)}.replace(/\\.dff$/i, ""),
      section: null, sizeBytes: 0,
    };
    const dt = new DataTransfer();
    dt.setData("application/x-gtoe-library-entry", JSON.stringify(dragEntry));
    dt.setData("text/plain", dragEntry.entryName);
    // Alur nyata: dragstart memulai placement sebelum dragover/drop.
    // Probe titik grid sesudahnya, agar koordinat drop tidak basi
    // oleh perubahan layout/kamera saat placement dimulai (run
    // Windows: dropped meleset ~0,3 dari target). Rect canvas
    // dicatat sebelum/sesudah sebagai bukti geser layout.
    const rectOf = () => {
      const r = canvas().getBoundingClientRect();
      return [r.left, r.top, r.width, r.height];
    };
    notes.push("drag rect sebelum start=" + JSON.stringify(rectOf()));
    await d.startPlacement(${JSON.stringify(entry)});
    await sleep(300);
    notes.push("drag rect sesudah start=" + JSON.stringify(rectOf()));
    const dropProbe = findGrid("drag");
    // clientX/clientY MouseEvent/DragEvent bertipe integer: koordinat
    // subpiksel probe terpotong saat event dikirim (run Windows:
    // rect tidak bergeser, tetapi dragover/dropped sama-sama meleset
    // ~0,3 unit dari target subpiksel, karena 1 piksel di titik drag
    // yang jauh bernilai ~0,3 unit dunia pada bidang tanah miring).
    // Probe ulang pada piksel bulat yang persis dikirim event, dan
    // target asersi adalah hit raycast piksel itu.
    const dropRawPt = dropProbe?.pt ?? d.clientPointForGta([-9, -9, 0]);
    const dropPt = { x: Math.round(dropRawPt.x), y: Math.round(dropRawPt.y) };
    const dropHit = d.placementPointAt(dropPt.x, dropPt.y);
    const dropTarget = dropHit?.surface === "grid"
      ? dropHit.rawPoint : (dropProbe?.target ?? [-9, -9, 0]);
    notes.push("drag client=" + JSON.stringify(dropPt) +
      " subpiksel=" + JSON.stringify(dropRawPt) +
      " hitPiksel=" + JSON.stringify(dropHit));
    const host = document.querySelector(".studio-canvas-host");
    host.dispatchEvent(new DragEvent("dragover", {
      bubbles: true, cancelable: true, dataTransfer: dt,
      clientX: dropPt.x, clientY: dropPt.y,
    }));
    await sleep(100);
    notes.push("drag dragover hit=" +
      JSON.stringify(d.placementInfo().hit) +
      " rect=" + JSON.stringify(rectOf()));
    host.dispatchEvent(new DragEvent("drop", {
      bubbles: true, cancelable: true, dataTransfer: dt,
      clientX: dropPt.x, clientY: dropPt.y,
    }));
    await sleep(400);
    const dropped = d.items().at(-1);
    notes.push("drag target=" + JSON.stringify(dropTarget) +
      " dropped=" + JSON.stringify(dropped && [dropped.x, dropped.y, dropped.z]));
    checks.dragDropPlacesOnce = dropProbe !== null &&
      dropHit?.surface === "grid" &&
      d.state().objectCount === countBeforeEsc + 1 &&
      dropped && near(dropped.x, dropTarget[0], 0.05) &&
      near(dropped.y, dropTarget[1], 0.05) && near(dropped.z, 0, 0.001);
    checks.dragDropExitsPlacement = d.placementInfo().active === false;

    // --- replace model mempertahankan transform, slot dilaporkan
    const target = d.items().find((it) => it.instanceId === first.instanceId);
    d.select([target.instanceId]);
    d.groupSelected();
    const groupName = item(target.instanceId).groupName;
    d.setMaterials(target.instanceId, [
      { slot: 0, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0xff112233 },
      { slot: 5, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0xff445566 },
    ]);
    const beforeReplace = { ...item(target.instanceId) };
    const result = await d.replaceModel(
      [target.instanceId], ${JSON.stringify(replaceEntry)},
      { modelId: 966, materialCount: 2 });
    const afterReplace = item(target.instanceId);
    checks.replaceChangesModel = result.replaced.length === 1 &&
      afterReplace.entryName === ${JSON.stringify(replaceEntry)} &&
      afterReplace.modelId === 966;
    checks.replaceKeepsTransform =
      afterReplace.x === beforeReplace.x && afterReplace.y === beforeReplace.y &&
      afterReplace.z === beforeReplace.z && afterReplace.rz === beforeReplace.rz &&
      afterReplace.instanceName === beforeReplace.instanceName &&
      afterReplace.groupName === groupName;
    checks.replaceMaterialSlotsReported =
      JSON.stringify(result.droppedSlots) === "[5]" &&
      afterReplace.materials.map((m) => m.slot).join(",") === "0";
    d.undo();
    checks.replaceOneUndo = item(target.instanceId).entryName === beforeReplace.entryName &&
      item(target.instanceId).materials.length === 2;
    d.redo();
    checks.replaceRedo = item(target.instanceId).entryName === ${JSON.stringify(replaceEntry)};

    // --- objek terkunci menolak diganti
    d.setLocked([target.instanceId], true);
    const lockedResult = await d.replaceModel(
      [target.instanceId], ${JSON.stringify(entry)}, { materialCount: 4 });
    checks.replaceLockedRefused = lockedResult.replaced.length === 0 &&
      item(target.instanceId).entryName === ${JSON.stringify(replaceEntry)} &&
      lockedResult.errors.length === 1;
    d.setLocked([target.instanceId], false);

    // --- ghost untuk screenshot akhir
    await d.startPlacement(${JSON.stringify(entry)});
    await sleep(400);
    pointer("pointermove", d.clientPointForGta([4, 4, 0]));
    await sleep(200);
    checks.finalGhostVisible = d.placementInfo().active === true &&
      d.placementInfo().hit !== null;

    if (snapWas) d.setSnap(true, snapStepWas ?? undefined);
    return {
      checks,
      notes,
      measurements: {
        objectCount: d.state().objectCount,
        surfacePoint: surfPoint,
        placedEntry,
      },
    };
  })()`;
}

await runMain("validate-placement", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.placementInfo === "function" &&
        typeof window.__objectExplorerStudio.startPlacement === "function" &&
        typeof window.__objectExplorerStudio.replaceModel === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook placementInfo/startPlacement/replaceModel tidak ada — build aplikasi " +
          "belum memuat P9-5. Build ulang aplikasi dari branch ini lalu ulangi. " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry, flags["replace-entry"])),
      180000,
      "validasi placement",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    const m = result.measurements ?? {};
    console.log(`objek akhir=${m.objectCount} titik permukaan=${JSON.stringify(m.surfacePoint)}`);
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "placement.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      replaceEntry: flags["replace-entry"],
      method:
        "CDP WebView2: klik library mode letak + ghost, klik grid persis berulang " +
        "satu undo, R rotasi 15, permukaan objek persis, snap x/y z persis, Esc " +
        "tanpa tambah, drag library sekali letak, replace model transform tetap " +
        "slot dibuang dilaporkan locked menolak. Scene studio dibersihkan.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(resolve(VALIDATION_DIR, "placement-validation.json"), report);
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
      await cdp.eval(
        `window.__objectExplorerStudio.cancelPlacement().then(() =>
           window.__objectExplorerStudio.clearScene());`,
      );
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
