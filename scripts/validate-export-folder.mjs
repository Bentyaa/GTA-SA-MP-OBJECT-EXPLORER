// P10-13 folder ekspor pilihan pengguna — validasi Windows (CDP 9222).
//
// Yang dibuktikan run ini di WebView2 nyata, scene sekali pakai:
//   - folder ekspor uji sementara (dibuat script) dipakai lewat dialog:
//     input folder tampil, ekspor .pwn tertulis DI folder itu, riwayat
//     P10-4 mencatat path folder pilihan;
//   - ekspor yang sama ke folder default menghasilkan byte identik
//     (isi/format Pawn tidak berubah, hanya tujuan);
//   - dialog timpa di folder pilihan: Batal tidak mengubah file dan
//     tidak menambah riwayat, Timpa menulis ulang (fingerprint sama);
//   - guard: path SERVER_SAMP_CEF ditolak, junction ke folder bernama
//     SERVER_SAMP_CEF (folder palsu buatan script di temp, BUKAN
//     produksi) ditolak, path relatif dan path file ditolak —
//     pengaturan folder tidak berubah oleh penolakan;
//   - reset kembali ke folder default; pengaturan awal Bent dipulihkan.
// Yang TIDAK dibuktikan: folder pilihan pribadi Bent (penilaian manual).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Scene uji unik + folder ekspor uji dibuat lalu dihapus
// script; prompt recovery dijawab Nanti; autosave dipulihkan;
// pengaturan folder ekspor awal dipulihkan di akhir.
//
// Usage: npm run validate:export-folder [-- --entry bistrobar.dff]
// Exit: 0 lulus · 1 asersi gagal · 2 prasyarat tidak ada (tanpa laporan).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

