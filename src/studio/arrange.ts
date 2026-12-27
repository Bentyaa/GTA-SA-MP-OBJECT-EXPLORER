// P9-3 Arrangement Tools — pure align / distribute / mirror / array math.
//
// Everything here is DOM-free so scripts/test-arrange.mjs can lock the
// exact numbers headless. The view (src/views/studio.ts) turns the
// returned changes into ONE TransformCommand (align/distribute/mirror)
// or ONE AddItemsCommand (array), so every operation is a single undo
// step regardless of how many objects it touches.
//
// Locked items (P9-1) are excluded twice over: they never produce a
// change AND they never contribute to the reference values (align
// target, distribute endpoints, mirror centroid, array sources). A
// locked object sitting at x=1000 must not drag an align-max target
// to 1000 — the caller reports how many locked items were skipped.
//
// All coordinates are GTA space (X east, Y north, Z up; rx/ry/rz
// degrees, intrinsic ZXY — see src/lib/coords.ts). Align/distribute
// work on item positions (pivots), not bounding boxes: the studio has
// no reliable per-item bbox in the document model, and pivot align is
// what fence/lamp/wall rows need. That limitation is stated in the UI
// tooltip and the P9-3 report, not hidden.
//
// Mirror honesty: reflecting across a plane is an improper transform.
// Position mirrors across the plane through the unlocked centroid.
// Rotation becomes R' = F·R·F (F = reflection matrix), which is a
// proper rotation, and the scale sign on the mirror axis flips, so
// the preview mesh truly mirrors (chirality included). Scale is
// preview-only and is NOT exported to Pawn, so the exported rotation
// alone cannot reproduce the mirrored chirality in SA-MP — the report
// and UI say so instead of pretending otherwise.

import {
  gtaEulerToMat3,
  gtaEulerToQuat,
  mat3Multiply,
  quatMultiply,
  quatNormalize,
  quatToGtaEuler,
  type Mat3,
  type Quat,
} from "../lib/coords";
import { transformOf, type SceneItem, type TransformValues } from "./model";
import { TRANSFORM_EPS, type BatchTransformChange } from "./transform-edit";

export type ArrangeAxis = "x" | "y" | "z";
export type AlignMode = "min" | "center" | "max";

export interface ArrangeResult {
  /** Per-item changes for one TransformCommand; empty = no undo step. */
  changes: BatchTransformChange[];
  /** Unlocked items that took part (the reference set). */
  usedIds: string[];
  /** Locked items in the input, excluded from change and reference. */
  lockedSkippedIds: string[];
  /** Align target / mirror plane coordinate on the axis, when defined. */
  reference: number | null;
}

function splitLocked(items: readonly SceneItem[]): {
  unlocked: SceneItem[];
  lockedSkippedIds: string[];
} {
  const unlocked: SceneItem[] = [];
  const lockedSkippedIds: string[] = [];
  for (const item of items) {
    if (item.locked) lockedSkippedIds.push(item.instanceId);
    else unlocked.push(item);
  }
  return { unlocked, lockedSkippedIds };
}

function transformsEqual(a: TransformValues, b: TransformValues): boolean {
  return (Object.keys(a) as (keyof TransformValues)[]).every(
    (key) => Math.abs(a[key] - b[key]) <= TRANSFORM_EPS,
  );
}

function changeFor(item: SceneItem, after: TransformValues): BatchTransformChange | null {
  const before = transformOf(item);
  if (transformsEqual(before, after)) return null;
  return { id: item.instanceId, before, after };
}

/**
 * Align unlocked items on one axis to the min / center (mean of the
 * extremes) / max of their own positions on that axis. Only that one
 * coordinate changes; rotation, scale, and the other axes are kept.
 * Needs at least 2 unlocked items.
 */
