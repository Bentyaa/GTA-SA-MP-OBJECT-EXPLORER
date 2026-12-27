// Headless tests for the P7-4 material viewport preview:
//  * pure planning (src/studio/material-preview.ts): DFF slot mapping
//    bases (single-geometry provenance / flattened multi-geometry
//    assumption / unprovenanced GLB order / unmapped), slot plans with
//    honest fallbacks, material-text segment parsing + canvas layout.
//  * Three.js integration (src/three/studio.ts) via Object.create
//    harness like test-phase5: override application, signature sharing,
//    plain-only instancing (draw-call profile of a large plain scene
//    unchanged), picking a material item among instanced plains,
//    undo/redo re-apply, texture load/missing, canvas text, and exact
//    restoration of template materials when slots are removed.
// No DOM/WebGL: Image/document are minimal stubs where the preview
// code touches them.
//
// Usage: node scripts/test-material-preview.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-material-preview-test-"));

function bundle(entry, name) {
  const outfile = join(tmp, name);
  buildSync({
    entryPoints: [resolve(__dirname, entry)],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    outfile,
    logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}

const preview = await bundle("../src/studio/material-preview.ts", "preview.mjs");
// The studio bundle must share ONE three copy with this harness:
// Studio3D checks `instanceof THREE.Mesh`, which fails across module
// instances. Re-export three from the same bundle and use that.
const studioOutfile = join(tmp, "studio.mjs");
buildSync({
  stdin: {
    contents: 'export * as THREE from "three"; export * from "./src/three/studio.ts";',
    resolveDir: resolve(__dirname, ".."),
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile: studioOutfile,
  logLevel: "silent",
});
const studioMod = await import(pathToFileURL(studioOutfile).href);
const THREE = studioMod.THREE;
const materialMod = await bundle("../src/studio/material.ts", "material.mjs");

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------ pure mapping
{
  const prov = (g, idx, tex = null) => ({
    dffGeometry: g,
    dffMaterialIndices: idx,
    dffTextureName: tex,
  });
  // Dedup case: DFF materials [alpha, beta, alpha] -> 2 GLB materials.
  const single = preview.buildTemplateSlotMap([prov(0, [0, 2], "alpha"), prov(0, [1], "beta")]);
  check("single-geometry basis", single.basis === "dff-single-geometry");
  check("single materialCount counts DFF entries", single.materialCount === 3);
  check("slot 0 -> GLB material 0", eq(single.bySlot.get(0), [0]));
  check("slot 1 -> GLB material 1", eq(single.bySlot.get(1), [1]));
  check("slot 2 (dedup) -> GLB material 0 again", eq(single.bySlot.get(2), [0]));
  const mapped = preview.mapSlot(single, 2);
  check("dedup slot note cites provenance", /provenance GLB/.test(mapped.note), mapped.note);
  const unmapped = preview.mapSlot(single, 5);
  check("slot beyond count unmapped", unmapped.basis === "unmapped" && unmapped.templateMaterials.length === 0);
  check("unmapped note is honest", /tidak mengubah apa pun/.test(unmapped.note), unmapped.note);

  // Multi-geometry: flattened order, labelled assumption.
  const multi = preview.buildTemplateSlotMap([
    prov(0, [0], "a"),
    prov(0, [1], "b"),
    prov(1, [0], "c"),
    prov(1, [1, 2], "d"),
  ]);
  check("multi-geometry basis", multi.basis === "dff-flattened-multi-geometry");
  check("multi geometryCount", multi.geometryCount === 2);
  check("flatten slot 2 = geometry 1 material 0", eq(multi.bySlot.get(2), [2]));
  check("flatten slot 4 = dedup material 3", eq(multi.bySlot.get(4), [3]));
  check(
    "multi note labels assumption unproven",
    /asumsi/.test(preview.mapSlot(multi, 2).note) && /belum terbukti/.test(preview.mapSlot(multi, 2).note),
  );

  // P2-2 exact fixture mirror of the Rust multi-geometry DFF:
  // geometry 0 [alpha, beta], geometry 1 [gama, alpha, gama] dedups
  // to GLB materials alpha_0, beta_0, gama_1[0,2], alpha_1.
  const fixture = preview.buildTemplateSlotMap([
    prov(0, [0], "alphatex"),
    prov(0, [1], "betatex"),
    prov(1, [0, 2], "gamatex"),
    prov(1, [1], "alphatex"),
  ]);
  check("fixture materialCount 5", fixture.materialCount === 5);
  check("fixture slot 2 = gama geometry 1", eq(fixture.bySlot.get(2), [2]));
  check("fixture slot 3 = alpha geometry 1, not geometry 0", eq(fixture.bySlot.get(3), [3]));
  check("fixture slot 4 = gama dedup again", eq(fixture.bySlot.get(4), [2]));

  // No provenance: GLB order, labelled unproven.
  const bare = preview.buildTemplateSlotMap([null, null]);
  check("unprovenanced basis", bare.basis === "unprovenanced-order");
  check("unprovenanced slot 1 -> material 1", eq(bare.bySlot.get(1), [1]));
  check("unprovenanced note labelled", /belum terbukti/.test(preview.mapSlot(bare, 0).note));
  const mixed = preview.buildTemplateSlotMap([prov(0, [0]), null]);
  check("mixed provenance falls back whole-template", mixed.basis === "unprovenanced-order");

  // Synthetic fallback material (geometry, no indices) claims no slot.
  const synthetic = preview.buildTemplateSlotMap([prov(0, [])]);
  check("synthetic material claims no slot", synthetic.materialCount === 0 && synthetic.bySlot.size === 0);

  check(
    "provenanceFromUserData valid",
    eq(preview.provenanceFromUserData({ gtoe: { dffGeometry: 1, dffMaterialIndices: [0, 2], dffTextureName: "x" } }),
      { dffGeometry: 1, dffMaterialIndices: [0, 2], dffTextureName: "x" }),
  );
  check("provenanceFromUserData absent", preview.provenanceFromUserData({}) === null);
  check("provenanceFromUserData garbage", preview.provenanceFromUserData({ gtoe: { dffGeometry: -1, dffMaterialIndices: [] } }) === null);
  check("provenanceFromUserData bad index", preview.provenanceFromUserData({ gtoe: { dffGeometry: 0, dffMaterialIndices: [0.5] } }) === null);
}

// ------------------------------------------------------------ pure plans
{
  const tex = { slot: 0, kind: "texture", modelId: 966, txdName: "Barriers", textureName: "gate", colorARGB: 0 };
  check("txdEntryName adds .txd + lowercases", preview.txdEntryName("Barriers") === "barriers.txd");
  check("txdEntryName keeps .txd", preview.txdEntryName("a.TXD") === "a.txd");
  const loaded = preview.planSlotPreview(tex, "loaded");
  check("texture plan loaded", loaded.kind === "texture" && /gate dari barriers\.txd/.test(loaded.status));
  const missing = preview.planSlotPreview(tex, "missing");
  check(
    "texture plan missing = honest fallback",
    /tidak ditemukan di indeks/.test(missing.status) && /mempertahankan tekstur asli/.test(missing.status),
    missing.status,
  );
  const alpha = preview.planSlotPreview({ ...tex, modelId: 0, txdName: "", textureName: "" }, "not-needed");
  check("alpha plan", alpha.kind === "alpha" && alpha.textureSource === null);
  const colorOnly = preview.planSlotPreview({ ...tex, modelId: -1, colorARGB: 0x80ff0000 }, "not-needed");
  check("color-only plan tint", colorOnly.kind === "color-only" && colorOnly.tintARGB === 0x80ff0000);
  const parts = preview.argbParts(0x80ff0000);
  check("argbParts", parts.a === 0x80 && parts.r === 0xff && parts.rgbHex === 0xff0000 && Math.abs(parts.opacity - 128 / 255) < 1e-9);
  check("materialSizeDims 90", eq(preview.materialSizeDims(90), { width: 256, height: 128 }));
  check("materialSizeDims invalid", preview.materialSizeDims(91) === null);
  const textPlan = preview.planSlotPreview(materialMod.defaultTextSlot(3, "Halo"), "not-needed");
  check("text plan labelled approximation", textPlan.kind === "text" && /aproksimasi/.test(textPlan.status));
  check(
    "signature stable across key order/clone",
    preview.materialsSignature([tex]) === preview.materialsSignature([{ ...tex }]),
  );
  check("signature differs on color", preview.materialsSignature([tex]) !== preview.materialsSignature([{ ...tex, colorARGB: 1 }]));
}

// ------------------------------------------------------------ text layout
{
  const segments = preview.parseTextSegments("Halo {FF0000}merah ~n~baris ~r~dua {00FF00}hijau");
  check("segments colour + newline + strip", eq(segments, [
    { text: "Halo ", colorHex: null },
    { text: "merah \nbaris dua ", colorHex: 0xff0000 },
    { text: "hijau", colorHex: 0x00ff00 },
  ]), JSON.stringify(segments));
  check("lone braces literal", eq(preview.parseTextSegments("a {b} ~ c"), [{ text: "a {b} ~ c", colorHex: null }]));

  const measure = (s) => s.length * 10;
  const layout = preview.layoutMaterialText("satu dua tiga empat", {
    width: 100, height: 128, fontSize: 20, textAlignment: 0, measure,
  });
  check("wrap lines", layout.lines === 2 && layout.ops.length === 4, JSON.stringify(layout));
  check("wrap second line y", layout.ops[2].y === 24);
  const centered = preview.layoutMaterialText("ab", {
    width: 100, height: 128, fontSize: 20, textAlignment: 1, measure,
  });
  check("center alignment x", centered.ops[0].x === 40);
  const right = preview.layoutMaterialText("ab", {
    width: 100, height: 128, fontSize: 20, textAlignment: 2, measure,
  });
  check("right alignment x", right.ops[0].x === 80);
  const clipped = preview.layoutMaterialText("a\nb\nc\nd\ne", {
    width: 100, height: 50, fontSize: 20, textAlignment: 0, measure,
  });
  check("overflow clipped flagged", clipped.clipped === true && clipped.ops.length === 2, JSON.stringify(clipped));
  const empty = preview.layoutMaterialText("", {
    width: 100, height: 128, fontSize: 20, textAlignment: 0, measure,
  });
  check("empty text no ops", empty.ops.length === 0);
}

// ------------------------------------------------------------ studio harness
function makeStudio(loadTexture = null) {
  const s = Object.create(studioMod.Studio3D.prototype);
  s.disposed = false;
  s.scene = new THREE.Scene();
  s.items = new Map();
  s.templates = new Map();
  s.templatePromises = new Map();
  s.instanced = new Map();
  s.entryCounts = new Map();
  s.plainEntryCounts = new Map();
  s.instancedItemIds = new Set();
  s.itemMaterials = new Map();
  s.itemPreviewStatuses = new Map();
  s.overrideMaterials = new Map();
  s.previewTextures = new Map();
  s.textureStates = new Map();
  s.texturePromises = new Map();
  s.textureWaiters = new Map();
  s.dirtyInstanced = new Set();
  s.instancedFlushQueued = false;
  s.selection = [];
  s.helpers = [];
  s.raycaster = new THREE.Raycaster();
  s.camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 1000);
  s.camera.position.set(0, 0, 30);
  s.camera.lookAt(0, 0, 0);
  s.camera.updateMatrixWorld(true);
  s.renderer = {
    domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) },
  };
  s.loadTexture = loadTexture;
  s.events = { onError() {} };
  s.requestRender = () => {};
  return s;
}

