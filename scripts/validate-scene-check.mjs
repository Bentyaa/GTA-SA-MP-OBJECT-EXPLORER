// Phase 9 P9-9 — validasi Scene Validation (Windows, via CDP port
// 9222, pola Phase 5-9).
//
// Yang dibuktikan run ini di WebView2 nyata, scene sekali pakai:
//   - cek scene menemukan duplikat persis, koordinat di luar ±3000,
//     objek tak terlihat, objek terkunci, Model ID tidak dikenal
//     (hasil import), dan slot material melebihi material model;
//   - prediksi wouldExport/wouldSkip cocok dengan exporter nyata,
//     untuk skipInvisible aktif maupun mati;
//   - batas MAX_OBJECTS target samp dilaporkan, streamer tidak
//     diberi batas karangan;
//   - dialog Cek Scene ter-render dan klik temuan duplikat menutup
//     dialog lalu memilih kedua objeknya;
//   - dialog Export menampilkan temuan + checkbox skipInvisible,
//     dan tombol Export .pwn tetap aktif (tidak memblokir diam-diam).
// Yang TIDAK dibuktikan: perilaku server untuk model/slot yang
// diperingatkan (memang belum terverifikasi, itu sebabnya peringatan).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai.
//
// Usage: npm run validate:scene-check [-- --entry bistrobar.dff]
//        [--structural-only]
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

