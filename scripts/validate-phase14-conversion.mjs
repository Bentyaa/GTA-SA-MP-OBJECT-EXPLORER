// Phase 14 conversion — validasi Windows (CDP 9222).
// Fixture CW-XML + DDS sidecar dibuat script di temp sendiri lalu
// dihapus: open -> inspect -> analisis kompatibilitas -> preview
// hasil -> ekspor DFF/TXD/COL ke folder temp -> konflik ekspor kedua
// (Phase 8) -> batch -> benchmark sintetis. --sample memakai path
// GTA V nyata Bent (read-only; ekspor tetap ke folder temp script).
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, parseFlags, runMain, waitFor, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase14-conversion.mjs — validasi konversi Phase 14 (CDP)
Usage: npm run validate:phase14-conversion [-- flags]
Flags:
  --sample <path>     Path file/folder GTA V nyata (default: fixture temp)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
Hasil: validation/phase14-conversion-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  sample: { type: "string", default: "" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase14-conversion", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: sample=${flags.sample || "(fixture temp)"}; route #/gta5, open, inspect, convertInspect, convertExport, konflik, batch, benchmark, screenshot.`);
  process.exit(0);
}

const FIXTURE_XML = `<?xml version="1.0"?>
<Drawable><Name>validate_house</Name>
<BoundingBoxMin x="-1" y="-1" z="0"/><BoundingBoxMax x="1" y="1" z="2"/>
<ShaderGroup><TextureDictionary>
<Item><Name>wall</Name><Width value="4"/><Height value="4"/><MipLevels value="1"/><Format>D3DFMT_DXT1</Format></Item>
</TextureDictionary><Shaders>
<Item><Name>default</Name><FileName>default.sps</FileName>
<Parameters><Item name="DiffuseSampler" type="Texture"><Name>wall</Name></Item></Parameters>
</Item></Shaders></ShaderGroup>
<DrawableModelsHigh><Item><HasSkin value="0"/><Geometries><Item>
<ShaderIndex value="0"/>
<VertexBuffer><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
<Data>-1 -1 0 0 0 1 255 255 255 255 0 0
1 -1 0 0 0 1 255 255 255 255 1 0
1 1 0 0 0 1 255 255 255 255 1 1
-1 1 0 0 0 1 255 255 255 255 0 1</Data></VertexBuffer>
<IndexBuffer><Data>0 1 2 0 2 3</Data></IndexBuffer>
</Item></Geometries></Item></DrawableModelsHigh>
<Bounds type="Box"><BoxMin x="-1" y="-1" z="0"/><BoxMax x="1" y="1" z="2"/></Bounds>
</Drawable>`;

function ddsDxt1Red() {
  const b = Buffer.alloc(128 + 8);
  b.write("DDS ", 0, "ascii");
  b.writeUInt32LE(4, 12);
  b.writeUInt32LE(4, 16);
  b.writeUInt32LE(1, 28);
  b.writeUInt32LE(0x4, 80);
  b.write("DXT1", 84, "ascii");
  b.set([0x00, 0xf8, 0x1f, 0x00, 0, 0, 0, 0], 128);
  return b;
}

