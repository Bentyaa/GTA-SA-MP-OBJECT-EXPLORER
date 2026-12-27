// Unit tests for src/studio/pawn.ts (Pawn exporter, pure functions).
//
// Usage: node scripts/test-pawn.mjs

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
// Bundle (not single-file transform): pawn.ts imports the pure material
// helpers from ./material since P7-2.
const js = buildSync({
  entryPoints: [resolve(__dirname, "../src/studio/pawn.ts")],
  bundle: true,
  write: false,
  format: "esm",
  target: "es2022",
}).outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const { exportPawn, formatPawnNumber, generatePawnCall, normalizePawnRotation } = mod;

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

// ------------------------------------------- P6-4: Ex area/priority (gap)
{
  const res = exportPawn([base], {
    target: "streamer-ex",
    precision: 3,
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
  check("Ex 14 args with area+priority", a.length === 14, String(a.length));
  check(
    "Ex area/priority args",
    JSON.stringify(a.slice(7)) ===
      JSON.stringify(["250.500", "400.000", "{5}", "{2}", "{7}", "{3}", "9"]),
    JSON.stringify(a.slice(7)),
  );
  const areaOnly = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, areaId: 3,
  });
  check(
    "streamer area-only still emits area+priority tail",
    argsOf(callLines(areaOnly.code)[0]).length === 14 &&
      argsOf(callLines(areaOnly.code)[0]).slice(12).join(",") === "3,0",
  );
  const priorityOnly = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, priority: -2,
  });
  check(
    "streamer priority-only emits tail (priority has no documented range)",
    argsOf(callLines(priorityOnly.code)[0]).slice(12).join(",") === "-1,-2" &&
      priorityOnly.warnings.length === 0,
    JSON.stringify(priorityOnly.warnings),
  );
}

// ---------------------------------------------- P6-4: interleaved groups
{
  const mk = (id, group) => ({ ...base, instanceId: id, instanceName: id, groupName: group });
  const res = exportPawn([mk("a1", "alpha"), mk("b1", "beta"), mk("a2", "alpha"), mk("a3", "alpha")], {
    target: "samp", precision: 3, comments: false, groupComments: true,
  });
  const headers = res.code.split(/\r?\n/).filter((l) => l.startsWith("// Group:"));
  check(
    "interleaved group headers marked as continuation, order preserved",
    JSON.stringify(headers) ===
      JSON.stringify(["// Group: alpha", "// Group: beta", "// Group: alpha (lanjutan)"]),
    JSON.stringify(headers),
  );
  check("interleaved export keeps all calls in document order", callLines(res.code).length === 4);
}

// ------------------------------------------------- P6-4: modelId 0 / bad id
{
  for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
    const res = exportPawn([{ ...base, modelId: 0 }], {
      target, precision: 3, comments: false, groupComments: false,
    });
    check(
      `modelId 0 skipped with reason (${target})`,
      res.exported === 0 && res.skipped.length === 1 && /Model ID 0/.test(res.skipped[0].reason) &&
        callLines(res.code).length === 0 && res.code.includes("// SKIPPED"),
      JSON.stringify(res.skipped),
    );
  }
  const negative = exportPawn([{ ...base, modelId: -5 }], {
    target: "samp", precision: 3, comments: false, groupComments: false,
  });
  check("negative modelId skipped", negative.exported === 0 && /negatif/.test(negative.skipped[0].reason));
  const fractional = exportPawn([{ ...base, modelId: 325.5 }], {
    target: "samp", precision: 3, comments: false, groupComments: false,
  });
  check("non-integer modelId skipped", fractional.exported === 0);
  const single = generatePawnCall({ ...base, modelId: 0 }, { target: "streamer", precision: 3 });
  check("generatePawnCall modelId 0 rejected", single.call === null && /Model ID 0/.test(single.skipReason));
}

// ------------------------------------------ P6-4: non-finite coords/rotation
{
  for (const field of ["x", "y", "z", "rx", "ry", "rz"]) {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = exportPawn([{ ...base, [field]: bad }], {
        target: "streamer", precision: 3, comments: false, groupComments: false,
      });
      check(
        `non-finite ${field} skipped, not exported as 0`,
        res.exported === 0 && res.skipped.length === 1 &&
          res.skipped[0].reason.includes(field) && callLines(res.code).length === 0 &&
          !res.code.includes("NaN") && !res.code.includes("Infinity"),
        JSON.stringify(res.skipped),
      );
    }
  }
  const mixed = exportPawn([base, { ...base, instanceId: "bad", x: Number.NaN }], {
    target: "samp", precision: 3, comments: false, groupComments: false,
  });
  check("valid object still exports beside non-finite skip", mixed.exported === 1 && mixed.skipped.length === 1);
  let threw = false;
  try {
    formatPawnNumber(Number.NaN, 3);
  } catch {
    threw = true;
  }
  check("formatPawnNumber throws on non-finite instead of returning 0", threw);
  check("formatPawnNumber huge value has no exponential notation", formatPawnNumber(1e21, 3) === "1000000000000000000000.000", formatPawnNumber(1e21, 3));
}

// ------------------------------------- P6-4: non-finite global parameters
{
  const cases = [
    ["player", { playerId: Number.NaN }],
    ["player", { playerId: Number.POSITIVE_INFINITY }],
    ["samp", { drawDistance: Number.NaN }],
    ["streamer", { worldId: Number.NaN }],
    ["streamer", { interiorId: Number.NaN }],
    ["streamer", { streamerPlayerId: Number.POSITIVE_INFINITY }],
    ["streamer", { areaId: Number.NaN }],
    ["streamer", { priority: Number.NaN }],
    ["streamer", { streamDistance: Number.NaN }],
    ["streamer", { streamerDrawDistance: Number.NEGATIVE_INFINITY }],
    ["streamer-ex", { areaId: Number.POSITIVE_INFINITY }],
    ["streamer-ex", { priority: Number.NaN }],
  ];
  for (const [target, extra] of cases) {
    let message = "";
    try {
      exportPawn([base], { target, precision: 3, comments: false, groupComments: false, ...extra });
    } catch (error) {
      message = String(error.message ?? error);
    }
    check(
      `non-finite parameter throws clear error (${target} ${Object.keys(extra)[0]})`,
      /bukan angka finite/.test(message) && !message.includes("NaN"),
      message,
    );
  }
  const irrelevant = exportPawn([base], {
    target: "samp", precision: 3, comments: false, groupComments: false,
    worldId: Number.NaN, priority: Number.NaN,
  });
  check(
    "parameters the target does not use are not validated/emitted",
    irrelevant.exported === 1 && !irrelevant.code.includes("NaN"),
  );
}

