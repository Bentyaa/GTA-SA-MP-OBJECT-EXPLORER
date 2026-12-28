// Phase 9 P9-6 — Mapping Environment pure helpers: camera bookmarks,
// jump-to-coordinate parsing, grid-follow centre snapping, and the
// autosave/recovery decision rules. Dependency-free so the rules are
// unit tested headless (scripts/test-environment.mjs); the view and
// Studio3D own the DOM/Three wiring, Rust owns persistence.
//
// Coordinates are GTA space (X east, Y north, Z up) everywhere here.

export type Vec3 = [number, number, number];

/** One named camera bookmark, stored per scene (migration 0015). */
export interface CameraBookmark {
  /** Database id; null/undefined for a bookmark not yet persisted. */
  id?: number | null;
  name: string;
  /** Camera position in GTA coordinates. */
  camera: Vec3;
  /** Orbit target in GTA coordinates. */
  target: Vec3;
}

export const BOOKMARK_NAME_MAX = 80;
export const BOOKMARKS_MAX = 100;
/** Jump/bookmark coordinates beyond this are rejected, not clamped. */
export const COORD_LIMIT = 20000;

/** Debounce after the last edit before an autosave draft is written. */
export const AUTOSAVE_DEBOUNCE_MS = 8000;
/** Continuous editing still autosaves at least this often. */
export const AUTOSAVE_MAX_WAIT_MS = 30000;

export function isFiniteVec3(v: readonly number[]): v is Vec3 {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= COORD_LIMIT)
  );
}

/** Returns an error message, or null when the bookmark is acceptable. */
export function validateBookmark(bookmark: CameraBookmark): string | null {
  const name = bookmark.name?.trim() ?? "";
  if (!name) return "nama bookmark tidak boleh kosong";
  if (name.length > BOOKMARK_NAME_MAX) {
    return `nama bookmark maksimal ${BOOKMARK_NAME_MAX} karakter`;
  }
  if (!isFiniteVec3(bookmark.camera)) return "posisi kamera bookmark tidak valid";
  if (!isFiniteVec3(bookmark.target)) return "target kamera bookmark tidak valid";
  return null;
}

/**
 * Unique bookmark name: the requested name, or "name 2", "name 3", …
 * Comparison is case-insensitive; existing names are never reused
 * silently (two bookmarks must stay distinguishable in the picker).
 */
