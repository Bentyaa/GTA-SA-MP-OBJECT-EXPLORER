// P7-6 regression tests: canonical SERVER_SAMP_CEF guard (lib-guard.mjs),
// own-temp-dir handling, known-corrupt identity (lib-known-corrupt.mjs),
// and negative spawn tests proving every path-accepting script refuses a
// production path with exit 2 before anything runs.
//
// Headless: no CDP, no server, no compiler is started. The spawn cases
// all point at production (refused first) or at a nonexistent safe dir
// (prerequisite exit 2, no report), so nothing is validated or written.
//
// Usage: node scripts/test-guard.mjs

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ForbiddenPathError,
  assertNoForbiddenPaths,
  canonicalGuardPath,
  firstForbiddenPath,
  forbiddenPathError,
  makeOwnTempDir,
  removeOwnTempDir,
} from "./lib-guard.mjs";
import { classifyCollEntry, knownCorruptProblems } from "./lib-known-corrupt.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
}
const refused = (path) => forbiddenPathError("--x", path) !== null;
const allowed = (path) => forbiddenPathError("--x", path) === null;

// ------------------------------------------------------- canonical guard
{
  check("produksi persis ditolak", refused("D:\\SERVER_SAMP_CEF\\server"));
  check("huruf kecil ditolak", refused("d:\\server_samp_cef"));
  check("separator campuran ditolak", refused("D:/Projects\\SERVER_SAMP_CEF/pawno"));
  check("segmen relatif ditolak", refused("SERVER_SAMP_CEF\\pawno\\pawncc.exe"));
  check(".. masuk produksi ditolak", refused("D:\\Projects\\..\\SERVER_SAMP_CEF\\x"));
  check(".. keluar produksi diterima", allowed("D:\\SERVER_SAMP_CEF\\..\\Projects\\GM_MAPPING"));
  check("titik akhir segmen (Windows) ditolak", refused("D:\\SERVER_SAMP_CEF.\\server"));
  check("spasi akhir segmen (Windows) ditolak", refused("D:\\SERVER_SAMP_CEF \\server"));
  check("extended-length prefix ditolak", refused("\\\\?\\D:\\SERVER_SAMP_CEF\\server"));
  check("UNC share produksi ditolak", refused("\\\\host\\SERVER_SAMP_CEF\\server"));
  check("drive-relative ditolak", refused("D:SERVER_SAMP_CEF\\server"));
  check("path belum ada tetap ditolak leksikal", refused("D:\\SERVER_SAMP_CEF\\belum\\ada\\x.exe"));
  check("substring nama lain diterima (suffix)", allowed("D:\\SERVER_SAMP_CEF_BACKUP\\server"));
  check("substring nama lain diterima (prefix)", allowed("D:\\MY_SERVER_SAMP_CEF\\server"));
  check("nama mirip diterima", allowed("D:\\SERVER_SAMP_CEFX\\server"));
  check("path aman Bent diterima (server)", allowed("D:\\Projects\\GM_MAPPING"));
  check("path aman Bent diterima (GTA)", allowed("D:\\GTA\\GTA SAMP ORI\\data\\gta.dat"));
  check("path kosong diterima", allowed(""));
  check("path null diterima", forbiddenPathError("--x", null) === null);
  check("path undefined diterima", forbiddenPathError("--x", undefined) === null);

  const msg = forbiddenPathError("--pawncc", "d:\\projects\\..\\server_samp_cef\\pawno\\pawncc.exe");
  check("pesan menyebut path kanonik",
    msg !== null && msg.includes("D:/server_samp_cef/pawno/pawncc.exe"), String(msg));
  check("kanonikalisasi .. + separator",
    canonicalGuardPath("D:\\a\\.\\b\\..\\c").canonical === "D:/a/c");

  const first = firstForbiddenPath({
    "--server-dir": "D:\\Projects\\GM_MAPPING",
    "--omp-dir": "E:\\SERVER_SAMP_CEF\\omp",
  });
  check("firstForbiddenPath menyebut flag pelanggar",
    first !== null && first.includes("--omp-dir"), String(first));
  let thrown = null;
  try {
    assertNoForbiddenPaths({ "--gta-dir": "D:\\SERVER_SAMP_CEF" });
  } catch (error) {
    thrown = error;
  }
  check("assert melempar ForbiddenPathError exitCode 2",
    thrown instanceof ForbiddenPathError && thrown.exitCode === 2);
}

