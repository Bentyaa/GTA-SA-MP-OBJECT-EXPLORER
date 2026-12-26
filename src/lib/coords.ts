// Coordinate + rotation conversion between GTA San Andreas (SA-MP) and Three.js.
//
// Verified facts used here (see PHASE_4_PLAN.md §2):
//  * GTA SA world / SA-MP objects: Z is up. `CreateObject(modelid, X, Y, Z, rX, rY, rZ)`.
//  * The GLB pipeline converts vertices with (x, y, z) -> (x, z, -y), which is
//    the rotation M = Rx(-90°). Three.js is Y-up, right-handed.
//  * SA-MP / GTA object rotations use intrinsic ZXY order:
//    R(rx, ry, rz) = Rz(rz) · Rx(rx) · Ry(ry)   (rotate about Z, then the new X,
//    then the new Y). Source: MTA Wiki setElementRotation — "This is the default
//    rotation order for objects".
//
// Therefore a placed object maps as:
//    p_three = M · p_gta
//    R_three = M · R_gta · M⁻¹      (quaternion conjugation)
// and back with M⁻¹ = Rx(+90°).
//
// This module is dependency-free (plain tuples) so it can be unit tested in
// Node without a DOM or Three.js.

export type Vec3 = [number, number, number];
/** Quaternion in (x, y, z, w) order, matching THREE.Quaternion. */
export type Quat = [number, number, number, number];
/** SA-MP Euler triple in degrees: [rx, ry, rz] (intrinsic ZXY). */
export type EulerGta = [number, number, number];
/** Row-major 3x3 matrix: m[row * 3 + col]. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

const DEG = Math.PI / 180;

export const IDENTITY_QUAT: Quat = [0, 0, 0, 1];

// ------------------------------------------------------------------ positions

/** GTA (Z-up) position -> Three.js (Y-up) position. Matches the GLB conversion. */
export function gtaToThreePosition(v: Vec3): Vec3 {
  return [v[0], v[2], -v[1]];
}

/** Three.js (Y-up) position -> GTA (Z-up) position. Inverse of gtaToThreePosition. */
export function threeToGtaPosition(v: Vec3): Vec3 {
  return [v[0], -v[2], v[1]];
}

// --------------------------------------------------------------- quaternions

export function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatConjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

export function quatFromAxisAngle(axis: "x" | "y" | "z", degrees: number): Quat {
  const half = (degrees * DEG) / 2;
  const s = Math.sin(half);
  const c = Math.cos(half);
  if (axis === "x") return [s, 0, 0, c];
  if (axis === "y") return [0, s, 0, c];
  return [0, 0, s, c];
}

/** Rotates vector v by quaternion q. */
export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function quatToMat3(q: Quat): Mat3 {
  const [x, y, z, w] = quatNormalize(q);
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;
  return [
    1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy),
    2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx),
    2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy),
  ];
}

export function mat3Multiply(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      out[r * 3 + c] =
        a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out as Mat3;
}

export function mat3Transpose(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

/** M = Rx(-90°): the basis change used by the GLB exporter (x,y,z) -> (x,z,-y). */
const M: Mat3 = quatToMat3(quatFromAxisAngle("x", -90));
const M_INV: Mat3 = mat3Transpose(M);
const Q_M: Quat = quatFromAxisAngle("x", -90);
const Q_M_INV: Quat = quatConjugate(Q_M);

// ------------------------------------------------------------ GTA rotations

/**
 * SA-MP / GTA Euler (degrees, intrinsic ZXY) -> quaternion.
 * R = Rz(rz) · Rx(rx) · Ry(ry)
 */
export function gtaEulerToQuat(rx: number, ry: number, rz: number): Quat {
  const qz = quatFromAxisAngle("z", rz);
  const qx = quatFromAxisAngle("x", rx);
  const qy = quatFromAxisAngle("y", ry);
  return quatNormalize(quatMultiply(quatMultiply(qz, qx), qy));
}

/** Rotation matrix R = Rz(rz) · Rx(rx) · Ry(ry) (intrinsic ZXY). */
export function gtaEulerToMat3(rx: number, ry: number, rz: number): Mat3 {
  return quatToMat3(gtaEulerToQuat(rx, ry, rz));
}

function wrapDegrees(value: number): number {
  let out = value % 360;
  if (out > 180) out -= 360;
  if (out <= -180) out += 360;
  // Convert -0 to 0 so UI and exports are stable.
  return out === 0 ? 0 : out;
}

/** Quaternion -> SA-MP Euler degrees in intrinsic ZXY order. */
export function quatToGtaEuler(q: Quat): EulerGta {
  const m = quatToMat3(q);
  const m21 = Math.max(-1, Math.min(1, m[7])); // R[2][1]
  const rx = Math.asin(m21);
  let ry: number;
  let rz: number;
  if (Math.abs(m21) > 0.999999) {
    // Gimbal lock: fold the Z rotation into rz, set ry = 0.
    ry = 0;
    rz = Math.atan2(m[3], m[0]); // R[1][0], R[0][0]
  } else {
    rz = Math.atan2(-m[1], m[4]); // -R[0][1], R[1][1]
    ry = Math.atan2(-m[6], m[8]); // -R[2][0], R[2][2]
  }
  return [wrapDegrees(rx / DEG), wrapDegrees(ry / DEG), wrapDegrees(rz / DEG)];
}

// ---------------------------------------------------- GTA <-> Three rotation

/** Conjugates a GTA-space rotation into Three.js space: M · R · M⁻¹. */
export function gtaQuatToThreeQuat(gta: Quat): Quat {
  return quatNormalize(quatMultiply(quatMultiply(Q_M, gta), Q_M_INV));
}

/** Conjugates a Three.js-space rotation back into GTA space: M⁻¹ · R · M. */
export function threeQuatToGtaQuat(three: Quat): Quat {
  return quatNormalize(quatMultiply(quatMultiply(Q_M_INV, three), Q_M));
}

export function gtaEulerToThreeQuat(rx: number, ry: number, rz: number): Quat {
  return gtaQuatToThreeQuat(gtaEulerToQuat(rx, ry, rz));
}

export function threeQuatToGtaEuler(q: Quat): EulerGta {
  return quatToGtaEuler(threeQuatToGtaQuat(q));
}

/**
 * Full local transform of a scene item in Three.js space. Scale is applied in
 * the item's local (GTA) axes, so it passes through unchanged: the GLB mesh
 * shares the item's local frame.
 */
export function gtaTransformToThree(
  position: Vec3,
  rotation: EulerGta,
  scale: Vec3,
): { position: Vec3; quaternion: Quat; scale: Vec3 } {
  return {
    position: gtaToThreePosition(position),
    quaternion: gtaEulerToThreeQuat(rotation[0], rotation[1], rotation[2]),
    scale: [scale[0], scale[1], scale[2]],
  };
}

export function threeToGtaTransform(
  position: Vec3,
  quaternion: Quat,
  scale: Vec3,
): { position: Vec3; rotation: EulerGta; scale: Vec3 } {
  return {
    position: threeToGtaPosition(position),
    rotation: threeQuatToGtaEuler(quaternion),
    scale: [scale[0], scale[1], scale[2]],
  };
}

/** Basis matrix M (GTA -> Three). Exposed for tests/documentation. */
export const GTA_TO_THREE_BASIS: Mat3 = M;
export const THREE_TO_GTA_BASIS: Mat3 = M_INV;