export function uniqueBookmarkName(existing: readonly string[], requested: string): string {
  const base = requested.trim() || "Area";
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

/** Next default bookmark name ("Area 1", "Area 2", …) for the prompt. */
export function defaultBookmarkName(existing: readonly string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  let n = 1;
  while (taken.has(`area ${n}`)) n += 1;
  return `Area ${n}`;
}

/**
 * Parses a jump-to-coordinate string: "x y z", "x, y, z", or
 * "x,y,z". Exactly three finite numbers within COORD_LIMIT are
 * required; anything else returns null (the UI reports the error,
 * coordinates are never guessed or clamped).
 */
export function parseJumpCoordinate(text: string): Vec3 | null {
  if (typeof text !== "string") return null;
  const parts = text
    .trim()
    .split(/[\s,;]+/)
    .filter((p) => p.length > 0);
  if (parts.length !== 3) return null;
  const nums = parts.map((p) => Number(p));
  if (!isFiniteVec3(nums)) return null;
  return [nums[0], nums[1], nums[2]];
}

/** Validates three separate numeric fields (toolbar X/Y/Z inputs). */
export function jumpCoordinateFromFields(
  x: string,
  y: string,
  z: string,
): Vec3 | null {
  const raw = [x, y, z].map((v) => (typeof v === "string" ? v.trim() : ""));
  if (raw.some((v) => v === "")) return null;
  const nums = raw.map((v) => Number(v));
  if (!isFiniteVec3(nums)) return null;
  return [nums[0], nums[1], nums[2]];
}

/**
 * Grid-follow centre: the orbit target snapped to whole grid steps so
 * grid lines stay on world-coordinate multiples of the step while the
 * grid follows the camera (plan P9-6: "grid tidak bergeser relatif
 * snap"). An invalid step falls back to the unsnapped target rounded
 * to 6 decimals — never NaN.
 */
export function gridFollowCenter(target: Vec3, step: number): [number, number] {
  const [x, y] = target;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [0, 0];
  if (!Number.isFinite(step) || step <= 0) {
    return [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6];
  }
  // +0 normalises -0 so centres compare equal and print cleanly.
  return [Math.round(x / step) * step + 0, Math.round(y / step) * step + 0];
}

/** Draft metadata the recovery decision needs (mirrors Rust summary). */
export interface DraftMeta {
  draftKey: string;
  sceneId: number | null;
  sceneName: string;
  /** Scene `updatedAt` the draft was based on ("" for unsaved scene). */
  baseUpdatedAt: string;
  objectCount: number;
  updatedAt: string;
}

/**
 * A draft is offered for recovery only when it is newer than both the
 * scene version it was based on and the scene's current saved version.
 * A manual save after the draft (scene updatedAt >= draft updatedAt)
 * makes the draft stale — it must never resurrect older work over a
 * newer manual save. Timestamps use the SQLite
 * 'YYYY-MM-DD HH:MM:SS.mmm' format, so string order is time order.
 */
export function draftIsRecoverable(
  draft: DraftMeta,
  sceneUpdatedAt: string | null,
): boolean {
  if (!draft.updatedAt) return false;
  if (draft.baseUpdatedAt && draft.updatedAt <= draft.baseUpdatedAt) return false;
  if (sceneUpdatedAt && draft.updatedAt <= sceneUpdatedAt) return false;
  return true;
}

/**
 * Autosave timing rule: write when enabled + dirty and either the
 * debounce since the last edit elapsed or the max-wait since the
 * first unsaved edit elapsed (continuous editing). Pure so the view
 * timer and the tests share one rule.
 */
export function autosaveDue(opts: {
  enabled: boolean;
  dirty: boolean;
  now: number;
  firstDirtyAt: number | null;
  lastChangeAt: number | null;
  debounceMs?: number;
  maxWaitMs?: number;
}): boolean {
  if (!opts.enabled || !opts.dirty) return false;
  if (opts.firstDirtyAt === null || opts.lastChangeAt === null) return false;
  const debounce = opts.debounceMs ?? AUTOSAVE_DEBOUNCE_MS;
  const maxWait = opts.maxWaitMs ?? AUTOSAVE_MAX_WAIT_MS;
  return (
    opts.now - opts.lastChangeAt >= debounce ||
    opts.now - opts.firstDirtyAt >= maxWait
  );
}

/** Delay until the next autosave check, for the view's timer. */
export function autosaveDelayMs(opts: {
  now: number;
  firstDirtyAt: number;
  lastChangeAt: number;
  debounceMs?: number;
  maxWaitMs?: number;
}): number {
  const debounce = opts.debounceMs ?? AUTOSAVE_DEBOUNCE_MS;
  const maxWait = opts.maxWaitMs ?? AUTOSAVE_MAX_WAIT_MS;
  const byDebounce = opts.lastChangeAt + debounce - opts.now;
  const byMaxWait = opts.firstDirtyAt + maxWait - opts.now;
  return Math.max(0, Math.min(byDebounce, byMaxWait));
}

/** Draft storage key: one draft per saved scene, one for unsaved work. */
export function draftKeyForScene(sceneId: number | null): string {
  return sceneId === null ? "unsaved" : `scene:${sceneId}`;
}

/**
 * Identity of one recovery offer: the same draft row at the same
 * version. A newer autosave of the same scene is a different offer.
 */
export function recoveryPromptKey(draft: DraftMeta): string {
  return `${draft.draftKey}@${draft.updatedAt}`;
}

/**
 * P10-1 session gate: a recovery modal is shown at most once per draft
 * version per app session, whether it was offered at startup
 * (dashboard) or on entering Mapping Studio. Choosing Nanti (or
 * closing the modal) therefore never re-prompts in the same session,
 * and entering Studio after the startup prompt never shows a second
 * modal for the same draft. A different/newer draft may still prompt.
 */
export class RecoveryPromptGate {
  private readonly seen = new Set<string>();

  shouldPrompt(draft: DraftMeta): boolean {
    return !this.seen.has(recoveryPromptKey(draft));
  }

  markPrompted(draft: DraftMeta): void {
    this.seen.add(recoveryPromptKey(draft));
  }

  /** Keys already offered this session (validation/introspection). */
  promptedKeys(): string[] {
    return [...this.seen];
  }
}

/**
 * Recoverable drafts from the listed summaries, newest first as listed
 * by the backend. `sceneUpdatedAtById` carries each saved scene's
 * current manual-save timestamp; a draft whose scene no longer exists
 * is judged against its base version only.
 */
export function selectRecoverableDrafts<T extends DraftMeta>(
  listed: T[],
  sceneUpdatedAtById: ReadonlyMap<number, string>,
): T[] {
  return listed.filter((draft) =>
    draftIsRecoverable(
      draft,
      draft.sceneId !== null
        ? (sceneUpdatedAtById.get(draft.sceneId) ?? null)
        : null,
    ),
  );
}