// ------------------------------------------------ P6-4: negative distances
{
  const staticRes = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, streamDistance: -1,
  });
  const a = argsOf(callLines(staticRes.code)[0]);
  check(
    "negative streamdistance exported as static with recorded note",
    a[10] === "-1.000" && staticRes.warnings.some((w) => /static/.test(w)) &&
      staticRes.code.includes("// WARNING"),
    JSON.stringify(staticRes.warnings),
  );
  const staticEx = exportPawn([base], {
    target: "streamer-ex", precision: 3, comments: false, groupComments: false, streamDistance: -1,
  });
  check(
    "Ex negative streamdistance exported as static with note",
    argsOf(callLines(staticEx.code)[0])[7] === "-1.000" &&
      staticEx.warnings.some((w) => /static/.test(w)),
  );
  const drawNeg = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, streamerDrawDistance: -5,
  });
  check(
    "streamer negative drawdistance replaced by 0.000 with warning",
    argsOf(callLines(drawNeg.code)[0])[11] === "0.000" &&
      drawNeg.warnings.some((w) => /streamerDrawDistance/.test(w) && /belum terverifikasi/.test(w)),
    JSON.stringify(drawNeg.warnings),
  );
  for (const target of ["samp", "player"]) {
    const res = exportPawn([base], {
      target, precision: 3, comments: false, groupComments: false, drawDistance: -5,
    });
    const expectedArgs = target === "samp" ? 7 : 8;
    check(
      `${target} negative drawDistance omitted with warning`,
      argsOf(callLines(res.code)[0]).length === expectedArgs &&
        res.warnings.some((w) => /drawDistance/.test(w) && /belum terverifikasi/.test(w)),
      JSON.stringify(res.warnings),
    );
  }
  const zeroStream = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, streamDistance: 0,
  });
  check("streamDistance 0 exported with unverified warning",
    argsOf(callLines(zeroStream.code)[0])[10] === "0.000" &&
      zeroStream.warnings.some((w) => /streamDistance 0/.test(w)));
  const farStream = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, streamDistance: 700,
  });
  check("streamDistance > 600 warns about cell distance",
    farStream.warnings.some((w) => /600/.test(w)));
}

// ------------------------------------------------ P6-4: skipInvisible=false
{
  const hidden = { ...base, instanceId: "h", visible: false };
  const kept = exportPawn([hidden], {
    target: "samp", precision: 3, comments: false, groupComments: false, skipInvisible: false,
  });
  check("skipInvisible=false exports hidden object", kept.exported === 1 && kept.skipped.length === 0);
  const dropped = exportPawn([hidden], {
    target: "samp", precision: 3, comments: false, groupComments: false, skipInvisible: true,
  });
  check("skipInvisible=true skips hidden object", dropped.exported === 0 && dropped.skipped.length === 1);
}

// ----------------------------------------------------- P6-4: MAX_OBJECTS
{
  const many = (n) =>
    Array.from({ length: n }, (_, i) => ({ ...base, instanceId: `o${i}`, instanceName: `o${i}` }));
  const atLimit = exportPawn(many(1000), {
    target: "samp", precision: 3, comments: false, groupComments: false,
  });
  check("1000 samp objects: no MAX_OBJECTS warning",
    atLimit.exported === 1000 && !atLimit.warnings.some((w) => /MAX_OBJECTS/.test(w)));
  for (const target of ["samp", "player"]) {
    const over = exportPawn(many(1001), {
      target, precision: 3, comments: false, groupComments: false,
    });
    check(`1001 ${target} objects: MAX_OBJECTS warning recorded`,
      over.exported === 1001 && over.warnings.some((w) => /MAX_OBJECTS 1000/.test(w)) &&
        over.code.includes("MAX_OBJECTS"));
  }
  const streamerOver = exportPawn(many(1001), {
    target: "streamer", precision: 3, comments: false, groupComments: false,
  });
  check("1001 streamer objects: no MAX_OBJECTS warning (dynamic pool)",
    !streamerOver.warnings.some((w) => /MAX_OBJECTS/.test(w)));
}

