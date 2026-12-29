// P11-1 DFF reader advanced — validasi Windows (CDP 9222).
// Memuat sampel DFF nyata dari library Bent (termasuk multi-geometry
// a51_radar_scan.dff) lewat jalur template/preview yang sama dengan
// aplikasi, membuktikan parser hasil penguatan tidak meregresi model
// nyata: template termuat, statistik geometri/material terbaca,
// objek bisa ditempatkan. Scene uji unik dibuat lalu dihapus;
// prompt recovery dijawab Nanti oleh gotoStudio.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const SAMPLES = [
  "bistrobar.dff",
  "a51_radar_scan.dff",
  "bar_gatebar01.dff",
  "coach.dff",
];

const USAGE = `validate-phase11-dff.mjs — validasi DFF P11-1 (CDP)
Usage: npm run validate:phase11-dff [-- flags]
Flags:
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/phase11-dff-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase11-dff", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: muat sampel nyata ${SAMPLES.join(", ")} via loadTemplate, statistik + material terbaca, tempatkan objek, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-phase11-dff", async () => {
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
      const saved = await d.saveAs("Phase11 DFF Validasi " + Date.now());
      return { sceneId: saved?.id ?? null };
    })()`);
    testSceneId = setup.sceneId;
    checks.uniqueSceneSaved = Boolean(testSceneId);

    for (const entry of SAMPLES) {
      const result = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        const stats = await d.loadTemplate(${JSON.stringify(entry)});
        const materials = d.templateMaterials(${JSON.stringify(entry)});
        return { stats, materials };
      })()`);
      const key = `sample_${entry.replace(/[^a-z0-9]/gi, "_")}`;
      checks[key] = Boolean(result.stats);
      notes.push(`${entry} stats=${JSON.stringify(result.stats)} materials=${JSON.stringify(result.materials)?.slice(0, 300)}`);
    }

    const placed = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const id = await d.addObject("a51_radar_scan.dff", { modelId: 16782, at: [0, 0, 0] });
      await d.loadTemplate("a51_radar_scan.dff");
      return { id, items: d.items().length };
    })()`);
    checks.multiGeometryPlaced = Boolean(placed.id) && placed.items >= 1;
    notes.push(`placed=${JSON.stringify(placed)}`);

    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "phase11-dff.png"),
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
  const json = resolve(VALIDATION_DIR, "phase11-dff-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
