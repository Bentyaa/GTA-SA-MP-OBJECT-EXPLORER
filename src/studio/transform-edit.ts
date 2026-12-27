// P9-2 Advanced Transform — pure batch-edit math for the inspector,
// keyboard nudge, reset, and uniform-scale lock.
//
// Everything here is DOM-free so scripts/test-transform.mjs can lock the
// exact numbers headless. The view (src/views/studio.ts) turns the
// returned changes into ONE TransformCommand, so a batch edit of any
// size is a single undo step. Locked items (P9-1) are skipped here as
// well as in TransformCommand itself: a locked item in the input list
// never produces a change.
//
// Mixed-value rule: a field shared by several items shows the common
// value only when every item agrees (within EPS); otherwise it is
// "mixed" and the inspector shows "—". Editing a mixed field applies
// the typed value to every unlocked item; leaving it untouched (empty
// or invalid input) changes nothing — mixed values are never silently
// overwritten.

import { transformOf, type SceneItem, type TransformValues } from "./model";

export type TransformKey = keyof TransformValues;
export type TransformPart = "pos" | "rot" | "scale";

export const TRANSFORM_PART_KEYS: Record<TransformPart, TransformKey[]> = {
  pos: ["x", "y", "z"],
  rot: ["rx", "ry", "rz"],
  scale: ["sx", "sy", "sz"],
};

export const TRANSFORM_EPS = 1e-4;
/** Same floor the single-object inspector has always enforced. */
export const MIN_SCALE_ABS = 0.001;

export interface CommonValue {
  /** True when items disagree; the inspector renders "—". */
  mixed: boolean;
  /** The shared value, or null when mixed / no items. */
  value: number | null;
}

export function commonTransformValues(
  items: readonly SceneItem[],
): Record<TransformKey, CommonValue> {
  const out = {} as Record<TransformKey, CommonValue>;
  const keys = Object.keys(TRANSFORM_PART_KEYS).flatMap(
    (part) => TRANSFORM_PART_KEYS[part as TransformPart],
  );
  for (const key of keys) {
    if (items.length === 0) {
      out[key] = { mixed: false, value: null };
      continue;
    }
    const first = items[0][key];
    const mixed = items.some((item) => Math.abs(item[key] - first) > TRANSFORM_EPS);
    out[key] = mixed ? { mixed: true, value: null } : { mixed: false, value: first };
  }
  return out;
}

/**
 * Parse an inspector field. Empty, whitespace, or non-finite input is
 * "no edit" (null) — crucial for mixed fields, where clearing the box
 * must not push 0 into every object.
 */
export function parseTransformInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function clampScale(value: number): number {
  if (Math.abs(value) >= MIN_SCALE_ABS) return value;
  return value < 0 ? -MIN_SCALE_ABS : MIN_SCALE_ABS;
}

export interface BatchTransformChange {
  id: string;
  before: TransformValues;
  after: TransformValues;
}

export interface BatchEditOptions {
  /**
   * Keys whose patch value is a delta added to each item's own value
   * (relative Δ position mode) instead of an absolute assignment.
   */
  relativeKeys?: ReadonlySet<TransformKey>;
  /**
   * Uniform-scale lock: editing one scale axis scales the other two
   * axes of the same item by the same factor, preserving proportions.
   * Only meaningful for absolute scale edits; a relative scale patch
   * with uniform on still applies proportionally from the edited axis.
   */
  uniformScale?: boolean;
}

function transformsEqual(a: TransformValues, b: TransformValues): boolean {
  return (Object.keys(a) as TransformKey[]).every(
    (key) => Math.abs(a[key] - b[key]) <= TRANSFORM_EPS,
  );
}

/**
 * Build the per-item changes for one inspector field edit (or any
 * partial patch) across a selection. Only keys present in `patch` are
 * touched (plus the other scale axes under uniform lock); every other
 * field of every item keeps its own value. Locked items and no-op
 * results produce no change, so an all-locked or unchanged batch is
 * an empty list and the caller records no undo step.
 */
