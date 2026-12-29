// P11-4 collision viewer + P11-5 GLB pipeline — validasi Windows (CDP 9222).
// 1) collision_payload untuk sampel entry .col nyata dari DB: model
//    body-valid, diagnostic degenerat/face-group terbaca dari warnings.
// 2) Viewer: buka model, toggle collision/primitif/face-group, baca
//    measurement + select elemen lewat hook, screenshot.
// 3) GLB: loadTemplate sampel nyata (termasuk multi-geometry
//    a51_radar_scan.dff) di Studio — konversi sekarang memvalidasi
//    byte GLB di backend sebelum cache.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, sleep, waitFor, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const DFF_SAMPLES = ["bistrobar.dff", "a51_radar_scan.dff", "bar_gatebar01.dff"];
const USAGE = `validate-phase11-collision-glb.mjs — validasi P11-4/P11-5 (CDP)
Usage: npm run validate:phase11-collision-glb [-- flags]
Flags:
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/phase11-collision-glb-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase11-collision-glb", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: collision_payload sampel .col nyata, viewer toggle+measurement+select, loadTemplate ${DFF_SAMPLES.join(", ")}, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-phase11-collision-glb", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let testSceneId = null;
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(`Boolean(window.__objectExplorerStudio?.loadTemplate)`);
    if (!hasHook) throw new PrereqError("hook Studio tidak ada — build belum termuat. Tanpa laporan.");
    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.clearScene();
      const saved = await d.saveAs("Phase11 Collision GLB Validasi " + Date.now());
      return { sceneId: saved?.id ?? null };
    })()`);
    testSceneId = setup.sceneId;
    checks.uniqueSceneSaved = Boolean(testSceneId);

    // GLB pipeline on real samples (backend validates bytes now).
    for (const entry of DFF_SAMPLES) {
      const stats = await cdp.eval(`window.__objectExplorerStudio.loadTemplate(${JSON.stringify(entry)})`);
      checks[`glb_${entry.replace(/[^a-z0-9]/gi, "_")}`] = Boolean(stats);
      notes.push(`${entry} stats=${JSON.stringify(stats)?.slice(0, 240)}`);
    }

    // Collision payloads from real .col entries in the DB.
    const page = await cdp.invoke("list_img_entries", {
      query: { query: ".col", limit: 200, offset: 0 },
    }).catch((e) => { throw new PrereqError(`list_img_entries gagal: ${e.message ?? e}`); });
    const colEntries = (page.items ?? page.entries ?? [])
      .filter((i) => /\.col$/i.test(i.name ?? ""))
      .slice(0, 12);
    checks.colEntriesFound = colEntries.length > 0;
    let okModels = 0;
    let unsupported = 0;
    let diagnosticWarnings = 0;
    for (const item of colEntries) {
      const payload = await cdp.invoke("collision_payload", { entryName: item.name });
      okModels += payload.supportedModels ?? 0;
      unsupported += payload.unsupportedModels ?? 0;
      for (const m of payload.models ?? []) {
        diagnosticWarnings += (m.warnings ?? []).length;
      }
      notes.push(`${item.name}: models=${payload.models?.length} ok=${payload.supportedModels} unsupported=${payload.unsupportedModels}`);
    }
    checks.collisionPayloadsOk = okModels > 0;
    notes.push(`total model ok=${okModels} unsupported=${unsupported} warnings=${diagnosticWarnings}`);

    // Viewer collision inspect via hook.
    await cdp.eval(`location.hash = "#/viewer"`);
    await waitFor(cdp, `Boolean(window.__objectExplorerViewer)`, 15000, "viewer hook");
    await sleep(500);
    const viewerState = await cdp.eval(`(() => {
      const v = window.__objectExplorerViewer;
      const before = v.collisionInfo();
      v.setCollisionOptions({ visible: true, primitives: true, faceGroups: true, bounds: true });
      const after = v.collisionInfo();
      const sel = after.faces > 0 ? v.selectCollision({ kind: "face", index: 0 }) : null;
      const cleared = v.selectCollision(null);
      return { before, after, sel, cleared };
    })()`);
    checks.viewerInfoShape = Boolean(viewerState.after) &&
      "measurement" in viewerState.after && "selected" in viewerState.after &&
      viewerState.after.options.faceGroups === true;
    checks.viewerSelectClears = viewerState.cleared === null;
    notes.push(`viewer model=${viewerState.after.modelName} faces=${viewerState.after.faces} measurement=${JSON.stringify(viewerState.after.measurement)?.slice(0, 300)}`);
    notes.push(`select face0=${JSON.stringify(viewerState.sel)?.slice(0, 300)}`);

    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "phase11-collision-glb.png"));
  } finally {
    if (testSceneId !== null) {
      await cdp.eval(`location.hash = "#/studio"`).catch(() => {});
      await sleep(500);
      const deleted = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.clearScene();
        return d.deleteScene(${JSON.stringify(testSceneId)});
      })()`).catch(() => false);
      checks.testSceneDeleted = typeof deleted === "number" && deleted >= 1;
      notes.push(`deleteScene hasil=${JSON.stringify(deleted)}`);
    }
  }
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  for (const note of notes) console.log(`catatan: ${note}`);
  const report = { checks, notes, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "phase11-collision-glb-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