function makeTemplate(s, entry, materialSpecs) {
  const root = new THREE.Group();
  const materials = [];
  const primitives = [];
  materialSpecs.forEach((spec, i) => {
    const geometry = new THREE.BoxGeometry(2, 2, 2);
    const material = new THREE.MeshStandardMaterial({ color: spec.color });
    material.name = spec.name;
    if (spec.provenance) material.userData.gtoe = spec.provenance;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.x = i * 3;
    root.add(mesh);
    materials.push(material);
    primitives.push({
      geometry,
      material,
      localMatrix: new THREE.Matrix4().makeTranslation(i * 3, 0, 0),
    });
  });
  const tpl = {
    root,
    stats: { meshes: materials.length, triangles: 12 * materials.length, vertices: 24, materials: materials.length, textures: 0 },
    refs: 0,
    disposed: false,
    primitives,
    localBox: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(4, 1, 1)),
    hasMaterialArray: false,
    materials,
    slotMap: preview.buildTemplateSlotMap(
      materials.map((m) => preview.provenanceFromUserData(m.userData)),
    ),
  };
  s.templates.set(entry, tpl);
  return tpl;
}

const item = (id, entry, materials, x = 0) => ({
  instanceId: id,
  instanceName: id,
  entryName: entry,
  modelId: 966,
  modelName: "test",
  x, y: 0, z: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1,
  visible: true,
  group: "",
  materials,
});
const colorSlot = (slot, argb) => ({
  slot, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: argb,
});
const cloneMeshes = (s, id) => {
  const meshes = [];
  s.items.get(id).traverse((o) => { if (o instanceof THREE.Mesh) meshes.push(o); });
  return meshes;
};

