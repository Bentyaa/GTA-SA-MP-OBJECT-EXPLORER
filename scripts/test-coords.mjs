// Unit tests for src/lib/coords.ts (no DOM, no Three.js needed).
//
// Usage: node scripts/test-coords.mjs
//
// The TypeScript module is transpiled with esbuild (already installed as a Vite
// dependency) and imported through a data: URL.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(resolve(__dirname, "../src/lib/coords.ts"), "utf8");
const js = transformSync(source, { loader: "ts", format: "esm", target: "es2022" }).code;
const coords = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

let passed = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function near(a, b, eps = 1e-6) {
  return Math.abs(a - b) <= eps;
}

function vecNear(a, b, eps = 1e-6) {
  return a.every((v, i) => near(v, b[i], eps));
}

function angleNear(a, b, eps = 1e-5) {
  const d = (((a - b + 180) % 360) + 360) % 360 - 180;
  return Math.abs(d) <= eps;
}

function matrixNear(a, b, eps = 1e-6) {
  return a.every((v, i) => near(v, b[i], eps));
}

// ---------------------------------------------------------------- positions

check(
  "gta -> three position (x,y,z) => (x,z,-y)",
  vecNear(coords.gtaToThreePosition([1, 2, 3]), [1, 3, -2]),
);
check(
  "three -> gta position inverse",
  vecNear(coords.threeToGtaPosition([1, 3, -2]), [1, 2, 3]),
);
{
  const p = [1234.5, -678.25, 12.75];
  const round = coords.threeToGtaPosition(coords.gtaToThreePosition(p));
  check("position round-trip", vecNear(round, p, 1e-9), JSON.stringify(round));
}

// ------------------------------------------------------- single axis checks
// GTA-space checks: a rotation must move the expected GTA axes.
check(
  "GTA rz=90 maps +X to +Y",
  vecNear(coords.quatRotate(coords.gtaEulerToQuat(0, 0, 90), [1, 0, 0]), [0, 1, 0]),
);
check(
  "GTA rx=90 maps +Y to +Z",
  vecNear(coords.quatRotate(coords.gtaEulerToQuat(90, 0, 0), [0, 1, 0]), [0, 0, 1]),
);
check(
  "GTA ry=90 maps +Z to +X",
  vecNear(coords.quatRotate(coords.gtaEulerToQuat(0, 90, 0), [0, 0, 1]), [1, 0, 0]),
);

// Three.js-space checks: the same rotations after basis change M.
{
  const qz = coords.gtaEulerToThreeQuat(0, 0, 90);
  check(
    "Three rz=90 maps +X to -Z",
    vecNear(coords.quatRotate(qz, [1, 0, 0]), [0, 0, -1]),
    JSON.stringify(coords.quatRotate(qz, [1, 0, 0])),
  );
  const qx = coords.gtaEulerToThreeQuat(90, 0, 0);
  check("Three rx=90 maps -Z to +Y", vecNear(coords.quatRotate(qx, [0, 0, -1]), [0, 1, 0]));
  const qy = coords.gtaEulerToThreeQuat(0, 90, 0);
  check("Three ry=90 maps +Y to +X", vecNear(coords.quatRotate(qy, [0, 1, 0]), [1, 0, 0]));
}

// -------------------------------------------------------- ZXY order evidence
{
  const [rx, ry, rz] = [30, 45, 60];
  const axis = (a, d) => coords.quatToMat3(coords.quatFromAxisAngle(a, d));
  const explicit = coords.mat3Multiply(coords.mat3Multiply(axis("z", rz), axis("x", rx)), axis("y", ry));
  const viaQuat = coords.gtaEulerToMat3(rx, ry, rz);
  check("gtaEulerToMat3 equals Rz·Rx·Ry", matrixNear(explicit, viaQuat, 1e-9));

  // A different order must NOT match (sanity check that the test is meaningful).
  const xyz = coords.mat3Multiply(coords.mat3Multiply(axis("x", rx), axis("y", ry)), axis("z", rz));
  check("ZXY differs from XYZ for (30,45,60)", !matrixNear(xyz, viaQuat, 1e-3));

  // Three-space matrix must be the conjugation M · R · M⁻¹.
  const q3 = coords.gtaEulerToThreeQuat(rx, ry, rz);
  const conjugated = coords.mat3Multiply(
    coords.mat3Multiply(coords.GTA_TO_THREE_BASIS, viaQuat),
    coords.THREE_TO_GTA_BASIS,
  );
  check("R_three = M · R_gta · M⁻¹", matrixNear(conjugated, coords.quatToMat3(q3), 1e-9));
}

