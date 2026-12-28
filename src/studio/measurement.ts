// Measurement tool (Phase 10 P10-12): pure math/state for the
// two-point distance tool. Points are GTA coordinates [x, y, z]
// (X east, Y north, Z up). A measurement is viewport-only state: it
// never enters the scene document, undo history, autosave draft, or
// Pawn export, and measuring never mutates an object (locked or
// otherwise) or the selection.
//
// Click flow: first click sets A, second sets B (distance + per-axis
// delta shown), a third click starts a fresh measurement at that
// point. Esc / leaving the mode clears everything. Hover preview
// (A to cursor) is display state only and never commits a point.

export type MeasurePoint = [number, number, number];
export type MeasureSurface = "grid" | "object";

export interface MeasureHit {
  /** Exact GTA raycast point (never snapped). */
  point: MeasurePoint;
  surface: MeasureSurface;
  /** Scene item whose surface was hit, null on the grid plane. */
  hitId: string | null;
}

export interface Measurement {
  a: MeasurePoint;
  b: MeasurePoint;
  /** Signed per-axis delta B - A. */
  delta: MeasurePoint;
  /** Absolute per-axis delta. */
  absDelta: MeasurePoint;
  /** Straight-line 3D distance. */
  distance: number;
  /** Ground-plane (XY) distance. */
  horizontal: number;
}

export interface MeasureState {
  a: MeasureHit | null;
  b: MeasureHit | null;
}

export const EMPTY_MEASURE_STATE: MeasureState = { a: null, b: null };

function round6(value: number): number {
  const out = Math.round(value * 1e6) / 1e6;
  return out === 0 ? 0 : out;
}

export function isFiniteMeasurePoint(point: readonly number[]): boolean {
  return (
    point.length === 3 &&
    point.every((value) => typeof value === "number" && Number.isFinite(value))
  );
}

/** Defensive copy with -0 normalised; null for non-finite input. */
export function normalizeMeasureHit(hit: MeasureHit | null): MeasureHit | null {
  if (!hit || !isFiniteMeasurePoint(hit.point)) return null;
  return {
    point: [round6(hit.point[0]), round6(hit.point[1]), round6(hit.point[2])],
    surface: hit.surface === "object" ? "object" : "grid",
    hitId: hit.surface === "object" ? hit.hitId : null,
  };
}

/**
 * Distance + per-axis delta between two GTA points, or null when
 * either point is non-finite (never NaN, never a fabricated zero).
 */
export function measureBetween(
  a: MeasurePoint,
  b: MeasurePoint,
): Measurement | null {
  if (!isFiniteMeasurePoint(a) || !isFiniteMeasurePoint(b)) return null;
  const delta: MeasurePoint = [
    round6(b[0] - a[0]),
    round6(b[1] - a[1]),
    round6(b[2] - a[2]),
  ];
  return {
    a: [round6(a[0]), round6(a[1]), round6(a[2])],
    b: [round6(b[0]), round6(b[1]), round6(b[2])],
    delta,
    absDelta: [Math.abs(delta[0]), Math.abs(delta[1]), Math.abs(delta[2])],
    distance: round6(Math.hypot(delta[0], delta[1], delta[2])),
    horizontal: round6(Math.hypot(delta[0], delta[1])),
  };
}

/**
 * One committed click. A -> B -> fresh A at the third click. An
 * invalid hit leaves the state untouched (same object identity is
 * not guaranteed; the values are).
 */
export function nextMeasureState(state: MeasureState, hit: MeasureHit): MeasureState {
  const clean = normalizeMeasureHit(hit);
  if (!clean) return { a: state.a, b: state.b };
  if (!state.a || state.b) return { a: clean, b: null };
  return { a: state.a, b: clean };
}

/** Measurement for a completed state, else null. */
export function stateMeasurement(state: MeasureState): Measurement | null {
  if (!state.a || !state.b) return null;
  return measureBetween(state.a.point, state.b.point);
}

function fmt(value: number): string {
  return value.toFixed(3);
}

function fmtSigned(value: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(3)}`;
}

/**
 * Exact label shown in the viewport and status bar, e.g.
 * "Jarak 13.000 · ΔX +3.000 ΔY +4.000 ΔZ +12.000".
 */
export function formatMeasurement(measurement: Measurement): string {
  const [dx, dy, dz] = measurement.delta;
  return (
    `Jarak ${fmt(measurement.distance)} · ` +
    `ΔX ${fmtSigned(dx)} ΔY ${fmtSigned(dy)} ΔZ ${fmtSigned(dz)}`
  );
}

/** Status text for every state (idle prompt, A set, complete). */
export function formatMeasureState(state: MeasureState): string {
  const done = stateMeasurement(state);
  if (done) return `Mode Ukur · ${formatMeasurement(done)} · klik mulai ukur baru · Esc keluar`;
  if (state.a) {
    const [x, y, z] = state.a.point;
    return (
      `Mode Ukur · titik A (${fmt(x)}, ${fmt(y)}, ${fmt(z)}) · ` +
      "klik titik B · Esc keluar"
    );
  }
  return "Mode Ukur · klik titik A (permukaan objek/grid) · Esc keluar";
}
