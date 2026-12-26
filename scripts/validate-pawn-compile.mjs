// Phase 5 — Pawn export compile validation with the real pawncc (Windows).
//
// Takes real export code from the studio debug hook (exportPawn) over CDP —
// 4 targets (samp/player/streamer/streamer-ex), precision samples 0/3/6,
// comments, group headers, a scale warning and a skipped object — wraps each
// export in a minimal gamemode (includes + main + OnGameModeInit), compiles
// every file with pawncc, and records exit code, warnings/errors and .amx
// size. A negative test (CreateObject with a missing argument) must FAIL to
// compile.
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
//   node scripts/validate-pawn-compile.mjs --structural-only
// Exit codes: 0 pass · 1 compile/structural failure ·
//             2 prerequisite missing (pawncc/include absent, or CDP absent
//               without --structural-only; no success report written).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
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

const USAGE = `validate-pawn-compile.mjs — kompilasi ekspor Pawn dengan pawncc nyata

Usage:
  node scripts/validate-pawn-compile.mjs [flags]

Flags:
  --pawncc <path>     Path pawncc.exe
                      (default D:\\Projects\\GM_MAPPING\\pawno\\pawncc.exe, env PAWNCC)
  --include <dir>     Folder include Pawn (a_samp.inc + streamer.inc).
                      Default: <folder pawncc>\\include, lalu ..\\include.
  --structural-only   TANPA CDP dan TANPA kompilasi: fixture berbentuk ekspor
                      + cek struktural saja. Bukan bukti kompilasi.
  --entry <name>      Entry DFF scene uji CDP (default flowera.dff)
  --model-id <n>      Model ID scene uji CDP (default 325)
${CDP_USAGE}

Hasil: validation/pawn/*.pwn (+ .amx) dan validation/pawn-compile.json.
pawncc tidak ada -> exit 2 (kecuali --structural-only).`;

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
];

/** Count top-level arguments in a Pawn call line (braces nest). */
function argCount(callLine) {
  const open = callLine.indexOf("(");
  const close = callLine.lastIndexOf(")");
  if (open === -1 || close === -1) return -1;
  const inner = callLine.slice(open + 1, close).trim();
  if (!inner) return 0;
  let depth = 0;
  let count = 1;
  for (const ch of inner) {
    if (ch === "{" || ch === "(") depth += 1;
    else if (ch === "}" || ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) count += 1;
  }
  return count;
}

function structuralChecks(target, precision, code) {
  const failures = [];
  const { fn, args } = EXPECTED_CALL[target];
  const callLines = code.split(/\r?\n/).filter((l) => l.startsWith(`${fn}(`));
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
  return { callLines: callLines.length, failures };
}

