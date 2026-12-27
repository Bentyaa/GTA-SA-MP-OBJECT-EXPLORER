// Phase 9 P9-8 regression tests: Pawn import parser (pure, headless)
// and export -> import -> export round-trip for all four targets.
// Real WebView2 dialog/file behaviour is validated on Windows by
// scripts/validate-pawn-import.mjs — not claimed here.
//
// Usage: node scripts/test-pawn-import.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-pawn-import-test-"));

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

// ---------------------------------------------------------- basic creates
{
  const r = imp.parsePawnImport(`
    #include <a_samp>
    public OnGameModeInit()
    {
        CreateObject(966, 1500.0, -2593.0, 13.5, 0.0, 0.0, 90.0);
        CreateObject(1234, 1, 2, 3, 10, 20, 30, 250.0);
        SendClientMessageToAll(-1, "halo // bukan komentar");
        return 1;
    }
  `);
  check("samp objects parsed", r.objects.length === 2, String(r.objects.length));
  check("samp transform exact",
    r.objects[0].modelId === 966 && r.objects[0].x === 1500 &&
    r.objects[0].y === -2593 && r.objects[0].rz === 90);
  check("samp draw distance param", r.objects[1].params.drawDistance === 250);
  check("unknown lines reported",
    r.skipped.some((s) => s.text.includes("#include")) &&
    r.skipped.some((s) => s.text.includes("SendClientMessageToAll")) &&
    r.skipped.some((s) => s.text.includes("return 1")),
    JSON.stringify(r.skipped));
  check("skipped lines numbered", r.skipped.every((s) => s.line >= 1));
  check("mixed params warned",
    r.warnings.some((w) => w.includes("drawDistance berbeda")));
}

{
  const r = imp.parsePawnImport(`
    CreatePlayerObject(playerid, 966, 0, 0, 0, 0, 0, 0);
    CreatePlayerObject(3, 966, 1, 0, 0, 0, 0, 0, 100.0);
    CreateDynamicObject(966, 2, 0, 0, 0, 0, 0);
    CreateDynamicObject(966, 3, 0, 0, 0, 0, 0, 5, 2, -1, 450.0, 200.0, 7, 3);
    CreateDynamicObjectEx(966, 4, 0, 0, 0, 0, 0, 300.0, 0.0, {5}, {2}, {-1}, {-1}, 0);
    CreateDynamicObjectEx(966, 5, 0, 0, 0, 0, 0, 300.0, 0.0, {5, 6}, {2}, {-1}, {-1}, 0);
  `);
  check("all create variants", r.objects.length === 6, JSON.stringify(r.skipped));
  check("playerid variable kept", r.objects[0].params.playerId === "playerid");
  check("player literal kept", r.objects[1].params.playerId === 3);
  check("streamer defaults absent", eq(r.objects[2].params, {}));
  check("streamer params exact",
    r.objects[3].params.worldId === 5 && r.objects[3].params.streamDistance === 450 &&
    r.objects[3].params.areaId === 7 && r.objects[3].params.priority === 3);
  check("ex single arrays flattened",
    r.objects[4].params.worldId === 5 && r.objects[4].params.interiorId === 2);
  check("ex multi arrays kept + warned",
    eq(r.objects[5].params.worlds, [5, 6]) &&
    r.warnings.some((w) => w.includes("array multi-nilai")));
}

