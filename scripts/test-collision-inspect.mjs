// P11-4 collision inspect: measurement + element description (pure).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
const __dirname = dirname(fileURLToPath(import.meta.url));
const outfile = join(mkdtempSync(join(tmpdir(), "gtoe-col-")), "ci.mjs");
buildSync({ entryPoints: [resolve(__dirname, "../src/three/collision-inspect.ts")],
  bundle: true, format: "esm", platform: "browser", target: "es2022", outfile, logLevel: "silent" });
const ci = await import(pathToFileURL(outfile).href);
let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) passed++; else { failed++; console.log(`FAIL ${n} ${d}`); } };
const model = {
  magic: "COL2", name: "t", modelId: 1, flags: 0,
  bboxMin: [-4, -4, -4], bboxMax: [4, 4, 4], boundingSphere: [0, 0, 0, 7],
  bodySupported: true, bodyStatus: "ok", bodyBytes: 0,
  spheres: [{ center: [1, 2, 3], radius: 1.5, surface: [3, 0, 128, 0] }],
  boxes: [{ min: [-1, -2, -3], max: [1, 2, 3], surface: [4, 0, 0, 0] }],
  mesh: { positions: [0,0,0, 2,0,0, 0,2,0], indices: [0,1,2, 0,0,2],
    faceMaterials: [5, 6], faceLights: [7, 0], vertexCount: 3, faceCount: 2 },
  faceGroups: [{ min: [-1,-1,-1], max: [3,3,1], startFace: 0, endFace: 0 }],
  shadow: null, materialMin: 5, materialMax: 6, paddingBytes: 2, trailingBytes: 0, warnings: [],
};
const m = ci.measureCollision(model);
check("header size", JSON.stringify(m.headerSize) === "[8,8,8]");
check("mesh size", JSON.stringify(m.meshSize) === "[2,2,0]");
check("degenerate", m.degenerateFaces === 1);
check("uncovered", m.uncoveredFaces === 1);
check("counts", m.spheres === 1 && m.boxes === 1 && m.faces === 2 && m.faceGroups === 1);
const face = ci.describeCollisionElement(model, { kind: "face", index: 0 });
check("face title", face?.title.includes("#0"));
check("face area 2", face.rows.some(([k, v]) => k === "Luas" && v.startsWith("2")));
check("face group", face.rows.some(([k, v]) => k === "Face group" && v === "#0"));
const sph = ci.describeCollisionElement(model, { kind: "sphere", index: 0 });
check("sphere diameter", sph.rows.some(([k, v]) => k === "Diameter" && v === "3"));
const box = ci.describeCollisionElement(model, { kind: "box", index: 0 });
check("box size", box.rows.some(([k, v]) => k === "Ukuran" && v === "(2, 4, 6)"));
const grp = ci.describeCollisionElement(model, { kind: "faceGroup", index: 0 });
check("group range", grp.rows.some(([k, v]) => k === "Rentang face" && v.includes("1 face")));
check("oob null", ci.describeCollisionElement(model, { kind: "face", index: 99 }) === null);
check("col4 header null", ci.measureCollision({ ...model, magic: "COL4" }).headerSize === null);
console.log(`collision-inspect: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
