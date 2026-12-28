// Undo/redo commands for the Mapping Studio. Each command mutates the SceneDoc
// with a minimal delta; visuals and UI are re-synced by the history listener.
//
// P9-1 lock enforcement lives here as a second line of defence behind the
// UI paths: every mutating command skips locked items in execute() and
// undo(), so a locked item cannot be transformed, renamed, regrouped,
// hidden/shown, material-edited, or deleted even if a caller forgets to
// filter. Legit history is unaffected: undo is LIFO, so a lock is always
// undone before the mutation that preceded it. LockCommand itself is the
// only command that changes `locked`.

import type { Command } from "./history";
import { cloneMaterials, type MaterialSlot } from "./material";
import { applyTransform, type SceneDoc, type SceneItem, type TransformValues } from "./model";
import type { ReplaceModelChange } from "./placement";
import type { SceneRemoveBuilding } from "../lib/types";

export type { SceneRemoveBuilding };

/** Binding so import/delete commands can undo scene-level removals. */
export interface RemoveBuildingBinding {
  get: () => SceneRemoveBuilding[];
  set: (entries: SceneRemoveBuilding[]) => void;
}

const cloneRemovals = (entries: SceneRemoveBuilding[]): SceneRemoveBuilding[] =>
  entries.map((e) => ({ ...e }));

export interface IndexedItem {
  item: SceneItem;
  index: number;
}

function cloneForInsert(item: SceneItem): SceneItem {
  // Commands own their copy so redo re-inserts the exact same state.
  // Materials are deep-copied for the same reason (P7-2).
  return { ...item, materials: cloneMaterials(item.materials) };
}

export class AddItemsCommand implements Command {
  label: string;
  affectedIds: readonly string[];

  constructor(
    private doc: SceneDoc,
    public entries: IndexedItem[],
  ) {
    this.entries = entries.map((e) => ({ item: cloneForInsert(e.item), index: e.index }));
    this.affectedIds = this.entries.map((e) => e.item.instanceId);
    this.label = entries.length === 1 ? `Tambah ${entries[0].item.instanceName}` : `Tambah ${entries.length} objek`;
  }

  execute(): void {
    const sorted = [...this.entries].sort((a, b) => a.index - b.index);
    for (const e of sorted) {
      this.doc.insert(cloneForInsert(e.item), e.index);
      // Locked items are never selected (P9-1 invariant).
      if (!e.item.locked) this.doc.selection.add(e.item.instanceId);
    }
  }

  undo(): void {
    for (const e of this.entries) {
      // A locked item is never deleted; in real history the lock command
      // sits above this one and is undone first.
      if (this.doc.get(e.item.instanceId)?.locked) continue;
      this.doc.remove(e.item.instanceId);
    }
  }
}

export class RemoveItemsCommand implements Command {
  label: string;
  affectedIds: readonly string[];

  constructor(
    private doc: SceneDoc,
    public entries: IndexedItem[],
  ) {
    this.entries = entries
      .map((e) => ({ item: cloneForInsert(e.item), index: e.index }))
      .sort((a, b) => a.index - b.index);
    this.affectedIds = this.entries.map((e) => e.item.instanceId);
    this.label = entries.length === 1 ? `Hapus ${entries[0].item.instanceName}` : `Hapus ${entries.length} objek`;
  }

  execute(): void {
    for (const e of this.entries) {
      // Locked items survive delete through every path (P9-1).
      if (this.doc.get(e.item.instanceId)?.locked) continue;
      this.doc.remove(e.item.instanceId);
    }
  }

  undo(): void {
    for (const e of this.entries) {
      if (!this.doc.get(e.item.instanceId)) {
        this.doc.insert(cloneForInsert(e.item), e.index);
      }
      if (!e.item.locked) this.doc.selection.add(e.item.instanceId);
    }
  }
}

export interface TransformChange {
  id: string;
  before: TransformValues;
  after: TransformValues;
}

export class TransformCommand implements Command {
  label: string;
  mergeKey?: string;
  affectedIds: readonly string[];