await runMain("validate-phase14-conversion", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let screenshot = null;
  let tempDir = null;
  try {
    await cdp.eval(`window.location.hash = "#/gta5"`);
    await waitFor(cdp, `Boolean(window.__objectExplorerGta5?.convertInspect)`, 20000, "hook konversi Phase 14")
      .catch(() => {
        throw new PrereqError(
          "hook konversi tidak ada — build aplikasi belum memuat Phase 14. Build ulang lalu ulangi. Tanpa laporan.",
        );
      });

    tempDir = mkdtempSync(join(tmpdir(), "phase14-validate-"));
    let target = flags.sample;
    if (!target) {
      writeFileSync(join(tempDir, "validate_house.ydr.xml"), FIXTURE_XML);
      writeFileSync(join(tempDir, "wall.dds"), ddsDxt1Red());
      target = tempDir;
    }
    const exportDir = join(tempDir, "export");
    const batchDir = join(tempDir, "batch");
    notes.push(`target=${target} (${flags.sample ? "sampel nyata Bent" : "fixture sintetis temp"}) ekspor=${exportDir}`);

    const result = await cdp.eval(`(async () => {
      const d = window.__objectExplorerGta5;
      const opened = await d.openPath(${JSON.stringify(target)});
      const detail = opened.resources.length ? await d.inspectFirst() : null;
      const inspect = detail ? await d.convertInspect() : null;
      const exported = detail ? await d.convertExport(${JSON.stringify(exportDir)}) : null;
      const again = detail ? await d.convertExport(${JSON.stringify(exportDir)}) : null;
      const batch = opened.resources.length
        ? await d.convertBatch(opened.resources.map((r) => r.id), ${JSON.stringify(batchDir)})
        : null;
      const benchmark = await d.convertBenchmark();
      return {
        resources: opened.resources.length,
        detailStatus: detail?.summary.status ?? null,
        inspect: inspect ? {
          assets: inspect.assets.length,
          statuses: inspect.assets.map((a) => a.compat.status),
          metrics: inspect.assets.map((a) => a.metrics),
        } : null,
        exported: exported ? exported.assets.flatMap((a) =>
          a.files.map((f) => ({ name: f.file_name, status: f.status, roundTrip: a.roundTrip }))) : null,
        again: again ? again.assets.flatMap((a) =>
          a.files.map((f) => ({ name: f.file_name, status: f.status }))) : null,
        batch: batch ? { converted: batch.converted, failed: batch.failed, cancelled: batch.cancelled } : null,
        benchmark: benchmark.map((r) => ({
          resources: r.resources, totalMs: r.totalMs, failures: r.failures, vertices: r.vertices,
        })),
        conversion: d.conversionState(),
        panelPresent: [...document.querySelectorAll(".panel-title")]
          .some((n) => n.textContent.includes("Konversi GTA V")),
      };
    })()`);
    notes.push(`hasil=${JSON.stringify(result)}`);

    checks.panelPresent = result.panelPresent === true;
    checks.resourcesListed = result.resources >= 1;
    checks.convertInspect = Boolean(result.inspect) && result.inspect.assets >= 1;
    checks.compatStatusHonest = (result.inspect?.statuses ?? []).every((s) =>
      ["CONVERTED_EXACT", "CONVERTED_APPROXIMATED", "CONVERTED_WITH_LOSS",
       "PARTIALLY_CONVERTED", "BLOCKED", "UNSUPPORTED"].includes(s));
    checks.exportAttempted = (result.exported ?? []).length >= 1;
    checks.batchRan = Boolean(result.batch) &&
      result.batch.converted + result.batch.failed + result.batch.cancelled === result.resources;
    checks.benchmarkRows = result.benchmark.length === 4 &&
      result.benchmark.every((r) => r.failures === 0);
    if (!flags.sample) {
      const m = result.inspect?.metrics?.[0];
      checks.fixtureMetrics = m?.vertices === 4 && m?.triangles === 2 &&
        m?.materials === 1 && m?.texturesWithPixels === 1;
      checks.fixturePreview = result.conversion?.lastInspect?.preview?.meshes === 1;
      checks.fixtureExportWritten = (result.exported ?? [])
        .some((f) => f.name.endsWith(".dff") && f.status === "written") &&
        existsSync(join(exportDir, "validate_house.dff"));
      checks.fixtureRoundTrip = (result.exported ?? [])
        .some((f) => f.roundTrip?.dff_vertices === 4 && f.roundTrip?.col_models === 1);
      checks.conflictOnReexport = (result.again ?? [])
        .some((f) => f.status === "conflict");
      checks.fixtureBatch = result.batch?.converted === 1;
    }

    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "phase14-conversion.png"));
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  for (const note of notes) console.log(`catatan: ${note}`);
  const report = { checks, notes, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "phase14-conversion-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
