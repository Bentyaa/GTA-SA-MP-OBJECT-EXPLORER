// Phase 9 P9-6 — validasi Mapping Environment: bookmark kamera per
// scene, jump-to-coordinate, grid mengikuti target kamera, autosave
// draft + recovery (Windows, via CDP port 9222, pola Phase 5-9).
//
// Yang dibuktikan run ini di WebView2 nyata, di scene uji unik yang
// dibuat lalu dihapus script (data Bent tidak disentuh; draft uji
// ikut terhapus, preferensi grid/autosave dipulihkan):
//   - jump-to-coordinate memindahkan target kamera persis, sudut
//     pandang (offset kamera) dipertahankan; koordinat invalid ditolak;
//   - grid follow: pusat grid ter-snap ke langkah di sekitar target
//     jauh dari origin, mati = kembali ke origin;
//   - bookmark tersimpan di database (id terisi), kamera kembali
//     persis, bertahan setelah scene dibuka ulang, nama duplikat
//     diberi nomor, hapus bookmark bekerja;
//   - autosave draft terpisah: objek berubah -> draft tertulis,
//     scene tersimpan manual tetap versi lama, recovery memulihkan
//     draft sebagai perubahan belum tersimpan, simpan manual
//     menghapus draft.
// Yang TIDAK dibuktikan: tutup paksa aplikasi oleh Bent (crash nyata)
// dan prompt recovery saat startup — jalur recovery yang sama
// dibuktikan lewat recoverDraft di sini; prompt startup perlu uji
// manual Bent (lihat PHASE_9_P9_6_REPORT.md).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai.
//
// Usage: npm run validate:environment [-- --entry bistrobar.dff]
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

