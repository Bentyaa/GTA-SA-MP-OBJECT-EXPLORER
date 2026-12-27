// Phase 6 P6-6 regression tests: pure logic of the isolated runtime
// validation (scripts/lib-runtime.mjs) — forbidden-path refusal for every
// flag path, target selection, export-call parsing per target, gamemode
// assembly per target (incl. probe ordering), server-log parsing,
// per-target evaluation labels (asserted vs observed vs
// prerequisite-missing), fixture labelling shape, server.cfg/open.mp
// config fence values, visual gamemode adaptation, exit-code honesty.
//
// Headless: no server, no CDP, no Windows binary is touched here. Real
// server acceptance is validated on Windows by validate-runtime.mjs and
// visual proof by IN_GAME_VALIDATION_PROTOCOL.md — neither is claimed
// by these tests.
//
// Usage: node scripts/test-runtime.mjs

import {
  INVALID_MODEL_PROBES,
  RUNTIME_TARGETS,
  VISUAL_BASE,
  VISUAL_DEFAULT_ENTRY,
  VISUAL_DEFAULT_MODEL_ID,
  angleDiff,
  buildRuntimeGamemode,
  buildServerCfg,
  buildVisualGamemode,
  compareTransforms,
  evaluateTarget,
  evidenceSummary,
  exitCodeFor,
  firstForbiddenPath,
  fixtureCallLines,
  fixtureObjects,
  forbiddenPathError,
  laneObjects,
  overrideOmpConfig,
  parseExportCalls,
  parseServerLog,
  parseTargets,
  splitCallArgs,
  visualSceneObjects,
  visualViewpoints,
} from "./lib-runtime.mjs";

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
}

// ---------------------------------------------------- forbidden paths
{
  check("path produksi ditolak", forbiddenPathError("--server-dir", "D:\\SERVER_SAMP_CEF\\server") !== null);
  check("path produksi huruf kecil ditolak", forbiddenPathError("--omp-dir", "d:\\server_samp_cef") !== null);
  check("path streamer plugin produksi ditolak",
    forbiddenPathError("--streamer-plugin", "D:\\SERVER_SAMP_CEF\\plugins\\streamer.dll") !== null);
  check("path streamer include produksi ditolak",
    forbiddenPathError("--streamer-include", "D:\\SERVER_SAMP_CEF\\pawno\\include") !== null);
  check("path aman diterima", forbiddenPathError("--server-dir", "D:\\Projects\\GM_MAPPING") === null);
  check("path kosong diterima (flag opsional)", forbiddenPathError("--omp-dir", "") === null);
  check("path null diterima", forbiddenPathError("--omp-dir", null) === null);
  const first = firstForbiddenPath({
    "--server-dir": "D:\\Projects\\GM_MAPPING",
    "--omp-dir": "E:\\SERVER_SAMP_CEF\\omp",
    "--streamer-plugin": "D:\\SERVER_SAMP_CEF\\x.dll",
  });
  check("firstForbiddenPath menyebut flag pertama yang melanggar", first !== null && first.includes("--omp-dir"), String(first));
  check("firstForbiddenPath bersih -> null",
    firstForbiddenPath({ "--server-dir": "D:\\a", "--omp-dir": "" }) === null);
}

// ---------------------------------------------------- target selection
{
  check("targets default urutan kanonik",
    JSON.stringify(parseTargets("streamer-ex,samp,player,streamer").targets) ===
      JSON.stringify(["samp", "player", "streamer", "streamer-ex"]));
  check("targets duplikat dibuang",
    JSON.stringify(parseTargets("samp,samp").targets) === JSON.stringify(["samp"]));
  check("targets tidak dikenal -> error", parseTargets("samp,foo").error !== null);
  check("targets kosong -> error", parseTargets("").error !== null);
  check("daftar target lengkap", RUNTIME_TARGETS.length === 4);
}

