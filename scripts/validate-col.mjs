// Phase 5 — COL2/COL3 body-parser corpus validation (Windows, via CDP).
//
// Lists every .col entry in the DB (list_img_entries, paginated), calls
// collision_payload for each entry through real Tauri IPC, aggregates
// model/vertex/face/face-group/shadow/sphere/box totals plus
// supported/malformed/unsupported counts, and compares against
// validation/col-research.json when present.
//
// Scope note on the comparison: col-research.json covers 219 files =
// 216 IMG entries + 3 legacy files (models/coll/{peds,vehicles,weapons}.col,
// COLL v1). The DB only holds the IMG entries, so the comparison is against
// the IMG subset of the research file, computed per-file below — the legacy
// entries are reported separately and never silently merged into the totals.
//
// Usage: node scripts/validate-col.mjs [--limit <n>] [--research <path>]
// Exit codes: 0 ok · 1 malformed entry / payload error / research mismatch ·
//             2 prerequisite missing (CDP unreachable, collision_payload
//               command absent, DB has no .col entries; no report written).

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  PrereqError,
  VALIDATION_DIR,
  connectCdp,
  parseFlags,
  runMain,
  writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPath } from "./lib-guard.mjs";

const USAGE = `validate-col.mjs — validasi korpus COL2/COL3 lewat collision_payload (CDP)

Usage:
  node scripts/validate-col.mjs [flags]

Flags:
  --limit <n>         Batasi jumlah entry .col yang diuji (default: semua).
                      Run terbatas TIDAK dibandingkan penuh dengan riset dan
                      ditandai partial di JSON.
  --research <path>   File riset pembanding
                      (default validation/col-research.json).
  --no-research       Lewati perbandingan dengan file riset.
${CDP_USAGE}

Hasil: validation/col-validation.json.
Exit 1 bila ada model malformed tak terduga, error payload, atau mismatch
dengan subset IMG dari col-research.json.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    limit: { type: "number", default: 0 },
    research: { type: "string", default: resolve(VALIDATION_DIR, "col-research.json") },
    "no-research": { type: "boolean", default: false },
  },
  USAGE,
);

const countOf = (v) => (Array.isArray(v) ? v.length : typeof v === "number" ? v : 0);

function aggregatePayload(payload, totals, perEntry) {
  const models = Array.isArray(payload?.models) ? payload.models : [];
  const entry = {
    entryName: payload?.entryName ?? perEntry.entryName,
    magic: payload?.magic ?? null,
    models: models.length,
    supported: 0,
    malformed: 0,
    unsupported: 0,
    vertices: 0,
    faces: 0,
    faceGroups: 0,
    shadowFaces: 0,
    spheres: 0,
    boxes: 0,
    warnings: Array.isArray(payload?.warnings) ? payload.warnings : [],
    problems: [],
  };
  for (const model of models) {
    const status = String(model.bodyStatus ?? (model.bodySupported ? "ok" : "unsupported"));
    if (status.startsWith("malformed")) {
      entry.malformed += 1;
      entry.problems.push({ model: model.name ?? null, modelId: model.modelId ?? null, bodyStatus: status });
    } else if (model.bodySupported || status === "ok") {
      entry.supported += 1;
    } else {
      entry.unsupported += 1;
      entry.problems.push({ model: model.name ?? null, modelId: model.modelId ?? null, bodyStatus: status });
    }
    entry.spheres += countOf(model.spheres);
    entry.boxes += countOf(model.boxes);
    entry.faceGroups += countOf(model.faceGroups);
    if (model.mesh) {
      entry.vertices += model.mesh.vertexCount ?? Math.floor(countOf(model.mesh.positions) / 3);
      entry.faces += model.mesh.faceCount ?? Math.floor(countOf(model.mesh.indices) / 3);
    }
    if (model.shadow) {
      entry.shadowFaces += Math.floor(countOf(model.shadow.indices) / 3);
    }
  }
  // Cross-check the payload's own totals when the backend provides them.
  const declared = {
    totalVertices: payload?.totalVertices,
    totalFaces: payload?.totalFaces,
    totalSpheres: payload?.totalSpheres,
    totalBoxes: payload?.totalBoxes,
    supportedModels: payload?.supportedModels,
    unsupportedModels: payload?.unsupportedModels,
  };
  const computed = {
    totalVertices: entry.vertices,
    totalFaces: entry.faces,
    totalSpheres: entry.spheres,
    totalBoxes: entry.boxes,
    supportedModels: entry.supported,
    unsupportedModels: entry.unsupported + entry.malformed,
  };
  for (const [key, value] of Object.entries(declared)) {
    if (typeof value === "number" && value !== computed[key]) {
      entry.problems.push({
        model: null,
        bodyStatus: `payload total mismatch: ${key} declared=${value} computed=${computed[key]}`,
      });
    }
  }
  totals.entries += 1;
  totals.models += entry.models;
  totals.supported += entry.supported;
  totals.malformed += entry.malformed;
  totals.unsupported += entry.unsupported;
  totals.vertices += entry.vertices;
  totals.faces += entry.faces;
  totals.faceGroups += entry.faceGroups;
  totals.shadowFaces += entry.shadowFaces;
  totals.spheres += entry.spheres;
  totals.boxes += entry.boxes;
  if (entry.magic) totals.byMagic[entry.magic] = (totals.byMagic[entry.magic] ?? 0) + entry.models;
  return entry;
}

/**
 * IMG subset of col-research.json: files whose label has no path separator
 * (the 216 gta3.img entries). Legacy files (models/coll/*.col, COLL v1) are
 * summed separately so the scope difference is explicit.
 */
function researchTotals(path) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  const sum = (files) => {
    const t = {
      files: files.length,
      models: 0,
      faces: 0,
      vertices: 0,
      spheres: 0,
      boxes: 0,
      shadowFaces: 0,
      faceGroups: 0,
      byMagic: {},
    };
    for (const file of files) {
      for (const e of file.entries ?? []) {
        t.models += 1;
        t.faces += e.numFaces ?? 0;
        t.vertices += e.vertexCount ?? 0;
        t.spheres += e.numSpheres ?? 0;
        t.boxes += e.numBoxes ?? 0;
        t.shadowFaces += e.numShadowFaces ?? 0;
        t.faceGroups += e.faceGroupCount ?? 0;
        t.byMagic[e.magic] = (t.byMagic[e.magic] ?? 0) + 1;
      }
    }
    return t;
  };
  const files = Array.isArray(data.files) ? data.files : [];
  const imgFiles = files.filter((f) => !String(f.label).includes("/") && !String(f.label).includes("\\"));
  const legacyFiles = files.filter((f) => !imgFiles.includes(f));
  return {
    generatedAt: data.generatedAt ?? null,
    summary: data.summary ?? null,
    img: sum(imgFiles),
    legacy: { ...sum(legacyFiles), labels: legacyFiles.map((f) => f.label) },
  };
}

await runMain("validate-col", async () => {
  assertNoForbiddenPath("--research", flags.research);
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  try {
    // Paginate .col entries from the DB.
    const entries = [];
    let offset = 0;
    let total = Infinity;
    while (offset < total) {
      const page = await cdp.invoke("list_img_entries", {
        query: { query: ".col", limit: 200, offset },
      });
      total = page.total ?? 0;
      const items = (page.items ?? []).filter(
        (i) => String(i.extension ?? "").toLowerCase() === "col" || /\.col$/i.test(i.name ?? ""),
      );
      entries.push(...items);
      if ((page.items ?? []).length === 0) break;
      offset += page.items.length;
    }
    if (entries.length === 0) {
      throw new PrereqError(
        "DB tidak punya entry .col (list_img_entries query '.col' kosong). " +
          "Scan gta3.img dulu di aplikasi; tidak ada laporan yang ditulis.",
      );
    }
    const partial = flags.limit > 0 && flags.limit < entries.length;
    const toTest = partial ? entries.slice(0, flags.limit) : entries;
    console.log(`entry .col di DB: ${entries.length}, diuji: ${toTest.length}${partial ? " (partial)" : ""}`);

    const totals = {
      entries: 0, models: 0, supported: 0, malformed: 0, unsupported: 0,
      vertices: 0, faces: 0, faceGroups: 0, shadowFaces: 0, spheres: 0, boxes: 0,
      byMagic: {},
    };
    const perEntry = [];
    const payloadErrors = [];
    for (const item of toTest) {
      let payload;
      try {
        payload = await cdp.invoke("collision_payload", { entryName: item.name });
      } catch (error) {
        const message = String(error?.message ?? error);
        if (/not found|unknown command|command.*not/i.test(message) && perEntry.length === 0 && payloadErrors.length === 0) {
          throw new PrereqError(
            `Command collision_payload belum tersedia di backend (${message}). ` +
              "Build aplikasi Phase 5 dulu; tidak ada laporan yang ditulis.",
          );
        }
        payloadErrors.push({ entryName: item.name, error: message });
        continue;
      }
      perEntry.push(aggregatePayload(payload, totals, { entryName: item.name }));
    }

    let comparison = null;
    let mismatch = false;
    if (!flags["no-research"] && existsSync(flags.research)) {
      const research = researchTotals(flags.research);
      const metrics = ["models", "faces", "vertices", "spheres", "boxes", "shadowFaces", "faceGroups"];
      const rows = {};
      for (const m of metrics) {
        rows[m] = { researchImgSubset: research.img[m], payload: totals[m], match: research.img[m] === totals[m] };
        if (!rows[m].match) mismatch = true;
      }
      const coverageSame = !partial && toTest.length === research.img.files;
      comparison = {
        researchFile: flags.research,
        researchGeneratedAt: research.generatedAt,
        scope:
          `Riset mencakup ${research.img.files + research.legacy.files} file ` +
          `(${research.img.files} entry IMG + ${research.legacy.files} legacy ` +
          `${research.legacy.labels.join(", ")}). Perbandingan hanya terhadap ` +
          `subset IMG; legacy (${research.legacy.models} model) tidak ada di DB ` +
          `dan tidak ikut dibandingkan.`,
        coverageSame,
        partial,
        entriesTested: toTest.length,
        researchImgFiles: research.img.files,
        researchImgByMagic: research.img.byMagic,
        payloadByMagic: totals.byMagic,
        metrics: rows,
        note: coverageSame
          ? "Cakupan sama (semua entry IMG diuji); mismatch berarti perbedaan nyata parser vs riset."
          : "Cakupan BEDA (run partial atau jumlah entry DB != riset): angka tidak diklaim sama; mismatch di bawah tidak otomatis berarti parser salah.",
      };
      // A mismatch only fails the run when coverage is actually the same;
      // otherwise it is reported as not-comparable, not as equality either.
      if (!coverageSame) mismatch = false;
    } else if (!flags["no-research"]) {
      comparison = { researchFile: flags.research, present: false, note: "File riset tidak ada; perbandingan dilewati." };
    }

    const malformedEntries = perEntry.filter((e) => e.malformed > 0);
    const report = {
      generatedAt: new Date().toISOString(),
      partial,
      entriesInDb: entries.length,
      entriesTested: toTest.length,
      totals,
      payloadErrors,
      malformedEntries: malformedEntries.map((e) => ({ entryName: e.entryName, problems: e.problems })),
      unsupportedEntries: perEntry
        .filter((e) => e.unsupported > 0)
        .map((e) => ({ entryName: e.entryName, unsupported: e.unsupported, problems: e.problems })),
      comparison,
      perEntry,
    };
    const jsonPath = writeJson(resolve(VALIDATION_DIR, "col-validation.json"), report);
    console.log(JSON.stringify({ totals, payloadErrors: payloadErrors.length, comparison: comparison?.metrics ?? comparison?.note ?? null, json: jsonPath }, null, 2));

    if (payloadErrors.length > 0) {
      console.error(`FAIL: ${payloadErrors.length} entry error saat collision_payload`);
      return 1;
    }
    if (totals.malformed > 0) {
      console.error(`FAIL: ${totals.malformed} model malformed tak terduga di ${malformedEntries.length} entry`);
      return 1;
    }
    if (mismatch) {
      console.error("FAIL: total payload mismatch dengan subset IMG col-research.json (cakupan sama)");
      return 1;
    }
    console.log("validate-col passed");
    return 0;
  } finally {
    cdp.close();
  }
});