const USAGE = `validate-scene-check.mjs — validasi P9-9 scene validation (CDP)

Usage:
  npm run validate:scene-check [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/scene-check-validation.json + validation/scene-check.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-scene-check", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}`);
  console.log(
    "cek: duplikat persis, luar ±3000, tak terlihat, terkunci, model tidak " +
      "dikenal, slot material melebihi model, prediksi cocok exporter " +
      "(skipInvisible on/off), batas MAX_OBJECTS samp vs streamer, dialog " +
      "Cek Scene klik temuan memilih objek, dialog Export menampilkan " +
      "temuan dan tetap boleh ekspor.",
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
function validationExpression(entry) {
  return `(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const checks = {};
    const notes = [];
    const codes = (r) => r.issues.map((i) => i.code);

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
      const add = (at, name) => d.addObject(${JSON.stringify(entry)}, {
        modelId: 966, modelName: "bar_gatebar01", at,
      }).then((id) => { d.rename(id, name); return id; });

      const dupA = await add([1500, -2593, 13.5], "Duplikat A P9-9");
      const dupB = await add([1500, -2593, 13.5], "Duplikat B P9-9");
      const outside = await add([4000, -2593, 13.5], "Luar Batas P9-9");
      const hidden = await add([1510, -2593, 13.5], "Tak Terlihat P9-9");
      d.toggleVisible(hidden);
      const locked = await add([1520, -2593, 13.5], "Terkunci P9-9");
      d.setLocked([locked], true);
      const mat = await add([1530, -2593, 13.5], "Material P9-9");
      const matOk = d.setMaterials(mat, [
        { slot: 5, kind: "texture", modelId: 19379, txdName: "landjump2",
          textureName: "CJ_SKIP", colorARGB: 0xffff0000 },
      ]);
      const imported = await d.importPawnText(
        "CreateDynamicObject(999999, 1540.0, -2593.0, 13.5, 0.0, 0.0, 0.0);",
        "append",
      );
      checks.setup = matOk === true && imported.imported === 1 &&
        imported.unknownModelIds.includes(999999) && d.items().length === 7;

      // --- temuan utama + prediksi cocok exporter
      const overrides = {};
      overrides[mat] = 2;
      const checkOn = d.sceneCheck("all", "streamer", true, overrides);
      const found = codes(checkOn);
      checks.findsDuplicate = found.includes("exact-duplicate") &&
        checkOn.issues.find((i) => i.code === "exact-duplicate")
          .instanceIds.length === 2;
      checks.findsOutside = found.includes("outside-map-boundary");
      checks.findsInvisible = found.includes("invisible-in-scope");
      checks.findsLocked = found.includes("locked-in-scope");
      checks.findsUnknownModel = found.includes("unknown-model");
      checks.findsMaterialBeyond = found.includes("material-slot-beyond-model");
      const exportOn = d.exportPawn("streamer", "all", 3, { skipInvisible: true });
      checks.predictionMatchesExporter =
        checkOn.wouldExport === exportOn.exported &&
        checkOn.wouldSkip === exportOn.skipped;
      notes.push("cek skipInvisible=on: wouldExport=" + checkOn.wouldExport +
        " wouldSkip=" + checkOn.wouldSkip + " codes=" + found.join(","));

      const checkOff = d.sceneCheck("all", "streamer", false, overrides);
      const exportOff = d.exportPawn("streamer", "all", 3, { skipInvisible: false });
      checks.skipInvisibleOffExportsHidden =
        checkOff.wouldExport === checkOn.wouldExport + 1 &&
        checkOff.wouldExport === exportOff.exported &&
        checkOff.issues.find((i) => i.code === "invisible-in-scope")
          .message.includes("ikut terekspor");

      // --- batas jumlah objek target
      d.clearScene();
      await d.addMany(${JSON.stringify(entry)}, 1001, { modelId: 966, spacing: 6 });
      const sampCheck = d.sceneCheck("all", "samp", true);
      const streamerCheck = d.sceneCheck("all", "streamer", true);
      checks.sampLimitReported = codes(sampCheck).includes("target-object-limit") &&
        sampCheck.targetLimit === 1000 && sampCheck.overLimitBy >= 1;
      checks.streamerNoInventedLimit =
        !codes(streamerCheck).includes("target-object-limit") &&
        streamerCheck.targetLimit === null;
      notes.push("batas: samp wouldExport=" + sampCheck.wouldExport +
        " overLimitBy=" + sampCheck.overLimitBy +
        " streamer wouldExport=" + streamerCheck.wouldExport);

      // --- dialog Cek Scene: klik temuan menuju objek
      d.clearScene();
      const a2 = await add([1500, -2593, 13.5], "Dialog Duplikat A");
      const b2 = await add([1500, -2593, 13.5], "Dialog Duplikat B");
      const hidden2 = await add([1510, -2593, 13.5], "Dialog Tak Terlihat");
      d.toggleVisible(hidden2);
      d.select([]);
      d.openSceneCheckDialog();
      await sleep(300);
      const dupRow = document.querySelector('[data-scene-issue="exact-duplicate"]');
      checks.checkDialogRendered = Boolean(dupRow) &&
        Boolean(document.querySelector('[data-scene-issue="invisible-in-scope"]'));
      if (dupRow) dupRow.click();
      await sleep(300);
      const selected = d.state().selected;
      checks.clickIssueSelectsObjects =
        !document.querySelector('[data-scene-issue="exact-duplicate"]') &&
        selected.length === 2 && selected.includes(a2) && selected.includes(b2);
      notes.push("klik temuan: terpilih=" + JSON.stringify(selected));

      // --- dialog Export: temuan tampil, skipInvisible bisa diubah,
      // ekspor tidak diblokir
      d.select([]);
      d.openExportDialog();
      await sleep(300);
      const exportIssue = document.querySelector('[data-scene-issue="exact-duplicate"]');
      const skipBox = document.querySelector(
        'input[aria-label="Lewati objek tak terlihat (skipInvisible)"]');
      const exportBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Export .pwn");
      const preview = document.querySelector(".studio-export-preview");
      const callsBefore = (preview?.textContent.match(/CreateDynamicObject\\(/g) ?? []).length;
      checks.exportDialogShowsIssues = Boolean(exportIssue) && Boolean(skipBox);
      checks.exportNotBlocked = Boolean(exportBtn) && exportBtn.disabled === false;
      if (skipBox) {
        skipBox.click();
        await sleep(200);
      }
      const callsAfter = (preview?.textContent.match(/CreateDynamicObject\\(/g) ?? []).length;
      checks.skipInvisibleToggleChangesExport =
        callsBefore === 2 && callsAfter === 3;
      notes.push("dialog ekspor: panggilan sebelum=" + callsBefore +
        " sesudah skipInvisible mati=" + callsAfter);
      const closeBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Tutup");
      if (closeBtn) closeBtn.click();
      await sleep(200);

      return {
        checks,
        notes,
        measurements: {
          issueCodes: found,
          wouldExport: checkOn.wouldExport,
          wouldSkip: checkOn.wouldSkip,
          sampOverLimitBy: sampCheck.overLimitBy,
          finalObjects: d.items().length,
        },
      };
    } catch (error) {
      return {
        checks,
        notes: [...notes, "error: " + (error?.message ?? String(error))],
        measurements: {},
        error: String(error?.message ?? error),
      };
    }
  })()`;
}

await runMain("validate-scene-check", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.sceneCheck === "function" &&
        typeof window.__objectExplorerStudio.openSceneCheckDialog === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook sceneCheck/openSceneCheckDialog tidak ada — " +
          "build aplikasi belum memuat P9-9. Restart aplikasi dari branch ini " +
          "lalu ulangi. Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry)),
      180000,
      "validasi scene check",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    if (result.error) failures.push(`error=${result.error}`);
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    const m = result.measurements ?? {};
    console.log(
      `codes=${JSON.stringify(m.issueCodes ?? [])} wouldExport=${m.wouldExport} ` +
        `wouldSkip=${m.wouldSkip} sampOverLimitBy=${m.sampOverLimitBy} ` +
        `objekAkhir=${m.finalObjects}`,
    );
    // Reopen the check dialog for the screenshot evidence.
    await cdp.eval(`window.__objectExplorerStudio.openSceneCheckDialog()`);
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "scene-check.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      method:
        "CDP WebView2: temuan duplikat/luar batas/tak terlihat/terkunci/" +
        "model tidak dikenal/slot material, prediksi cocok exporter " +
        "(skipInvisible on/off), batas MAX_OBJECTS samp vs streamer, " +
        "dialog Cek Scene klik temuan memilih objek, dialog Export " +
        "menampilkan temuan dan ekspor tidak diblokir.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "scene-check-validation.json"),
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
