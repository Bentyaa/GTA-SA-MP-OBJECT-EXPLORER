// Undo/redo commands for the Mapping Studio. Each command mutates the SceneDoc
// with a minimal delta; visuals and UI are re-synced by the history listener.

import type { Command } from "./history";
import { cloneMaterials, type MaterialSlot } from "./material";
import { applyTransform, type SceneDoc, type SceneItem, type TransformValues } from "./model";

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
      this.doc.selection.add(e.item.instanceId);
    }
  }

  undo(): void {
    for (const e of this.entries) {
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
      this.doc.remove(e.item.instanceId);
    }
  }

  undo(): void {
    for (const e of this.entries) {
      this.doc.insert(cloneForInsert(e.item), e.index);
      this.doc.selection.add(e.item.instanceId);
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
      if (item) applyTransform(item, c.after);
    }
  }

  undo(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item) applyTransform(item, c.before);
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
    if (item) item.instanceName = this.after;
  }

  undo(): void {
    const item = this.doc.get(this.id);
    if (item) item.instanceName = this.before;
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
      if (item) item.group = c.after;
    }
  }

  undo(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item) item.group = c.before;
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
      if (item) item.visible = c.after;
    }
  }

  undo(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item) item.visible = c.before;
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
      if (item) item.materials = cloneMaterials(c.after);
    }
  }

  undo(): void {
    for (const c of this.changes) {
      const item = this.doc.get(c.id);
      if (item) item.materials = cloneMaterials(c.before);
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
