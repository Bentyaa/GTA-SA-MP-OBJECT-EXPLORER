// RemoveBuilding — validasi Windows (CDP port 9222, pola Phase 5-9).
//
// Yang dibuktikan run ini di WebView2 nyata, scene sekali pakai:
//   - import bentuk Texture Studio (RemoveBuildingForPlayer + objek
//     streamer + material) membaca entry persis, hanya deklarasi
//     handle yang dilewati;
//   - ekspor empat target memuat baris RemoveBuildingForPlayer di
//     bagian OnPlayerConnect; scope objek terpilih tidak membawanya;
//   - satu import = satu undo (objek + entry), redo mengembalikan;
//   - dialog Import menampilkan entry di pratinjau; dialog
//     RemoveBuilding menampilkan daftar dan Hapus bisa di-undo;
//   - simpan scene unik -> muat ulang: entry persisten (migrasi
//     0016); draft autosave ikut membawanya; scene uji dihapus lagi.
// Yang TIDAK dibuktikan: perilaku in-game native-nya (itu native
// SA-MP per-player standar), file HOUSE_BENT.txt penuh di dialog
// (round-trip parser-nya terbukti headless, lihat laporan).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Scene uji bernama unik dibuat
// lalu dihapus script; prompt recovery dijawab Nanti.
//
// Usage: npm run validate:remove-building [--structural-only]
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

