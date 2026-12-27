// Phase 5 + Phase 6 P6-4 langkah 5 — Pawn export compile validation with
// the real pawncc compilers (Windows): SA-MP pawncc (proven in Phase 5)
// AND open.mp qawno pawncc when available.
//
// Takes real export code from the studio debug hook (exportPawn) over CDP —
// 4 targets (samp/player/streamer/streamer-ex), precision samples 0/3/6,
// comments, group headers, a scale warning and a skipped object, plus the
// P6-4 fix cases that produce export lines (streamer streamdistance
// negative = static, Ex area/priority, samp/player draw distance, rotation
// normalization from rz=-90, and the new two-section paste header) —
// assembles each export into a minimal gamemode by following its own
// header instructions (Bagian 1 include at the top, Bagian 2 calls inside
// OnGameModeInit), compiles every file with each available compiler, and
// records exit code, warnings/errors, .amx size and include versions.
// A negative test (undefined symbol) must FAIL to compile.
//
// qawno discovery is limited and documented: --qawno <path> / env QAWNO,
// then a short candidate list (see QAWNO_CANDIDATES below); the searched
// paths are recorded in the report. Nothing is downloaded. When qawno is
// not found the SA-MP results are still recorded, the report marks
// open.mp as prerequisite-missing, and the exit code is 2 (never a false
// success) unless --samp-only was passed explicitly.
//
// Safety fence (P7-6): --pawncc/--include/--qawno/--qawno-include (flag,
// env, default, and every derived candidate) pointing into
// SERVER_SAMP_CEF — including via junction/symlink — is refused with
// exit 2 before anything is stat'ed, read, or executed.
//
// Without CDP there is no real export code: use --structural-only, which
// generates clearly-labelled fixture code in the export format and only runs
// structural checks (call shape, argument counts, precision formatting,
// comments). Structural mode is NOT compilation and says so in its JSON.
//
// WARNING (CDP mode): clears the current studio scene; run disposable.
//
// Usage:
//   node scripts/validate-pawn-compile.mjs [--pawncc <path>] [--include <dir>]
//                                          [--qawno <path>] [--qawno-include <dir>]
//                                          [--samp-only]
//   node scripts/validate-pawn-compile.mjs --structural-only
// Exit codes: 0 pass (both compilers, or --samp-only / structural-only) ·
//             1 compile/structural failure ·
//             2 prerequisite missing (pawncc/include/CDP absent without
//               --structural-only: no report written; or qawno absent
//               without --samp-only: SA-MP results recorded, open.mp
//               marked prerequisite-missing, no success claimed).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  PrereqError,
  VALIDATION_DIR,
  gotoStudio,
  parseFlags,
  runMain,
  sleep,
  tryConnectCdp,
  writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPath, assertNoForbiddenPaths } from "./lib-guard.mjs";