// ------------------------------------------------------------- symlink
{
  const base = mkdtempSync(join(tmpdir(), "gtoe-guard-test-"));
  try {
    const prod = join(base, "SERVER_SAMP_CEF");
    const safe = join(base, "safe");
    mkdirSync(prod);
    mkdirSync(safe);
    writeFileSync(join(prod, "pawncc.exe"), "x");
    let linked = true;
    try {
      symlinkSync(prod, join(base, "link-prod"), "junction");
      symlinkSync(safe, join(base, "link-safe"), "junction");
    } catch {
      linked = false;
    }
    if (!linked) {
      console.log("catatan: symlink/junction tidak bisa dibuat di platform ini; cek link dilewati");
    } else {
      check("symlink ke produksi ditolak", refused(join(base, "link-prod", "pawncc.exe")));
      check("symlink ke produksi + ekor belum ada ditolak",
        refused(join(base, "link-prod", "belum", "ada.exe")));
      const linkMsg = forbiddenPathError("--pawncc", join(base, "link-prod", "pawncc.exe"));
      check("pesan symlink menyebut realpath kanonik",
        linkMsg !== null && linkMsg.includes("SERVER_SAMP_CEF"), String(linkMsg));
      check("symlink ke folder aman diterima", allowed(join(base, "link-safe", "x.exe")));
      check("symlink produksi lalu .. keluar diterima",
        allowed(join(base, "link-prod", "..", "safe")));
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

// ----------------------------------------------------------------- temp
{
  const a = makeOwnTempDir("gtoe-runtime-");
  const b = makeOwnTempDir("gtoe-runtime-");
  check("temp acak unik", a !== b, `${a} vs ${b}`);
  check("temp di parent tmpdir + prefix",
    dirname(a) === resolve(tmpdir()) && a.includes("gtoe-runtime-"));
  check("temp bukan nama tetap pid", !a.endsWith(`-${process.pid}`));
  writeFileSync(join(a, "isi.txt"), "x");
  check("hapus temp sendiri berhasil", removeOwnTempDir(a) === true && !existsSync(a));
  check("temp lain tidak ikut terhapus", existsSync(b));

  const foreign = mkdtempSync(join(tmpdir(), "gtoe-runtime-"));
  let foreignThrew = false;
  try {
    removeOwnTempDir(foreign);
  } catch {
    foreignThrew = true;
  }
  check("hapus rekursif dir asing berprefix sama ditolak",
    foreignThrew && existsSync(foreign));
  rmSync(foreign, { recursive: true, force: true });
  removeOwnTempDir(b);

  for (const script of ["validate-runtime.mjs", "validate-material.mjs"]) {
    const source = readFileSync(join(REPO_ROOT, "scripts", script), "utf8");
    check(`${script}: tidak ada temp bernama tetap pid`,
      !/gtoe-(runtime|material)[^`]*process\.pid/.test(source));
    check(`${script}: temp via makeOwnTempDir/removeOwnTempDir`,
      source.includes("makeOwnTempDir(") && source.includes("removeOwnTempDir("));
  }
}

// --------------------------------------------------------- known-corrupt
{
  const row = (source, name, problems, tilingOk = false) =>
    ({ source, name, problems, tilingOk });
  check("known-corrupt sumber persis",
    classifyCollEntry(row("models/coll/peds.col", "cop", ["array box COLL melewati"]))
      .classification === "known-corrupt");
  check("salinan nama lain bukan known-corrupt",
    classifyCollEntry(row("models/coll/peds-copy.col", "cop", ["array box COLL melewati"]))
      .classification === "malformed");
  check("salinan di IMG bukan known-corrupt",
    classifyCollEntry(row("models\\gta3.img:peds.col", "cop", ["array box COLL melewati"]))
      .classification === "malformed");
  check("entry sehat tetap ok",
    classifyCollEntry(row("models/coll/peds.col", "cop", [], true)).classification === "ok");

  const goodEntries = ["cop", "playert", "mwat", "male01", "fatmale02x", "b_wom1"]
    .map((name) => ({ source: "models/coll/peds.col", name, classification: "known-corrupt" }));
  const goodFiles = [{ file: "models/coll/peds.col", fileBytes: 21477, entries: 30 }];
  check("identitas terbukti bersih",
    knownCorruptProblems({ fileReports: goodFiles, collEntries: goodEntries }).length === 0);
  check("duplikat known-corrupt gagal",
    knownCorruptProblems({
      fileReports: goodFiles,
      collEntries: [...goodEntries, { ...goodEntries[0] }],
    }).length > 0);
  check("entry ekstra berprefix sama gagal",
    knownCorruptProblems({
      fileReports: goodFiles,
      collEntries: [...goodEntries,
        { source: "models/coll/peds.col", name: "male01extra", classification: "known-corrupt" }],
    }).length > 0);
  check("peds.col hilang gagal",
    knownCorruptProblems({ fileReports: [], collEntries: goodEntries }).length > 0);
  check("ukuran peds.col beda gagal",
    knownCorruptProblems({
      fileReports: [{ file: "models/coll/peds.col", fileBytes: 123, entries: 30 }],
      collEntries: goodEntries,
    }).length > 0);
  check("dua file peds.col gagal",
    knownCorruptProblems({
      fileReports: [...goodFiles, { file: "models/coll/PEDS.COL", fileBytes: 21477, entries: 30 }],
      collEntries: goodEntries,
    }).length > 0);
}

// ------------------------------------------------- spawn negatif semua script
{
  const PROD = "D:\\SERVER_SAMP_CEF\\x";
  const cases = [
    ["validate-pawn-compile.mjs", ["--pawncc", PROD]],
    ["validate-pawn-compile.mjs", ["--include", PROD]],
    ["validate-pawn-compile.mjs", ["--qawno", PROD]],
    ["validate-pawn-compile.mjs", ["--qawno-include", PROD]],
    ["validate-runtime.mjs", ["--server-dir", PROD]],
    ["validate-runtime.mjs", ["--streamer-plugin", PROD]],
    ["validate-runtime.mjs", ["--streamer-include", PROD]],
    ["validate-runtime.mjs", ["--omp-dir", PROD]],
    ["validate-material.mjs", ["--server-dir", PROD]],
    ["validate-material.mjs", ["--pawncc", PROD]],
    ["validate-material.mjs", ["--include", PROD]],
    ["validate-p7-1.mjs", ["--gta-root", PROD]],
    ["validate-cancel-safety.mjs", ["--img", PROD]],
    ["validate-cancel-safety.mjs", ["--ide-file", PROD]],
    ["ide-coverage-report.mjs", ["--gta-dat", PROD]],
    ["img-discovery-report.mjs", ["--gta-dat", PROD]],
    ["col-index-report.mjs", ["--gta-dat", PROD]],
    ["resolver-report.mjs", ["--gta-dat", PROD]],
    ["validate-coll-col4.mjs", ["--gta-dir", PROD]],
    ["validate-col.mjs", ["--research", PROD]],
    ["col-research.mjs", [], { OBJECT_EXPLORER_DB: PROD }],
    ["validate-viewer.mjs", [], { GTA_IMG: PROD }],
    ["validate-viewer.mjs", [], { GTA_IDE: PROD }],
  ];
  const cleanEnv = { ...process.env };
  for (const key of ["PAWNCC", "QAWNO", "SAMP_SERVER_DIR", "OMP_SERVER_DIR", "GTA_DAT",
    "GTA_DIR", "GTA_ROOT", "GTA_IMG", "GTA_IDE", "OBJECT_EXPLORER_DB"]) {
    delete cleanEnv[key];
  }
  for (const [script, args, env] of cases) {
    const run = spawnSync(process.execPath, [join(REPO_ROOT, "scripts", script), ...args], {
      cwd: REPO_ROOT,
      env: { ...cleanEnv, ...env },
      encoding: "utf8",
      timeout: 30000,
    });
    const label = `${script} ${args[0] ?? Object.keys(env ?? {})[0]}`;
    check(`spawn ${label}: exit 2`, run.status === 2,
      `status=${run.status} stderr=${(run.stderr ?? "").slice(0, 200)}`);
    check(`spawn ${label}: pesan guard kanonik`,
      (run.stderr ?? "").includes("SERVER_SAMP_CEF") &&
        (run.stderr ?? "").includes("D:/SERVER_SAMP_CEF/x"),
      (run.stderr ?? "").slice(0, 200));
  }

  // Nama substring bukan produksi: guard tidak menolak (prasyarat lain).
  const backup = spawnSync(
    process.execPath,
    [join(REPO_ROOT, "scripts", "validate-coll-col4.mjs"),
      "--gta-dir", "D:\\SERVER_SAMP_CEF_BACKUP\\gta"],
    { cwd: REPO_ROOT, env: cleanEnv, encoding: "utf8", timeout: 30000 },
  );
  check("spawn substring SERVER_SAMP_CEF_BACKUP tidak ditolak guard",
    backup.status === 2 && !(backup.stderr ?? "").includes("menunjuk SERVER_SAMP_CEF"),
    `status=${backup.status} stderr=${(backup.stderr ?? "").slice(0, 200)}`);
}

console.log(`guard tests: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.error(`FAIL ${f}`);
process.exit(failures.length > 0 ? 1 : 0);
