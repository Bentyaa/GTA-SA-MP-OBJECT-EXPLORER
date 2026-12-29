// Headless Phase 5 unit tests: gizmo probe geometry, InstancedMesh mapping
// and the collision overlay builder, exercised through the real
// src/three/studio.ts and src/three/viewer.ts code (bundled with esbuild,
// already a Vite dependency). No DOM/WebGL: instances are created with
// Object.create(prototype) and only the fields under test are stubbed.
//
// Usage: node scripts/test-phase5.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import * as THREE from "three";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-phase5-test-"));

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

const studioMod = await bundle("../src/three/studio.ts", "studio.mjs");
const viewerMod = await bundle("../src/three/viewer.ts", "viewer.mjs");

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
}
function near(a, b, eps = 1e-4) {
  return Math.abs(a - b) <= eps;
}

// ------------------------------------------------------------ gizmo probe
{
  const s = Object.create(studioMod.Studio3D.prototype);
  s.disposed = true;
  s.selection = ["item-1"];
  s.camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 1000);
  s.camera.position.set(10, 8, 12);
  s.camera.lookAt(0, 0, 0);
  s.camera.updateMatrixWorld(true);
  s.anchor = new THREE.Object3D();
  s.transform = { size: 0.85, space: "world" };
  s.renderer = {
    domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) },
  };

  for (const axis of ["x", "y", "z"]) {
    const p = s.gizmoProbe({ mode: "translate", axis, pixels: 56 });
    check(`probe translate ${axis} returns points`, Boolean(p), JSON.stringify(p));
    const dragLen = Math.hypot(p.dragX - p.pressX, p.dragY - p.pressY);
    check(`probe translate ${axis} drag is 56px`, near(dragLen, 56, 0.01), String(dragLen));
    check(
      `probe translate ${axis} press off-centre`,
      Math.hypot(p.pressX - p.cx, p.pressY - p.cy) > 10,
    );
  }
  // Legacy form still returns centre + target along the axis.
  const legacy = s.gizmoProbe("x", 45);
  check("probe legacy form", Boolean(legacy && legacy.tx !== legacy.cx));
  // Regression (validate-studio Windows failure): the legacy tx/ty is the
  // drag TARGET, 45px beyond the handle-shaft press point — pressing there
  // misses the picker. Scripts must press at spec pressX/pressY, which sits
  // on the shaft between centre and drag target.
  const specX = s.gizmoProbe({ mode: "translate", axis: "x", pixels: 45 });
  check(
    "probe legacy tx/ty is drag target beyond the shaft press point",
    near(legacy.tx, specX.dragX, 0.01) &&
      near(legacy.ty, specX.dragY, 0.01) &&
      Math.hypot(specX.pressX - specX.cx, specX.pressY - specX.cy) <
        Math.hypot(specX.dragX - specX.cx, specX.dragY - specX.cy),
    JSON.stringify({ legacy, specX }),
  );

  for (const axis of ["x", "y", "z"]) {
    const p = s.gizmoProbe({ mode: "rotate", axis, angleDeg: 35 });
    const pressR = Math.hypot(p.pressX - p.cx, p.pressY - p.cy);
    const dragR = Math.hypot(p.dragX - p.cx, p.dragY - p.cy);
    check(`probe rotate ${axis} press on ring`, pressR > 15, String(pressR));
    check(
      `probe rotate ${axis} drag moves along ring`,
      Math.hypot(p.dragX - p.pressX, p.dragY - p.pressY) > 5 && dragR > 10,
      `${pressR}/${dragR}`,
    );
  }
  for (const axis of ["x", "y", "z"]) {
    const p = s.gizmoProbe({ mode: "scale", axis, pixels: 60 });
    check(
      `probe scale ${axis} press on handle, drag outward`,
      Math.hypot(p.pressX - p.cx, p.pressY - p.cy) > 10 &&
        Math.hypot(p.dragX - p.cx, p.dragY - p.cy) >
          Math.hypot(p.pressX - p.cx, p.pressY - p.cy),
    );
    check(`probe scale ${axis} is local space`, p.space === "local");
  }
  const uniform = s.gizmoProbe({ mode: "scale", axis: "uniform", pixels: 60 });
  check(
    "probe uniform press near centre (off-centre by design)",
    near(uniform.pressX, uniform.cx + 3, 0.01) && near(uniform.pressY, uniform.cy - 3, 0.01),
  );

  // Local space: GTA rz=90 maps to a Three Y rotation; the local X handle
  // must point along world -Z (GTA +Y), not world +X.
  s.anchor.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
  s.transform.space = "local";
  const local = s.gizmoProbe({ mode: "translate", axis: "x", pixels: 56 });
  const project = (v) => {
    const ndc = v.clone().project(s.camera);
    return { x: (ndc.x * 0.5 + 0.5) * 800, y: (-ndc.y * 0.5 + 0.5) * 600 };
  };
  const c = project(new THREE.Vector3(0, 0, 0));
  const negZ = project(new THREE.Vector3(0, 0, -1));
  const posX = project(new THREE.Vector3(1, 0, 0));
  const dragVec = { x: local.dragX - local.pressX, y: local.dragY - local.pressY };
  const dotNegZ = dragVec.x * (negZ.x - c.x) + dragVec.y * (negZ.y - c.y);
  const dotPosX = dragVec.x * (posX.x - c.x) + dragVec.y * (posX.y - c.y);
  check("probe local x follows rotated axis (-Z world)", dotNegZ > 0 && dotNegZ > dotPosX,
    `${dotNegZ}/${dotPosX}`);
  check("probe local reports local space", local.space === "local");
}