export function buildBatchTransformChanges(
  items: readonly SceneItem[],
  patch: Partial<TransformValues>,
  options: BatchEditOptions = {},
): BatchTransformChange[] {
  const relative = options.relativeKeys ?? new Set<TransformKey>();
  const patchKeys = (Object.keys(patch) as TransformKey[]).filter(
    (key) => patch[key] !== undefined && Number.isFinite(patch[key]),
  );
  if (patchKeys.length === 0) return [];

  const changes: BatchTransformChange[] = [];
  for (const item of items) {
    if (item.locked) continue;
    const before = transformOf(item);
    const after: TransformValues = { ...before };

    for (const key of patchKeys) {
      const raw = patch[key] as number;
      after[key] = relative.has(key) ? before[key] + raw : raw;
    }

    if (options.uniformScale) {
      // The first edited scale axis drives the factor for this item.
      const driver = TRANSFORM_PART_KEYS.scale.find((key) => patchKeys.includes(key));
      if (driver && Math.abs(before[driver]) > TRANSFORM_EPS) {
        const target = clampScale(after[driver]);
        const factor = target / before[driver];
        for (const key of TRANSFORM_PART_KEYS.scale) {
          after[key] = clampScale(before[key] * factor);
        }
      }
    }

    for (const key of TRANSFORM_PART_KEYS.scale) {
      if (patchKeys.includes(key) || options.uniformScale) {
        after[key] = clampScale(after[key]);
      }
    }

    if (!transformsEqual(before, after)) {
      changes.push({ id: item.instanceId, before, after });
    }
  }
  return changes;
}

/**
 * Reset one transform part for a selection: position/rotation to 0,
 * scale to 1. Locked items and already-reset items produce no change.
 */
export function buildResetChanges(
  items: readonly SceneItem[],
  part: TransformPart,
): BatchTransformChange[] {
  const patch: Partial<TransformValues> = {};
  for (const key of TRANSFORM_PART_KEYS[part]) {
    patch[key] = part === "scale" ? 1 : 0;
  }
  return buildBatchTransformChanges(items, patch);
}

export type NudgeKey =
  | "arrowleft"
  | "arrowright"
  | "arrowup"
  | "arrowdown"
  | "pageup"
  | "pagedown";

const NUDGE_AXES: Record<NudgeKey, { key: "x" | "y" | "z"; sign: 1 | -1 }> = {
  arrowleft: { key: "x", sign: -1 },
  arrowright: { key: "x", sign: 1 },
  // GTA Y points north: ArrowUp moves +Y, ArrowDown -Y.
  arrowup: { key: "y", sign: 1 },
  arrowdown: { key: "y", sign: -1 },
  pageup: { key: "z", sign: 1 },
  pagedown: { key: "z", sign: -1 },
};

export function isNudgeKey(key: string): key is NudgeKey {
  return key in NUDGE_AXES;
}

/**
 * Nudge delta for one key press. The base step is the configured snap
 * translate step (prefs.snapTranslate) whether or not gizmo snapping
 * is enabled — nudge always needs a defined step, and the snap step is
 * the one the mapper already configured. Shift = ×10 (coarse),
 * Alt = ×0.1 (fine); both together cancel to ×1.
 */
export function nudgeDelta(
  key: NudgeKey,
  step: number,
  modifiers: { shiftKey?: boolean; altKey?: boolean } = {},
): Partial<TransformValues> {
  const axis = NUDGE_AXES[key];
  const base = Number.isFinite(step) && step > 0 ? step : 1;
  const factor = (modifiers.shiftKey ? 10 : 1) * (modifiers.altKey ? 0.1 : 1);
  return { [axis.key]: axis.sign * base * factor };
}

/** Nudge a selection: relative position delta, locked items skipped. */
export function buildNudgeChanges(
  items: readonly SceneItem[],
  key: NudgeKey,
  step: number,
  modifiers: { shiftKey?: boolean; altKey?: boolean } = {},
): BatchTransformChange[] {
  const delta = nudgeDelta(key, step, modifiers);
  return buildBatchTransformChanges(items, delta, {
    relativeKeys: new Set(Object.keys(delta) as TransformKey[]),
  });
}