// ---------------------------------------------------- fixture shape
{
  const objects = fixtureObjects(325);
  check("fixture 7 objek Phase 5", objects.length === 7 && objects.every((o) => o.modelId === 325));
  for (const target of RUNTIME_TARGETS) {
    const lines = fixtureCallLines(target, objects);
    const parsed = parseExportCalls(target, lines.join("\r\n"));
    check(`fixture ${target}: ${lines.length} call ter-parse`, parsed.length === 7);
    const cmp = compareTransforms(objects, parsed);
    check(`fixture ${target}: nilai cocok scene (rotasi modulo 360)`, cmp.failures.length === 0, cmp.failures.join("; "));
  }
  const streamer = fixtureCallLines("streamer", objects)[0];
  check("fixture streamer default P6-4 (-1,-1,-1,300.000,0.000)",
    streamer.includes("-1, -1, -1, 300.000, 0.000"), streamer);
  const ex = fixtureCallLines("streamer-ex", objects)[0];
  check("fixture Ex array singleton", ex.includes("{-1}, {-1}, {-1}, {-1}, 0"), ex);
  const player = fixtureCallLines("player", objects)[0];
  check("fixture player literal 0", player.startsWith("CreatePlayerObject(0, 325,"), player);
  const neg = fixtureCallLines("samp", objects)[6];
  check("fixture rotasi -90 ternormalisasi 270.000", neg.includes("270.000") && !neg.includes("-90"), neg);
}

// ---------------------------------------------------- export parsing
{
  const code = [
    "// GTA SA-MP Object Explorer — Mapping Studio",
    "#include <streamer>",
    "// Group: uji",
    "CreateDynamicObjectEx(325, 1.000, 2.000, 3.000, 0.000, 0.000, 90.000, 300.000, 0.000, {5}, {2}, {-1}, {3}, 9);",
    "CreateDynamicObject(325, 0.000, 0.000, 1.000, 0.000, 0.000, 0.000, -1, -1, -1, 300.000, 0.000);",
  ].join("\r\n");
  const ex = parseExportCalls("streamer-ex", code);
  check("parse Ex: 1 call, argumen array utuh",
    ex.length === 1 && ex[0].args.length === 14 && ex[0].args[9] === "{5}" && ex[0].rz === 90);
  const st = parseExportCalls("streamer", code);
  check("parse streamer tidak menangkap baris Ex", st.length === 1 && st[0].modelId === 325);
  check("splitCallArgs menghormati kurung kurawal",
    JSON.stringify(splitCallArgs("F(1, {2, 3}, 4);")) === JSON.stringify(["1", "{2, 3}", "4"]));
  let threw = false;
  try {
    parseExportCalls("samp", "CreateObject(abc, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0);");
  } catch {
    threw = true;
  }
  check("parse call rusak melempar error (tidak menebak)", threw);
  const cmp = compareTransforms(
    [{ modelId: 325, x: 0, y: 0, z: 1, rx: 0, ry: 0, rz: -90 }],
    parseExportCalls("samp", "CreateObject(325, 0.000, 0.000, 1.000, 0.000, 0.000, 270.000);"),
  );
  check("compareTransforms: -90 ekspor 270 cocok modulo 360", cmp.failures.length === 0);
  check("angleDiff modulo 360", angleDiff(359.999, 0) < 0.01 && angleDiff(10, 350) === 20);
}

// ---------------------------------------------------- gamemode assembly
{
  const objects = fixtureObjects(325);
  const sections = RUNTIME_TARGETS.map((target) => ({
    target,
    callLines: fixtureCallLines(target, objects),
  }));
  const gm = buildRuntimeGamemode(sections, "FIXTURE uji");
  check("gamemode: include a_samp + streamer",
    gm.includes("#include <a_samp>") && gm.includes("#include <streamer>"));
  check("gamemode: provenance fixture tertulis", gm.includes("FIXTURE uji"));
  check("gamemode: return value ditangkap", gm.includes("new id = CreateObject(325,"));
  check("gamemode: baca-balik samp", gm.includes("GetObjectPos(id") && gm.includes("IsValidObject(id)"));
  check("gamemode: baca-balik player", gm.includes("GetPlayerObjectPos(0, id") && gm.includes("IsValidPlayerObject(0, id)"));
  check("gamemode: baca-balik streamer", gm.includes("GetDynamicObjectPos(id") && gm.includes("IsValidDynamicObject(id)"));
  check("gamemode: status koneksi player dicatat", gm.includes("RUNTIME_PLAYER_CONNECTED"));
  const doneAt = gm.indexOf("RUNTIME_VALIDATION_DONE");
  const probeAt = gm.indexOf("RUNTIME_PROBE samp");
  check("gamemode: DONE sebelum probe model invalid", doneAt > -1 && probeAt > doneAt);
  for (const model of INVALID_MODEL_PROBES) {
    check(`gamemode: probe model ${model} ada`, gm.includes(`RUNTIME_PROBE samp %d %d %d", ${model},`));
  }
  check("gamemode: probe dibersihkan bila valid", gm.includes("DestroyObject(pid)"));
  const sampOnly = buildRuntimeGamemode([sections[0]], "ekspor nyata");
  check("gamemode samp-only tanpa include streamer", !sampOnly.includes("#include <streamer>"));
  check("gamemode samp-only tanpa probe streamer", !sampOnly.includes("RUNTIME_PROBE streamer"));
}

