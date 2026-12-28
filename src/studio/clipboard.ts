// Internal object clipboard for the Mapping Studio (P10-2).
//
// This payload is the ONE data model shared by copy-paste now and by
// group templates/prefabs later (P10-11): full object properties,
// deep-copied material slots, group structure, and relative transforms
// from the payload anchor. Do not invent a second format for templates.
//
// Locked items are never copied (P9-1: a locked object cannot be
// duplicated through any path). RemoveBuilding entries are scene-level
// data and deliberately do not travel with object copy-paste.
// Paste creates fresh instances: new ids, unique names, unlocked.

import { cloneMaterials, validateMaterials, type MaterialSlot } from "./material";
import { sanitizeGroupPath } from "./groups";
import type { SceneItem } from "./model";

export const CLIPBOARD_FORMAT = "gtoe-object-clipboard";
export const CLIPBOARD_VERSION = 1;

export interface ClipboardItem {
  instanceName: string;
  entryName: string;
  modelId: number | null;
  modelName: string;
  /** Absolute GTA position at copy time (Paste in Place uses this). */
  x: number;
  y: number;
  z: number;
  /** Position relative to the payload anchor (Paste at Camera uses this). */
  relX: number;
  relY: number;
  relZ: number;
  rx: number;
  ry: number;
  rz: number;
  sx: number;
  sy: number;
  sz: number;
  visible: boolean;
  group: string;
  materials: MaterialSlot[];
}

export interface ClipboardPayload {
  format: typeof CLIPBOARD_FORMAT;
  version: typeof CLIPBOARD_VERSION;
  /** Centroid of copied pivots at copy time, GTA coordinates. */
  anchor: { x: number; y: number; z: number };
  items: ClipboardItem[];
}

export interface CopyResult {
  payload: ClipboardPayload | null;
  copied: number;
  skippedLocked: number;
}

/**
 * Serialize selected items into the clipboard payload. Locked items
 * are skipped and counted; an all-locked/empty selection yields a
 * null payload so the caller can toast honestly instead of clearing
 * a previous clipboard silently.
 */
export function serializeClipboard(items: SceneItem[]): CopyResult {
  const usable = items.filter((item) => !item.locked);
  const skippedLocked = items.length - usable.length;
  if (usable.length === 0) {
    return { payload: null, copied: 0, skippedLocked };
  }
  const anchor = {
    x: usable.reduce((sum, i) => sum + i.x, 0) / usable.length,
    y: usable.reduce((sum, i) => sum + i.y, 0) / usable.length,
    z: usable.reduce((sum, i) => sum + i.z, 0) / usable.length,
  };
  const payload: ClipboardPayload = {
    format: CLIPBOARD_FORMAT,
    version: CLIPBOARD_VERSION,
    anchor,
    items: usable.map((item) => ({
      instanceName: item.instanceName,
      entryName: item.entryName,
      modelId: item.modelId,
      modelName: item.modelName,
      x: item.x,
      y: item.y,
      z: item.z,
      relX: item.x - anchor.x,
      relY: item.y - anchor.y,
      relZ: item.z - anchor.z,
      rx: item.rx,
      ry: item.ry,
      rz: item.rz,
      sx: item.sx,
      sy: item.sy,
      sz: item.sz,
      visible: item.visible,
      group: item.group,
      materials: cloneMaterials(item.materials),
    })),
  };
  return { payload, copied: usable.length, skippedLocked };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Validate an unknown value as a clipboard payload (P10-11 templates
 * will load this same shape from storage). Returns a deep copy or
 * null; never guesses missing fields.
 */
export function parseClipboardPayload(raw: unknown): ClipboardPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (p.format !== CLIPBOARD_FORMAT || p.version !== CLIPBOARD_VERSION) return null;
  const anchor = p.anchor as Record<string, unknown> | undefined;
  if (!anchor || !isFiniteNumber(anchor.x) || !isFiniteNumber(anchor.y) || !isFiniteNumber(anchor.z)) {
    return null;
  }
  if (!Array.isArray(p.items) || p.items.length === 0) return null;
  const items: ClipboardItem[] = [];
  for (const rawItem of p.items) {
    if (!rawItem || typeof rawItem !== "object") return null;
    const it = rawItem as Record<string, unknown>;
    const numeric = [
      "x", "y", "z", "relX", "relY", "relZ",
      "rx", "ry", "rz", "sx", "sy", "sz",
    ] as const;
    if (!numeric.every((k) => isFiniteNumber(it[k]))) return null;
    if (typeof it.instanceName !== "string" || typeof it.entryName !== "string" || !it.entryName) {
      return null;
    }
    if (it.modelId !== null && !isFiniteNumber(it.modelId)) return null;
    if (!Array.isArray(it.materials)) return null;
    const materials = cloneMaterials(it.materials as MaterialSlot[]);
    if (validateMaterials(materials).length > 0) return null;
    items.push({
      instanceName: it.instanceName,
      entryName: it.entryName,
      modelId: it.modelId as number | null,
      modelName: typeof it.modelName === "string" ? it.modelName : "",
      x: it.x as number, y: it.y as number, z: it.z as number,
      relX: it.relX as number, relY: it.relY as number, relZ: it.relZ as number,
      rx: it.rx as number, ry: it.ry as number, rz: it.rz as number,
      sx: it.sx as number, sy: it.sy as number, sz: it.sz as number,
      visible: it.visible !== false,
      group: sanitizeGroupPath(it.group),
      materials,
    });
  }
  return {
    format: CLIPBOARD_FORMAT,
    version: CLIPBOARD_VERSION,
    anchor: { x: anchor.x, y: anchor.y, z: anchor.z },
    items,
  };
}

