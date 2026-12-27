// Phase 7 P7-2/P7-3/P7-4 — one-command Windows material validation:
//   1. Studio preview (CDP): material scene in the real app, per-slot
//      preview status (mapping basis + applied/fallback), screenshot,
//      undo/redo of a material edit, selection intact, and a scale
//      check (1000 plain duplicates stay instanced, draw calls low).
//   2. Compile: real export code per target (samp/player/streamer/
//      streamer-ex) wrapped in a gamemode, compiled with Bent's
//      pawncc (default D:\Projects\GM_MAPPING\pawno\pawncc.exe).
//   3. Isolated runtime: server copy in %TEMP% (source default
//      D:\Projects\GM_MAPPING, read/copy only), material gamemode,
//      object acceptance + position read-back asserted for
//      samp/streamer/streamer-ex, player observed without a client.
//      Material getter read-back runs ONLY when the getter native is
//      declared in Bent's include files (probed on disk); without a
//      getter the material values are recorded as observation, never
//      as a pass.
//   4. --prepare-visual: material lanes (samp y+0, streamer y+20,
//      player y+40 at the LS south-runway base) on the isolated copy
//      for Bent's screenshot protocol (IN_GAME_VALIDATION_PROTOCOL.md
//      §6), viewpoints /m1 /m2 /m3 /pos.
//
// Texture source is proven data, not invented: in CDP mode the texture
// name comes from the template's own DFF provenance (templateMaterials
// debug hook) and the TXD from --txd (default cj_barr_set_1, the IDE
// TXD of bar_gatebar01/966 in Bent's DB). Without CDP the export is a
// clearly labelled fixture and the preview section is
// prerequisite-missing (exit 2), never a false pass.
//
// Safety fence: every path flag containing SERVER_SAMP_CEF is refused
// before any platform/existence check. GTA assets are never touched by
// this script; the server source folder is only read/copied, the copy
// binds 127.0.0.1 with announce 0, and only the spawned child stops.
//
// WARNING (CDP mode): clears the current studio scene; disposable only.
//
// Usage: node scripts/validate-material.mjs [--prepare-visual]
//          [--structural-only] [--targets samp,player,streamer,streamer-ex]
// Exit codes: 0 pass · 1 failure · 2 prerequisite missing (forbidden
// path, pawncc/server absent, CDP absent for preview, streamer plugin
// absent for streamer targets — results recorded, no success claimed
// for the missing part). --structural-only runs fixture structural
// checks on any OS and is NOT compile/runtime/preview proof.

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
  MATERIAL_GETTER_FN,
  RUNTIME_TARGETS,
  STREAMER_TARGETS,
  VISUAL_BASE,
  buildMaterialRuntimeGamemode,
  buildServerCfg,
  buildVisualGamemode,
  evaluateMaterialTarget,
  exitCodeFor,
  fixtureMaterialCallLines,
  laneObjects,
  materialPreviewSceneObjects,
  materialSceneObjects,
  parseMaterialExport,
  parseMaterialLog,
  parseTargets,
  probeGetterDeclarations,
} from "./lib-runtime.mjs";
import {
  assertNoForbiddenPaths,
  makeOwnTempDir,
  removeOwnTempDir,
} from "./lib-guard.mjs";

