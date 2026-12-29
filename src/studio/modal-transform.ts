// Blender B2 modal transform: pure state machine + constraint math.
//
// G grab/move, R rotate, S scale. During the modal: X/Y/Z lock an
// axis, Shift+X/Y/Z lock the plane perpendicular to that axis, typed
// digits/minus/decimal give an exact value, Enter/left-click confirm,
// Esc/right-click cancel. This module owns no DOM and no scene: the
// view feeds it keys/mouse deltas, applies modalDelta() to the
// transform snapshot taken at modal start, and turns a confirm into
// one TransformCommand. Cancel simply re-applies the snapshot, so no
// undo entry and no partial change can exist.
//
// Value semantics (documented, deterministic):
// - grab numeric: world units along the locked axis; no axis = X;
//   plane = both plane axes equally.
// - rotate numeric: degrees added to rz (no axis), rx/ry/rz (axis),
//   or both plane rotation axes (plane).
// - scale numeric: factor (2 = double) on all axes (no axis), the
//   locked axis (axis; all axes when uniform-scale lock is on), or
//   both plane axes (plane).
// Mouse preview (no numeric typed): grab maps screen dx to +X and
// screen up to +Y at worldPerPixel, axis Z uses screen up; rotate
// uses horizontal drag at 0.5 deg/px; scale factor 1 + dx*0.005,
// clamped to >= 0.01 so a drag can never flip or zero an object.

import { gtaEulerToQuat, quatRotate } from "../lib/coords";
import type { TransformValues } from "./model";

/** P12-2 pivot mode for multi-selection modal rotate/scale. */
export type PivotMode = "median" | "individual";
export const PIVOT_MODE_LABELS: Record<PivotMode, string> = {
  median: "Median Point",
  individual: "Individual Origins",
};

export type ModalMode = "grab" | "rotate" | "scale";
export type ModalAxis = "x" | "y" | "z";

export interface ModalState {
  mode: ModalMode;
  /** Locked single axis, or null. Mutually exclusive with plane. */
  axis: ModalAxis | null;
  /** Excluded axis of the locked plane (Shift+X => YZ plane). */
  plane: ModalAxis | null;
  /** Typed numeric text, "" when the mouse drives the preview. */
  numeric: string;
  /** Screen-space mouse delta from modal start, in pixels. */
  mouseDx: number;
  mouseDy: number;
  /** P12-3 in-modal snap override (Ctrl toggles); null = follow prefs. */
  snapOverride: boolean | null;
}

export type ModalKeyAction = "none" | "confirm" | "cancel" | "invalid";

export interface ModalKeyResult {
  state: ModalState;
  action: ModalKeyAction;
  /** True when the key belongs to the modal (caller preventDefaults). */
  handled: boolean;
}

export function createModalState(mode: ModalMode): ModalState {
  return { mode, axis: null, plane: null, numeric: "", mouseDx: 0, mouseDy: 0, snapOverride: null };
}

const AXES: ModalAxis[] = ["x", "y", "z"];

