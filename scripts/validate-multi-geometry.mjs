// Phase 8 P2-2 — validasi material multi-geometry (CDP port 9222).
//
// Memilih model multi-geometry nyata dari indeks aplikasi (explorer
// models ber-Model-ID, template dimuat sampai geometryCount > 1),
// menerapkan warna berbeda per slot flatten, screenshot preview, dan
// membandingkan status preview dengan provenance DFF yang dihitung
// ulang di script (urutan geometry, lalu material-list).
//
// Yang dibuktikan run ini: provenance konverter eksak di korpus nyata
// dan preview menerapkan pemetaan flatten seperti diasersikan.
// Yang TIDAK dibuktikan: penomoran materialindex game lintas
// geometry — itu hanya terbukti dari screenshot in-game Bent dengan
// model yang sama (perintah dicetak di akhir).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai.
//
// Usage: npm run validate:multi-geometry [-- --entry x.dff --model-id n]
//        [--max-tries 300] [--structural-only]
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

const USAGE = `validate-multi-geometry.mjs — validasi P2-2 (CDP)

Usage:
  npm run validate:multi-geometry [-- flags]

Flags:
  --entry <name>      Paksa entry DFF ini (default: cari dari indeks)
  --model-id <n>      Model ID untuk --entry
  --max-tries <n>     Batas template yang dicoba saat mencari (default 300)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).
Hasil: validation/multi-geometry-validation.json +
validation/multi-geometry-preview.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "" },
    "model-id": { type: "number", default: 0 },
    "max-tries": { type: "number", default: 300 },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-multi-geometry", {
  "folder validation": VALIDATION_DIR,
});

/** Flattened slot -> template material indices, from provenance. */
export function flattenSlots(materials) {
  const entries = [];
  materials.forEach((m, templateMaterial) => {
    const p = m.provenance;
    if (!p) return;
    for (const index of p.dffMaterialIndices) {
      entries.push({ geometry: p.dffGeometry, index, templateMaterial });
    }
  });
  entries.sort((a, b) => a.geometry - b.geometry || a.index - b.index);
  const bySlot = new Map();
  entries.forEach((e, slot) => {
    const list = bySlot.get(slot) ?? [];
    list.push(e.templateMaterial);
    bySlot.set(slot, list);
  });
  return { materialCount: entries.length, bySlot };
}

const SLOT_COLORS = [
  0xffff0000, 0xff00ff00, 0xff0000ff, 0xffffff00,
  0xffff00ff, 0xff00ffff, 0xffff8000, 0xff8000ff,
  0xff0080ff, 0xff80ff00, 0xff008080, 0xff800000,
  0xff808000, 0xff000080, 0xff808080, 0xffffffff,
];

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`timeout ${ms} ms: ${label}`)), ms),
    ),
  ]);
}

async function findMultiGeometry(cdp) {
  if (flags.entry) {
    const info = await withTimeout(cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      return d.templateMaterials(${JSON.stringify(flags.entry)});
    })()`), 60000, `loadTemplate ${flags.entry}`);
    return { entryName: flags.entry, modelId: flags["model-id"] || null, info, tried: 1 };
  }
  let tried = 0;
  for (let offset = 0; tried < flags["max-tries"]; offset += 100) {
    console.log(`mencari model multi-geometry: offset=${offset} dicoba=${tried}`);
    const page = await withTimeout(cdp.invoke("explorer_models", {
      request: { query: "", limit: 100, offset, withModelId: true },
    }), 30000, `explorer_models offset=${offset}`);
    if (!page.items?.length) break;
    for (const item of page.items) {
      if (tried >= flags["max-tries"]) break;
      tried += 1;
      const info = await withTimeout(cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        await d.loadTemplate(${JSON.stringify(item.entryName)});
        return d.templateMaterials(${JSON.stringify(item.entryName)});
      })()`), 60000, `loadTemplate ${item.entryName}`);
      if (info && info.geometryCount > 1 && info.materialCount > 1) {
        return { entryName: item.entryName, modelId: item.modelId, info, tried };
      }
    }
  }
  return { entryName: null, modelId: null, info: null, tried };
}

async function main() {
  if (flags["structural-only"]) {
    console.log("rencana: cari model multi-geometry dari indeks, warna per slot flatten,");
    console.log("screenshot preview, bandingkan provenance; in-game tetap bukti Bent.");
    return;
  }
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  try {
    await gotoStudio(cdp);
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const found = await findMultiGeometry(cdp);
    if (!found.entryName) {
      throw new PrereqError(
        `tidak ada model multi-geometry dalam ${found.tried} template pertama indeks; ` +
          "naikkan --max-tries atau paksa --entry",
      );
    }
    const { entryName, modelId, info } = found;
    console.log(
      `model multi-geometry: ${entryName} modelId=${modelId} geometry=${info.geometryCount} ` +
        `material=${info.materialCount} basis=${info.basis} (dicoba ${found.tried} template)`,
    );
    if (info.basis !== "dff-flattened-multi-geometry") {
      failures.push(`basis preview ${info.basis}, diharapkan dff-flattened-multi-geometry`);
    }
    const expected = flattenSlots(info.materials);
    if (expected.materialCount !== info.materialCount) {
      failures.push(
        `materialCount provenance hitung ulang ${expected.materialCount} != aplikasi ${info.materialCount}`,
      );
    }
    const slotCount = Math.min(info.materialCount, 16);
    const materials = Array.from({ length: slotCount }, (_, slot) => ({
      slot, kind: "texture", modelId: -1, txdName: "", textureName: "",
      colorARGB: SLOT_COLORS[slot],
    }));
    const result = await withTimeout(cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.clearScene();
      const plain = await d.addObject(${JSON.stringify(entryName)}, {
        modelId: ${JSON.stringify(modelId)}, at: [0, 0, 0],
      });
      const coloured = await d.addObject(${JSON.stringify(entryName)}, {
        modelId: ${JSON.stringify(modelId)}, at: [10, 0, 0],
      });
      if (!d.setMaterials(coloured, ${JSON.stringify(materials)})) {
        throw new Error("setMaterials ditolak");
      }
      await d.loadTemplate(${JSON.stringify(entryName)});
      await new Promise((r) => setTimeout(r, 1200));
      d.select([plain, coloured]);
      d.frame();
      return {
        status: d.materialPreview(coloured),
        exported: d.exportPawn("streamer", "all", 3),
      };
    })()`), 120000, "scene preview multi-geometry");
    await sleep(400);
    const screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "multi-geometry-preview.png"),
    );
    const slots = result.status?.slots ?? [];
    for (let slot = 0; slot < slotCount; slot += 1) {
      const got = slots.find((s) => s.slot === slot);
      if (!got?.applied) {
        failures.push(`slot ${slot} tidak diterapkan: ${got?.note ?? "status hilang"}`);
      }
    }
    const materialLines = (result.exported.code.match(/SetDynamicObjectMaterial\(/g) ?? []).length;
    if (materialLines !== slotCount) {
      failures.push(`ekspor streamer ${materialLines} baris material, diharapkan ${slotCount}`);
    }
    const report = {
      entryName, modelId, geometryCount: info.geometryCount,
      materialCount: info.materialCount, basis: info.basis,
      provenance: info.materials, expectedFlatten: [...expected.bySlot.entries()],
      status: result.status, screenshot, failures,
      inGameProven: false,
      note: "penomoran slot game lintas geometry hanya terbukti screenshot in-game model ini",
    };
    const json = resolve(VALIDATION_DIR, "multi-geometry-validation.json");
    writeJson(json, report);
    console.log(`screenshot: ${screenshot}`);
    console.log(`laporan: ${json}`);
    console.log(
      `bukti in-game berikutnya: npm run validate:material -- --prepare-visual ` +
        `--entry ${entryName} --model-id ${modelId}`,
    );
    if (failures.length) {
      for (const f of failures) console.error(`FAIL ${f}`);
      console.error(`GAGAL (exit 1): ${failures.length} asersi gagal`);
      return 1;
    }
    console.log("LULUS (exit 0) — provenance + preview flatten; in-game belum terbukti");
    return 0;
  } finally {
    cdp.close();
  }
}

runMain("validate-multi-geometry", main);
