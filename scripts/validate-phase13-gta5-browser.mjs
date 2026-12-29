// P13-3/P13-5/P13-6 GTA V Asset Browser — validasi Windows (CDP 9222).
// Membuktikan di WebView2 nyata: route GTA V terpisah terbuka, folder
// fixture CW-XML (dibuat script di temp sendiri, dihapus setelahnya)
// terdaftar dengan status/counts, inspect menghasilkan deep parse +
// preview geometri Three, buka kedua kena cache fingerprint.
// --sample <path> memakai path GTA V nyata pilihan Bent (read-only).
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, parseFlags, runMain, waitFor, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase13-gta5-browser.mjs — validasi GTA V Browser (CDP)
Usage: npm run validate:phase13-gta5-browser [-- flags]
Flags:
  --sample <path>     Path file/folder GTA V nyata (default: fixture temp)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
Hasil: validation/phase13-gta5-browser-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  sample: { type: "string", default: "" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase13-gta5-browser", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: sample=${flags.sample || "(fixture temp)"}; route #/gta5, open, inspect, preview, cache hit, screenshot.`);
  process.exit(0);
}

const FIXTURE_XML = `<?xml version="1.0"?>
<Drawable>
  <Name>validate_house</Name>
  <BoundingSphereCenter x="0" y="0" z="0"/><BoundingSphereRadius value="2"/>
  <BoundingBoxMin x="-1" y="-1" z="0"/><BoundingBoxMax x="1" y="1" z="2"/>
  <ShaderGroup><Shaders>
    <Item><Name>default</Name><FileName>default.sps</FileName>
      <Parameters><Item name="DiffuseSampler" type="Texture"><Name>house_diffuse</Name></Item></Parameters>
    </Item>
  </Shaders></ShaderGroup>
  <DrawableModelsHigh>
    <Item><HasSkin value="false"/><BoneIndex value="0"/>
      <Geometries><Item>
        <ShaderIndex value="0"/>
        <VertexBuffer><Layout type="GTAV1"><Position/><Normal/><Colour0/><TexCoord0/></Layout>
        <Data>
-1 -1 0 0 0 1 255 255 255 255 0 0
1 -1 0 0 0 1 255 255 255 255 1 0
1 1 0 0 0 1 255 255 255 255 1 1
-1 1 0 0 0 1 255 255 255 255 0 1
        </Data></VertexBuffer>
        <IndexBuffer><Data>0 1 2 0 2 3</Data></IndexBuffer>
      </Item></Geometries>
    </Item>
  </DrawableModelsHigh>
</Drawable>`;

await runMain("validate-phase13-gta5-browser", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let screenshot = null;
  let tempDir = null;
  try {
    await cdp.eval(`window.location.hash = "#/gta5"`);
    await waitFor(cdp, `Boolean(window.__objectExplorerGta5)`, 20000, "hook __objectExplorerGta5")
      .catch(() => {
        throw new PrereqError(
          "hook GTA V tidak ada — build aplikasi belum memuat Phase 13. Build ulang lalu ulangi. Tanpa laporan.",
        );
      });

    let target = flags.sample;
    if (!target) {
      tempDir = mkdtempSync(join(tmpdir(), "gta5-validate-"));
      writeFileSync(join(tempDir, "validate_house.ydr.xml"), FIXTURE_XML);
      target = tempDir;
    }
    notes.push(`target=${target} (${flags.sample ? "sampel nyata Bent" : "fixture sintetis temp"})`);

    const first = await cdp.eval(`(async () => {
      const d = window.__objectExplorerGta5;
      const opened = await d.openPath(${JSON.stringify(target)});
      const detail = opened.resources.length ? await d.inspectFirst() : null;
      return {
        rootKind: opened.rootKind,
        resources: opened.resources.map((r) => ({
          name: r.relativePath, kind: r.kind, status: r.status, counts: r.counts,
        })),
        graphNodes: opened.graph.nodes.length,
        cacheHits: opened.cacheHits,
        detail: detail ? {
          status: detail.summary.status,
          hasDeep: Boolean(detail.deep),
          hasSegment: Boolean(detail.segment),
          fromCache: detail.fromCache,
        } : null,
        state: d.state(),
        navSeparated: [...document.querySelectorAll(".nav-label")]
          .some((n) => n.textContent.includes("GTA V")),
        canvas: Boolean(document.querySelector("canvas")),
      };
    })()`);
    notes.push(`resources=${JSON.stringify(first.resources)}`);
    notes.push(`state=${JSON.stringify(first.state)}`);
    checks.routeSeparated = first.navSeparated === true;
    checks.resourcesListed = first.resources.length >= 1;
    checks.inspectReturned = Boolean(first.detail);
    checks.canvasPresent = first.canvas === true;
    if (!flags.sample) {
      // Fixture expectations are exact; real samples vary honestly.
      checks.fixtureCounts = first.resources[0]?.counts.vertices === 4 &&
        first.resources[0]?.counts.triangles === 2 &&
        first.resources[0]?.counts.materials === 1;
      checks.deepPreview = first.detail?.hasDeep === true &&
        first.state.detail?.preview?.meshes === 1 &&
        first.state.detail?.preview?.vertices === 4;
    } else {
      checks.sampleHonest = ["PARTIALLY_SUPPORTED", "HEADER_ONLY", "UNSUPPORTED",
        "UNVERIFIED", "MALFORMED", "FULLY_SUPPORTED"].includes(first.detail?.status);
    }

    const second = await cdp.eval(`(async () => {
      const opened = await window.__objectExplorerGta5.openPath(${JSON.stringify(target)});
      return { cacheHits: opened.cacheHits, cacheVersion: opened.cacheVersion };
    })()`);
    notes.push(`buka kedua cacheHits=${second.cacheHits} v${second.cacheVersion}`);
    checks.cacheHitOnReopen = second.cacheHits >= 1;

    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "phase13-gta5-browser.png"));
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  for (const note of notes) console.log(`catatan: ${note}`);
  const report = { checks, notes, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "phase13-gta5-browser-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