const USAGE = `validate-material.mjs — validasi material lengkap P7-2/P7-3/P7-4 (Windows)

Usage:
  node scripts/validate-material.mjs [flags]
  node scripts/validate-material.mjs --prepare-visual [flags]
  node scripts/validate-material.mjs --structural-only

Flags:
  --server-dir <path>  Folder sumber samp-server + pawno (hanya dibaca/disalin)
                       (default D:\\\\Projects\\\\GM_MAPPING, env SAMP_SERVER_DIR)
                       Segmen path SERVER_SAMP_CEF (termasuk via junction/
                       symlink) DITOLAK untuk semua flag path (exit 2).
  --pawncc <path>      pawncc.exe untuk kompilasi ekspor
                       (default D:\\\\Projects\\\\GM_MAPPING\\\\pawno\\\\pawncc.exe, env PAWNCC)
  --include <dir>      Folder include (a_samp.inc + streamer.inc).
                       Default <server-dir>\\\\pawno\\\\include.
  --targets <csv>      samp,player,streamer,streamer-ex (default keempatnya)
  --entry <name>       Entry DFF scene uji (default bar_gatebar01.dff)
  --model-id <n>       Model ID scene uji (default 966)
  --txd <name>         TXD sumber tekstur slot (default cj_barr_set_1,
                       TXD IDE bar_gatebar01 di DB Bent). Nama tekstur
                       diambil dari provenance template aplikasi (CDP).
  --prepare-visual     Siapkan lane visual material di server salinan
                       terisolasi untuk screenshot Bent (protokol §6),
                       berhenti dengan Enter/Ctrl+C.
  --structural-only    Fixture + cek struktural saja di OS apa pun.
                       BUKAN bukti kompilasi/runtime/preview.
  --port <n>           Port server uji (default 7912)
  --timeout-ms <n>     Batas tunggu log server (default 60000)
  --keep-temp          Jangan hapus folder temp setelah selesai
${CDP_USAGE}

PERINGATAN (mode CDP): scene Studio yang terbuka DIBERSIHKAN script
(tidak disimpan); pakai scene sekali pakai.
Efek samping: menulis validation/material-validation.json (+ .pwn/.amx
di validation/material/, screenshot validation/material-preview-studio.png),
menyalin server ke %TEMP%\\\\gtoe-material-<pid> lalu menghapusnya
(kecuali --keep-temp/gagal), menjalankan salinan itu bind 127.0.0.1
announce 0. Folder sumber dan aset GTA hanya dibaca.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    "server-dir": {
      type: "string",
      default: "D:\\Projects\\GM_MAPPING",
      env: "SAMP_SERVER_DIR",
    },
    pawncc: {
      type: "string",
      default: "D:\\Projects\\GM_MAPPING\\pawno\\pawncc.exe",
      env: "PAWNCC",
    },
    include: { type: "string", default: "" },
    targets: { type: "string", default: RUNTIME_TARGETS.join(",") },
    entry: { type: "string", default: "bar_gatebar01.dff" },
    "model-id": { type: "number", default: 966 },
    txd: { type: "string", default: "cj_barr_set_1" },
    "prepare-visual": { type: "boolean", default: false },
    "structural-only": { type: "boolean", default: false },
    port: { type: "number", default: 7912 },
    "timeout-ms": { type: "number", default: 60000 },
    "keep-temp": { type: "boolean", default: false },
  },
  USAGE,
);

const MATERIAL_DIR = resolve(VALIDATION_DIR, "material");
const includeDir = flags.include || join(flags["server-dir"], "pawno", "include");

/** Structural expectations for one target's parsed material export. */
function structuralMaterialChecks(target, objects) {
  const failures = [];
  if (objects.length !== 6) failures.push(`${target}: ${objects.length} objek, diharapkan 6`);
  const slotCounts = objects.map((o) => o.slots.length);
  if (JSON.stringify(slotCounts) !== JSON.stringify([0, 1, 1, 1, 1, 4])) {
    failures.push(`${target}: jumlah slot per objek ${slotCounts}, diharapkan 0,1,1,1,1,4`);
  }
  if (objects[0]?.handle !== null) failures.push(`${target}: objek polos tidak boleh menangkap handle`);
  for (const object of objects.slice(1)) {
    if (!object.handle) failures.push(`${target}: objek bermaterial tanpa handle capture`);
  }
  const combined = objects[5]?.slots ?? [];
  if (JSON.stringify(combined.map((s) => s.kind)) !==
      JSON.stringify(["texture", "texture", "texture", "text"])) {
    failures.push(`${target}: jenis slot gabungan salah: ${combined.map((s) => s.kind)}`);
  }
  return failures;
}

function compilePawn(pawnccPath, pwnPath, amxPath, cwd) {
  const res = spawnSync(pawnccPath, [pwnPath, `-i${includeDir}`, `-o${amxPath}`], {
    cwd,
    encoding: "utf8",
    timeout: 60000,
    windowsHide: true,
  });
  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;
  return {
    exitCode: res.status,
    spawnError: res.error ? String(res.error.message ?? res.error) : null,
    errors: output.split(/\r?\n/).filter((l) => /error/i.test(l) && l.trim()),
    warnings: output.split(/\r?\n/).filter((l) => /warning/i.test(l) && l.trim()),
    amxBytes: existsSync(amxPath) ? readFileSync(amxPath).length : null,
    output: output.trim().slice(-4000),
  };
}

/** Wrap real export code into a compilable gamemode (header sections). */
function wrapExportGamemode(target, exportCode, provenance) {
  const exportLines = exportCode.split(/\r?\n/);
  const includeLines = exportLines.filter((l) => /^\s*#include\s*</.test(l)).map((l) => l.trim());
  const body = exportLines.filter((l) => !/^\s*#include\s*</.test(l)).join("\n");
  const includes = ["#include <a_samp>", ...includeLines.filter((l) => l !== "#include <a_samp>")];
  return [
    `// validate-material compile gamemode — ${provenance}`,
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
  ].join("\n");
}

/**
 * CDP section: build the material scene in the real Studio, read the
 * preview status per object, screenshot, undo/redo a material edit,
 * verify selection survives, then a 1000-plain-duplicate scale check.
 * Returns { textureSource, exportsByTarget, preview, scale } or null
 * when CDP is unavailable (caller falls back to labelled fixture).
 */