const USAGE = `validate-environment.mjs — validasi P9-6 environment (CDP)

Usage:
  npm run validate:environment [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Scene uji unik + draft-nya dibuat lalu dihapus script.
Hasil: validation/environment-validation.json + validation/environment.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-environment", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}`);
  console.log(
    "cek: jump persis + offset tetap + invalid ditolak, grid follow ter-snap " +
      "dan kembali origin, bookmark persisten + reload + nama unik + hapus, " +
      "draft autosave terpisah dari simpan manual + recovery + simpan manual " +
      "menghapus draft. Scene uji unik dihapus, preferensi dipulihkan.",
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
    const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;
    const vecNear = (a, b, eps = 0.01) =>
      Array.isArray(a) && a.length === 3 &&
      near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps);

    // Prompt recovery milik Bent tidak boleh dibuang script: pilih
    // "Nanti" bila sedang tampil, catat di notes.
    const modalBtn = [...document.querySelectorAll(".modal button")]
      .find((b) => b.textContent.trim() === "Nanti");
    if (modalBtn) {
      modalBtn.click();
      notes.push("prompt recovery yang sudah tampil dijawab Nanti (draft Bent tidak disentuh)");
      await sleep(200);
    }

    const prefsWas = {
      grid: { ...d.state().grid },
      autosave: d.environmentInfo().autosave.enabled,
    };
    const sceneName = "P9-6 Validasi " + Date.now();
    let sceneId = null;
    try {
      await d.cancelPlacement();
      d.clearScene();
      const objId = await d.addObject(${JSON.stringify(entry)}, { at: [0, 0, 0] });
      await d.loadTemplate(${JSON.stringify(entry)});
      const saved = await d.saveAs(sceneName);
      sceneId = saved?.id ?? d.state().sceneId;
      checks.uniqueSceneSaved = sceneId !== null && d.state().dirty === false;
      notes.push("scene uji id=" + sceneId + " nama=" + sceneName);

      // --- jump-to-coordinate persis, offset kamera dipertahankan
      const before = d.environmentInfo().camera;
      const offsetBefore = Math.hypot(
        before.camera[0] - before.target[0],
        before.camera[1] - before.target[1],
        before.camera[2] - before.target[2]);
      const jumped = d.jumpTo(1500, -2593, 13.5);
      const offsetAfter = Math.hypot(
        jumped.camera.camera[0] - jumped.camera.target[0],
        jumped.camera.camera[1] - jumped.camera.target[1],
        jumped.camera.camera[2] - jumped.camera.target[2]);
      checks.jumpTargetExact = jumped.ok === true &&
        vecNear(jumped.camera.target, [1500, -2593, 13.5], 0.001);
      checks.jumpKeepsOffset = near(offsetBefore, offsetAfter, 0.01);
      const badText = d.jumpToText("ke dermaga");
      const badRange = d.jumpTo(99999, 0, 0);
      checks.jumpInvalidRefused = badText.ok === false && badRange.ok === false &&
        vecNear(d.environmentInfo().camera.target, [1500, -2593, 13.5], 0.001);
      const pasted = d.jumpToText("100, 200, 10");
      checks.jumpPastedText = pasted.ok === true &&
        vecNear(pasted.camera.target, [100, 200, 10], 0.001);

      // --- grid follow ter-snap ke langkah, mati kembali ke origin
      d.grid(true, 100, 5);
      d.setGridFollow(true);
      d.jumpTo(1502, -2593, 13.5);
      await sleep(120);
      let grid = d.environmentInfo().grid;
      checks.gridFollowSnapped = grid.follow === true &&
        grid.centerGta[0] === 1500 && grid.centerGta[1] === -2595;
      notes.push("grid follow centre=" + JSON.stringify(grid.centerGta));
      d.setGridFollow(false);
      await sleep(60);
      grid = d.environmentInfo().grid;
      checks.gridFollowOffOrigin = grid.follow === false &&
        grid.centerGta[0] === 0 && grid.centerGta[1] === 0;
      d.setGridFollow(true);

      // --- bookmark persisten, kamera kembali persis
      // Nama unik per run: bookmark sisa run sebelumnya bisa masih
      // di memori (clearScene debug tidak membersihkannya dan Save
      // As membawanya), jadi nama tetap membuat penomoran duplikat
      // bergantung sisa itu. Nama unik membuat script idempoten.
      const bookmarkName = "Area Uji " + Date.now();
      const dupName = bookmarkName + " 2";
      notes.push("nama bookmark uji=" + bookmarkName);
      d.jumpTo(100, 200, 10);
      await sleep(60);
      const bookmark = await d.addBookmark(bookmarkName);
      checks.bookmarkPersisted = bookmark !== null &&
        bookmark.name === bookmarkName &&
        bookmark.id !== null && bookmark.id !== undefined &&
        vecNear(bookmark.target, [100, 200, 10], 0.001);
      d.jumpTo(0, 0, 0);
      const went = d.goBookmark(bookmarkName);
      checks.bookmarkRestoresCamera = went.ok === true &&
        vecNear(went.camera.camera, bookmark.camera, 0.001) &&
        vecNear(went.camera.target, bookmark.target, 0.001);

      // Nama duplikat diberi nomor, lalu dihapus lagi.
      const dup = await d.addBookmark(bookmarkName);
      notes.push("bookmark duplikat=" + JSON.stringify(dup));
      checks.bookmarkDuplicateNumbered = dup !== null && dup.name === dupName;
      checks.bookmarkDelete = (await d.deleteBookmark(dupName)) === true &&
        !d.environmentInfo().bookmarks.some((b) => b.name === dupName);

      // Bookmark bertahan setelah scene dibuka ulang dari database.
      // Id ditangkap ulang tepat sebelum reload: save_bookmarks
      // mengganti seluruh baris (DELETE+INSERT), jadi id berubah
      // setiap tambah/hapus bookmark dan id awal sudah basi.
      const beforeReload = d.environmentInfo().bookmarks
        .find((b) => b.name === bookmarkName);
      notes.push("bookmark sebelum reload=" + JSON.stringify(beforeReload));
      await d.openScene(sceneId);
      await sleep(300);
      const reloaded = d.environmentInfo().bookmarks
        .find((b) => b.name === bookmarkName);
      notes.push("bookmark sesudah reload=" + JSON.stringify(reloaded));
      checks.bookmarkSurvivesReload = Boolean(beforeReload) &&
        Boolean(reloaded) &&
        reloaded.id === beforeReload.id &&
        vecNear(reloaded.camera, beforeReload.camera, 0.001) &&
        vecNear(reloaded.target, [100, 200, 10], 0.001);

      // --- autosave draft terpisah dari simpan manual
      d.setAutosave(true);
      const item = d.items()[0];
      d.transform(item.instanceId, { x: 42 });
      checks.editDirty = d.state().dirty === true;
      const draftSummary = await d.autosaveNow(true);
      const draftKey = "scene:" + sceneId;
      checks.draftWritten = draftSummary !== null &&
        draftSummary.draftKey === draftKey && draftSummary.objectCount === 1;
      const listed = await d.draftList();
      checks.draftListed = listed.some((dr) => dr.draftKey === draftKey);
      const draft = await d.loadDraft(draftKey);
      checks.draftHasEdit = draft !== null && draft.objects[0].x === 42;

      // Scene tersimpan manual masih versi lama (x=0).
      d.clearScene();
      await d.openScene(sceneId);
      await sleep(300);
      checks.manualSaveUntouched = d.items().length === 1 &&
        d.items()[0].x === 0 && d.state().dirty === false;

      // Recovery memulihkan draft sebagai perubahan belum tersimpan.
      const recovered = await d.recoverDraft(draftKey);
      checks.recoveryRestoresDraft = recovered === true &&
        d.items().length === 1 && d.items()[0].x === 42 &&
        d.state().dirty === true;

      // Simpan manual menghapus draft.
      await d.save();
      const afterSave = await d.draftList();
      checks.manualSaveClearsDraft = d.state().dirty === false &&
        !afterSave.some((dr) => dr.draftKey === draftKey);
      const candidates = await d.checkRecovery(false);
      checks.noRecoveryAfterManualSave =
        !candidates.some((dr) => dr.draftKey === draftKey);

      // Screenshot akhir di bookmark.
      d.goBookmark(bookmarkName);
      await sleep(200);
      checks.finalBookmarkView =
        vecNear(d.environmentInfo().camera.target, [100, 200, 10], 0.001);

      return {
        checks,
        notes,
        measurements: { sceneId, sceneName, bookmark },
        prefsWas,
      };
    } catch (error) {
      return {
        checks,
        notes: [...notes, "error: " + (error?.message ?? String(error))],
        measurements: { sceneId, sceneName },
        prefsWas,
        error: String(error?.message ?? error),
      };
    }
  })()`;
}

await runMain("validate-environment", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  let prefsWas = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.environmentInfo === "function" &&
        typeof window.__objectExplorerStudio.addBookmark === "function" &&
        typeof window.__objectExplorerStudio.autosaveNow === "function" &&
        typeof window.__objectExplorerStudio.recoverDraft === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook environmentInfo/addBookmark/autosaveNow/recoverDraft tidak ada — " +
          "build aplikasi belum memuat P9-6. Build ulang aplikasi dari branch ini " +
          "lalu ulangi. Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry)),
      180000,
      "validasi environment",
    );
    prefsWas = result.prefsWas ?? null;
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    if (result.error) failures.push(`error=${result.error}`);
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    const m = result.measurements ?? {};
    console.log(`scene uji id=${m.sceneId} bookmark=${JSON.stringify(m.bookmark ?? null)}`);
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "environment.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      method:
        "CDP WebView2: scene uji unik, jump persis + offset tetap + invalid " +
        "ditolak, grid follow ter-snap/origin, bookmark persisten + reload + " +
        "nama unik + hapus, draft autosave terpisah dari simpan manual + " +
        "recovery + simpan manual menghapus draft. Scene uji + draft dihapus, " +
        "preferensi dipulihkan. Prompt recovery startup tidak dibuktikan di sini.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "environment-validation.json"),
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
      // Cleanup: hapus scene uji P9-6 + draft-nya, pulihkan preferensi.
      await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        if (!d) return;
        const scenes = await d.listScenes().catch(() => []);
        for (const scene of scenes) {
          if (scene.name.startsWith("P9-6 Validasi ")) {
            await d.clearDraft("scene:" + scene.id).catch(() => 0);
            await d.deleteScene(scene.id).catch(() => 0);
          }
        }
        const prefs = ${JSON.stringify(prefsWas)};
        if (prefs?.grid) {
          d.grid(prefs.grid.visible, prefs.grid.size, prefs.grid.step);
          d.setGridFollow(prefs.grid.follow !== false);
        }
        if (prefs && typeof prefs.autosave === "boolean") d.setAutosave(prefs.autosave);
        d.clearScene();
      })()`);
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