// Override application + restoration + sharing + unmapped + conflict.
{
  const s = makeStudio();
  const tpl = makeTemplate(s, "multi.dff", [
    { name: "alpha_0", color: 0xffffff, provenance: { dffGeometry: 0, dffMaterialIndices: [0, 2], dffTextureName: "alpha" } },
    { name: "beta_0", color: 0xffffff, provenance: { dffGeometry: 0, dffMaterialIndices: [1], dffTextureName: "beta" } },
  ]);
  s.addItem(item("plain", "multi.dff", []));
  check("plain item keeps template materials",
    cloneMeshes(s, "plain").every((m, i) => m.material === tpl.materials[i]));

  const mats = [colorSlot(0, 0xffff0000), colorSlot(1, 0xff00ff00), colorSlot(5, 0xff0000ff)];
  s.addItem(item("painted", "multi.dff", mats, 10));
  const meshes = cloneMeshes(s, "painted");
  check("slot 0 override applied to mesh 0", meshes[0].material !== tpl.materials[0] && meshes[0].material.color.getHex() === 0xff0000);
  check("slot 1 override applied to mesh 1", meshes[1].material.color.getHex() === 0x00ff00);
  const status = s.materialPreviewStatus("painted");
  check("status basis single-geometry", status.mappingBasis === "dff-single-geometry");
  check("status slot 5 unmapped not applied",
    status.slots[2].basis === "unmapped" && status.slots[2].applied === false);
  check("template materials untouched by preview",
    tpl.materials[0].color.getHex() === 0xffffff && tpl.materials[1].color.getHex() === 0xffffff);

  // Identical slots share override materials.
  s.addItem(item("painted2", "multi.dff", mats.map((m) => ({ ...m })), 20));
  check("identical signature shares override material",
    cloneMeshes(s, "painted2")[0].material === meshes[0].material);
  check("override cache bounded by signature", s.materialPreviewInfo().overrideMaterials === 2,
    JSON.stringify(s.materialPreviewInfo()));

  // Dedup conflict: slot 0 and slot 2 share mesh material; slot 2 wins, labelled.
  s.updateItemVisual(item("painted", "multi.dff", [colorSlot(0, 0xffff0000), colorSlot(2, 0xff0000ff)], 10));
  check("dedup conflict higher slot wins",
    cloneMeshes(s, "painted")[0].material.color.getHex() === 0x0000ff);
  check("dedup conflict labelled",
    /berbagi material mesh/.test(s.materialPreviewStatus("painted").slots[1].note));

  // Removing all slots restores exact template materials (undo path).
  s.updateItemVisual(item("painted", "multi.dff", [], 10));
  check("slots removed restores template materials",
    cloneMeshes(s, "painted").every((m, i) => m.material === tpl.materials[i]));
  check("plain status after removal", s.materialPreviewStatus("painted").slots.length === 0);

  // Alpha slot.
  s.updateItemVisual(item("painted", "multi.dff",
    [{ slot: 1, kind: "texture", modelId: 0, txdName: "", textureName: "", colorARGB: 0 }], 10));
  const alphaMat = cloneMeshes(s, "painted")[1].material;
  check("alpha slot transparent opacity 0", alphaMat.transparent === true && alphaMat.opacity === 0);
}