// ------------------------------------------------------------- round-trips
{
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  let worst = 0;
  let ok = true;
  for (let i = 0; i < 60; i += 1) {
    // The canonical extraction range is rx ∈ [-90, 90]; outside it the same
    // rotation has an equivalent Euler triple (rx' = 180 - rx, ry+180, rz+180),
    // so only the matrix is compared for those samples.
    const canonical = i < 40;
    const rx = canonical ? rand() * 170 - 85 : rand() * 340 - 170;
    const ry = rand() * 340 - 170;
    const rz = rand() * 340 - 170;
    const back = coords.quatToGtaEuler(coords.gtaEulerToQuat(rx, ry, rz));
    if (canonical) {
      const diff = Math.max(
        Math.abs((((back[0] - rx + 540) % 360) + 360) % 360 - 180),
        Math.abs((((back[1] - ry + 540) % 360) + 360) % 360 - 180),
        Math.abs((((back[2] - rz + 540) % 360) + 360) % 360 - 180),
      );
      worst = Math.max(worst, diff);
      if (diff > 1e-4) {
        ok = false;
        failures.push(`euler round-trip mismatch (${rx.toFixed(2)},${ry.toFixed(2)},${rz.toFixed(2)}) -> ${JSON.stringify(back)}`);
      }
    }
    // Matrix-level check keeps working for the whole range.
    const backMatrix = coords.gtaEulerToMat3(back[0], back[1], back[2]);
    if (!matrixNear(backMatrix, coords.gtaEulerToMat3(rx, ry, rz), 1e-6)) {
      ok = false;
      failures.push(`matrix mismatch after round-trip for (${rx},${ry},${rz})`);
    }
  }
  check("60 random GTA Euler round-trips (40 canonical + 20 matrix)", ok, `worst angle delta ${worst.toExponential(2)}°`);
}

{
  const q3 = coords.gtaEulerToThreeQuat(10, 20, 30);
  const back = coords.threeQuatToGtaEuler(q3);
  check(
    "Three quat -> GTA euler round-trip",
    angleNear(back[0], 10) && angleNear(back[1], 20) && angleNear(back[2], 30),
    JSON.stringify(back),
  );
  const qGta = coords.gtaEulerToQuat(back[0], back[1], back[2]);
  const q3Again = coords.gtaQuatToThreeQuat(qGta);
  check(
    "conjugated quaternion returns to start",
    q3Again.every((v, i) => near(v, q3[i], 1e-6) || near(v, -q3[i], 1e-6)),
    `${JSON.stringify(q3Again)} vs ${JSON.stringify(q3)}`,
  );
}

// --------------------------------------------------------------- gimbal lock
{
  for (const rx of [90, -90]) {
    const original = coords.gtaEulerToMat3(rx, 35, 40);
    const back = coords.quatToGtaEuler(coords.gtaEulerToQuat(rx, 35, 40));
    const backMatrix = coords.gtaEulerToMat3(back[0], back[1], back[2]);
    check(`gimbal lock rx=${rx} keeps the rotation`, matrixNear(original, backMatrix, 1e-6), JSON.stringify(back));
    check(`gimbal lock rx=${rx} reports rx ±90`, near(Math.abs(back[0]), 90, 1e-4), String(back[0]));
  }
}

// --------------------------------------------------------------- real cases
{
  const t = coords.gtaTransformToThree([1234.5, -678.25, 12.75], [10, 20, 30], [1, 1, 1]);
  check("real case position", vecNear(t.position, [1234.5, 12.75, 678.25]));
  const back = coords.threeToGtaTransform(t.position, t.quaternion, t.scale);
  check(
    "real case transform round-trip",
    vecNear(back.position, [1234.5, -678.25, 12.75], 1e-6) &&
      angleNear(back.rotation[0], 10) &&
      angleNear(back.rotation[1], 20) &&
      angleNear(back.rotation[2], 30),
    JSON.stringify(back),
  );
}

// -------------------------------------------------------------------- report
if (failures.length > 0) {
  console.error(`coords tests: ${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log(`coords tests: ${passed} passed, 0 failed`);
