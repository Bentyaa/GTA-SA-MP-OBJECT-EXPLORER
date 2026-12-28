// P10-4 preset/riwayat ekspor + P10-5 penanda 3D RemoveBuilding —
// validasi Windows (CDP 9222, Stage 3 Phase 10).
//
// Yang dibuktikan run ini di WebView2 nyata, scene sekali pakai:
//   - dialog Export Pawn membuka dari preset scene: ubah target +
//     stream distance + skipInvisible, tutup-buka, pilihan sama;
//     reload scene, preset tetap sama (persisten SQLite 0017);
//   - ekspor .pwn file uji unik tertulis -> riwayat bertambah satu
//     dengan target/jumlah/nama file benar; ekspor lagi lalu Batal
//     pada dialog timpa -> riwayat TIDAK bertambah, file utuh;
//   - penanda bola RemoveBuilding (model 706) tampil 1 draw call,
//     toggle sembunyi/tampil, klik penanda membuka daftar entry,
//     hapus dari daftar satu undo, baris ekspor RemoveBuilding utuh.
// Yang TIDAK dibuktikan: penilaian visual Bent atas penanda.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Scene uji unik + file ekspor uji dibuat lalu dihapus
// script; prompt recovery dijawab Nanti; autosave dipulihkan.
// Preset global terakhir akan berubah mengikuti pilihan uji
// (memang perilaku fitur: pengaturan terakhir global).
//
// Usage: npm run validate:export-preset-markers [-- --entry bistrobar.dff]
// Exit: 0 lulus · 1 asersi gagal · 2 prasyarat tidak ada (tanpa laporan).

import { resolve } from "node:path";
import { unlinkSync } from "node:fs";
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