// Texture load / missing fallback (async arrival updates override).
{
  globalThis.Image = class {
    set src(_v) { queueMicrotask(() => this.onload && this.onload()); }
  };
  const s = makeStudio(async (txd, name) => (name === "gate" ? "data:image/png;base64,AAAA" : ""));
  const tpl = makeTemplate(s, "multi.dff", [
    { name: "alpha_0", color: 0xffffff, provenance: { dffGeometry: 0, dffMaterialIndices: [0], dffTextureName: "alpha" } },
  ]);
  const texSlot = (textureName) => ({
    slot: 0, kind: "texture", modelId: 966, txdName: "barriers", textureName, colorARGB: 0,
  });
  s.addItem(item("tex", "multi.dff", [texSlot("gate")]));
  check("texture pending status", /memuat/.test(s.materialPreviewStatus("tex").slots[0].status));
  await new Promise((r) => setTimeout(r, 10));
  const mat = cloneMeshes(s, "tex")[0].material;
  check("texture applied after load", Boolean(mat.map) && mat.map.flipY === false);
  check("texture loaded status", /gate dari barriers\.txd/.test(s.materialPreviewStatus("tex").slots[0].status));
  check("template material still mapless", tpl.materials[0].map === null);

  s.addItem(item("tex-missing", "multi.dff", [texSlot("nope")], 10));
  await new Promise((r) => setTimeout(r, 10));
  check("missing texture keeps original (no map invented)",
    cloneMeshes(s, "tex-missing")[0].material.map === null);
  check("missing texture labelled",
    /tidak ditemukan di indeks/.test(s.materialPreviewStatus("tex-missing").slots[0].status));
  delete globalThis.Image;
}

