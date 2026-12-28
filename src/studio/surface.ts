// Drop to surface + gizmo surface snap (P10-8): pure planning math
// shared by the view, the Three.js raycast layer, and headless tests.
//
// "Surface" here is honest editor geometry only: the visible mesh of
// scene objects (locked ones included — they are physical) or the
// grid plane z = 0. It is NOT real GTA ground; the app has no GTA
// terrain collision in the viewport and never claims it does.
//
// Drop semantics (stated in the UI):
//  * Each selected item drops independently: its pivot lands on the
//    highest surface at or below the pivot (within epsilon), or on
//    grid z = 0 when nothing is below and the pivot is above 0.
//  * Other selected items are excluded as surfaces, so a stacked
//    selection does not land on itself/friends.
//  * Locked items are skipped and counted; TransformCommand skips
//    them again. Items already resting (within epsilon) do not
//    change, and an item below grid with nothing under it is never
//    raised — drop only lowers.
//  * The whole batch is one TransformCommand = one undo.
//
// Gizmo surface snap (toggle, default off so the drag feel Bent
// approved does not change): while translate-dragging on a
// horizontal axis, the anchor pivot sticks to the surface under it.
// Dragging on the vertical axis (Three Y = GTA Z) never snaps, so
// the user can always lift the object off a surface first.

import type { SceneItem, TransformValues } from "./model";
import { transformOf } from "./model";

export type SurfaceKind = "object" | "grid";

export interface SurfaceHit {
  /** GTA z of the surface under the pivot. */
  z: number;
  surface: SurfaceKind;
  /** Scene item whose mesh was hit, null on the grid plane. */
  hitId: string | null;
}

/** Resting tolerance: |pivot z - surface z| <= this counts as resting. */
export const SURFACE_EPSILON = 0.001;

function round6(value: number): number {
  const out = Math.round(value * 1e6) / 1e6;
  return out === 0 ? 0 : out;
}

/**
 * Chooses the surface a downward ray should land on from raw hit
 * heights at (x, y): the highest hit at or below pivotZ + epsilon.
 * Hits above that (a roof over the pivot) are ignored — drop never
 * raises an item onto a surface above it. Falls back to grid z = 0
 * only when the pivot is above the grid; below grid with no hit
 * returns null (nothing to drop onto, never raised).
 */
export function chooseDropSurface(
  hits: readonly SurfaceHit[],
  pivotZ: number,
): SurfaceHit | null {
  if (!Number.isFinite(pivotZ)) return null;
  let best: SurfaceHit | null = null;
  for (const hit of hits) {
    if (!Number.isFinite(hit.z)) continue;
    if (hit.z > pivotZ + SURFACE_EPSILON) continue;
    if (!best || hit.z > best.z) best = hit;
  }
  if (best) return { z: round6(best.z), surface: best.surface, hitId: best.hitId };
  if (pivotZ > SURFACE_EPSILON) return { z: 0, surface: "grid", hitId: null };
  if (pivotZ >= -SURFACE_EPSILON) return { z: 0, surface: "grid", hitId: null };
  return null;
}

export interface DropChange {
  id: string;
  before: TransformValues;
  after: TransformValues;
  surface: SurfaceKind;
  hitId: string | null;
}

export interface DropPlan {
  changes: DropChange[];
  /** Selected ids already resting on their surface (unchanged). */
  restingIds: string[];
  /** Selected ids skipped because locked (counted for the toast). */
  lockedSkippedIds: string[];
  /** Selected ids with no surface below (below grid, unchanged). */
  noSurfaceIds: string[];
}

/**
 * Plans a drop for the given items. `surfaceFor` supplies the raw
 * downward-ray hits at an item's pivot (the Three layer excludes
 * every selected id, the grid shader, and RemoveBuilding markers);
 * this planner applies the honest choice + resting/locked rules.
 * Only z changes — x/y/rotation/scale are preserved exactly.
 */
export function buildDropPlan(
  items: readonly SceneItem[],
  surfaceFor: (item: SceneItem) => readonly SurfaceHit[],
): DropPlan {
  const plan: DropPlan = {
    changes: [],
    restingIds: [],
    lockedSkippedIds: [],
    noSurfaceIds: [],
  };
  for (const item of items) {
    if (item.locked) {
      plan.lockedSkippedIds.push(item.instanceId);
      continue;
    }
    const hit = chooseDropSurface(surfaceFor(item), item.z);
    if (!hit) {
      plan.noSurfaceIds.push(item.instanceId);
      continue;
    }
    if (Math.abs(item.z - hit.z) <= SURFACE_EPSILON) {
      plan.restingIds.push(item.instanceId);
      continue;
    }
    const before = transformOf(item);
    plan.changes.push({
      id: item.instanceId,
      before,
      after: { ...before, z: hit.z },
      surface: hit.surface,
      hitId: hit.hitId,
    });
  }
  return plan;
}

/**
 * Whether a gizmo drag should surface-snap right now. Only the
 * translate mode with the toggle on, and only on horizontal axes:
 * TransformControls axis names are Three axes, where Y is GTA Z
 * (vertical). Any axis string containing "Y" (Y, XY, YZ, XYZ) is a
 * lift and never snaps; X/Z/XZ plane drags snap. Unknown/null axis
 * (no drag) never snaps.
 */
export function shouldSurfaceSnap(
  enabled: boolean,
  mode: string,
  axis: string | null | undefined,
): boolean {
  if (!enabled || mode !== "translate" || !axis) return false;
  return !axis.includes("Y");
}

/**
 * Anchor z after a snapped horizontal drag: the chosen surface
 * under the anchor, or the anchor's current z when there is no
 * surface to stick to (below grid) — snap never invents a height.
 */
export function snappedAnchorZ(
  hits: readonly SurfaceHit[],
  anchorZ: number,
): number {
  const hit = chooseDropSurface(hits, anchorZ);
  return hit ? hit.z : round6(anchorZ);
}