export function buildAlignChanges(
  items: readonly SceneItem[],
  axis: ArrangeAxis,
  mode: AlignMode,
): ArrangeResult {
  const { unlocked, lockedSkippedIds } = splitLocked(items);
  const usedIds = unlocked.map((item) => item.instanceId);
  if (unlocked.length < 2) {
    return { changes: [], usedIds, lockedSkippedIds, reference: null };
  }
  const values = unlocked.map((item) => item[axis]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const reference = mode === "min" ? min : mode === "max" ? max : (min + max) / 2;
  const changes: BatchTransformChange[] = [];
  for (const item of unlocked) {
    const after = transformOf(item);
    after[axis] = reference;
    const change = changeFor(item, after);
    if (change) changes.push(change);
  }
  return { changes, usedIds, lockedSkippedIds, reference };
}

/**
 * Distribute unlocked items evenly along one axis: sorted by that
 * coordinate (document order breaks ties, stable), the two extremes
 * stay fixed and every item between them lands on an equal step.
 * Needs at least 3 unlocked items; with 2 there is nothing between
 * the endpoints to move.
 */
export function buildDistributeChanges(
  items: readonly SceneItem[],
  axis: ArrangeAxis,
): ArrangeResult {
  const { unlocked, lockedSkippedIds } = splitLocked(items);
  const usedIds = unlocked.map((item) => item.instanceId);
  if (unlocked.length < 3) {
    return { changes: [], usedIds, lockedSkippedIds, reference: null };
  }
  const sorted = unlocked
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item[axis] - b.item[axis] || a.index - b.index)
    .map((entry) => entry.item);
  const first = sorted[0][axis];
  const last = sorted[sorted.length - 1][axis];
  const step = (last - first) / (sorted.length - 1);
  const changes: BatchTransformChange[] = [];
  sorted.forEach((item, i) => {
    const after = transformOf(item);
    after[axis] = first + step * i;
    const change = changeFor(item, after);
    if (change) changes.push(change);
  });
  return { changes, usedIds, lockedSkippedIds, reference: step };
}

const AXIS_INDEX: Record<ArrangeAxis, number> = { x: 0, y: 1, z: 2 };
const SCALE_KEY: Record<ArrangeAxis, "sx" | "sy" | "sz"> = { x: "sx", y: "sy", z: "sz" };

function reflectionMat3(axis: ArrangeAxis): Mat3 {
  const m: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const i = AXIS_INDEX[axis];
  m[i * 3 + i] = -1;
  return m;
}

/** Standard rotation-matrix -> quaternion (x, y, z, w). */
function mat3ToQuat(m: Mat3): Quat {
  const trace = m[0] + m[4] + m[8];
  let q: Quat;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [(m[7] - m[5]) / s, (m[2] - m[6]) / s, (m[3] - m[1]) / s, s / 4];
  } else if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    q = [s / 4, (m[1] + m[3]) / s, (m[2] + m[6]) / s, (m[7] - m[5]) / s];
  } else if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    q = [(m[1] + m[3]) / s, s / 4, (m[5] + m[7]) / s, (m[2] - m[6]) / s];
  } else {
    const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
    q = [(m[2] + m[6]) / s, (m[5] + m[7]) / s, s / 4, (m[3] - m[1]) / s];
  }
  return quatNormalize(q);
}

/**
 * Mirror unlocked items across the plane perpendicular to `axis`
 * through their centroid (mean position). Position on the axis
 * reflects; rotation becomes F·R·F in GTA ZXY convention; the scale
 * sign on the mirror axis flips so the preview mesh truly mirrors.
 * One unlocked item mirrors in place (position kept, rotation/scale
 * flipped). Mirroring twice returns the original transform.
 */
export function buildMirrorChanges(
  items: readonly SceneItem[],
  axis: ArrangeAxis,
): ArrangeResult {
  const { unlocked, lockedSkippedIds } = splitLocked(items);
  const usedIds = unlocked.map((item) => item.instanceId);
  if (unlocked.length === 0) {
    return { changes: [], usedIds, lockedSkippedIds, reference: null };
  }
  const centroid =
    unlocked.reduce((sum, item) => sum + item[axis], 0) / unlocked.length;
  const f = reflectionMat3(axis);
  const changes: BatchTransformChange[] = [];
  for (const item of unlocked) {
    const after = transformOf(item);
    after[axis] = 2 * centroid - item[axis];
    const mirrored = mat3Multiply(mat3Multiply(f, gtaEulerToMat3(item.rx, item.ry, item.rz)), f);
    const [rx, ry, rz] = quatToGtaEuler(mat3ToQuat(mirrored));
    after.rx = rx;
    after.ry = ry;
    after.rz = rz;
    after[SCALE_KEY[axis]] = -item[SCALE_KEY[axis]];
    const change = changeFor(item, after);
    if (change) changes.push(change);
  }
  return { changes, usedIds, lockedSkippedIds, reference: centroid };
}