/** Parse typed text; null for intermediate/invalid ("", "-", "."). */
export function parseModalNumber(text: string): number | null {
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * Feed one key into the modal. Pure: returns the next state.
 * G/R/S switch mode mid-modal (Blender behaviour), keeping the
 * constraint and typed value. Invalid numeric characters are
 * rejected (state unchanged, action "invalid") rather than stored.
 */
export function feedModalKey(
  state: ModalState,
  key: string,
  shiftKey = false,
  baseSnap = false,
): ModalKeyResult {
  const lower = key.toLowerCase();
  const done = (next: ModalState, action: ModalKeyAction = "none"): ModalKeyResult => ({
    state: next,
    action,
    handled: true,
  });
  if (lower === "control") {
    // P12-3: Ctrl toggles modal snap for this modal only (Blender
    // pattern); the persisted gizmo snap preference is untouched.
    return done({ ...state, snapOverride: !(state.snapOverride ?? baseSnap) });
  }
  if (lower === "escape") return done(state, "cancel");
  if (lower === "enter") return done(state, "confirm");
  if (lower === "g" || lower === "r" || lower === "s") {
    const mode: ModalMode = lower === "g" ? "grab" : lower === "r" ? "rotate" : "scale";
    return done({ ...state, mode });
  }
  if ((AXES as string[]).includes(lower)) {
    const axis = lower as ModalAxis;
    // Pressing the same constraint again clears it (Blender toggle).
    if (shiftKey) {
      return done({ ...state, axis: null, plane: state.plane === axis ? null : axis });
    }
    return done({ ...state, plane: null, axis: state.axis === axis ? null : axis });
  }
  if (lower === "backspace") {
    return done({ ...state, numeric: state.numeric.slice(0, -1) });
  }
  if (/^[0-9]$/.test(key)) {
    return done({ ...state, numeric: state.numeric + key });
  }
  if (key === "." || key === ",") {
    if (state.numeric.includes(".")) return { state, action: "invalid", handled: true };
    return done({ ...state, numeric: state.numeric + "." });
  }
  if (key === "-") {
    // Minus toggles the sign of the typed value (Blender behaviour);
    // with nothing typed yet it starts a negative number.
    const numeric = state.numeric.startsWith("-")
      ? state.numeric.slice(1)
      : `-${state.numeric}`;
    return done({ ...state, numeric });
  }
  return { state, action: "invalid", handled: false };
}

export interface ModalDelta {
  dx: number;
  dy: number;
  dz: number;
  drx: number;
  dry: number;
  drz: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
}

export const ZERO_MODAL_DELTA: ModalDelta = {
  dx: 0, dy: 0, dz: 0, drx: 0, dry: 0, drz: 0,
  scaleX: 1, scaleY: 1, scaleZ: 1,
};

/** Axes the current constraint acts on, for one value kind. */
function constrainedAxes(state: ModalState): ModalAxis[] {
  if (state.axis) return [state.axis];
  if (state.plane) return AXES.filter((a) => a !== state.plane);
  return [];
}

export interface ModalDeltaOptions {
  /** World units per screen pixel for mouse grab preview. */
  worldPerPixel?: number;
  /** P9-2 uniform-scale lock: axis scale applies to every axis. */
  uniformScale?: boolean;
  /**
   * P12-3 grid snap increments (same POS/ROT/SCL values as the gizmo
   * snap). Applies to mouse-driven preview only: a typed numeric
   * value is exact and is never snapped. Null/absent = no snap.
   */
  snap?: { translate: number; rotate: number; scale: number } | null;
}

/** Round to the nearest increment; invalid increment = unchanged. */
export function snapToIncrement(value: number, increment: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(increment) || increment <= 0) {
    return value;
  }
  const snapped = Math.round(value / increment) * increment;
  return snapped === 0 ? 0 : snapped;
}

/** Effective modal snap: in-modal Ctrl override wins over prefs. */
export function modalSnapEffective(state: ModalState, baseSnap: boolean): boolean {
  return state.snapOverride ?? baseSnap;
}

export function modalDelta(state: ModalState, options: ModalDeltaOptions = {}): ModalDelta {
  const delta: ModalDelta = { ...ZERO_MODAL_DELTA };
  const typed = parseModalNumber(state.numeric);
  const axes = constrainedAxes(state);

  if (state.mode === "grab") {
    if (typed !== null) {
      const targets = axes.length > 0 ? axes : ["x" as ModalAxis];
      for (const axis of targets) {
        if (axis === "x") delta.dx = typed;
        if (axis === "y") delta.dy = typed;
        if (axis === "z") delta.dz = typed;
      }
      return delta;
    }
    const wpp = options.worldPerPixel ?? 0.05;
    const moveX = state.mouseDx * wpp;
    const moveY = -state.mouseDy * wpp;
    if (state.axis === "x") delta.dx = moveX;
    else if (state.axis === "y") delta.dy = moveX;
    else if (state.axis === "z") delta.dz = moveY;
    else if (state.plane === "x") { delta.dy = moveX; delta.dz = moveY; }
    else if (state.plane === "y") { delta.dx = moveX; delta.dz = moveY; }
    else if (state.plane === "z") { delta.dx = moveX; delta.dy = moveY; }
    else { delta.dx = moveX; delta.dy = moveY; }
    if (options.snap) {
      delta.dx = snapToIncrement(delta.dx, options.snap.translate);
      delta.dy = snapToIncrement(delta.dy, options.snap.translate);
      delta.dz = snapToIncrement(delta.dz, options.snap.translate);
    }
    return delta;
  }

  if (state.mode === "rotate") {
    const degrees = typed !== null
      ? typed
      : options.snap
        ? snapToIncrement(state.mouseDx * 0.5, options.snap.rotate)
        : state.mouseDx * 0.5;
    const targets = axes.length > 0 ? axes : ["z" as ModalAxis];
    for (const axis of targets) {
      if (axis === "x") delta.drx = degrees;
      if (axis === "y") delta.dry = degrees;
      if (axis === "z") delta.drz = degrees;
    }
    return delta;
  }

  // scale
  const rawFactor = typed !== null
    ? typed
    : options.snap
      ? 1 + snapToIncrement(state.mouseDx * 0.005, options.snap.scale)
      : 1 + state.mouseDx * 0.005;
  const factor = Math.max(0.01, rawFactor);
  let targets = axes.length > 0 ? axes : AXES;
  if (options.uniformScale && state.axis) targets = AXES;
  for (const axis of targets) {
    if (axis === "x") delta.scaleX = factor;
    if (axis === "y") delta.scaleY = factor;
    if (axis === "z") delta.scaleZ = factor;
  }
  return delta;
}