// ------------------------------------------------------------ instancing
{
  const s = Object.create(studioMod.Studio3D.prototype);
  s.disposed = true;
  s.scene = new THREE.Scene();
  s.items = new Map();
  s.templates = new Map();
  s.instanced = new Map();
  s.entryCounts = new Map([["bistrobar.dff", 70]]);
  // P7-4 material preview fields (all items plain in this harness).
  s.plainEntryCounts = new Map([["bistrobar.dff", 70]]);
  s.instancedItemIds = new Set();
  s.itemMaterials = new Map();
  s.itemPreviewStatuses = new Map();
  s.overrideMaterials = new Map();
  s.previewTextures = new Map();
  s.textureStates = new Map();
  s.texturePromises = new Map();
  s.textureWaiters = new Map();
  s.loadTexture = null;
  s.events = { onError() {} };
  s.dirtyInstanced = new Set();
  s.instancedFlushQueued = false;
  s.selection = [];
  s.raycaster = new THREE.Raycaster();
  s.camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 1000);
  s.camera.position.set(0, 0, 30);
  s.camera.lookAt(0, 0, 0);
  s.camera.updateMatrixWorld(true);
  s.renderer = {
    domElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) },
  };

  const geometry = new THREE.BoxGeometry(2, 2, 2);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const templateRoot = new THREE.Group();
  templateRoot.add(new THREE.Mesh(geometry, material));
  const localMatrix = new THREE.Matrix4().makeTranslation(1, 0, 0);
  s.templates.set("bistrobar.dff", {
    root: templateRoot,
    stats: { meshes: 1, triangles: 12, vertices: 24, materials: 1, textures: 0 },
    refs: 70,
    disposed: false,
    primitives: [{ geometry, material, localMatrix }],
    localBox: new THREE.Box3(new THREE.Vector3(0, -1, -1), new THREE.Vector3(2, 1, 1)),
    hasMaterialArray: false,
    materials: [material],
    slotMap: {
      basis: "dff-single-geometry",
      geometryCount: 1,
      materialCount: 1,
      bySlot: new Map([[0, [0]]]),
    },
  });

  for (let i = 0; i < 70; i += 1) {
    const group = new THREE.Group();
    group.userData.instanceId = `item-${i}`;
    group.userData.entryName = "bistrobar.dff";
    group.userData.template = s.templates.get("bistrobar.dff");
    group.position.set(i * 10, 0, 0);
    group.visible = true;
    group.updateMatrixWorld(true);
    s.items.set(`item-${i}`, group);
    s.scene.add(group);
  }

  s.markInstancedDirty("bistrobar.dff");
  s.flushInstanced();
  const info = s.instancedInfo();
  check("instancing activates at 70 duplicates", info.activeEntries === 1 && info.instancedItems === 70,
    JSON.stringify(info));
  check("instancing uses one mesh per primitive", info.instancedMeshes === 1);

  const state = s.instanced.get("bistrobar.dff");
  const mesh = state.meshes[0];
  check("instanced mesh count", mesh.count === 70);
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(3, m);
  const pos = new THREE.Vector3().setFromMatrixPosition(m);
  check("slot matrix = item x primitive local", near(pos.x, 31) && near(pos.y, 0) && near(pos.z, 0),
    JSON.stringify(pos));

  // Picking resolves the slot back to the item id (item-0 box spans x 0..2).
  const ndc = new THREE.Vector3(1, 0, 0).project(s.camera);
  const px = (ndc.x * 0.5 + 0.5) * 800;
  const py = (-ndc.y * 0.5 + 0.5) * 600;
  check("pickAt resolves instanced slot", s.pickAt(px, py) === "item-0", String(s.pickAt(px, py)));

  // Hidden items get a zero matrix and are not picked.
  s.items.get("item-0").visible = false;
  s.markInstancedDirty("bistrobar.dff");
  s.flushInstanced();
  mesh.getMatrixAt(0, m);
  check("hidden instance zero-scaled", near(m.elements[0], 0) && near(m.elements[5], 0));
  check("hidden instance not picked", s.pickAt(px, py) !== "item-0");
  s.items.get("item-0").visible = true;
  s.markInstancedDirty("bistrobar.dff");
  s.flushInstanced();

  // Below the release threshold it falls back to per-instance clones.
  for (let i = 69; i >= 10; i -= 1) s.removeItem(`item-${i}`);
  s.flushInstanced();
  const info2 = s.instancedInfo();
  check("instancing releases below hysteresis", info2.activeEntries === 0, JSON.stringify(info2));
  check(
    "clones restored after release",
    s.items.get("item-0").children.length === 1,
    String(s.items.get("item-0").children.length),
  );
}