  constructor(
    private doc: SceneDoc,
    public changes: TransformChange[],
    label: string,
    mergeKey?: string,
  ) {
    this.label = label;
    this.mergeKey = mergeKey;
    this.changes = changes.map((c) => ({ id: c.id, before: { ...c.before }, after: { ...c.after } }));
    this.affectedIds = this.changes.map((c) => c.id);
  }

  execute(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item && !item.locked) applyTransform(item, c.after);
    }
  }

  undo(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item && !item.locked) applyTransform(item, c.before);
    }
  }

  absorb(next: Command): boolean {
    if (!(next instanceof TransformCommand)) return false;
    if (next.changes.length !== this.changes.length) return false;
    const byId = new Map(next.changes.map((c) => [c.id, c]));
    for (const c of this.changes) {
      const n = byId.get(c.id);
      if (!n) return false;
    }
    for (const c of this.changes) {
      const n = byId.get(c.id);
      if (n) c.after = { ...n.after };
    }
    return true;
  }
}

export class RenameCommand implements Command {
  label: string;
  affectedIds: readonly string[];
  // Name only: no 3D visual change (group.name refreshes on next sync).
  affectsVisuals = false;

  constructor(
    private doc: SceneDoc,
    private id: string,
    private before: string,
    private after: string,
  ) {
    this.label = `Rename ${before} → ${after}`;
    this.affectedIds = [id];
  }

  execute(): void {
    const item = this.doc.get(this.id);
    if (item && !item.locked) item.instanceName = this.after;
  }

  undo(): void {
    const item = this.doc.get(this.id);
    if (item && !item.locked) item.instanceName = this.before;
  }
}

export interface GroupChange {
  id: string;
  before: string;
  after: string;
}

export class GroupCommand implements Command {
  label: string;
  affectedIds: readonly string[];
  // Group tag only: hierarchy regroups, 3D visuals are unchanged.
  affectsVisuals = false;

  constructor(
    private doc: SceneDoc,
    public changes: GroupChange[],
    label: string,
  ) {
    this.label = label;
    this.changes = changes.map((c) => ({ ...c }));
    this.affectedIds = this.changes.map((c) => c.id);
  }

  execute(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item && !item.locked) item.group = c.after;
    }
  }

  undo(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item && !item.locked) item.group = c.before;
    }
  }
}

export class VisibilityCommand implements Command {
  label: string;
  affectedIds: readonly string[];

  constructor(
    private doc: SceneDoc,
    public changes: Array<{ id: string; before: boolean; after: boolean }>,
    label: string,
  ) {
    this.affectedIds = changes.map((c) => c.id);
    this.label = label;
  }

  execute(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item && !item.locked) item.visible = c.after;
    }
  }

  undo(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item && !item.locked) item.visible = c.before;
    }
  }
}

export interface MaterialChange {
  id: string;
  before: MaterialSlot[];
  after: MaterialSlot[];
}

/**
 * Material slot edit for one or more objects (P7-2). Multi-select bulk
 * apply is one command with one change per object, so a single undo
 * restores every object's previous slots. P7-4 viewport preview makes
 * this a visual change: the history listener partial-syncs affected
 * ids, which re-applies (or removes) the preview overrides.
 */
export class MaterialCommand implements Command {
  label: string;
  mergeKey?: string;
  affectedIds: readonly string[];

  constructor(
    private doc: SceneDoc,
    public changes: MaterialChange[],
    label: string,
    mergeKey?: string,
  ) {
    this.label = label;
    this.mergeKey = mergeKey;
    this.changes = changes.map((c) => ({
      id: c.id,
      before: cloneMaterials(c.before),
      after: cloneMaterials(c.after),
    }));
    this.affectedIds = this.changes.map((c) => c.id);
  }

  execute(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item && !item.locked) item.materials = cloneMaterials(c.after);
    }
  }

  undo(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item && !item.locked) item.materials = cloneMaterials(c.before);
    }
  }

  absorb(next: Command): boolean {
    if (!(next instanceof MaterialCommand)) return false;
    if (next.changes.length !== this.changes.length) return false;
    const byId = new Map(next.changes.map((c) => [c.id, c]));
    for (const c of this.changes) {
      if (!byId.has(c.id)) return false;
    }
    for (const c of this.changes) {
      const n = byId.get(c.id);
      if (n) c.after = cloneMaterials(n.after);
    }
    return true;
  }
}

