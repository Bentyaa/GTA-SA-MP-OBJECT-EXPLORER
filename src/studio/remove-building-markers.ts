// RemoveBuilding 3D markers (P10-5): pure layout shared by the
// Three.js instanced-sphere layer and headless tests.
//
// A marker is a translucent sphere at the entry's GTA position with
// scale = the entry radius exactly, so what the user sees is the
// volume RemoveBuildingForPlayer actually clears. The only
// exception is a tiny visual floor: a radius below
// REMOVE_BUILDING_MARKER_MIN_RADIUS (e.g. the 0.25-style entries are
// above it, a 0.01 entry is not) is drawn at the floor so it stays
// visible/clickable; the stored/exported radius never changes.
//
// Markers are not scene objects: they never enter selection, undo
// history, or Pawn export, and object picking always wins over a
// marker (see Studio3D.onPointerUp). Entry validity for export
// (modelId range, Pawn float bounds) stays in pawn.ts
// removeBuildingSkipReason; a marker only needs a finite centre and
// a positive radius, so modelId is carried but not judged here.

/** One RemoveBuildingForPlayer entry (structurally SceneRemoveBuilding). */
export interface RemoveBuildingMarkerEntry {
  modelId: number;
  x: number;
  y: number;
  z: number;
  radius: number;
}

/** Marker sphere colour (orange-red, distinct from selection cyan). */
export const REMOVE_BUILDING_MARKER_COLOR = 0xff5a26;
/** Marker sphere opacity; depthWrite is off in the 3D layer. */
export const REMOVE_BUILDING_MARKER_OPACITY = 0.28;
/**
 * Visual floor for the drawn sphere scale, applied only when the
 * entry radius is smaller. Radii at/above this are drawn exact.
 */
export const REMOVE_BUILDING_MARKER_MIN_RADIUS = 0.1;

export interface RemoveBuildingMarkerSlot {
  /** Index of the original entry; skipped entries never shift this. */
  index: number;
  /** GTA-space centre [x, y, z], exact copy of the entry position. */
  center: [number, number, number];
  /** Drawn sphere scale: radius exact, floored at the visual minimum. */
  scale: number;
}

export interface RemoveBuildingMarkerLayout {
  slots: RemoveBuildingMarkerSlot[];
  /** Entries skipped (non-finite centre/radius or radius <= 0). */
  skipped: number;
}

/**
 * Lays out one marker slot per valid entry, in entry order. Invalid
 * entries (non-finite x/y/z/radius, or radius <= 0) are counted in
 * `skipped` and produce no slot; every slot keeps its original
 * entry index so a click maps back to the right entry.
 */
export function markerLayout(
  entries: readonly RemoveBuildingMarkerEntry[],
): RemoveBuildingMarkerLayout {
  const slots: RemoveBuildingMarkerSlot[] = [];
  let skipped = 0;
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (
      !entry ||
      !Number.isFinite(entry.x) ||
      !Number.isFinite(entry.y) ||
      !Number.isFinite(entry.z) ||
      !Number.isFinite(entry.radius) ||
      entry.radius <= 0
    ) {
      skipped += 1;
      continue;
    }
    slots.push({
      index,
      center: [entry.x, entry.y, entry.z],
      scale: Math.max(entry.radius, REMOVE_BUILDING_MARKER_MIN_RADIUS),
    });
  }
  return { slots, skipped };
}