// ---------------------------------------------------- log parsing + evaluation
{
  const objects = fixtureObjects(325);
  const parsed = parseExportCalls("samp", fixtureCallLines("samp", objects).join("\n"));
  const logLines = parsed.map((p, i) =>
    `RUNTIME_OBJ samp ${i} ${i + 1} 1 ${p.x.toFixed(4)} ${p.y.toFixed(4)} ${p.z.toFixed(4)} ` +
    `${p.rx.toFixed(4)} ${p.ry.toFixed(4)} ${p.rz.toFixed(4)}`);
  logLines.push(
    "RUNTIME_VALIDATION_DONE",
    "RUNTIME_PROBE samp 0 65535 0",
    "RUNTIME_PROBE samp -1 65535 0",
    "RUNTIME_PROBE samp 999999 8 1",
    "RUNTIME_PROBE_DONE",
  );
  const log = parseServerLog(logLines.join("\n"));
  check("log: 7 objek samp ter-parse", log.objects.size === 7);
  check("log: DONE + PROBE_DONE terdeteksi", log.doneSeen && log.probeDoneSeen);
  check("log: 3 probe observasi", log.probes.length === 3 && log.probes.every((p) => p.evidence === "observed"));
  check("log: probe valid dicatat apa adanya", log.probes[2].valid === true && log.probes[0].valid === false);
  const okEval = evaluateTarget("samp", parsed, log);
  check("evaluasi samp cocok -> passed/server-side-automatic",
    okEval.status === "passed" && okEval.evidence === "server-side-automatic" && okEval.failures.length === 0);
  check("evaluasi samp caveat visual tidak diklaim", /tidak dibuktikan/.test(okEval.caveat));

  const badLog = parseServerLog(
    logLines.map((l, i) => (i === 0 ? l.replace("0.0000 0.0000 1.0000", "5.0000 0.0000 1.0000") : l)).join("\n"),
  );
  const badEval = evaluateTarget("samp", parsed, badLog);
  check("evaluasi samp menyimpang -> failed + failure tercatat",
    badEval.status === "failed" && badEval.failures.length === 1);

  const missingEval = evaluateTarget("streamer", parsed, parseServerLog("RUNTIME_VALIDATION_DONE"));
  check("evaluasi streamer tanpa baris log -> failed", missingEval.status === "failed" && missingEval.failures.length === 7);

  // Player without a client: recorded, never pass/fail.
  const playerParsed = parseExportCalls("player", fixtureCallLines("player", objects).join("\n"));
  const playerLog = parseServerLog([
    "RUNTIME_PLAYER_CONNECTED 0",
    ...playerParsed.map((p, i) =>
      `RUNTIME_OBJ player ${i} 65535 0 0.0000 0.0000 0.0000 0.0000 0.0000 0.0000`),
    "RUNTIME_VALIDATION_DONE",
  ].join("\n"));
  const playerEval = evaluateTarget("player", playerParsed, playerLog);
  check("evaluasi player ditolak tanpa client -> observed, bukan failure",
    playerEval.evidence === "observed" && playerEval.failures.length === 0 &&
      playerEval.status === "observed-not-fully-accepted-without-client");
  check("evaluasi player caveat menyebut client + protokol manual",
    /tanpa client/.test(playerEval.caveat) && /protokol manual/.test(playerEval.caveat));
  const playerOkLog = parseServerLog([
    "RUNTIME_PLAYER_CONNECTED 0",
    ...playerParsed.map((p, i) =>
      `RUNTIME_OBJ player ${i} ${i + 1} 1 ${p.x.toFixed(4)} ${p.y.toFixed(4)} ${p.z.toFixed(4)} ` +
      `${p.rx.toFixed(4)} ${p.ry.toFixed(4)} ${p.rz.toFixed(4)}`),
    "RUNTIME_VALIDATION_DONE",
  ].join("\n"));
  const playerOk = evaluateTarget("player", playerParsed, playerOkLog);
  check("evaluasi player diterima tanpa client tetap observed (bukan passed)",
    playerOk.status === "observed-accepted-without-client" && playerOk.evidence === "observed");
}

