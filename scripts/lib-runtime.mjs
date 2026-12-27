// Phase 6 P6-6 — pure logic for the isolated in-game/server-side runtime
// validation (scripts/validate-runtime.mjs orchestrates; this module is
// headless-testable by scripts/test-runtime.mjs).
//
// Evidence labels used throughout (never upgraded silently):
//   server-side-automatic  objects accepted by an isolated server copy and
//                          position/rotation read back within tolerance.
//   observed               behaviour recorded as-is without an assertion
//                          (player objects without a connected client,
//                          invalid-model probes). The audit
//                          (PAWN_COMPATIBILITY_AUDIT.md §2.5) leaves these
//                          behaviours unverified, so this code records
//                          what the server does instead of inventing an
//                          official expectation.
//   prerequisite-missing   a required binary/plugin/include is absent on
//                          this machine (streamer plugin, open.mp server).
//                          Not a failure of the export, not a pass either.
//   skipped-by-flag        the user explicitly narrowed the scope
//                          (--samp-only / --targets).
//   visual-manual          only Bent's screenshots + notes from
//                          IN_GAME_VALIDATION_PROTOCOL.md count; nothing
//                          in this module claims visual proof.
//
// Safety fence (Phase 5, kept whole; P7-6 canonicalised in
// lib-guard.mjs): every path that comes from a flag is refused when a
// canonical segment is SERVER_SAMP_CEF (junction/symlink included),
// before any platform or existence check, so the refusal is testable
// on any OS. Re-exported here for the existing importers/tests.

export const RUNTIME_TARGETS = ["samp", "player", "streamer", "streamer-ex"];

export const TARGET_FN = {
  samp: "CreateObject",
  player: "CreatePlayerObject",
  streamer: "CreateDynamicObject",
  "streamer-ex": "CreateDynamicObjectEx",
};

/** Targets that need the streamer plugin (DLL) + streamer.inc. */
export const STREAMER_TARGETS = ["streamer", "streamer-ex"];

export { firstForbiddenPath, forbiddenPathError } from "./lib-guard.mjs";

/**
 * Parse --targets csv into an ordered, de-duplicated target list.
 * Returns { targets, error } — error is a message for unknown names.
 */
