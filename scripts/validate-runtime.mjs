// Phase 5 + Phase 6 P6-6 — isolated SA-MP/open.mp runtime validation
// (Windows only), extended from the Phase 5 samp-only check to all four
// export targets with separated evidence labels.
//
// What runs, in order:
//   1. Forbidden-path refusal for EVERY path flag (--server-dir,
//      --streamer-plugin, --streamer-include, --omp-dir) before any
//      platform/existence check. SERVER_SAMP_CEF is never touched.
//   2. Real export code per target from the studio debug hook
//      (exportPawn) over CDP when available; otherwise a clearly
//      labelled fixture in export format (never presented as app
//      export). Parsed export values are checked against the test scene.
//      WARNING (CDP mode): the open Studio scene is cleared, not saved.
//   3. Isolated server copy in a random mkdtemp dir (%TEMP%\gtoe-runtime-*): samp-server.exe
//      + root DLLs + pawno/ copied read-only from --server-dir, plus
//      ONLY plugins/streamer.dll when the streamer targets run (other
//      plugins are never copied). server.cfg: test port, bind
//      127.0.0.1, announce 0, query 0, lanmode 0, maxplayers 1, random
//      local rcon password. Only the spawned child is ever stopped.
//   4. Gamemode embeds the verbatim exported call lines, captures return
//      values, reads position/rotation back (GetObjectPos/Rot,
//      GetPlayerObjectPos/Rot, GetDynamicObjectPos/Rot + IsValid*), then
//      prints RUNTIME_VALIDATION_DONE, then runs invalid-model probes
//      (0 / -1 / 999999 per target) as observations, not assertions.
//   5. Optional open.mp run (--omp-dir, only when the binary exists on
//      this PC; nothing is downloaded): separate temp copy, existing
//      config.json overridden with fence values (announce false, bind
//      127.0.0.1, test port, max_players 1, gamemode uji). Without
//      config.json the section is prerequisite-missing — the schema is
//      never fabricated from scratch.
//   6. --prepare-visual: builds the standard visual scene (one lane per
//      target, player objects in OnPlayerConnect), starts the isolated
//      copy, prints local connect instructions, and waits for Enter.
//      Visual proof is Bent's screenshots + notes per
//      IN_GAME_VALIDATION_PROTOCOL.md; no GTA client automation.
//
// Evidence labels (see lib-runtime.mjs): samp/streamer/streamer-ex are
// asserted server-side; player without a connected client and the
// invalid-model probes are observed/recorded, never pass/fail; streamer
// targets without plugin/include and open.mp without binary are
// prerequisite-missing (exit 2), not false passes. --samp-only
// reproduces the Phase 5 scope explicitly (skipped-by-flag).
//
// Usage: node scripts/validate-runtime.mjs [--server-dir <path>]
//          [--targets samp,player,streamer,streamer-ex] [--samp-only]
//          [--streamer-plugin <path>] [--streamer-include <dir>]
//          [--omp-dir <path>] [--prepare-visual] [--port 7911]
// Exit codes: 0 pass · 1 mismatch/timeout/compile failure ·
//             2 prerequisite missing (not Windows, forbidden path,
//               server files absent: no success report; or streamer/
//               open.mp prerequisite missing: results recorded, no
//               success claimed for the missing part).

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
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
import {
  RUNTIME_TARGETS,
  STREAMER_TARGETS,
  VISUAL_BASE,
  VISUAL_DEFAULT_ENTRY,
  VISUAL_DEFAULT_MODEL_ID,
  buildRuntimeGamemode,
  buildServerCfg,
  buildVisualGamemode,
  compareTransforms,
  evaluateTarget,
  evidenceSummary,
  exitCodeFor,
  fixtureCallLines,
  fixtureObjects,
  laneObjects,
  overrideOmpConfig,
  parseExportCalls,
  parseServerLog,
  parseTargets,
  visualSceneObjects,
  visualViewpoints,
} from "./lib-runtime.mjs";
import {
  assertNoForbiddenPaths,
  makeOwnTempDir,
  removeOwnTempDir,
} from "./lib-guard.mjs";