async function cdpSection(targets) {
  const cdp = await tryConnectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  if (!cdp) return null;
  console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
  try {
    await gotoStudio(cdp);
    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      if (typeof d.setMaterials !== "function" || typeof d.materialPreview !== "function") {
        throw new Error("debug hook materialPreview tidak ada — build aplikasi belum P7-4");
      }
      d.clearScene();
      const probe = await d.addObject(${JSON.stringify(flags.entry)}, {
        modelId: ${flags["model-id"]}, at: [0, 0, 0],
      });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const templateMaterials = d.templateMaterials(${JSON.stringify(flags.entry)});
      d.clearScene();
      return { probe, templateMaterials };
    })()`);
    const provenanced = (setup.templateMaterials?.materials ?? [])
      .map((m) => m.provenance?.dffTextureName)
      .filter(Boolean);
    const textureName = provenanced[0] ?? null;
    const textureSource = {
      txdName: flags.txd,
      textureName: textureName ?? "validationtexture",
      provenance: textureName
        ? `nama tekstur dari provenance DFF template ${flags.entry} (aplikasi), TXD ${flags.txd} dari flag`
        : "template tanpa nama tekstur provenance — nama fixture validationtexture (preview akan berlabel tidak ditemukan)",
    };
    const scene = materialSceneObjects(flags["model-id"], textureSource);
    // Preview demands only slots the model actually has; the export
    // scene keeps slots 0-3 (valid SA-MP indices, proven by compile
    // + getter read-back). The preview scene adds one labelled
    // unmapped probe instead of demanding impossible application.
    const materialCount =
      setup.templateMaterials?.materialCount ??
      setup.templateMaterials?.materials?.length ?? 0;
    const previewScene = materialPreviewSceneObjects(
      flags["model-id"], textureSource, materialCount,
    );

    const preview = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const scene = ${JSON.stringify(previewScene)};
      const ids = [];
      for (const object of scene) {
        const id = await d.addObject(${JSON.stringify(flags.entry)}, {
          modelId: object.modelId, at: [object.x, object.y, object.z],
        });
        if (object.materials.length > 0) {
          if (!d.setMaterials(id, object.materials)) {
            throw new Error("setMaterials ditolak untuk objek " + ids.length);
          }
        }
        ids.push(id);
      }
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      // Give the replacement texture time to arrive from the index.
      await new Promise((r) => setTimeout(r, 1500));
      d.select(ids);
      d.frame();
      const statuses = ids.map((id) => d.materialPreview(id));
      const info = d.materialPreviewInfo();
      const statsBefore = d.stats();
      // Undo/redo of the last material edit must restore preview state.
      const undoIndex = scene.length - 1;
      const combinedBefore = d.materials(ids[undoIndex]);
      d.undo();
      const afterUndo = d.materials(ids[undoIndex]);
      const previewAfterUndo = d.materialPreview(ids[undoIndex]);
      d.redo();
      const afterRedo = d.materials(ids[undoIndex]);
      const previewAfterRedo = d.materialPreview(ids[undoIndex]);
      const selection = d.state().selected;
      return {
        ids, statuses, info, statsBefore,
        combinedBefore, afterUndo, previewAfterUndo,
        afterRedo, previewAfterRedo, selection,
      };
    })()`);
    await sleep(400);
    const screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "material-preview-studio.png"),
    );

    const exportsByTarget = new Map();
    for (const target of targets) {
      const exported = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.clearScene();
        const scene = ${JSON.stringify(laneObjects(scene, target))};
        for (const object of scene) {
          const id = await d.addObject(${JSON.stringify(flags.entry)}, {
            modelId: object.modelId, at: [object.x, object.y, object.z],
          });
          d.transform(id, { rx: object.rx, ry: object.ry, rz: object.rz });
          if (object.materials.length > 0) d.setMaterials(id, object.materials);
        }
        await d.loadTemplate(${JSON.stringify(flags.entry)});
        return d.exportPawn(${JSON.stringify(target)}, "all", 3);
      })()`);
      exportsByTarget.set(target, exported);
    }

    // Scale: 1000 plain duplicates must stay instanced (draw calls low)
    // with the preview code present; hierarchy rows stay virtualized.
    const scale = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.clearScene();
      await d.addMany(${JSON.stringify(flags.entry)}, 1000, { modelId: ${flags["model-id"]} });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      d.flushInstanced();
      d.frame();
      const stats = d.stats();
      const hierarchy = d.hierarchyInfo();
      const measure = await d.measure(45);
      const after = d.stats();
      d.clearScene();
      return { stats, hierarchy, measure, after };
    })()`);
    return { textureSource, templateMaterials: setup.templateMaterials, materialCount, previewScene, preview, screenshot, exportsByTarget, scale };
  } finally {
    cdp.close();
  }
}