// ---------------------------------------------------------- P6-4: header
{
  const res = exportPawn([base], { target: "streamer-ex", precision: 3, comments: true, groupComments: true });
  const lines = res.code.split(/\r?\n/);
  const idx = (re) => lines.findIndex((l) => re.test(l));
  check(
    "header separates include section from OnGameModeInit section in order",
    idx(/Bagian 1: include/) > -1 &&
      idx(/Bagian 1: include/) < idx(/^#include <streamer>$/) &&
      idx(/^#include <streamer>$/) < idx(/Bagian 2: panggilan objek/) &&
      idx(/Bagian 2: panggilan objek/) < idx(/^CreateDynamicObjectEx\(/),
    res.code.slice(0, 600),
  );
  check("header states material+text exported per target, collision not",
    /Material: slot tekstur\+warna diekspor sebagai SetDynamicObjectMaterial, slot teks sebagai SetDynamicObjectMaterialText/.test(res.code) &&
      /Collision toggle belum didukung/.test(res.code) &&
      !/Material-text dan collision/.test(res.code));
  check("header states Ex arrays are singleton / params global",
    /array Ex selalu satu elemen/.test(res.code) && /bersifat global/.test(res.code));
  check("include appears exactly once",
    lines.filter((l) => l.startsWith("#include")).length === 1);

  const player = exportPawn([base], {
    target: "player", precision: 3, comments: false, groupComments: false, playerId: 4,
  });
  check("player header documents retained literal playerid",
    /playerid ditulis sebagai literal 4/.test(player.code) &&
      callLines(player.code)[0].startsWith("CreatePlayerObject(4,"));
  const samp = exportPawn([base], { target: "samp", precision: 3, comments: false, groupComments: false });
  check("samp header include section uses a_samp",
    samp.code.includes("#include <a_samp>") && /Bagian 2/.test(samp.code));
}

// ------------------------------------------- P6-4: rotation normalization
{
  check("normalizePawnRotation wraps", normalizePawnRotation(-90) === 270 &&
    normalizePawnRotation(720) === 0 && normalizePawnRotation(360) === 0 &&
    normalizePawnRotation(45) === 45);
  const res = exportPawn([{ ...base, rx: -90, ry: 720, rz: 359.9996 }], {
    target: "samp", precision: 3, comments: false, groupComments: false,
  });
  const a = argsOf(callLines(res.code)[0]);
  check("rotation normalized in output (incl. rounded 360 wraps to 0)",
    a[4] === "270.000" && a[5] === "0.000" && a[6] === "0.000", JSON.stringify(a));
  check("rotation normalization recorded as warning",
    res.warnings.some((w) => /rotasi dinormalisasi/.test(w)));
  const clean = exportPawn([base], { target: "samp", precision: 3, comments: false, groupComments: false });
  check("in-range rotation produces no warning", clean.warnings.length === 0);
}

// --------------------------------- P6-4: range/truncation/precision notes
{
  const far = exportPawn([{ ...base, x: 4000 }], {
    target: "samp", precision: 3, comments: false, groupComments: false,
  });
  check("far-outside-map coordinate warns but exports",
    far.exported === 1 && far.warnings.some((w) => /di luar batas map/.test(w)));
  const ranges = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false,
    worldId: -2, interiorId: 300, streamerPlayerId: -2, areaId: -2,
  });
  check("out-of-documented-range ids warn without invented rejection",
    ranges.exported === 1 &&
      ["worldId", "interiorId", "streamerPlayerId", "areaId"].every((name) =>
        ranges.warnings.some((w) => w.includes(name))),
    JSON.stringify(ranges.warnings));
  const interiorOk = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, interiorId: 255,
  });
  check("interiorId 255 within documented range: no warning", interiorOk.warnings.length === 0);
  const truncated = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false,
    worldId: 1.9, priority: 2.7,
  });
  const ta = argsOf(callLines(truncated.code)[0]);
  check("non-integer parameters truncated with recorded warnings",
    ta[7] === "1" && ta[13] === "2" &&
      truncated.warnings.filter((w) => /dipotong/.test(w)).length === 2,
    JSON.stringify(truncated.warnings));
  const p0 = exportPawn([base], { target: "samp", precision: 0, comments: false, groupComments: false });
  check("precision 0 warns about integer rounding",
    p0.warnings.some((w) => /presisi 0/.test(w)));
  const pClamp = exportPawn([base], { target: "samp", precision: 9, comments: false, groupComments: false });
  check("clamped precision warns", pClamp.warnings.some((w) => /presisi 9/.test(w)));
  const pBad = exportPawn([base], {
    target: "samp", precision: Number.NaN, comments: false, groupComments: false,
  });
  check("non-finite precision falls back to 3 with warning, no invalid literal",
    pBad.warnings.some((w) => /presisi/.test(w)) && !pBad.code.includes("NaN") &&
      argsOf(callLines(pBad.code)[0])[1] === "1234.500");
  const scaleBad = exportPawn([{ ...base, sx: Number.NaN }], {
    target: "samp", precision: 3, comments: false, groupComments: false,
  });
  check("non-finite scale warns, exports without scale, no invalid literal",
    scaleBad.exported === 1 && scaleBad.warnings.some((w) => /skala bukan angka finite/.test(w)) &&
      !scaleBad.code.includes("NaN"));
}

