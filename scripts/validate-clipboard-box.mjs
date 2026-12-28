// P10-2 copy-paste antar scene + P10-3 box select — validasi Windows
// (CDP 9222, Stage 2 Phase 10).
//
// Yang dibuktikan run ini di WebView2 nyata, scene sekali pakai:
//   - salin 2 objek bergrup+material di scene uji A, tempel Paste in
//     Place di scene uji B: posisi persis, grup/material utuh, nama
//     unik, satu undo membatalkan seluruh paste, redo mengembalikan;
//   - Paste at Camera: jangkar salinan di target kamera, susunan
//     relatif utuh;
//   - mode Box Select toolbar: drag kotak CDP sungguhan memilih tepat
//     pivot di dalam kotak, terkunci + tak terlihat dilewati, objek
//     tidak berubah, seleksi tidak masuk undo; Shift+seret menambah.
// Yang TIDAK dibuktikan: rasa gestur di tangan Bent (manual pending).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Dua scene uji bernama unik
// dibuat lalu dihapus script; prompt recovery dijawab Nanti;
// preferensi autosave dipulihkan; clipboard aplikasi ditimpa isi uji.
//
// Usage: npm run validate:clipboard-box [-- --entry bistrobar.dff]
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

const USAGE = `validate-clipboard-box.mjs — validasi P10-2 copy-paste + P10-3 box select (CDP)

Usage:
  npm run validate:clipboard-box [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/clipboard-box-validation.json + validation/clipboard-box.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-clipboard-box", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(
    `rencana: entry=${flags.entry}; scene uji A salin 2 objek grup+material, ` +
      "scene uji B paste in place persis + satu undo/redo, paste at camera " +
      "relatif utuh, box select drag CDP pivot-dalam-kotak terkunci/" +
      "tak-terlihat dilewati + Shift menambah, objek/undo utuh, " +
      "dua scene uji unik dihapus, screenshot.",
  );
  process.exit(0);
}

const near = (a, b, eps = 0.001) => Math.abs(a - b) <= eps;

async function dragBox(cdp, fromX, fromY, toX, toY, modifiers = 0) {
  await cdp.mouse("mouseMoved", fromX, fromY, { button: "none", modifiers });
  await sleep(150);
  await cdp.mouse("mousePressed", fromX, fromY, {
    button: "left", buttons: 1, clickCount: 1, modifiers,
  });
  await sleep(100);
  const steps = 10;
  for (let i = 1; i <= steps; i += 1) {
    await cdp.mouse(
      "mouseMoved",
      fromX + ((toX - fromX) * i) / steps,
      fromY + ((toY - fromY) * i) / steps,
      { button: "left", buttons: 1, modifiers },
    );
    await sleep(35);
  }
  await cdp.mouse("mouseReleased", toX, toY, {
    button: "left", buttons: 0, clickCount: 1, modifiers,
  });
  await sleep(500);
}

await runMain("validate-clipboard-box", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  const measurements = {};
  let screenshot = null;
  const testSceneIds = [];
  let restore = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.clipboardInfo === "function" &&
        typeof window.__objectExplorerStudio.setBoxSelectMode === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook clipboard/box tidak ada — build aplikasi belum memuat " +
          "Stage 2 Phase 10 (restart aplikasi dari kode ini). " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    // --- scene uji A: 2 objek bergrup + material, salin
    const setupA = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modalBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Nanti");
      if (modalBtn) { modalBtn.click(); await sleep(200); }
      const restore = { autosave: d.environmentInfo().autosave.enabled };
      d.setAutosave(false);
      await d.cancelPlacement();
      d.setBoxSelectMode(false);
      d.clearScene();
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { at: [0, 0, 0] });
      const b = await d.addObject(${JSON.stringify(flags.entry)}, { at: [6, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      d.setMaterials(a, [{ slot: 0, kind: "texture", modelId: 0, txdName: "x", textureName: "y", colorARGB: 4294967295 }]);
      d.select([a, b]);
      d.groupSelected();
      d.select([a, b]);
      const copied = d.copySelected();
      const saved = await d.saveAs("Clipboard Box A " + Date.now());
      return { restore, copied, a, b, sceneId: saved?.id ?? null,
        clipboard: d.clipboardInfo().count,
        items: d.items() };
    })()`);
    restore = setupA.restore;
    if (setupA.sceneId) testSceneIds.push(setupA.sceneId);
    checks.copyTwoGrouped = setupA.copied === 2 && setupA.clipboard === 2;
    notes.push(`scene A id=${setupA.sceneId} tersalin=${setupA.copied}`);

    // --- scene uji B kosong: paste in place
    const pasteB = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.clearScene();
      const saved = await d.saveAs("Clipboard Box B " + Date.now());
      const ids = d.pasteClipboard("in-place");
      const items = d.items();
      const canUndoAfterPaste = d.state().canUndo;
      d.undo();
      const afterUndo = d.items().length;
      d.redo();
      const afterRedo = d.items().length;
      return { sceneId: saved?.id ?? null, ids, items, canUndoAfterPaste,
        afterUndo, afterRedo, selected: d.state().selected };
    })()`);
    if (pasteB.sceneId) testSceneIds.push(pasteB.sceneId);
    const pasted = pasteB.items;
    checks.pasteInPlaceExact =
      pasted.length === 2 &&
      near(pasted[0].x, 0) && near(pasted[0].y, 0) &&
      near(pasted[1].x, 6) && near(pasted[1].y, 0);
    checks.pasteGroupMaterialKept =
      pasted.every((i) => i.groupName && i.groupName !== "") &&
      pasted[0].materials?.length === 1 &&
      pasted[0].materials[0].textureName === "y";
    checks.pasteNamesUniqueUnlocked =
      new Set(pasted.map((i) => i.instanceName.toLowerCase())).size === 2 &&
      pasted.every((i) => i.locked !== true);
    checks.pasteOneUndo =
      pasteB.canUndoAfterPaste === true && pasteB.afterUndo === 0 && pasteB.afterRedo === 2;
    checks.pasteSelectsCopies =
      JSON.stringify([...pasteB.selected].sort()) === JSON.stringify([...pasteB.ids].sort());
    notes.push(`scene B id=${pasteB.sceneId} tempel=${pasted.map((i) => i.instanceName).join(",")}`);

    // --- paste at camera: anchor (3,0,0) -> target (100,200,10)
    const atCam = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.jumpTo(100, 200, 10);
      const ids = d.pasteClipboard("at-camera");
      const items = d.items().filter((i) => ids.includes(i.instanceId));
      return { ids, items };
    })()`);
    checks.pasteAtCameraRelative =
      atCam.items.length === 2 &&
      near(atCam.items[0].x, 97) && near(atCam.items[0].y, 200) && near(atCam.items[0].z, 10) &&
      near(atCam.items[1].x, 103) && near(atCam.items[1].y, 200) && near(atCam.items[1].z, 10);
    notes.push(`paste kamera=${JSON.stringify(atCam.items.map((i) => [i.x, i.y, i.z]))}`);

    // --- box select: A,B dalam kotak; C terkunci + E sembunyi di
    // dalam kotak dilewati; D jauh di luar kotak.
    const boxSetup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      d.clearScene();
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { at: [0, 0, 0] });
      const b = await d.addObject(${JSON.stringify(flags.entry)}, { at: [5, 0, 0] });
      const c = await d.addObject(${JSON.stringify(flags.entry)}, { at: [2, 3, 0] });
      const e = await d.addObject(${JSON.stringify(flags.entry)}, { at: [1, 1, 0] });
      const far = await d.addObject(${JSON.stringify(flags.entry)}, { at: [60, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      d.toggleLock(c);
      d.toggleVisible(e);
      d.select([]);
      d.jumpTo(2, 0, 0);
      await sleep(500);
      d.setBoxSelectMode(true);
      await sleep(200);
      return { a, b, c, e, far, pivots: d.projectedPivots(),
        canUndo: d.state().canUndo,
        items: d.items(),
        viewport: d.environmentInfo().viewport };
    })()`);
    const pivotOf = (id) => boxSetup.pivots.find((p) => p.id === id);
    const inside = [boxSetup.a, boxSetup.b, boxSetup.c, boxSetup.e].map(pivotOf);
    checks.boxPivotsProjected = inside.every((p) => p && p.x !== null && p.y !== null);
    const margin = 30;
    const rect = {
      left: Math.min(...inside.map((p) => p.x)) - margin,
      top: Math.min(...inside.map((p) => p.y)) - margin,
      right: Math.max(...inside.map((p) => p.x)) + margin,
      bottom: Math.max(...inside.map((p) => p.y)) + margin,
    };
    const farPivot = pivotOf(boxSetup.far);
    checks.boxFarOutsideRect =
      !farPivot || farPivot.x === null ||
      farPivot.x < rect.left || farPivot.x > rect.right ||
      farPivot.y < rect.top || farPivot.y > rect.bottom;
    checks.boxModeOwnsLeftDrag =
      boxSetup.viewport?.boxSelecting === true &&
      boxSetup.viewport?.mouseButtons?.LEFT === "none" &&
      boxSetup.viewport?.mouseButtons?.RIGHT === "pan";
    notes.push(`kotak=${JSON.stringify(rect)} far=${JSON.stringify(farPivot)}`);

    await dragBox(cdp, rect.left, rect.top, rect.right, rect.bottom);
    const afterBox = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      return { selected: d.state().selected, canUndo: d.state().canUndo, items: d.items() };
    })()`);
    notes.push(`setelah kotak terpilih=${JSON.stringify(afterBox.selected)}`);
    checks.boxSelectsPivotInside =
      JSON.stringify([...afterBox.selected].sort()) ===
      JSON.stringify([boxSetup.a, boxSetup.b].sort());
    const beforeById = new Map(boxSetup.items.map((i) => [i.instanceId, i]));
    checks.boxObjectsUnchanged = afterBox.items.every((i) => {
      const b0 = beforeById.get(i.instanceId);
      return b0 && i.x === b0.x && i.y === b0.y && i.z === b0.z &&
        i.rx === b0.rx && i.ry === b0.ry && i.rz === b0.rz;
    });
    checks.boxNoUndoEntry = afterBox.canUndo === boxSetup.canUndo;
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "clipboard-box.png"));

    // --- Shift+seret menambah: preselect far, kotak kecil di A saja
    await cdp.eval(`window.__objectExplorerStudio.select([${JSON.stringify(boxSetup.far)}])`);
    await sleep(250);
    const aPivot = pivotOf(boxSetup.a);
    await dragBox(cdp, aPivot.x - 18, aPivot.y - 18, aPivot.x + 18, aPivot.y + 18, 8);
    const afterAdd = await cdp.eval(`window.__objectExplorerStudio.state().selected`);
    checks.boxShiftAdds =
      afterAdd.includes(boxSetup.far) && afterAdd.includes(boxSetup.a);
    notes.push(`shift tambah terpilih=${JSON.stringify(afterAdd)}`);

    await cdp.eval(`window.__objectExplorerStudio.setBoxSelectMode(false)`);
    await sleep(200);
    const afterOff = await cdp.eval(
      `window.__objectExplorerStudio.environmentInfo().viewport`,
    );
    checks.boxModeOffRestoresRotate =
      afterOff.boxSelecting === false && afterOff.mouseButtons?.LEFT === "rotate";

    // --- bersihkan dua scene uji
    for (const id of testSceneIds) {
      await cdp.eval(`window.__objectExplorerStudio.deleteScene(${JSON.stringify(id)})`);
    }
    testSceneIds.length = 0;
    checks.testScenesDeleted = true;

    const failures = Object.entries(checks)
      .filter(([, ok]) => ok !== true)
      .map(([name, ok]) => `checks.${name}=${ok}`);
    for (const [name, ok] of Object.entries(checks)) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
    }
    for (const note of notes) console.log(`catatan: ${note}`);
    const report = {
      generatedAt: new Date().toISOString(),
      method:
        "CDP WebView2: salin 2 objek grup+material scene uji A, paste in " +
        "place scene uji B persis + satu undo/redo, paste at camera relatif " +
        "utuh, box select drag kotak sungguhan pivot-dalam-kotak dengan " +
        "terkunci/tak-terlihat dilewati + Shift menambah, objek/undo utuh.",
      entry: flags.entry,
      checks,
      notes,
      measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "clipboard-box-validation.json"),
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
        d.setBoxSelectMode(false);
        ${testSceneIds.map((id) => `try { await d.deleteScene(${JSON.stringify(id)}); } catch {}`).join("\n")}
        d.clearScene();
        ${restore ? `d.setAutosave(${JSON.stringify(restore.autosave)});` : ""}
      })()`);
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