const USAGE = `validate-runtime.mjs — cek runtime SA-MP/open.mp terisolasi (hanya Windows)

Usage:
  node scripts/validate-runtime.mjs [flags]
  node scripts/validate-runtime.mjs --prepare-visual [flags]

Flags:
  --server-dir <path>  Folder sumber samp-server + pawno (hanya dibaca/disalin)
                       (default D:\\Projects\\GM_MAPPING, env SAMP_SERVER_DIR)
                       Segmen path SERVER_SAMP_CEF (termasuk via junction/
                       symlink) DITOLAK untuk semua flag path (exit 2).
  --targets <csv>      Target yang diuji: samp,player,streamer,streamer-ex
                       (default keempatnya)
  --samp-only          Lingkup Phase 5 saja; target lain + open.mp ditandai
                       skipped-by-flag, bukan lulus.
  --streamer-plugin <path>  Path streamer.dll (default <server-dir>\\plugins\\streamer.dll).
                       Tidak ada -> streamer/streamer-ex prerequisite-missing (exit 2).
  --streamer-include <dir>  Folder berisi streamer.inc (default <server-dir>\\pawno\\include).
  --omp-dir <path>     Folder server open.mp (omp-server.exe + config.json), env
                       OMP_SERVER_DIR. Opsional: hanya bila binary ada di PC ini,
                       tidak ada unduhan. Diberi tapi tidak lengkap -> exit 2.
  --prepare-visual     Mode persiapan protokol visual manual: scene uji baku
                       (lane per target), server salinan dibiarkan jalan untuk
                       Bent connect lokal, berhenti dengan Enter/Ctrl+C.
                       Bukti visual = screenshot + catatan Bent
                       (IN_GAME_VALIDATION_PROTOCOL.md), bukan otomasi.
  --port <n>           Port server uji (default 7911)
  --timeout-ms <n>     Batas tunggu log server (default 60000)
  --keep-temp          Jangan hapus folder temp setelah selesai
  --entry <name>       Entry DFF scene uji CDP (default flowera.dff;
                       mode visual default bar_gatebar01.dff)
  --model-id <n>       Model ID scene uji CDP/fixture (default 325;
                       mode visual default 966)
${CDP_USAGE}

PERINGATAN (mode CDP): scene Studio yang terbuka DIBERSIHKAN script
(tidak disimpan); pakai scene sekali pakai.
Server disalin ke folder temp acak %TEMP%\\gtoe-runtime-* (mkdtemp),
dijalankan dari sana saja
(bind 127.0.0.1, announce 0), dan hanya proses anak itu yang dihentikan.
Hasil: validation/runtime-validation.json (mode visual:
validation/in-game-visual-scene.json).`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    "server-dir": {
      type: "string",
      default: "D:\\Projects\\GM_MAPPING",
      env: "SAMP_SERVER_DIR",
    },
    targets: { type: "string", default: RUNTIME_TARGETS.join(",") },
    "samp-only": { type: "boolean", default: false },
    "streamer-plugin": { type: "string", default: "" },
    "streamer-include": { type: "string", default: "" },
    "omp-dir": { type: "string", default: "", env: "OMP_SERVER_DIR" },
    "prepare-visual": { type: "boolean", default: false },
    port: { type: "number", default: 7911 },
    "timeout-ms": { type: "number", default: 60000 },
    "keep-temp": { type: "boolean", default: false },
    entry: { type: "string", default: "flowera.dff" },
    "model-id": { type: "number", default: 325 },
  },
  USAGE,
);

/** Streamer plugin/include detection (existence only, nothing downloaded). */
function detectStreamer() {
  const pluginSearched = flags["streamer-plugin"]
    ? [flags["streamer-plugin"]]
    : [join(flags["server-dir"], "plugins", "streamer.dll")];
  const includeSearched = flags["streamer-include"]
    ? [join(flags["streamer-include"], "streamer.inc")]
    : [join(flags["server-dir"], "pawno", "include", "streamer.inc")];
  const pluginPath = pluginSearched.find((p) => existsSync(p)) ?? null;
  const includePath = includeSearched.find((p) => existsSync(p)) ?? null;
  const missing = [];
  if (!pluginPath) missing.push(`plugin streamer.dll tidak ditemukan (dicari: ${pluginSearched.join(", ")})`);
  if (!includePath) missing.push(`streamer.inc tidak ditemukan (dicari: ${includeSearched.join(", ")})`);
  return {
    available: missing.length === 0,
    pluginPath,
    includePath,
    searched: { plugin: pluginSearched, include: includeSearched },
    missing,
  };
}

/**
 * Obtain exported call lines per job ({target, objects}) via CDP, or the
 * labelled fixture when CDP is unavailable. Returns
 * { byTarget: Map<target, {callLines, parsed, exportCheck}>, fixture,
 *   provenance, studioSceneCleared }.
 */