/** Wrap export code in a minimal compilable gamemode. */
function wrapGamemode(target, exportCode, provenance) {
  const body = exportCode
    .split(/\r?\n/)
    .filter((l) => !/^\s*#include\s*</.test(l))
    .join("\n");
  const lines = [
    `// validate-pawn-compile fixture gamemode — ${provenance}`,
    "#include <a_samp>",
  ];
  if (target === "streamer" || target === "streamer-ex") lines.push("#include <streamer>");
  lines.push("", "main() {}", "", "public OnGameModeInit()", "{", body, "\treturn 1;", "}", "");
  return lines.join("\n");
}

/**
 * Fixture export code for --structural-only, in the exact shape pawn.ts emits
 * (header, include, group/comment lines, calls, skipped/scale notes).
 * This is hand-written fixture data, NOT output of the app.
 */
function fixtureExport(target, precision) {
  const f = (v) => v.toFixed(precision);
  const objects = [
    { name: "fixture flower a", x: 12.5, y: -34.25, z: 1.5, rx: 0, ry: 0, rz: 90 },
    { name: "fixture flower b (scaled)", x: -100.125, y: 200.5, z: 3.25, rx: -15.5, ry: 10.25, rz: 270 },
  ];
  const call = (o) => {
    const pos = `${f(o.x)}, ${f(o.y)}, ${f(o.z)}, ${f(o.rx)}, ${f(o.ry)}, ${f(o.rz)}`;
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
    `#include <${include}>`,
    "",
    "// Group: fixture-group",
    `// ${objects[0].name}`,
    call(objects[0]),
    `// ${objects[1].name} [scale preview-only]`,
    call(objects[1]),
    "",
    "// --- Catatan export (1 dilewati, 1 peringatan) ---",
    "// SKIPPED [fixture unknown] unknown.dff: Model ID tidak diketahui (tidak ada di IDE)",
    "// WARNING [fixture flower b (scaled)] skala (1.500, 1.000, 1.000) tidak didukung — diekspor tanpa skala",
    "",
  ].join("\r\n");
}

function findIncludeDir(pawnccPath) {
  if (flags.include) return flags.include;
  const dir = dirname(pawnccPath);
  const candidates = [resolve(dir, "include"), resolve(dir, "..", "include")];
  return candidates.find((c) => existsSync(resolve(c, "a_samp.inc"))) ?? candidates[0];
}

function compile(pawnccPath, includeDir, pwnPath) {
  const amxPath = pwnPath.replace(/\.pwn$/i, ".amx");
  const res = spawnSync(pawnccPath, [pwnPath, `-i${includeDir}`, `-o${amxPath}`], {
    cwd: PAWN_DIR,
    encoding: "utf8",
    timeout: 60000,
    windowsHide: true,
  });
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
  const structuralOnly = flags["structural-only"];

  // Prerequisite order matters for fail-safe behaviour: pawncc first (unless
  // structural), so a machine without the compiler never mutates the studio
  // scene and never writes a success report.
  let includeDir = null;
  if (!structuralOnly) {
    if (!existsSync(flags.pawncc)) {
      throw new PrereqError(
        `pawncc tidak ditemukan di ${flags.pawncc}. Pakai --pawncc <path> atau env PAWNCC, ` +
          "atau jalankan --structural-only (cek struktural saja, bukan kompilasi). " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    includeDir = findIncludeDir(flags.pawncc);
    for (const inc of ["a_samp.inc", "streamer.inc"]) {
      if (!existsSync(resolve(includeDir, inc))) {
        throw new PrereqError(
          `${inc} tidak ditemukan di folder include ${includeDir}. Pakai --include <dir>. ` +
            "Tidak ada laporan yang ditulis.",
        );
      }
    }
  }

  // Obtain export code: real debug-hook exports via CDP, or fixture.
  const exportsByKey = new Map();
  let provenance;
  if (structuralOnly) {
    provenance = "fixture structural-only (bukan output aplikasi, TIDAK dikompilasi)";
    for (const { target, precision } of EXPORT_PLAN) {
      exportsByKey.set(`${target}-p${precision}`, {
        target,
        precision,
        code: fixtureExport(target, precision),
        exported: 2,
        skipped: 1,
        warnings: 1,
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
        d.transform(a, { x: 12.5, y: -34.25, z: 1.5, rx: 0, ry: 0, rz: 90 });
        d.transform(b, { x: -100.125, y: 200.5, z: 3.25, rx: -15.5, ry: 10.25, rz: 270, sx: 1.5 });
        if (typeof d.groupSelected === "function") {
          d.select([a, b]);
          d.groupSelected();
        }
        return { a, b, c, items: d.items() };
      })()`);
      if (setup.items.length !== 3) throw new Error(`setup scene uji gagal: ${JSON.stringify(setup)}`);
      provenance = "kode ekspor nyata dari debug hook exportPawn lewat CDP";
      for (const { target, precision } of EXPORT_PLAN) {
        const result = await cdp.eval(
          `window.__objectExplorerStudio.exportPawn(${JSON.stringify(target)}, "all", ${precision})`,
        );
        exportsByKey.set(`${target}-p${precision}`, { target, precision, ...result });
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
    const name = `export-${exp.target}-p${exp.precision}.pwn`;
    const pwnPath = resolve(PAWN_DIR, name);
    writeFileSync(pwnPath, wrapGamemode(exp.target, exp.code, provenance));
    const structural = structuralChecks(exp.target, exp.precision, exp.code);
    const record = {
      file: `validation/pawn/${name}`,
      target: exp.target,
      precision: exp.precision,
      exported: exp.exported,
      skipped: exp.skipped,
      scaleWarnings: exp.warnings,
      structural,
      compile: null,
    };
    for (const f of structural.failures) failures.push(`${name}: ${f}`);
    if (!structuralOnly) {
      record.compile = compile(flags.pawncc, includeDir, pwnPath);
      const c = record.compile;
      if (c.spawnError || c.exitCode !== 0 || c.errors.length > 0 || !c.amxBytes) {
        failures.push(
          `${name}: kompilasi gagal (exit=${c.exitCode}, errors=${c.errors.length}, amx=${c.amxBytes})`,
        );
      }
      console.log(
        `${c.exitCode === 0 && c.errors.length === 0 ? "ok  " : "FAIL"} ${name}: exit=${c.exitCode} ` +
          `warnings=${c.warnings.length} errors=${c.errors.length} amx=${c.amxBytes} bytes`,
      );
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
  const negative = { file: "validation/pawn/negative-missing-arg.pwn", compile: null, structuralArgCount: 7 };
  if (!structuralOnly) {
    negative.compile = compile(flags.pawncc, includeDir, negativePath);
    const failedAsExpected =
      negative.compile.exitCode !== 0 || negative.compile.errors.length > 0;
    negative.failedAsExpected = failedAsExpected;
    if (!failedAsExpected) {
      failures.push("negative-missing-arg.pwn: kompilasi SEHARUSNYA gagal tapi berhasil");
    }
    console.log(
      `${failedAsExpected ? "ok  " : "FAIL"} negative-missing-arg.pwn: exit=${negative.compile.exitCode} ` +
        `errors=${negative.compile.errors.length} (gagal seperti diharapkan)`,
    );
  } else {
    negative.failedAsExpected = null;
    negative.note = "structural-only: tidak dikompilasi; simbol tak dikenal hanya terdeteksi saat kompilasi.";
    console.log("ok   negative-missing-arg.pwn: struktural saja — TIDAK dikompilasi");
  }

  const report = {
    generatedAt: new Date().toISOString(),
    mode: structuralOnly ? "structural-only" : "compile",
    compiled: !structuralOnly,
    provenance,
    disclaimer: structuralOnly
      ? "Mode structural-only: fixture berbentuk ekspor, hanya cek struktural. Ini BUKAN bukti kompilasi pawncc."
      : "Kode ekspor nyata dikompilasi dengan pawncc lokal; lihat per-file exit/warning/error/.amx.",
    pawncc: structuralOnly ? null : flags.pawncc,
    includeDir,
    files,
    negativeTest: negative,
    failureCount: failures.length,
    failures,
  };
  const jsonPath = writeJson(resolve(VALIDATION_DIR, "pawn-compile.json"), report);
  console.log(
    JSON.stringify({ mode: report.mode, compiled: report.compiled, files: files.length, failures: failures.length, json: jsonPath }, null, 2),
  );
  return failures.length > 0 ? 1 : 0;
});
