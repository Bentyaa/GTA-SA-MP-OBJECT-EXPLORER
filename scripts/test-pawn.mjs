// Unit tests for src/studio/pawn.ts (Pawn exporter, pure functions).
//
// Usage: node scripts/test-pawn.mjs

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(resolve(__dirname, "../src/studio/pawn.ts"), "utf8");
const js = transformSync(source, { loader: "ts", format: "esm", target: "es2022" }).code;
const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const { exportPawn, formatPawnNumber } = mod;

let passed = 0;
const failures = [];
const check = (name, ok, detail = "") => {
  if (ok) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
};

const base = {
  instanceId: "a",
  instanceName: "Flower A",
  modelId: 325,
  modelName: "flowera",
  x: 1234.5,
  y: -678.25,
  z: 12.75,
  rx: 0,
  ry: 0,
  rz: 90,
  sx: 1,
  sy: 1,
  sz: 1,
  visible: true,
  groupName: "gate",
  entryName: "flowera.dff",
};

const items = [
  base,
  { ...base, instanceId: "b", instanceName: "Bat", modelId: 336, modelName: "bat", groupName: "gate", x: 0, y: 0, z: 0, rz: 0, sx: 1.5 },
  { ...base, instanceId: "c", instanceName: "Map Bistro", modelId: null, modelName: "", entryName: "bistrobar.dff", groupName: "" },
  { ...base, instanceId: "d", instanceName: "Hidden", modelId: 1337, visible: false },
];

