// Group templates/prefabs (P10-11 Stage 7).
//
// A template stores EXACTLY the P10-2 clipboard payload
// (gtoe-object-clipboard v1) as JSON — properties, deep-copied
// materials, relative transforms, nested group paths. There is no
// second template format: saving serializes the selection with
// serializeClipboard, loading re-validates with parseClipboardPayload,
// and inserting builds instances with buildPasteItems (fresh ids,
// unique names, unlocked), exactly like paste.

import {
  buildPasteItems,
  parseClipboardPayload,
  serializeClipboard,
  type ClipboardPayload,
  type PasteMode,
} from "./clipboard";
import { groupDisplayPath } from "./groups";
import type { SceneItem } from "./model";

export const MAX_TEMPLATE_NAME = 80;

export interface GroupTemplate {
  id: number;
  name: string;
  /** P10-2 clipboard payload JSON, verbatim as stored. */
  payloadJson: string;
  objectCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Trimmed valid template name, or an honest error message. */
export function validateTemplateName(raw: string): { name: string } | { error: string } {
  const name = raw.trim();
  if (!name) return { error: "Nama template tidak boleh kosong" };
  if (name.length > MAX_TEMPLATE_NAME) {
    return { error: `Nama template maksimal ${MAX_TEMPLATE_NAME} karakter` };
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return { error: "Nama template tidak boleh memuat karakter kontrol" };
  }
  return { name };
}

/** Case-insensitive duplicate check against existing template names. */
export function templateNameTaken(
  name: string,
  templates: readonly GroupTemplate[],
  exceptId?: number,
): boolean {
  const wanted = name.trim().toLowerCase();
  return templates.some(
    (t) => t.id !== exceptId && t.name.trim().toLowerCase() === wanted,
  );
}

/**
 * Serialize a selection into a template payload JSON. Locked items
 * are skipped and counted (never duplicated through any path); an
 * empty/all-locked selection yields null so the caller toasts
 * honestly instead of saving an empty template.
 */
export function serializeTemplate(items: SceneItem[]): {
  payloadJson: string | null;
  saved: number;
  skippedLocked: number;
} {
  const result = serializeClipboard(items);
  return {
    payloadJson: result.payload ? JSON.stringify(result.payload) : null,
    saved: result.copied,
    skippedLocked: result.skippedLocked,
  };
}

/**
 * Parse a stored template payload. Returns the validated clipboard
 * payload or null — corrupt payloads are rejected, never guessed.
 */
export function parseTemplatePayload(payloadJson: string): ClipboardPayload | null {
  let raw: unknown;
  try {
    raw = JSON.parse(payloadJson);
  } catch {
    return null;
  }
  return parseClipboardPayload(raw);
}

/**
 * Build fresh instances from a template for insertion. Same builder
 * as paste: at-camera puts the anchor on the camera target with the
 * relative layout intact; in-place keeps the saved absolute
 * positions. Names unique, instances unlocked.
 */
export function buildTemplateItems(
  payload: ClipboardPayload,
  opts: {
    mode: PasteMode;
    cameraTarget?: { x: number; y: number; z: number };
    takenNames: Iterable<string>;
    newId: () => string;
  },
): SceneItem[] {
  return buildPasteItems(payload, opts);
}

/** One-line honest summary for the template list. */
export function templateSummary(payload: ClipboardPayload): string {
  const groups = new Set(
    payload.items.map((item) => item.group).filter((group) => group !== ""),
  );
  const materials = payload.items.reduce(
    (sum, item) => sum + item.materials.length,
    0,
  );
  const parts = [`${payload.items.length} objek`];
  if (groups.size > 0) {
    parts.push(
      `grup ${[...groups].map((group) => groupDisplayPath(group)).join(", ")}`,
    );
  }
  if (materials > 0) parts.push(`${materials} slot material`);
  return parts.join(" · ");
}
