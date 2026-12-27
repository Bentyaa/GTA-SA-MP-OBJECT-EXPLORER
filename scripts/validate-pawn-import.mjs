// Phase 9 P9-8 — validasi Pawn Import (Windows, via CDP port 9222,
// pola Phase 5-9).
//
// Yang dibuktikan run ini di WebView2 nyata, scene sekali pakai:
//   - ekspor streamer scene uji (dengan material tekstur+teks)
//     diimpor kembali: objek, nama, grup, material persis, dan
//     ekspor ulang menghasilkan baris panggilan yang identik;
//   - baris tak dikenal / argumen variabel dilaporkan dilewati
//     dengan nomor baris, bukan ditebak;
//   - Model ID tidak dikenal tetap diimpor berlabel "(tidak dikenal)";
//   - satu import = satu undo (dan redo mengembalikan);
//   - mode ganti isi scene mempertahankan objek terkunci;
//   - dialog Import Pawn ter-render, pratinjau menghitung objek dan
//     baris dilewati, tombol Import benar-benar mengimpor.
// Yang TIDAK dibuktikan: file mapping Bent sendiri (jalankan dialog
// Import Pawn pada file itu; laporan baris dilewati tampil di dialog).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai.
//
// Usage: npm run validate:pawn-import [-- --entry bistrobar.dff]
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

