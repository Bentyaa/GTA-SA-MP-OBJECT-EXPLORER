// Phase 5 — isolated SA-MP runtime compatibility check (Windows only).
//
// Copies samp-server.exe + DLLs + pawno from --server-dir into
// %TEMP%\gtoe-runtime-<pid>, writes a test gamemode there (CreateObject
// calls from the real studio export via CDP when available, otherwise a
// clearly-labelled fixture), compiles it with the copied pawncc, runs the
// copied samp-server on port 7911 (announce 0, query 0, lanmode 0,
// maxplayers 1, random local rcon password), and compares the positions /
// rotations the server reports back (GetObjectPos/GetObjectRot/
// IsValidObject via printf) against the exported values (tolerance 1e-3,
// rotation modulo 360).
//
// Safety: refuses any --server-dir containing SERVER_SAMP_CEF; only ever
// starts/kills its own child process in the temp folder; never touches a
// running user server or the source directory (read-only copy source).
//
// Scope: server-side acceptance only (objects created, stored values match).
// In-game visual rendering is not automated here.
//
// Usage: node scripts/validate-runtime.mjs [--server-dir <path>] [--port 7911]
// Exit codes: 0 pass · 1 mismatch/timeout/compile failure ·
//             2 prerequisite missing (not Windows, forbidden path, server
//               files absent; no success report written).

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

const USAGE = `validate-runtime.mjs — cek runtime SA-MP terisolasi (hanya Windows)

Usage:
  node scripts/validate-runtime.mjs [flags]

Flags:
  --server-dir <path>  Folder sumber samp-server + pawno (hanya dibaca/disalin)
                       (default D:\\Projects\\GM_MAPPING, env SAMP_SERVER_DIR)
                       Path mengandung SERVER_SAMP_CEF DITOLAK (exit 2).
  --port <n>           Port server uji (default 7911)
  --timeout-ms <n>     Batas tunggu log server (default 60000)
  --keep-temp          Jangan hapus folder temp setelah selesai
  --entry <name>       Entry DFF scene uji CDP (default flowera.dff)
  --model-id <n>       Model ID scene uji CDP/fixture (default 325)
${CDP_USAGE}

Server disalin ke %TEMP%\\gtoe-runtime-<pid>, dijalankan dari sana saja, dan
hanya proses anak itu yang dihentikan. Hasil: validation/runtime-validation.json.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    "server-dir": {
      type: "string",
      default: "D:\\Projects\\GM_MAPPING",
      env: "SAMP_SERVER_DIR",
    },
    port: { type: "number", default: 7911 },
    "timeout-ms": { type: "number", default: 60000 },
    "keep-temp": { type: "boolean", default: false },
    entry: { type: "string", default: "flowera.dff" },
    "model-id": { type: "number", default: 325 },
  },
  USAGE,
);

// Fixture used only when CDP/export is unavailable. Labelled as fixture in
// the gamemode source and in the JSON report; never presented as app export.
function fixtureObjects(modelId) {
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

function parseCreateObjectCalls(code) {
  const objects = [];
  const re = /^CreateObject\(\s*(-?\d+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*(?:,[^)]*)?\);/gm;
  let m;
  while ((m = re.exec(code)) !== null) {
    objects.push({
      modelId: Number(m[1]),
      x: Number(m[2]), y: Number(m[3]), z: Number(m[4]),
      rx: Number(m[5]), ry: Number(m[6]), rz: Number(m[7]),
    });
  }
  return objects;
}

const pawnFloat = (v) => {
  const s = Number(v).toFixed(4);
  return s.includes(".") ? s : `${s}.0`;
};

function buildGamemode(objects, provenance) {
  const models = objects.map((o) => o.modelId).join(", ");
  const pos = objects.map((o) => `\t{${pawnFloat(o.x)}, ${pawnFloat(o.y)}, ${pawnFloat(o.z)}}`).join(",\n");
  const rot = objects.map((o) => `\t{${pawnFloat(o.rx)}, ${pawnFloat(o.ry)}, ${pawnFloat(o.rz)}}`).join(",\n");
  return [
    `// validate-runtime gamemode — ${provenance}`,
    "#include <a_samp>",
    "",
    `new gModels[] = {${models}};`,
    "new Float:gPos[][3] = {",
    pos,
    "};",
    "new Float:gRot[][3] = {",
    rot,
    "};",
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
    "\tfor (new i = 0; i < sizeof(gModels); i++)",
    "\t{",
    "\t\tnew id = CreateObject(gModels[i], gPos[i][0], gPos[i][1], gPos[i][2], gRot[i][0], gRot[i][1], gRot[i][2]);",
    "\t\tnew Float:x, Float:y, Float:z, Float:rx, Float:ry, Float:rz;",
    "\t\tGetObjectPos(id, x, y, z);",
    "\t\tGetObjectRot(id, rx, ry, rz);",
    '\t\tprintf("RUNTIME_OBJ %d %d %.4f %.4f %.4f %.4f %.4f %.4f", i, IsValidObject(id), x, y, z, rx, ry, rz);',
    "\t}",
    '\tprint("RUNTIME_VALIDATION_DONE");',
    '\tSetTimer("RuntimeExit", 500, false);',
    "\treturn 1;",
    "}",
    "",
  ].join("\n");
}

