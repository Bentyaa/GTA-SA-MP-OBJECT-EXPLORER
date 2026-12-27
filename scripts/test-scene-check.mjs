// Phase 9 P9-9 regression tests: pre-export scene validation rules.
// Headless (esbuild bundle, same pattern as test-environment). The
// clickable report in WebView2 is validated on Windows by
// scripts/validate-scene-check.mjs — not claimed here.
//
// Usage: node scripts/test-scene-check.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-scene-check-test-"));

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

const sc = await bundle("../src/studio/scene-check.ts", "scene-check.mjs");
const pawn = await bundle("../src/studio/pawn.ts", "pawn.mjs");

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

let seq = 0;
function item(patch = {}) {
  seq += 1;
  return {
    instanceId: `id-${seq}`,
    instanceName: `Objek ${seq}`,
    entryName: "bar_gatebar01.dff",
    modelId: 966,
    modelName: "bar_gatebar01",
    x: 1500 + seq,
    y: -2593,
    z: 13.5,
    rx: 0,
    ry: 0,
    rz: 0,
    sx: 1,
    sy: 1,
    sz: 1,
    visible: true,
    locked: false,
    materials: [],
    materialCount: null,
    ...patch,
  };
}
const codes = (r) => r.issues.map((i) => i.code);
const byCode = (r, code) => r.issues.filter((i) => i.code === code);

// ------------------------------------------------------------- clean
{
  const r = sc.checkScene([item(), item()], { target: "streamer" });
  check("clean scene no issues", r.counts.total === 0, JSON.stringify(r.issues));
  check("clean wouldExport", r.wouldExport === 2 && r.wouldSkip === 0);
  check("streamer no invented limit", r.targetLimit === null && r.overLimitBy === 0);
  const empty = sc.checkScene([], { target: "samp" });
  check("empty scope error", codes(empty).join() === "empty-scope" && empty.counts.error === 1);
  check("empty wouldExport 0", empty.wouldExport === 0 && empty.checked === 0);
}

// ------------------------------------------------------ unknown model
{
  const r = sc.checkScene(
    [
      item({ modelId: null }),
      item({ modelId: 0 }),
      item({ modelId: -5 }),
      item({ modelId: 966.5 }),
      item({ modelId: 999999, entryName: "unknown-999999.dff", modelName: "Model 999999 (tidak dikenal)" }),
      item({ modelId: 2147483648 }),
    ],
    { target: "streamer" },
  );
  check("null model unknown-model error",
    byCode(r, "unknown-model").some((i) => i.severity === "error"));
  check("placeholder unknown warning still exports",
    byCode(r, "unknown-model").some((i) => i.severity === "warning" &&
      i.message.includes("999999")));
  check("invalid models counted", byCode(r, "invalid-model").length === 3,
    JSON.stringify(codes(r)));
  check("only placeholder would export", r.wouldExport === 1 && r.wouldSkip === 5,
    `${r.wouldExport}/${r.wouldSkip}`);

  const known = sc.checkScene([item({ modelId: 966 }), item({ modelId: 424242 })], {
    target: "streamer",
    knownModelIds: new Set([966]),
  });
  check("knownModelIds flags absent id",
    byCode(known, "unknown-model").length === 1 &&
    byCode(known, "unknown-model")[0].message.includes("424242"));
  const unchecked = sc.checkScene([item({ modelId: 424242 })], { target: "streamer" });
  check("bare numeric id not declared unknown without index check",
    byCode(unchecked, "unknown-model").length === 0);
}

// -------------------------------------------------------- coordinates
{
  const r = sc.checkScene(
    [
      item({ x: 3000, y: -3000 }),
      item({ x: 3000.001 }),
      item({ y: -4500 }),
      item({ x: Number.NaN }),
      item({ z: Number.POSITIVE_INFINITY }),
      item({ x: 1e39 }),
      item({ rz: 370, rx: -10 }),
    ],
    { target: "streamer" },
  );
  check("boundary exactly 3000 ok", byCode(r, "outside-map-boundary").length === 2,
    JSON.stringify(codes(r)));
  check("invalid coordinates error x3", byCode(r, "invalid-coordinate").length === 3);
  check("rotation normalized info", byCode(r, "rotation-normalized").length === 1 &&
    byCode(r, "rotation-normalized")[0].severity === "info");
  check("outside boundary still exports", r.wouldExport === 4 && r.wouldSkip === 3,
    `${r.wouldExport}/${r.wouldSkip}`);
}

// ----------------------------------------------------------- material
{
  const tex = (slot, patch = {}) => ({
    slot, kind: "texture", modelId: 19379, txdName: "landjump2",
    textureName: "CJ_SKIP", colorARGB: 0xffff0000, ...patch,
  });
  const r = sc.checkScene(
    [
      item({ materials: [tex(0), tex(1)], materialCount: 2 }),
      item({ materials: [tex(2)], materialCount: 2 }),
      item({ materials: [tex(0), tex(0)], materialCount: 4 }),
      item({ materials: [tex(16)], materialCount: 20 }),
      item({ materials: [tex(0, { txdName: "" })], materialCount: 2 }),
      item({ materials: [tex(0, { modelId: 2147483648 })], materialCount: 2 }),
      item({ materials: [tex(0)], materialCount: null }),
      item({ materials: [tex(1)], materialCount: undefined }),
    ],
    { target: "streamer" },
  );
  check("slot beyond model warning", byCode(r, "material-slot-beyond-model").length === 1 &&
    byCode(r, "material-slot-beyond-model")[0].message.includes("slot material 2"));
  check("invalid material errors", byCode(r, "invalid-material").length === 4,
    JSON.stringify(r.issues.map((i) => i.message)));
  check("material count unknown aggregated once",
    byCode(r, "material-count-unknown").length === 1 &&
    byCode(r, "material-count-unknown")[0].instanceIds.length === 2);
  check("invalid material object still exports", r.wouldExport === 8 && r.wouldSkip === 0);
}