// --------------------------------------------------------------- materials
{
  const r = imp.parsePawnImport(`
    new gate = CreateDynamicObject(966, 0, 0, 0, 0, 0, 0);
    SetDynamicObjectMaterial(gate, 0, 19379, "landjump2", "CJ_SKIP", 0xFFFF0000);
    SetDynamicObjectMaterialText(gate, 1, "EVOSTATE\\nP9", 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 1);
    SetDynamicObjectMaterial(gate, 0, -1, "", "", 0xFF00FF00);
    SetDynamicObjectMaterial(unknownHandle, 0, -1, "", "", 0);
    new arr[2];
    arr[1] = CreateObject(1234, 1, 1, 1, 0, 0, 0);
    SetObjectMaterial(arr[1], 2, 0, "", "", 0);
  `);
  check("material objects", r.objects.length === 2, JSON.stringify(r.skipped));
  check("material calls counted", r.materialCalls === 4, String(r.materialCalls));
  const gate = r.objects[0];
  check("slot replaced by later call",
    gate.materials.length === 2 && gate.materials[0].modelId === -1 &&
    gate.materials[0].colorARGB === 0xff00ff00);
  check("replacement warned", r.warnings.some((w) => w.includes("ditimpa")));
  check("text slot exact",
    gate.materials[1].kind === "text" && gate.materials[1].text === "EVOSTATE\nP9" &&
    gate.materials[1].textAlignment === 1);
  check("unknown handle skipped",
    r.skipped.some((s) => s.reason.includes("tidak terhubung")));
  check("array handle connected", r.objects[1].materials.length === 1);
}

{
  const r = imp.parsePawnImport(`
    new a = CreateObject(966, 0, 0, 0, 0, 0, 0);
    SetObjectMaterialText(a, "Halo", 0);
    new b = CreatePlayerObject(playerid, 966, 1, 0, 0, 0, 0, 0);
    SetPlayerObjectMaterial(playerid, b, 0, -1, "", "", 0);
    SetPlayerObjectMaterialText(playerid, b, "Teks", 1, OBJECT_MATERIAL_SIZE_256x128);
  `);
  check("material defaults applied",
    r.objects[0].materials[0].materialSize === 90 &&
    r.objects[0].materials[0].fontFace === "Arial" &&
    r.objects[0].materials[0].bold === true);
  check("player material order",
    r.objects[1].materials.length === 2 &&
    r.objects[1].materials[1].materialSize === 90);
}

// --------------------------------------------------------- honest rejection
{
  const r = imp.parsePawnImport(`
    new Float:x = 10.0;
    CreateObject(966, x, 0, 0, 0, 0, 0);
    CreateObject(modelid, 0, 0, 0, 0, 0, 0);
    CreateObject(0, 0, 0, 0, 0, 0, 0);
    CreateObject(-5, 0, 0, 0, 0, 0, 0);
    CreateObject(966, 0, 0);
    CreateObject(966, 0, 0, 0, 0, 0, 0)
    CreateObject(1234, 1, 1, 1, 0, 0, 0)
    new c = CreateObject(966, 2, 2, 2, 0, 0, 0);
    SetObjectMaterial(c, 99, -1, "", "", 0);
    SetObjectMaterial(c, 0, 19379, "", "", 0);
  `);
  check("only literal valid objects imported", r.objects.length === 3,
    JSON.stringify(r.objects.map((o) => o.line)));
  check("variable coordinate rejected",
    r.skipped.some((s) => s.reason.includes("x bukan literal")));
  check("variable model rejected",
    r.skipped.some((s) => s.reason.includes("modelid bukan literal")));
  check("model 0 rejected", r.skipped.some((s) => s.reason.includes("modelid 0")));
  check("negative model rejected", r.skipped.some((s) => s.reason.includes("modelid -5")));
  check("arg count rejected", r.skipped.some((s) => s.reason.includes("argumen")));
  check("missing semicolons still parsed",
    r.objects.some((o) => o.modelId === 1234));
  check("invalid slot rejected",
    r.skipped.some((s) => s.reason.includes("slot harus")));
  check("missing txd rejected",
    r.skipped.some((s) => s.reason.includes("txdName kosong")));
}

