// Phase 15 MLO — validasi Windows (CDP 9222).
// Fixture MLO sintetis (skema CW-XML terbukti szio; archetype asli UNVERIFIED)
// dibuat di temp: mloLoad -> hierarchy/rooms/portals/doors -> validation ->
// preview toggles hide/isolate/portals/collision/doors. --sample path nyata.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, parseFlags, runMain, waitFor, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase15-mlo.mjs — validasi MLO Phase 15 (CDP)
Usage: npm run validate:phase14-conversion [-- flags]
Flags:
  --sample <path>     Path file/folder GTA V nyata (default: fixture temp)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
Hasil: validation/phase15-mlo-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  sample: { type: "string", default: "" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase15-mlo", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: sample=${flags.sample || "(fixture temp)"}; route #/gta5, mloLoad fixture, rooms/portals/doors/validation, preview toggles, screenshot.`);
  process.exit(0);
}

const FIXTURE_YTYP = `<?xml version="1.0"?>
<CMapTypes><archetypes><Item type="CMloArchetypeDef">
<bbMin x="-10" y="-10" z="0"/><bbMax x="10" y="10" z="6"/>
<name>validate_interior</name>
<textureDictionary>validate_txd</textureDictionary>
<drawableDictionary>validate_interior</drawableDictionary>
<physicsDictionary>validate_interior</physicsDictionary>
<assetName>validate_interior</assetName><mloFlags value="0"/>
<entities>
<Item type="CEntityDef"><archetypeName>shell</archetypeName><guid value="1"/>
<position x="0" y="0" z="0"/><rotation x="0" y="0" z="0" w="1"/>
<scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/><extensions/></Item>
<Item type="CEntityDef"><archetypeName>door1</archetypeName><guid value="2"/>
<position x="2" y="0" z="1"/><rotation x="0" y="0" z="0" w="1"/>
<scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/>
<extensions><Item type="CExtensionDefDoor">
<startsLocked value="false"/><canBreak value="true"/></Item></extensions></Item>
<Item type="CEntityDef"><archetypeName>lamp</archetypeName><guid value="3"/>
<position x="-3" y="2" z="2"/><rotation x="0" y="0" z="0" w="1"/>
<scaleXY value="1"/><scaleZ value="1"/><parentIndex value="-1"/><extensions/></Item>
</entities>
<rooms>
<Item type="CMloRoomDef"><name>limbo</name>
<bbMin x="-10" y="-10" z="0"/><bbMax x="10" y="10" z="6"/>
<portalCount value="1"/><attachedObjects>0</attachedObjects></Item>
<Item type="CMloRoomDef"><name>living</name>
<bbMin x="-5" y="-5" z="0"/><bbMax x="5" y="5" z="3"/>
<portalCount value="1"/><attachedObjects>2</attachedObjects></Item>
</rooms>
<portals><Item type="CMloPortalDef">
<roomFrom value="0"/><roomTo value="1"/>
<corners><Item>2, -0.5, 0</Item><Item>2, 0.5, 0</Item>
<Item>2, 0.5, 2.2</Item><Item>2, -0.5, 2.2</Item></corners>
<attachedObjects>1</attachedObjects></Item></portals>
</Item></archetypes><name>validate_types</name></CMapTypes>`;

await runMain("validate-phase15-mlo", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let screenshot = null;
  let tempDir = null;
  try {
    await cdp.eval(`window.location.hash = "#/gta5"`);
    await waitFor(cdp, `Boolean(window.__objectExplorerGta5?.mloLoad)`, 20000, "hook MLO Phase 15")
      .catch(() => {
        throw new PrereqError(
          "hook MLO tidak ada — build aplikasi belum memuat Phase 15. Build ulang lalu ulangi. Tanpa laporan.",
        );
      });
    tempDir = mkdtempSync(join(tmpdir(), "phase15-validate-"));
    let target = flags.sample;
    if (!target) {
      writeFileSync(join(tempDir, "validate.ytyp.xml"), FIXTURE_YTYP);
      target = tempDir;
    }
    notes.push(`target=${target} (${flags.sample ? "sampel nyata Bent" : "fixture sintetis temp"})`);
    const result = await cdp.eval(`(async () => {
      const d = window.__objectExplorerGta5;
      await d.mloLoad(${JSON.stringify(target)});
      const loaded = d.mloState();
      d.mloToggleRoom(1);
      const hidden = d.mloState();
      d.mloToggleRoom(1);
      d.mloIsolateRoom(1);
      const isolated = d.mloState();
      d.mloIsolateRoom(null);
      d.mloSetToggles({ portals: false, collision: false, doors: false });
      const toggledOff = d.mloState();
      d.mloSetToggles({ portals: true, collision: true, doors: true });
      d.mloSelect("portal:0");
      const restored = d.mloState();
      return { loaded, hidden, isolated, toggledOff, restored,
        panelPresent: [...document.querySelectorAll(".panel-title")]
          .some((n) => n.textContent.includes("Interior MLO")) };
    })()`);
    notes.push(`hasil=${JSON.stringify(result)}`);
    checks.panelPresent = result.panelPresent === true;
    checks.mloLoaded = result.loaded.loaded === true && result.loaded.interiors >= 1;
    if (!flags.sample) {
      checks.fixtureRooms = result.loaded.rooms === 2 && result.loaded.portals === 1
        && result.loaded.entities === 3 && result.loaded.doors === 1
        && result.loaded.unassigned === 1;
      checks.fixturePreview = result.loaded.preview?.roomBoxes === 2
        && result.loaded.preview?.portalQuads === 1
        && result.loaded.preview?.doorMarkers === 1;
      checks.fixtureCollision = result.loaded.collisionRefs >= 3;
      checks.fixtureValidation = Array.isArray(result.loaded.validation)
        && result.loaded.validation.some((v) => v.code === "mlo_collision_physics_unresolved");
      checks.hideRoom = result.hidden.preview?.roomBoxes === 1;
      checks.isolateRoom = result.isolated.preview?.roomBoxes === 1
        && result.isolated.view.isolatedRoom === 1;
      checks.togglesOff = result.toggledOff.preview?.portalQuads === 0
        && result.toggledOff.preview?.doorMarkers === 0;
      checks.restored = result.restored.preview?.roomBoxes === 2
        && result.restored.view.selected === "portal:0";
    }
    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "phase15-mlo.png"));
  } finally {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  }
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  for (const note of notes) console.log(`catatan: ${note}`);
  const report = { checks, notes, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "phase15-mlo-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
