// Unit tests P10-13: folder ekspor pilihan (src/lib/export-folder.ts)
// + bukti byte-identik ekspor Pawn.
//
// Byte-identik: hash SHA-256 di bawah diambil dari working tree
// SEBELUM perubahan Stage 9 apa pun (audit awal stage, pawn.ts tidak
// disentuh stage ini) untuk scene tetap yang sama. Test ini
// membangkitkan ekspor yang sama sesudah perubahan dan menuntut hash
// persis sama untuk tiga target — termasuk target player yang tetap
// menulis playerid literal 7 (keputusan terkunci).
//
// Usage: node scripts/test-export-folder.mjs

import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const bundle = (entry) =>
  buildSync({
    entryPoints: [resolve(__dirname, entry)],
    bundle: true,
    write: false,
    format: "esm",
    target: "es2022",
  }).outputFiles[0].text;
const load = async (entry) =>
  import(
    `data:text/javascript;base64,${Buffer.from(bundle(entry)).toString("base64")}`
  );

const folder = await load("../src/lib/export-folder.ts");
const pawn = await load("../src/studio/pawn.ts");
const { normalizeExportFolderInput, exportFolderInputProblem, isSameExportFolder } =
  folder;
const { exportPawn } = pawn;

let passed = 0;
const failures = [];
const check = (name, ok, detail = "") => {
  if (ok) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
};

// --- normalize
check("normalize trim", normalizeExportFolderInput("  D:\\Exports  ") === "D:\\Exports");
check("normalize quotes", normalizeExportFolderInput('"D:\\Exports"') === "D:\\Exports");
check("normalize single quotes", normalizeExportFolderInput("'D:\\Exports'") === "D:\\Exports");

// --- problem: diterima
for (const ok of ["D:\\Exports", "d:/exports/mapping", "\\\\server\\share\\exports", "/home/bent/exports", "D:\\Exports\\SERVER_SAMP_CEF-backup"]) {
  check(`accept ${ok}`, exportFolderInputProblem(ok) === null, exportFolderInputProblem(ok) ?? "");
}
// --- problem: ditolak
for (const bad of ["", "   ", "Exports", "relatif\\exports", "D:relatif", ".\\exports"]) {
  check(`reject relative '${bad}'`, exportFolderInputProblem(bad) !== null);
}
for (const bad of [
  "D:\\SERVER_SAMP_CEF\\exports",
  "d:\\server_samp_cef",
  "D:\\SERVER_SAMP_CEF.\\exports",
  "D:\\SERVER_SAMP_CEF \\exports",
  "\\\\srv\\SERVER_SAMP_CEF\\x",
  "/srv/SERVER_SAMP_CEF/x",
]) {
  const problem = exportFolderInputProblem(bad);
  check(`reject production ${bad}`, problem !== null && problem.includes("SERVER_SAMP_CEF"), problem ?? "null");
}
check("reject control", exportFolderInputProblem("D:\\Ex\u0007ports") !== null);

// --- same folder
check("same slash", isSameExportFolder("D:\\Exports", "D:/Exports"));
check("same trailing", isSameExportFolder("D:\\Exports\\", "D:\\Exports"));
check("same case", isSameExportFolder("d:\\exports", "D:\\EXPORTS"));
check("same quotes", isSameExportFolder('"D:\\Exports"', "D:\\Exports"));
check("diff folder", !isSameExportFolder("D:\\Exports", "D:\\Exports2"));
check("diff drive", !isSameExportFolder("C:\\Exports", "D:\\Exports"));

// --- byte-identik ekspor (golden pra-Stage-9)
const item = {
  instanceId: "a",
  instanceName: "Flower A",
  modelId: 325,
  modelName: "flowera",
  x: 1234.5,
  y: -678.25,
  z: 12.75,
  rx: 0,
  ry: 0,
  rz: 90,
  sx: 1,
  sy: 1,
  sz: 1,
  visible: true,
  groupName: "gate",
  entryName: "flowera.dff",
};
const golden = {
  streamer: "d63c4c5213b636678b20ef68a80396f537bb75247f22b7f697e11d012fb84425",
  player: "9347a61984892d963efe66d3f82c0e5d20e2f582311a9ae89125b7039fca24ab",
  samp: "3bda20c1aa2563084e841744d17ffd930f62629b3b8b7cd1e476f1eea51ca641",
};
for (const [target, hash] of Object.entries(golden)) {
  const result = exportPawn([item], {
    target,
    precision: 3,
    comments: true,
    groupComments: true,
    sceneName: "Golden",
    playerId: 7,
    removeBuildings: [{ modelId: 706, x: 12, y: 0, z: 1, radius: 2.5 }],
  });
  const actual = createHash("sha256").update(result.code).digest("hex");
  check(`byte-identik ${target}`, actual === hash, `${actual} != ${hash}`);
  if (target === "player") {
    check(
      "player literal tetap",
      result.code.includes("CreatePlayerObject(7, 325,"),
    );
  }
}

console.log(`export-folder tests: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`FAIL ${f}`);
process.exit(failures.length ? 1 : 0);