// ------------------------------- P6-4: one generator, viewer == Studio
{
  for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
    const studio = exportPawn([base], { target, precision: 3, comments: false, groupComments: false });
    const single = generatePawnCall(base, { target, precision: 3 });
    check(`shared generator call equals Studio call (${target})`,
      single.call === callLines(studio.code)[0], `${single.call} vs ${callLines(studio.code)[0]}`);
  }
  // Viewer context: precision 3, playerIdMode "variable", defaults.
  const viewerStreamer = generatePawnCall(base, { target: "streamer", precision: 3, playerIdMode: "variable" });
  check("viewer streamer default draw distance unified to 0.000 (was 300.0)",
    viewerStreamer.call ===
      "CreateDynamicObject(325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000, -1, -1, -1, 300.000, 0.000);",
    viewerStreamer.call);
  const viewerPlayer = generatePawnCall(base, { target: "player", precision: 3, playerIdMode: "variable" });
  const studioPlayer = generatePawnCall(base, { target: "player", precision: 3 });
  check("viewer player uses playerid variable, Studio literal 0 (explicit context)",
    viewerPlayer.call.startsWith("CreatePlayerObject(playerid, 325,") &&
      studioPlayer.call.startsWith("CreatePlayerObject(0, 325,") &&
      viewerPlayer.call.replace("playerid", "0") === studioPlayer.call);
  const viewerSource = readFileSync(resolve(__dirname, "../src/views/viewer.ts"), "utf8");
  check("viewer.ts has no duplicate Pawn call template left",
    viewerSource.includes("generatePawnCall") &&
      !/Create(Object|PlayerObject|DynamicObject)\(\$\{/.test(viewerSource) &&
      !viewerSource.includes("300.0, 300.0"));
  const studioSource = readFileSync(resolve(__dirname, "../src/views/studio.ts"), "utf8");
  check("studio dialog states material+text exported, collision not",
    /Material tekstur\+warna dan teks diekspor/.test(studioSource) &&
      /collision belum didukung/.test(studioSource) &&
      !/material-text\/collision belum didukung/.test(studioSource));
}

// --------------------------------------------- P6-4: no invalid literals
{
  const scenarios = [
    exportPawn(items, { target: "streamer", precision: 3, comments: true, groupComments: true }),
    exportPawn([{ ...base, modelId: 0 }, { ...base, x: Number.NaN }, { ...base, sx: Number.NaN }], {
      target: "samp", precision: 3, comments: true, groupComments: true,
    }),
    exportPawn([base], {
      target: "streamer", precision: 3, comments: false, groupComments: false,
      streamDistance: -1, streamerDrawDistance: -5, interiorId: 999,
    }),
  ];
  check("no NaN/Infinity/undefined literal in any export output",
    scenarios.every((r) => !/NaN|Infinity|undefined/.test(r.code)));
}


// --------------------------------------------- P7-2: material texture+color
{
  const mat = (slot, modelId, txdName, textureName, colorARGB) =>
    ({ slot, modelId, txdName, textureName, colorARGB });
  const withMat = {
    ...base,
    materials: [
      mat(2, 19379, "mattextures", "wallbrick", 0xff112233),
      mat(0, -1, "", "", 0x80ff0000),
      mat(1, 0, "", "", 0),
    ],
  };
  const plain = { ...base, instanceId: "plain", instanceName: "Plain" };

  // Per-target function + parameter order (audit §5.1), slots sorted,
  // handle captured only for the material object, numbering sequential.
  const expectedMaterialLines = {
    samp: [
      "SetObjectMaterial(obj_1, 0, -1, \"\", \"\", 0x80FF0000);",
      "SetObjectMaterial(obj_1, 1, 0, \"\", \"\", 0);",
      "SetObjectMaterial(obj_1, 2, 19379, \"mattextures\", \"wallbrick\", 0xFF112233);",
    ],
    player: [
      "SetPlayerObjectMaterial(0, obj_1, 0, -1, \"\", \"\", 0x80FF0000);",
      "SetPlayerObjectMaterial(0, obj_1, 1, 0, \"\", \"\", 0);",
      "SetPlayerObjectMaterial(0, obj_1, 2, 19379, \"mattextures\", \"wallbrick\", 0xFF112233);",
    ],
    streamer: [
      "SetDynamicObjectMaterial(obj_1, 0, -1, \"\", \"\", 0x80FF0000);",
      "SetDynamicObjectMaterial(obj_1, 1, 0, \"\", \"\", 0);",
      "SetDynamicObjectMaterial(obj_1, 2, 19379, \"mattextures\", \"wallbrick\", 0xFF112233);",
    ],
    "streamer-ex": [
      "SetDynamicObjectMaterial(obj_1, 0, -1, \"\", \"\", 0x80FF0000);",
      "SetDynamicObjectMaterial(obj_1, 1, 0, \"\", \"\", 0);",
      "SetDynamicObjectMaterial(obj_1, 2, 19379, \"mattextures\", \"wallbrick\", 0xFF112233);",
    ],
  };
  for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
    const res = exportPawn([plain, withMat, { ...withMat, instanceId: "m2", instanceName: "Second" }],
      { target, precision: 3, comments: false, groupComments: false });
    const lines = res.code.split(/\r?\n/);
    const materialLines = lines.filter((l) => /^Set(Player)?(Dynamic)?ObjectMaterial\(/.test(l));
    check(`material lines exact + slot order (${target})`,
      JSON.stringify(materialLines.slice(0, 3)) === JSON.stringify(expectedMaterialLines[target]),
      JSON.stringify(materialLines.slice(0, 3)));
    check(`second material object gets obj_2 (${target})`,
      materialLines.length === 6 && materialLines[3].includes("obj_2"));
    check(`handle capture only on material objects (${target})`,
      lines.filter((l) => /^new obj_\d+ = Create/.test(l)).length === 2 &&
        lines.some((l) => /^Create/.test(l)));
    check(`material header names target function (${target})`,
      res.code.includes("diekspor sebagai " +
        (target === "samp" ? "SetObjectMaterial" : target === "player" ? "SetPlayerObjectMaterial" : "SetDynamicObjectMaterial")) &&
        res.code.includes("slot teks sebagai " +
          (target === "samp" ? "SetObjectMaterialText" : target === "player" ? "SetPlayerObjectMaterialText" : "SetDynamicObjectMaterialText")));
  }

  // Player variable mode: playerid leads both create and material calls.
  const playerVar = exportPawn([withMat],
    { target: "player", precision: 3, comments: false, groupComments: false, playerIdMode: "variable" });
  check("player variable mode material order",
    playerVar.code.includes("new obj_1 = CreatePlayerObject(playerid, 325,") &&
      playerVar.code.includes("SetPlayerObjectMaterial(playerid, obj_1, 0, -1,"));

  // Escaping: quote/backslash in names cannot break the Pawn string.
  const escaped = exportPawn(
    [{ ...base, materials: [mat(0, 100, 'tx"d\\x', 'te"x', 0xffffffff)] }],
    { target: "samp", precision: 3, comments: false, groupComments: false });
  check("pawn string escaping for txd/texture",
    escaped.code.includes('SetObjectMaterial(obj_1, 0, 100, "tx\\"d\\\\x", "te\\"x", 0xFFFFFFFF);'),
    escaped.code.split(/\r?\n/).find((l) => l.startsWith("SetObjectMaterial")));

  // Invalid material data: object exported, material lines withheld,
  // warning recorded (never emitted, never silently dropped).
  const invalidCases = [
    ["duplicate slot", [mat(0, 100, "a", "b", 0), mat(0, 101, "a", "c", 0)]],
    ["slot 16", [mat(16, 100, "a", "b", 0)]],
    ["slot -1", [mat(-1, 100, "a", "b", 0)]],
    ["modelId -2", [mat(0, -2, "", "", 0)]],
    ["empty txd for source model", [mat(0, 100, "", "b", 0)]],
    ["empty texture for source model", [mat(0, 100, "a", "  ", 0)]],
    ["color above ARGB", [mat(0, -1, "", "", 0x100000000)]],
    ["color negative", [mat(0, -1, "", "", -1)]],
    ["color non-integer", [mat(0, -1, "", "", 1.5)]],
  ];
  for (const [name, materials] of invalidCases) {
    const res = exportPawn([{ ...base, materials }],
      { target: "streamer", precision: 3, comments: false, groupComments: false });
    check(`invalid material withheld + warned (${name})`,
      res.exported === 1 && !res.code.includes("SetDynamicObjectMaterial(") &&
        !res.code.includes("new obj_") &&
        res.warnings.some((w) => /material tidak diekspor/.test(w)),
      JSON.stringify(res.warnings));
  }

  // Empty/absent materials: no handle, no material lines.
  for (const materials of [undefined, []]) {
    const res = exportPawn([{ ...base, materials }],
      { target: "samp", precision: 3, comments: false, groupComments: false });
    check(`no material => plain call (materials=${JSON.stringify(materials)})`,
      !res.code.includes("new obj_") && !/SetObjectMaterial\(obj_/.test(res.code));
  }

  // Byte-identical proof vs the pre-P7-2 exporter: the same two-object
  // scene without materials produces identical call lines on every target,
  // and the full streamer output differs only in the one header line that
  // P7-2 intentionally rewrote (material is now supported).
  const baselineItems = [
    base,
    { ...base, instanceId: "b", instanceName: "Bat", modelId: 336, modelName: "bat", x: 0, y: 0, z: 0, rz: 0, sx: 1.5 },
  ];
  const baselineCalls = {
    "samp": [
        "CreateObject(325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000);",
        "CreateObject(336, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000);"
    ],
    "player": [
        "CreatePlayerObject(0, 325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000);",
        "CreatePlayerObject(0, 336, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000);"
    ],
    "streamer": [
        "CreateDynamicObject(325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000, -1, -1, -1, 300.000, 0.000);",
        "CreateDynamicObject(336, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, -1, -1, -1, 300.000, 0.000);"
    ],
    "streamer-ex": [
        "CreateDynamicObjectEx(325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);",
        "CreateDynamicObjectEx(336, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);"
    ]
};
  for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
    const res = exportPawn(baselineItems,
      { target, precision: 3, comments: true, groupComments: true, sceneName: "Dermaga" });
    check(`no-material call lines byte-identical to pre-P7-2 (${target})`,
      JSON.stringify(callLines(res.code)) === JSON.stringify(baselineCalls[target]),
      JSON.stringify(callLines(res.code)));
  }
  const streamerFull = exportPawn(baselineItems,
    { target: "streamer", precision: 3, comments: true, groupComments: true, sceneName: "Dermaga" });
  check("no-material full output identical except rewritten material header line (P7-2/P7-3)",
    streamerFull.code === "// GTA SA-MP Object Explorer \u2014 Mapping Studio\r\n// Scene: Dermaga\r\n// Target: CreateDynamicObject (streamer) (streamer)\r\n// Objects: exported 2, skipped 0, warnings 1\r\n// Material: slot tekstur+warna diekspor sebagai SetDynamicObjectMaterial, slot teks sebagai SetDynamicObjectMaterialText (objek bermaterial menangkap handle obj_<n>; modelId sumber 0 = alpha, -1 = warna saja, warna ARGB, 0 = warna lama; teks maks 2048, fontSize maks 255). Collision toggle belum didukung ekspor ini.\r\n// Catatan streamer: world/interior/player/area/priority bersifat global untuk semua objek ekspor ini.\r\n// --- Bagian 1: include \u2014 taruh di atas file gamemode, di luar fungsi apa pun ---\r\n#include <streamer>\r\n// --- Bagian 2: panggilan objek \u2014 tempel di dalam OnGameModeInit (atau callback init lain), JANGAN tempel #include di atas ke dalam fungsi ---\r\n\r\n// Group: gate\r\n// Flower A \u2014 flowera\r\nCreateDynamicObject(325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000, -1, -1, -1, 300.000, 0.000);\r\n// Bat \u2014 bat [scale preview-only]\r\nCreateDynamicObject(336, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, -1, -1, -1, 300.000, 0.000);\r\n\r\n// --- Catatan export (0 dilewati, 1 peringatan) ---\r\n// WARNING [Bat] skala (1.500, 1.000, 1.000) tidak didukung CreateDynamicObject (streamer) \u2014 diekspor tanpa skala\r\n",
    streamerFull.code);
}

// --------------------------------------------- P7-3: material-text
{
  const txt = (slot, patch = {}) => ({
    slot, kind: "text", modelId: -1, txdName: "", textureName: "", colorARGB: 0,
    text: "Halo EVOSTATE", materialSize: 90, fontFace: "Arial", fontSize: 24,
    bold: true, fontColorARGB: 0xffffffff, backColorARGB: 0, textAlignment: 0,
    ...patch,
  });
  const mat = (slot, modelId, txdName, textureName, colorARGB) =>
    ({ slot, modelId, txdName, textureName, colorARGB });
  // Mixed kinds, unsorted input: slot order wins, one handle.
  const withText = {
    ...base,
    materials: [
      txt(2, { text: "Baris 2", materialSize: 140, fontFace: "Verdana", fontSize: 255,
        bold: false, fontColorARGB: 0xff112233, backColorARGB: 0x80000000, textAlignment: 1 }),
      mat(0, -1, "", "", 0x80ff0000),
      txt(1),
    ],
  };
  const plain = { ...base, instanceId: "plain2", instanceName: "Plain2" };
  // Exact lines per target: samp/player text BEFORE slot, streamer slot
  // BEFORE text (audit §5.1); player playerid leads.
  const expectedTextLines = {
    samp: [
      'SetObjectMaterialText(obj_1, "Halo EVOSTATE", 1, 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128',
      'SetObjectMaterialText(obj_1, "Baris 2", 2, 140, "Verdana", 255, 0, 0xFF112233, 0x80000000, 1); // OBJECT_MATERIAL_SIZE_512x512',
    ],
    player: [
      'SetPlayerObjectMaterialText(0, obj_1, "Halo EVOSTATE", 1, 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128',
      'SetPlayerObjectMaterialText(0, obj_1, "Baris 2", 2, 140, "Verdana", 255, 0, 0xFF112233, 0x80000000, 1); // OBJECT_MATERIAL_SIZE_512x512',
    ],
    streamer: [
      'SetDynamicObjectMaterialText(obj_1, 1, "Halo EVOSTATE", 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128',
      'SetDynamicObjectMaterialText(obj_1, 2, "Baris 2", 140, "Verdana", 255, 0, 0xFF112233, 0x80000000, 1); // OBJECT_MATERIAL_SIZE_512x512',
    ],
    "streamer-ex": [
      'SetDynamicObjectMaterialText(obj_1, 1, "Halo EVOSTATE", 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128',
      'SetDynamicObjectMaterialText(obj_1, 2, "Baris 2", 140, "Verdana", 255, 0, 0xFF112233, 0x80000000, 1); // OBJECT_MATERIAL_SIZE_512x512',
    ],
  };
  for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
    const res = exportPawn([plain, withText],
      { target, precision: 3, comments: false, groupComments: false });
    const lines = res.code.split(/\r?\n/);
    const textLines = lines.filter((l) => /^Set(Player)?(Dynamic)?ObjectMaterialText\(/.test(l));
    check(`material-text lines exact + param order (${target})`,
      JSON.stringify(textLines) === JSON.stringify(expectedTextLines[target]),
      JSON.stringify(textLines));
    check(`mixed kinds share one handle, slot order (${target})`,
      lines.filter((l) => /^new obj_\d+ = Create/.test(l)).length === 1 &&
        lines.findIndex((l) => /ObjectMaterial\(/.test(l) && !/MaterialText/.test(l)) <
          lines.findIndex((l) => /ObjectMaterialText\(/.test(l)));
    check(`texture slot not regressed beside text (${target})`,
      lines.some((l) => /ObjectMaterial\((0, )?obj_1, 0, -1, "", "", 0x80FF0000\);/.test(l)));
  }
  // Player variable mode leads create + material-text.
  const playerVar = exportPawn([withText],
    { target: "player", precision: 3, comments: false, groupComments: false, playerIdMode: "variable" });
  check("player variable mode material-text order",
    playerVar.code.includes('SetPlayerObjectMaterialText(playerid, obj_1, "Halo EVOSTATE", 1,'));
  // Escaping: quote, backslash, newline, CR, tab escaped; percent literal.
  const escaped = exportPawn(
    [{ ...base, materials: [txt(0, { text: 'a"b\\c\nd\re\tf 100% %s', fontFace: 'Ar"ial' })] }],
    { target: "samp", precision: 3, comments: false, groupComments: false });
  check("pawn escaping text/font (quote/backslash/newline/CR/tab, % literal)",
    escaped.code.includes(
      'SetObjectMaterialText(obj_1, "a\\"b\\\\c\\nd\\re\\tf 100% %s", 0, 90, "Ar\\"ial", 24, 1, 0xFFFFFFFF, 0, 0);'),
    escaped.code.split(/\r?\n/).find((l) => l.startsWith("SetObjectMaterialText")));
  // Non-ASCII: exported raw UTF-8 + recorded warning, not silently mangled.
  const nonAscii = exportPawn(
    [{ ...base, materials: [txt(0, { text: "Kafé — buka" })] }],
    { target: "streamer", precision: 3, comments: false, groupComments: false });
  check("non-ASCII text exported raw + warning recorded",
    nonAscii.code.includes('"Kafé — buka"') &&
      nonAscii.warnings.some((w) => /non-ASCII/.test(w) && /UTF-8/.test(w)),
    JSON.stringify(nonAscii.warnings));
  // Boundaries exported; over-limit withheld + warned, never truncated.
  const atLimit = exportPawn(
    [{ ...base, materials: [txt(0, { text: "a".repeat(2048), fontSize: 255 })] }],
    { target: "samp", precision: 3, comments: false, groupComments: false });
  check("text 2048 + fontSize 255 exported in full",
    atLimit.code.includes(`"${"a".repeat(2048)}"`) && atLimit.warnings.length === 0);
  const invalidText = [
    ["text 2049", txt(0, { text: "a".repeat(2049) }), /2049 karakter/],
    ["text 2050 bytes", txt(0, { text: "é".repeat(1025) }), /2050 byte/],
    ["fontSize 256", txt(0, { fontSize: 256 }), /fontSize/],
    ["materialSize 91", txt(0, { materialSize: 91 }), /materialSize/],
    ["alignment 3", txt(0, { textAlignment: 3 }), /textAlignment/],
    ["empty font", txt(0, { fontFace: " " }), /fontFace/],
    ["duplicate across kinds", null, /duplikat/],
  ];
  for (const [name, slot, reason] of invalidText) {
    const materials = slot ? [slot] : [mat(0, -1, "", "", 0), txt(0)];
    const res = exportPawn([{ ...base, materials }],
      { target: "streamer", precision: 3, comments: false, groupComments: false });
    check(`invalid text withheld + warned (${name})`,
      res.exported === 1 && !res.code.includes("SetDynamicObjectMaterialText(") &&
        !res.code.includes("new obj_") &&
        res.warnings.some((w) => /material tidak diekspor/.test(w) && reason.test(w)),
      JSON.stringify(res.warnings));
  }
  // Defaults: a bare text slot exports documented defaults explicitly.
  const bare = exportPawn(
    [{ ...base, materials: [{ slot: 5, kind: "text", modelId: -1, txdName: "", textureName: "", colorARGB: 0, text: "X" }] }],
    { target: "samp", precision: 3, comments: false, groupComments: false });
  check("bare text slot exports documented defaults",
    bare.code.includes('SetObjectMaterialText(obj_1, "X", 5, 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0);'));
}

// ------------------------------------------- P7-6: extreme finite inputs
{
  const { PAWN_CELL_MIN, PAWN_CELL_MAX, PAWN_FLOAT_MAX } = mod;
  check("cell/float bounds exported exact",
    PAWN_CELL_MIN === -2147483648 && PAWN_CELL_MAX === 2147483647 &&
      PAWN_FLOAT_MAX === 3.4028234663852886e38);

  // formatPawnNumber itself never yields Infinity.000.
  for (const v of [1e308, -1e308, PAWN_FLOAT_MAX * 2]) {
    let message = "";
    try { formatPawnNumber(v, 3); } catch (e) { message = String(e.message ?? e); }
    check(`formatPawnNumber rejects beyond Float max (${v})`,
      /Float Pawn finite terbesar/.test(message) && !message.includes("Infinity.000"), message);
  }
  check("formatPawnNumber at Float max stays finite digits",
    /^[0-9]+\.000$/.test(formatPawnNumber(PAWN_FLOAT_MAX, 3)),
    formatPawnNumber(PAWN_FLOAT_MAX, 3).slice(0, 48));

  // Per-object extreme transform: skipped with reason, neighbour exports,
  // no Infinity literal anywhere (all targets, every field).
  for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
    for (const field of ["x", "y", "z", "rx", "ry", "rz"]) {
      const res = exportPawn([base, { ...base, instanceId: "ext", [field]: 1e308 }],
        { target, precision: 3, comments: false, groupComments: false });
      check(`1e308 ${field} skipped with reason (${target})`,
        res.exported === 1 && res.skipped.length === 1 &&
          res.skipped[0].reason.includes(field) &&
          /Float Pawn finite terbesar/.test(res.skipped[0].reason) &&
          !/Infinity|NaN/.test(res.code),
        JSON.stringify(res.skipped));
    }
  }
  const singleExtreme = generatePawnCall({ ...base, x: -1e308 }, { target: "samp", precision: 3 });
  check("generatePawnCall 1e308 rejected with reason",
    singleExtreme.call === null && /ekstrem/.test(singleExtreme.skipReason));
  // Large but representable coordinate: exported (far-map warning only,
  // no invented API bound), digits not exponential/Infinity.
  const farButFloat = exportPawn([{ ...base, x: 1e30 }],
    { target: "samp", precision: 3, comments: false, groupComments: false });
  check("1e30 coordinate exported as digits with far-map warning",
    farButFloat.exported === 1 &&
      argsOf(callLines(farButFloat.code)[0])[1] === `${"1"}${"0".repeat(30)}.000` &&
      farButFloat.warnings.some((w) => /di luar batas map/.test(w)) &&
      !/Infinity|e\+/.test(callLines(farButFloat.code)[0]),
    callLines(farButFloat.code)[0]);
  // Extreme scale: warning shows raw value, never Infinity, no throw.
  const scaleExtreme = exportPawn([{ ...base, sx: 1e308 }],
    { target: "samp", precision: 3, comments: false, groupComments: false });
  check("1e308 scale warns raw, exports without scale, no Infinity",
    scaleExtreme.exported === 1 &&
      scaleExtreme.warnings.some((w) => w.includes("1e+308")) &&
      !scaleExtreme.code.includes("Infinity"),
    JSON.stringify(scaleExtreme.warnings));

  // Global float parameters beyond Float max: rejected like non-finite.
  for (const [target, extra] of [
    ["samp", { drawDistance: 1e308 }],
    ["player", { drawDistance: -1e308 }],
    ["streamer", { streamDistance: 1e308 }],
    ["streamer", { streamerDrawDistance: 1e308 }],
    ["streamer-ex", { streamDistance: -1e308 }],
  ]) {
    let message = "";
    try {
      exportPawn([base], { target, precision: 3, comments: false, groupComments: false, ...extra });
    } catch (e) { message = String(e.message ?? e); }
    check(`extreme float parameter rejected (${target} ${Object.keys(extra)[0]})`,
      /Float Pawn finite terbesar/.test(message) && /ekspor dibatalkan/.test(message), message);
  }

  // Integer cell bound: at-bound exported verbatim, beyond rejected.
  const atCell = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false,
    worldId: PAWN_CELL_MAX, interiorId: 2, streamerPlayerId: PAWN_CELL_MIN,
    areaId: PAWN_CELL_MAX, priority: PAWN_CELL_MIN,
  });
  const ca = argsOf(callLines(atCell.code)[0]);
  check("integer params at cell bounds exported verbatim",
    ca[7] === String(PAWN_CELL_MAX) && ca[9] === String(PAWN_CELL_MIN) &&
      ca[12] === String(PAWN_CELL_MAX) && ca[13] === String(PAWN_CELL_MIN),
    JSON.stringify(ca));
  for (const [target, extra] of [
    ["player", { playerId: PAWN_CELL_MAX + 1 }],
    ["player", { playerId: PAWN_CELL_MIN - 1 }],
    ["streamer", { worldId: 1e20 }],
    ["streamer", { interiorId: PAWN_CELL_MAX + 1 }],
    ["streamer", { streamerPlayerId: PAWN_CELL_MIN - 1 }],
    ["streamer", { areaId: PAWN_CELL_MAX + 1 }],
    ["streamer", { priority: PAWN_CELL_MIN - 1 }],
    ["streamer-ex", { priority: 1e20 }],
  ]) {
    let message = "";
    try {
      exportPawn([base], { target, precision: 3, comments: false, groupComments: false, ...extra });
    } catch (e) { message = String(e.message ?? e); }
    check(`integer parameter beyond cell rejected (${target} ${Object.keys(extra)[0]})`,
      /cell Pawn 32-bit/.test(message) && /ekspor dibatalkan/.test(message), message);
  }
  // Truncation into range stays truncation+warning, not rejection.
  const truncIntoCell = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false,
    worldId: PAWN_CELL_MAX + 0.9,
  });
  check("2147483647.9 truncates into cell with warning",
    argsOf(callLines(truncIntoCell.code)[0])[7] === String(PAWN_CELL_MAX) &&
      truncIntoCell.warnings.some((w) => /dipotong/.test(w)));

  // modelId: beyond cell skipped; large in-cell exported (upper API
  // bound unverified, not invented); material source modelId likewise.
  const bigModel = exportPawn([{ ...base, modelId: PAWN_CELL_MAX + 1 }],
    { target: "samp", precision: 3, comments: false, groupComments: false });
  check("modelId beyond cell skipped with reason",
    bigModel.exported === 0 && /cell Pawn 32-bit/.test(bigModel.skipped[0].reason) &&
      callLines(bigModel.code).length === 0);
  const largeInCell = exportPawn([{ ...base, modelId: 100000 }],
    { target: "samp", precision: 3, comments: false, groupComments: false });
  check("modelId 100000 (in cell, API bound unverified) exported, no invented rejection",
    largeInCell.exported === 1 && argsOf(callLines(largeInCell.code)[0])[0] === "100000");
  const bigMaterial = exportPawn(
    [{ ...base, materials: [{ slot: 0, modelId: PAWN_CELL_MAX + 1, txdName: "a", textureName: "b", colorARGB: 0 }] }],
    { target: "samp", precision: 3, comments: false, groupComments: false });
  check("material source modelId beyond cell withheld + warned",
    bigMaterial.exported === 1 && !bigMaterial.code.includes("SetObjectMaterial(") &&
      bigMaterial.warnings.some((w) => /material tidak diekspor/.test(w) && /cell Pawn 32-bit/.test(w)),
    JSON.stringify(bigMaterial.warnings));

  // Rounding to zero: streamdistance -0.0001 / +0.0001 at precision 3,
  // and -0.4 at precision 0; -1 stays static without rounding warning.
  for (const [sd, precision, label] of [[-0.0001, 3, "-0.0001 p3"], [0.0001, 3, "0.0001 p3"], [-0.4, 0, "-0.4 p0"]]) {
    const res = exportPawn([base], {
      target: "streamer", precision, comments: false, groupComments: false, streamDistance: sd,
    });
    check(`streamDistance ${label} rounding-to-zero warned`,
      Number(argsOf(callLines(res.code)[0])[10]) === 0 &&
        res.warnings.some((w) => /streamDistance .* ter-rounding menjadi 0/.test(w)) &&
        !res.warnings.some((w) => /menjadi static resmi/.test(w)),
      JSON.stringify(res.warnings));
  }
  const tinyNegative = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, streamDistance: -0.0001,
  });
  check("tiny negative streamDistance warning names lost static behaviour",
    tinyNegative.warnings.some((w) => /perilaku static streamer .* hilang/.test(w)));
  const stillStatic = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, streamDistance: -0.001,
  });
  check("streamDistance -0.001 stays static, no rounding warning",
    argsOf(callLines(stillStatic.code)[0])[10] === "-0.001" &&
      stillStatic.warnings.some((w) => /static/.test(w)) &&
      !stillStatic.warnings.some((w) => /ter-rounding/.test(w)));
  const zeroExact = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false, streamDistance: 0,
  });
  check("streamDistance exact 0 keeps unverified warning only",
    zeroExact.warnings.length === 1 && /streamDistance 0 belum terverifikasi/.test(zeroExact.warnings[0]));
  // Draw distances rounding to zero (0 = default, not tiny distance).
  const tinyDraw = exportPawn([base], {
    target: "samp", precision: 3, comments: false, groupComments: false, drawDistance: 0.0001,
  });
  check("drawDistance 0.0001 rounding-to-zero warned",
    argsOf(callLines(tinyDraw.code)[0])[7] === "0.000" &&
      tinyDraw.warnings.some((w) => /drawDistance .* ter-rounding/.test(w)),
    JSON.stringify(tinyDraw.warnings));
  const tinyStreamerDraw = exportPawn([base], {
    target: "streamer", precision: 3, comments: false, groupComments: false,
    streamerDrawDistance: 0.0001,
  });
  check("streamerDrawDistance 0.0001 rounding-to-zero warned",
    tinyStreamerDraw.warnings.some((w) => /streamerDrawDistance .* ter-rounding/.test(w)));
  const normalDraw = exportPawn([base], {
    target: "samp", precision: 3, comments: false, groupComments: false, drawDistance: 0.001,
  });
  check("drawDistance 0.001 no rounding warning", normalDraw.warnings.length === 0);
}

