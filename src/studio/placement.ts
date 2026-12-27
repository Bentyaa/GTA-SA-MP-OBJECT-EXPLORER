// Placement tools (P9-5): pure math/state shared by the view, the
// Three.js ghost/raycast layer, and headless tests.
//
// Placement points are GTA coordinates [x, y, z]. A click either hits
// a visible scene object's surface (exact hit point) or falls back to
// the grid plane z = 0. When translate snap is enabled, x/y snap to
// the configured step; z is never snapped, so a surface hit keeps its
// exact height. Rotation while placing is rz in 15-degree steps (R /
// Shift+R), wrapped to [0, 360).

import { cloneMaterials, type MaterialSlot } from "./material";
import type { SceneItem } from "./model";

export type PlacementPoint = [number, number, number];
export type PlacementSurface = "grid" | "object";

export interface PlacementHit {
  /** GTA point the object pivot will occupy (after snap). */
  point: PlacementPoint;
  /** GTA point before snap (exact raycast hit). */
  rawPoint: PlacementPoint;
  surface: PlacementSurface;
  /** Scene item whose surface was hit, null on the grid plane. */
  hitId: string | null;
}

export const PLACEMENT_ROTATE_STEP = 15;

function round6(value: number): number {
  const out = Math.round(value * 1e6) / 1e6;
  return out === 0 ? 0 : out;
}

/**
 * Applies translate snap to a placement point: x/y to the step grid,
 * z untouched (surface height stays exact). A null/invalid step or a
 * non-finite point returns the point unchanged (rounded), never NaN.
 */
export function snapPlacementPoint(
  point: PlacementPoint,
  snapStep: number | null,
): PlacementPoint {
  const [x, y, z] = point;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return [round6(x || 0), round6(y || 0), round6(z || 0)];
  }
  if (snapStep === null || !Number.isFinite(snapStep) || snapStep <= 0) {
    return [round6(x), round6(y), round6(z)];
  }
  return [
    round6(Math.round(x / snapStep) * snapStep),
    round6(Math.round(y / snapStep) * snapStep),
    round6(z),
  ];
}

/** Wraps an rz placement rotation to [0, 360). */
export function normalizePlacementRotation(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  const wrapped = ((degrees % 360) + 360) % 360;
  return round6(wrapped);
}

/** One R / Shift+R step from the current placement rotation. */
export function stepPlacementRotation(current: number, direction: 1 | -1): number {
  return normalizePlacementRotation(current + direction * PLACEMENT_ROTATE_STEP);
}

// ------------------------------------------------------------ replace model

export interface ReplaceModelTarget {
  entryName: string;
  modelId: number | null;
  modelName: string;
}

export interface ReplaceModelChange {
  id: string;
  before: ReplaceModelTarget & { materials: MaterialSlot[] };
  after: ReplaceModelTarget & { materials: MaterialSlot[] };
}

export interface ReplaceModelPlan {
  /** Null when the replace is refused (locked item / same entry). */
  change: ReplaceModelChange | null;
  /** Material slots kept because they exist on the new model. */
  keptSlots: number[];
  /** Material slots dropped (beyond the new model's material count,
   *  or the count is unknown so validity cannot be proven). */
  droppedSlots: number[];
  /** True when the new model's material count could not be read. */
  materialCountUnknown: boolean;
  error: string | null;
}

/**
 * Plans replacing one item's model (P9-5). Transform, instance name,
 * group, visibility, and lock are not part of the change, so they are
 * preserved by construction. Material slots survive only when the
 * slot index exists on the new model (slot < materialCount); the
 * rest are reported as dropped, never silently kept. A locked item
 * is refused here and again in ReplaceModelCommand.
 */
export function buildReplaceModelPlan(
  item: SceneItem,
  target: ReplaceModelTarget,
  materialCount: number | null,
): ReplaceModelPlan {
  const unknown = materialCount === null || !Number.isInteger(materialCount) || materialCount < 0;
  if (item.locked) {
    return {
      change: null,
      keptSlots: [],
      droppedSlots: [],
      materialCountUnknown: unknown,
      error: `"${item.instanceName}" terkunci — buka kunci (🔒) dulu untuk ganti model`,
    };
  }
  if (!target.entryName) {
    return {
      change: null,
      keptSlots: [],
      droppedSlots: [],
      materialCountUnknown: unknown,
      error: "Model tujuan kosong",
    };
  }
  if (target.entryName === item.entryName) {
    return {
      change: null,
      keptSlots: item.materials.map((m) => m.slot),
      droppedSlots: [],
      materialCountUnknown: unknown,
      error: `Model sudah ${target.entryName}`,
    };
  }
  const kept: MaterialSlot[] = [];
  const droppedSlots: number[] = [];
  for (const slot of cloneMaterials(item.materials)) {
    if (!unknown && slot.slot < (materialCount as number)) kept.push(slot);
    else droppedSlots.push(slot.slot);
  }
  return {
    change: {
      id: item.instanceId,
      before: {
        entryName: item.entryName,
        modelId: item.modelId,
        modelName: item.modelName,
        materials: cloneMaterials(item.materials),
      },
      after: {
        entryName: target.entryName,
        modelId: target.modelId,
        modelName: target.modelName,
        materials: kept,
      },
    },
    keptSlots: kept.map((m) => m.slot),
    droppedSlots,
    materialCountUnknown: unknown,
    error: null,
  };
}
