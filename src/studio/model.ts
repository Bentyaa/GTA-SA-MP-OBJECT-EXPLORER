// Scene document model for the Mapping Studio.
//
// The document is the single source of truth for the editor: items are stored
// in GTA/SA-MP space (X/Y/Z + rx/ry/rz degrees, ZXY order + preview scale).
// Three.js visuals are derived from it through src/lib/coords.ts.

import type { MaterialSlot, SceneObjectRow } from "../lib/types";
import { cloneMaterials } from "./material";

export type { MaterialSlot };

export interface SceneItem {
  instanceId: string;
  instanceName: string;
  entryName: string;
  modelId: number | null;
  modelName: string;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  sx: number;
  sy: number;
  sz: number;
  visible: boolean;
  /**
   * Hierarchy safety lock (P9-1). A locked item cannot be selected,
   * transformed, renamed, regrouped, hidden/shown, material-edited,
   * duplicated, or deleted through any editor path; it still exports.
   * Only the lock toggle itself (and undo/redo of it) changes it.
   */
  locked: boolean;
  /** Nested group path (P10-10, see studio/groups.ts); "" = ungrouped.
   * A flat pre-P10-10 name is a one-segment top-level group. */
  group: string;
  /** Material slots texture+color (P7-2) / text (P7-3), unique slot 0-15, sorted. */
  materials: MaterialSlot[];
}

export type TransformValues = Pick<
  SceneItem,
  "x" | "y" | "z" | "rx" | "ry" | "rz" | "sx" | "sy" | "sz"
>;

export const TRANSFORM_KEYS: (keyof TransformValues)[] = [
  "x",
  "y",
  "z",
  "rx",
  "ry",
  "rz",
  "sx",
  "sy",
  "sz",
];

let idCounter = 0;

/** Stable per-instance id. crypto.randomUUID exists in the WebView2 origin. */
export function newInstanceId(): string {
  idCounter += 1;
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `obj-${crypto.randomUUID().slice(0, 8)}-${idCounter}`;
    }
  } catch {
    // fall through to the counter-only id
  }
  return `obj-${Date.now().toString(36)}-${idCounter}`;
}

export function transformOf(item: SceneItem): TransformValues {
  return {
    x: item.x,
    y: item.y,
    z: item.z,
    rx: item.rx,
    ry: item.ry,
    rz: item.rz,
    sx: item.sx,
    sy: item.sy,
    sz: item.sz,
  };
}

export function applyTransform(item: SceneItem, t: TransformValues): void {
  item.x = t.x;
  item.y = t.y;
  item.z = t.z;
  item.rx = t.rx;
  item.ry = t.ry;
  item.rz = t.rz;
  item.sx = t.sx;
  item.sy = t.sy;
  item.sz = t.sz;
}

export function cloneItem(item: SceneItem, id: string, name: string): SceneItem {
  // Materials are deep-copied: a clone must never share slot objects with
  // the original (editing one would silently edit the other). The clone
  // starts unlocked: lock protects the original instance, and duplicating
  // a locked item is refused by the editor paths before this is reached.
  return {
    ...item,
    instanceId: id,
    instanceName: name,
    locked: false,
    materials: cloneMaterials(item.materials),
  };
}

export function itemFromRow(row: SceneObjectRow): SceneItem {
  return {
    instanceId: row.instanceId,
    instanceName: row.instanceName || row.entryName,
    entryName: row.entryName,
    modelId: row.modelId,
    modelName: row.modelName ?? "",
    x: row.x,
    y: row.y,
    z: row.z,
    rx: row.rx,
    ry: row.ry,
    rz: row.rz,
    sx: row.sx,
    sy: row.sy,
    sz: row.sz,
    visible: row.visible,
    // Scenes saved before P9-1 have no locked field: load unlocked.
    locked: row.locked === true,
    group: row.groupName ?? "",
    // Scenes saved before P7-2 have no materials field: load as none.
    materials: cloneMaterials(row.materials),
  };
}

export function rowFromItem(item: SceneItem): SceneObjectRow {
  return {
    instanceId: item.instanceId,
    instanceName: item.instanceName,
    entryName: item.entryName,
    modelId: item.modelId,
    modelName: item.modelName,
    x: item.x,
    y: item.y,
    z: item.z,
    rx: item.rx,
    ry: item.ry,
    rz: item.rz,
    sx: item.sx,
    sy: item.sy,
    sz: item.sz,
    visible: item.visible,
    locked: item.locked === true,
    groupName: item.group,
    materials: cloneMaterials(item.materials),
  };
}

/**
 * Flat ordered list of placed objects + selection. Groups are a nested
 * path tag on each item ("" = ungrouped, P10-10); the hierarchy renders
 * the group tree on the fly.
 */
export class SceneDoc {
  items: SceneItem[] = [];
  selection = new Set<string>();

  get(id: string): SceneItem | undefined {
    return this.items.find((item) => item.instanceId === id);
  }

  indexOf(id: string): number {
    return this.items.findIndex((item) => item.instanceId === id);
  }

  selectedItems(): SceneItem[] {
    return this.items.filter((item) => this.selection.has(item.instanceId));
  }

  /** Unique, readable instance name derived from the model name. */
  uniqueName(base: string): string {
    const stem = base.replace(/\.dff$/i, "") || "Object";
    const taken = new Set(this.items.map((item) => item.instanceName.toLowerCase()));
    if (!taken.has(stem.toLowerCase())) {
      return stem;
    }
    let n = 2;
    while (taken.has(`${stem} ${n}`.toLowerCase())) {
      n += 1;
    }
    return `${stem} ${n}`;
  }

  insert(item: SceneItem, index?: number): number {
    const at = index === undefined || index < 0 || index > this.items.length ? this.items.length : index;
    this.items.splice(at, 0, item);
    return at;
  }

  remove(id: string): SceneItem | null {
    const idx = this.indexOf(id);
    if (idx < 0) return null;
    const [item] = this.items.splice(idx, 1);
    this.selection.delete(id);
    return item;
  }

  moveTo(id: string, index: number): void {
    const idx = this.indexOf(id);
    if (idx < 0) return;
    const [item] = this.items.splice(idx, 1);
    const at = Math.max(0, Math.min(index, this.items.length));
    this.items.splice(at, 0, item);
  }

  replaceAll(items: SceneItem[]): void {
    this.items = items;
    this.pruneSelection();
  }

  /**
   * Selection invariant (P9-1): only existing, unlocked items may stay
   * selected. Called by the history listener after every command, so
   * locking a selected item deselects it even if a caller forgot.
   */
  pruneSelection(): void {
    const selectable = new Set(
      this.items.filter((item) => !item.locked).map((item) => item.instanceId),
    );
    for (const id of Array.from(this.selection)) {
      if (!selectable.has(id)) this.selection.delete(id);
    }
  }

  toRows(): SceneObjectRow[] {
    return this.items.map(rowFromItem);
  }
}