// ---------------------------------------------- duplicates / identity
{
  const a = item({ x: 10, y: 20, z: 3, rz: 45 });
  const b = item({ x: 10, y: 20, z: 3, rz: 45 });
  const c = item({ x: 10, y: 20, z: 3, rz: 45, modelId: 967 });
  const d = item({ x: 10, y: 20, z: 3.001, rz: 45 });
  const r = sc.checkScene([a, b, c, d], { target: "streamer" });
  check("exact duplicate one grouped finding",
    byCode(r, "exact-duplicate").length === 1 &&
    byCode(r, "exact-duplicate")[0].instanceIds.length === 2);
  const triple = sc.checkScene([a, b, item({ x: 10, y: 20, z: 3, rz: 45 })],
    { target: "streamer" });
  check("triple duplicate grouped", byCode(triple, "exact-duplicate")[0].instanceIds.length === 3);
  const dupId = sc.checkScene(
    [item({ instanceId: "sama" }), item({ instanceId: "sama" })],
    { target: "streamer" },
  );
  check("duplicate instance id error", byCode(dupId, "duplicate-instance-id").length === 1);
}

// ------------------------------------------- invisible / locked / scale
{
  const hidden = item({ visible: false });
  const locked = item({ locked: true });
  const scaled = item({ sx: 2 });
  const on = sc.checkScene([hidden, locked, scaled], { target: "streamer" });
  check("invisible skipped when skipInvisible on",
    byCode(on, "invisible-in-scope")[0].message.includes("tidak ikut terekspor") &&
    on.wouldExport === 2 && on.wouldSkip === 1);
  const off = sc.checkScene([hidden, locked, scaled],
    { target: "streamer", skipInvisible: false });
  check("invisible exported when skipInvisible off",
    byCode(off, "invisible-in-scope")[0].message.includes("ikut terekspor") &&
    off.wouldExport === 3 && off.wouldSkip === 0);
  check("locked info still exports", byCode(on, "locked-in-scope").length === 1 &&
    byCode(on, "locked-in-scope")[0].severity === "info");
  check("scale preview-only warning", byCode(on, "scale-preview-only").length === 1);
  check("counts add up", on.counts.total ===
    on.counts.error + on.counts.warning + on.counts.info);
}

// ------------------------------------------------------ target limits
{
  const many = Array.from({ length: 1001 }, (_, i) => item({ x: i }));
  const samp = sc.checkScene(many, { target: "samp" });
  check("samp over MAX_OBJECTS error", byCode(samp, "target-object-limit").length === 1 &&
    samp.targetLimit === 1000 && samp.overLimitBy === 1);
  const player = sc.checkScene(many, { target: "player" });
  check("player over MAX_OBJECTS error", byCode(player, "target-object-limit").length === 1);
  const streamer = sc.checkScene(many, { target: "streamer" });
  check("streamer 1001 no limit finding", byCode(streamer, "target-object-limit").length === 0);
  const exact = sc.checkScene(many.slice(0, 1000), { target: "samp" });
  check("samp exactly 1000 ok", byCode(exact, "target-object-limit").length === 0 &&
    exact.overLimitBy === 0);
  // Invisible-skipped items do not count toward the limit.
  const withHidden = [...many.slice(0, 1000), item({ visible: false, x: 2000 })];
  const hiddenSamp = sc.checkScene(withHidden, { target: "samp" });
  check("skipped invisible not counted to limit",
    byCode(hiddenSamp, "target-object-limit").length === 0 &&
    hiddenSamp.wouldExport === 1000);
}

// --------------------------------------- prediction matches exporter
{
  const items = [
    item(),
    item({ visible: false }),
    item({ modelId: null }),
    item({ x: 4000 }),
    item({ materials: [{ slot: 0, kind: "texture", modelId: 19379, txdName: "",
      textureName: "CJ_SKIP", colorARGB: 0 }], materialCount: 2 }),
  ];
  for (const skipInvisible of [true, false]) {
    const r = sc.checkScene(items, { target: "streamer", skipInvisible });
    const exported = pawn.exportPawn(
      items.map((it) => ({ ...it, groupName: "" })),
      { target: "streamer", precision: 3, comments: true, groupComments: true, skipInvisible },
    );
    check(`wouldExport matches exporter skipInvisible=${skipInvisible}`,
      r.wouldExport === exported.exported && r.wouldSkip === exported.skipped.length,
      `${r.wouldExport}/${r.wouldSkip} vs ${exported.exported}/${exported.skipped.length}`);
  }
  // Export is never blocked by findings: code is still produced.
  const r = sc.checkScene(items, { target: "samp" });
  check("findings present but check does not throw/block", r.counts.total > 0);
}

console.log(`test-scene-check: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