// ------------------------------------------------------------- round-trip
const fixtureItems = [
  {
    instanceId: "a", instanceName: "Gate Alpha", modelId: 966, modelName: "bar_gatebar01",
    entryName: "bar_gatebar01.dff", x: 1500.125, y: -2593.5, z: 13.25,
    rx: 0, ry: 0, rz: 90, sx: 1, sy: 1, sz: 1, visible: true, groupName: "Bandara",
    materials: [
      { slot: 0, kind: "texture", modelId: 19379, txdName: "landjump2", textureName: "CJ_SKIP", colorARGB: 0xffff0000 },
      {
        slot: 1, kind: "text", modelId: -1, txdName: "", textureName: "", colorARGB: 0,
        text: "EVOSTATE \"P9\"\nBaris 2", materialSize: 90, fontFace: "Arial",
        fontSize: 24, bold: true, fontColorARGB: 0xffffffff, backColorARGB: 0,
        textAlignment: 1,
      },
    ],
  },
  {
    instanceId: "b", instanceName: "Gate Beta", modelId: 1234, modelName: "model_b",
    entryName: "model_b.dff", x: 1510, y: -2593.5, z: 13.25,
    rx: 10, ry: 20, rz: 30, sx: 1, sy: 1, sz: 1, visible: true, groupName: "Bandara",
    materials: [],
  },
  {
    instanceId: "c", instanceName: "Solo", modelId: 19379, modelName: "model_c",
    entryName: "model_c.dff", x: -10.5, y: 20.25, z: 3,
    rx: 0, ry: 0, rz: 270, sx: 1, sy: 1, sz: 1, visible: true, groupName: "",
    materials: [
      { slot: 3, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0xff00ff00 },
    ],
  },
];

function callLines(code) {
  return code.split(/\r?\n/).filter((l) =>
    /^(new obj_\d+ = )?(CreateObject|CreatePlayerObject|CreateDynamicObjectEx?|Set(Player|Dynamic)?ObjectMaterial(Text)?)\(/.test(l));
}

for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
  const options = {
    target, precision: 3, comments: true, groupComments: true,
    sceneName: "Round Trip", playerId: 0, drawDistance: 250,
    worldId: 5, interiorId: 2, streamerPlayerId: -1,
    streamDistance: 450, streamerDrawDistance: 200, areaId: 7, priority: 3,
  };
  const first = pawn.exportPawn(fixtureItems, options);
  const imported = imp.parsePawnImport(first.code);
  check(`round-trip ${target} objects`, imported.objects.length === 3,
    JSON.stringify(imported.skipped));
  check(`round-trip ${target} names/groups`,
    imported.objects[0].instanceName === "Gate Alpha" &&
    imported.objects[0].groupName === "Bandara" &&
    imported.objects[2].groupName === "");
  check(`round-trip ${target} materials`,
    imported.objects[0].materials.length === 2 &&
    imported.objects[0].materials[1].text === "EVOSTATE \"P9\"\nBaris 2" &&
    imported.objects[2].materials[0].slot === 3);
  check(`round-trip ${target} suggested target`,
    imported.suggestedExport?.target === target);
  const reItems = imported.objects.map((o, i) => ({
    instanceId: `r${i}`, instanceName: o.instanceName ?? `Object ${i + 1}`,
    modelId: o.modelId, modelName: fixtureItems[i].modelName,
    entryName: fixtureItems[i].entryName,
    x: o.x, y: o.y, z: o.z, rx: o.rx, ry: o.ry, rz: o.rz,
    sx: 1, sy: 1, sz: 1, visible: true, groupName: o.groupName,
    materials: o.materials,
  }));
  const second = pawn.exportPawn(reItems, {
    ...options, ...imported.suggestedExport, comments: true, groupComments: true,
  });
  check(`round-trip ${target} call lines identical`,
    eq(callLines(first.code), callLines(second.code)),
    `\n${callLines(first.code).join("\n")}\n---\n${callLines(second.code).join("\n")}`);
}

// --------------------------------------------------------------- miscellany
{
  const empty = imp.parsePawnImport("  \n// hanya komentar\n");
  check("empty source", empty.objects.length === 0 && empty.skipped.length === 0);
  check("comment counted", empty.commentLines === 1);

  const hex = imp.parsePawnImport("CreateObject(0x3C6, 0b1010, -0.5, .25, 0, 0, 0);");
  check("hex/binary literals",
    hex.objects[0]?.modelId === 966 && hex.objects[0]?.x === 10 && hex.objects[0]?.z === 0.25);

  const crlf = imp.parsePawnImport("CreateObject(966, 0, 0, 0, 0, 0, 0);\r\nCreateObject(1234, 1, 1, 1, 0, 0, 0);");
  check("CRLF lines", crlf.objects.length === 2 && crlf.objects[1].line === 2);
}

console.log(`test-pawn-import: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