// ------------------------------------------------------- collision overlay
{
  const v = Object.create(viewerMod.Viewer3D.prototype);
  v.disposed = true;
  v.scene = new THREE.Scene();
  v.collisionRoot = new THREE.Group();
  v.collisionPrimitives = new THREE.Group();
  v.collisionBounds = new THREE.Group();
  v.collisionFaceGroups = new THREE.Group();
  v.collisionHighlight = null;
  v.collisionSelection = null;
  v.collisionRoot.add(v.collisionPrimitives, v.collisionBounds, v.collisionFaceGroups);
  v.scene.add(v.collisionRoot);
  v.collisionSolid = null;
  v.collisionWire = null;
  v.collisionShadow = null;
  v.collisionPayloadData = null;
  v.collisionModel = null;
  v.collisionModelIndex = -1;
  v.collisionMatchedByName = false;
  v.collisionSpheresDrawn = 0;
  v.collisionBoxesDrawn = 0;
  v.collisionOptions = { ...viewerMod.DEFAULT_COLLISION_OPTIONS };
  v.currentRoot = null;
  v.bboxHelper = null;
  v.displayMode = "textured";

  const payload = {
    entryName: "test.col",
    magic: "COL3",
    models: [
      {
        magic: "COL3",
        name: "testmodel",
        modelId: 1234,
        flags: 26,
        bboxMin: [-1, -2, -3],
        bboxMax: [1, 2, 3],
        boundingSphere: [0, 0, 0, 2.5],
        bodySupported: true,
        bodyStatus: "ok",
        bodyBytes: 100,
        spheres: [{ center: [1, 2, 3], radius: 0.5, surface: [7, 0, 0, 0] }],
        boxes: [{ min: [-1, -1, -1], max: [1, 1, 1], surface: [9, 0, 0, 0] }],
        mesh: {
          // GTA Z-up triangle: (0,0,0) (1,0,0) (0,1,2)
          positions: [0, 0, 0, 1, 0, 0, 0, 1, 2],
          indices: [0, 1, 2],
          faceMaterials: [42],
          faceLights: [255],
          vertexCount: 3,
          faceCount: 1,
        },
        faceGroups: [{ min: [-1, -1, -1], max: [1, 1, 1], startFace: 0, endFace: 0 }],
        shadow: { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2], faceMaterials: [0] },
        materialMin: 42,
        materialMax: 42,
        paddingBytes: 0,
        trailingBytes: 0,
        warnings: [],
      },
    ],
    warnings: [],
    totalVertices: 3,
    totalFaces: 1,
    totalSpheres: 1,
    totalBoxes: 1,
    supportedModels: 1,
    unsupportedModels: 0,
  };

  const info = v.setCollision(payload, "testmodel");
  check("collision matched by name", info.matchedByName && info.modelName === "testmodel");
  check("collision stats", info.faces === 1 && info.spheres === 1 && info.boxes === 1 && info.shadowFaces === 1,
    JSON.stringify(info));
  check("collision layers built", info.objects.solid === 1 && info.objects.wireframe === 1 && info.objects.shadow === 1);
  const solidPos = v.collisionSolid.geometry.getAttribute("position");
  // Third vertex GTA (0,1,2) must land at Three (0,2,-1).
  check(
    "collision positions converted (x,z,-y)",
    near(solidPos.getX(2), 0) && near(solidPos.getY(2), 2) && near(solidPos.getZ(2), -1),
    `${solidPos.getX(2)},${solidPos.getY(2)},${solidPos.getZ(2)}`,
  );

  const hidden = v.setCollisionOptions({ hideModel: true, wireframe: false });
  check("collision options apply", hidden.options.hideModel === true && v.collisionWire.visible === false);

  // Unsupported model: explicit status, no fabricated geometry.
  const unsupported = {
    ...payload,
    models: [{ ...payload.models[0], magic: "COL4", bodySupported: false, bodyStatus: "unsupported: COL4", mesh: null, shadow: null, spheres: [], boxes: [] }],
    supportedModels: 0,
    unsupportedModels: 1,
  };
  const info2 = v.setCollision(unsupported, "testmodel");
  check(
    "unsupported collision has no geometry",
    info2.bodyStatus === "unsupported: COL4" && info2.objects.solid === 0 && info2.boundsAvailable === false,
    JSON.stringify(info2),
  );
  const cleared = v.setCollision(null);
  check("collision clears", cleared.hasPayload === false && cleared.objects.primitives === 0);
}

console.log(`phase5 tests: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAIL ${f}`);
process.exit(failures.length > 0 ? 1 : 0);