// Material-text canvas.
{
  const drawn = [];
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        font: "",
        fillStyle: "",
        textBaseline: "",
        measureText: (t) => ({ width: t.length * 10 }),
        fillRect() {},
        fillText: (t, x, y) => drawn.push([t, x, y]),
      }),
    }),
  };
  const s = makeStudio();
  makeTemplate(s, "multi.dff", [
    { name: "alpha_0", color: 0xffffff, provenance: { dffGeometry: 0, dffMaterialIndices: [0], dffTextureName: "alpha" } },
  ]);
  s.addItem(item("sign", "multi.dff", [materialMod.defaultTextSlot(0, "Halo EVOSTATE")]));
  const mat = cloneMeshes(s, "sign")[0].material;
  check("text slot canvas texture applied", Boolean(mat.map) && mat.map.isCanvasTexture === true);
  check("text drawn on canvas", drawn.map((d) => d[0]).join(" ") === "Halo EVOSTATE", JSON.stringify(drawn));
  check("text status approximation labelled",
    /aproksimasi/.test(s.materialPreviewStatus("sign").slots[0].status));
  delete globalThis.document;
}

// Instancing: 70 plain + 1 material — plain draw profile unchanged,
// material item keeps clone, picking resolves both.
{
  const s = makeStudio();
  const tpl = makeTemplate(s, "bar.dff", [
    { name: "bar_0", color: 0xffffff, provenance: { dffGeometry: 0, dffMaterialIndices: [0], dffTextureName: "bar" } },
  ]);
  for (let i = 0; i < 70; i += 1) s.addItem(item(`plain-${i}`, "bar.dff", [], i * 10));
  s.addItem(item("painted", "bar.dff", [colorSlot(0, 0xffff0000)], 5));
  s.flushInstanced();
  const info = s.instancedInfo();
  check("70 plain instanced, material item excluded",
    info.instancedItems === 70 && info.instancedMeshes === 1, JSON.stringify(info));
  check("material item keeps clone with override",
    cloneMeshes(s, "painted").length === 1 &&
    cloneMeshes(s, "painted")[0].material.color.getHex() === 0xff0000);
  check("instanced mesh uses base material",
    s.instanced.get("bar.dff").meshes[0].material === tpl.materials[0]);
  // Scene mesh count = 1 instanced + 1 material clone (draw-call model).
  let meshCount = 0;
  s.scene.traverse((o) => { if (o instanceof THREE.Mesh) meshCount += 1; });
  check("draw-call model: 71 items -> 2 meshes", meshCount === 2, String(meshCount));

  // Picking: painted at x=5 (box spans 4..6), plain-0 instanced at x=0.
  const project = (x) => {
    const ndc = new THREE.Vector3(x, 0, 0).project(s.camera);
    return [(ndc.x * 0.5 + 0.5) * 800, (-ndc.y * 0.5 + 0.5) * 600];
  };
  s.scene.updateMatrixWorld(true); // render loop does this in the app
  check("pick material item among instanced plains", s.pickAt(...project(5)) === "painted",
    String(s.pickAt(...project(5))));
  check("pick instanced plain still works", s.pickAt(...project(0)) === "plain-0",
    String(s.pickAt(...project(0))));

  // Gaining material flips an instanced plain to a clone; losing it flips back.
  s.updateItemVisual(item("plain-0", "bar.dff", [colorSlot(0, 0xff00ff00)], 0));
  s.flushInstanced();
  check("flip to material leaves instancing",
    s.instancedInfo().instancedItems === 69 && cloneMeshes(s, "plain-0").length === 1);
  s.updateItemVisual(item("plain-0", "bar.dff", [], 0));
  s.flushInstanced();
  check("flip back to plain rejoins instancing",
    s.instancedInfo().instancedItems === 70 && cloneMeshes(s, "plain-0").length === 0);
}