export type PasteMode = "in-place" | "at-camera";

/**
 * Build fresh scene items from a payload. Paste in Place keeps the
 * copied absolute positions exactly; Paste at Camera puts the payload
 * anchor on the camera target and preserves every relative offset.
 * Names are made unique against `takenNames` and within the paste
 * itself (same numbering style as SceneDoc.uniqueName).
 */
export function buildPasteItems(
  payload: ClipboardPayload,
  opts: {
    mode: PasteMode;
    cameraTarget?: { x: number; y: number; z: number };
    takenNames: Iterable<string>;
    newId: () => string;
  },
): SceneItem[] {
  const taken = new Set(Array.from(opts.takenNames, (n) => n.toLowerCase()));
  const unique = (base: string): string => {
    const stem = base || "Object";
    if (!taken.has(stem.toLowerCase())) {
      taken.add(stem.toLowerCase());
      return stem;
    }
    let n = 2;
    while (taken.has(`${stem} ${n}`.toLowerCase())) n += 1;
    const name = `${stem} ${n}`;
    taken.add(name.toLowerCase());
    return name;
  };
  const target = opts.cameraTarget ?? payload.anchor;
  return payload.items.map((item) => {
    const atCamera = opts.mode === "at-camera";
    return {
      instanceId: opts.newId(),
      instanceName: unique(item.instanceName),
      entryName: item.entryName,
      modelId: item.modelId,
      modelName: item.modelName,
      x: atCamera ? target.x + item.relX : item.x,
      y: atCamera ? target.y + item.relY : item.y,
      z: atCamera ? target.z + item.relZ : item.z,
      rx: item.rx,
      ry: item.ry,
      rz: item.rz,
      sx: item.sx,
      sy: item.sy,
      sz: item.sz,
      visible: item.visible,
      locked: false,
      group: item.group,
      materials: cloneMaterials(item.materials),
    };
  });
}

// ---------------------------------------------------- internal clipboard
// Module-level so the clipboard survives scene switches and Studio
// view remounts within the app session. It is intentionally not the
// OS clipboard: object payloads are app data, and text copy in inputs
// must keep working (the key handler ignores typing targets).

let current: ClipboardPayload | null = null;

export function setClipboard(payload: ClipboardPayload): void {
  // Store a validated deep copy so later edits of the source items
  // (or of a pasted copy) can never mutate what will be pasted next.
  current = parseClipboardPayload(payload);
}

export function getClipboard(): ClipboardPayload | null {
  return current ? parseClipboardPayload(current) : null;
}

export function clipboardCount(): number {
  return current?.items.length ?? 0;
}

export function clearClipboard(): void {
  current = null;
}