const USAGE = `validate-pawn-compile.mjs — kompilasi ekspor Pawn dengan pawncc nyata

Usage:
  node scripts/validate-pawn-compile.mjs [flags]

Flags:
  --pawncc <path>     Path pawncc.exe
                      (default D:\\Projects\\GM_MAPPING\\pawno\\pawncc.exe, env PAWNCC)
  --include <dir>     Folder include Pawn (a_samp.inc + streamer.inc).
                      Default: <folder pawncc>\\include, lalu ..\\include.
  --qawno <path>      Path pawncc open.mp (qawno\\pawncc.exe), env QAWNO.
                      Tanpa flag: pencarian terbatas terdokumentasi
                      (qawno\\pawncc.exe di cwd, ..\\qawno\\pawncc.exe dari
                      folder pawncc SA-MP, D:\\open.mp\\qawno\\pawncc.exe,
                      C:\\open.mp\\qawno\\pawncc.exe). Tidak ada unduhan.
                      Tidak ketemu -> exit 2 (hasil SA-MP tetap dicatat,
                      open.mp ditandai prasyarat belum terpenuhi).
  --qawno-include <dir> Folder include qawno. Default: <folder qawno>\\include,
                      lalu ..\\include. Folder include SA-MP ikut dipakai
                      sebagai jalur include kedua (streamer.inc).
  --samp-only         Lewati kompilasi open.mp secara eksplisit; laporan
                      menandai open.mp dilewati, bukan lulus.
  --structural-only   TANPA CDP dan TANPA kompilasi: fixture berbentuk ekspor
                      + cek struktural saja. Bukan bukti kompilasi.
  --entry <name>      Entry DFF scene uji CDP (default flowera.dff)
  --model-id <n>      Model ID scene uji CDP (default 325)
${CDP_USAGE}

Hasil: validation/pawn/*.pwn (+ .amx) dan validation/pawn-compile.json.
pawncc tidak ada -> exit 2 (kecuali --structural-only).
Segmen path SERVER_SAMP_CEF (termasuk via junction/symlink) pada
--pawncc/--include/--qawno/--qawno-include DITOLAK (exit 2) sebelum
apa pun dibaca/dieksekusi.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    pawncc: {
      type: "string",
      default: "D:\\Projects\\GM_MAPPING\\pawno\\pawncc.exe",
      env: "PAWNCC",
    },
    include: { type: "string", default: "" },
    qawno: { type: "string", default: "", env: "QAWNO" },
    "qawno-include": { type: "string", default: "" },
    "samp-only": { type: "boolean", default: false },
    "structural-only": { type: "boolean", default: false },
    entry: { type: "string", default: "flowera.dff" },
    "model-id": { type: "number", default: 325 },
  },
  USAGE,
);

const PAWN_DIR = resolve(VALIDATION_DIR, "pawn");
const TARGETS = ["samp", "player", "streamer", "streamer-ex"];
const EXPECTED_CALL = {
  samp: { fn: "CreateObject", args: [7, 8] },
  player: { fn: "CreatePlayerObject", args: [8, 9] },
  streamer: { fn: "CreateDynamicObject", args: [12, 14] },
  "streamer-ex": { fn: "CreateDynamicObjectEx", args: [14] },
};
const EXPORT_PLAN = [
  ...TARGETS.map((target) => ({ target, precision: 3 })),
  { target: "streamer", precision: 0 },
  { target: "streamer", precision: 6 },
  { target: "samp", precision: 0 },
  { target: "samp", precision: 6 },
  // P6-4 fix cases that produce export lines and must compile as-is.
  // (Skip/warning-only cases produce no call lines; they are covered by
  // scripts/test-pawn.mjs, and their footer comments ride along here.)
  { target: "streamer", precision: 3, variant: "static", extra: { streamDistance: -1 } },
  {
    target: "streamer-ex",
    precision: 3,
    variant: "area-priority",
    extra: { worldId: 5, interiorId: 2, areaId: 3, priority: 9 },
  },
  { target: "samp", precision: 3, variant: "draw-distance", extra: { drawDistance: 300 } },
  {
    target: "player",
    precision: 3,
    variant: "literal-draw-distance",
    extra: { playerId: 4, drawDistance: 500 },
  },
  // P7-2/P7-3: material texture+color and material-text per target
  // (handle capture + Set...Material / Set...MaterialText). The CDP scene
  // gives object a four slots (texture / color-only / alpha / text);
  // fixture mode emits the same shape hand-written.
  ...TARGETS.map((target) => ({ target, precision: 3, variant: "material" })),
  ...TARGETS.map((target) => ({ target, precision: 3, variant: "material-text" })),
];

const MATERIAL_FN = {
  samp: { fn: "SetObjectMaterial", args: 6 },
  player: { fn: "SetPlayerObjectMaterial", args: 7 },
  streamer: { fn: "SetDynamicObjectMaterial", args: 6 },
  "streamer-ex": { fn: "SetDynamicObjectMaterial", args: 6 },
};
// P7-3: material-text arg counts include the handle (and playerid).
// Order differs: samp/player text before slot, streamer slot before text.
const MATERIAL_TEXT_FN = {
  samp: { fn: "SetObjectMaterialText", args: 10 },
  player: { fn: "SetPlayerObjectMaterialText", args: 11 },
  streamer: { fn: "SetDynamicObjectMaterialText", args: 10 },
  "streamer-ex": { fn: "SetDynamicObjectMaterialText", args: 10 },
};

/** Limited, documented qawno candidate search (existence checks only). */
function qawnoCandidates(pawnccPath) {
  return [
    resolve("qawno", "pawncc.exe"),
    resolve(dirname(pawnccPath), "..", "qawno", "pawncc.exe"),
    "D:\\open.mp\\qawno\\pawncc.exe",
    "C:\\open.mp\\qawno\\pawncc.exe",
  ];
}

/** Count top-level arguments in a Pawn call line (braces nest, string
 * literals with escapes are skipped so commas in material text do not
 * count as argument separators). */
function argCount(callLine) {
  const open = callLine.indexOf("(");
  const close = callLine.lastIndexOf(")");
  if (open === -1 || close === -1) return -1;
  const inner = callLine.slice(open + 1, close).trim();
  if (!inner) return 0;
  let depth = 0;
  let count = 1;
  let inString = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{" || ch === "(") depth += 1;
    else if (ch === "}" || ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) count += 1;
  }
  return count;
}

function structuralChecks(target, precision, code, variant = "") {
  const failures = [];
  const { fn, args } = EXPECTED_CALL[target];
  const allLines = code.split(/\r?\n/);
  // Material objects capture the handle: `new obj_<n> = Create...(…);`
  const callLines = allLines
    .filter((l) => l.startsWith(`${fn}(`) || new RegExp(`^new obj_\\d+ = ${fn}\\(`).test(l))
    .map((l) => l.replace(/^new obj_\d+ = /, ""));
  const materialLines = allLines.filter((l) =>
    new RegExp(`^${MATERIAL_FN[target].fn}\\(`).test(l));
  const materialTextLines = allLines.filter((l) =>
    new RegExp(`^${MATERIAL_TEXT_FN[target].fn}\\(`).test(l));
  if (callLines.length === 0) failures.push(`tidak ada panggilan ${fn}(...)`);
  for (const line of callLines) {
    const n = argCount(line);
    if (!args.includes(n)) failures.push(`${fn} argumen ${n}, diharapkan ${args.join("/")}: ${line}`);
    // Float literals in the call must carry exactly `precision` decimals.
    const floats = line.match(/-?\d+\.\d+/g) ?? [];
    for (const f of floats) {
      if (f.split(".")[1].length !== precision) {
        failures.push(`presisi ${precision}: literal ${f} salah format dalam ${line}`);
      }
    }
    if (/NaN|undefined|null/.test(line)) failures.push(`literal tidak valid dalam ${line}`);
  }
  const include = target === "samp" || target === "player" ? "#include <a_samp>" : "#include <streamer>";
  if (!code.includes(include)) failures.push(`include ${include} tidak ada`);
  if (!/\/\/ Group:/.test(code)) failures.push("komentar grup (// Group:) tidak ada");
  if (!/scale preview-only|WARNING.*skala/.test(code)) failures.push("peringatan skala tidak ada");
  if (!/\/\/ SKIPPED/.test(code)) failures.push("catatan objek dilewati (// SKIPPED) tidak ada");
  // P6-4/P7-2/P7-3 header: include section before the OnGameModeInit
  // section; material + material-text stated as exported per target,
  // collision not.
  const lines = code.split(/\r?\n/);
  const idx = (re) => lines.findIndex((l) => re.test(l));
  if (!(idx(/Bagian 1: include/) > -1 &&
        idx(/Bagian 1: include/) < idx(/^#include </) &&
        idx(/^#include </) < idx(/Bagian 2: panggilan objek/) &&
        idx(/Bagian 2: panggilan objek/) <
          idx(new RegExp(`^(new obj_\\d+ = )?${fn}\\(`)))) {
    failures.push("header dua bagian (Bagian 1 include / Bagian 2 OnGameModeInit) tidak berurutan");
  }
  if (!new RegExp(`Material: slot tekstur\\+warna diekspor sebagai ${MATERIAL_FN[target].fn}, slot teks sebagai ${MATERIAL_TEXT_FN[target].fn}`).test(code) ||
      !/Collision toggle belum didukung/.test(code)) {
    failures.push("catatan material+teks diekspor / collision belum didukung tidak ada di header");
  }
  // P7-2 material shape: right function/arg count, captured handle reused.
  for (const line of materialLines) {
    if (argCount(line) !== MATERIAL_FN[target].args) {
      failures.push(`${MATERIAL_FN[target].fn} argumen ${argCount(line)}, diharapkan ${MATERIAL_FN[target].args}: ${line}`);
    }
    if (!/obj_\d+/.test(line)) failures.push(`baris material tanpa handle obj_<n>: ${line}`);
  }
  if (variant === "material") {
    if (materialLines.length !== 3) {
      failures.push(`varian material: ${materialLines.length} baris ${MATERIAL_FN[target].fn}, diharapkan 3 (tekstur/warna/alpha)`);
    }
    if (!allLines.some((l) => new RegExp(`^new obj_1 = ${fn}\\(`).test(l))) {
      failures.push("varian material: handle capture `new obj_1 = ...` tidak ditemukan");
    }
  }
  // P7-3 material-text shape: right function/arg count, handle reused,
  // and the documented parameter order (streamer slot before text,
  // built-in text before slot; player playerid leads).
  for (const line of materialTextLines) {
    if (argCount(line) !== MATERIAL_TEXT_FN[target].args) {
      failures.push(`${MATERIAL_TEXT_FN[target].fn} argumen ${argCount(line)}, diharapkan ${MATERIAL_TEXT_FN[target].args}: ${line}`);
    }
    if (!/obj_\d+/.test(line)) failures.push(`baris material-text tanpa handle obj_<n>: ${line}`);
    const orderOk =
      target === "player"
        ? /^SetPlayerObjectMaterialText\(0, obj_\d+, "/.test(line)
        : target === "samp"
          ? /^SetObjectMaterialText\(obj_\d+, "/.test(line)
          : /^SetDynamicObjectMaterialText\(obj_\d+, \d+, "/.test(line);
    if (!orderOk) {
      failures.push(`urutan parameter material-text salah untuk ${target}: ${line}`);
    }
  }
  if (variant === "material-text") {
    if (materialTextLines.length !== 1) {
      failures.push(`varian material-text: ${materialTextLines.length} baris ${MATERIAL_TEXT_FN[target].fn}, diharapkan 1`);
    }
    if (!allLines.some((l) => new RegExp(`^new obj_1 = ${fn}\\(`).test(l))) {
      failures.push("varian material-text: handle capture `new obj_1 = ...` tidak ditemukan");
    }
    // The validation text exercises escaping: quote, backslash, newline,
    // percent — all inside one string literal on one line.
    if (!materialTextLines.some((l) => l.includes('\\"') && l.includes("\\\\") &&
        l.includes("\\n") && l.includes("100%"))) {
      failures.push("varian material-text: escaping teks validasi (quote/backslash/newline/persen) tidak ditemukan");
    }
  }
  if (/NaN|Infinity|undefined/.test(code)) failures.push("literal tidak valid di output ekspor");
  // P6-4 variant expectations.
  if (variant === "static" &&
      !(callLines.every((l) => l.includes(`, -1.${"0".repeat(precision)},`)) &&
        /WARNING.*static/.test(code))) {
    failures.push("varian static: streamdistance -1 / catatan static tidak ditemukan");
  }
  if (variant === "area-priority" &&
      !callLines.every((l) => l.includes("{5}, {2}, {-1}, {3}, 9"))) {
    failures.push("varian area-priority: argumen {5}, {2}, {-1}, {3}, 9 tidak ditemukan");
  }
  if (variant === "draw-distance" &&
      !callLines.every((l) => argCount(l) === 8 && l.includes(`, 300.${"0".repeat(precision)});`))) {
    failures.push("varian draw-distance: argumen DrawDistance 300 tidak ditemukan");
  }
  if (variant === "literal-draw-distance" &&
      !callLines.every((l) => l.startsWith("CreatePlayerObject(4,") &&
        l.includes(`, 500.${"0".repeat(precision)});`))) {
    failures.push("varian literal-draw-distance: playerid literal 4 / DrawDistance 500 tidak ditemukan");
  }
  return { callLines: callLines.length, failures };
}

/**
 * Assemble a minimal compilable gamemode by following the export's own
 * header instructions: Bagian 1 (#include lines) goes at the top of the
 * file, Bagian 2 (calls + comments) inside OnGameModeInit. a_samp is
 * always included first (streamer.inc expects it), then the export's own
 * include when different.
 */
function wrapGamemode(target, exportCode, provenance) {
  const exportLines = exportCode.split(/\r?\n/);
  const includeLines = exportLines.filter((l) => /^\s*#include\s*</.test(l)).map((l) => l.trim());
  const body = exportLines.filter((l) => !/^\s*#include\s*</.test(l)).join("\n");
  const includes = ["#include <a_samp>", ...includeLines.filter((l) => l !== "#include <a_samp>")];
  const lines = [
    `// validate-pawn-compile gamemode — ${provenance}`,
    "// Disusun mengikuti instruksi header ekspor: Bagian 1 include di atas,",
    "// Bagian 2 panggilan di dalam OnGameModeInit.",
    ...includes,
    "",
    "main() {}",
    "",
    "public OnGameModeInit()",
    "{",
    body,
    "\treturn 1;",
    "}",
    "",
  ];
  return lines.join("\n");
}

/**
 * Fixture export code for --structural-only, in the exact shape pawn.ts emits
 * (header, include, group/comment lines, calls, skipped/scale notes).
 * This is hand-written fixture data, NOT output of the app.
 */
function fixtureExport(target, precision, variant = "") {
  const f = (v) => v.toFixed(precision);
  const objects = [
    { name: "fixture flower a", x: 12.5, y: -34.25, z: 1.5, rx: 0, ry: 0, rz: 270 },
    { name: "fixture flower b (scaled)", x: -100.125, y: 200.5, z: 3.25, rx: 344.5, ry: 10.25, rz: 270 },
  ];
  const call = (o) => {
    const pos = `${f(o.x)}, ${f(o.y)}, ${f(o.z)}, ${f(o.rx)}, ${f(o.ry)}, ${f(o.rz)}`;
    if (variant === "static") {
      return `CreateDynamicObject(${flags["model-id"]}, ${pos}, -1, -1, -1, ${f(-1)}, ${f(0)});`;
    }
    if (variant === "area-priority") {
      return `CreateDynamicObjectEx(${flags["model-id"]}, ${pos}, ${f(300)}, ${f(0)}, {5}, {2}, {-1}, {3}, 9);`;
    }
    if (variant === "draw-distance") {
      return `CreateObject(${flags["model-id"]}, ${pos}, ${f(300)});`;
    }
    if (variant === "literal-draw-distance") {
      return `CreatePlayerObject(4, ${flags["model-id"]}, ${pos}, ${f(500)});`;
    }
    switch (target) {
      case "samp": return `CreateObject(${flags["model-id"]}, ${pos});`;
      case "player": return `CreatePlayerObject(0, ${flags["model-id"]}, ${pos});`;
      case "streamer":
        return `CreateDynamicObject(${flags["model-id"]}, ${pos}, -1, -1, -1, ${f(300)}, ${f(0)});`;
      case "streamer-ex":
        return `CreateDynamicObjectEx(${flags["model-id"]}, ${pos}, ${f(300)}, ${f(0)}, {-1}, {-1}, {-1}, {-1}, 0);`;
      default: return "";
    }
  };
  const include = target === "samp" || target === "player" ? "a_samp" : "streamer";
  return [
    "// GTA SA-MP Object Explorer — Mapping Studio",
    "// FIXTURE structural-only: bukan output aplikasi, bukan hasil kompilasi.",
    `// Material: slot tekstur+warna diekspor sebagai ${MATERIAL_FN[target].fn}, slot teks sebagai ${MATERIAL_TEXT_FN[target].fn} (fixture). Collision toggle belum didukung ekspor ini.`,
    "// --- Bagian 1: include — taruh di atas file gamemode, di luar fungsi apa pun ---",
    `#include <${include}>`,
    "// --- Bagian 2: panggilan objek — tempel di dalam OnGameModeInit ---",
    "",
    "// Group: fixture-group",
    `// ${objects[0].name}`,
    ...(variant === "material" || variant === "material-text"
      ? [
          `new obj_1 = ${call(objects[0])}`,
          ...(target === "player"
            ? [
                `SetPlayerObjectMaterial(0, obj_1, 0, ${flags["model-id"]}, "validationtxd", "validationtexture", 0xFF112233);`,
                `SetPlayerObjectMaterial(0, obj_1, 1, -1, "", "", 0x80FF0000);`,
                `SetPlayerObjectMaterial(0, obj_1, 2, 0, "", "", 0);`,
                'SetPlayerObjectMaterialText(0, obj_1, "Validasi \\"teks\\" 100% \\\\ baris\\nkedua", 3, 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128',
              ]
            : target === "samp"
              ? [
                  `${MATERIAL_FN[target].fn}(obj_1, 0, ${flags["model-id"]}, "validationtxd", "validationtexture", 0xFF112233);`,
                  `${MATERIAL_FN[target].fn}(obj_1, 1, -1, "", "", 0x80FF0000);`,
                  `${MATERIAL_FN[target].fn}(obj_1, 2, 0, "", "", 0);`,
                  'SetObjectMaterialText(obj_1, "Validasi \\"teks\\" 100% \\\\ baris\\nkedua", 3, 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128',
                ]
              : [
                  `${MATERIAL_FN[target].fn}(obj_1, 0, ${flags["model-id"]}, "validationtxd", "validationtexture", 0xFF112233);`,
                  `${MATERIAL_FN[target].fn}(obj_1, 1, -1, "", "", 0x80FF0000);`,
                  `${MATERIAL_FN[target].fn}(obj_1, 2, 0, "", "", 0);`,
                  'SetDynamicObjectMaterialText(obj_1, 3, "Validasi \\"teks\\" 100% \\\\ baris\\nkedua", 90, "Arial", 24, 1, 0xFFFFFFFF, 0, 0); // OBJECT_MATERIAL_SIZE_256x128',
                ]),
        ]
      : [call(objects[0])]),
    `// ${objects[1].name} [scale preview-only]`,
    call(objects[1]),
    "",
    "// --- Catatan export (1 dilewati, 2 peringatan) ---",
    "// SKIPPED [fixture unknown] unknown.dff: Model ID tidak diketahui (tidak ada di IDE)",
    "// WARNING [fixture flower b (scaled)] skala (1.500, 1.000, 1.000) tidak didukung — diekspor tanpa skala",
    ...(variant === "static"
      ? ["// WARNING streamDistance -1 negatif: objek menjadi static resmi streamer — diekspor apa adanya"]
      : []),
    "",
  ].join("\r\n");
}

function findIncludeDir(pawnccPath, explicitDir = "") {
  if (explicitDir) {
    assertNoForbiddenPath("--include", explicitDir);
    return explicitDir;
  }
  const dir = dirname(pawnccPath);
  const candidates = [resolve(dir, "include"), resolve(dir, "..", "include")];
  for (const candidate of candidates) assertNoForbiddenPath("folder include turunan", candidate);
  return candidates.find((c) => existsSync(resolve(c, "a_samp.inc"))) ?? candidates[0];
}

/** Records include presence + version defines actually found on disk. */
function includeInfo(includeDirs) {
  for (const dir of includeDirs) assertNoForbiddenPath("folder include", dir);
  const info = {};
  for (const inc of ["a_samp.inc", "streamer.inc"]) {
    const found = includeDirs.map((d) => resolve(d, inc)).find((p) => existsSync(p)) ?? null;
    let version = null;
    if (found) {
      const text = readFileSync(found, "utf8");
      const match =
        /Streamer_IncludeFileVersion\s*=\s*(0x[0-9a-fA-F]+|\d+)/.exec(text) ??
        /#define\s+\w*VERSION\w*\s+\(?\s*(0x[0-9a-fA-F]+|\d[\d.]*)/i.exec(text);
      version = match ? match[1] : null;
    }
    info[inc] = {
      path: found,
      bytes: found ? statSync(found).size : null,
      versionDefine: version,
    };
  }
  return info;
}

function compile(pawnccPath, includeDirs, pwnPath, amxSuffix = "") {
  const dirs = Array.isArray(includeDirs) ? includeDirs : [includeDirs];
  const amxPath = pwnPath.replace(/\.pwn$/i, `${amxSuffix}.amx`);
  const res = spawnSync(
    pawnccPath,
    [pwnPath, ...dirs.map((d) => `-i${d}`), `-o${amxPath}`],
    {
      cwd: PAWN_DIR,
      encoding: "utf8",
      timeout: 60000,
      windowsHide: true,
    },
  );
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  const errors = output.split(/\r?\n/).filter((l) => /error/i.test(l) && l.trim());
  const warnings = output.split(/\r?\n/).filter((l) => /warning/i.test(l) && l.trim());
  return {
    exitCode: res.status,
    spawnError: res.error ? String(res.error.message ?? res.error) : null,
    timedOut: Boolean(res.error && res.error.code === "ETIMEDOUT"),
    errors,
    warnings,
    amxPath,
    amxBytes: existsSync(amxPath) ? statSync(amxPath).size : null,
    output: output.trim().slice(-4000),
  };
}

await runMain("validate-pawn-compile", async () => {
  // Guard first: no compiler/include from production is stat'ed, read,
  // or executed — in structural mode too (the fence is literal).
  assertNoForbiddenPaths({
    "--pawncc": flags.pawncc,
    "--include": flags.include,
    "--qawno": flags.qawno,
    "--qawno-include": flags["qawno-include"],
  });
  const structuralOnly = flags["structural-only"];

  // Prerequisite order matters for fail-safe behaviour: pawncc first (unless
  // structural), so a machine without the compiler never mutates the studio
  // scene and never writes a success report.
  let includeDir = null;
  // open.mp qawno resolution (P6-4 langkah 5). Absence is not fatal to
  // the SA-MP compile, but it is recorded as a missing prerequisite and
  // makes the exit code 2 unless --samp-only was explicit.
  const sampOnly = flags["samp-only"];
  const prerequisiteMissing = [];
  let qawno = null;
  if (!structuralOnly) {
    if (!existsSync(flags.pawncc)) {
      throw new PrereqError(
        `pawncc tidak ditemukan di ${flags.pawncc}. Pakai --pawncc <path> atau env PAWNCC, ` +
          "atau jalankan --structural-only (cek struktural saja, bukan kompilasi). " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    includeDir = findIncludeDir(flags.pawncc, flags.include);
    for (const inc of ["a_samp.inc", "streamer.inc"]) {
      if (!existsSync(resolve(includeDir, inc))) {
        throw new PrereqError(
          `${inc} tidak ditemukan di folder include ${includeDir}. Pakai --include <dir>. ` +
            "Tidak ada laporan yang ditulis.",
        );
      }
    }
    if (sampOnly) {
      qawno = { status: "skipped-by-flag", path: null, searchedPaths: [], includeDirs: [] };
    } else {
      const searchedPaths = flags.qawno ? [flags.qawno] : qawnoCandidates(flags.pawncc);
      for (const candidate of searchedPaths) {
        assertNoForbiddenPath(flags.qawno ? "--qawno" : "kandidat qawno turunan", candidate);
      }
      const found = searchedPaths.find((candidate) => existsSync(candidate)) ?? null;
      if (!found) {
        qawno = {
          status: "prerequisite-missing",
          path: null,
          searchedPaths,
          includeDirs: [],
          reason:
            "pawncc open.mp (qawno) tidak ditemukan di path yang diberikan/dicari terbatas; " +
            "kompilasi open.mp belum terbukti. Beri --qawno <path qawno\\pawncc.exe> bila ada; " +
            "tidak ada yang diunduh.",
        };
        prerequisiteMissing.push(qawno.reason);
      } else {
        const qawnoIncludeDir = findIncludeDir(found, flags["qawno-include"]);
        const includeDirs = [...new Set([qawnoIncludeDir, includeDir])];
        const info = includeInfo(includeDirs);
        if (!info["a_samp.inc"].path || !info["streamer.inc"].path) {
          qawno = {
            status: "prerequisite-missing",
            path: found,
            searchedPaths,
            includeDirs,
            includes: info,
            reason:
              "include a_samp.inc/streamer.inc tidak ditemukan di folder include qawno maupun SA-MP; " +
              "kompilasi open.mp belum terbukti. Pakai --qawno-include <dir>.",
          };
          prerequisiteMissing.push(qawno.reason);
        } else {
          qawno = { status: "available", path: found, searchedPaths, includeDirs, includes: info };
        }
      }
    }
  }

  // Obtain export code: real debug-hook exports via CDP, or fixture.
  const exportsByKey = new Map();
  let provenance;
  if (structuralOnly) {
    provenance = "fixture structural-only (bukan output aplikasi, TIDAK dikompilasi)";
    for (const plan of EXPORT_PLAN) {
      const key = `${plan.target}${plan.variant ? `-${plan.variant}` : ""}-p${plan.precision}`;
      exportsByKey.set(key, {
        ...plan,
        code: fixtureExport(plan.target, plan.precision, plan.variant ?? ""),
        exported: 2,
        skipped: 1,
        warnings: plan.variant === "static" ? 2 : 1,
      });
    }
  } else {
    const cdp = await tryConnectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
    if (!cdp) {
      throw new PrereqError(
        `CDP tidak terjangkau di http://${flags["cdp-host"]}:${flags["cdp-port"]} — kode ekspor nyata ` +
          "butuh aplikasi berjalan dengan WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222. " +
          "Alternatif tanpa aplikasi: --structural-only (bukan kompilasi). Tidak ada laporan yang ditulis.",
      );
    }
    try {
      await gotoStudio(cdp);
      const setup = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.clearScene();
        const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: ${flags["model-id"]}, at: [12.5, -34.25, 1.5] });
        const b = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: ${flags["model-id"]}, at: [-100.125, 200.5, 3.25] });
        const c = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: null, at: [0, 0, 1] });
        await d.loadTemplate(${JSON.stringify(flags.entry)});
        d.transform(a, { x: 12.5, y: -34.25, z: 1.5, rx: 0, ry: 0, rz: -90 });
        d.transform(b, { x: -100.125, y: 200.5, z: 3.25, rx: -15.5, ry: 10.25, rz: 270, sx: 1.5 });
        if (typeof d.setMaterials !== "function") {
          throw new Error("debug hook setMaterials tidak ada — build aplikasi belum P7-2/P7-3");
        }
        const materialOk = d.setMaterials(a, [
          { slot: 0, modelId: ${flags["model-id"]}, txdName: "validationtxd", textureName: "validationtexture", colorARGB: 0xFF112233 },
          { slot: 1, modelId: -1, txdName: "", textureName: "", colorARGB: 0x80FF0000 },
          { slot: 2, modelId: 0, txdName: "", textureName: "", colorARGB: 0 },
          { slot: 3, kind: "text", modelId: -1, txdName: "", textureName: "", colorARGB: 0,
            text: 'Validasi "teks" 100% \\ baris\nkedua', materialSize: 90, fontFace: "Arial",
            fontSize: 24, bold: true, fontColorARGB: 0xFFFFFFFF, backColorARGB: 0, textAlignment: 0 },
        ]);
        if (!materialOk) throw new Error("setMaterials objek uji ditolak");
        if (typeof d.groupSelected === "function") {
          d.select([a, b]);
          d.groupSelected();
        }
        return { a, b, c, items: d.items() };
      })()`);
      if (setup.items.length !== 3) throw new Error(`setup scene uji gagal: ${JSON.stringify(setup)}`);
      provenance =
        "kode ekspor nyata dari debug hook exportPawn lewat CDP " +
        "(scene uji: rz=-90 membuktikan normalisasi rotasi, objek skala 1.5, 1 objek tanpa Model ID dilewati, " +
        "objek a bermaterial 4 slot tekstur/warna/alpha/teks P7-2/P7-3)";
      for (const plan of EXPORT_PLAN) {
        const result = await cdp.eval(
          `window.__objectExplorerStudio.exportPawn(${JSON.stringify(plan.target)}, "all", ` +
            `${plan.precision}, ${JSON.stringify(plan.extra ?? {})})`,
        );
        const key = `${plan.target}${plan.variant ? `-${plan.variant}` : ""}-p${plan.precision}`;
        exportsByKey.set(key, { ...plan, ...result });
      }
      await sleep(200);
      await cdp.eval(`window.__objectExplorerStudio.clearScene()`);
    } finally {
      cdp.close();
    }
  }

  mkdirSync(PAWN_DIR, { recursive: true });
  const files = [];
  const failures = [];
  for (const exp of exportsByKey.values()) {
    const name = `export-${exp.target}${exp.variant ? `-${exp.variant}` : ""}-p${exp.precision}.pwn`;
    const pwnPath = resolve(PAWN_DIR, name);
    writeFileSync(pwnPath, wrapGamemode(exp.target, exp.code, provenance));
    const structural = structuralChecks(exp.target, exp.precision, exp.code, exp.variant ?? "");
    const record = {
      file: `validation/pawn/${name}`,
      target: exp.target,
      variant: exp.variant ?? null,
      precision: exp.precision,
      exported: exp.exported,
      skipped: exp.skipped,
      warnings: exp.warnings,
      structural,
      compile: null,
      compileOpenMp: null,
    };
    for (const f of structural.failures) failures.push(`${name}: ${f}`);
    if (!structuralOnly) {
      const compilers = [
        ["SA-MP pawncc", flags.pawncc, [includeDir], "", "compile"],
        ...(qawno.status === "available"
          ? [["open.mp qawno", qawno.path, qawno.includeDirs, "-openmp", "compileOpenMp"]]
          : []),
      ];
      for (const [label, compilerPath, dirs, suffix, field] of compilers) {
        record[field] = compile(compilerPath, dirs, pwnPath, suffix);
        const c = record[field];
        if (c.spawnError || c.exitCode !== 0 || c.errors.length > 0 || !c.amxBytes) {
          failures.push(
            `${name}: kompilasi ${label} gagal (exit=${c.exitCode}, errors=${c.errors.length}, amx=${c.amxBytes})`,
          );
        }
        console.log(
          `${c.exitCode === 0 && c.errors.length === 0 ? "ok  " : "FAIL"} ${name} [${label}]: ` +
            `exit=${c.exitCode} warnings=${c.warnings.length} errors=${c.errors.length} amx=${c.amxBytes} bytes`,
        );
      }
      if (qawno.status !== "available") {
        console.log(`--   ${name} [open.mp qawno]: ${qawno.status} — tidak dikompilasi`);
      }
    } else {
      console.log(
        `${structural.failures.length === 0 ? "ok  " : "FAIL"} ${name}: struktural saja ` +
          `(calls=${structural.callLines}) — TIDAK dikompilasi`,
      );
    }
    files.push(record);
  }

  // Negative test: an undefined symbol must fail compilation. (A merely
  // missing trailing argument compiles fine in Pawn, as Windows validation
  // showed, so it cannot serve as the negative case.) In structural
  // mode it is only checked structurally (arg count wrong), labelled as such.
  const negativeCode = [
    "#include <a_samp>",
    "",
    "main() {}",
    "",
    "public OnGameModeInit()",
    "{",
    `\tCreateObject(${flags["model-id"]}, 0.0, 0.0, 1.0, 0.0, 0.0, undefined_symbol_xyz); // simbol tak dikenal — harus gagal`,
    "\treturn 1;",
    "}",
    "",
  ].join("\n");
  const negativePath = resolve(PAWN_DIR, "negative-missing-arg.pwn");
  writeFileSync(negativePath, negativeCode);
  const negative = {
    file: "validation/pawn/negative-missing-arg.pwn",
    compile: null,
    compileOpenMp: null,
    structuralArgCount: 7,
  };
  if (!structuralOnly) {
    const negativeCompilers = [
      ["SA-MP pawncc", flags.pawncc, [includeDir], "", "compile"],
      ...(qawno.status === "available"
        ? [["open.mp qawno", qawno.path, qawno.includeDirs, "-openmp", "compileOpenMp"]]
        : []),
    ];
    negative.failedAsExpected = true;
    for (const [label, compilerPath, dirs, suffix, field] of negativeCompilers) {
      negative[field] = compile(compilerPath, dirs, negativePath, suffix);
      const failedAsExpected =
        negative[field].exitCode !== 0 || negative[field].errors.length > 0;
      negative.failedAsExpected = negative.failedAsExpected && failedAsExpected;
      if (!failedAsExpected) {
        failures.push(
          `negative-missing-arg.pwn: kompilasi ${label} SEHARUSNYA gagal tapi berhasil`,
        );
      }
      console.log(
        `${failedAsExpected ? "ok  " : "FAIL"} negative-missing-arg.pwn [${label}]: ` +
          `exit=${negative[field].exitCode} errors=${negative[field].errors.length} (gagal seperti diharapkan)`,
      );
    }
  } else {
    negative.failedAsExpected = null;
    negative.note = "structural-only: tidak dikompilasi; simbol tak dikenal hanya terdeteksi saat kompilasi.";
    console.log("ok   negative-missing-arg.pwn: struktural saja — TIDAK dikompilasi");
  }

  const openMpStatus = structuralOnly
    ? "not-run-structural-only"
    : qawno.status === "available"
      ? failures.some((f) => f.includes("open.mp qawno"))
        ? "compile-failed"
        : "compiled"
      : qawno.status;
  const report = {
    generatedAt: new Date().toISOString(),
    mode: structuralOnly ? "structural-only" : "compile",
    compiled: !structuralOnly,
    provenance,
    disclaimer: structuralOnly
      ? "Mode structural-only: fixture berbentuk ekspor, hanya cek struktural. Ini BUKAN bukti kompilasi pawncc."
      : "Kode ekspor nyata dikompilasi dengan compiler lokal yang tersedia; lihat per-file " +
        "exit/warning/error/.amx per compiler. Status open.mp dinyatakan apa adanya di compilers.openMp.",
    compilers: {
      samp: structuralOnly
        ? { status: "not-run-structural-only", path: null, includeDirs: [] }
        : {
            status: failures.some((f) => f.includes("SA-MP pawncc")) ? "compile-failed" : "compiled",
            path: flags.pawncc,
            includeDirs: [includeDir],
            includes: includeInfo([includeDir]),
          },
      openMp: structuralOnly
        ? { status: openMpStatus, path: null, searchedPaths: [], includeDirs: [] }
        : { ...qawno, status: openMpStatus },
    },
    // Backwards-compatible fields (Phase 5 report shape).
    pawncc: structuralOnly ? null : flags.pawncc,
    includeDir,
    files,
    negativeTest: negative,
    prerequisiteMissing,
    failureCount: failures.length,
    failures,
  };
  const jsonPath = writeJson(resolve(VALIDATION_DIR, "pawn-compile.json"), report);
  console.log(
    JSON.stringify(
      {
        mode: report.mode,
        compiled: report.compiled,
        samp: report.compilers.samp.status,
        openMp: report.compilers.openMp.status,
        files: files.length,
        failures: failures.length,
        prerequisiteMissing: prerequisiteMissing.length,
        json: jsonPath,
      },
      null,
      2,
    ),
  );
  if (prerequisiteMissing.length > 0) {
    console.error(
      `PRASYARAT TIDAK TERPENUHI (exit ${failures.length > 0 ? 1 : 2}): ${prerequisiteMissing.join(" ")}`,
    );
  }
  if (failures.length > 0) return 1;
  return prerequisiteMissing.length > 0 ? 2 : 0;
});