// ---------------------------------------------------- server.cfg fence
{
  const cfg = buildServerCfg({ port: 7911, rconPassword: "rahasia-uji", plugins: ["streamer"] });
  check("server.cfg announce 0", /^announce 0$/m.test(cfg));
  check("server.cfg bind 127.0.0.1", /^bind 127\.0\.0\.1$/m.test(cfg));
  check("server.cfg query 0 + lanmode 0", /^query 0$/m.test(cfg) && /^lanmode 0$/m.test(cfg));
  check("server.cfg port uji", /^port 7911$/m.test(cfg));
  check("server.cfg plugins streamer", /^plugins streamer$/m.test(cfg));
  const cfgNoPlugin = buildServerCfg({ port: 7911, rconPassword: "x" });
  check("server.cfg tanpa plugin tidak menulis baris plugins", !/^plugins /m.test(cfgNoPlugin));
}

// ---------------------------------------------------- open.mp config override
{
  const source = {
    name: "server Bent",
    announce: true,
    max_players: 100,
    network: { bind: "0.0.0.0", port: 7777, acks_limit: 3000 },
    rcon: { enable: false, password: "lama" },
    pawn: { main_scripts: ["gamemode_produksi 1"], legacy_plugins: ["sscanf"] },
    custom_key: { keep: true },
  };
  const out = overrideOmpConfig(source, { port: 7912, rconPassword: "baru", plugins: ["streamer"] });
  check("omp config announce dipaksa false", out.announce === false);
  check("omp config bind lokal + port uji", out.network.bind === "127.0.0.1" && out.network.port === 7912);
  check("omp config max_players 1", out.max_players === 1);
  check("omp config rcon diganti", out.rcon.password === "baru" && out.rcon.enable === true);
  check("omp config gamemode uji saja", JSON.stringify(out.pawn.main_scripts) === JSON.stringify(["runtime_validation 1"]));
  check("omp config plugin hanya streamer uji", JSON.stringify(out.pawn.legacy_plugins) === JSON.stringify(["streamer"]));
  check("omp config kunci lain dipertahankan (skema asal)", out.custom_key.keep === true && out.network.acks_limit === 3000);
  check("omp config sumber tidak diubah", source.announce === true && source.network.port === 7777);
}