const angleDiff = (a, b) => {
  const d = Math.abs(((a - b) % 360 + 540) % 360 - 180);
  return d;
};

await runMain("validate-runtime", async () => {
  // Forbidden-path check first, on every platform, before anything else.
  if (/SERVER_SAMP_CEF/i.test(flags["server-dir"])) {
    throw new PrereqError(
      `--server-dir mengandung SERVER_SAMP_CEF (${flags["server-dir"]}) — path itu tidak boleh ` +
        "disentuh sama sekali. Pakai folder server lain, mis. D:\\Projects\\GM_MAPPING.",
    );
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

  // Expected objects: real export via CDP when available, else fixture.
  let objects = null;
  let provenance = null;
  const cdp = await tryConnectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  if (cdp) {
    try {
      await gotoStudio(cdp);
      const transforms = fixtureObjects(flags["model-id"]);
      const exported = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.clearScene();
        const transforms = ${JSON.stringify(transforms)};
        for (const t of transforms) {
          const id = await d.addObject(${JSON.stringify(flags.entry)}, {
            modelId: t.modelId,
            at: [t.x, t.y, t.z],
          });
          const { modelId: _modelId, ...patch } = t;
          d.transform(id, patch);
        }
        await d.loadTemplate(${JSON.stringify(flags.entry)});
        const result = d.exportPawn("samp", "all", 3);
        d.clearScene();
        return result;
      })()`);
      objects = parseCreateObjectCalls(exported.code);
      if (objects.length < 6) {
        throw new Error(
          `ekspor CDP hanya menghasilkan ${objects.length} CreateObject (< 6): ${JSON.stringify(exported)}`,
        );
      }
      provenance = "CreateObject dari ekspor nyata debug hook exportPawn('samp') lewat CDP";
    } finally {
      cdp.close();
    }
  } else {
    objects = fixtureObjects(flags["model-id"]);
    provenance = "FIXTURE tertulis di script (CDP tidak tersedia) — bukan output ekspor aplikasi";
    console.log("CDP tidak tersedia: memakai fixture CreateObject (diberi label fixture di laporan).");
  }

  // Isolated copy in %TEMP%\gtoe-runtime-<pid>.
  const tempDir = join(tmpdir(), `gtoe-runtime-${process.pid}`);
  rmSync(tempDir, { recursive: true, force: true });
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

  const failures = [];
  let tempKept = true;
  let compile = null;
  let serverRun = null;
  const comparisons = [];
  try {
    const pwnPath = join(tempDir, "runtime_validation.pwn");
    writeFileSync(pwnPath, buildGamemode(objects, provenance));
    const amxPath = join(tempDir, "gamemodes", "runtime_validation.amx");
    const includeDir = join(tempDir, "pawno", "include");
    const compileRes = spawnSync(
      join(tempDir, "pawno", "pawncc.exe"),
      [pwnPath, `-i${includeDir}`, `-o${amxPath}`],
      { cwd: tempDir, encoding: "utf8", timeout: 60000, windowsHide: true },
    );
    compile = {
      exitCode: compileRes.status,
      spawnError: compileRes.error ? String(compileRes.error.message ?? compileRes.error) : null,
      amxBytes: existsSync(amxPath) ? readFileSync(amxPath).length : null,
      output: `${compileRes.stdout ?? ""}${compileRes.stderr ?? ""}`.trim().slice(-4000),
    };
    if (compile.spawnError || compile.exitCode !== 0 || !compile.amxBytes) {
      failures.push(`kompilasi gamemode uji gagal (exit=${compile.exitCode}, amx=${compile.amxBytes})`);
    } else {
      const cfg = [
        "echo GTA-SA-MP Object Explorer runtime validation (isolated temp copy)",
        "lanmode 0",
        `rcon_password ${randomBytes(16).toString("hex")}`,
        "maxplayers 1",
        `port ${flags.port}`,
        "bind 127.0.0.1",
        "hostname gtoe-runtime-validation",
        "gamemode0 runtime_validation 1",
        "announce 0",
        "query 0",
        "chatlogging 0",
        "",
      ].join("\n");
      writeFileSync(join(tempDir, "server.cfg"), cfg);

      const child = spawn(join(tempDir, "samp-server.exe"), [], {
        cwd: tempDir,
        windowsHide: true,
        stdio: "ignore",
      });
      serverRun = { pid: child.pid, port: flags.port, exited: false, exitCode: null, timedOut: false, doneSeen: false };
      let childExit = null;
      child.on("exit", (code) => {
        childExit = code;
        serverRun.exited = true;
        serverRun.exitCode = code;
      });
      const logPath = join(tempDir, "server_log.txt");
      const deadline = Date.now() + flags["timeout-ms"];
      let logText = "";
      while (Date.now() < deadline) {
        if (existsSync(logPath)) {
          logText = readFileSync(logPath, "utf8");
          if (logText.includes("RUNTIME_VALIDATION_DONE")) {
            serverRun.doneSeen = true;
            break;
          }
        }
        if (childExit !== null) break;
        await sleep(250);
      }
      if (!serverRun.doneSeen) {
        serverRun.timedOut = childExit === null;
        failures.push(
          serverRun.timedOut
            ? `server tidak mencetak RUNTIME_VALIDATION_DONE dalam ${flags["timeout-ms"]} ms`
            : `samp-server keluar (exit=${childExit}) sebelum RUNTIME_VALIDATION_DONE`,
        );
      }
      // Give the gamemode's exit timer a chance, then stop ONLY our child.
      const exitDeadline = Date.now() + 5000;
      while (childExit === null && Date.now() < exitDeadline) await sleep(200);
      if (childExit === null) {
        child.kill();
        const killDeadline = Date.now() + 3000;
        while (childExit === null && Date.now() < killDeadline) await sleep(200);
        if (childExit === null && child.pid) {
          // Still only our own child pid (+ its tree), never other servers.
          spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
            encoding: "utf8",
            timeout: 10000,
            windowsHide: true,
          });
          serverRun.forceKilled = true;
        }
      }
      if (existsSync(logPath)) logText = readFileSync(logPath, "utf8");
      serverRun.logTail = logText.slice(-6000);

      const reported = new Map();
      const lineRe = /RUNTIME_OBJ\s+(\d+)\s+(\d+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/g;
      let m;
      while ((m = lineRe.exec(logText)) !== null) {
        reported.set(Number(m[1]), {
          valid: Number(m[2]) === 1,
          x: Number(m[3]), y: Number(m[4]), z: Number(m[5]),
          rx: Number(m[6]), ry: Number(m[7]), rz: Number(m[8]),
        });
      }
      objects.forEach((expected, i) => {
        const got = reported.get(i) ?? null;
        const row = { index: i, expected, reported: got, ok: false, diffs: null };
        if (!got) {
          failures.push(`objek ${i}: tidak ada baris RUNTIME_OBJ di server_log.txt`);
        } else if (!got.valid) {
          failures.push(`objek ${i}: IsValidObject = 0`);
        } else {
          row.diffs = {
            x: Math.abs(got.x - expected.x),
            y: Math.abs(got.y - expected.y),
            z: Math.abs(got.z - expected.z),
            rx: angleDiff(got.rx, expected.rx),
            ry: angleDiff(got.ry, expected.ry),
            rz: angleDiff(got.rz, expected.rz),
          };
          row.ok = Object.values(row.diffs).every((d) => d <= 1e-3 + 5e-5);
          if (!row.ok) failures.push(`objek ${i}: selisih melebihi toleransi 1e-3: ${JSON.stringify(row.diffs)}`);
        }
        comparisons.push(row);
      });
    }
  } finally {
    const keepTemp = flags["keep-temp"] || failures.length > 0;
    if (!keepTemp) {
      rmSync(tempDir, { recursive: true, force: true });
    }
    tempKept = keepTemp;
  }

  const report = {
    generatedAt: new Date().toISOString(),
    provenance,
    fixture: provenance.startsWith("FIXTURE"),
    serverDir: flags["server-dir"],
    tempDir,
    tempKept,
    copied,
    port: flags.port,
    objectCount: objects.length,
    compile,
    serverRun,
    tolerance: 0.001,
    rotationComparison: "modulo 360",
    scope:
      "Sisi server saja: objek diterima dan nilai tersimpan identik. " +
      "Render visual in-game tidak diotomasi. Scale tidak didukung SA-MP dan tidak diuji di sini.",
    comparisons,
    failureCount: failures.length,
    failures,
  };
  const jsonPath = writeJson(resolve(VALIDATION_DIR, "runtime-validation.json"), report);
  console.log(
    JSON.stringify(
      { objects: objects.length, fixture: report.fixture, failures: failures.length, tempKept, json: jsonPath },
      null,
      2,
    ),
  );
  for (const f of failures) console.error(`FAIL ${f}`);
  return failures.length > 0 ? 1 : 0;
});
