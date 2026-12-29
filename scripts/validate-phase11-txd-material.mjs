// P11-2/P11-3 TXD + material — validasi Windows (CDP 9222).
// Sensus format raster dari TXD nyata library Bent (texture_browser),
// decoder status per raster, thumbnail terdekode, dan preview material
// sampel nyata via loadTemplate. DXT5 korpus nyata dicatat apa adanya
// dari sensus (Unverified sampai sensus ini menemukan sampelnya).
// Scene uji unik dibuat lalu dihapus; recovery dijawab Nanti.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const TXD_SAMPLES = ["bistrobar.txd", "coach.txd", "bar_gatebar01.txd"];
const DFF_SAMPLES = ["bistrobar.dff", "a51_radar_scan.dff", "coach.dff"];

const USAGE = `validate-phase11-txd-material.mjs — validasi TXD/material P11-2/P11-3 (CDP)
Usage: npm run validate:phase11-txd-material [-- flags]
Flags:
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/phase11-txd-material-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase11-txd-material", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: sensus format ${TXD_SAMPLES.join(", ")} via texture_browser, thumbnail, preview ${DFF_SAMPLES.join(", ")}, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-phase11-txd-material", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let testSceneId = null;
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio?.loadTemplate)`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "hook loadTemplate tidak ada — build aplikasi belum termuat. Tanpa laporan.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.clearScene();
      const saved = await d.saveAs("Phase11 TXD Material Validasi " + Date.now());
      return { sceneId: saved?.id ?? null };
    })()`);
    testSceneId = setup.sceneId;
    checks.uniqueSceneSaved = Boolean(testSceneId);

    const census = {};
    let rasterTotal = 0;
    let unsupported = 0;
    for (const txd of TXD_SAMPLES) {
      try {
        const page = await cdp.invoke("texture_browser", {
          txdEntry: txd, query: "", limit: 500, offset: 0,
        });
        for (const item of page.items) {
          census[item.status] = (census[item.status] ?? 0) + 1;
          rasterTotal += 1;
          if (item.decoderStatus === "unsupported") unsupported += 1;
          if (!item.txdName || typeof item.dataSize !== "number") {
            checks.inspectorFields = false;
          }
        }
        notes.push(`${txd} raster=${page.total} contoh=${JSON.stringify(page.items[0] ?? null)}`);
        if (page.items[0]) {
          const thumb = await cdp.invoke("texture_thumbnail", {
            txdEntry: txd, rasterName: page.items[0].name,
          }).catch((e) => `error:${e.message ?? e}`);
          checks[`thumbnail_${txd.replace(/[^a-z0-9]/gi, "_")}`] =
            typeof thumb === "string" && thumb.length > 20;
        }
      } catch (err) {
        notes.push(`${txd} tidak terbaca: ${err.message ?? err}`);
      }
    }
    checks.censusHasRasters = rasterTotal > 0;
    if (checks.inspectorFields === undefined) checks.inspectorFields = rasterTotal > 0;
    notes.push(`sensus format=${JSON.stringify(census)} total=${rasterTotal} unsupported=${unsupported} DXT5=${census.DXT5 ?? 0}`);

    for (const entry of DFF_SAMPLES) {
      const result = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        const stats = await d.loadTemplate(${JSON.stringify(entry)});
        const materials = d.templateMaterials(${JSON.stringify(entry)});
        return { stats, materials };
      })()`);
      checks[`preview_${entry.replace(/[^a-z0-9]/gi, "_")}`] = Boolean(result.stats);
      notes.push(`${entry} materials=${JSON.stringify(result.materials)?.slice(0, 300)}`);
    }

    const placed = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const id = await d.addObject("bistrobar.dff", { at: [0, 0, 0] });
      await d.loadTemplate("bistrobar.dff");
      return { id, items: d.items().length };
    })()`);
    checks.materialObjectPlaced = Boolean(placed.id) && placed.items >= 1;

    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "phase11-txd-material.png"),
    );
  } finally {
    if (testSceneId !== null) {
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
  const json = resolve(VALIDATION_DIR, "phase11-txd-material-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
