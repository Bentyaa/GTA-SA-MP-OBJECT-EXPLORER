// Phase 9 P9-3 — validasi Arrangement Tools: align per sumbu,
// distribute merata, mirror terhadap bidang centroid, array linear
// (jumlah + jarak + offset rotasi), objek terkunci tidak berubah dan
// tidak jadi acuan, satu undo per operasi (Windows, via CDP port
// 9222, pola Phase 5-9).
//
// Yang dibuktikan run ini di WebView2 nyata: operasi lewat debug hook
// yang memanggil fungsi toolbar yang sama, builder murni dengan input
// eksplisit termasuk objek terkunci (arrangePreview), array membuat
// salinan nyata di scene, dan ekspor streamer memuat salinan array
// bila --model-id nyata diberikan.
// Yang TIDAK dibuktikan: klik manual Bent di toolbar/prompt array dan
// kompilasi pawncc ekspor array (tercakup validate:pawn-compile).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai.
//
// Usage: npm run validate:arrangement [-- --entry bistrobar.dff]
//        [--model-id 966] [--structural-only]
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

const USAGE = `validate-arrangement.mjs — validasi P9-3 arrangement tools (CDP)

Usage:
  npm run validate:arrangement [-- flags]

Flags:
  --entry <name>      Entry DFF yang diduplikasi (default bistrobar.dff)
  --model-id <id>     Model ID nyata untuk cek ekspor streamer array
                      (tanpa ini cek ekspor dilewati berlabel)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/arrangement-validation.json +
validation/arrangement.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "model-id": { type: "string", default: "" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-arrangement", {
  "folder validation": VALIDATION_DIR,
});

const modelId = flags["model-id"] === "" ? null : Number(flags["model-id"]);
if (modelId !== null && (!Number.isInteger(modelId) || modelId <= 0)) {
  console.error("--model-id harus bilangan bulat positif");
  process.exit(2);
}

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry} modelId=${modelId ?? "(cek ekspor dilewati)"}`);
  console.log(
    "cek: align min/center/max, distribute ujung tetap, mirror posisi+rotasi+skala, " +
      "mirror dua kali pulih, array posisi/rotasi/satu undo, locked bukan acuan " +
      "(arrangePreview eksplisit), ekspor streamer array bila --model-id diberikan.",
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
function validationExpression(entry, modelIdValue) {
  return `(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const checks = {};
    const notes = [];
    const item = (id) => d.items().find((it) => it.instanceId === id);
    const near = (a, b) => Math.abs(a - b) <= 1e-6;

    d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
    d.clearScene();
    const ids = await d.addMany(${JSON.stringify(entry)}, 6, { modelId: ${JSON.stringify(modelIdValue)}, spacing: 8 });
    await d.loadTemplate(${JSON.stringify(entry)});
    d.frame();
    await sleep(400);
    const [a, b, c, e, lockedId] = ids;

    // Align X max / min / center pada posisi.
    d.transform(a, { x: 10, y: 1, z: 5 });
    d.transform(b, { x: 20, y: 2, z: 5 });
    d.transform(c, { x: 44, y: 3, z: 5 });
    d.select([a, b, c]);
    d.setArrangeAxis("x");
    d.setAlignMode("max");
    d.alignSelected();
    checks.alignMax = item(a).x === 44 && item(b).x === 44 && item(c).x === 44 &&
      item(a).y === 1 && item(b).y === 2;
    d.undo();
    checks.alignOneUndo = item(a).x === 10 && item(b).x === 20 && item(c).x === 44;
    d.setAlignMode("center");
    d.alignSelected();
    checks.alignCenter = item(a).x === 27 && item(b).x === 27 && item(c).x === 27;
    d.undo();
    d.setAlignMode("min");
    d.alignSelected();
    checks.alignMin = item(a).x === 10 && item(b).x === 10 && item(c).x === 10;
    d.undo();

    // Distribute X: ujung tetap, tengah merata.
    d.transform(a, { x: 0 });
    d.transform(b, { x: 3 });
    d.transform(c, { x: 7 });
    d.transform(e, { x: 30 });
    d.select([a, b, c, e]);
    d.distributeSelected();
    checks.distributeEven =
      item(a).x === 0 && item(b).x === 10 && item(c).x === 20 && item(e).x === 30;
    d.undo();
    checks.distributeOneUndo = item(b).x === 3 && item(c).x === 7;
    d.redo();

    // Mirror X terhadap centroid: posisi cermin, rz berbalik, sx flip.
    d.transform(a, { x: 0, rz: 30 });
    d.transform(b, { x: 20, rz: 30 });
    d.select([a, b]);
    d.mirrorSelected();
    checks.mirrorPosition = item(a).x === 20 && item(b).x === 0;
    checks.mirrorRotationScale =
      near(item(a).rz, -30) && item(a).sx === -1 && item(b).sx === -1;
    d.mirrorSelected();
    checks.mirrorTwiceRestores =
      item(a).x === 0 && item(b).x === 20 && near(item(a).rz, 30) && item(a).sx === 1;
    d.undo();
    d.undo();
    checks.mirrorOneUndoEach = item(a).x === 0 && near(item(a).rz, 30);

    // Locked bukan acuan: builder eksplisit dengan objek terkunci di
    // x=1000 tidak boleh menggeser target align/centroid mirror.
    d.transform(lockedId, { x: 1000 });
    d.select([lockedId]);
    d.lockSelected();
    const alignPreview = d.arrangePreview("align", [a, b, lockedId], { axis: "x", mode: "max" });
    checks.lockedNotAlignReference =
      alignPreview.reference === 20 &&
      alignPreview.lockedSkippedIds.includes(lockedId) &&
      !alignPreview.changes.some((ch) => ch.id === lockedId);
    const mirrorPreview = d.arrangePreview("mirror", [a, b, lockedId], { axis: "x" });
    checks.lockedNotMirrorCentroid =
      mirrorPreview.reference === 10 &&
      mirrorPreview.lockedSkippedIds.includes(lockedId);
    const arrayPreview = d.arrangePreview("array", [a, lockedId], {
      count: 2, offset: { x: 6, y: 0, z: 0 },
    });
    checks.lockedNotArraySource =
      arrayPreview.copies.length === 2 &&
      arrayPreview.lockedSkippedIds.includes(lockedId) &&
      arrayPreview.copies.every((copy) => copy.sourceId === a);
    checks.lockedUnchanged = item(lockedId).x === 1000;

    // Array linear nyata: pagar 5 salinan jarak 6, rz +15 per langkah.
    d.clearScene();
    const fenceIds = await d.addMany(${JSON.stringify(entry)}, 1, { modelId: ${JSON.stringify(modelIdValue)}, spacing: 8 });
    await d.loadTemplate(${JSON.stringify(entry)});
    const fence = fenceIds[0];
    d.transform(fence, { x: 0, y: 0, z: 5, rz: 0 });
    d.select([fence]);
    const arrayResult = d.arraySelected(5, { x: 6, y: 0, z: 0 }, { rx: 0, ry: 0, rz: 15 });
    const all = d.items();
    checks.arrayCreated = arrayResult.ok === true && arrayResult.created === 5 &&
      all.length === 6;
    const copies = all.filter((it) => it.instanceId !== fence)
      .sort((p, q) => p.x - q.x);
    checks.arrayPositions = copies.every((copy, i) => copy.x === 6 * (i + 1) && copy.z === 5);
    checks.arrayRotationComposes = copies.every((copy, i) => near(copy.rz, 15 * (i + 1)));
    checks.arraySelectsCopies =
      d.state().selected.length === 5 && !d.state().selected.includes(fence);
    d.frame();
    await sleep(300);

    // Ekspor streamer memuat asli + 5 salinan (bila model-id nyata).
    if (${JSON.stringify(modelIdValue)} !== null) {
      const exported = d.exportPawn("streamer", "all", 3);
      const lines = (exported.code.match(/CreateDynamicObject/g) || []).length;
      checks.arrayExportStreamer = exported.exported === 6 && lines === 6;
      notes.push("ekspor streamer: " + exported.exported + " objek, " + lines + " baris");
    } else {
      notes.push("cek ekspor dilewati: --model-id tidak diberikan");
    }

    d.undo();
    checks.arrayOneUndo = d.items().length === 1 && d.items()[0].instanceId === fence;
    d.redo();
    checks.arrayRedo = d.items().length === 6;
    await sleep(200);

    return { checks, notes, measurements: { fenceCopies: copies.length } };
  })()`;
}

await runMain("validate-arrangement", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.alignSelected === "function" &&
        typeof window.__objectExplorerStudio.arrangePreview === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook alignSelected/arrangePreview tidak ada — build aplikasi belum memuat P9-3. " +
          "Build ulang aplikasi dari branch ini lalu ulangi. Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry, modelId)),
      180000,
      "validasi arrangement",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "arrangement.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      modelId,
      method:
        "CDP WebView2: align min/center/max, distribute ujung tetap, mirror " +
        "posisi/rotasi/skala + dua kali pulih, locked bukan acuan lewat " +
        "arrangePreview eksplisit, array pagar 5 salinan + rotasi komposisi, " +
        "satu undo per operasi, ekspor streamer bila --model-id diberikan. " +
        "Scene studio dibersihkan, tidak ada scene pengguna disimpan.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "arrangement-validation.json"),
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
      await cdp.eval(`window.__objectExplorerStudio.clearScene();`);
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
