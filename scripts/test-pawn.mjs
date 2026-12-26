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
  check("header states material/collision unsupported",
    /Material\/collision: belum didukung/.test(res.code) && /SetDynamicObjectMaterial/.test(res.code));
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
  check("studio dialog states material/collision unsupported",
    /Material\/collision belum didukung/.test(studioSource));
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

if (failures.length > 0) {
  console.error(`pawn tests: ${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log(`pawn tests: ${passed} passed, 0 failed`);
