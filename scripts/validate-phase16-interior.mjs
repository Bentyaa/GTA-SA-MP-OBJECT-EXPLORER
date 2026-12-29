// Phase 16 interior conversion — validasi Windows (CDP 9222).
// Fixture MLO sintetis 2 room (archetype asli UNVERIFIED) + shell
// drawable XML + DDS sidecar dibuat di temp: analyze -> export
// (DFF/TXD/COL+manifest+pawn) -> round-trip -> batch -> benchmark.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, parseFlags, runMain, waitFor, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase16-interior.mjs — validasi konversi interior Phase 16 (CDP)
Usage: npm run validate:phase16-interior [-- flags]
Flags:
  --sample <path>     Path folder MLO GTA V nyata (default: fixture temp)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
Hasil: validation/phase16-interior-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  sample: { type: "string", default: "" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase16-interior", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: sample=${flags.sample || "(fixture temp)"}; route #/gta5, interiorAnalyze, interiorExport ke temp, manifest+pawn+round-trip, batch, benchmark, screenshot.`);
  process.exit(0);
}

const FIXTURE_YTYP = `<?xml version="1.0"?>
<CMapTypes><archetypes><Item type="CMloArchetypeDef">
<bbMin x="-10" y="-10" z="0"/><bbMax x="10" y="10" z="6"/>
<name>validate_interior16</name><textureDictionary>validate_txd</textureDictionary>
<drawableDictionary>validate_interior16</drawableDictionary>
<physicsDictionary>validate_interior16</physicsDictionary>
<assetName>validate_interior16</assetName><mloFlags value="0"/>
<entities>
<Item type="CEntityDef"><archetypeName>shell</archetypeName><guid value="1"/>
<position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/>
<scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/><extensions/></Item>
<Item type="CEntityDef"><archetypeName>shell</archetypeName><guid value="2"/>
<position x="3" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/>
<scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/><extensions/></Item>
<Item type="CEntityDef"><archetypeName>ghost_prop</archetypeName><guid value="3"/>
<position x="-3" y="2" z="0"/><rotation x="0" y="0" z="0" w="1"/>
<scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/><extensions/></Item>
</entities>
<rooms>
<Item type="CMloRoomDef"><name>living</name>
<bbMin x="-5" y="-5" z="0"/><bbMax x="5" y="5" z="3"/>
<portalCount value="1"/><attachedObjects>0 2</attachedObjects></Item>
<Item type="CMloRoomDef"><name>kitchen</name>
<bbMin x="5" y="-5" z="0"/><bbMax x="10" y="5" z="3"/>
<portalCount value="1"/><attachedObjects>1</attachedObjects></Item>
</rooms>
<portals><Item type="CMloPortalDef">
<roomFrom value="0"/><roomTo value="1"/>
<corners><Item>5, -0.5, 0</Item><Item>5, 0.5, 0</Item>
<Item>5, 0.5, 2.2</Item><Item>5, -0.5, 2.2</Item></corners>
<attachedObjects></attachedObjects></Item></portals>
</Item></archetypes><name>validate_types16</name></CMapTypes>`;

const SHELL_XML = `<?xml version="1.0"?>
<Drawable><Name>shell</Name>
<BoundingBoxMin x="-1" y="-1" z="0"/><BoundingBoxMax x="1" y="1" z="2"/>
<ShaderGroup><TextureDictionary>
<Item><Name>wall</Name><Width value="4"/><Height value="4"/><MipLevels value="1"/><Format>D3DFMT_DXT1</Format></Item>
</TextureDictionary><Shaders>
<Item><Name>wall_mat</Name><FileName>default.sps</FileName><Parameters>
<Item name="DiffuseSampler" type="Texture"><Name>wall</Name></Item>
</Parameters></Item>
</Shaders></ShaderGroup>
<DrawableModelsHigh><Item><HasSkin value="0"/><Geometries>
<Item><ShaderIndex value="0"/><VertexBuffer><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
<Data>-1 -1 0 0 0 1 255 255 255 255 0 0
1 -1 0 0 0 1 255 255 255 255 1 0
1 1 0 0 0 1 255 255 255 255 1 1
-1 1 0 0 0 1 255 255 255 255 0 1</Data></VertexBuffer>
<IndexBuffer><Data>0 1 2 0 2 3</Data></IndexBuffer></Item>
</Geometries></Item></DrawableModelsHigh>
<Bounds type="Composite"><Children>
<Item type="GeometryBVH"><Vertices>-1, -1, 0
1, -1, 0
1, 1, 0
-1, 1, 0</Vertices><Polygons>
<Triangle v1="0" v2="1" v3="2"/>
<Triangle v1="0" v2="2" v3="3"/>
</Polygons></Item>
</Children></Bounds>
</Drawable>`;