const USAGE = `validate-pawn-import.mjs — validasi P9-8 pawn import (CDP)

Usage:
  npm run validate:pawn-import [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/pawn-import-validation.json + validation/pawn-import.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-pawn-import", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}`);
  console.log(
    "cek: round-trip ekspor streamer -> import -> ekspor identik (material " +
      "tekstur+teks, nama, grup), baris tak dikenal/variabel dilaporkan, " +
      "model tidak dikenal berlabel, satu undo per import, mode ganti " +
      "mempertahankan locked, dialog import ter-render dan mengimpor.",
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
    const callLines = (code) => code.split(/\\r?\\n/).filter((l) =>
      /^(new obj_\\d+ = )?(CreateObject|CreatePlayerObject|CreateDynamicObjectEx?|Set(Player|Dynamic)?ObjectMaterial(Text)?)\\(/.test(l));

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
      const baseId = await d.addObject(${JSON.stringify(entry)}, {
        modelId: 966, modelName: "bar_gatebar01", at: [1500, -2593, 13.5],
      });
      d.transform(baseId, { rz: 90 });
      d.rename(baseId, "Gate Uji P9-8");
      // groupSelection refuses fewer than 2 selected items (P9-4), so
      // the round-trip scene needs a second grouped member; grouping
      // a single object silently left groupName empty and the export
      // honestly wrote "// Group: (tanpa grup)".
      const mateId = await d.addObject(${JSON.stringify(entry)}, {
        modelId: 966, modelName: "bar_gatebar01", at: [1505, -2593, 13.5],
      });
      d.rename(mateId, "Gate Uji P9-8 B");
      d.select([baseId, mateId]);
      d.groupSelected();
      const groupedBefore = d.items().filter((it) => it.groupName === "Group 1").length;
      notes.push("anggota grup sebelum ekspor=" + groupedBefore);
      const materialOk = d.setMaterials(baseId, [
        { slot: 0, kind: "texture", modelId: 19379, txdName: "landjump2",
          textureName: "CJ_SKIP", colorARGB: 0xffff0000 },
        { slot: 1, kind: "text", modelId: -1, txdName: "", textureName: "",
          colorARGB: 0, text: "EVOSTATE P9-8", materialSize: 90,
          fontFace: "Arial", fontSize: 24, bold: true,
          fontColorARGB: 0xffffffff, backColorARGB: 0, textAlignment: 1 },
      ]);
      checks.setupMaterial = materialOk === true;
      await d.loadTemplate(${JSON.stringify(entry)});

      // --- round-trip ekspor -> import -> ekspor
      const exported = d.exportPawn("streamer", "all", 3);
      checks.exportHasMaterial = exported.exported === 2 && groupedBefore === 2 &&
        exported.code.includes("SetDynamicObjectMaterial") &&
        exported.code.includes("SetDynamicObjectMaterialText");
      d.clearScene();
      const imported = await d.importPawnText(exported.code, "append");
      checks.roundTripImported = imported.imported === 2 &&
        imported.materialCalls === 2 && d.items().length === 2;
      const item = d.items().find((it) => it.instanceName === "Gate Uji P9-8") ??
        d.items()[0] ?? { materials: [] };
      checks.roundTripFields = Boolean(item) && item.modelId === 966 &&
        item.groupName === "Group 1" &&
        d.items().every((it) => it.groupName === "Group 1") &&
        Math.abs(item.x - 1500) < 0.001 && Math.abs(item.rz - 90) < 0.001;
      checks.roundTripMaterials = item.materials.length === 2 &&
        item.materials[0].textureName === "CJ_SKIP" &&
        item.materials[1].text === "EVOSTATE P9-8";
      const reExported = d.exportPawn("streamer", "all", 3);
      checks.roundTripCallLinesIdentical =
        JSON.stringify(callLines(exported.code)) ===
        JSON.stringify(callLines(reExported.code));
      notes.push("round-trip entry hasil resolusi=" + item.entryName +
        " grup=" + item.groupName);

      // --- baris tak dikenal, variabel, model tidak dikenal
      const messy = [
        "#include <streamer>",
        "public OnGameModeInit() {",
        "    CreateDynamicObject(966, 1510.0, -2593.0, 13.5, 0.0, 0.0, 0.0);",
        "    CreateDynamicObject(999999, 1520.0, -2593.0, 13.5, 0.0, 0.0, 0.0);",
        "    CreateDynamicObject(966, someX, -2593.0, 13.5, 0.0, 0.0, 0.0);",
        "    SendClientMessageToAll(-1, \\"halo\\");",
        "    return 1;",
        "}",
      ].join("\\n");
      const beforeMessy = d.items().length;
      const messyResult = await d.importPawnText(messy, "append");
      checks.messyImportedKnownAndUnknown = messyResult.imported === 2 &&
        d.items().length === beforeMessy + 2;
      checks.unknownModelLabelled = messyResult.unknownModelIds.includes(999999) &&
        d.items().some((it) => it.modelId === 999999 &&
          it.modelName.includes("tidak dikenal"));
      checks.unknownLinesReported = messyResult.skipped.length >= 4 &&
        messyResult.skipped.every((s) => s.line >= 1 && s.reason);
      checks.variableRejected = messyResult.skipped.some((s) =>
        s.reason.includes("someX") || s.reason.includes("x bukan literal"));
      notes.push("messy skipped=" + JSON.stringify(messyResult.skipped));

      // --- satu undo per import
      d.undo();
      checks.oneUndoPerImport = d.items().length === beforeMessy;
      d.redo();
      checks.redoImport = d.items().length === beforeMessy + 2;

      // --- mode ganti mempertahankan locked
      const lockTarget = d.items()[0];
      d.setLocked([lockTarget.instanceId], true);
      const lockedCount = d.items().filter((it) => it.locked).length;
      const replaced = await d.importPawnText(
        "CreateObject(966, 10.0, 20.0, 3.0, 0.0, 0.0, 45.0);", "replace");
      checks.replaceKeepsLocked = replaced.imported === 1 &&
        replaced.lockedRetained === lockedCount &&
        d.items().length === lockedCount + 1 &&
        d.items().some((it) => it.instanceId === lockTarget.instanceId && it.locked);
      d.undo();
      checks.replaceUndoRestores = d.items().length === beforeMessy + 2;
      d.redo();

      // --- dialog import ter-render + pratinjau + tombol Import
      const beforeDialog = d.items().length;
      d.openImportDialog();
      await sleep(250);
      const area = document.querySelector("[data-pawn-import-text]");
      const confirm = document.querySelector("[data-pawn-import-confirm]");
      checks.dialogRendered = Boolean(area) && Boolean(confirm);
      if (area) {
        area.value = "CreateObject(966, 30.0, 40.0, 3.0, 0.0, 0.0, 0.0);\\n" +
          "FungsiLain(1, 2);";
        area.dispatchEvent(new Event("input", { bubbles: true }));
        await sleep(150);
        const modalText = document.querySelector(".modal")?.textContent ?? "";
        checks.dialogPreviewCounts = modalText.includes("Siap import 1 objek") &&
          modalText.includes("1 baris dilewati");
        checks.dialogConfirmEnabled = confirm.disabled === false;
        // The click handler awaits an index search per Model ID over
        // IPC before adding anything; a fixed 600 ms wait raced that
        // search on Bent's machine and read the scene too early.
        // Poll for the real completion state instead (same assertion,
        // bounded wait), and record how long it actually took.
        const clickAt = Date.now();
        confirm.click();
        while (Date.now() - clickAt < 15000 &&
               !(d.items().length === beforeDialog + 1 &&
                 !document.querySelector("[data-pawn-import-text]"))) {
          await sleep(50);
        }
        notes.push("dialog import selesai dalam " + (Date.now() - clickAt) +
          " ms, objek=" + d.items().length + "/" + (beforeDialog + 1) +
          ", modalTerbuka=" + Boolean(document.querySelector("[data-pawn-import-text]")) +
          ", toast=" + (document.querySelector(".viewer-toast")?.textContent ?? ""));
      }
      checks.dialogImported = d.items().length === beforeDialog + 1 &&
        !document.querySelector("[data-pawn-import-text]");

      return {
        checks,
        notes,
        measurements: {
          roundTripEntry: item.entryName,
          messySkipped: messyResult.skipped.length,
          unknownModelIds: messyResult.unknownModelIds,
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

await runMain("validate-pawn-import", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.importPawnText === "function" &&
        typeof window.__objectExplorerStudio.parsePawnImport === "function" &&
        typeof window.__objectExplorerStudio.openImportDialog === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook importPawnText/parsePawnImport/openImportDialog tidak ada — " +
          "build aplikasi belum memuat P9-8. Restart aplikasi dari branch ini " +
          "lalu ulangi. Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry)),
      180000,
      "validasi pawn import",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    if (result.error) failures.push(`error=${result.error}`);
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    const m = result.measurements ?? {};
    console.log(
      `round-trip entry=${m.roundTripEntry} messySkipped=${m.messySkipped} ` +
        `unknown=${JSON.stringify(m.unknownModelIds ?? [])} objekAkhir=${m.finalObjects}`,
    );
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "pawn-import.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      method:
        "CDP WebView2: round-trip ekspor streamer -> import -> ekspor identik " +
        "(material tekstur+teks, nama, grup), baris tak dikenal/variabel " +
        "dilaporkan, model tidak dikenal berlabel, satu undo per import, " +
        "mode ganti mempertahankan locked, dialog import ter-render dan " +
        "mengimpor. File mapping Bent sendiri tidak dibuktikan di sini.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "pawn-import-validation.json"),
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