// Scale: 2000 plain duplicates + 50 material duplicates (one signature).
// Plain instancing profile must be identical to a material-free scene;
// material items add one clone mesh each but share one override.
{
  const s = makeStudio();
  makeTemplate(s, "bar.dff", [
    { name: "bar_0", color: 0xffffff, provenance: { dffGeometry: 0, dffMaterialIndices: [0], dffTextureName: "bar" } },
  ]);
  const t0 = performance.now();
  for (let i = 0; i < 2000; i += 1) s.addItem(item(`plain-${i}`, "bar.dff", [], i * 10));
  for (let i = 0; i < 50; i += 1) {
    s.addItem(item(`painted-${i}`, "bar.dff", [colorSlot(0, 0xffff0000)], i * 10 + 5));
  }
  s.flushInstanced();
  const buildMs = performance.now() - t0;
  const info = s.instancedInfo();
  check("scale: 2000 plain instanced in 1 mesh",
    info.instancedItems === 2000 && info.instancedMeshes === 1, JSON.stringify(info));
  let meshCount = 0;
  s.scene.traverse((o) => { if (o instanceof THREE.Mesh) meshCount += 1; });
  check("scale: draw-call model 2050 items -> 51 meshes", meshCount === 51, String(meshCount));
  check("scale: 50 material items share 1 override",
    s.materialPreviewInfo().overrideMaterials === 1, JSON.stringify(s.materialPreviewInfo()));
  const t1 = performance.now();
  for (let i = 0; i < 50; i += 1) {
    s.updateItemVisual(item(`painted-${i}`, "bar.dff", [colorSlot(0, 0xff00ff00)], i * 10 + 5));
  }
  const editMs = performance.now() - t1;
  console.log(
    `material-preview scale headless: build 2000 plain + 50 material ${buildMs.toFixed(1)} ms, ` +
    `50 material edits ${editMs.toFixed(1)} ms (mesin uji Linux, bukan WebView2)`,
  );
}

console.log(`material-preview tests: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.error(`FAIL ${f}`);
process.exit(failures.length > 0 ? 1 : 0);