// ------------------------------------------------- P7-6: header per target
{
  const samp = exportPawn([base], { target: "samp", precision: 3, comments: false, groupComments: false });
  check("samp header: a_samp named SA-MP include, open.mp replacement + unverified stated",
    samp.code.includes("#include <a_samp>") &&
      /<a_samp> adalah include SA-MP; untuk open\.mp ganti/.test(samp.code) &&
      /kompilasi open\.mp hasil ekspor ini belum terverifikasi/.test(samp.code) &&
      /Bagian 2: panggilan objek — tempel di dalam OnGameModeInit/.test(samp.code));
  const playerLiteral = exportPawn([base], {
    target: "player", precision: 3, comments: false, groupComments: false, playerId: 4,
  });
  check("player literal header: paste after that player connects, not plain OnGameModeInit",
    /Bagian 2: panggilan objek — tempel di kode yang berjalan setelah player 4 terhubung/.test(playerLiteral.code) &&
      !/Bagian 2: panggilan objek — tempel di dalam OnGameModeInit/.test(playerLiteral.code) &&
      /<a_samp> adalah include SA-MP/.test(playerLiteral.code));
  const playerVar = exportPawn([base], {
    target: "player", precision: 3, comments: false, groupComments: false, playerIdMode: "variable",
  });
  check("player variable header: OnPlayerConnect context, explicitly not OnGameModeInit",
    /Bagian 2: panggilan objek — tempel di dalam OnPlayerConnect/.test(playerVar.code) &&
      /BUKAN di OnGameModeInit yang tidak memiliki playerid/.test(playerVar.code));
  for (const target of ["streamer", "streamer-ex"]) {
    const res = exportPawn([base], { target, precision: 3, comments: false, groupComments: false });
    check(`${target} header unchanged: streamer include + OnGameModeInit, no a_samp note`,
      res.code.includes("#include <streamer>") &&
        /Bagian 2: panggilan objek — tempel di dalam OnGameModeInit \(atau callback init lain\)/.test(res.code) &&
        !res.code.includes("a_samp"));
  }
  // Normal object call lines unchanged by the header fix (all targets).
  const expectedCalls = {
    samp: "CreateObject(325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000);",
    player: "CreatePlayerObject(0, 325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000);",
    streamer: "CreateDynamicObject(325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000, -1, -1, -1, 300.000, 0.000);",
    "streamer-ex": "CreateDynamicObjectEx(325, 1234.500, -678.250, 12.750, 0.000, 0.000, 90.000, 300.000, 0.000, {-1}, {-1}, {-1}, {-1}, 0);",
  };
  for (const target of Object.keys(expectedCalls)) {
    const res = exportPawn([base], { target, precision: 3, comments: false, groupComments: false });
    check(`normal call line byte-identical after P7-6 (${target})`,
      callLines(res.code)[0] === expectedCalls[target], callLines(res.code)[0]);
  }
  const studioSource = readFileSync(resolve(__dirname, "../src/views/studio.ts"), "utf8");
  check("studio export dialog catches rejected parameters instead of stale preview",
    /Ekspor ditolak/.test(studioSource) && /lastResult = null/.test(studioSource));
}

if (failures.length > 0) {
  console.error(`pawn tests: ${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log(`pawn tests: ${passed} passed, 0 failed`);