/**
 * Document reorder from hierarchy drag (P9-4): one undo restores the
 * previous order and group tag. The order arrays are full id lists;
 * ids missing at apply time (deleted since) are skipped and unknown
 * current items keep their relative place at the end, so undo/redo in
 * LIFO history is exact. Group changes still skip locked items.
 * Visuals do not change (order/group only), so no 3D sync is needed.
 */
export class ReorderCommand implements Command {
  label: string;
  affectedIds: readonly string[];
  affectsVisuals = false;

  constructor(
    private doc: SceneDoc,
    public beforeOrder: string[],
    public afterOrder: string[],
    public groupChanges: GroupChange[],
    label: string,
  ) {
    this.label = label;
    this.beforeOrder = [...beforeOrder];
    this.afterOrder = [...afterOrder];
    this.groupChanges = groupChanges.map((c) => ({ ...c }));
    const moved = new Set<string>(groupChanges.map((c) => c.id));
    const beforeIndex = new Map(beforeOrder.map((id, i) => [id, i]));
    afterOrder.forEach((id, i) => {
      if (beforeIndex.get(id) !== i) moved.add(id);
    });
    this.affectedIds = Array.from(moved);
  }

  private apply(order: string[], groupSide: "before" | "after"): void {
    const byId = new Map(this.doc.items.map((item) => [item.instanceId, item]));
    const next: SceneItem[] = [];
    for (const id of order) {
      const item = byId.get(id);
      if (item) {
        next.push(item);
        byId.delete(id);
      }
    }
    for (const item of this.doc.items) {
      if (byId.has(item.instanceId)) next.push(item);
    }
    this.doc.items = next;
    for (const c of this.groupChanges) {
      const item = this.doc.get(c.id);
      if (item && !item.locked) item.group = groupSide === "after" ? c.after : c.before;
    }
  }

  execute(): void {
    this.apply(this.afterOrder, "after");
  }

  undo(): void {
    this.apply(this.beforeOrder, "before");
  }
}

export interface LockChange {
  id: string;
  before: boolean;
  after: boolean;
}

/**
 * Lock/unlock one or more objects (P9-1) as a single undo step.
 * Locking deselects the item (locked items are never selected);
 * undoing a lock restores the selection the item had when it was
 * locked, redoing removes it again. Visuals are affected because the
 * Three.js layer must learn the new lock state for picking/gizmo.
 */
export class LockCommand implements Command {
  label: string;
  affectedIds: readonly string[];
  private wasSelected: Set<string>;

  constructor(
    private doc: SceneDoc,
    public changes: LockChange[],
    label: string,
  ) {
    this.label = label;
    this.changes = changes.map((c) => ({ ...c }));
    this.affectedIds = this.changes.map((c) => c.id);
    this.wasSelected = new Set(
      this.changes.filter((c) => doc.selection.has(c.id)).map((c) => c.id),
    );
  }

  execute(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (!item) continue;
      item.locked = c.after;
      if (c.after) this.doc.selection.delete(c.id);
      else if (this.wasSelected.has(c.id)) this.doc.selection.add(c.id);
    }
  }

  undo(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (!item) continue;
      item.locked = c.before;
      if (c.before) this.doc.selection.delete(c.id);
      else if (this.wasSelected.has(c.id)) this.doc.selection.add(c.id);
    }
  }
}


/**
 * Replace model (P9-5): entry/modelId/modelName/materials for one or
 * more objects as a single undo step. Transform, name, group,
 * visibility, and lock are untouched. Locked items are skipped in
 * execute() and undo() (P9-1 second line of defence).
 */
export class ReplaceModelCommand implements Command {
  label: string;
  affectedIds: readonly string[];

  constructor(
    private doc: SceneDoc,
    public changes: ReplaceModelChange[],
    label: string,
  ) {
    this.label = label;
    this.changes = changes.map((c) => ({
      id: c.id,
      before: { ...c.before, materials: cloneMaterials(c.before.materials) },
      after: { ...c.after, materials: cloneMaterials(c.after.materials) },
    }));
    this.affectedIds = this.changes.map((c) => c.id);
  }