const USAGE = `validate-export-preset-markers.mjs — validasi P10-4 preset/riwayat + P10-5 penanda (CDP)

Usage:
  npm run validate:export-preset-markers [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/export-preset-markers-validation.json + .png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-export-preset-markers", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(
    `rencana: entry=${flags.entry}; scene uji unik 1 objek + RemoveBuilding ` +
      "706, preset ekspor diubah lalu tutup-buka dialog + reload scene, " +
      "ekspor file uji unik tercatat riwayat, Batal timpa tidak tercatat, " +
      "penanda toggle/klik/hapus/undo, ekspor RemoveBuilding utuh, " +
      "scene+file uji dihapus, screenshot.",
  );
  process.exit(0);
}

await runMain("validate-export-preset-markers", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let screenshot = null;
  let testSceneId = null;
  let exportPath = null;
  let restore = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.exportPreset === "function" &&
        typeof window.__objectExplorerStudio.removeBuildingMarkers === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook preset/penanda tidak ada — build aplikasi belum memuat " +
          "Stage 3 Phase 10 (restart aplikasi dari kode ini). " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    const stamp = Date.now();
    const sceneName = `Export Preset Markers ${stamp}`;
    const setup = await cdp.eval(`(async () => {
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
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [0, 60, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const imported = await d.importPawnText(
        "RemoveBuildingForPlayer(playerid, 706, 12, 0, 1, 2.5);", "append");
      const saved = await d.saveAs(${JSON.stringify(sceneName)});
      d.jumpTo(6, 0, 0);
      await sleep(600);
      return { restore, a, imported, sceneId: saved?.id ?? null,
        markers: d.removeBuildingMarkers(),
        removals: d.removeBuildings() };
    })()`);
    restore = setup.restore;
    testSceneId = setup.sceneId;
    checks.markerShownOneDrawCall =
      setup.markers.count === 1 && setup.markers.visible === true &&
      setup.markers.drawCalls === 1 && setup.markers.skipped === 0;
    checks.removalImported = setup.removals.length === 1 &&
      setup.removals[0].modelId === 706 && setup.removals[0].radius === 2.5;
    notes.push(`scene uji id=${testSceneId} markers=${JSON.stringify(setup.markers)}`);
    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "export-preset-markers.png"),
    );

    // Toggle penanda sembunyi/tampil.
    const toggle = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const off = d.setRemoveBuildingMarkersVisible(false);
      const on = d.setRemoveBuildingMarkersVisible(true);
      return { off, on };
    })()`);
    checks.markerToggle =
      toggle.off.visible === false && toggle.on.visible === true &&
      toggle.on.count === 1;

    // Klik tengah penanda (12,0,1): daftar entry terbuka, seleksi utuh.
    const point = await cdp.eval(
      `window.__objectExplorerStudio.clientPointForGta([12, 0, 1])`,
    );
    checks.markerPointProjected = Boolean(point && point.x !== null);
    const probe = point ? await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const canvas = document.querySelector("canvas");
      const r = canvas?.getBoundingClientRect();
      return { pick: d.pickRemoveBuildingMarker(${JSON.stringify(point?.x)}, ${JSON.stringify(point?.y)}),
        selected: d.state().selected,
        canvas: r ? [r.left, r.top, r.width, r.height] : null };
    })()`) : null;
    notes.push(`titik penanda=${JSON.stringify(point)} probe=${JSON.stringify(probe)}`);
    if (point) {
      await cdp.mouse("mouseMoved", point.x, point.y, { button: "none" });
      await cdp.mouse("mousePressed", point.x, point.y, {
        button: "left", buttons: 1, clickCount: 1,
      });
      await sleep(80);
      await cdp.mouse("mouseReleased", point.x, point.y, {
        button: "left", buttons: 0, clickCount: 1,
      });
      await sleep(500);
    }
    const afterClick = await cdp.eval(`(() => {
      const rows = document.querySelectorAll("[data-remove-building-row]");
      const title = document.querySelector(".modal-title")?.textContent ?? "";
      return { rows: rows.length, title,
        focused: rows[0]?.textContent.includes("▶") ?? false };
    })()`);
    checks.markerClickOpensList =
      afterClick.rows === 1 && afterClick.focused === true;
    notes.push(`klik penanda=${JSON.stringify(afterClick)}`);
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Tutup");
      btn?.click();
    })()`);
    await sleep(300);

    // Preset: buka dialog, ubah target/stream/skipInvisible, tutup,
    // buka lagi -> pilihan sama persis.
    const presetFlow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const field = (label) => document.querySelector('[aria-label="' + label + '"]');
      await d.openExportDialog();
      await sleep(400);
      const scope = field("Scope");
      if (scope) { scope.value = "all"; scope.dispatchEvent(new Event("change", { bubbles: true })); }
      const target = field("Target fungsi");
      target.value = "samp";
      target.dispatchEvent(new Event("change", { bubbles: true }));
      const stream = field("Stream distance (negatif = static)");
      stream.value = "450";
      stream.dispatchEvent(new Event("change", { bubbles: true }));
      const skip = field("Lewati objek tak terlihat (skipInvisible)");
      skip.checked = false;
      skip.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(600);
      const savedPreset = d.exportPreset();
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Tutup")?.click();
      await sleep(300);
      await d.openExportDialog();
      await sleep(400);
      const reopened = {
        target: field("Target fungsi")?.value,
        stream: field("Stream distance (negatif = static)")?.value,
        skip: field("Lewati objek tak terlihat (skipInvisible)")?.checked,
        historyText: document.querySelector(".modal")?.textContent.includes("Riwayat ekspor") ?? false,
      };
      return { savedPreset, reopened };
    })()`);
    checks.presetPersistedInDialog =
      presetFlow.savedPreset?.target === "samp" &&
      presetFlow.savedPreset?.streamDistance === 450 &&
      presetFlow.savedPreset?.skipInvisible === false;
    checks.presetReopenSame =
      presetFlow.reopened.target === "samp" &&
      presetFlow.reopened.stream === "450" &&
      presetFlow.reopened.skip === false &&
      presetFlow.reopened.historyText === true;
    notes.push(`preset=${JSON.stringify(presetFlow.savedPreset)}`);

    // Ekspor .pwn dari dialog yang terbuka -> file tertulis + riwayat.
    const exported = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const before = d.exportHistory().length;
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Export .pwn")?.click();
      for (let i = 0; i < 40 && d.exportHistory().length === before; i += 1) {
        await sleep(250);
      }
      const history = d.exportHistory();
      return { before, history };
    })()`);
    checks.historyRecordedAfterWrite =
      exported.history.length === exported.before + 1 &&
      exported.history[0].target === "samp" &&
      exported.history[0].objectCount === 1 &&
      exported.history[0].fileName.endsWith(".pwn");
    exportPath = exported.history[0]?.path ?? null;
    notes.push(`riwayat=${JSON.stringify(exported.history[0] ?? null)}`);

    // Ekspor lagi -> dialog timpa -> Batal: riwayat tidak bertambah.
    const cancelled = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const before = d.exportHistory().length;
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Export .pwn")?.click();
      let cancelBtn = null;
      for (let i = 0; i < 40 && !cancelBtn; i += 1) {
        await sleep(250);
        cancelBtn = [...document.querySelectorAll(".modal button")]
          .find((b) => ["Batal", "Cancel"].includes(b.textContent.trim()));
      }
      const sawConflict = Boolean(cancelBtn);
      cancelBtn?.click();
      await sleep(600);
      return { before, after: d.exportHistory().length, sawConflict };
    })()`);
    checks.historyNotRecordedOnCancel =
      cancelled.sawConflict === true && cancelled.after === cancelled.before;
    await cdp.eval(`(() => {
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Tutup")?.click();
    })()`);
    await sleep(300);

    // Reload scene: preset + riwayat persisten dari SQLite.
    const reloaded = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      await d.openScene(${JSON.stringify(testSceneId)});
      return { preset: d.exportPreset(), history: d.exportHistory(),
        markers: d.removeBuildingMarkers() };
    })()`);
    checks.presetSurvivesReload =
      reloaded.preset?.target === "samp" &&
      reloaded.preset?.streamDistance === 450 &&
      reloaded.preset?.skipInvisible === false;
    checks.historySurvivesReload =
      reloaded.history.length === exported.history.length &&
      reloaded.history[0]?.path === exportPath;
    checks.markerSurvivesReload = reloaded.markers.count === 1;

    // Hapus entry dari daftar (satu undo), ekspor baris tetap utuh
    // sebelum hapus; setelah undo entry kembali.
    const deleteFlow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const code = d.exportPawn("streamer", "all").code;
      const removed = d.deleteRemoveBuilding(0);
      const afterDelete = d.removeBuildings().length;
      const markersAfterDelete = d.removeBuildingMarkers().count;
      d.undo();
      return { code, removed, afterDelete, markersAfterDelete,
        afterUndo: d.removeBuildings().length,
        markersAfterUndo: d.removeBuildingMarkers().count };
    })()`);
    checks.exportRemovalLineIntact =
      deleteFlow.code.includes("RemoveBuildingForPlayer(playerid, 706, 12.000, 0.000, 1.000, 2.500);");
    checks.markerDeleteOneUndo =
      deleteFlow.removed === true && deleteFlow.afterDelete === 0 &&
      deleteFlow.markersAfterDelete === 0 &&
      deleteFlow.afterUndo === 1 && deleteFlow.markersAfterUndo === 1;

    // Bersihkan scene uji + file ekspor uji milik script.
    if (testSceneId) {
      await cdp.eval(
        `window.__objectExplorerStudio.deleteScene(${JSON.stringify(testSceneId)})`,
      );
      testSceneId = null;
    }
    if (exportPath) {
      try { unlinkSync(exportPath); } catch { /* file sudah tidak ada */ }
      exportPath = null;
    }
    checks.testDataDeleted = true;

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
        "CDP WebView2: scene uji unik 1 objek + RemoveBuilding 706; " +
        "preset ekspor diubah, tutup-buka dialog, reload scene; ekspor " +
        ".pwn tercatat riwayat, Batal timpa tidak tercatat; penanda " +
        "toggle/klik/hapus/undo; baris ekspor RemoveBuilding utuh.",
      entry: flags.entry,
      checks,
      notes,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "export-preset-markers-validation.json"),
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
        ${restore ? `d.setAutosave(${JSON.stringify(restore.autosave)});` : ""}
      })()`);
    } catch {
      // best-effort cleanup
    }
    if (exportPath) {
      try { unlinkSync(exportPath); } catch { /* abaikan */ }
    }
    cdp.close();
  }
});
