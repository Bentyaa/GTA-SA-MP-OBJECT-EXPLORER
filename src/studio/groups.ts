// Nested group paths (Phase 10 P10-10).
//
// A scene item's `group` is a group *path*: segments joined by the
// unit-separator control character. A pre-P10-10 flat group name has
// no separator, so old scenes load as exactly one top-level group with
// the identical name — including names containing "/" or " / ", which
// stay a single leaf. The path is stored verbatim in the existing
// `group_name` column / draft JSON / clipboard payload, so no payload
// format changes; migration 0018 additionally materializes the tree
// into a `scene_groups` table (old flat groups become top-level rows).
//
// Display joins segments with " / " (export comments, inspector);
// internal identity is always the separator-joined path, so two leaves
// with the same name under different parents are distinct groups and a
// cycle is impossible by construction (a path cannot contain itself).

export const GROUP_PATH_SEPARATOR = "\u001f";
export const GROUP_MAX_DEPTH = 8;

export function groupPathSegments(path: string): string[] {
  if (!path) return [];
  return path.split(GROUP_PATH_SEPARATOR);
}

export function joinGroupPath(segments: string[]): string {
  return segments.join(GROUP_PATH_SEPARATOR);
}

export function groupLeafName(path: string): string {
  const segments = groupPathSegments(path);
  return segments.length ? segments[segments.length - 1] : "";
}

export function groupParentPath(path: string): string {
  const segments = groupPathSegments(path);
  return segments.length <= 1 ? "" : joinGroupPath(segments.slice(0, -1));
}

export function groupDepth(path: string): number {
  return groupPathSegments(path).length;
}

/** Human-readable path: "Rumah / Lantai 1 / Dapur". */
export function groupDisplayPath(path: string): string {
  return groupPathSegments(path).join(" / ");
}

/** Parses a display path (export comment) back to an internal path. */
export function groupPathFromDisplay(display: string): string {
  const segments = display
    .split(" / ")
    .map((s) => s.trim())
    .filter(Boolean);
  return joinGroupPath(segments.slice(0, GROUP_MAX_DEPTH));
}

/** True when `path` is `ancestor` itself or nested anywhere below it. */
export function isGroupAtOrBelow(path: string, ancestor: string): boolean {
  if (!ancestor) return false;
  return path === ancestor || path.startsWith(ancestor + GROUP_PATH_SEPARATOR);
}

/** Every ancestor path of `path`, top-level first, excluding itself. */
export function groupAncestorPaths(path: string): string[] {
  const segments = groupPathSegments(path);
  const out: string[] = [];
  for (let i = 1; i < segments.length; i += 1) {
    out.push(joinGroupPath(segments.slice(0, i)));
  }
  return out;
}

/** All node paths implied by a set of item group paths (incl. ancestors). */
export function groupNodePaths(paths: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const path of paths) {
    if (!path) continue;
    for (const node of [...groupAncestorPaths(path), path]) {
      if (!seen.has(node)) {
        seen.add(node);
        out.push(node);
      }
    }
  }
  return out;
}

/**
 * Validates an internal group path coming from storage/clipboard/import:
 * empty (ungrouped) is fine; otherwise every segment must be non-empty
 * after trimming, depth bounded, no control characters besides the
 * separator. Returns an error message or null.
 */
export function validateGroupPath(path: string): string | null {
  if (path === "") return null;
  const segments = groupPathSegments(path);
  if (segments.length > GROUP_MAX_DEPTH) {
    return `Grup bersarang maksimal ${GROUP_MAX_DEPTH} tingkat`;
  }
  for (const segment of segments) {
    if (!segment.trim()) return "Nama grup tidak boleh kosong";
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001e\u007f]/.test(segment)) return "Nama grup mengandung karakter kontrol";
  }
  return null;
}

/** Sanitizes an untrusted group value: invalid paths become ungrouped. */
export function sanitizeGroupPath(value: unknown): string {
  if (typeof value !== "string") return "";
  return validateGroupPath(value) === null ? value : "";
}

/**
 * Rewrites `path` when its ancestor `from` moves to `to`
 * (rename/nest/duplicate of a subtree root). Paths outside the subtree
 * are returned unchanged.
 */
export function remapGroupSubtree(path: string, from: string, to: string): string {
  if (!isGroupAtOrBelow(path, from)) return path;
  return to + path.slice(from.length);
}
