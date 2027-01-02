// Model Custom + editor collision: logika murni src/studio/custom-models.ts
// (normalisasi kontrak backend snake/camel, payload -> GLB sintetis,
// edit collision + undo + compact). Render WebView2 nyata dan backend
// Tauri tidak dibuktikan di sini.
//
// Usage: node scripts/test-custom-models.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-custom-models-test-"));
const outfile = join(tmp, "custom-models.mjs");
buildSync({
  entryPoints: [resolve(__dirname, "../src/studio/custom-models.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile,
  logLevel: "silent",
});
const cm = await import(pathToFileURL(outfile).href);

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log(`FAIL ${name} ${detail}`);
  }
}

// --- normalisasi scan snake_case (kontrak) dan camelCase (serde repo)
const scanSnake = cm.normalizeScan({
  folder: "D:\\models",
  models: [
    {
      new_id: -2010,
      name: "bengkel",
      dff_file: "bengkel.dff",
      txd_file: "bengkel.txd",
      geometry_count: 3,
      vertex_count: 100,
      triangle_count: 50,
      collision_source: "embedded",
      collision_faces: 42,
    },
    { new_id: null, name: "tanpa_id", dff_file: "x.dff" },
  ],
  diagnostics: ["peringatan contoh", { level: "warn", message: "kedua" }],
});
check("scan snake newId", scanSnake.models[0].newId === -2010);
check("scan snake collision", scanSnake.models[0].collisionFaces === 42 && scanSnake.models[0].collisionSource === "embedded");
check("scan newId null tetap null", scanSnake.models[1].newId === null);
check("diagnostik objek jadi teks", scanSnake.diagnostics[1] === "[warn] kedua");
const scanCamel = cm.normalizeScan({
  folder: "F",
  models: [{ newId: -2001, name: "a", dffFile: "a.dff", triangleCount: 7, collisionFaces: 1 }],
  diagnostics: [],
});
check("scan camelCase", scanCamel.models[0].newId === -2001 && scanCamel.models[0].triangleCount === 7);

// --- payload flat vs nested
const flat = cm.normalizePayload({
  name: "m",
  positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
  normals: [],
  uvs: [0, 0, 1, 0, 0, 1],
  indices: [0, 1, 2],
  groups: [{ start: 0, count: 3, texture: "tex", color: [255, 0, 0, 255] }],
  textures: [{ name: "tex", data_url: "data:image/png;base64,iVBORw0KGgo=" }],
});
const nested = cm.normalizePayload({
  name: "m",
  positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
  indices: [0, 1, 2],
  groups: [],
  textures: [],
});
check("payload flat", flat.positions.length === 9 && flat.textures[0].dataUrl.startsWith("data:"));
check("payload nested diratakan", nested.positions.join(",") === "0,0,0,1,0,0,0,1,0");

// --- warna material berbagai bentuk
check("color array 0-255", cm.colorToRgba([255, 0, 0, 255]).join(",") === "1,0,0,1");
check("color array 0-1 alpha", cm.colorToRgba([0.5, 0.25, 1, 0.5])[3] === 0.5);
check("color 0xAARRGGBB", cm.colorToRgba(0x80ff0000)[3] === 128 / 255);
check("color string hex", cm.colorToRgba("#00ff00")[1] === 1);
check("color tidak dikenal putih", cm.colorToRgba(null).join(",") === "1,1,1,1");