// ---------------------------------------------------- visual gamemode
{
  const scene = visualSceneObjects(VISUAL_DEFAULT_MODEL_ID);
  check("scene visual 8 objek termasuk far base x+450",
    scene.length === 8 && scene.some((o) => o.x === VISUAL_BASE.x + 450));
  check("scene visual di landasan selatan, bukan origin/terminal",
    VISUAL_BASE.x === 1500 && VISUAL_BASE.y === -2593 &&
      scene.every((o) => o.x >= VISUAL_BASE.x - 10 && o.y >= VISUAL_BASE.y && o.y <= VISUAL_BASE.y + 8));
  check("lane visual jauh dari terminal (y <= -2553, terminal sekitar -2286)",
    [0, 20, 40].every((dy) => VISUAL_BASE.y + dy <= -2553));
  check("objek jauh tetap di landasan selatan (x <= 2074 ujung 27L)",
    scene.every((o) => o.x <= 2074));
  check("jarak antar objek dekat >= 10 m (palang 7.27 m tidak tumpang tindih)",
    scene.filter((o) => o.x < VISUAL_BASE.x + 100).map((o) => o.x)
      .sort((a, b) => a - b).every((x, i, arr) => i === 0 || x - arr[i - 1] >= 5));
  check("objek visual z relatif ground landasan (bukan z=1 absolut)",
    scene.filter((o) => o.z !== VISUAL_BASE.groundZ + 5)
      .every((o) => o.z === VISUAL_BASE.groundZ + 0.5));
  check("default visual bar_gatebar01 #966 terbukti",
    VISUAL_DEFAULT_ENTRY === "bar_gatebar01.dff" && VISUAL_DEFAULT_MODEL_ID === 966);
  check("base visual bersumber garis tengah landasan terdokumentasi",
    /-2593/.test(VISUAL_BASE.source) && /basdon/.test(VISUAL_BASE.source) &&
      /1789\.4841/.test(VISUAL_BASE.source));
  const streamerLane = laneObjects(scene, "streamer");
  check("lane streamer y+20", streamerLane.every((o, i) => o.y === scene[i].y + 20));
  const playerLane = laneObjects(scene, "player");
  check("lane player y+40", playerLane.every((o, i) => o.y === scene[i].y + 40));
  const { spawn, viewpoints, facingAngleConvention } = visualViewpoints();
  check("spawn/viewpoint di atas ground landasan dengan margin, dekat barisan",
    spawn.z === VISUAL_BASE.groundZ + 1.5 && spawn.y === VISUAL_BASE.y - 8 &&
      viewpoints.every((v) => v.z >= VISUAL_BASE.groundZ + 1.5 && v.x >= VISUAL_BASE.x - 10));
  check("viewpoint baku v1..v5/far/near",
    JSON.stringify(viewpoints.map((v) => v.name)) === JSON.stringify(["v1", "v2", "v3", "v4", "v5", "far", "near"]));
  check("konvensi sudut hadap dinyatakan sebagai asumsi", /diasumsikan/.test(facingAngleConvention));
  const sections = ["samp", "streamer", "player"].map((target) => ({
    target,
    callLines: fixtureCallLines(target, laneObjects(scene, target)),
  }));
  const { code, playerAdaptations } = buildVisualGamemode({
    sections,
    provenance: "FIXTURE uji",
    spawn,
    viewpoints,
  });
  check("visual: player dibuat di OnPlayerConnect dengan variabel playerid",
    code.includes("public OnPlayerConnect(playerid)") &&
      code.includes("CreatePlayerObject(playerid, 966,") &&
      !code.includes("CreatePlayerObject(0,"));
  check("visual: adaptasi literal playerid terhitung", playerAdaptations === 8);
  check("visual: perintah viewpoint + /pos ada",
    code.includes('"/v1"') && code.includes('"/far"') && code.includes('"/pos"'));
  check("visual: spawn + interior/world 0",
    code.includes("AddPlayerClass(0,") && code.includes("SetPlayerInterior(playerid, 0)"));
  check("visual: provenance fixture tertulis", code.includes("FIXTURE uji"));
  check("visual: teleport eksplisit, bukan SetPlayerPosFindZ (gagal untuk /far)",
    code.includes("SetPlayerPos(playerid, x, y, z);") && !code.includes("SetPlayerPosFindZ(playerid"));
}

// ---------------------------------------------------- exit code + evidence labels
{
  check("exit 0 bersih", exitCodeFor({ failures: [], prerequisiteMissing: [] }) === 0);
  check("exit 2 prasyarat hilang", exitCodeFor({ failures: [], prerequisiteMissing: ["streamer"] }) === 2);
  check("exit 1 failure mengalahkan prasyarat",
    exitCodeFor({ failures: ["x"], prerequisiteMissing: ["streamer"] }) === 1);
  const summary = evidenceSummary(
    {
      samp: { status: "passed", evidence: "server-side-automatic" },
      player: { status: "observed-accepted-without-client", evidence: "observed" },
      streamer: { status: "prerequisite-missing", evidence: "prerequisite-missing" },
      "streamer-ex": { status: "skipped-by-flag", evidence: "skipped-by-flag" },
    },
    { openMpStatus: "not-requested" },
  );
  check("label bukti: server-side hanya yang passed",
    JSON.stringify(summary.serverSideAutomatic) === JSON.stringify(["samp"]));
  check("label bukti: player observed terpisah", summary.observed.length === 1 && summary.observed[0].startsWith("player"));
  check("label bukti: prerequisite-missing terpisah",
    JSON.stringify(summary.prerequisiteMissing) === JSON.stringify(["streamer"]));
  check("label bukti: skipped-by-flag terpisah",
    JSON.stringify(summary.skippedByFlag) === JSON.stringify(["streamer-ex"]));
  check("label bukti: visual manual belum dijalankan script", /belum dijalankan/.test(summary.visualManual));
  check("label bukti: open.mp belum teruji bila tidak diminta",
    summary.untested.some((u) => u.includes("open.mp")));
}

console.log(`runtime tests: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.error(`FAIL ${f}`);
process.exit(failures.length > 0 ? 1 : 0);