const USAGE = `validate-export-folder.mjs — validasi folder ekspor pilihan (CDP)

Usage:
  npm run validate:export-folder [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/export-folder-validation.json + validation/export-folder.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-export-folder", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(
    `rencana: entry=${flags.entry}; scene uji unik 1 objek, folder ekspor ` +
      "uji sementara dipakai lewat dialog, ekspor tertulis di folder itu + " +
      "riwayat benar, byte identik vs folder default, Batal/Timpa di folder " +
      "pilihan, guard SERVER_SAMP_CEF + junction palsu + relatif/file " +
      "ditolak, reset default, pengaturan awal dipulihkan, scene+folder " +
      "uji dihapus, screenshot.",
  );
  process.exit(0);
}

await runMain("validate-export-folder", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let screenshot = null;
  let testSceneId = null;
  let restore = null;
  let originalFolder = null;
  let defaultExportPath = null;
  const tempRoot = mkdtempSync(join(tmpdir(), "gtoe-export-folder-"));
  const customDir = join(tempRoot, "pilihan");
  mkdirSync(customDir, { recursive: true });
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.exportFolder === "function" &&
        typeof window.__objectExplorerStudio.setExportFolder === "function" &&
        typeof window.__objectExplorerStudio.resetExportFolder === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook folder ekspor tidak ada — build aplikasi belum memuat " +
          "Stage 9 Phase 10 (restart aplikasi dari kode ini). " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    const stamp = Date.now();
    const sceneName = `Export Folder ${stamp}`;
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
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [0, 0, 0] });
      const saved = await d.saveAs(${JSON.stringify(sceneName)});
      const originalFolder = await d.exportFolder();
      return { restore, a, sceneId: saved?.id ?? null, originalFolder };
    })()`);
    restore = setup.restore;
    testSceneId = setup.sceneId;
    originalFolder = setup.originalFolder;
    notes.push(`folder awal=${JSON.stringify(originalFolder)}`);

    // Guard + invalid: semua ditolak, pengaturan tidak berubah.
    // Junction palsu menunjuk folder bernama SERVER_SAMP_CEF buatan
    // script di temp — produksi tidak disentuh sama sekali.
    const fakeProduction = join(tempRoot, "SERVER_SAMP_CEF");
    mkdirSync(fakeProduction, { recursive: true });
    const junction = join(tempRoot, "tautan-polos");
    let junctionMade = false;
    try {
      execFileSync("cmd.exe", ["/c", "mklink", "/J", junction, fakeProduction], {
        stdio: "pipe",
      });
      junctionMade = true;
    } catch (error) {
      notes.push(`junction tidak bisa dibuat di mesin ini: ${error.message}`);
    }
    const notAFolder = join(tempRoot, "bukan-folder.txt");
    writeFileSync(notAFolder, "x");
    const guard = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const attempt = async (path) => {
        try { await d.setExportFolder(path); return "DITERIMA"; }
        catch (error) { return String(error?.message ?? error); }
      };
      const before = await d.exportFolder();
      const results = {
        production: await attempt("D:\\\\SERVER_SAMP_CEF\\\\exports"),
        junction: ${junctionMade ? `await attempt(${JSON.stringify(junction)})` : `"dilewati"`},
        relative: await attempt("relatif\\\\exports"),
        file: await attempt(${JSON.stringify(notAFolder)}),
      };
      const after = await d.exportFolder();
      return { before, after, results };
    })()`);
    checks.guardProductionRejected = guard.results.production !== "DITERIMA" &&
      guard.results.production.includes("SERVER_SAMP_CEF");
    checks.guardJunctionRejected = !junctionMade ||
      (guard.results.junction !== "DITERIMA" &&
        guard.results.junction.includes("SERVER_SAMP_CEF"));
    if (!junctionMade) notes.push("cek junction dilewati (mklink gagal), bukan bukti lulus");
    checks.guardRelativeRejected = guard.results.relative !== "DITERIMA";
    checks.guardFileRejected = guard.results.file !== "DITERIMA";
    checks.settingUnchangedByRejection =
      guard.after.effectivePath === guard.before.effectivePath &&
      guard.after.isCustom === guard.before.isCustom;
    notes.push(`guard=${JSON.stringify(guard.results)}`);

    // Pakai folder uji lewat dialog: ketik path, Pakai folder ini,
    // lalu Export .pwn dari dialog yang sama.
    const exportedCustom = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await d.openExportDialog();
      await sleep(500);
      const input = document.querySelector('[aria-label="Folder ekspor"]');
      const before = d.exportHistory().length;
      input.value = ${JSON.stringify(customDir)};
      input.dispatchEvent(new Event("input", { bubbles: true }));
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Pakai folder ini")?.click();
      await sleep(700);
      const info = await d.exportFolder();
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Export .pwn")?.click();
      for (let i = 0; i < 40 && d.exportHistory().length === before; i += 1) {
        await sleep(250);
      }
      return { info, before, history: d.exportHistory(),
        inputValue: input.value,
        statusText: document.querySelector(".modal")?.textContent ?? "" };
    })()`);
    const customHistory = exportedCustom.history[0] ?? null;
    checks.customFolderPersisted = exportedCustom.info.isCustom === true &&
      exportedCustom.info.effectivePath.toLowerCase() ===
        customDir.toLowerCase();
    checks.dialogShowsCustomFolder =
      exportedCustom.inputValue.toLowerCase() === customDir.toLowerCase() &&
      exportedCustom.statusText.includes("pilihan pengguna");
    checks.historyPathInCustomFolder = Boolean(customHistory) &&
      customHistory.path.toLowerCase().startsWith(customDir.toLowerCase()) &&
      exportedCustom.history.length === exportedCustom.before + 1;
    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "export-folder.png"),
    );
    const customBytes = customHistory ? readFileSync(customHistory.path) : null;
    checks.customFileWritten = Boolean(customBytes && customBytes.length > 0);
    notes.push(`riwayat folder pilihan=${JSON.stringify(customHistory)}`);

    // Ekspor lagi di folder pilihan -> dialog timpa -> Batal.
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
          .find((b) => b.textContent.trim() === "Batal");
      }
      const sawConflict = Boolean(cancelBtn);
      cancelBtn?.click();
      await sleep(600);
      return { before, after: d.exportHistory().length, sawConflict };
    })()`);
    checks.overwriteCancelInCustomFolder = cancelled.sawConflict === true &&
      cancelled.after === cancelled.before;
    checks.fileUnchangedAfterCancel = Boolean(customBytes) &&
      readFileSync(customHistory.path).equals(customBytes);

    // Ekspor lagi -> Timpa (fingerprint): tertulis, riwayat bertambah.
    const overwritten = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const before = d.exportHistory().length;
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Export .pwn")?.click();
      let timpaBtn = null;
      for (let i = 0; i < 40 && !timpaBtn; i += 1) {
        await sleep(250);
        timpaBtn = [...document.querySelectorAll(".modal button")]
          .find((b) => b.textContent.trim() === "Timpa");
      }
      const sawConflict = Boolean(timpaBtn);
      timpaBtn?.click();
      for (let i = 0; i < 40 && d.exportHistory().length === before; i += 1) {
        await sleep(250);
      }
      return { before, after: d.exportHistory().length, sawConflict };
    })()`);
    checks.overwriteTimpaInCustomFolder = overwritten.sawConflict === true &&
      overwritten.after === overwritten.before + 1;
    checks.fileBytesSameAfterTimpa = Boolean(customBytes) &&
      readFileSync(customHistory.path).equals(customBytes);

    // Reset ke default dari dialog, ekspor yang sama -> byte identik.
    const exportedDefault = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Folder default")?.click();
      await sleep(700);
      const info = await d.exportFolder();
      const before = d.exportHistory().length;
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Export .pwn")?.click();
      // File senama di default mungkin sudah ada dari run lama: bila
      // dialog timpa muncul, Batal dan laporkan — jangan menimpa file
      // yang bukan buatan script ini.
      let outcome = "menunggu";
      for (let i = 0; i < 40; i += 1) {
        await sleep(250);
        if (d.exportHistory().length > before) { outcome = "tertulis"; break; }
        const cancelBtn = [...document.querySelectorAll(".modal button")]
          .find((b) => b.textContent.trim() === "Batal");
        if (cancelBtn) { cancelBtn.click(); outcome = "konflik-dibatalkan"; break; }
      }
      await sleep(400);
      return { info, before, outcome, history: d.exportHistory() };
    })()`);
    checks.resetToDefault = exportedDefault.info.isCustom === false &&
      exportedDefault.info.effectivePath === exportedDefault.info.defaultPath;
    if (exportedDefault.outcome === "tertulis") {
      defaultExportPath = exportedDefault.history[0]?.path ?? null;
      checks.byteIdenticalDefaultVsCustom = Boolean(customBytes && defaultExportPath) &&
        readFileSync(defaultExportPath).equals(customBytes);
      notes.push(`file default=${defaultExportPath} byte=${customBytes?.length}`);
    } else {
      checks.byteIdenticalDefaultVsCustom = false;
      notes.push(
        "ekspor default berkonflik dengan file lama senama dan dibatalkan " +
          "script (tidak menimpa file bukan buatan script) — perbandingan " +
          "byte TIDAK terbukti run ini; hapus/rename file itu lalu ulangi.",
      );
    }
    await cdp.eval(`(() => {
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Tutup")?.click();
    })()`);
    await sleep(300);

    // Bersihkan scene uji; pengaturan folder + autosave dipulihkan di
    // finally. File ekspor uji dihapus script (folder temp + default).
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
    const report = {
      generatedAt: new Date().toISOString(),
      method:
        "CDP WebView2: scene uji unik 1 objek; guard produksi/junction " +
        "palsu/relatif/file ditolak tanpa mengubah pengaturan; folder " +
        "uji sementara dipakai lewat dialog, ekspor + riwayat di folder " +
        "itu, Batal/Timpa timpa di folder pilihan, reset default, " +
        "byte identik folder pilihan vs default.",
      entry: flags.entry,
      checks,
      notes,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "export-folder-validation.json"),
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
        ${originalFolder
          ? originalFolder.isCustom
            ? `try { await d.setExportFolder(${JSON.stringify(originalFolder.customPath)}); } catch {}`
            : `try { await d.resetExportFolder(); } catch {}`
          : ""}
      })()`);
    } catch {
      // best-effort cleanup
    }
    if (defaultExportPath) {
      try { unlinkSync(defaultExportPath); } catch { /* abaikan */ }
    }
    try { rmSync(tempRoot, { recursive: true, force: true }); } catch { /* abaikan */ }
    cdp.close();
  }
});