// --- GLB sintetis: header, konversi sumbu, grup, tekstur
function parseGlb(buffer) {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
  const binStart = 20 + jsonLength;
  const binLength = view.getUint32(binStart, true);
  return { magic, version: view.getUint32(4, true), total: view.getUint32(8, true), json, binStart: binStart + 8, binLength };
}
const glb = cm.buildCustomGlb(flat);
const parsed = parseGlb(glb);
check("GLB magic+versi", parsed.magic === "glTF" && parsed.version === 2);
check("GLB total = byteLength", parsed.total === glb.byteLength);
check("GLB satu mesh satu primitif", parsed.json.meshes.length === 1 && parsed.json.meshes[0].primitives.length === 1);
check("GLB material bertekstur MASK", parsed.json.materials[0].alphaMode === "MASK" && parsed.json.materials[0].pbrMetallicRoughness.baseColorTexture.index === 0);
check("GLB warna merah", parsed.json.materials[0].pbrMetallicRoughness.baseColorFactor.join(",") === "1,0,0,1");
check("GLB sampler repeat", parsed.json.samplers[0].wrapS === 10497 && parsed.json.samplers[0].wrapT === 10497);
check("GLB buffers mencakup BIN", parsed.json.buffers[0].byteLength === parsed.binLength);
// Posisi vertex 2 GTA (0,1,0) -> Three (0,0,-1); UV v dibalik.
const posView = parsed.json.bufferViews[parsed.json.accessors[0].bufferView];
const pos = new Float32Array(glb, parsed.binStart + posView.byteOffset, 9);
check("konversi sumbu (x,z,-y)", pos[6] === 0 && pos[7] === 0 && pos[8] === -1, `dapat ${pos[6]},${pos[7]},${pos[8]}`);
const uvAcc = parsed.json.meshes[0].primitives[0].attributes.TEXCOORD_0;
const uvView = parsed.json.bufferViews[parsed.json.accessors[uvAcc].bufferView];
const uv = new Float32Array(glb, parsed.binStart + uvView.byteOffset, 6);
check("UV v dibalik", uv[1] === 1 && uv[5] === 0);
// Normal dihitung bila payload tanpa normal: segitiga GTA XY -> normal +Z GTA -> +Y Three.
const normAcc = parsed.json.meshes[0].primitives[0].attributes.NORMAL;
const normView = parsed.json.bufferViews[parsed.json.accessors[normAcc].bufferView];
const nor = new Float32Array(glb, parsed.binStart + normView.byteOffset, 9);
check("normal hasil hitung +Y", Math.abs(nor[1] - 1) < 1e-6, `dapat ${nor[0]},${nor[1]},${nor[2]}`);
// Payload kosong harus error jujur, bukan model karangan.
let threw = false;
try {
  cm.buildCustomGlb(cm.normalizePayload({ name: "kosong", positions: [], indices: [] }));
} catch {
  threw = true;
}
check("payload kosong error", threw);
// Grup di luar rentang di-clamp, bukan crash.
const clamped = cm.buildCustomGlb(cm.normalizePayload({
  name: "m",
  positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
  indices: [0, 1, 2],
  groups: [{ start: 0, count: 999, texture: null, color: null }],
  textures: [],
}));
check("grup count di-clamp", parseGlb(clamped).json.accessors.at(-1).count === 3);

// --- collision: load, hapus, tambah lantai/dinding, undo, compact
const state = new cm.CollisionEditState();
state.load(cm.normalizeCollision({
  name: "bengkel",
  source: "embedded",
  vertices: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]],
  faces: [[0, 1, 2], [0, 2, 3], [0, 1, 99]],
}));
check("face indeks invalid dibuang", state.faces.length === 2);
check("bounds center", cm.collisionBounds(state.vertices).center.join(",") === "1,1,0");
state.selectedFace = 0;
check("hapus segitiga terpilih", state.deleteSelectedFace() && state.faces.length === 1 && state.dirty);
check("undo mengembalikan", state.undo() && state.faces.length === 2);
state.addFloorQuad(10, 20, 3, 4, 6);
check("lantai +2 face +4 vertex", state.faces.length === 4 && state.vertices.length === 8);
check("lantai z rata", state.vertices.slice(4).every((v) => v[2] === 3));
check("lantai rentang x/y", state.vertices[4].join(",") === "8,17,3" && state.vertices[6].join(",") === "12,23,3");
state.addWallQuad(0, 5, 1, 8, 3, "x");
check("dinding X vertikal", state.vertices[8].join(",") === "-4,5,1" && state.vertices[10].join(",") === "4,5,4");
state.addWallQuad(7, 0, 0, 2, 2, "y");
check("dinding Y vertikal", state.vertices[12].join(",") === "7,-1,0" && state.vertices[14].join(",") === "7,1,2");
check("undo dinding", state.undo() && state.faces.length === 6);
const compact = cm.compactCollision(
  [[0, 0, 0], [9, 9, 9], [1, 0, 0], [0, 1, 0]],
  [[0, 2, 3]],
);
check("compact buang orphan + remap", compact.vertices.length === 3 && compact.faces[0].join(",") === "0,1,2");
const save = cm.normalizeSaveResult({ saved_path: "D:\\m\\a.col", backup_path: "D:\\m\\a.col.bak", faces: 12 });
check("save result snake", save.savedPath.endsWith("a.col") && save.backupPath.endsWith(".bak") && save.faces === 12);

console.log(`custom-models: ${passed} lulus, ${failed} gagal`);
if (failed > 0) process.exit(1);
