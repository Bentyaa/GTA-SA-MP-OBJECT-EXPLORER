// RemoveBuilding regression tests (pure, headless): parser, exporter
// section for every target, export -> import round-trip, invalid
// entries reported (never guessed), and one-undo import/delete
// commands. Persistence (migration 0016, duplicate, draft, cascade)
// is covered by the Rust tests in src-tauri/src/scenes.rs; real
// WebView2 behaviour by scripts/validate-remove-building.mjs.
//
// Usage: node scripts/test-remove-building.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-remove-building-test-"));

function bundle(entry, name) {
  const outfile = join(tmp, name);
  buildSync({
    entryPoints: [resolve(__dirname, entry)],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    outfile,
    logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}

const imp = await bundle("../src/studio/pawn-import.ts", "pawn-import.mjs");
const pawn = await bundle("../src/studio/pawn.ts", "pawn.mjs");
const commands = await bundle("../src/studio/commands.ts", "commands.mjs");
const model = await bundle("../src/studio/model.ts", "model.mjs");

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------ parser
{
  // Texture Studio shape (Bent's HOUSE_BENT.txt pattern).
  const r = imp.parsePawnImport(`
    //Remove Buildings
    RemoveBuildingForPlayer(playerid, 706, 485.078, -172.141, 32.070, 0.250);
    new tmpobjid;
    tmpobjid = CreateDynamicObject(18766, 505.173309, -183.751953, 36.835872, 90.0, -100.0, -90.0, -1, -1, -1, 300.00, 300.00);
    SetDynamicObjectMaterial(tmpobjid, 0, 10101, "2notherbuildsfe", "Bow_church_grass_alt", 0x00000000);
  `);
  check("removal parsed", r.removeBuildings.length === 1, JSON.stringify(r.skipped));
  check("removal exact",
    eq(r.removeBuildings[0], {
      line: 3, modelId: 706, x: 485.078, y: -172.141, z: 32.07, radius: 0.25,
    }),
    JSON.stringify(r.removeBuildings[0]));
  check("objects/materials unaffected",
    r.objects.length === 1 && r.materialCalls === 1);
  check("only declaration skipped",
    r.skipped.length === 1 && r.skipped[0].text.includes("tmpobjid"),
    JSON.stringify(r.skipped));
  check("no warnings", r.warnings.length === 0, JSON.stringify(r.warnings));
}

{
  const r = imp.parsePawnImport(`
    RemoveBuildingForPlayer(3, 706, 1, 2, 3, 10.0);
    RemoveBuildingForPlayer(playerid, 0, 1, 2, 3, 10.0);
    RemoveBuildingForPlayer(playerid, 706, someX, 2, 3, 10.0);
    RemoveBuildingForPlayer(playerid, 706, 1, 2, 3, -5.0);
    RemoveBuildingForPlayer(playerid, 706, 1, 2, 3);
    new h = RemoveBuildingForPlayer(playerid, 706, 1, 2, 3, 10.0);
  `);
  check("literal playerid imported + warned",
    r.removeBuildings.length === 1 &&
    r.warnings.some((w) => w.includes("playerid literal 3")));
  check("invalid removals skipped with reasons",
    r.skipped.length === 5 &&
    r.skipped.some((s) => s.reason.includes("modelid 0")) &&
    r.skipped.some((s) => s.reason.includes("someX")) &&
    r.skipped.some((s) => s.reason.includes("radius")) &&
    r.skipped.some((s) => s.reason.includes("6 argumen")) &&
    r.skipped.some((s) => s.reason.includes("handle")),
    JSON.stringify(r.skipped));
}

// ---------------------------------------------------------- exporter
const entry = { modelId: 706, x: 485.078, y: -172.141, z: 32.07, radius: 0.25 };
const item = {
  instanceId: "a", instanceName: "Gate", modelId: 966, modelName: "bar_gatebar01",
  entryName: "bar_gatebar01.dff", x: 1500, y: -2593, z: 13.5,
  rx: 0, ry: 0, rz: 90, sx: 1, sy: 1, sz: 1, visible: true, groupName: "",
  materials: [],
};
for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
  const res = pawn.exportPawn([item], {
    target, precision: 3, comments: true, groupComments: true,
    removeBuildings: [entry],
  });
  check(`export ${target} removal line`,
    res.removeBuildingsExported === 1 &&
    res.code.includes(
      "RemoveBuildingForPlayer(playerid, 706, 485.078, -172.141, 32.070, 0.250);",
    ),
    res.code);
  check(`export ${target} honest section`,
    res.code.includes("Bagian 3: RemoveBuildingForPlayer") &&
    res.code.includes("OnPlayerConnect") &&
    res.code.includes("BUKAN streamer"));
  check(`export ${target} header count`,
    res.code.includes("removeBuilding 1"));
  // Round-trip: the exported file imports back to the same entry.
  const back = imp.parsePawnImport(res.code);
  check(`round-trip ${target}`,
    back.objects.length === 1 &&
    back.removeBuildings.length === 1 &&
    back.removeBuildings[0].modelId === 706 &&
    back.removeBuildings[0].x === 485.078 &&
    back.removeBuildings[0].radius === 0.25 &&
    !back.skipped.some((s) => s.text.includes("RemoveBuilding")),
    JSON.stringify(back.skipped));
}

{
  const none = pawn.exportPawn([item], {
    target: "streamer", precision: 3, comments: true, groupComments: true,
  });
  check("no removals: no section, count 0",
    none.removeBuildingsExported === 0 &&
    !none.code.includes("RemoveBuilding") &&
    !none.code.includes("removeBuilding"));

  const bad = pawn.exportPawn([item], {
    target: "streamer", precision: 3, comments: false, groupComments: false,
    removeBuildings: [
      entry,
      { modelId: 0, x: 0, y: 0, z: 0, radius: 1 },
      { modelId: 706, x: Number.NaN, y: 0, z: 0, radius: 1 },
      { modelId: 706, x: 0, y: 0, z: 0, radius: -1 },
    ],
  });
  check("invalid removals warned, valid exported",
    bad.removeBuildingsExported === 1 && bad.warnings.length === 3,
    JSON.stringify(bad.warnings));
}

// ----------------------------------------------------------- commands
{
  const doc = new model.SceneDoc();
  let removals = [{ id: 1, modelId: 111, x: 0, y: 0, z: 0, radius: 5 }];
  const binding = {
    get: () => removals.map((e) => ({ ...e })),
    set: (entries) => { removals = entries.map((e) => ({ ...e })); },
  };
  const importedItem = {
    instanceId: "imp-1", instanceName: "Gate", entryName: "bar_gatebar01.dff",
    modelId: 966, modelName: "bar_gatebar01", x: 1, y: 2, z: 3,
    rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1, visible: true,
    locked: false, group: "", materials: [],
  };

  const append = new commands.ImportItemsCommand(doc, [importedItem], "append", {
    ...binding,
    imported: [{ id: null, ...entry }],
  });
  append.execute();
  check("append import adds object + removal",
    doc.items.length === 1 && removals.length === 2 && removals[1].modelId === 706);
  append.undo();
  check("one undo removes both",
    doc.items.length === 0 && removals.length === 1 && removals[0].modelId === 111);
  append.execute();
  check("redo restores both", doc.items.length === 1 && removals.length === 2);

  const replace = new commands.ImportItemsCommand(doc, [], "replace", {
    ...binding,
    imported: [{ id: null, modelId: 222, x: 9, y: 9, z: 9, radius: 2 }],
  });
  replace.execute();
  check("replace swaps removals", removals.length === 1 && removals[0].modelId === 222);
  replace.undo();
  check("replace undo restores removals", removals.length === 2);

  const del = new commands.RemoveBuildingDeleteCommand(binding, 0);
  del.execute();
  check("delete entry", removals.length === 1 && removals[0].modelId === 706);
  del.undo();
  check("delete undo", removals.length === 2 && removals[0].modelId === 111);
}

console.log(`test-remove-building: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