function copySampServer(tempDir, streamerAvailable) {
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
  if (streamerAvailable) {
    mkdirSync(join(tempDir, "plugins"), { recursive: true });
    cpSync(join(flags["server-dir"], "plugins", "streamer.dll"), join(tempDir, "plugins", "streamer.dll"));
    copied.push("plugins/streamer.dll");
  }
  return copied;
}

async function runIsolatedServer(tempDir) {
  const child = spawn(join(tempDir, "samp-server.exe"), [], {
    cwd: tempDir,
    windowsHide: true,
    stdio: "ignore",
  });
  const run = { pid: child.pid, exited: false, exitCode: null, timedOut: false, forceKilled: false };
  let childExit = null;
  child.on("exit", (code) => {
    childExit = code;
    run.exited = true;
    run.exitCode = code;
  });
  const readLog = () => {
    const path = join(tempDir, "server_log.txt");
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };
  const deadline = Date.now() + flags["timeout-ms"];
  let logText = "";
  while (Date.now() < deadline) {
    logText = readLog();
    if (logText.includes("MATERIAL_DONE")) break;
    if (childExit !== null) break;
    await sleep(250);
  }
  run.timedOut = !logText.includes("MATERIAL_DONE") && childExit === null;
  const exitDeadline = Date.now() + 6000;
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
  logText = readLog();
  run.logTail = logText.slice(-6000);
  return { run, logText };
}