async function obtainExports(jobs, entry = flags.entry) {
  const byTarget = new Map();
  const cdp = await tryConnectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  if (!cdp) {
    for (const job of jobs) {
      const callLines = fixtureCallLines(job.target, job.objects);
      const parsed = parseExportCalls(job.target, callLines.join("\n"));
      byTarget.set(job.target, {
        callLines,
        parsed,
        exportCheck: compareTransforms(job.objects, parsed),
      });
    }
    console.log("CDP tidak tersedia: memakai fixture berbentuk ekspor (diberi label fixture di laporan).");
    return {
      byTarget,
      fixture: true,
      provenance: "FIXTURE tertulis di script (CDP tidak tersedia) — bukan output ekspor aplikasi",
      studioSceneCleared: false,
    };
  }
  console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
  try {
    await gotoStudio(cdp);
    for (const job of jobs) {
      const exported = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.clearScene();
        const transforms = ${JSON.stringify(job.objects)};
        for (const t of transforms) {
          const id = await d.addObject(${JSON.stringify(entry)}, {
            modelId: t.modelId,
            at: [t.x, t.y, t.z],
          });
          const { modelId: _modelId, note: _note, ...patch } = t;
          d.transform(id, patch);
        }
        await d.loadTemplate(${JSON.stringify(entry)});
        const result = d.exportPawn(${JSON.stringify(job.target)}, "all", 3);
        d.clearScene();
        return result;
      })()`);
      const parsed = parseExportCalls(job.target, exported.code);
      if (parsed.length < 6) {
        throw new Error(
          `ekspor CDP target ${job.target} hanya menghasilkan ${parsed.length} panggilan (< 6): ` +
            JSON.stringify(exported),
        );
      }
      byTarget.set(job.target, {
        callLines: parsed.map((p) => p.line),
        parsed,
        exportCheck: compareTransforms(job.objects, parsed),
        exportCode: exported.code,
      });
    }
  } finally {
    cdp.close();
  }
  return {
    byTarget,
    fixture: false,
    provenance: "panggilan dari ekspor nyata debug hook exportPawn lewat CDP (scene Studio dibersihkan script)",
    studioSceneCleared: true,
  };
}

/** Copy the isolated SA-MP server copy; returns the copied entry list. */
function copySampServer(tempDir, streamer) {
  // tempDir is a fresh mkdtemp dir owned by this process; nothing is
  // deleted here (no predictable name to clean up first).
  mkdirSync(join(tempDir, "gamemodes"), { recursive: true });
  mkdirSync(join(tempDir, "scriptfiles"), { recursive: true });
  const copied = [];
  for (const name of readdirSync(flags["server-dir"])) {
    if (/\.(exe|dll)$/i.test(name)) {
      cpSync(join(flags["server-dir"], name), join(tempDir, name));
      copied.push(name);
    }
  }
  cpSync(join(flags["server-dir"], "pawno"), join(tempDir, "pawno"), { recursive: true });
  copied.push("pawno/");
  if (streamer?.available) {
    mkdirSync(join(tempDir, "plugins"), { recursive: true });
    cpSync(streamer.pluginPath, join(tempDir, "plugins", "streamer.dll"));
    copied.push("plugins/streamer.dll");
    const includeDest = join(tempDir, "pawno", "include", "streamer.inc");
    if (!existsSync(includeDest)) {
      mkdirSync(dirname(includeDest), { recursive: true });
      cpSync(streamer.includePath, includeDest);
      copied.push("pawno/include/streamer.inc");
    }
  }
  return copied;
}

function compileGamemode({ tempDir, pwnPath, amxPath, pawnccPath, includeDirs }) {
  const res = spawnSync(
    pawnccPath,
    [pwnPath, ...includeDirs.map((d) => `-i${d}`), `-o${amxPath}`],
    { cwd: tempDir, encoding: "utf8", timeout: 60000, windowsHide: true },
  );
  return {
    exitCode: res.status,
    spawnError: res.error ? String(res.error.message ?? res.error) : null,
    amxBytes: existsSync(amxPath) ? readFileSync(amxPath).length : null,
    output: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim().slice(-4000),
  };
}

/**
 * Run an isolated server copy until RUNTIME_VALIDATION_DONE, then give
 * the invalid-model probes a short window (crash after DONE is a probe
 * observation, never a timeout failure), then stop ONLY our child.
 */
async function runIsolatedServer({ exePath, cwd, logNames, timeoutMs }) {
  const child = spawn(exePath, [], { cwd, windowsHide: true, stdio: "ignore" });
  const run = {
    pid: child.pid,
    exited: false,
    exitCode: null,
    timedOut: false,
    doneSeen: false,
    probeDoneSeen: false,
    forceKilled: false,
  };
  let childExit = null;
  child.on("exit", (code) => {
    childExit = code;
    run.exited = true;
    run.exitCode = code;
  });
  const readLogs = () =>
    logNames
      .map((name) => join(cwd, name))
      .filter((p) => existsSync(p))
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
  const deadline = Date.now() + timeoutMs;
  let logText = "";
  while (Date.now() < deadline) {
    logText = readLogs();
    if (logText.includes("RUNTIME_VALIDATION_DONE")) {
      run.doneSeen = true;
      break;
    }
    if (childExit !== null) break;
    await sleep(250);
  }
  run.timedOut = !run.doneSeen && childExit === null;
  if (run.doneSeen) {
    const probeDeadline = Date.now() + 8000;
    while (Date.now() < probeDeadline) {
      logText = readLogs();
      if (logText.includes("RUNTIME_PROBE_DONE")) {
        run.probeDoneSeen = true;
        break;
      }
      if (childExit !== null) break;
      await sleep(200);
    }
  }
  const exitDeadline = Date.now() + 5000;
  while (childExit === null && Date.now() < exitDeadline) await sleep(200);
  if (childExit === null) {
    child.kill();
    const killDeadline = Date.now() + 3000;
    while (childExit === null && Date.now() < killDeadline) await sleep(200);
    if (childExit === null && child.pid) {
      spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
        encoding: "utf8",
        timeout: 10000,
        windowsHide: true,
      });
      run.forceKilled = true;
    }
  }
  logText = readLogs();
  run.probeDoneSeen = run.probeDoneSeen || logText.includes("RUNTIME_PROBE_DONE");
  run.logTail = logText.slice(-6000);
  return { run, logText };
}

await runMain("validate-runtime", async () => {
  // Forbidden-path check first, for every path flag (explicit, env, and
  // the effective streamer defaults derived from --server-dir), on every
  // platform, before any existence check or spawn.
  assertNoForbiddenPaths({
    "--server-dir": flags["server-dir"],
    "--streamer-plugin":
      flags["streamer-plugin"] || join(flags["server-dir"], "plugins", "streamer.dll"),
    "--streamer-include":
      flags["streamer-include"] || join(flags["server-dir"], "pawno", "include"),
    "--omp-dir": flags["omp-dir"],
  });
  const { targets: requestedTargets, error: targetsError } = parseTargets(flags.targets);
  if (targetsError) throw new PrereqError(targetsError);
  if (!Number.isInteger(flags.port) || flags.port < 1 || flags.port > 65535) {
    throw new PrereqError(`--port harus bilangan bulat 1-65535, dapat: ${flags.port}`);
  }
  if (process.platform !== "win32") {
    throw new PrereqError(
      `validate-runtime hanya berjalan di Windows (platform saat ini: ${process.platform}). ` +
        "samp-server.exe/pawncc.exe tidak dijalankan di sini; tidak ada laporan yang ditulis.",
    );
  }
  const serverExe = join(flags["server-dir"], "samp-server.exe");
  const pawnccExe = join(flags["server-dir"], "pawno", "pawncc.exe");
  for (const [label, path] of [["samp-server.exe", serverExe], ["pawno\\pawncc.exe", pawnccExe]]) {
    if (!existsSync(path)) {
      throw new PrereqError(
        `${label} tidak ditemukan di ${path}. Pakai --server-dir <path> yang benar. ` +
          "Tidak ada laporan yang ditulis.",
      );
    }
  }

  const sampOnly = flags["samp-only"];
  const activeTargets = sampOnly ? ["samp"] : requestedTargets;
  const streamer = detectStreamer();
  const streamerWanted = activeTargets.some((t) => STREAMER_TARGETS.includes(t));
  const streamerUsable = streamerWanted && streamer.available;

  // ---------------------------------------------------------------- visual
  if (flags["prepare-visual"]) {
    // One lane per target; streamer-ex shares the streamer lane, so when
    // both are requested the visual scene uses streamer and records ex
    // as covered by the same lane/plugin path (not separately proven).
    let visualTargets = activeTargets.filter((t) => t !== "streamer-ex");
    if (visualTargets.length === 0) visualTargets = ["streamer-ex"];
    const exLaneNote =
      activeTargets.includes("streamer") && activeTargets.includes("streamer-ex")
        ? "streamer-ex berbagi lane streamer di scene visual; bukti visual ex tidak terpisah dari streamer"
        : null;
    const runnableTargets = visualTargets.filter(
      (t) => !STREAMER_TARGETS.includes(t) || streamer.available,
    );
    const missingTargets = visualTargets.filter((t) => !runnableTargets.includes(t));
    if (missingTargets.length > 0) {
      console.log(
        `PERINGATAN: target ${missingTargets.join(", ")} tidak ikut scene visual — ` +
          `${streamer.missing.join("; ")}. Scene tetap jalan untuk target lain; ` +
          "kekurangan ini tercatat di manifest, bukan dianggap lulus.",
      );
    }
    // Visual defaults: larger proven model (bar_gatebar01 #966) unless
    // Bent explicitly overrides --entry/--model-id. Automation defaults
    // (flowera/325) are unchanged outside visual mode.
    const argv = process.argv.slice(2);
    const visualEntry = argv.some((a) => a === "--entry" || a.startsWith("--entry="))
      ? flags.entry
      : VISUAL_DEFAULT_ENTRY;
    const visualModelId = argv.some((a) => a === "--model-id" || a.startsWith("--model-id="))
      ? flags["model-id"]
      : VISUAL_DEFAULT_MODEL_ID;
    const scene = visualSceneObjects(visualModelId);
    const jobs = runnableTargets.map((target) => ({
      target,
      objects: laneObjects(scene, target),
    }));
    const exportsResult = await obtainExports(jobs, visualEntry);
    const { spawn: spawnPoint, viewpoints, facingAngleConvention } = visualViewpoints();
    const sections = runnableTargets.map((target) => ({
      target,
      callLines: exportsResult.byTarget.get(target).callLines,
    }));
    const { code: gamemodeCode, playerAdaptations } = buildVisualGamemode({
      sections,
      provenance: exportsResult.provenance,
      spawn: spawnPoint,
      viewpoints,
    });

    const tempDir = makeOwnTempDir("gtoe-runtime-visual-");
    const copied = copySampServer(tempDir, streamerUsable ? streamer : null);
    const manifest = {
      generatedAt: new Date().toISOString(),
      mode: "prepare-visual",
      provenance: exportsResult.provenance,
      fixture: exportsResult.fixture,
      studioSceneCleared: exportsResult.studioSceneCleared,
      entry: visualEntry,
      modelId: visualModelId,
      base: VISUAL_BASE,
      serverDir: flags["server-dir"],
      tempDir,
      connect: `127.0.0.1:${flags.port}`,
      bind: "127.0.0.1",
      announce: 0,
      targets: runnableTargets,
      prerequisiteMissing: missingTargets.map((t) => ({
        target: t,
        reason: streamer.missing.join("; "),
      })),
      streamerExLaneNote: exLaneNote,
      playerLiteralAdaptations: playerAdaptations,
      scene: jobs.map((job) => ({
        target: job.target,
        objects: job.objects,
        exportedCalls: exportsResult.byTarget.get(job.target).callLines,
        exportCheckFailures: exportsResult.byTarget.get(job.target).exportCheck.failures,
      })),
      spawn: spawnPoint,
      viewpoints,
      facingAngleConvention,
      protocol: "IN_GAME_VALIDATION_PROTOCOL.md",
      evidence:
        "visual-manual: bukti hanya screenshot + catatan Bent mengikuti protokol; " +
        "script ini hanya menyiapkan server salinan terisolasi",
      session: null,
    };
    const manifestPath = writeJson(resolve(VALIDATION_DIR, "in-game-visual-scene.json"), manifest);

    const failures = [];
    let tempKept = true;
    try {
      const pwnPath = join(tempDir, "visual_validation.pwn");
      writeFileSync(pwnPath, gamemodeCode);
      const amxPath = join(tempDir, "gamemodes", "visual_validation.amx");
      const compile = compileGamemode({
        tempDir,
        pwnPath,
        amxPath,
        pawnccPath: join(tempDir, "pawno", "pawncc.exe"),
        includeDirs: [join(tempDir, "pawno", "include")],
      });
      manifest.compile = compile;
      manifest.copied = copied;
      if (compile.spawnError || compile.exitCode !== 0 || !compile.amxBytes) {
        failures.push(`kompilasi gamemode visual gagal (exit=${compile.exitCode}, amx=${compile.amxBytes})`);
        console.error(compile.output);
      } else {
        writeFileSync(
          join(tempDir, "server.cfg"),
          buildServerCfg({
            port: flags.port,
            rconPassword: randomBytes(16).toString("hex"),
            gamemode: "visual_validation",
            plugins: streamerUsable ? ["streamer"] : [],
            maxPlayers: 4,
          }),
        );
        console.log("");
        console.log("=== Scene uji visual P6-6 siap (server salinan terisolasi) ===");
        console.log(`Connect lokal dari client SA-MP: 127.0.0.1:${flags.port}`);
        console.log("  (tab Favorites -> Add Server bila perlu; script tidak mengubah client)");
        console.log(`Manifest scene: ${manifestPath}`);
        console.log("Protokol + checklist: IN_GAME_VALIDATION_PROTOCOL.md");
        console.log("Perintah in-game: /v1 /v2 /v3 /v4 /v5 /far /near /pos");
        if (exportsResult.fixture) {
          console.log("PERINGATAN: ekspor FIXTURE (CDP tidak tersedia) — bukan output aplikasi.");
        }
        console.log("Tekan Enter (atau Ctrl+C) untuk menghentikan server salinan ini.");
        console.log("");
        const startedAt = new Date().toISOString();
        const child = spawn(join(tempDir, "samp-server.exe"), [], {
          cwd: tempDir,
          windowsHide: false,
          stdio: "inherit",
        });
        let childExit = null;
        child.on("exit", (code) => {
          childExit = code;
        });
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        await new Promise((resolveWait) => {
          let settled = false;
          const settle = () => {
            if (!settled) {
              settled = true;
              resolveWait();
            }
          };
          rl.once("line", settle);
          process.once("SIGINT", settle);
          child.once("exit", settle);
        });
        rl.close();
        if (childExit === null) {
          child.kill();
          const killDeadline = Date.now() + 3000;
          while (childExit === null && Date.now() < killDeadline) await sleep(200);
          if (childExit === null && child.pid) {
            spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
              encoding: "utf8",
              timeout: 10000,
              windowsHide: true,
            });
          }
        }
        manifest.session = {
          startedAt,
          endedAt: new Date().toISOString(),
          serverExitCode: childExit,
          stoppedBy: "Enter/Ctrl+C Bent atau server keluar sendiri",
        };
        console.log("Server salinan dihentikan. Kirim screenshot + catatan checklist sesuai protokol.");
      }
    } finally {
      const keepTemp = flags["keep-temp"] || failures.length > 0;
      if (!keepTemp) removeOwnTempDir(tempDir);
      tempKept = keepTemp;
      manifest.tempKept = tempKept;
      manifest.failures = failures;
      writeJson(manifestPath, manifest);
    }
    for (const f of failures) console.error(`FAIL ${f}`);
    return failures.length > 0 ? 1 : 0;
  }

  // ---------------------------------------------------------------- runtime
  const runnableTargets = activeTargets.filter(
    (t) => !STREAMER_TARGETS.includes(t) || streamer.available,
  );
  const prerequisiteMissing = [];
  const targetResults = {};
  for (const target of RUNTIME_TARGETS) {
    if (!activeTargets.includes(target)) {
      targetResults[target] = {
        target,
        status: "skipped-by-flag",
        evidence: "skipped-by-flag",
        caveat: sampOnly
          ? "dilewati eksplisit oleh --samp-only (lingkup Phase 5), bukan lulus"
          : "tidak termasuk --targets, bukan lulus",
        comparisons: [],
        failures: [],
      };
    } else if (!runnableTargets.includes(target)) {
      const reason =
        `prasyarat streamer belum terpenuhi: ${streamer.missing.join("; ")}. ` +
        "Target ini belum terbukti; beri --streamer-plugin/--streamer-include bila ada, tidak ada unduhan.";
      prerequisiteMissing.push(`${target}: ${reason}`);
      targetResults[target] = {
        target,
        status: "prerequisite-missing",
        evidence: "prerequisite-missing",
        caveat: reason,
        comparisons: [],
        failures: [],
      };
    }
  }

  const objects = fixtureObjects(flags["model-id"]);
  const jobs = runnableTargets.map((target) => ({ target, objects }));
  const exportsResult = await obtainExports(jobs);
  const failures = [];
  for (const target of runnableTargets) {
    for (const f of exportsResult.byTarget.get(target).exportCheck.failures) {
      failures.push(`${target} cek ekspor: ${f}`);
    }
  }

  const tempDir = makeOwnTempDir("gtoe-runtime-");
  const copied = copySampServer(tempDir, streamerUsable ? streamer : null);
  let tempKept = true;
  let compile = null;
  let serverRun = null;
  let probes = [];
  let probeComplete = false;
  let playerConnected = null;
  try {
    const sections = runnableTargets.map((target) => ({
      target,
      callLines: exportsResult.byTarget.get(target).callLines,
    }));
    const pwnPath = join(tempDir, "runtime_validation.pwn");
    writeFileSync(pwnPath, buildRuntimeGamemode(sections, exportsResult.provenance));
    const amxPath = join(tempDir, "gamemodes", "runtime_validation.amx");
    compile = compileGamemode({
      tempDir,
      pwnPath,
      amxPath,
      pawnccPath: join(tempDir, "pawno", "pawncc.exe"),
      includeDirs: [join(tempDir, "pawno", "include")],
    });
    if (compile.spawnError || compile.exitCode !== 0 || !compile.amxBytes) {
      failures.push(`kompilasi gamemode uji gagal (exit=${compile.exitCode}, amx=${compile.amxBytes})`);
      for (const target of runnableTargets) {
        targetResults[target] = {
          target,
          status: target === "player" ? "not-run-compile-failed" : "failed",
          evidence: target === "player" ? "observed" : "server-side-automatic",
          caveat: "gamemode uji gagal dikompilasi; lihat compile.output",
          comparisons: [],
          failures: [],
        };
      }
    } else {
      writeFileSync(
        join(tempDir, "server.cfg"),
        buildServerCfg({
          port: flags.port,
          rconPassword: randomBytes(16).toString("hex"),
          plugins: streamerUsable ? ["streamer"] : [],
        }),
      );
      const { run, logText } = await runIsolatedServer({
        exePath: join(tempDir, "samp-server.exe"),
        cwd: tempDir,
        logNames: ["server_log.txt"],
        timeoutMs: flags["timeout-ms"],
      });
      serverRun = { ...run, port: flags.port };
      if (!run.doneSeen) {
        failures.push(
          run.timedOut
            ? `server tidak mencetak RUNTIME_VALIDATION_DONE dalam ${flags["timeout-ms"]} ms`
            : `samp-server keluar (exit=${run.exitCode}) sebelum RUNTIME_VALIDATION_DONE`,
        );
      }
      const log = parseServerLog(logText);
      probes = log.probes;
      probeComplete = log.probeDoneSeen;
      playerConnected = log.playerConnected;
      for (const target of runnableTargets) {
        const evaluated = evaluateTarget(target, exportsResult.byTarget.get(target).parsed, log);
        targetResults[target] = {
          ...evaluated,
          exportCheckFailures: exportsResult.byTarget.get(target).exportCheck.failures,
        };
        failures.push(...evaluated.failures);
      }
    }
  } finally {
    const keepTemp = flags["keep-temp"] || failures.length > 0;
    if (!keepTemp) removeOwnTempDir(tempDir);
    tempKept = keepTemp;
  }

  // ------------------------------------------------------------- open.mp
  let openMp = { status: sampOnly ? "skipped-by-flag" : "not-requested" };
  if (!sampOnly && flags["omp-dir"]) {
    const ompExe = join(flags["omp-dir"], "omp-server.exe");
    const ompConfigPath = join(flags["omp-dir"], "config.json");
    const ompMissing = [];
    if (!existsSync(ompExe)) ompMissing.push(`omp-server.exe tidak ditemukan di ${ompExe}`);
    if (!existsSync(ompConfigPath)) {
      ompMissing.push(
        `config.json tidak ditemukan di ${ompConfigPath} (skema config tidak difabrikasi dari nol)`,
      );
    }
    let sourceConfig = null;
    if (ompMissing.length === 0) {
      try {
        sourceConfig = JSON.parse(readFileSync(ompConfigPath, "utf8"));
      } catch (error) {
        ompMissing.push(`config.json tidak bisa di-parse: ${error.message}`);
      }
    }
    if (ompMissing.length > 0) {
      const reason =
        `prasyarat open.mp belum terpenuhi: ${ompMissing.join("; ")}. ` +
        "Runtime open.mp belum terbukti; tidak ada yang diunduh.";
      prerequisiteMissing.push(`open.mp: ${reason}`);
      openMp = { status: "prerequisite-missing", dir: flags["omp-dir"], reason };
    } else {
      const ompTargets = runnableTargets.filter((t) => t === "samp" || t === "player" ||
        (STREAMER_TARGETS.includes(t) && streamer.available));
      const ompTempDir = makeOwnTempDir("gtoe-runtime-omp-");
      mkdirSync(join(ompTempDir, "gamemodes"), { recursive: true });
      const ompCopied = [];
      for (const name of readdirSync(flags["omp-dir"])) {
        if (/\.(exe|dll)$/i.test(name)) {
          cpSync(join(flags["omp-dir"], name), join(ompTempDir, name));
          ompCopied.push(name);
        }
      }
      if (existsSync(join(flags["omp-dir"], "components"))) {
        cpSync(join(flags["omp-dir"], "components"), join(ompTempDir, "components"), { recursive: true });
        ompCopied.push("components/");
      }
      const ompPlugins = [];
      if (ompTargets.some((t) => STREAMER_TARGETS.includes(t))) {
        mkdirSync(join(ompTempDir, "plugins"), { recursive: true });
        cpSync(streamer.pluginPath, join(ompTempDir, "plugins", "streamer.dll"));
        ompCopied.push("plugins/streamer.dll");
        ompPlugins.push("streamer");
      }
      let ompTempKept = true;
      try {
        const sections = ompTargets.map((target) => ({
          target,
          callLines: exportsResult.byTarget.get(target).callLines,
        }));
        const pwnPath = join(ompTempDir, "runtime_validation.pwn");
        writeFileSync(pwnPath, buildRuntimeGamemode(sections, exportsResult.provenance));
        const amxPath = join(ompTempDir, "gamemodes", "runtime_validation.amx");
        const qawnoExe = join(flags["omp-dir"], "qawno", "pawncc.exe");
        const useQawno = existsSync(qawnoExe);
        const ompCompile = compileGamemode({
          tempDir: ompTempDir,
          pwnPath,
          amxPath,
          pawnccPath: useQawno ? qawnoExe : join(flags["server-dir"], "pawno", "pawncc.exe"),
          includeDirs: [
            ...(useQawno && existsSync(join(flags["omp-dir"], "qawno", "include"))
              ? [join(flags["omp-dir"], "qawno", "include")]
              : []),
            join(flags["server-dir"], "pawno", "include"),
          ],
        });
        const ompFailures = [];
        let ompRun = null;
        let ompEvaluations = {};
        let ompProbes = [];
        if (ompCompile.spawnError || ompCompile.exitCode !== 0 || !ompCompile.amxBytes) {
          ompFailures.push(
            `open.mp: kompilasi gamemode uji gagal (exit=${ompCompile.exitCode}, amx=${ompCompile.amxBytes})`,
          );
        } else {
          writeFileSync(
            join(ompTempDir, "config.json"),
            `${JSON.stringify(
              overrideOmpConfig(sourceConfig, {
                port: flags.port,
                rconPassword: randomBytes(16).toString("hex"),
                plugins: ompPlugins,
              }),
              null,
              2,
            )}\n`,
          );
          const { run, logText } = await runIsolatedServer({
            exePath: join(ompTempDir, "omp-server.exe"),
            cwd: ompTempDir,
            logNames: ["log.txt", "server_log.txt"],
            timeoutMs: flags["timeout-ms"],
          });
          ompRun = { ...run, port: flags.port };
          if (!run.doneSeen) {
            ompFailures.push(
              run.timedOut
                ? `open.mp: server tidak mencetak RUNTIME_VALIDATION_DONE dalam ${flags["timeout-ms"]} ms ` +
                  "(cek logTail; bisa jadi skema config/binary berbeda dari asumsi script)"
                : `open.mp: omp-server keluar (exit=${run.exitCode}) sebelum RUNTIME_VALIDATION_DONE`,
            );
          }
          const log = parseServerLog(logText);
          ompProbes = log.probes;
          for (const target of ompTargets) {
            const evaluated = evaluateTarget(target, exportsResult.byTarget.get(target).parsed, log);
            ompEvaluations[target] = evaluated;
            ompFailures.push(...evaluated.failures.map((f) => `open.mp ${f}`));
          }
        }
        failures.push(...ompFailures);
        openMp = {
          status: ompFailures.length > 0 ? "failed" : "passed",
          evidence: "server-side-automatic",
          dir: flags["omp-dir"],
          tempDir: ompTempDir,
          copied: ompCopied,
          compiler: useQawno ? "qawno pawncc open.mp" : "pawncc SA-MP (qawno tidak ada di folder open.mp)",
          targets: ompTargets,
          compile: ompCompile,
          serverRun: ompRun,
          evaluations: ompEvaluations,
          invalidModelProbes: ompProbes,
          caveat:
            "config.json asal folder open.mp dioverride nilai pagar (announce false, bind 127.0.0.1, " +
            "port uji, max_players 1); skema kunci mengikuti config asal Bent.",
        };
      } finally {
        const keepTemp = flags["keep-temp"] || failures.length > 0;
        if (!keepTemp) removeOwnTempDir(ompTempDir);
        ompTempKept = keepTemp;
        openMp.tempKept = ompTempKept;
      }
    }
  }

  const sampResult = targetResults.samp;
  const report = {
    generatedAt: new Date().toISOString(),
    provenance: exportsResult.provenance,
    fixture: exportsResult.fixture,
    studioSceneCleared: exportsResult.studioSceneCleared,
    serverDir: flags["server-dir"],
    tempDir,
    tempKept,
    copied,
    port: flags.port,
    requestedTargets: activeTargets,
    streamer: {
      available: streamer.available,
      pluginPath: streamer.pluginPath,
      includePath: streamer.includePath,
      searched: streamer.searched,
      missing: streamer.missing,
    },
    objectCount: sampResult?.comparisons?.length || objects.length,
    compile,
    serverRun,
    tolerance: 0.001,
    rotationComparison: "modulo 360",
    scope:
      "Sisi server saja per target dengan label bukti terpisah (lihat evidence + targets). " +
      "Render visual in-game tidak diotomasi; bukti visual hanya protokol manual " +
      "IN_GAME_VALIDATION_PROTOCOL.md. Scale tidak didukung SA-MP dan tidak diuji di sini.",
    targets: targetResults,
    comparisons: sampResult?.comparisons ?? [],
    playerConnected,
    invalidModelProbes: probes,
    probeComplete,
    probeNote: probeComplete
      ? "semua probe model invalid selesai; hasil observasi, bukan asersi perilaku resmi"
      : "probe model invalid tidak selesai (server keluar/timeout sesudah DONE); " +
        "hasil sebagian tercatat apa adanya, bukan kegagalan objek valid",
    openMp,
    evidence: evidenceSummary(targetResults, { openMpStatus: openMp.status }),
    prerequisiteMissing,
    failureCount: failures.length,
    failures,
  };
  const jsonPath = writeJson(resolve(VALIDATION_DIR, "runtime-validation.json"), report);
  console.log(
    JSON.stringify(
      {
        targets: Object.fromEntries(
          Object.entries(targetResults).map(([t, r]) => [t, r.status]),
        ),
        openMp: openMp.status,
        fixture: report.fixture,
        probes: probes.length,
        probeComplete,
        failures: failures.length,
        prerequisiteMissing: prerequisiteMissing.length,
        tempKept,
        json: jsonPath,
      },
      null,
      2,
    ),
  );
  for (const f of failures) console.error(`FAIL ${f}`);
  if (prerequisiteMissing.length > 0) {
    console.error(
      `PRASYARAT TIDAK TERPENUHI (exit ${failures.length > 0 ? 1 : 2}): ${prerequisiteMissing.join(" ")}`,
    );
  }
  return exitCodeFor({ failures, prerequisiteMissing });
});
