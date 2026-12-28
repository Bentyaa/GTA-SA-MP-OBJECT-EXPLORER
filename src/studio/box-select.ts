// Box select criteria (P10-3), pure and headless-testable.
//
// Honest criterion, stated in the UI: an object is selected when its
// projected PIVOT (instance origin) lies inside the drag rectangle —
// not its full bounding box. Locked and invisible objects are never
// selected (P9-1 lock invariant). Selection changes are view state:
// they never enter undo history and never mutate objects.

export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Normalize a drag from (x1,y1) to (x2,y2) in client pixels. */
export function normalizeRect(x1: number, y1: number, x2: number, y2: number): ScreenRect {
  return {
    left: Math.min(x1, x2),
    top: Math.min(y1, y2),
    right: Math.max(x1, x2),
    bottom: Math.max(y1, y2),
  };
}

export function pointInRect(x: number, y: number, rect: ScreenRect): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

export interface ProjectedPivot {
  id: string;
  /** Client-pixel position of the pivot; null = behind the camera. */
  x: number | null;
  y: number | null;
  locked: boolean;
  visible: boolean;
}

/**
 * Ids whose projected pivot falls inside the rectangle, in document
 * order. Locked/invisible/behind-camera pivots are skipped. Linear
 * scan: 5,000 pivots project+test in well under a frame budget (the
 * projection itself is the caller's one matrix multiply per item).
 */
export function boxSelectIds(pivots: ProjectedPivot[], rect: ScreenRect): string[] {
  const ids: string[] = [];
  for (const pivot of pivots) {
    if (pivot.locked || !pivot.visible) continue;
    if (pivot.x === null || pivot.y === null) continue;
    if (!Number.isFinite(pivot.x) || !Number.isFinite(pivot.y)) continue;
    if (pointInRect(pivot.x, pivot.y, rect)) ids.push(pivot.id);
  }
  return ids;
}

/**
 * Combine a box result with the previous selection. Replace is the
 * default; additive (Shift/Ctrl held) unions without duplicates,
 * preserving previous order then new ids in document order.
 */
export function combineBoxSelection(
  previous: string[],
  boxed: string[],
  additive: boolean,
): string[] {
  if (!additive) return [...boxed];
  const seen = new Set(previous);
  const next = [...previous];
  for (const id of boxed) {
    if (!seen.has(id)) {
      seen.add(id);
      next.push(id);
    }
  }
  return next;
}