/**
 * Apply a delta to one item's snapshot transform (Individual
 * Origins): rotation/scale act around the item's own pivot and its
 * position only changes by the grab delta.
 */
export function applyModalDelta(before: TransformValues, delta: ModalDelta): TransformValues {
  return {
    x: before.x + delta.dx,
    y: before.y + delta.dy,
    z: before.z + delta.dz,
    rx: before.rx + delta.drx,
    ry: before.ry + delta.dry,
    rz: before.rz + delta.drz,
    sx: before.sx * delta.scaleX,
    sy: before.sy * delta.scaleY,
    sz: before.sz * delta.scaleZ,
  };
}

export interface ModalIndicatorExtra {
  pivotMode?: PivotMode;
  /** Grid snap on/off effective for this modal (P12-3). */
  snap?: boolean;
  /** Surface snap toggle (scene geometry only, P10-8/P12-3). */
  surfaceSnap?: boolean;
}

/** Human indicator text, e.g. "Grab · sumbu X · 5.25". */
export function modalIndicatorText(
  state: ModalState,
  extra: ModalIndicatorExtra = {},
): string {
  const modeLabel =
    state.mode === "grab" ? "Grab (geser)" :
    state.mode === "rotate" ? "Rotate (putar)" : "Scale (skala)";
  const constraint = state.axis
    ? `sumbu ${state.axis.toUpperCase()}`
    : state.plane
      ? `bidang ${AXES.filter((a) => a !== state.plane).join("").toUpperCase()}`
      : "bebas";
  const value = state.numeric !== "" ? ` · ${state.numeric}` : "";
  const pivot = extra.pivotMode
    ? ` · pivot ${PIVOT_MODE_LABELS[extra.pivotMode]}`
    : "";
  const snapParts: string[] = [];
  if (extra.snap !== undefined) snapParts.push(`snap grid ${extra.snap ? "ON" : "off"}`);
  if (extra.surfaceSnap) snapParts.push("snap permukaan ON");
  const snap = snapParts.length > 0 ? ` · ${snapParts.join(" + ")} (Ctrl)` : "";
  return `${modeLabel} · ${constraint}${value}${pivot}${snap} · Enter/klik konfirmasi · Esc/klik kanan batal`;
}

export interface PivotPoint { x: number; y: number; z: number }

/**
 * P12-2 Median Point: arithmetic mean of the given snapshot
 * positions (Blender's median of object origins). The caller passes
 * only unlocked selected items, so locked objects never pull the
 * pivot. Empty input returns the origin.
 */
export function medianPivot(before: readonly TransformValues[]): PivotPoint {
  if (before.length === 0) return { x: 0, y: 0, z: 0 };
  let x = 0, y = 0, z = 0;
  for (const t of before) { x += t.x; y += t.y; z += t.z; }
  return { x: x / before.length, y: y / before.length, z: z / before.length };
}

/**
 * P12-2 apply with pivot mode. Grab is identical in both modes.
 * Median rotate: the position orbits the pivot by the delta
 * rotation (GTA ZXY Euler -> quaternion, same convention as the
 * renderer) while the item's own rotation gains the same degrees
 * as Individual Origins. Median scale: the position offset from
 * the pivot is multiplied per axis and the item's own scale gains
 * the same factor; the factor is clamped >= 0.01 by modalDelta, so
 * a typed negative factor can never flip or zero an item, and an
 * existing negative scale keeps its sign. Single item: pivot is
 * its own origin, so Median == Individual exactly.
 */
export function applyModalDeltaWithPivot(
  before: TransformValues,
  delta: ModalDelta,
  pivotMode: PivotMode,
  pivot: PivotPoint,
): TransformValues {
  const own = applyModalDelta(before, delta);
  if (pivotMode === "individual") return own;
  const rotating = delta.drx !== 0 || delta.dry !== 0 || delta.drz !== 0;
  const scaling = delta.scaleX !== 1 || delta.scaleY !== 1 || delta.scaleZ !== 1;
  if (!rotating && !scaling) return own;
  let ox = before.x - pivot.x;
  let oy = before.y - pivot.y;
  let oz = before.z - pivot.z;
  if (scaling) {
    ox *= delta.scaleX;
    oy *= delta.scaleY;
    oz *= delta.scaleZ;
  }
  if (rotating) {
    const q = gtaEulerToQuat(delta.drx, delta.dry, delta.drz);
    [ox, oy, oz] = quatRotate(q, [ox, oy, oz]);
  }
  return {
    ...own,
    x: pivot.x + ox + delta.dx,
    y: pivot.y + oy + delta.dy,
    z: pivot.z + oz + delta.dz,
  };
}
