// Phase 10 P10-4 Stage 3 regression tests: export preset defaults,
// per-field sanitizing of untrusted data, and preset equality.
// Headless (esbuild bundle, same pattern as test-scene-check).
// Persistence (Rust/SQLite) is covered by cargo tests in
// src-tauri/src/scenes.rs; the dialog wiring is validated on Windows.
//
// Usage: node scripts/test-export-preset.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-export-preset-test-"));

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

const ep = await bundle("../src/studio/export-preset.ts", "export-preset.mjs");
const { DEFAULT_EXPORT_PRESET: D, sanitizeExportPreset, presetEquals } = ep;

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- defaults are exactly the old dialog initial state (scope "all")
check("default preset exact", eq(D, {
  scope: "all",
  target: "streamer",
  precision: 3,
  comments: true,
  groupComments: true,
  playerId: 0,
  drawDistance: 0,
  worldId: -1,
  interiorId: -1,
  streamerPlayerId: -1,
  streamDistance: 300,
  streamerDrawDistance: 0,
  areaId: -1,
  priority: 0,
  skipInvisible: true,
}), JSON.stringify(D));

// --- non-object input falls back to a fresh copy of the default
for (const raw of [null, undefined, 42, "streamer", true, [1, 2], () => {}]) {
  const out = sanitizeExportPreset(raw);
  check(`sanitize non-object ${String(raw)}`, eq(out, D) && out !== D);
}
check("sanitize {} = default", eq(sanitizeExportPreset({}), D));

// --- a fully valid preset round-trips unchanged
const valid = {
  scope: "selected",
  target: "streamer-ex",
  precision: 6,
  comments: false,
  groupComments: false,
  playerId: 7,
  drawDistance: 250.5,
  worldId: 2,
  interiorId: 3,
  streamerPlayerId: 9,
  streamDistance: 450.25,
  streamerDrawDistance: 100,
  areaId: 4,
  priority: -2,
  skipInvisible: false,
};
check("valid preset round-trips", eq(sanitizeExportPreset(valid), valid));
for (const target of ["samp", "player", "streamer", "streamer-ex"]) {
  check(`target ${target} kept`, sanitizeExportPreset({ target }).target === target);
}
for (const scope of ["all", "selected"]) {
  check(`scope ${scope} kept`, sanitizeExportPreset({ scope }).scope === scope);
}
for (const precision of [0, 3, 6]) {
  check(`precision ${precision} kept`,
    sanitizeExportPreset({ precision }).precision === precision);
}

// --- per-field fallback: one bad field never discards the rest
const mixed = sanitizeExportPreset({
  scope: "semua",
  target: "dynamic",
  precision: 7,
  comments: "yes",
  groupComments: false,
  playerId: 2147483648,
  drawDistance: Number.NaN,
  worldId: 5,
  interiorId: 1.5,
  streamerPlayerId: -2147483649,
  streamDistance: Number.POSITIVE_INFINITY,
  streamerDrawDistance: 1e39,
  areaId: "3",
  priority: 12,
  skipInvisible: 0,
  extraField: "dibuang",
});
check("mixed invalid falls back per-field", eq(mixed, {
  ...D,
  groupComments: false,
  worldId: 5,
  priority: 12,
}), JSON.stringify(mixed));
check("extra fields dropped", !("extraField" in mixed));
check("result has exactly the 15 preset fields",
  eq(Object.keys(mixed).sort(), Object.keys(D).sort()));

// --- boundary values
check("precision -1/3.5 rejected",
  sanitizeExportPreset({ precision: -1 }).precision === 3 &&
  sanitizeExportPreset({ precision: 3.5 }).precision === 3);
check("i32 edges kept",
  sanitizeExportPreset({ playerId: 2147483647 }).playerId === 2147483647 &&
  sanitizeExportPreset({ playerId: -2147483648 }).playerId === -2147483648);
check("non-integer int field rejected",
  sanitizeExportPreset({ worldId: 2.5 }).worldId === -1);
check("negative distances kept (finite Pawn Float, exporter warns)",
  sanitizeExportPreset({ streamDistance: -50 }).streamDistance === -50);
check("sanitize does not mutate input or default", (() => {
  const raw = { target: "samp" };
  const out = sanitizeExportPreset(raw);
  out.target = "player";
  return raw.target === "samp" && D.target === "streamer";
})());

// --- presetEquals
check("equals: same values", presetEquals({ ...valid }, sanitizeExportPreset(valid)));
check("equals: default vs sanitized empty", presetEquals(D, sanitizeExportPreset(null)));
for (const [field, value] of [
  ["scope", "all"], ["target", "samp"], ["precision", 0], ["comments", true],
  ["groupComments", true], ["playerId", 0], ["drawDistance", 0], ["worldId", -1],
  ["interiorId", -1], ["streamerPlayerId", -1], ["streamDistance", 300],
  ["streamerDrawDistance", 0], ["areaId", -1], ["priority", 0],
  ["skipInvisible", true],
]) {
  check(`equals: differs on ${field}`,
    !presetEquals(valid, { ...valid, [field]: value }));
}

console.log(`test-export-preset: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