/** Extracts top-level call arguments from a `Foo(a, b, c);` line. */
function argsOf(line) {
  const open = line.indexOf("(");
  const close = line.lastIndexOf(")");
  const inner = line.slice(open + 1, close);
  const args = [];
  let depth = 0;
  let cur = "";
  for (const ch of inner) {
    if (ch === "{") depth += 1;
    if (ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      args.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

const callLines = (code) =>
  code.split(/\r?\n/).filter((l) => /^(CreateObject|CreatePlayerObject|CreateDynamicObject|CreateDynamicObjectEx)\(/.test(l));

// ------------------------------------------------------- streamer (default)
{
  const res = exportPawn(items, {
    target: "streamer",
    precision: 3,
    comments: true,
    groupComments: true,
    sceneName: "Dermaga",
  });
  check("streamer exported count", res.exported === 2, String(res.exported));
  check("streamer skipped count", res.skipped.length === 2, JSON.stringify(res.skipped.map((s) => s.instanceId)));
  check("streamer skipped unknown model id", res.skipped.some((s) => s.instanceId === "c" && /Model ID/.test(s.reason)));
  check("streamer skipped hidden", res.skipped.some((s) => s.instanceId === "d"));
  check(
    "streamer scale warning",
    res.warnings.length === 1 && /Bat/.test(res.warnings[0]) && /1\.500/.test(res.warnings[0]),
    JSON.stringify(res.warnings),
  );
  check("streamer include", res.code.includes("#include <streamer>"));
  check("streamer scene comment", res.code.includes("// Scene: Dermaga"));
  check("streamer group comment", res.code.includes("// Group: gate"));
  check("streamer instance comment", res.code.includes("// Flower A — flowera"));

  const calls = callLines(res.code);
  check("streamer call count", calls.length === 2, String(calls.length));
  const a = argsOf(calls[0]);
  check("CreateDynamicObject 12 args (defaults)", a.length === 12, String(a.length));
  check(
    "CreateDynamicObject args",
    JSON.stringify(a) ===
      JSON.stringify(["325", "1234.500", "-678.250", "12.750", "0.000", "0.000", "90.000", "-1", "-1", "-1", "300.000", "0.000"]),
    JSON.stringify(a),
  );
  const b = argsOf(calls[1]);
  check("second call model id", b[0] === "336" && b[1] === "0.000" && b[6] === "0.000", JSON.stringify(b));

  const again = exportPawn(items, {
    target: "streamer",
    precision: 3,
    comments: true,
    groupComments: true,
    sceneName: "Dermaga",
  });
  check("export is deterministic", again.code === res.code);
}

// ------------------------------------------------------------ streamer args
{
  const res = exportPawn([base], {
    target: "streamer",
    precision: 2,
    comments: false,
    groupComments: false,
    worldId: 5,
    interiorId: 2,
    streamerPlayerId: 7,
    streamDistance: 250.5,
    streamerDrawDistance: 400,
    areaId: 3,
    priority: 9,
  });
  const a = argsOf(callLines(res.code)[0]);
  check("CreateDynamicObject 14 args with area+priority", a.length === 14, String(a.length));
  check(
    "CreateDynamicObject streamer params",
    JSON.stringify(a.slice(7)) === JSON.stringify(["5", "2", "7", "250.50", "400.00", "3", "9"]),
    JSON.stringify(a.slice(7)),
  );
  check(
    "precision 2 applied",
    a[1] === "1234.50" && a[2] === "-678.25" && a[3] === "12.75",
    `${a[1]} ${a[2]} ${a[3]}`,
  );
}

// ------------------------------------------------------ CreateObject (samp)
{
  const res = exportPawn([base], { target: "samp", precision: 3, comments: false, groupComments: false });
  const calls = callLines(res.code);
  check("samp include", res.code.includes("#include <a_samp>"));
  check("samp single call", calls.length === 1 && calls[0].startsWith("CreateObject("), calls[0]);
  const a = argsOf(calls[0]);
  check("CreateObject 7 args without draw distance", a.length === 7, String(a.length));
  check("CreateObject model + coords", a[0] === "325" && a[1] === "1234.500" && a[6] === "90.000", JSON.stringify(a));

  const withDd = exportPawn([base], {
    target: "samp",
    precision: 3,
    comments: false,
    groupComments: false,
    drawDistance: 300,
  });
  const a2 = argsOf(callLines(withDd.code)[0]);
  check("CreateObject 8 args with draw distance", a2.length === 8 && a2[7] === "300.000", JSON.stringify(a2));
}

// --------------------------------------------------- CreatePlayerObject
{
  const res = exportPawn([base], {
    target: "player",
    precision: 3,
    comments: false,
    groupComments: false,
    playerId: 4,
  });
  const a = argsOf(callLines(res.code)[0]);
  check("CreatePlayerObject 8 args", a.length === 8, String(a.length));
  check(
    "CreatePlayerObject args",
    a[0] === "4" && a[1] === "325" && a[2] === "1234.500" && a[7] === "90.000",
    JSON.stringify(a),
  );
  const dd = exportPawn([base], {
    target: "player",
    precision: 3,
    comments: false,
    groupComments: false,
    playerId: 4,
    drawDistance: 500,
  });
  check("CreatePlayerObject with draw distance", argsOf(callLines(dd.code)[0]).length === 9);
}

// -------------------------------------------------- CreateDynamicObjectEx
{
  const res = exportPawn([base], {
    target: "streamer-ex",
    precision: 1,
    comments: false,
    groupComments: false,
    worldId: 1,
  });
  const calls = callLines(res.code);
  check("Ex single call", calls.length === 1 && calls[0].startsWith("CreateDynamicObjectEx("), calls[0]);
  const a = argsOf(calls[0]);
  check("CreateDynamicObjectEx 14 args", a.length === 14, String(a.length));
  check(
    "CreateDynamicObjectEx args",
    a[0] === "325" &&
      a[1] === "1234.5" &&
      a[7] === "300.0" &&
      a[8] === "0.0" &&
      a[9] === "{1}" &&
      a[10] === "{-1}" &&
      a[11] === "{-1}" &&
      a[12] === "{-1}" &&
      a[13] === "0",
    JSON.stringify(a),
  );
  check("CreateDynamicObjectEx includes streamer", res.code.includes("#include <streamer>"));
}

// ------------------------------------------------------- syntax sanity
{
  for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
    const res = exportPawn(items, { target, precision: 3, comments: true, groupComments: true });
    let balanced = true;
    for (const line of callLines(res.code)) {
      const open = (line.match(/\(/g) || []).length;
      const close = (line.match(/\)/g) || []).length;
      const braceOpen = (line.match(/\{/g) || []).length;
      const braceClose = (line.match(/\}/g) || []).length;
      if (open !== 1 || close !== 1 || open !== close || braceOpen !== braceClose || !line.endsWith(";")) {
        balanced = false;
        failures.push(`unbalanced call line [${target}]: ${line}`);
      }
    }
    check(`call lines well-formed (${target})`, balanced);
  }
}

// ------------------------------------------------------------- formatting
{
  check("format 3 decimals", formatPawnNumber(12.3, 3) === "12.300");
  check("format negative", formatPawnNumber(-678.25, 2) === "-678.25");
  check("format rounds", formatPawnNumber(1.23456, 3) === "1.235");
  check("no negative zero", formatPawnNumber(-0.0001, 3) === "0.000");
  check("precision 0", formatPawnNumber(1234.6, 0) === "1235");
  check("precision clamp 9 -> 6", formatPawnNumber(1.5, 9) === "1.500000");
}

if (failures.length > 0) {
  console.error(`pawn tests: ${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log(`pawn tests: ${passed} passed, 0 failed`);