export interface ArrayOptions {
  /** Number of copies per source item (the original stays). 1..MAX. */
  count: number;
  /** Position offset added per step, GTA units. */
  offset: { x: number; y: number; z: number };
  /**
   * Rotation offset per step, degrees GTA ZXY. Composed as a world
   * rotation q_step^k · q_source (not Euler addition), so a fence
   * array with rz=15 turns each copy 15° further around Z.
   */
  rotationOffset?: { rx: number; ry: number; rz: number };
}

export interface ArrayCopySpec {
  sourceId: string;
  /** 1-based step: copy k sits at source + k·offset. */
  step: number;
  transform: TransformValues;
}

export interface ArrayResult {
  copies: ArrayCopySpec[];
  usedIds: string[];
  lockedSkippedIds: string[];
  /** Set when the request was refused; copies is empty then. */
  error: string | null;
}

/** Hard cap so one array cannot freeze the editor or explode a scene. */
export const ARRAY_MAX_COPIES_TOTAL = 2000;
export const ARRAY_MAX_COUNT = 500;

/**
 * Linear array: for every unlocked source, `count` copies at
 * source + k·offset with rotation q_step^k · q_source and the
 * source scale. The view clones name/materials/group from the
 * source; locked sources produce no copies and are reported.
 * Invalid counts/offsets and over-cap requests are refused whole —
 * never partially applied.
 */
export function buildArrayCopies(
  items: readonly SceneItem[],
  options: ArrayOptions,
): ArrayResult {
  const { unlocked, lockedSkippedIds } = splitLocked(items);
  const usedIds = unlocked.map((item) => item.instanceId);
  const refuse = (error: string): ArrayResult => ({
    copies: [],
    usedIds,
    lockedSkippedIds,
    error,
  });

  const { count, offset } = options;
  const rotationOffset = options.rotationOffset ?? { rx: 0, ry: 0, rz: 0 };
  if (!Number.isInteger(count) || count < 1 || count > ARRAY_MAX_COUNT) {
    return refuse(`Jumlah salinan harus bilangan bulat 1–${ARRAY_MAX_COUNT}`);
  }
  const finite = [offset.x, offset.y, offset.z, rotationOffset.rx, rotationOffset.ry, rotationOffset.rz];
  if (!finite.every((value) => Number.isFinite(value))) {
    return refuse("Offset array harus angka berhingga");
  }
  if (unlocked.length === 0) {
    return refuse("Tidak ada objek tidak terkunci yang dipilih");
  }
  if (unlocked.length * count > ARRAY_MAX_COPIES_TOTAL) {
    return refuse(
      `Array ${unlocked.length} objek × ${count} salinan melebihi batas ${ARRAY_MAX_COPIES_TOTAL} salinan`,
    );
  }

  const qStep = gtaEulerToQuat(rotationOffset.rx, rotationOffset.ry, rotationOffset.rz);
  const copies: ArrayCopySpec[] = [];
  for (const item of unlocked) {
    const qSource = gtaEulerToQuat(item.rx, item.ry, item.rz);
    let qPower: Quat = [0, 0, 0, 1];
    for (let step = 1; step <= count; step += 1) {
      qPower = quatNormalize(quatMultiply(qStep, qPower));
      const [rx, ry, rz] = quatToGtaEuler(quatNormalize(quatMultiply(qPower, qSource)));
      copies.push({
        sourceId: item.instanceId,
        step,
        transform: {
          x: item.x + offset.x * step,
          y: item.y + offset.y * step,
          z: item.z + offset.z * step,
          rx,
          ry,
          rz,
          sx: item.sx,
          sy: item.sy,
          sz: item.sz,
        },
      });
    }
  }
  return { copies, usedIds, lockedSkippedIds, error: null };
}
