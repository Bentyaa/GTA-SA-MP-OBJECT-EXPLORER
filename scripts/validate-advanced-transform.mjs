// Phase 9 P9-2 — validasi Advanced Transform: inspector multi-select
// (nilai campuran "—", hanya field diubah yang diterapkan, mode
// relatif Δ posisi), nudge keyboard, reset per bagian, uniform-scale
// lock, objek terkunci tidak ikut berubah, satu undo per batch
// (Windows, via CDP port 9222, pola Phase 5-9).
//
// Yang dibuktikan run ini di WebView2 nyata: field inspector multi
// benar-benar ter-render (placeholder campuran), commit lewat elemen
// input inspector, KeyboardEvent nudge nyata ke window, batch 100
// objek satu undo, dan lock P9-1 dihormati semua jalur baru.
// Yang TIDAK dibuktikan: ketik manual Bent di inspector dan rasa
// nudge saat memegang tombol (merge satu undo tercakup headless di
// scripts/test-transform.mjs).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai.
//
// Usage: npm run validate:advanced-transform [-- --entry bistrobar.dff]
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

const USAGE = `validate-advanced-transform.mjs — validasi P9-2 advanced transform (CDP)

Usage:
  npm run validate:advanced-transform [-- flags]

Flags:
  --entry <name>      Entry DFF yang diduplikasi (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/advanced-transform-validation.json +
validation/advanced-transform.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-advanced-transform", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}`);
  console.log(
    "cek: inspector multi nilai campuran, hanya field diubah diterapkan, " +
      "commit kosong tidak mengubah, mode relatif Δ, uniform scale proporsional, " +
      "reset posisi/rotasi/skala, nudge keyboard + Shift, locked tidak berubah, " +
      "batch 100 objek satu undo.",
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
    const item = (id) => d.items().find((it) => it.instanceId === id);
    const near = (a, b) => Math.abs(a - b) <= 1e-6;

    d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
    d.clearScene();
    // Preferensi uniform-scale pengguna dipulihkan di akhir run.
    window.__p92UniformBefore = d.transformInfo().uniformScale;
    d.setUniformScale(false);
    const ids = await d.addMany(${JSON.stringify(entry)}, 6, { modelId: null, spacing: 8 });
    await d.loadTemplate(${JSON.stringify(entry)});
    d.frame();
    await sleep(400);
    const [a, b, c, lockedId] = ids;

    // Posisi berbeda, Z sama: X campuran, Z bersama.
    d.transform(a, { x: 10, y: 1, z: 5, rz: 30 });
    d.transform(b, { x: 20, y: 2, z: 5, rz: 60 });
    d.transform(c, { x: 30, y: 3, z: 5, rz: 90 });
    d.select([a, b, c]);
    await sleep(100);
    let info = d.transformInfo();
    const fieldX = info.fields.find((f) => f.key === "x");
    const fieldZ = info.fields.find((f) => f.key === "z");
    checks.mixedFieldMarked =
      info.common.x.mixed === true && fieldX.value === "" &&
      fieldX.placeholder === "—" && fieldX.mixed === true;
    checks.commonFieldShown =
      info.common.z.mixed === false && info.common.z.value === 5 &&
      fieldZ.value === "5" && fieldZ.mixed === false;

    // Commit kosong pada field campuran: tidak ada yang berubah.
    d.commitTransformField("x", "");
    checks.emptyCommitNoChange =
      item(a).x === 10 && item(b).x === 20 && item(c).x === 30;

    // Edit Z bersama: hanya Z yang berubah, X/Y masing-masing tetap.
    d.commitTransformField("z", "99");
    checks.batchOnlyEditedField =
      item(a).z === 99 && item(b).z === 99 && item(c).z === 99 &&
      item(a).x === 10 && item(b).x === 20 && item(c).x === 30 &&
      item(a).y === 1 && item(b).y === 2 && item(c).y === 3;
    d.undo();
    checks.batchOneUndo =
      item(a).z === 5 && item(b).z === 5 && item(c).z === 5;
    d.redo();
    checks.batchRedo = item(a).z === 99 && item(c).z === 99;

    // Field campuran diisi: diterapkan ke semua.
    d.commitTransformField("x", "7");
    checks.mixedFieldAppliedAll =
      item(a).x === 7 && item(b).x === 7 && item(c).x === 7;

    // Mode relatif Δ: delta ditambahkan ke posisi masing-masing.
    d.transform(a, { x: 10 });
    d.transform(b, { x: 20 });
    d.transform(c, { x: 30 });
    d.select([a, b, c]);
    info = d.setRelativePosMode(true);
    const relFieldX = info.fields.find((f) => f.key === "x");
    checks.relativeModeField =
      info.relativePosMode === true && relFieldX.value === "" &&
      relFieldX.placeholder === "Δ";
    d.commitTransformField("x", "2.5");
    checks.relativeDeltaApplied =
      near(item(a).x, 12.5) && near(item(b).x, 22.5) && near(item(c).x, 32.5);
    d.setRelativePosMode(false);

    // Reset per bagian (multi).
    d.select([a, b, c]);
    d.resetTransformPart("rot");
    checks.resetRotation =
      [a, b, c].every((id) => item(id).rx === 0 && item(id).ry === 0 && item(id).rz === 0) &&
      near(item(a).x, 12.5);
    d.resetTransformPart("pos");
    checks.resetPosition =
      [a, b, c].every((id) => item(id).x === 0 && item(id).y === 0 && item(id).z === 0);
    d.undo();
    checks.resetOneUndo = near(item(a).x, 12.5) && item(a).z === 99;
    d.redo();

    // Uniform scale proporsional (single).
    d.select([a]);
    d.transform(a, { sx: 2, sy: 1, sz: 4 });
    d.setUniformScale(true);
    d.commitTransformField("sx", "4");
    checks.uniformScaleProportional =
      item(a).sx === 4 && item(a).sy === 2 && item(a).sz === 8;
    d.setUniformScale(false);
    d.commitTransformField("sx", "1");
    checks.uniformOffSingleAxis =
      item(a).sx === 1 && item(a).sy === 2 && item(a).sz === 8;
    d.resetTransformPart("scale");
    checks.resetScale = item(a).sx === 1 && item(a).sy === 1 && item(a).sz === 1;

    // Nudge keyboard nyata: langkah = snapTranslate terkonfigurasi.
    d.transform(a, { x: 0, y: 0, z: 0 });
    d.transform(b, { x: 100, y: 0, z: 0 });
    d.select([a, b]);
    const step = d.transformInfo().snapTranslate;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    checks.nudgeArrowStep =
      near(item(a).x, step) && near(item(b).x, 100 + step);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", shiftKey: true, bubbles: true }));
    checks.nudgeShiftCoarse =
      near(item(a).z, step * 10) && near(item(b).z, step * 10);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
    checks.nudgeAltFine = near(item(a).y, step * 0.1) && near(item(b).y, step * 0.1);
    notes.push("langkah nudge snapTranslate=" + step);

    // Objek terkunci tidak ikut batch maupun nudge.
    d.transform(lockedId, { x: 500, z: 500 });
    d.select([lockedId]);
    d.lockSelected();
    d.select([a, b, lockedId]);
    checks.lockedNotInSelection = !d.state().selected.includes(lockedId);
    d.commitTransformField("z", "123");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    checks.lockedUnchangedByBatchAndNudge =
      item(lockedId).x === 500 && item(lockedId).z === 500 &&
      item(a).z === 123 && item(b).z === 123;

    // Batch 100 objek: satu undo mengembalikan semuanya.
    d.clearScene();
    const bigIds = await d.addMany(${JSON.stringify(entry)}, 100, { modelId: null, spacing: 6 });
    await d.loadTemplate(${JSON.stringify(entry)});
    const beforeZ = bigIds.map((id) => item(id).z);
    d.select(bigIds);
    await sleep(100);
    const t0 = performance.now();
    d.commitTransformField("z", "42");
    const batchMs = performance.now() - t0;
    checks.batch100Applied = bigIds.every((id) => item(id).z === 42);
    d.undo();
    checks.batch100OneUndo = bigIds.every((id, i) => item(id).z === beforeZ[i]);
    d.select(bigIds.slice(0, 3));
    await sleep(200);

    d.setUniformScale(window.__p92UniformBefore === true);
    return { checks, notes, measurements: { batch100Ms: batchMs, snapTranslate: step } };
  })()`;
}

await runMain("validate-advanced-transform", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.transformInfo === "function" &&
        typeof window.__objectExplorerStudio.commitTransformField === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook transformInfo/commitTransformField tidak ada — build aplikasi belum memuat P9-2. " +
          "Build ulang aplikasi dari branch ini lalu ulangi. Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry)),
      180000,
      "validasi advanced transform",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    const m = result.measurements ?? {};
    console.log(
      `batch100=${m.batch100Ms?.toFixed(1)}ms snapTranslate=${m.snapTranslate}`,
    );
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "advanced-transform.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      method:
        "CDP WebView2: inspector multi nilai campuran, commit lewat input inspector, " +
        "mode relatif Δ, uniform scale, reset per bagian, KeyboardEvent nudge nyata, " +
        "locked tidak berubah, batch 100 satu undo. Scene studio dibersihkan, " +
        "tidak ada scene pengguna disimpan.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "advanced-transform-validation.json"),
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
      await cdp.eval(
        `window.__objectExplorerStudio.setUniformScale(window.__p92UniformBefore === true);
         window.__objectExplorerStudio.clearScene();`,
      );
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