function ddsDxt1() {
  const b = Buffer.alloc(136);
  b.write("DDS ", 0, "ascii");
  b.writeUInt32LE(4, 12); b.writeUInt32LE(4, 16);
  b.writeUInt32LE(1, 28); b.writeUInt32LE(0x4, 80);
  b.write("DXT1", 84, "ascii");
  b.writeUInt16LE(0xf800, 128); b.writeUInt16LE(0x001f, 130);
  return b;
}

await runMain("validate-phase16-interior", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let screenshot = null;
  let tempDir = null;
  try {
    await cdp.eval(`window.location.hash = "#/gta5"`);
    await waitFor(cdp, `Boolean(window.__objectExplorerGta5?.interiorAnalyze)`, 20000, "hook interior Phase 16")
      .catch(() => {
        throw new PrereqError(
          "hook interior tidak ada — build aplikasi belum memuat Phase 16. Build ulang lalu ulangi. Tanpa laporan.",
        );
      });
    tempDir = mkdtempSync(join(tmpdir(), "phase16-validate-"));
    let target = flags.sample;
    if (!target) {
      writeFileSync(join(tempDir, "validate.ytyp.xml"), FIXTURE_YTYP);
      writeFileSync(join(tempDir, "shell.ydr.xml"), SHELL_XML);
      writeFileSync(join(tempDir, "wall.dds"), ddsDxt1());
      target = tempDir;
    }
    const outDir = join(tempDir, "out");
    notes.push(`target=${target} (${flags.sample ? "sampel nyata Bent" : "fixture sintetis temp"}) out=${outDir}`);
    const result = await cdp.eval(`(async () => {
      const d = window.__objectExplorerGta5;
      const analysis = await d.interiorAnalyze(${JSON.stringify(target)});
      const exported = await d.interiorExport(${JSON.stringify(target)}, ${JSON.stringify(outDir)});
      const batch = await d.interiorBatch([${JSON.stringify(target)}], ${JSON.stringify(join(tempDir, "batch"))});
      const bench = await d.interiorBenchmark();
      return {
        state: d.interiorState(),
        rooms: analysis.rooms.length, objects: analysis.budget.object_count,
        unresolved: analysis.budget.unresolved_entities,
        overall: analysis.overall_status,
        written: exported.files.filter((f) => f.status === "written").map((f) => f.file_name),
        roundTripOk: exported.roundTripOk, pawnFile: exported.pawnFile,
        manifestNewIds: exported.manifest.map((m) => m.newModelId),
        batchConverted: batch.converted, benchRows: bench.length,
        benchFailures: bench.reduce((n, r) => n + r.failures, 0),
      };
    })()`);
    notes.push(`hasil=${JSON.stringify(result)}`);
    checks.panelPresent = result.state.panelPresent === true;
    checks.analyzed = result.state.analyzed === true && result.rooms >= 1;
    checks.exportWritten = result.written.some((f) => f.endsWith(".dff"))
      && result.written.some((f) => f.endsWith("_manifest.json"));
    checks.roundTripOk = result.roundTripOk === true;
    checks.pawnGenerated = Boolean(result.pawnFile)
      && existsSync(join(outDir, result.pawnFile))
      && readFileSync(join(outDir, result.pawnFile), "utf8").includes("AddSimpleModel(-1,");
    checks.negativeNewIds = result.manifestNewIds
      .filter((id) => id !== null).every((id) => id < 0);
    checks.batchConverted = result.batchConverted >= 1;
    checks.benchmark = result.benchRows === 4 && result.benchFailures === 0;
    if (!flags.sample) {
      checks.fixtureRooms = result.rooms === 2 && result.objects === 2
        && result.unresolved === 1;
    }
    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "phase16-interior.png"));
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  for (const note of notes) console.log(`catatan: ${note}`);
  const report = { checks, notes, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "phase16-interior-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