await runMain("validate-material", async () => {
  // Guard first (explicit/env/default + effective include dir), before
  // structural include reads, existence checks, or any spawn.
  assertNoForbiddenPaths({
    "--server-dir": flags["server-dir"],
    "--pawncc": flags.pawncc,
    "--include": includeDir,
  });
  const { targets, error: targetsError } = parseTargets(flags.targets);
  if (targetsError) throw new PrereqError(targetsError);
  if (!Number.isInteger(flags.port) || flags.port < 1 || flags.port > 65535) {
    throw new PrereqError(`--port harus bilangan bulat 1-65535, dapat: ${flags.port}`);
  }

  // ---------------------------------------------------------- structural
  if (flags["structural-only"]) {
    const textureSource = { txdName: "validationtxd", textureName: "validationtexture" };
    const scene = materialSceneObjects(flags["model-id"], textureSource);
    const failures = [];
    const perTarget = {};
    for (const target of targets) {
      const lines = fixtureMaterialCallLines(target, laneObjects(scene, target));
      const objects = parseMaterialExport(target, lines.join("\n"));
      const targetFailures = structuralMaterialChecks(target, objects);
      failures.push(...targetFailures);
      perTarget[target] = {
        objects: objects.length,
        slots: objects.reduce((n, o) => n + o.slots.length, 0),
        failures: targetFailures,
      };
      console.log(
        `${targetFailures.length === 0 ? "ok  " : "FAIL"} ${target}: struktural fixture ` +
          `(${objects.length} objek, ${perTarget[target].slots} slot) — TIDAK dikompilasi/dijalankan`,
      );
    }
    // Getter probe against include files when present (read-only).
    const includeTexts = {};
    for (const inc of ["a_samp.inc", "streamer.inc"]) {
      const path = join(includeDir, inc);
      includeTexts[inc] = existsSync(path) ? readFileSync(path, "utf8") : null;
    }
    const getters = probeGetterDeclarations(includeTexts);
    const report = {
      generatedAt: new Date().toISOString(),
      mode: "structural-only",
      disclaimer:
        "Fixture berbentuk ekspor + cek struktural saja. BUKAN bukti kompilasi pawncc, " +
        "runtime server, preview viewport, atau visual in-game.",
      targets: perTarget,
      gettersFound: Object.keys(getters),
      failures,
    };
    const jsonPath = writeJson(resolve(VALIDATION_DIR, "material-validation.json"), report);
    console.log(JSON.stringify({ mode: report.mode, failures: failures.length, json: jsonPath }, null, 2));
    return failures.length > 0 ? 1 : 0;
  }

  if (process.platform !== "win32") {
    throw new PrereqError(
      `validate-material hanya berjalan di Windows (platform saat ini: ${process.platform}). ` +
        "Pakai --structural-only untuk cek fixture. Tidak ada laporan keberhasilan yang ditulis.",
    );
  }
  for (const [label, path] of [
    ["pawncc", flags.pawncc],
    ["samp-server.exe", join(flags["server-dir"], "samp-server.exe")],
    ["a_samp.inc", join(includeDir, "a_samp.inc")],
  ]) {
    if (!existsSync(path)) {
      throw new PrereqError(`${label} tidak ditemukan di ${path}. Tidak ada laporan yang ditulis.`);
    }
  }
  const streamerPlugin = join(flags["server-dir"], "plugins", "streamer.dll");
  const streamerInclude = join(includeDir, "streamer.inc");
  const streamerAvailable = existsSync(streamerPlugin) && existsSync(streamerInclude);
  const streamerWanted = targets.some((t) => STREAMER_TARGETS.includes(t));
  const prerequisiteMissing = [];
  if (streamerWanted && !streamerAvailable) {
    prerequisiteMissing.push(
      `streamer plugin/include tidak lengkap (plugin=${streamerPlugin} ada=${existsSync(streamerPlugin)}, ` +
        `include=${streamerInclude} ada=${existsSync(streamerInclude)}) — target streamer/streamer-ex ` +
        "prerequisite-missing, bukan lulus",
    );
  }
  const runnableTargets = targets.filter(
    (t) => !STREAMER_TARGETS.includes(t) || streamerAvailable,
  );

  // Getter probe from Bent's actual includes (read-only).
  const includeTexts = {
    "a_samp.inc": readFileSync(join(includeDir, "a_samp.inc"), "utf8"),
    "streamer.inc": existsSync(streamerInclude) ? readFileSync(streamerInclude, "utf8") : null,
  };
  const getters = probeGetterDeclarations(includeTexts);
  console.log(
    `Getter material di include Bent: ${Object.keys(getters).join(", ") || "(tidak ada — baca-balik material = observasi)"}`,
  );

  // ---------------------------------------------------------- CDP / fixture
  const cdpResult = await cdpSection(runnableTargets);
  const fixture = cdpResult === null;
  if (fixture) {
    prerequisiteMissing.push(
      `CDP tidak terjangkau di http://${flags["cdp-host"]}:${flags["cdp-port"]} — ekspor memakai ` +
        "fixture berlabel dan preview viewport prerequisite-missing (bukan lulus). " +
        "Jalankan aplikasi dengan WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222.",
    );
    console.log("CDP tidak tersedia: fixture berlabel; preview prerequisite-missing.");
  }
  const textureSource = cdpResult?.textureSource ?? {
    txdName: "validationtxd",
    textureName: "validationtexture",
    provenance: "fixture (CDP tidak tersedia)",
  };
  const scene = materialSceneObjects(flags["model-id"], textureSource);
  const provenance = fixture
    ? "FIXTURE tertulis di script (CDP tidak tersedia) — bukan output ekspor aplikasi"
    : "ekspor nyata debug hook exportPawn lewat CDP (scene Studio dibersihkan script)";

  const failures = [];
  const exportsByTarget = new Map();
  for (const target of runnableTargets) {
    let code;
    let objects;
    if (fixture) {
      const lines = fixtureMaterialCallLines(target, laneObjects(scene, target));
      code = lines.join("\n");
      objects = parseMaterialExport(target, code);
    } else {
      code = cdpResult.exportsByTarget.get(target).code;
      objects = parseMaterialExport(target, code);
    }
    const structural = structuralMaterialChecks(target, objects);
    failures.push(...structural);
    exportsByTarget.set(target, { code, objects, structural });
  }

  // Preview assertions (CDP only).
  let previewReport = { status: "prerequisite-missing", reason: "CDP tidak tersedia" };
  if (cdpResult) {
    const { preview, screenshot, scale } = cdpResult;
    const previewFailures = [];
    const statuses = preview.statuses;
    if (!statuses[0] || statuses[0].slots.length !== 0) {
      previewFailures.push("preview objek polos harus tanpa slot");
    }
    // Demanded slots are exactly those inside the model's material
    // list; the final preview object is the labelled unmapped probe
    // (slot == materialCount) whose non-application must be stated
    // in its note — anything else not applied is a failure.
    const materialCount = cdpResult.materialCount ?? 0;
    const previewScene = cdpResult.previewScene ?? [];
    if (statuses.length !== previewScene.length) {
      previewFailures.push(
        `preview ${statuses.length} status, diharapkan ${previewScene.length} objek scene preview`,
      );
    }
    let expectedUnmapped = null;
    for (let i = 1; i < previewScene.length; i += 1) {
      const status = statuses[i];
      if (!status?.templateLoaded) previewFailures.push(`preview objek ${i}: template belum termuat`);
      const probeSlot = previewScene[i]?.expectedUnmappedSlot;
      for (const slot of status?.slots ?? []) {
        if (probeSlot !== undefined && slot.slot === probeSlot) {
          expectedUnmapped = { object: i, slot: slot.slot, applied: slot.applied, note: slot.note };
          if (slot.applied || !/di luar daftar material/.test(slot.note ?? "")) {
            previewFailures.push(
              `preview probe tak terpetakan objek ${i} slot ${slot.slot} harus berlabel ` +
                `tidak diterapkan (di luar daftar material ${materialCount}), dapat applied=${slot.applied}: ${slot.note}`,
            );
          }
        } else if (slot.slot >= materialCount) {
          previewFailures.push(
            `preview objek ${i} slot ${slot.slot} di luar daftar material (${materialCount}) ` +
              "tetapi bukan probe berlabel — scene uji salah desain",
          );
        } else if (!slot.applied) {
          previewFailures.push(`preview objek ${i} slot ${slot.slot} tidak diterapkan: ${slot.note}`);
        }
      }
    }
    const textureStatus = statuses[1]?.slots[0]?.status ?? "";
    if (!/dari .*\.txd/.test(textureStatus) || /tidak ditemukan/.test(textureStatus)) {
      previewFailures.push(`preview tekstur slot tidak termuat dari indeks: ${textureStatus}`);
    }
    if (JSON.stringify(preview.afterUndo) === JSON.stringify(preview.combinedBefore)) {
      previewFailures.push("undo material tidak mengubah slot objek gabungan");
    }
    if (JSON.stringify(preview.afterRedo) !== JSON.stringify(preview.combinedBefore)) {
      previewFailures.push("redo material tidak memulihkan slot objek gabungan");
    }
    if (preview.selection.length !== previewScene.length) {
      previewFailures.push(
        `seleksi sesudah undo/redo ${preview.selection.length}, diharapkan ${previewScene.length}`,
      );
    }
    const drawCalls = scale.after?.renderer?.calls ?? null;
    if (drawCalls === null || drawCalls >= 200) {
      previewFailures.push(`scale 1000 plain: draw calls ${drawCalls}, diharapkan < 200 (instancing)`);
    }
    if ((scale.stats?.instanced?.instancedItems ?? 0) < 1000) {
      previewFailures.push(
        `scale 1000 plain: instancedItems ${scale.stats?.instanced?.instancedItems}, diharapkan 1000`,
      );
    }
    failures.push(...previewFailures);
    previewReport = {
      status: previewFailures.length > 0 ? "failed" : "passed",
      evidence: "cdp-studio",
      templateMaterials: cdpResult.templateMaterials,
      materialCount,
      previewScene: previewScene.map((o) => ({
        note: o.note,
        slots: o.materials.map((m) => m.slot),
        expectedUnmappedSlot: o.expectedUnmappedSlot ?? null,
      })),
      expectedUnmapped,
      statuses,
      info: preview.info,
      undoRedo: {
        afterUndoSlots: preview.afterUndo?.length ?? null,
        afterRedoSlots: preview.afterRedo?.length ?? null,
        selectionAfter: preview.selection.length,
      },
      screenshot: screenshot?.file ?? null,
      scale: {
        instanced: scale.stats?.instanced ?? null,
        drawCalls,
        measure: scale.measure,
        hierarchy: {
          logicalItems: scale.hierarchy?.logicalItems ?? null,
          renderedRows: scale.hierarchy?.renderedRows ?? null,
        },
      },
      failures: previewFailures,
    };
    console.log(
      `${previewFailures.length === 0 ? "ok  " : "FAIL"} preview Studio: basis=${statuses[1]?.mappingBasis} ` +
        `drawCalls1000=${drawCalls} materialModel=${materialCount} ` +
        `probeTakTerpetakan=${expectedUnmapped ? `slot ${expectedUnmapped.slot} berlabel` : "tidak ada"} ` +
        `screenshot=${screenshot?.file ?? "-"}`,
    );
  }

  // ---------------------------------------------------------- visual mode
  if (flags["prepare-visual"]) {
    const visualTargets = runnableTargets.filter((t) => t !== "streamer-ex");
    const sections = visualTargets.map((target) => ({
      target,
      callLines: exportsByTarget.get(target).objects.flatMap((o) => [
        o.createLine,
        ...o.materialLines,
      ]),
    }));
    const { x: bx, y: by, groundZ } = VISUAL_BASE;
    const spawnPoint = { x: bx + 25, y: by - 8, z: groundZ + 1.5, angle: 0 };
    const viewpoints = [
      { name: "m1", ...spawnPoint, note: "lane samp material (y+0)" },
      { name: "m2", x: bx + 25, y: by + 12, z: groundZ + 1.5, angle: 0, note: "lane streamer material (y+20)" },
      { name: "m3", x: bx + 25, y: by + 32, z: groundZ + 1.5, angle: 0, note: "lane player material (y+40)" },
    ];
    const { code: gamemodeCode, playerAdaptations } = buildVisualGamemode({
      sections,
      provenance,
      spawn: spawnPoint,
      viewpoints,
      title: "gtoe-material-visual",
      commandsText: "/m1 /m2 /m3 /pos",
    });
    const tempDir = makeOwnTempDir("gtoe-material-visual-");
    const copied = copySampServer(tempDir, streamerAvailable);
    const manifest = {
      generatedAt: new Date().toISOString(),
      mode: "prepare-visual-material",
      provenance,
      fixture,
      entry: flags.entry,
      modelId: flags["model-id"],
      textureSource,
      base: VISUAL_BASE,
      serverDir: flags["server-dir"],
      tempDir,
      connect: `127.0.0.1:${flags.port}`,
      targets: visualTargets,
      prerequisiteMissing,
      playerLiteralAdaptations: playerAdaptations,
      scene: visualTargets.map((target) => ({
        target,
        objects: laneObjects(scene, target),
        exportedObjects: exportsByTarget.get(target).objects,
      })),
      spawn: spawnPoint,
      viewpoints,
      protocol: "IN_GAME_VALIDATION_PROTOCOL.md §6",
      evidence:
        "visual-manual: bukti hanya screenshot + catatan Bent mengikuti protokol §6; " +
        "script ini hanya menyiapkan server salinan terisolasi",
      session: null,
    };
    const manifestPath = writeJson(
      resolve(VALIDATION_DIR, "material-visual-scene.json"),
      manifest,
    );
    let tempKept = true;
    try {
      const pwnPath = join(tempDir, "material_visual.pwn");
      writeFileSync(pwnPath, gamemodeCode);
      const compile = compilePawn(
        join(tempDir, "pawno", "pawncc.exe"),
        pwnPath,
        join(tempDir, "gamemodes", "material_visual.amx"),
        tempDir,
      );
      manifest.compile = compile;
      manifest.copied = copied;
      if (compile.spawnError || compile.exitCode !== 0 || compile.errors.length > 0 || !compile.amxBytes) {
        failures.push(`kompilasi gamemode visual material gagal (exit=${compile.exitCode})`);
        console.error(compile.output);
      } else {
        writeFileSync(
          join(tempDir, "server.cfg"),
          buildServerCfg({
            port: flags.port,
            rconPassword: randomBytes(16).toString("hex"),
            gamemode: "material_visual",
            plugins: streamerAvailable ? ["streamer"] : [],
            maxPlayers: 4,
          }),
        );
        console.log("");
        console.log("=== Scene visual material P7-4 siap (server salinan terisolasi) ===");
        console.log(`Connect lokal dari client SA-MP: 127.0.0.1:${flags.port}`);
        console.log(`Manifest: ${manifestPath}`);
        console.log("Protokol + checklist: IN_GAME_VALIDATION_PROTOCOL.md §6");
        console.log("Perintah in-game: /m1 (samp) /m2 (streamer) /m3 (player) /pos");
        if (fixture) console.log("PERINGATAN: ekspor FIXTURE (CDP tidak tersedia) — bukan output aplikasi.");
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
        console.log("Server salinan dihentikan. Kirim screenshot + catatan checklist §6.");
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
    return exitCodeFor({ failures, prerequisiteMissing });
  }

  // ---------------------------------------------------------- compile
  mkdirSync(MATERIAL_DIR, { recursive: true });
  const compileReport = {};
  for (const target of runnableTargets) {
    const { code } = exportsByTarget.get(target);
    const pwnPath = resolve(MATERIAL_DIR, `material-${target}.pwn`);
    const gamemode = fixture
      ? [
          `// validate-material fixture gamemode — ${provenance}`,
          "#include <a_samp>",
          ...(STREAMER_TARGETS.includes(target) ? ["#include <streamer>"] : []),
          "",
          "main() {}",
          "",
          "public OnGameModeInit()",
          "{",
          code,
          "\treturn 1;",
          "}",
          "",
        ].join("\n")
      : wrapExportGamemode(target, code, provenance);
    writeFileSync(pwnPath, gamemode);
    const compile = compilePawn(
      flags.pawncc,
      pwnPath,
      resolve(MATERIAL_DIR, `material-${target}.amx`),
      MATERIAL_DIR,
    );
    compileReport[target] = { file: `validation/material/material-${target}.pwn`, ...compile };
    const ok = !compile.spawnError && compile.exitCode === 0 && compile.errors.length === 0 && compile.amxBytes;
    if (!ok) failures.push(`${target}: kompilasi pawncc gagal (exit=${compile.exitCode}, errors=${compile.errors.length})`);
    console.log(
      `${ok ? "ok  " : "FAIL"} compile ${target}: exit=${compile.exitCode} ` +
        `warnings=${compile.warnings.length} errors=${compile.errors.length} amx=${compile.amxBytes}`,
    );
  }
  for (const target of targets.filter((t) => !runnableTargets.includes(t))) {
    compileReport[target] = { status: "prerequisite-missing" };
  }

  // ---------------------------------------------------------- runtime
  const tempDir = makeOwnTempDir("gtoe-material-");
  const copied = copySampServer(tempDir, streamerAvailable);
  const runtimeReport = { tempDir, copied, targets: {} };
  let tempKept = true;
  try {
    const sections = runnableTargets.map((target) => ({
      target,
      objects: exportsByTarget.get(target).objects,
    }));
    const gamemodeCode = buildMaterialRuntimeGamemode(sections, provenance, getters);
    const pwnPath = join(tempDir, "material_validation.pwn");
    writeFileSync(pwnPath, gamemodeCode);
    const compile = compilePawn(
      join(tempDir, "pawno", "pawncc.exe"),
      pwnPath,
      join(tempDir, "gamemodes", "material_validation.amx"),
      tempDir,
    );
    runtimeReport.compile = compile;
    if (compile.spawnError || compile.exitCode !== 0 || compile.errors.length > 0 || !compile.amxBytes) {
      failures.push(`kompilasi gamemode runtime material gagal (exit=${compile.exitCode})`);
      console.error(compile.output);
    } else {
      writeFileSync(
        join(tempDir, "server.cfg"),
        buildServerCfg({
          port: flags.port,
          rconPassword: randomBytes(16).toString("hex"),
          gamemode: "material_validation",
          plugins: streamerAvailable ? ["streamer"] : [],
          maxPlayers: 1,
        }),
      );
      const { run, logText } = await runIsolatedServer(tempDir);
      runtimeReport.run = run;
      const log = parseMaterialLog(logText);
      runtimeReport.materialDoneSeen = log.materialDoneSeen;
      runtimeReport.playerConnected = log.playerConnected;
      if (!log.materialDoneSeen) {
        failures.push("runtime: MATERIAL_DONE tidak terlihat di log server (timeout/crash)");
      }
      for (const target of runnableTargets) {
        const evaluated = evaluateMaterialTarget(
          target,
          exportsByTarget.get(target).objects,
          log,
          getters,
        );
        runtimeReport.targets[target] = evaluated;
        failures.push(...evaluated.failures);
        console.log(
          `${evaluated.failures.length === 0 ? "ok  " : "FAIL"} runtime ${target}: ${evaluated.status} ` +
            `(getter=${evaluated.anyGetter ? "ada" : "tidak ada"}, observasi=${evaluated.observations.length})`,
        );
      }
    }
  } finally {
    const keepTemp = flags["keep-temp"] || failures.length > 0;
    if (!keepTemp) removeOwnTempDir(tempDir);
    tempKept = keepTemp;
    runtimeReport.tempKept = tempKept;
  }
  for (const target of targets.filter((t) => !runnableTargets.includes(t))) {
    runtimeReport.targets[target] = { target, status: "prerequisite-missing", evidence: "prerequisite-missing" };
  }

  const report = {
    generatedAt: new Date().toISOString(),
    mode: fixture ? "fixture+compile+runtime" : "cdp+compile+runtime",
    provenance,
    fixture,
    entry: flags.entry,
    modelId: flags["model-id"],
    textureSource,
    pawncc: flags.pawncc,
    includeDir,
    serverDir: flags["server-dir"],
    gettersFound: Object.fromEntries(
      Object.entries(getters).map(([fn, g]) => [fn, g.declaration]),
    ),
    getterNote:
      Object.keys(getters).length > 0
        ? "getter di atas ditemukan di include Bent dan dipanggil untuk baca-balik"
        : "tidak ada getter material di include Bent — nilai material tidak dibaca balik; " +
          "status runtime menyatakan observasi, bukan lulus material",
    preview: previewReport,
    compile: compileReport,
    runtime: runtimeReport,
    prerequisiteMissing,
    failures,
    evidence: {
      preview: previewReport.status,
      compile: failures.some((f) => f.includes("kompilasi")) ? "failed" : "compiled",
      runtime: Object.fromEntries(
        Object.entries(runtimeReport.targets).map(([t, r]) => [t, r.status]),
      ),
      visualManual:
        "belum dijalankan oleh script ini — lane visual --prepare-visual + protokol §6 (screenshot Bent)",
    },
  };
  const jsonPath = writeJson(resolve(VALIDATION_DIR, "material-validation.json"), report);
  console.log(
    JSON.stringify(
      {
        mode: report.mode,
        preview: previewReport.status,
        getters: Object.keys(getters),
        failures: failures.length,
        prerequisiteMissing: prerequisiteMissing.length,
        json: jsonPath,
      },
      null,
      2,
    ),
  );
  for (const f of failures) console.error(`FAIL ${f}`);
  if (prerequisiteMissing.length > 0) {
    console.error(`PRASYARAT TIDAK TERPENUHI: ${prerequisiteMissing.join(" ")}`);
  }
  return exitCodeFor({ failures, prerequisiteMissing });
});
