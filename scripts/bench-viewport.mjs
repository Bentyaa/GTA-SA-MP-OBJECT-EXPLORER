// P12-5 headless viewport benchmark: CPU cost of the per-object math
// the studio does for 500/1.000/5.000 objects (instance matrix
// composition + bounds/fit/clip/pan navigation math) and the bundle
// audit (initial chunk, lazy three, single three instance).
// This is NOT FPS/render proof — that is validate-phase12-performance
// on Windows/WebView2. Usage: node scripts/bench-viewport.mjs
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

function benchCount(n) {
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial(),
    n,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(1, 1, 1);
  const box = new THREE.Box3();
  const samples = [];
  for (let rep = 0; rep < 7; rep += 1) {
    const t0 = performance.now();
    box.makeEmpty();
    for (let i = 0; i < n; i += 1) {
      pos.set((i % 100) * 8, 0, Math.floor(i / 100) * 8);
      e.set(0, (i % 360) * (Math.PI / 180), 0);
      q.setFromEuler(e);
      m.compose(pos, q, scl);
      mesh.setMatrixAt(i, m);
      box.expandByPoint(pos);
    }
    mesh.instanceMatrix.needsUpdate = true;
    samples.push(performance.now() - t0);
  }
  const size = box.getSize(new THREE.Vector3());
  mesh.geometry.dispose();
  mesh.material.dispose();
  mesh.dispose();
  return {
    objects: n,
    matrixSyncMedianMs: Number(median(samples).toFixed(3)),
    boundsSize: [size.x, size.y, size.z],
    instancedDrawCallsModel: 1, // one InstancedMesh per entry+material
  };
}

const rows = [500, 1000, 5000].map(benchCount);

// Bundle audit from dist/ (run npm run build first).
const distAssets = join(root, "dist", "assets");
let bundle = null;
if (existsSync(distAssets)) {
  const files = readdirSync(distAssets).map((name) => ({
    name,
    bytes: statSync(join(distAssets, name)).size,
  }));
  const indexHtml = readFileSync(join(root, "dist", "index.html"), "utf8");
  const initialRefs = [...indexHtml.matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)]
    .map((m) => m[1]);
  const initialBytes = files
    .filter((f) => initialRefs.includes(f.name))
    .reduce((a, f) => a + f.bytes, 0);
  // Single three instance: WebGLRenderer (core-only symbol; REVISION
  // is minified away) must live in exactly one chunk.
  const revisionChunks = files
    .filter((f) => f.name.endsWith(".js"))
    .filter((f) => readFileSync(join(distAssets, f.name), "utf8").includes("WebGLRenderer"))
    .map((f) => f.name);
  bundle = {
    initialRefs,
    initialBytes,
    threeCore: files.find((f) => f.name.startsWith("three-core")) ?? null,
    threeExamples: files.find((f) => f.name.startsWith("three-examples")) ?? null,
    studio: files.find((f) => f.name.startsWith("studio-")) ?? null,
    revisionChunks,
    singleThreeInstance: revisionChunks.length === 1,
    totalBytes: files.reduce((a, f) => a + f.bytes, 0),
    chunks: files.sort((a, b) => b.bytes - a.bytes),
  };
}

console.log(JSON.stringify({ rows, bundle }, null, 2));
if (bundle && !bundle.singleThreeInstance) {
  console.error("FAIL: three WebGLRenderer marker in != 1 chunk (duplicate instance risk)");
  process.exit(1);
}