export function parseTargets(csv) {
  const requested = String(csv ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const unknown = requested.filter((t) => !RUNTIME_TARGETS.includes(t));
  if (unknown.length > 0) {
    return {
      targets: [],
      error: `--targets tidak dikenal: ${unknown.join(", ")} (pilihan: ${RUNTIME_TARGETS.join(", ")})`,
    };
  }
  const targets = RUNTIME_TARGETS.filter((t) => requested.includes(t));
  if (targets.length === 0) {
    return { targets: [], error: "--targets kosong; sebut minimal satu target" };
  }
  return { targets, error: null };
}

/**
 * Fixture transforms (Phase 5 set, unchanged) used only when the real app
 * export via CDP is unavailable. Always labelled fixture in gamemode
 * source and in the JSON report; never presented as app export.
 */
export function fixtureObjects(modelId) {
  return [
    { modelId, x: 0, y: 0, z: 1, rx: 0, ry: 0, rz: 0 },
    { modelId, x: 12.5, y: -34.25, z: 1.5, rx: 0, ry: 0, rz: 90 },
    { modelId, x: -100.125, y: 200.5, z: 3.25, rx: -15.5, ry: 10.25, rz: 270 },
    { modelId, x: 1500.75, y: -1500.75, z: 25.5, rx: 45, ry: -45, rz: 180 },
    { modelId, x: -0.001, y: 0.001, z: 0.5, rx: 359.5, ry: 0.5, rz: 359.999 },
    { modelId, x: 333.333, y: 666.666, z: 9.875, rx: 12.345, ry: -67.89, rz: 123.456 },
    { modelId, x: -2500, y: 2500, z: 100, rx: 0, ry: 90, rz: -90 },
  ];
}

/**
 * Visual scene base: centreline of the SOUTH runway (09R/27L) at Los
 * Santos International Airport — open asphalt, no buildings. Runway
 * endpoints documented at 09R (1396, -2593, 14) and 27L (2074, -2593,
 * 14), width 35 m, with the north runway (09L/27R) centreline at
 * y=-2494 (basdon.net aviation chart data, accessed 27 Dec 2026:
 * https://basdon.net/article.php?title=Los_Santos_Airport&from=SALS);
 * an LS airport checkpoint at (1789.4841, -2593.2522, 13.5469) on the
 * same centreline (SA-MP forum archive filterscript, accessed 27 Dec
 * 2026: https://sampforum.blast.hk/archive/index.php?thread-154745.html);
 * runway surface pieces placed by the game at y=-2437.6/-2449.65,
 * z=12.55 (CIT Tools IPL placements, accessed 27 Dec 2026:
 * https://citwiki.com/CITtools/Objects/5002/ and
 * https://citwiki.com/CITtools/Objects/4866/). Terminal buildings sit
 * around y=-2286 (e.g. airpurt2_las placement 1756.09, -2286.5,
 * https://citwiki.com/CITtools/Objects/4831/) — over 250 m north of
 * this base, so lanes at y+0 (south runway), y+20 and y+40 (open
 * ground between the runways, still 59 m south of the north runway
 * centreline) and the far object at x+450 (1950, still on the south
 * runway, which ends at x=2074) cannot intersect terminal geometry.
 * groundZ 13.5 from the centreline checkpoint z; exact ground height
 * at every offset is NOT claimed — spawn/viewpoints sit 1.5 above it
 * and objects 0.5 above it.
 *
 * Failed visual runs (27 Dec 2026): (1) origin scene (farm area,
 * ground well above z=1) — player fell through the map; (2) base
 * (1600, -2300) rounded from a documented airport spawn anchor —
 * that point is inside the terminal building, objects were embedded
 * in walls. An airport spawn anchor proves the airport, not open
 * ground; this base is anchored on the runway centreline itself.
 *
 * Teleports use explicit SetPlayerPos with that ground z + margin, not
 * SetPlayerPosFindZ: the native exists (open.mp docs
 * https://open.mp/docs/scripting/callbacks/OnPlayerClickMap and SA-MP
 * wiki mirror https://sa-mp.plus/docs/home/wiki/SetPlayerPosFindZ.html)
 * but both document that it fails (z becomes 0, underground) when the
 * destination is far from the player — exactly the /far case here.
 */
export const VISUAL_BASE = {
  name: "landasan pacu selatan (09R/27L) Los Santos International Airport",
  x: 1500,
  y: -2593,
  groundZ: 13.5,
  source:
    "ujung landasan 09R (1396,-2593,14) dan 27L (2074,-2593,14), lebar 35 m, " +
    "landasan utara y=-2494 https://basdon.net/article.php?title=Los_Santos_Airport&from=SALS; " +
    "checkpoint bandara LS (1789.4841,-2593.2522,13.5469) di garis tengah yang sama " +
    "https://sampforum.blast.hk/archive/index.php?thread-154745.html; " +
    "gedung terminal sekitar y=-2286 (penempatan IPL airpurt2_las 1756.09,-2286.5 " +
    "https://citwiki.com/CITtools/Objects/4831/), >250 m di utara base; " +
    "base (1500,-2593) di garis tengah landasan selatan, groundZ 13.5, " +
    "tinggi tanah persis tiap offset tidak diklaim, margin +0.5 objek / +1.5 pemain",
};

/** Default visual model: proven in Bent's DB (Phase 5 screenshot, COL
 * decoded from barriers.col). Size 7.27 m long, 0.5 m wide, 1.0 m
 * high, has collision (CIT Tools barriers category / SOLS model page,
 * accessed 27 Dec 2026: https://citwiki.com/CITtools/Objects/category/barriers/
 * and https://solsroleplay.com/dev/gtasa_samp_model_id/model/966-bar_gatebar01/).
 * In the second failed run it only looked like a small red box because
 * it was embedded in the terminal wall; at the close viewpoints below
 * a 7.27 m barrier arm is clearly visible, and scene spacing is 10 m
 * so neighbouring arms do not overlap. */
export const VISUAL_DEFAULT_ENTRY = "bar_gatebar01.dff";
export const VISUAL_DEFAULT_MODEL_ID = 966;

/**
 * Standard visual scene for IN_GAME_VALIDATION_PROTOCOL.md (manual proof).
 * One lane per target (y offset) so samp/streamer/player copies never
 * overlap: samp y+0, streamer/streamer-ex y+20, player y+40, all
 * relative to VISUAL_BASE. The far object (base x+450) sits beyond the
 * streamer default stream distance (300.0) from the spawn viewpoint
 * for the streaming checklist, still east along the same south runway.
 */
export const VISUAL_LANES = { samp: 0, streamer: 20, "streamer-ex": 20, player: 40 };

export function visualSceneObjects(modelId) {
  const { x: bx, y: by, groundZ } = VISUAL_BASE;
  const gz = groundZ + 0.5;
  return [
    { modelId, x: bx, y: by, z: gz, rx: 0, ry: 0, rz: 0, note: "acuan tegak rz=0, uji collision jalan menabrak palang" },
    { modelId, x: bx + 10, y: by, z: gz, rx: 0, ry: 0, rz: 90, note: "orientasi rz=90" },
    { modelId, x: bx + 20, y: by, z: gz, rx: 0, ry: 0, rz: 270, note: "orientasi rz=270 (ekspor menormalisasi -90 -> 270)" },
    { modelId, x: bx + 30, y: by, z: gz, rx: 30, ry: 0, rz: 0, note: "miring rx=30" },
    { modelId, x: bx + 40, y: by, z: groundZ + 5, rx: 0, ry: 0, rz: 45, note: "melayang ground+5, rz=45" },
    { modelId, x: bx - 10, y: by, z: gz, rx: 0, ry: 0, rz: 180, note: "orientasi rz=180" },
    { modelId, x: bx + 450, y: by, z: gz, rx: 0, ry: 0, rz: 0, note: "jauh base x+450 di landasan selatan yang sama: uji streaming menjauh/mendekat" },
    { modelId, x: bx + 5, y: by + 8, z: gz, rx: 0, ry: 0, rz: 0, note: "di belakang barisan, cek tekstur jarak dekat" },
  ];
}

/** Apply a lane y-offset to scene objects (new array, inputs untouched). */
export function laneObjects(objects, target) {
  const dy = VISUAL_LANES[target] ?? 0;
  return objects.map((o) => ({ ...o, y: o.y + dy }));
}

const pawnFloat = (v, precision = 3) => {
  const s = Number(v).toFixed(precision);
  return s.includes(".") ? s : `${s}.0`;
};

const normalizeAngle = (deg) => ((deg % 360) + 360) % 360;

/**
 * Fixture call lines in the exact shape the exporter emits (P6-4 defaults:
 * streamer -1,-1,-1,300.000,0.000; Ex singleton arrays; player literal 0).
 * Hand-written fixture data for the no-CDP fallback — labelled as such by
 * the caller, never presented as app export.
 */
export function fixtureCallLines(target, objects, precision = 3) {
  const f = (v) => pawnFloat(v, precision);
  const rot = (v) => f(normalizeAngle(v));
  return objects.map((o) => {
    const pos = `${f(o.x)}, ${f(o.y)}, ${f(o.z)}, ${rot(o.rx)}, ${rot(o.ry)}, ${rot(o.rz)}`;
    switch (target) {
      case "samp":
        return `CreateObject(${o.modelId}, ${pos});`;
      case "player":
        return `CreatePlayerObject(0, ${o.modelId}, ${pos});`;
      case "streamer":
        return `CreateDynamicObject(${o.modelId}, ${pos}, -1, -1, -1, ${f(300)}, ${f(0)});`;
      case "streamer-ex":
        return `CreateDynamicObjectEx(${o.modelId}, ${pos}, ${f(300)}, ${f(0)}, {-1}, {-1}, {-1}, {-1}, 0);`;
      default:
        throw new Error(`target tidak dikenal: ${target}`);
    }
  });
}

/**
 * Split a Pawn call's top-level arguments (braces/parens nest, string
 * literals with escapes are skipped so commas/braces inside material
 * text do not split arguments — P7-3/P7-4).
 */
export function splitCallArgs(callLine) {
  const open = callLine.indexOf("(");
  const close = callLine.lastIndexOf(")");
  if (open === -1 || close === -1 || close < open) return null;
  const inner = callLine.slice(open + 1, close).trim();
  if (!inner) return [];
  const args = [];
  let depth = 0;
  let current = "";
  let inString = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (inString) {
      current += ch;
      if (ch === "\\" && i + 1 < inner.length) {
        current += inner[i + 1];
        i += 1;
      } else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "(") depth += 1;
    else if (ch === "}" || ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      args.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  args.push(current.trim());
  return args;
}

const NUM = /^-?\d+(?:\.\d+)?$/;

/**
 * Extract the call lines for one target from export code (comment/header
 * lines ignored) and parse modelId + position + rotation from each.
 * Returns [{ line, modelId, x, y, z, rx, ry, rz, args }] — args keeps the
 * raw argument strings so extra parameters (world/interior/distances,
 * Ex arrays, literal playerid) are recorded, not dropped.
 * Throws on a malformed call line instead of guessing.
 */
export function parseExportCalls(target, code) {
  const fn = TARGET_FN[target];
  if (!fn) throw new Error(`target tidak dikenal: ${target}`);
  const lines = String(code)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith(`${fn}(`));
  return lines.map((line, index) => {
    const args = splitCallArgs(line);
    if (!args) throw new Error(`${target} panggilan ${index}: tidak bisa di-parse: ${line}`);
    // Argument layout per target (audit §1): player has playerid first.
    const base = target === "player" ? 1 : 0;
    const fields = args.slice(base, base + 7);
    if (fields.length < 7 || !fields.every((a) => NUM.test(a))) {
      throw new Error(`${target} panggilan ${index}: model/posisi/rotasi bukan angka: ${line}`);
    }
    const [modelId, x, y, z, rx, ry, rz] = fields.map(Number);
    return { line, modelId, x, y, z, rx, ry, rz, args };
  });
}

export const angleDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

/**
 * Compare parsed export values against the intended transforms. Rotation
 * compares modulo 360 because the exporter normalizes to [0, 360)
 * (P6-4 R3); position tolerance covers export precision 3 rounding.
 */
export function compareTransforms(expected, parsed, tolerance = 1e-3) {
  const failures = [];
  if (expected.length !== parsed.length) {
    failures.push(`jumlah objek ekspor ${parsed.length} != scene uji ${expected.length}`);
  }
  const rows = expected.map((exp, i) => {
    const got = parsed[i] ?? null;
    const row = { index: i, expected: exp, parsed: got, ok: false, diffs: null };
    if (!got) return row;
    row.diffs = {
      modelId: Math.abs(got.modelId - exp.modelId),
      x: Math.abs(got.x - exp.x),
      y: Math.abs(got.y - exp.y),
      z: Math.abs(got.z - exp.z),
      rx: angleDiff(got.rx, exp.rx),
      ry: angleDiff(got.ry, exp.ry),
      rz: angleDiff(got.rz, exp.rz),
    };
    row.ok =
      row.diffs.modelId === 0 &&
      ["x", "y", "z", "rx", "ry", "rz"].every((k) => row.diffs[k] <= tolerance + 5e-5);
    if (!row.ok) failures.push(`objek ${i}: ekspor menyimpang dari scene uji: ${JSON.stringify(row.diffs)}`);
    return row;
  });
  return { rows, failures };
}

/**
 * Invalid-model probes. The exporter refuses modelId 0 (P6-4 B3) and
 * never emits negative/huge ids from a real scene; these probes bypass
 * the exporter on purpose, inside the isolated server copy only, to
 * record what the server actually does (audit §2.5: unverified). Results
 * are observations, never assertions.
 */
export const INVALID_MODEL_PROBES = [0, -1, 999999];

function probeLines(target) {
  const lines = [];
  for (const model of INVALID_MODEL_PROBES) {
    if (target === "samp") {
      lines.push(
        `\t{ new pid = CreateObject(${model}, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0); ` +
          `printf("RUNTIME_PROBE samp %d %d %d", ${model}, pid, IsValidObject(pid)); ` +
          `if (IsValidObject(pid)) DestroyObject(pid); }`,
      );
    } else if (target === "player") {
      lines.push(
        `\t{ new pid = CreatePlayerObject(0, ${model}, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0); ` +
          `printf("RUNTIME_PROBE player %d %d %d", ${model}, pid, IsValidPlayerObject(0, pid)); ` +
          `if (IsValidPlayerObject(0, pid)) DestroyPlayerObject(0, pid); }`,
      );
    } else if (target === "streamer") {
      lines.push(
        `\t{ new pid = CreateDynamicObject(${model}, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, -1, -1, -1, 300.0, 0.0); ` +
          `printf("RUNTIME_PROBE streamer %d %d %d", ${model}, pid, IsValidDynamicObject(pid)); ` +
          `if (IsValidDynamicObject(pid)) DestroyDynamicObject(pid); }`,
      );
    } else if (target === "streamer-ex") {
      lines.push(
        `\t{ new pid = CreateDynamicObjectEx(${model}, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 300.0, 0.0, {-1}, {-1}, {-1}, {-1}, 0); ` +
          `printf("RUNTIME_PROBE streamer-ex %d %d %d", ${model}, pid, IsValidDynamicObject(pid)); ` +
          `if (IsValidDynamicObject(pid)) DestroyDynamicObject(pid); }`,
      );
    }
  }
  return lines;
}

/**
 * Read-back reporting lines for one created object id variable.
 * Getter natives: GetObjectPos/Rot + IsValidObject (Phase 5 proven),
 * GetPlayerObjectPos/Rot + IsValidPlayerObject (a_samp), and
 * GetDynamicObjectPos/Rot + IsValidDynamicObject (streamer.inc). If a
 * getter is absent from Bent's include the gamemode compile fails and
 * the report says so — presence is proven by compilation, not assumed
 * silently.
 */
function reportLines(target, index, idVar) {
  const decl = "\t\tnew Float:x, Float:y, Float:z, Float:rx, Float:ry, Float:rz;";
  const print =
    `\t\tprintf("RUNTIME_OBJ ${target} %d %d %d %.4f %.4f %.4f %.4f %.4f %.4f", ` +
    `${index}, ${idVar}, VALID, x, y, z, rx, ry, rz);`;
  switch (target) {
    case "samp":
      return [decl, `\t\tGetObjectPos(${idVar}, x, y, z);`, `\t\tGetObjectRot(${idVar}, rx, ry, rz);`,
        print.replace("VALID", `IsValidObject(${idVar})`)];
    case "player":
      return [decl, `\t\tGetPlayerObjectPos(0, ${idVar}, x, y, z);`,
        `\t\tGetPlayerObjectRot(0, ${idVar}, rx, ry, rz);`,
        print.replace("VALID", `IsValidPlayerObject(0, ${idVar})`)];
    default: // streamer / streamer-ex share the dynamic-object getters
      return [decl, `\t\tGetDynamicObjectPos(${idVar}, x, y, z);`,
        `\t\tGetDynamicObjectRot(${idVar}, rx, ry, rz);`,
        print.replace("VALID", `IsValidDynamicObject(${idVar})`)];
  }
}

/**
 * Build the isolated runtime gamemode. `sections` is an ordered list of
 * { target, callLines } with the verbatim exported (or labelled fixture)
 * call lines; each call's return value is captured and read back.
 * RUNTIME_VALIDATION_DONE is printed after the valid objects and BEFORE
 * the invalid-model probes, so a probe crash can never turn the main
 * result into a timeout failure — it is recorded as a probe observation.
 */
export function buildRuntimeGamemode(sections, provenance) {
  const needsStreamer = sections.some((s) => STREAMER_TARGETS.includes(s.target));
  const lines = [
    `// validate-runtime gamemode (P6-6) — ${provenance}`,
    "// Server salinan terisolasi saja. Objek valid dulu, RUNTIME_VALIDATION_DONE,",
    "// baru probe model invalid (observasi, bukan asersi).",
    "#include <a_samp>",
    ...(needsStreamer ? ["#include <streamer>"] : []),
    "",
    "forward RuntimeExit();",
    "public RuntimeExit()",
    "{",
    '\tSendRconCommand("exit");',
    "}",
    "",
    "main() {}",
    "",
    "public OnGameModeInit()",
    "{",
  ];
  for (const section of sections) {
    lines.push(`\t// --- target ${section.target} (${section.callLines.length} objek) ---`);
    if (section.target === "player") {
      lines.push(
        '\tprintf("RUNTIME_PLAYER_CONNECTED %d", IsPlayerConnected(0));',
        "\t// Player object tanpa client terhubung: hasil dicatat apa adanya (observasi).",
      );
    }
    section.callLines.forEach((call, i) => {
      const body = call.replace(/;\s*$/, "");
      lines.push("\t{", `\t\tnew id = ${body};`, ...reportLines(section.target, i, "id"), "\t}");
    });
  }
  lines.push('\tprint("RUNTIME_VALIDATION_DONE");');
  for (const section of sections) {
    lines.push(`\t// --- probe model invalid target ${section.target} (observasi) ---`);
    lines.push(...probeLines(section.target));
  }
  lines.push(
    '\tprint("RUNTIME_PROBE_DONE");',
    '\tSetTimer("RuntimeExit", 1000, false);',
    "\treturn 1;",
    "}",
    "",
  );
  return lines.join("\n");
}

/**
 * Parse server log lines emitted by buildRuntimeGamemode.
 * Returns { objects: Map<`${target}:${index}`, {...}>, probes: [...],
 * playerConnected: boolean|null, doneSeen, probeDoneSeen }.
 */
export function parseServerLog(logText) {
  const objects = new Map();
  const objRe =
    /RUNTIME_OBJ\s+(samp|player|streamer-ex|streamer)\s+(\d+)\s+(-?\d+)\s+(\d+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/g;
  let m;
  while ((m = objRe.exec(logText)) !== null) {
    objects.set(`${m[1]}:${Number(m[2])}`, {
      target: m[1],
      index: Number(m[2]),
      returnedId: Number(m[3]),
      valid: Number(m[4]) === 1,
      x: Number(m[5]), y: Number(m[6]), z: Number(m[7]),
      rx: Number(m[8]), ry: Number(m[9]), rz: Number(m[10]),
    });
  }
  const probes = [];
  const probeRe = /RUNTIME_PROBE\s+(samp|player|streamer-ex|streamer)\s+(-?\d+)\s+(-?\d+)\s+(\d+)/g;
  while ((m = probeRe.exec(logText)) !== null) {
    probes.push({
      target: m[1],
      modelId: Number(m[2]),
      returnedId: Number(m[3]),
      valid: Number(m[4]) === 1,
      evidence: "observed",
      note:
        "perilaku server untuk model invalid belum terverifikasi di audit; " +
        "hasil ini observasi run ini, bukan perilaku resmi yang diasersikan",
    });
  }
  const connected = /RUNTIME_PLAYER_CONNECTED\s+(\d+)/.exec(logText);
  return {
    objects,
    probes,
    playerConnected: connected ? Number(connected[1]) === 1 : null,
    doneSeen: logText.includes("RUNTIME_VALIDATION_DONE"),
    probeDoneSeen: logText.includes("RUNTIME_PROBE_DONE"),
  };
}

/**
 * Evaluate one target's server read-back against the parsed export.
 * samp/streamer/streamer-ex are asserted (server-side-automatic).
 * player is observational: without a connected client the audit leaves
 * CreatePlayerObject behaviour unverified, so acceptance/read-back are
 * recorded with an explicit caveat and never counted as pass or failure.
 */
export function evaluateTarget(target, parsedCalls, log) {
  const asserted = target !== "player";
  const failures = [];
  const comparisons = parsedCalls.map((expected, i) => {
    const got = log.objects.get(`${target}:${i}`) ?? null;
    const row = { index: i, expected, reported: got, ok: false, diffs: null };
    if (!got) {
      if (asserted) failures.push(`${target} objek ${i}: tidak ada baris RUNTIME_OBJ di log server`);
      return row;
    }
    row.diffs = {
      x: Math.abs(got.x - expected.x),
      y: Math.abs(got.y - expected.y),
      z: Math.abs(got.z - expected.z),
      rx: angleDiff(got.rx, expected.rx),
      ry: angleDiff(got.ry, expected.ry),
      rz: angleDiff(got.rz, expected.rz),
    };
    row.ok = got.valid && Object.values(row.diffs).every((d) => d <= 1e-3 + 5e-5);
    if (asserted && !got.valid) {
      failures.push(`${target} objek ${i}: valid=0 (returnedId=${got.returnedId})`);
    } else if (asserted && !row.ok) {
      failures.push(`${target} objek ${i}: selisih baca-balik melebihi toleransi 1e-3: ${JSON.stringify(row.diffs)}`);
    }
    return row;
  });

  let status;
  let evidence;
  let caveat = null;
  if (target === "player") {
    const accepted = comparisons.filter((r) => r.reported?.valid).length;
    const matched = comparisons.filter((r) => r.ok).length;
    status =
      accepted === comparisons.length && matched === comparisons.length
        ? "observed-accepted-without-client"
        : "observed-not-fully-accepted-without-client";
    evidence = "observed";
    caveat =
      `CreatePlayerObject untuk playerid 0 dengan IsPlayerConnected(0)=${log.playerConnected ? 1 : 0} ` +
      `di server tanpa client: ${accepted}/${comparisons.length} valid, ${matched}/${comparisons.length} ` +
      "posisi/rotasi cocok dibaca balik. Ini BUKAN bukti objek tampil untuk player terhubung; " +
      "bukti visual target player hanya dari protokol manual (objek dibuat di OnPlayerConnect).";
  } else if (failures.length > 0) {
    status = "failed";
    evidence = "server-side-automatic";
  } else {
    status = "passed";
    evidence = "server-side-automatic";
    caveat =
      "Objek diterima server salinan dan nilai tersimpan cocok dibaca balik. " +
      "Render visual in-game tidak dibuktikan oleh hasil ini.";
  }
  return { target, status, evidence, caveat, comparisons, failures };
}

/** server.cfg for the isolated SA-MP copy (Phase 5 fence, unchanged). */
export function buildServerCfg({ port, rconPassword, gamemode = "runtime_validation", plugins = [], maxPlayers = 1 }) {
  const lines = [
    "echo GTA-SA-MP Object Explorer runtime validation (isolated temp copy)",
    "lanmode 0",
    `rcon_password ${rconPassword}`,
    `maxplayers ${maxPlayers}`,
    `port ${port}`,
    "bind 127.0.0.1",
    "hostname gtoe-runtime-validation",
    `gamemode0 ${gamemode} 1`,
    "announce 0",
    "query 0",
    "chatlogging 0",
  ];
  if (plugins.length > 0) lines.push(`plugins ${plugins.join(" ")}`);
  lines.push("");
  return lines.join("\n");
}

/**
 * open.mp config: override an EXISTING config.json from Bent's open.mp
 * folder (schema preserved, fence values forced). The script never
 * fabricates a config from scratch — without config.json the open.mp
 * section is prerequisite-missing, because the exact schema defaults
 * (announce/bind) must not be guessed for a server that could announce
 * itself publicly.
 */
export function overrideOmpConfig(sourceConfig, { port, rconPassword, gamemode = "runtime_validation", plugins = [] }) {
  const config = JSON.parse(JSON.stringify(sourceConfig ?? {}));
  config.name = "gtoe-runtime-validation";
  config.max_players = 1;
  config.announce = false;
  config.network = { ...(config.network ?? {}), bind: "127.0.0.1", port };
  config.rcon = { ...(config.rcon ?? {}), enable: true, password: rconPassword };
  config.pawn = {
    ...(config.pawn ?? {}),
    main_scripts: [`${gamemode} 1`],
    legacy_plugins: plugins,
  };
  config.logging = { ...(config.logging ?? {}), enable: true };
  return config;
}

/**
 * Rename one lane's material handles for the combined visual
 * gamemode. Each single-target export numbers its handles from
 * obj_1, so merging lanes into one function (samp + streamer share
 * OnGameModeInit) redeclared obj_1..obj_N — pawncc error 021 on
 * Bent's Windows run. Handles become obj_<target>_<n> per lane.
 * Only the declaration and the handle argument of material calls
 * are rewritten (anchored patterns), so material text that happens
 * to contain "obj_1" is never touched. The exporter itself is
 * unchanged: a single-scene export keeps obj_<n> byte-identical.
 */
function renameLaneHandles(callLines, target) {
  const prefix = `obj_${String(target).replace(/[^\w]/g, "_")}_`;
  return callLines.map((call) =>
    call
      .replace(/^new\s+obj_(\d+)\s*=/, `new ${prefix}$1 =`)
      .replace(
        /^(Set(?:Player|Dynamic)?ObjectMaterial(?:Text)?\(\s*(?:-?\d+\s*,\s*)?)obj_(\d+)\s*,/,
        `$1${prefix}$2,`,
      ),
  );
}

/**
 * Visual-protocol gamemode (--prepare-visual): the same exported call
 * lines, one lane per target, player objects created in OnPlayerConnect
 * with the `playerid` variable (the literal-0 export is adapted to the
 * connect context and the adaptation is counted/recorded — audit A3).
 * Material handles are renamed per lane (renameLaneHandles) because
 * every export numbers them from obj_1 and lanes share a function.
 * Viewpoint commands /v1../v5, /far, /near, /pos only teleport the
 * connected player inside the isolated copy; no client automation.
 */
export function buildVisualGamemode({ sections, provenance, spawn, viewpoints, title = "gtoe-visual-validation", commandsText = "/v1 /v2 /v3 /v4 /v5 /far /near /pos" }) {
  const needsStreamer = sections.some((s) => STREAMER_TARGETS.includes(s.target));
  const lines = [
    `// validate-runtime visual gamemode (P6-6) — ${provenance}`,
    "// Server salinan terisolasi untuk protokol visual manual",
    "// (IN_GAME_VALIDATION_PROTOCOL.md). Bukti visual = screenshot + catatan Bent.",
    "#include <a_samp>",
    ...(needsStreamer ? ["#include <streamer>"] : []),
    "",
    "main() {}",
    "",
    "public OnGameModeInit()",
    "{",
    '\tSetGameModeText("gtoe-visual-validation");',
    `\tAddPlayerClass(0, ${pawnFloat(spawn.x)}, ${pawnFloat(spawn.y)}, ${pawnFloat(spawn.z)}, ${pawnFloat(spawn.angle)}, 0, 0, 0, 0, 0, 0);`,
  ];
  for (const section of sections) {
    if (section.target === "player") continue;
    lines.push(`\t// --- lane ${section.target} (y offset ${VISUAL_LANES[section.target] ?? 0}) ---`);
    for (const call of renameLaneHandles(section.callLines, section.target)) {
      lines.push(`\t${call}`);
    }
  }
  lines.push("\treturn 1;", "}", "", "public OnPlayerConnect(playerid)", "{");
  const playerSection = sections.find((s) => s.target === "player");
  let playerAdaptations = 0;
  if (playerSection) {
    lines.push("\t// --- lane player (y offset 40): literal playerid ekspor diganti variabel playerid ---");
    for (const call of renameLaneHandles(playerSection.callLines, playerSection.target)) {
      // Create + material lines alike: literal playerid -> connect var.
      // Material creates carry a handle declaration prefix
      // (`new obj_player_1 = CreatePlayerObject(0, …)`); without
      // allowing it the adaptation missed exactly the material
      // objects and they were created for literal player 0.
      const adapted = call.replace(
        /^((?:new\s+obj_\w+\s*=\s*)?(?:CreatePlayerObject|SetPlayerObjectMaterialText|SetPlayerObjectMaterial))\(\s*-?\d+\s*,/,
        "$1(playerid,",
      );
      if (adapted !== call) playerAdaptations += 1;
      lines.push(`\t${adapted}`);
    }
  }
  lines.push(
    `\tSendClientMessage(playerid, 0xFFFFFFFF, "[gtoe] Scene uji visual. Perintah: ${commandsText}");`,
    '\tSendClientMessage(playerid, 0xFFFFFFFF, "[gtoe] Ikuti checklist IN_GAME_VALIDATION_PROTOCOL.md; screenshot + catatan adalah bukti.");',
    "\treturn 1;",
    "}",
    "",
    "public OnPlayerSpawn(playerid)",
    "{",
    "\tSetPlayerInterior(playerid, 0);",
    "\tSetPlayerVirtualWorld(playerid, 0);",
    `\tSetPlayerPos(playerid, ${pawnFloat(spawn.x)}, ${pawnFloat(spawn.y)}, ${pawnFloat(spawn.z)});`,
    `\tSetPlayerFacingAngle(playerid, ${pawnFloat(spawn.angle)});`,
    "\treturn 1;",
    "}",
    "",
    "stock Teleport(playerid, Float:x, Float:y, Float:z, Float:angle)",
    "{",
    "\t// SetPlayerPos eksplisit (z ground landasan + margin), bukan SetPlayerPosFindZ:",
    "\t// native itu gagal (z=0, bawah tanah) untuk teleport jauh seperti /far.",
    "\tSetPlayerPos(playerid, x, y, z);",
    "\tSetPlayerFacingAngle(playerid, angle);",
    "\treturn 1;",
    "}",
    "",
    "public OnPlayerCommandText(playerid, cmdtext[])",
    "{",
  );
  for (const vp of viewpoints) {
    lines.push(
      `\tif (!strcmp(cmdtext, "/${vp.name}", true)) return Teleport(playerid, ${pawnFloat(vp.x)}, ${pawnFloat(vp.y)}, ${pawnFloat(vp.z)}, ${pawnFloat(vp.angle)});`,
    );
  }
  lines.push(
    '\tif (!strcmp(cmdtext, "/pos", true))',
    "\t{",
    "\t\tnew Float:x, Float:y, Float:z, Float:a;",
    "\t\tGetPlayerPos(playerid, x, y, z);",
    "\t\tGetPlayerFacingAngle(playerid, a);",
    '\t\tnew msg[128];',
    '\t\tformat(msg, sizeof(msg), "[gtoe] pos %.3f %.3f %.3f angle %.3f interior %d world %d", x, y, z, a, GetPlayerInterior(playerid), GetPlayerVirtualWorld(playerid));',
    "\t\tSendClientMessage(playerid, 0xFFFFFFFF, msg);",
    "\t\tprintf(\"%s\", msg);",
    "\t\treturn 1;",
    "\t}",
    "\treturn 0;",
    "}",
    "",
  );
  return { code: lines.join("\n"), playerAdaptations };
}

/**
 * Standard viewpoints for the visual scene. Facing-angle convention is
 * assumed 0 = north (+Y), increasing clockwise (toward +X/east); the
 * protocol asks Bent to verify facing visually and note any correction —
 * the convention is recorded, not claimed as proven.
 */
export function visualViewpoints() {
  const { x: bx, y: by, groundZ } = VISUAL_BASE;
  const pz = groundZ + 1.5;
  const spawn = { x: bx + 15, y: by - 8, z: pz, angle: 0 };
  return {
    base: VISUAL_BASE,
    spawn,
    viewpoints: [
      { name: "v1", ...spawn, note: "pandangan awal lane samp (base y+0) dari selatan" },
      { name: "v2", x: bx + 10, y: by - 4, z: pz, angle: 0, note: "dekat objek rz=90 lane samp, cek orientasi + tekstur" },
      { name: "v3", x: bx + 40, y: by - 6, z: groundZ + 6, angle: 0, note: "objek melayang ground+5 rz=45 lane samp (jatuh pendek ke landasan)" },
      { name: "v4", x: bx + 15, y: by + 12, z: pz, angle: 0, note: "pandangan lane streamer (base y+20) dari selatan" },
      { name: "v5", x: bx + 15, y: by + 32, z: pz, angle: 0, note: "pandangan lane player (base y+40) dari selatan" },
      { name: "far", x: bx + 442, y: by + 20, z: pz, angle: 90, note: "dekat objek jauh lane streamer base x+450 (stream-in)" },
      { name: "near", ...spawn, note: "kembali ke spawn (objek jauh harus stream-out)" },
    ],
    facingAngleConvention:
      "diasumsikan 0 = utara (+Y), bertambah searah jarum jam ke timur (+X); " +
      "verifikasi visual oleh Bent, catat koreksi bila arah hadap berbeda",
  };
}

/** Honest exit code: failures beat missing prerequisites beat pass. */
export function exitCodeFor({ failures = [], prerequisiteMissing = [] }) {
  if (failures.length > 0) return 1;
  if (prerequisiteMissing.length > 0) return 2;
  return 0;
}

/**
 * Evidence summary block for the report: what this run proved
 * automatically, what still needs Bent's manual visual protocol, and
 * what remains untested. Built from per-target results so labels can
 * never claim more than the sections below them.
 */
export function evidenceSummary(targetResults, { openMpStatus = "not-requested" } = {}) {
  const serverSideAutomatic = [];
  const observed = [];
  const prerequisiteMissing = [];
  const skippedByFlag = [];
  for (const [key, r] of Object.entries(targetResults)) {
    const name = r.target ?? key;
    if (r.status === "passed") serverSideAutomatic.push(name);
    else if (r.evidence === "observed") observed.push(`${name} (${r.status})`);
    else if (r.status === "prerequisite-missing") prerequisiteMissing.push(name);
    else if (r.status === "skipped-by-flag") skippedByFlag.push(name);
  }
  if (openMpStatus === "passed") serverSideAutomatic.push("open.mp server (samp/player)");
  else if (openMpStatus === "prerequisite-missing") prerequisiteMissing.push("open.mp server");
  else if (openMpStatus === "skipped-by-flag") skippedByFlag.push("open.mp server");
  return {
    serverSideAutomatic,
    observed,
    prerequisiteMissing,
    skippedByFlag,
    visualManual:
      "belum dijalankan oleh script ini — bukti visual hanya dari protokol manual " +
      "IN_GAME_VALIDATION_PROTOCOL.md (screenshot + catatan Bent)",
    untested: [
      "render visual in-game semua target (menunggu protokol manual Bent)",
      "objek player tampil untuk player terhubung (menunggu protokol manual)",
      "streaming menjauh/mendekat + collision terasa + tekstur (menunggu protokol manual)",
      ...(openMpStatus === "not-requested"
        ? ["server open.mp (tidak diminta: beri --omp-dir bila binary ada di PC Bent)"]
        : []),
    ],
  };
}

// ---------------------------------------------------------- material (P7-2..P7-4)

export const MATERIAL_FN = {
  samp: "SetObjectMaterial",
  player: "SetPlayerObjectMaterial",
  streamer: "SetDynamicObjectMaterial",
  "streamer-ex": "SetDynamicObjectMaterial",
};
export const MATERIAL_TEXT_FN = {
  samp: "SetObjectMaterialText",
  player: "SetPlayerObjectMaterialText",
  streamer: "SetDynamicObjectMaterialText",
  "streamer-ex": "SetDynamicObjectMaterialText",
};
/** Getter natives that MAY exist in Bent's includes (open.mp/streamer
 * additions). Presence is probed from the include text on disk, never
 * assumed: without a declaration the read-back is an observation. */
export const MATERIAL_GETTER_FN = {
  samp: { texture: "GetObjectMaterial", text: "GetObjectMaterialText" },
  player: { texture: "GetPlayerObjectMaterial", text: "GetPlayerObjectMaterialText" },
  streamer: { texture: "GetDynamicObjectMaterial", text: "GetDynamicObjectMaterialText" },
  "streamer-ex": { texture: "GetDynamicObjectMaterial", text: "GetDynamicObjectMaterialText" },
};

/** Unquote a Pawn string literal argument (escapes the exporter emits). */
export function unquotePawnString(raw) {
  const text = String(raw ?? "").trim();
  if (!text.startsWith('"') || !text.endsWith('"') || text.length < 2) return null;
  return text
    .slice(1, -1)
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

const parsePawnInt = (raw) => {
  const text = String(raw ?? "").trim();
  if (/^-?0x[0-9a-fA-F]+$/.test(text)) {
    const sign = text.startsWith("-") ? -1 : 1;
    return sign * Number.parseInt(text.replace("-", ""), 16);
  }
  return /^-?\d+$/.test(text) ? Number(text) : null;
};

/**
 * Parse a material export (any target) into objects with their slots.
 * Create lines may capture a handle (`new obj_1 = Create...;`); material
 * lines attach to the object whose handle they reference. Returns
 * [{ createLine, handle, modelId, x, y, z, rx, ry, rz, materialLines,
 *    slots: [{ kind, slot, modelId?, txdName?, textureName?, colorARGB?,
 *              text?, materialSize?, fontFace?, fontSize?, bold?,
 *              fontColorARGB?, backColorARGB?, textAlignment?, line }] }].
 * Throws on a malformed material line instead of guessing.
 */
export function parseMaterialExport(target, code) {
  const createFn = TARGET_FN[target];
  if (!createFn) throw new Error(`target tidak dikenal: ${target}`);
  const objects = [];
  const byHandle = new Map();
  for (const rawLine of String(code).split(/\r?\n/)) {
    const line = rawLine.trim();
    const createMatch = new RegExp(
      `^(?:new\\s+(obj_\\d+)\\s*=\\s*)?${createFn}\\(`,
    ).exec(line);
    if (createMatch) {
      const parsed = parseExportCalls(target, line.replace(/^new\s+obj_\d+\s*=\s*/, ""))[0];
      const object = {
        createLine: line,
        handle: createMatch[1] ?? null,
        modelId: parsed.modelId,
        x: parsed.x, y: parsed.y, z: parsed.z,
        rx: parsed.rx, ry: parsed.ry, rz: parsed.rz,
        materialLines: [],
        slots: [],
      };
      objects.push(object);
      if (object.handle) byHandle.set(object.handle, object);
      continue;
    }
    const isText = line.startsWith(`${MATERIAL_TEXT_FN[target]}(`);
    const isTexture = !isText && line.startsWith(`${MATERIAL_FN[target]}(`);
    if (!isText && !isTexture) continue;
    const args = splitCallArgs(line);
    if (!args) throw new Error(`${target} baris material tidak bisa di-parse: ${line}`);
    const player = target === "player";
    const handle = player ? args[1] : args[0];
    const object = byHandle.get(handle);
    if (!object) {
      throw new Error(`${target} baris material tanpa handle create yang cocok: ${line}`);
    }
    let slot;
    if (isTexture) {
      const base = player ? 2 : 1;
      slot = {
        kind: "texture",
        slot: parsePawnInt(args[base]),
        modelId: parsePawnInt(args[base + 1]),
        txdName: unquotePawnString(args[base + 2]),
        textureName: unquotePawnString(args[base + 3]),
        colorARGB: (parsePawnInt(args[base + 4]) ?? 0) >>> 0,
        line,
      };
    } else if (target === "streamer" || target === "streamer-ex") {
      // Dynamic order: materialindex BEFORE text.
      slot = {
        kind: "text",
        slot: parsePawnInt(args[1]),
        text: unquotePawnString(args[2]),
        materialSize: parsePawnInt(args[3]),
        fontFace: unquotePawnString(args[4]),
        fontSize: parsePawnInt(args[5]),
        bold: parsePawnInt(args[6]),
        fontColorARGB: (parsePawnInt(args[7]) ?? 0) >>> 0,
        backColorARGB: (parsePawnInt(args[8]) ?? 0) >>> 0,
        textAlignment: parsePawnInt(args[9]),
        line,
      };
    } else {
      const base = player ? 1 : 0;
      slot = {
        kind: "text",
        text: unquotePawnString(args[base + 1]),
        slot: parsePawnInt(args[base + 2]),
        materialSize: parsePawnInt(args[base + 3]),
        fontFace: unquotePawnString(args[base + 4]),
        fontSize: parsePawnInt(args[base + 5]),
        bold: parsePawnInt(args[base + 6]),
        fontColorARGB: (parsePawnInt(args[base + 7]) ?? 0) >>> 0,
        backColorARGB: (parsePawnInt(args[base + 8]) ?? 0) >>> 0,
        textAlignment: parsePawnInt(args[base + 9]),
        line,
      };
    }
    if (!Number.isInteger(slot.slot)) {
      throw new Error(`${target} slot material bukan bilangan: ${line}`);
    }
    object.materialLines.push(line);
    object.slots.push(slot);
  }
  for (const object of objects) object.slots.sort((a, b) => a.slot - b.slot);
  return objects;
}

/**
 * Standard material test scene (one lane per target at VISUAL_BASE):
 * plain reference, texture, color-only, alpha, text, and a combined
 * 4-slot object. `textureSource` must come from proven data (the app
 * template's own DFF texture name + its IDE TXD in CDP mode; clearly
 * labelled fixture names otherwise) — never invented here.
 */
export function materialSceneObjects(modelId, textureSource) {
  const { x: bx, y: by, groundZ } = VISUAL_BASE;
  const z = groundZ + 0.5;
  const textureSlot = (slot, colorARGB = 0) => ({
    slot, kind: "texture", modelId,
    txdName: textureSource.txdName, textureName: textureSource.textureName,
    colorARGB,
  });
  return [
    { modelId, x: bx, y: by, z, rx: 0, ry: 0, rz: 0, materials: [],
      note: "acuan polos tanpa material" },
    { modelId, x: bx + 10, y: by, z, rx: 0, ry: 0, rz: 0,
      materials: [textureSlot(0)],
      note: "slot 0 tekstur pengganti dari TXD model ini sendiri" },
    { modelId, x: bx + 20, y: by, z, rx: 0, ry: 0, rz: 0,
      materials: [{ slot: 0, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0xffff0000 }],
      note: "slot 0 warna saja merah (modelId -1)" },
    { modelId, x: bx + 30, y: by, z, rx: 0, ry: 0, rz: 0,
      materials: [{ slot: 0, kind: "texture", modelId: 0, txdName: "", textureName: "", colorARGB: 0 }],
      note: "slot 0 alpha (modelId 0, transparan)" },
    { modelId, x: bx + 40, y: by, z, rx: 0, ry: 0, rz: 0,
      materials: [{
        slot: 0, kind: "text", modelId: -1, txdName: "", textureName: "", colorARGB: 0,
        text: "EVOSTATE P7-4", materialSize: 90, fontFace: "Arial", fontSize: 48,
        bold: true, fontColorARGB: 0xffffffff, backColorARGB: 0xff000000, textAlignment: 1,
      }],
      note: "slot 0 material-text" },
    { modelId, x: bx + 50, y: by, z, rx: 0, ry: 0, rz: 0,
      materials: [
        textureSlot(0, 0xff112233),
        { slot: 1, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0x80ff0000 },
        { slot: 2, kind: "texture", modelId: 0, txdName: "", textureName: "", colorARGB: 0 },
        {
          slot: 3, kind: "text", modelId: -1, txdName: "", textureName: "", colorARGB: 0,
          text: 'Validasi "teks" 100% \\ baris\nkedua', materialSize: 90, fontFace: "Arial",
          fontSize: 24, bold: true, fontColorARGB: 0xffffffff, backColorARGB: 0, textAlignment: 0,
        },
      ],
      note: "gabungan 4 slot tekstur+warna/alpha/teks (escaping)" },
  ];
}

/**
 * Studio-preview variant of the material scene. The export/runtime
 * scene above deliberately uses slots 0-3 (valid SA-MP material
 * indices regardless of the DFF), but preview can only apply a slot
 * that maps to a material the model actually has — bar_gatebar01
 * has 2, so demanding preview application of slots 2/3 failed the
 * first Windows run (evidence 08a1c14) even though export/runtime
 * passed. This variant keeps the first five objects, makes the
 * combined object use only slots inside `materialCount`
 * (texture+tint on slot 0, escaping text on slot 1 when present),
 * and adds one explicit unmapped probe at slot == materialCount
 * (when <= 15) whose expected preview behaviour is the labelled
 * "di luar daftar material" non-application — asserted as such by
 * the caller, never silently accepted for demanded slots.
 */
export function materialPreviewSceneObjects(modelId, textureSource, materialCount) {
  const count = Number.isInteger(materialCount) && materialCount >= 0 ? materialCount : 0;
  const scene = materialSceneObjects(modelId, textureSource).slice(0, 5);
  const { x: bx, y: by, groundZ } = VISUAL_BASE;
  const z = groundZ + 0.5;
  const combined = [];
  if (count >= 1) {
    combined.push({
      slot: 0, kind: "texture", modelId,
      txdName: textureSource.txdName, textureName: textureSource.textureName,
      colorARGB: 0xff112233,
    });
  }
  if (count >= 2) {
    combined.push({
      slot: 1, kind: "text", modelId: -1, txdName: "", textureName: "", colorARGB: 0,
      text: 'Validasi "teks" 100% \\ baris\nkedua', materialSize: 90, fontFace: "Arial",
      fontSize: 24, bold: true, fontColorARGB: 0xffffffff, backColorARGB: 0, textAlignment: 0,
    });
  }
  scene.push({
    modelId, x: bx + 50, y: by, z, rx: 0, ry: 0, rz: 0,
    materials: combined,
    note: `gabungan preview ${combined.length} slot di dalam daftar material model (${count} material)`,
  });
  if (count <= 15) {
    scene.push({
      modelId, x: bx + 60, y: by, z, rx: 0, ry: 0, rz: 0,
      materials: [{
        slot: count, kind: "texture", modelId: -1, txdName: "", textureName: "",
        colorARGB: 0xffff00ff,
      }],
      note: `probe slot ${count} tak terpetakan (model ${count} material): ` +
        "preview berlabel tidak menerapkan, ekspor tetap menulis apa adanya",
      expectedUnmappedSlot: count,
    });
  }
  return scene;
}

const escapePawn = (raw) => String(raw)
  .replace(/\\/g, "\\\\")
  .replace(/"/g, '\\"')
  .replace(/\n/g, "\\n")
  .replace(/\r/g, "\\r")
  .replace(/\t/g, "\\t");
const argbLiteral = (v) => (v === 0 ? "0" : `0x${(v >>> 0).toString(16).toUpperCase().padStart(8, "0")}`);

/**
 * Fixture material call lines in exporter shape (handle capture only
 * for material objects). Hand-written fixture for the no-CDP fallback,
 * labelled as such by the caller — never presented as app export.
 */
export function fixtureMaterialCallLines(target, objects) {
  const creates = fixtureCallLines(target, objects);
  const lines = [];
  let handleCounter = 0;
  objects.forEach((object, i) => {
    const materials = [...(object.materials ?? [])].sort((a, b) => a.slot - b.slot);
    if (materials.length === 0) {
      lines.push(creates[i]);
      return;
    }
    handleCounter += 1;
    const handle = `obj_${handleCounter}`;
    lines.push(`new ${handle} = ${creates[i]}`);
    for (const m of materials) {
      if (m.kind === "text") {
        const tail = `${m.materialSize}, "${escapePawn(m.fontFace)}", ${m.fontSize}, ${m.bold ? 1 : 0}, ` +
          `${argbLiteral(m.fontColorARGB)}, ${argbLiteral(m.backColorARGB)}, ${m.textAlignment}`;
        if (target === "player") {
          lines.push(`${MATERIAL_TEXT_FN[target]}(0, ${handle}, "${escapePawn(m.text)}", ${m.slot}, ${tail});`);
        } else if (target === "samp") {
          lines.push(`${MATERIAL_TEXT_FN[target]}(${handle}, "${escapePawn(m.text)}", ${m.slot}, ${tail});`);
        } else {
          lines.push(`${MATERIAL_TEXT_FN[target]}(${handle}, ${m.slot}, "${escapePawn(m.text)}", ${tail});`);
        }
      } else {
        const tail = `${m.slot}, ${m.modelId}, "${escapePawn(m.txdName)}", "${escapePawn(m.textureName)}", ${argbLiteral(m.colorARGB)}`;
        lines.push(target === "player"
          ? `${MATERIAL_FN[target]}(0, ${handle}, ${tail});`
          : `${MATERIAL_FN[target]}(${handle}, ${tail});`);
      }
    }
  });
  return lines;
}

/**
 * Probe include texts for material getter declarations. Returns
 * { [fn]: { params: [{ name, reference, array, hasDefault }], declaration } }
 * for every getter actually declared; absent getters stay absent.
 */
export function probeGetterDeclarations(includeTexts) {
  const found = {};
  const wanted = new Set(
    Object.values(MATERIAL_GETTER_FN).flatMap((g) => [g.texture, g.text]),
  );
  for (const text of Object.values(includeTexts ?? {})) {
    if (!text) continue;
    for (const fn of wanted) {
      if (found[fn]) continue;
      const match = new RegExp(
        `(?:native|forward|stock)\\s+(?:[A-Za-z_][\\w:]*\\s*:\\s*)?${fn}\\s*\\(([^;]*?)\\)\\s*;`,
      ).exec(text);
      if (!match) continue;
      const params = match[1].trim() === ""
        ? []
        : splitCallArgs(`F(${match[1]})`).map((raw) => {
            const param = raw.trim();
            const hasDefault = param.includes("=");
            const decl = param.split("=")[0].trim();
            const reference = decl.startsWith("&");
            const array = /\[\s*\]\s*$/.test(decl) || /\[\s*\d+\s*\]\s*$/.test(decl);
            const name = decl
              .replace(/^&/, "")
              .replace(/^[A-Za-z_][\w]*\s*:\s*/, "")
              .replace(/\[.*\]$/, "")
              .trim();
            return { name, reference, array, hasDefault };
          });
      found[fn] = { params, declaration: match[0].trim() };
    }
  }
  return found;
}

/**
 * Generate read-back lines for one slot from a probed getter
 * declaration. Parameter roles are matched by name (objectid/playerid/
 * materialindex); reference params get a variable, arrays a buffer,
 * defaulted params are omitted. Printed as
 * `MATERIAL_GET <target> <objectIndex> <slot> <kind> name=value ...`.
 * Returns null when the declaration cannot drive a call (no objectid
 * or materialindex parameter) — the caller records an observation.
 */
export function buildGetterCallLines({ target, objectIndex, slot, kind, idVar, declaration }) {
  if (!declaration) return null;
  const names = declaration.params.map((p) => p.name.toLowerCase());
  if (!names.some((n) => /object/.test(n)) || !names.some((n) => /materialindex|index|slot/.test(n))) {
    return null;
  }
  const fn = MATERIAL_GETTER_FN[target][kind];
  const decls = [];
  const callArgs = [];
  const printed = [];
  declaration.params.forEach((param, i) => {
    const lower = param.name.toLowerCase();
    if (/player/.test(lower) && !/object/.test(lower)) {
      callArgs.push("0");
      return;
    }
    if (/object/.test(lower)) {
      callArgs.push(idVar);
      return;
    }
    if (/materialindex|index|slot/.test(lower)) {
      callArgs.push(String(slot));
      return;
    }
    if (param.hasDefault && !param.reference && !param.array) {
      // Trailing defaulted size/length params: omit only when every
      // later param is also defaulted; otherwise pass the default-ish 0
      // would change semantics, so pass sizeof of nothing is wrong too.
      const restDefaulted = declaration.params
        .slice(i)
        .every((p) => p.hasDefault && !p.reference && !p.array);
      if (restDefaulted) return;
    }
    const varName = `mg_${param.name.replace(/[^\w]/g, "_")}`;
    if (param.array) {
      decls.push(`\t\tnew ${varName}[128];`);
      callArgs.push(varName);
      printed.push({ name: param.name, varName, format: "%s" });
    } else if (param.reference) {
      decls.push(`\t\tnew ${varName};`);
      callArgs.push(varName);
      printed.push({ name: param.name, varName, format: "%d" });
    } else {
      callArgs.push("0");
    }
  });
  const format = printed.map((p) => `${p.name}=${p.format}`).join(" ");
  const values = printed.map((p) => p.varName).join(", ");
  return [
    "\t\t{",
    ...decls,
    `\t\t\t${fn}(${callArgs.join(", ")});`,
    `\t\t\tprintf("MATERIAL_GET ${target} ${objectIndex} ${slot} ${kind} ${format}"${values ? `, ${values}` : ""});`,
    "\t\t}",
  ];
}

/**
 * Isolated runtime gamemode for the material scene. Sections carry
 * parsed objects (parseMaterialExport shape); create handles are
 * rebound to a local id, material lines run verbatim, position/valid
 * read back, and getter read-back lines run only for getters probed
 * in Bent's includes. MATERIAL_DONE prints before the exit timer.
 */
export function buildMaterialRuntimeGamemode(sections, provenance, getters = {}) {
  const needsStreamer = sections.some((s) => STREAMER_TARGETS.includes(s.target));
  const lines = [
    `// validate-material runtime gamemode (P7-4) — ${provenance}`,
    "// Server salinan terisolasi saja. Getter material hanya dipanggil bila",
    "// deklarasinya ditemukan di include Bent (probe); tanpa getter hasil",
    "// baca-balik material adalah observasi, bukan lulus.",
    "#include <a_samp>",
    ...(needsStreamer ? ["#include <streamer>"] : []),
    "",
    "forward MaterialExit();",
    "public MaterialExit()",
    "{",
    '\tSendRconCommand("exit");',
    "}",
    "",
    "main() {}",
    "",
    "public OnGameModeInit()",
    "{",
  ];
  for (const section of sections) {
    lines.push(`\t// --- target ${section.target} (${section.objects.length} objek) ---`);
    if (section.target === "player") {
      lines.push(
        '\tprintf("RUNTIME_PLAYER_CONNECTED %d", IsPlayerConnected(0));',
        "\t// Player object tanpa client terhubung: observasi, bukan asersi.",
      );
    }
    section.objects.forEach((object, index) => {
      const createBody = object.createLine
        .replace(/^new\s+obj_\d+\s*=\s*/, "")
        .replace(/;\s*$/, "");
      lines.push("\t{", `\t\tnew id = ${createBody};`);
      for (const materialLine of object.materialLines) {
        lines.push(`\t\t${object.handle ? materialLine.replaceAll(object.handle, "id") : materialLine}`);
      }
      lines.push(...reportLines(section.target, index, "id"));
      for (const slot of object.slots) {
        const declaration = getters[MATERIAL_GETTER_FN[section.target][slot.kind]];
        const getterLines = buildGetterCallLines({
          target: section.target,
          objectIndex: index,
          slot: slot.slot,
          kind: slot.kind,
          idVar: "id",
          declaration,
        });
        if (getterLines) lines.push(...getterLines);
      }
      lines.push("\t}");
    });
  }
  lines.push(
    '\tprint("MATERIAL_DONE");',
    '\tSetTimer("MaterialExit", 1000, false);',
    "\treturn 1;",
    "}",
    "",
  );
  return lines.join("\n");
}

/** Parse MATERIAL_GET / RUNTIME_OBJ lines from a material server log. */
export function parseMaterialLog(logText) {
  const base = parseServerLog(logText);
  const gets = new Map();
  const re = /MATERIAL_GET\s+(samp|player|streamer-ex|streamer)\s+(\d+)\s+(\d+)\s+(texture|text)\s*(.*)/g;
  let m;
  while ((m = re.exec(logText)) !== null) {
    const values = {};
    for (const pair of m[5].trim().split(/\s+/).filter(Boolean)) {
      const eq = pair.indexOf("=");
      if (eq > 0) values[pair.slice(0, eq).toLowerCase()] = pair.slice(eq + 1);
    }
    gets.set(`${m[1]}:${Number(m[2])}:${Number(m[3])}:${m[4]}`, values);
  }
  return { ...base, gets, materialDoneSeen: logText.includes("MATERIAL_DONE") };
}

/**
 * Evaluate one target's material runtime read-back. Object acceptance
 * follows evaluateTarget labels (player = observed). Getter values,
 * when a getter was probed and printed, are compared for texture
 * slots (modelid/txd/texture/color, colour unsigned-normalised);
 * text getter values are recorded as observations (encoding/truncation
 * semantics unproven). Without a getter, material read-back is
 * explicitly "observed-no-getter", never a pass.
 */
export function evaluateMaterialTarget(target, objects, log, getters = {}) {
  const asserted = target !== "player";
  const failures = [];
  const observations = [];
  const comparisons = objects.map((object, index) => {
    const reported = log.objects.get(`${target}:${index}`) ?? null;
    const row = { index, handle: object.handle, reported, slots: [], ok: false };
    if (!reported) {
      if (asserted) failures.push(`${target} objek ${index}: tidak ada baris RUNTIME_OBJ`);
      return row;
    }
    row.ok = reported.valid;
    if (asserted && !reported.valid) {
      failures.push(`${target} objek ${index}: valid=0 (returnedId=${reported.returnedId})`);
    }
    for (const slot of object.slots) {
      const getterFn = MATERIAL_GETTER_FN[target][slot.kind];
      const hasGetter = Boolean(getters[getterFn]);
      const values = log.gets.get(`${target}:${index}:${slot.slot}:${slot.kind}`) ?? null;
      const slotRow = {
        slot: slot.slot,
        kind: slot.kind,
        getter: hasGetter ? getterFn : null,
        values,
        ok: null,
      };
      if (!hasGetter) {
        slotRow.ok = null;
        observations.push(
          `${target} objek ${index} slot ${slot.slot}: getter ${getterFn} tidak ada di include — ` +
            "material tidak dibaca balik (observasi, bukan lulus)",
        );
      } else if (!values) {
        slotRow.ok = false;
        if (asserted) {
          failures.push(`${target} objek ${index} slot ${slot.slot}: getter ada tapi tidak mencetak MATERIAL_GET`);
        } else {
          observations.push(`${target} objek ${index} slot ${slot.slot}: getter tidak mencetak nilai (observasi player)`);
        }
      } else if (slot.kind === "texture") {
        const pick = (...names) => {
          for (const name of names) if (values[name] !== undefined) return values[name];
          return undefined;
        };
        const gotModel = pick("modelid", "model");
        const gotTxd = pick("txdname", "txd");
        const gotTexture = pick("texturename", "texture");
        const gotColor = pick("materialcolor", "color");
        const checks = [];
        if (gotModel !== undefined) checks.push(Number(gotModel) === slot.modelId);
        if (gotTxd !== undefined) checks.push(gotTxd.toLowerCase() === slot.txdName.toLowerCase());
        if (gotTexture !== undefined) checks.push(gotTexture.toLowerCase() === slot.textureName.toLowerCase());
        if (gotColor !== undefined) checks.push((Number(gotColor) >>> 0) === (slot.colorARGB >>> 0));
        slotRow.ok = checks.length > 0 && checks.every(Boolean);
        slotRow.checks = checks.length;
        if (!slotRow.ok && asserted) {
          failures.push(
            `${target} objek ${index} slot ${slot.slot}: getter ${JSON.stringify(values)} != ekspor ` +
              `(modelId=${slot.modelId} txd=${slot.txdName} texture=${slot.textureName} color=0x${(slot.colorARGB >>> 0).toString(16)})`,
          );
        }
      } else {
        slotRow.ok = null;
        observations.push(
          `${target} objek ${index} slot ${slot.slot}: nilai getter teks dicatat apa adanya ` +
            `${JSON.stringify(values)} (semantik encoding/pemotongan belum terbukti)`,
        );
      }
      row.slots.push(slotRow);
    }
    return row;
  });
  const anyGetter = objects.some((o) =>
    o.slots.some((slot) => getters[MATERIAL_GETTER_FN[target][slot.kind]]),
  );
  let status;
  let evidence;
  if (!asserted) {
    status = "observed-player-without-client";
    evidence = "observed";
  } else if (failures.length > 0) {
    status = "failed";
    evidence = "server-side-automatic";
  } else if (anyGetter) {
    status = "passed-with-getter-readback";
    evidence = "server-side-automatic";
  } else {
    status = "passed-objects-only-material-observed-no-getter";
    evidence = "server-side-automatic";
  }
  return { target, status, evidence, comparisons, failures, observations, anyGetter };
}

/**
 * Material-text value used by the validate-pawn-compile CDP scene. It
 * deliberately contains a quote, a percent sign, a backslash and a real
 * newline so the exporter escaping is exercised end to end.
 */
export const PAWN_COMPILE_MATERIAL_TEXT = 'Validasi "teks" 100% \\ baris\nkedua';

/**
 * CDP setup expression for validate-pawn-compile: builds the 3-object
 * test scene (material object a, scaled object b, model-less object c)
 * in the running studio and returns their ids plus the item list.
 *
 * Every interpolated value goes through JSON.stringify. Writing the
 * material text as a quoted literal inside this template literal was
 * the Windows failure of 2026-12-28: the template turned \n into a raw
 * newline inside a single-quoted string in the sent expression, so the
 * WebView rejected the whole eval with "SyntaxError: Invalid or
 * unexpected token" before any app code ran (app version irrelevant).
 */
export function pawnCompileSetupExpression(entry, modelId) {
  return `(async () => {
        const d = window.__objectExplorerStudio;
        d.clearScene();
        const a = await d.addObject(${JSON.stringify(entry)}, { modelId: ${JSON.stringify(modelId)}, at: [12.5, -34.25, 1.5] });
        const b = await d.addObject(${JSON.stringify(entry)}, { modelId: ${JSON.stringify(modelId)}, at: [-100.125, 200.5, 3.25] });
        const c = await d.addObject(${JSON.stringify(entry)}, { modelId: null, at: [0, 0, 1] });
        await d.loadTemplate(${JSON.stringify(entry)});
        d.transform(a, { x: 12.5, y: -34.25, z: 1.5, rx: 0, ry: 0, rz: -90 });
        d.transform(b, { x: -100.125, y: 200.5, z: 3.25, rx: -15.5, ry: 10.25, rz: 270, sx: 1.5 });
        if (typeof d.setMaterials !== "function") {
          throw new Error("debug hook setMaterials tidak ada — build aplikasi belum P7-2/P7-3");
        }
        const materialOk = d.setMaterials(a, [
          { slot: 0, modelId: ${JSON.stringify(modelId)}, txdName: "validationtxd", textureName: "validationtexture", colorARGB: 0xFF112233 },
          { slot: 1, modelId: -1, txdName: "", textureName: "", colorARGB: 0x80FF0000 },
          { slot: 2, modelId: 0, txdName: "", textureName: "", colorARGB: 0 },
          { slot: 3, kind: "text", modelId: -1, txdName: "", textureName: "", colorARGB: 0,
            text: ${JSON.stringify(PAWN_COMPILE_MATERIAL_TEXT)}, materialSize: 90, fontFace: "Arial",
            fontSize: 24, bold: true, fontColorARGB: 0xFFFFFFFF, backColorARGB: 0, textAlignment: 0 },
        ]);
        if (!materialOk) throw new Error("setMaterials objek uji ditolak");
        if (typeof d.groupSelected === "function") {
          d.select([a, b]);
          d.groupSelected();
        }
        return { a, b, c, items: d.items() };
      })()`;
}