const USAGE = `validate-remove-building.mjs — validasi RemoveBuilding (CDP)

Usage:
  npm run validate:remove-building [-- flags]

Flags:
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/remove-building-validation.json + validation/remove-building.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-remove-building", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(
    "cek: import Texture Studio persis, ekspor 4 target bagian OnPlayerConnect, " +
      "scope terpilih tanpa entry, satu undo import, pratinjau dialog, daftar+Hapus+undo, " +
      "simpan/muat ulang persisten, draft autosave membawa entry, scene uji dihapus.",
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
function validationExpression() {
  return `(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const checks = {};
    const notes = [];
    let testSceneId = null;

    const modalBtn = [...document.querySelectorAll(".modal button")]
      .find((b) => b.textContent.trim() === "Nanti");
    if (modalBtn) {
      modalBtn.click();
      notes.push("prompt recovery yang sudah tampil dijawab Nanti (draft Bent tidak disentuh)");
      await sleep(200);
    }

    try {
      await d.cancelPlacement();
      d.clearScene();

      // --- import bentuk Texture Studio
      const source = [
        "//Remove Buildings",
        "RemoveBuildingForPlayer(playerid, 706, 485.078, -172.141, 32.070, 0.250);",
        "new tmpobjid;",
        "tmpobjid = CreateDynamicObject(18766, 505.173309, -183.751953, 36.835872, 90.0, -100.0, -90.0, -1, -1, -1, 300.00, 300.00);",
        'SetDynamicObjectMaterial(tmpobjid, 0, 10101, "2notherbuildsfe", "Bow_church_grass_alt", 0x00000000);',
      ].join("\\n");
      const imported = await d.importPawnText(source, "append");
      checks.importCounts = imported.imported === 1 &&
        imported.materialCalls === 1 && imported.removeBuildings === 1 &&
        imported.skipped.length === 1 &&
        imported.skipped[0].text.includes("tmpobjid");
      const entry = d.removeBuildings()[0] ?? {};
      checks.removalExact = entry.modelId === 706 &&
        Math.abs(entry.x - 485.078) < 0.0005 &&
        Math.abs(entry.y - -172.141) < 0.0005 &&
        Math.abs(entry.z - 32.07) < 0.0005 &&
        Math.abs(entry.radius - 0.25) < 0.0005;
      notes.push("entry=" + JSON.stringify(entry));

      // --- ekspor empat target + scope terpilih
      const line = "RemoveBuildingForPlayer(playerid, 706, 485.078, -172.141, 32.070, 0.250);";
      checks.exportAllTargets = ["samp", "player", "streamer", "streamer-ex"].every((t) => {
        const res = d.exportPawn(t, "all", 3);
        return res.removeBuildingsExported === 1 &&
          res.code.includes(line) &&
          res.code.includes("Bagian 3: RemoveBuildingForPlayer") &&
          res.code.includes("OnPlayerConnect");
      });
      d.select(d.items().map((it) => it.instanceId));
      const selected = d.exportPawn("streamer", "selected", 3);
      checks.exportSelectedExcludes = selected.removeBuildingsExported === 0 &&
        !selected.code.includes("RemoveBuildingForPlayer(");

      // --- satu undo per import
      d.undo();
      checks.oneUndoImport = d.items().length === 0 && d.removeBuildings().length === 0;
      d.redo();
      checks.redoImport = d.items().length === 1 && d.removeBuildings().length === 1;

      // --- pratinjau dialog import
      d.openImportDialog();
      await sleep(250);
      const area = document.querySelector("[data-pawn-import-text]");
      if (area) {
        area.value = source;
        area.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(150);
      }
      const modalText = document.querySelector(".modal")?.textContent ?? "";
      checks.dialogPreviewShowsRemoval = Boolean(area) &&
        modalText.includes("1 remove building") &&
        modalText.includes("RemoveBuilding baris 2: model 706");
      const cancelBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Batal");
      if (cancelBtn) cancelBtn.click();
      await sleep(150);
      checks.dialogCancelNoChange = d.removeBuildings().length === 1;

      // --- daftar + Hapus + undo
      d.openRemoveBuildingsDialog();
      await sleep(250);
      const row = document.querySelector("[data-remove-building-row='0']");
      const delBtn = document.querySelector("[data-remove-building-delete='0']");
      checks.listRendered = Boolean(row) && Boolean(delBtn) &&
        (row.textContent ?? "").includes("Model 706");
      if (delBtn) delBtn.click();
      await sleep(150);
      checks.listDelete = d.removeBuildings().length === 0;
      const closeBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Tutup");
      if (closeBtn) closeBtn.click();
      await sleep(150);
      d.undo();
      checks.listDeleteUndo = d.removeBuildings().length === 1;

      // --- simpan scene unik -> muat ulang persisten
      const sceneName = "RemoveBuilding Validasi " + Date.now();
      const saved = await d.saveAs(sceneName);
      testSceneId = saved?.id ?? null;
      checks.uniqueSceneSaved = Boolean(testSceneId);
      d.clearScene();
      checks.clearDropsEntry = d.removeBuildings().length === 0;
      if (testSceneId) await d.openScene(testSceneId);
      const reloaded = d.removeBuildings()[0] ?? {};
      checks.saveReloadPersisted = d.removeBuildings().length === 1 &&
        reloaded.modelId === 706 && reloaded.id !== null &&
        Math.abs(reloaded.radius - 0.25) < 0.0005;
      notes.push("scene uji id=" + testSceneId + " entry=" + JSON.stringify(reloaded));

      // --- draft autosave membawa entry
      const summary = await d.autosaveNow(true);
      const draftKey = d.environmentInfo().autosave.draftKey;
      const draft = summary ? await d.loadDraft(draftKey) : null;
      checks.draftCarriesRemoval = Boolean(draft) &&
        (draft.removeBuildings ?? []).length === 1 &&
        draft.removeBuildings[0].modelId === 706;
      if (draft) await d.clearDraft(draftKey);

      // --- bersihkan scene uji, tampilkan daftar untuk screenshot
      if (testSceneId) await d.deleteScene(testSceneId);
      checks.testSceneDeleted = true;
      d.openRemoveBuildingsDialog();
      await sleep(250);

      return {
        checks,
        notes,
        measurements: {
          testSceneId,
          finalObjects: d.items().length,
          finalRemovals: d.removeBuildings().length,
        },
      };
    } catch (error) {
      if (testSceneId) {
        try { await d.deleteScene(testSceneId); } catch { /* best effort */ }
      }
      return {
        checks,
        notes: [...notes, "error: " + (error?.message ?? String(error))],
        measurements: {},
        error: String(error?.message ?? error),
      };
    }
  })()`;
}

await runMain("validate-remove-building", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.removeBuildings === "function" &&
        typeof window.__objectExplorerStudio.deleteRemoveBuilding === "function" &&
        typeof window.__objectExplorerStudio.openRemoveBuildingsDialog === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook removeBuildings tidak ada — build aplikasi belum memuat " +
          "RemoveBuilding (backend Rust berubah, restart aplikasi dari branch ini). " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression()),
      180000,
      "validasi remove building",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    if (result.error) failures.push(`error=${result.error}`);
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    const m = result.measurements ?? {};
    console.log(
      `sceneUji=${m.testSceneId} objekAkhir=${m.finalObjects} removalsAkhir=${m.finalRemovals}`,
    );
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "remove-building.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      method:
        "CDP WebView2: import bentuk Texture Studio, ekspor 4 target bagian " +
        "OnPlayerConnect, scope terpilih tanpa entry, satu undo import, " +
        "pratinjau dialog, daftar+Hapus+undo, simpan/muat ulang persisten " +
        "(migrasi 0016), draft autosave, scene uji dihapus. Perilaku in-game " +
        "native tidak dibuktikan di sini.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "remove-building-validation.json"),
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
      await cdp.eval(`(() => {
        const d = window.__objectExplorerStudio;
        if (d) d.clearScene();
      })()`);
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
