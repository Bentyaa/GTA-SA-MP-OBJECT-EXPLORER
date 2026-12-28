// Circle select criteria (Blender B3, pola C di Blender), pure and
// headless-testable like box-select.ts (P10-3).
//
// Kriteria jujur, dinyatakan di UI: objek terpilih bila pivot
// terproyeksinya berada di dalam lingkaran kursor (bukan bounding
// box). Objek terkunci dan tidak terlihat tidak pernah ikut
// (invarian kunci P9-1). Klik/seret menambah, Shift+seret
// mengurangi; seleksi hanya view state — tidak masuk undo dan tidak
// memutasi objek. Radius dalam piksel klien, roda mouse mengubahnya
// selama mode aktif.

import type { ProjectedPivot } from "./box-select";

export const CIRCLE_RADIUS_DEFAULT = 60;
export const CIRCLE_RADIUS_MIN = 5;
export const CIRCLE_RADIUS_MAX = 400;

export function clampCircleRadius(radius: number): number {
  if (!Number.isFinite(radius)) return CIRCLE_RADIUS_DEFAULT;
  return Math.min(CIRCLE_RADIUS_MAX, Math.max(CIRCLE_RADIUS_MIN, radius));
}

/** Roda mouse ke atas memperbesar lingkaran, ke bawah mengecilkan. */
export function circleRadiusFromWheel(radius: number, deltaY: number): number {
  if (!Number.isFinite(deltaY)) return clampCircleRadius(radius);
  return clampCircleRadius(radius * Math.exp(-deltaY * 0.001));
}

export function pointInCircle(
  x: number,
  y: number,
  centerX: number,
  centerY: number,
  radius: number,
): boolean {
  const dx = x - centerX;
  const dy = y - centerY;
  return dx * dx + dy * dy <= radius * radius;
}

/**
 * Ids whose projected pivot falls inside the cursor circle, in
 * document order. Locked/invisible/behind-camera pivots are skipped,
 * exactly like boxSelectIds.
 */
export function circleSelectIds(
  pivots: ProjectedPivot[],
  centerX: number,
  centerY: number,
  radius: number,
): string[] {
  const ids: string[] = [];
  if (!Number.isFinite(centerX) || !Number.isFinite(centerY)) return ids;
  const r = clampCircleRadius(radius);
  for (const pivot of pivots) {
    if (pivot.locked || !pivot.visible) continue;
    if (pivot.x === null || pivot.y === null) continue;
    if (!Number.isFinite(pivot.x) || !Number.isFinite(pivot.y)) continue;
    if (pointInCircle(pivot.x, pivot.y, centerX, centerY, r)) ids.push(pivot.id);
  }
  return ids;
}

/**
 * Terapkan satu sapuan lingkaran ke seleksi sebelumnya: "add"
 * menggabungkan tanpa duplikat (urutan lama lalu id baru urutan
 * dokumen), "remove" membuang id yang kena lingkaran.
 */
export function combineCircleSelection(
  previous: string[],
  hit: string[],
  mode: "add" | "remove",
): string[] {
  if (mode === "remove") {
    const drop = new Set(hit);
    return previous.filter((id) => !drop.has(id));
  }
  const seen = new Set(previous);
  const next = [...previous];
  for (const id of hit) {
    if (!seen.has(id)) {
      seen.add(id);
      next.push(id);
    }
  }
  return next;
}