  private apply(side: "before" | "after"): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (!item || item.locked) continue;
      const target = c[side];
      item.entryName = target.entryName;
      item.modelId = target.modelId;
      item.modelName = target.modelName;
      item.materials = cloneMaterials(target.materials);
    }
  }

  execute(): void {
    this.apply("after");
  }

  undo(): void {
    this.apply("before");
  }
}

/**
 * Pawn import (P9-8): append imported items, or replace the scene
 * contents with them, as a single undo step either way. In replace
 * mode locked items are retained in place (P9-1: they cannot be
 * deleted through any path) and the caller reports how many stayed.
 * Undo restores the exact previous item list and selection.
 */
export class ImportItemsCommand implements Command {
  label: string;
  affectedIds: readonly string[];
  private beforeItems: SceneItem[];
  private beforeSelection: string[];
  private afterItems: SceneItem[];
  private beforeRemovals: SceneRemoveBuilding[] | null = null;
  private afterRemovals: SceneRemoveBuilding[] | null = null;

  constructor(
    private doc: SceneDoc,
    imported: SceneItem[],
    private mode: "append" | "replace",
    private removals?: RemoveBuildingBinding & { imported: SceneRemoveBuilding[] },
  ) {
    if (removals) {
      this.beforeRemovals = cloneRemovals(removals.get());
      this.afterRemovals =
        mode === "append"
          ? [...cloneRemovals(this.beforeRemovals), ...cloneRemovals(removals.imported)]
          : cloneRemovals(removals.imported);
    }
    this.beforeItems = doc.items.map(cloneForInsert);
    this.beforeSelection = Array.from(doc.selection);
    const incoming = imported.map(cloneForInsert);
    this.afterItems =
      mode === "append"
        ? [...this.beforeItems.map(cloneForInsert), ...incoming]
        : [
            ...this.beforeItems.filter((item) => item.locked).map(cloneForInsert),
            ...incoming,
          ];
    this.affectedIds = Array.from(
      new Set([
        ...this.beforeItems.map((item) => item.instanceId),
        ...incoming.map((item) => item.instanceId),
      ]),
    );
    const removalCount = removals?.imported.length ?? 0;
    this.label =
      mode === "append"
        ? `Import Pawn: tambah ${incoming.length} objek` +
          (removalCount ? ` + ${removalCount} remove building` : "")
        : `Import Pawn: ganti isi scene (${incoming.length} objek` +
          (removalCount ? `, ${removalCount} remove building` : "") +
          ")";
  }

  execute(): void {
    if (this.removals && this.afterRemovals) {
      this.removals.set(cloneRemovals(this.afterRemovals));
    }
    this.doc.items = this.afterItems.map(cloneForInsert);
    this.doc.selection = new Set(
      this.afterItems
        .filter((item) => !item.locked && !this.beforeItems.some((b) => b.instanceId === item.instanceId))
        .map((item) => item.instanceId),
    );
    if (this.mode === "append" && this.doc.selection.size === 0) {
      this.doc.selection = new Set(this.beforeSelection);
    }
    this.doc.pruneSelection();
  }

  undo(): void {
    if (this.removals && this.beforeRemovals) {
      this.removals.set(cloneRemovals(this.beforeRemovals));
    }
    this.doc.items = this.beforeItems.map(cloneForInsert);
    this.doc.selection = new Set(this.beforeSelection);
    this.doc.pruneSelection();
  }
}

/** Delete one RemoveBuilding entry (undoable, scene-level data). */
export class RemoveBuildingDeleteCommand implements Command {
  label: string;
  affectedIds: readonly string[] = [];
  affectsVisuals = false;
  private before: SceneRemoveBuilding[];
  private after: SceneRemoveBuilding[];

  constructor(
    private binding: RemoveBuildingBinding,
    index: number,
  ) {
    this.before = cloneRemovals(binding.get());
    this.after = this.before.filter((_, i) => i !== index).map((e) => ({ ...e }));
    const entry = this.before[index];
    this.label = entry
      ? `Hapus RemoveBuilding model ${entry.modelId}`
      : "Hapus RemoveBuilding";
  }

  execute(): void {
    this.binding.set(cloneRemovals(this.after));
  }

  undo(): void {
    this.binding.set(cloneRemovals(this.before));
  }
}
