// Virtualized scene hierarchy list (Phase 6, P6-5).
//
// The hierarchy is a flat visual list: group headers interleaved with item
// rows, in exactly the order the pre-virtualization renderer produced
// (groups in first-appearance order, items in document order inside each
// group). Row heights are fixed so the visible window can be computed from
// scrollTop without measuring the DOM; the CSS in theme.css must keep
// .studio-tree-row at HIERARCHY_ROW_HEIGHT and .studio-group-head at
// HIERARCHY_GROUP_HEIGHT.
//
// This module is pure logic + row element builders so it can be unit-tested
// and benchmarked headless (scripts/test-hierarchy.mjs,
// scripts/bench-hierarchy.mjs). Selection/grouping/undo live in the
// SceneDoc and commands — nothing here owns scene state, so items that are
// not currently rendered stay selectable/undoable exactly as before.

import { truncate } from "../lib/format";
import { el } from "../ui/dom";
import type { SceneItem } from "./model";

export const HIERARCHY_ROW_HEIGHT = 30;
export const HIERARCHY_GROUP_HEIGHT = 26;
/** Extra rows rendered above/below the viewport so scrolling stays smooth. */
export const HIERARCHY_OVERSCAN = 8;
/** Fallback viewport height before layout is measurable (px). */
export const HIERARCHY_FALLBACK_VIEWPORT = 360;

export type HierarchyRow =
  | {
      kind: "group";
      group: string;
      /** Members passing the active filter (== memberCount unfiltered). */
      count: number;
      /** All members of the group in the document, filter or not. */
      memberCount: number;
      /** P9-4: collapsed groups render only their header row. */
      collapsed: boolean;
      top: number;
      height: number;
    }
  | { kind: "item"; item: SceneItem; grouped: boolean; top: number; height: number };

export interface HierarchyList {
  rows: HierarchyRow[];
  totalHeight: number;
  /** instanceId -> index into rows (item rows only). */
  itemRowIndex: Map<string, number>;
  /** Items passing the active filter (== items.length when unfiltered). */
  filteredCount: number;
}

// ------------------------------------------------------------ P9-1 filter
// Pure hierarchy search/filter. Filtering only narrows which items are
// flattened into rows; document order, grouping, selection, and scroll
// geometry follow the same virtualization contract as the unfiltered
// list, so a 5.000-object scene stays DOM-bounded while searching.

export interface HierarchyFilter {
  /** Free text: every whitespace token must match (AND). */
  query: string;
  visibleOnly: boolean;
  lockedOnly: boolean;
}

export const EMPTY_HIERARCHY_FILTER: HierarchyFilter = {
  query: "",
  visibleOnly: false,
  lockedOnly: false,
};

export function hierarchyFilterActive(filter: HierarchyFilter): boolean {
  return filter.query.trim() !== "" || filter.visibleOnly || filter.lockedOnly;
}

/**
 * One token matches when it appears (case-insensitive substring) in the
 * instance name, model name, DFF entry, or group, or equals the Model
 * ID (with or without a leading '#').
 */
function tokenMatches(item: SceneItem, token: string): boolean {
  if (item.modelId !== null) {
    const id = String(item.modelId);
    if (token === id || token === `#${id}`) return true;
  }
  return (
    item.instanceName.toLowerCase().includes(token) ||
    item.modelName.toLowerCase().includes(token) ||
    item.entryName.toLowerCase().includes(token) ||
    (item.group || "").toLowerCase().includes(token)
  );
}

export function itemMatchesHierarchyFilter(item: SceneItem, filter: HierarchyFilter): boolean {
  if (filter.visibleOnly && !item.visible) return false;
  if (filter.lockedOnly && !item.locked) return false;
  const tokens = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return tokens.every((token) => tokenMatches(item, token));
}

export function filterHierarchyItems(items: SceneItem[], filter: HierarchyFilter): SceneItem[] {
  if (!hierarchyFilterActive(filter)) return items;
  return items.filter((item) => itemMatchesHierarchyFilter(item, filter));
}

/**
 * Flattens the document into the visual row list. Grouping semantics are
 * unchanged from the original refreshHierarchy(): a Map keyed by group name
 * ("" = ungrouped) in first-appearance order, document order within a group,
 * one header per non-empty group.
 *
 * P9-4 collapse is view state only: a collapsed group contributes just
 * its header row, so document order, selection, and export are
 * untouched. While a search/filter is active collapse is ignored for
 * rendering (matches must stay visible); the collapsed set itself is
 * preserved and applies again when the filter clears.
 */
export function buildHierarchyList(
  items: SceneItem[],
  filter: HierarchyFilter = EMPTY_HIERARCHY_FILTER,
  collapsedGroups: ReadonlySet<string> = new Set(),
): HierarchyList {
  const shown = filterHierarchyItems(items, filter);
  const groups = new Map<string, SceneItem[]>();
  for (const item of shown) {
    const key = item.group || "";
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }
  const memberCounts = new Map<string, number>();
  for (const item of items) {
    if (item.group) memberCounts.set(item.group, (memberCounts.get(item.group) ?? 0) + 1);
  }
  const collapseApplies = !hierarchyFilterActive(filter);
  const rows: HierarchyRow[] = [];
  const itemRowIndex = new Map<string, number>();
  let top = 0;
  for (const [group, bucket] of groups) {
    const collapsed = Boolean(group) && collapseApplies && collapsedGroups.has(group);
    if (group) {
      rows.push({
        kind: "group",
        group,
        count: bucket.length,
        memberCount: memberCounts.get(group) ?? bucket.length,
        collapsed,
        top,
        height: HIERARCHY_GROUP_HEIGHT,
      });
      top += HIERARCHY_GROUP_HEIGHT;
    }
    if (collapsed) continue;
    for (const item of bucket) {
      itemRowIndex.set(item.instanceId, rows.length);
      rows.push({ kind: "item", item, grouped: Boolean(group), top, height: HIERARCHY_ROW_HEIGHT });
      top += HIERARCHY_ROW_HEIGHT;
    }
  }
  return { rows, totalHeight: top, itemRowIndex, filteredCount: shown.length };
}

export interface HierarchyWindow {
  /** First rendered row index (inclusive). */
  start: number;
  /** Last rendered row index (exclusive). */
  end: number;
  /** Spacer height above the rendered rows (px). */
  topSpacer: number;
  /** Spacer height below the rendered rows (px). */
  bottomSpacer: number;
}

/** Clamps a scrollTop (content coordinates) to the valid range. */
export function clampHierarchyScrollTop(
  list: HierarchyList,
  scrollTop: number,
  viewportHeight: number,
): number {
  const max = Math.max(0, list.totalHeight - Math.max(0, viewportHeight));
  if (!Number.isFinite(scrollTop) || scrollTop < 0) return 0;
  return Math.min(scrollTop, max);
}

/**
 * Computes which rows to render for a scroll position. scrollTop and
 * viewportHeight are in content coordinates (excluding container padding).
 * A non-positive viewportHeight falls back to HIERARCHY_FALLBACK_VIEWPORT so
 * rows still render before layout settles.
 */
export function hierarchyWindow(
  list: HierarchyList,
  scrollTop: number,
  viewportHeight: number,
  overscan: number = HIERARCHY_OVERSCAN,
): HierarchyWindow {
  const { rows, totalHeight } = list;
  if (rows.length === 0) return { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
  const viewport = viewportHeight > 0 ? viewportHeight : HIERARCHY_FALLBACK_VIEWPORT;
  const viewTop = clampHierarchyScrollTop(list, scrollTop, viewport);
  const viewBottom = viewTop + viewport;

  // First row whose bottom edge is below viewTop (binary search on tops).
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].top + rows[mid].height <= viewTop) lo = mid + 1;
    else hi = mid;
  }
  const firstVisible = Math.min(lo, rows.length - 1);

  // First row whose top edge is at/below viewBottom.
  lo = firstVisible;
  hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].top < viewBottom) lo = mid + 1;
    else hi = mid;
  }
  const endVisible = Math.max(lo, firstVisible + 1);

  const extra = Math.max(0, Math.floor(overscan));
  const start = Math.max(0, firstVisible - extra);
  const end = Math.min(rows.length, endVisible + extra);
  const topSpacer = rows[start].top;
  const bottomSpacer = totalHeight - (rows[end - 1].top + rows[end - 1].height);
  return { start, end, topSpacer, bottomSpacer };
}

/**
 * Returns the scrollTop (content coordinates) that makes row `index` fully
 * visible, or the current scrollTop unchanged when it already is. Rows
 * above the viewport align to its top, rows below to its bottom.
 */
export function hierarchyScrollTopToReveal(
  list: HierarchyList,
  index: number,
  scrollTop: number,
  viewportHeight: number,
): number {
  const row = list.rows[index];
  if (!row) return clampHierarchyScrollTop(list, scrollTop, viewportHeight);
  const viewport = viewportHeight > 0 ? viewportHeight : HIERARCHY_FALLBACK_VIEWPORT;
  const current = clampHierarchyScrollTop(list, scrollTop, viewport);
  let next = current;
  if (row.top < current) next = row.top;
  else if (row.top + row.height > current + viewport) next = row.top + row.height - viewport;
  return clampHierarchyScrollTop(list, next, viewport);
}

// ------------------------------------------------------- P9-4 group logic
// Pure group operations. Locked members are never changed by a group
// action (rename/ungroup/visibility/duplicate/delete skip them and the
// caller reports the skipped count); the lock toggle itself is the one
// deliberate exception, handled by LockCommand in the view.

export interface GroupSummary {
  group: string;
  memberIds: string[];
  lockedIds: string[];
  visibleCount: number;
}

/** Groups in first-appearance (hierarchy header) order. */
export function groupSummaries(items: SceneItem[]): GroupSummary[] {
  const byGroup = new Map<string, GroupSummary>();
  for (const item of items) {
    if (!item.group) continue;
    let summary = byGroup.get(item.group);
    if (!summary) {
      summary = { group: item.group, memberIds: [], lockedIds: [], visibleCount: 0 };
      byGroup.set(item.group, summary);
    }
    summary.memberIds.push(item.instanceId);
    if (item.locked) summary.lockedIds.push(item.instanceId);
    if (item.visible) summary.visibleCount += 1;
  }
  return Array.from(byGroup.values());
}

export function groupMembers(items: SceneItem[], group: string): SceneItem[] {
  return group ? items.filter((item) => item.group === group) : [];
}

/**
 * Validates a group rename. Renaming onto an existing group would
 * silently merge two groups, so it is refused; the user can drag or
 * regroup explicitly instead. Returns an error message or null.
 */
export function validateGroupRename(
  items: SceneItem[],
  oldName: string,
  rawNewName: string,
): string | null {
  const next = rawNewName.trim();
  if (!next) return "Nama grup tidak boleh kosong";
  if (next === oldName) return "Nama grup sama dengan sebelumnya";
  const clash = items.some(
    (item) => item.group !== oldName && item.group.toLowerCase() === next.toLowerCase(),
  );
  if (clash) return `Grup "${next}" sudah ada — rename tidak menggabungkan grup`;
  return null;
}

export interface GroupTagChange {
  id: string;
  before: string;
  after: string;
}

/** Rename changes for the unlocked members only (locked keep the old name). */
export function buildRenameGroupChanges(
  items: SceneItem[],
  oldName: string,
  newName: string,
): { changes: GroupTagChange[]; lockedSkippedIds: string[] } {
  const changes: GroupTagChange[] = [];
  const lockedSkippedIds: string[] = [];
  for (const item of groupMembers(items, oldName)) {
    if (item.locked) lockedSkippedIds.push(item.instanceId);
    else changes.push({ id: item.instanceId, before: oldName, after: newName });
  }
  return { changes, lockedSkippedIds };
}

/** Ungroup changes for the unlocked members only. */
export function buildUngroupChanges(
  items: SceneItem[],
  group: string,
): { changes: GroupTagChange[]; lockedSkippedIds: string[] } {
  return buildRenameGroupChanges(items, group, "");
}

/**
 * Group visibility toggle: if any unlocked member is visible, hide all
 * unlocked members; otherwise show them all. Locked members keep their
 * visibility either way.
 */
export function buildGroupVisibilityChanges(
  items: SceneItem[],
  group: string,
): {
  changes: Array<{ id: string; before: boolean; after: boolean }>;
  lockedSkippedIds: string[];
  after: boolean;
} {
  const members = groupMembers(items, group);
  const unlocked = members.filter((item) => !item.locked);
  const after = !unlocked.some((item) => item.visible);
  return {
    changes: unlocked
      .filter((item) => item.visible !== after)
      .map((item) => ({ id: item.instanceId, before: item.visible, after })),
    lockedSkippedIds: members.filter((item) => item.locked).map((item) => item.instanceId),
    after,
  };
}

/** Unique name for a duplicated group: "Gate copy", "Gate copy 2", … */
export function uniqueGroupCopyName(items: SceneItem[], group: string): string {
  const used = new Set(items.map((item) => item.group.toLowerCase()).filter(Boolean));
  const base = `${group} copy`;
  if (!used.has(base.toLowerCase())) return base;
  let n = 2;
  while (used.has(`${base} ${n}`.toLowerCase())) n += 1;
  return `${base} ${n}`;
}

export type DropPosition = "before" | "after";

export interface ItemDropResult {
  /** Full new document order (instance ids). */
  order: string[];
  /** Group the dragged item ends up in (the target row's group). */
  group: string;
}

/**
 * Dragging one item onto another item row: the dragged item takes the
 * target's group (drag between groups; dropping on an ungrouped row
 * ungroups) and lands directly before/after the target in document
 * order, which is also its visual position inside that group. Locked
 * items cannot be dragged; dropping next to a locked item changes
 * nothing about the locked item itself. Returns null for a no-op or
 * refused drop.
 */
export function computeItemDrop(
  items: SceneItem[],
  draggedId: string,
  targetId: string,
  position: DropPosition,
): ItemDropResult | null {
  if (draggedId === targetId) return null;
  const dragged = items.find((item) => item.instanceId === draggedId);
  const target = items.find((item) => item.instanceId === targetId);
  if (!dragged || !target || dragged.locked) return null;
  const rest = items.filter((item) => item.instanceId !== draggedId);
  const targetIndex = rest.findIndex((item) => item.instanceId === targetId);
  const insertAt = position === "before" ? targetIndex : targetIndex + 1;
  const order = rest.map((item) => item.instanceId);
  order.splice(insertAt, 0, draggedId);
  const group = target.group || "";
  const unchanged =
    group === (dragged.group || "") &&
    order.every((id, i) => id === items[i].instanceId);
  return unchanged ? null : { order, group };
}

/**
 * Dragging an item onto a group header: the item joins that group as
 * its last member (inserted after the group's last member in document
 * order). Dropping on its own group header is a no-op.
 */
export function computeItemDropOnGroup(
  items: SceneItem[],
  draggedId: string,
  group: string,
): ItemDropResult | null {
  const dragged = items.find((item) => item.instanceId === draggedId);
  if (!dragged || dragged.locked || !group || dragged.group === group) return null;
  const members = groupMembers(items, group);
  if (members.length === 0) return null;
  const rest = items.filter((item) => item.instanceId !== draggedId);
  const lastMemberId = members[members.length - 1].instanceId;
  const insertAt = rest.findIndex((item) => item.instanceId === lastMemberId) + 1;
  const order = rest.map((item) => item.instanceId);
  order.splice(insertAt, 0, draggedId);
  return { order, group };
}

export interface GroupDropResult {
  order: string[];
  /** Set when the drop is refused because locked members would move. */
  lockedMemberIds: string[];
}

/**
 * Dragging a group header onto another group header (or onto an item
 * of another group / an ungrouped item): the whole member block moves
 * in document order so the header lands before/after the target
 * group's block (ungrouped target: before/after that item). A group
 * with locked members is refused outright — a group action must not
 * move locked members — and the caller reports the locked count.
 */
export function computeGroupDrop(
  items: SceneItem[],
  group: string,
  target: { group: string } | { itemId: string },
  position: DropPosition,
): GroupDropResult | null {
  if (!group) return null;
  const members = groupMembers(items, group);
  if (members.length === 0) return null;
  const lockedMemberIds = members.filter((item) => item.locked).map((item) => item.instanceId);
  if (lockedMemberIds.length > 0) return { order: items.map((i) => i.instanceId), lockedMemberIds };

  let anchorIds: string[];
  if ("group" in target) {
    if (!target.group || target.group === group) return null;
    anchorIds = groupMembers(items, target.group).map((item) => item.instanceId);
    if (anchorIds.length === 0) return null;
  } else {
    const targetItem = items.find((item) => item.instanceId === target.itemId);
    if (!targetItem || targetItem.group === group) return null;
    anchorIds = targetItem.group
      ? groupMembers(items, targetItem.group).map((item) => item.instanceId)
      : [targetItem.instanceId];
  }
  const memberIds = new Set(members.map((item) => item.instanceId));
  const rest = items.filter((item) => !memberIds.has(item.instanceId));
  const anchorIndexes = anchorIds
    .map((id) => rest.findIndex((item) => item.instanceId === id))
    .filter((i) => i >= 0);
  if (anchorIndexes.length === 0) return null;
  const insertAt =
    position === "before" ? Math.min(...anchorIndexes) : Math.max(...anchorIndexes) + 1;
  const order = rest.map((item) => item.instanceId);
  order.splice(insertAt, 0, ...members.map((item) => item.instanceId));
  const unchanged = order.every((id, i) => id === items[i].instanceId);
  return unchanged ? null : { order, lockedMemberIds: [] };
}

/** Drop half from a pointer offset inside a row (drag indicator side). */
export function dropPositionFromOffset(offsetY: number, rowHeight: number): DropPosition {
  return offsetY < rowHeight / 2 ? "before" : "after";
}

// ------------------------------------------------------------- row builders
// Markup identical to the pre-virtualization hierarchyRow()/group header,
// plus data-hier-* attributes used for focus restoration and validation.

export interface HierarchyRowHandlers {
  onSelect(id: string, additive: boolean): void;
  onRename(id: string): void;
  onDuplicate(id: string): void;
  onDelete(id: string): void;
  onToggleVisibility(id: string): void;
  onToggleLock(id: string): void;
  /** P9-4 drag reorder (HTML5 drag events on the row). */
  onDragStart?(id: string, event: DragEvent): void;
  onDragOver?(id: string, event: DragEvent): void;
  onDrop?(id: string, event: DragEvent): void;
  onDragEnd?(): void;
}

export interface HierarchyGroupLock {
  /** Lock state across the whole group (not just filtered rows). */
  state: "all" | "some" | "none";
  onToggle(): void;
}

/** P9-4 per-group header actions. All optional; absent = not rendered. */
export interface HierarchyGroupActions {
  collapsed: boolean;
  /** Eye state: true when any unlocked member is visible. */
  anyVisible: boolean;
  onToggleCollapse(): void;
  onSelectGroup(): void;
  onRenameGroup(): void;
  onToggleVisibility(): void;
  onDuplicateGroup(): void;
  onUngroup(): void;
  onDeleteGroup(): void;
  onDragStart?(event: DragEvent): void;
  onDragOver?(event: DragEvent): void;
  onDrop?(event: DragEvent): void;
  onDragEnd?(): void;
}

function groupActionButton(
  group: string,
  action: string,
  text: string,
  title: string,
  onClick: () => void,
): HTMLElement {
  return el("button", {
    class: "studio-mini studio-group-action",
    type: "button",
    title,
    text,
    "data-hier-group": group,
    "data-hier-action": action,
    onclick: (event: MouseEvent) => {
      event.stopPropagation();
      onClick();
    },
  });
}

export function hierarchyGroupHead(
  group: string,
  count: number,
  lock?: HierarchyGroupLock,
  actions?: HierarchyGroupActions,
): HTMLElement {
  return el(
    "div",
    {
      class: `studio-group-head${actions?.collapsed ? " studio-group-head--collapsed" : ""}`,
      "data-hier-group": group,
      "data-hier-action": "group-head",
      title: actions
        ? `Grup ${group} — klik nama untuk memilih anggota, seret untuk reorder, klik ganda untuk rename`
        : undefined,
      ...(actions?.onDragStart
        ? {
            draggable: "true",
            ondragstart: (event: DragEvent) => actions.onDragStart?.(event),
            ondragover: (event: DragEvent) => actions.onDragOver?.(event),
            ondrop: (event: DragEvent) => actions.onDrop?.(event),
            ondragend: () => actions.onDragEnd?.(),
          }
        : {}),
      ...(actions
        ? { ondblclick: () => actions.onRenameGroup() }
        : {}),
    },
    actions
      ? el("button", {
          class: "studio-group-chevron",
          type: "button",
          title: actions.collapsed ? `Buka grup ${group}` : `Tutup grup ${group}`,
          text: actions.collapsed ? "▸" : "▾",
          "aria-expanded": actions.collapsed ? "false" : "true",
          "data-hier-group": group,
          "data-hier-action": "group-collapse",
          onclick: (event: MouseEvent) => {
            event.stopPropagation();
            actions.onToggleCollapse();
          },
        })
      : null,
    el("span", {
      class: "studio-group-name",
      text: truncate(group, 28),
      ...(actions
        ? {
            title: `Pilih semua anggota grup ${group} yang tidak terkunci`,
            "data-hier-group": group,
            "data-hier-action": "group-select",
            onclick: (event: MouseEvent) => {
              event.stopPropagation();
              actions.onSelectGroup();
            },
          }
        : {}),
    }),
    el("span", { class: "panel-hint", text: `${count}` }),
    actions
      ? el(
          "span",
          { class: "studio-group-actions" },
          groupActionButton(
            group,
            "group-visibility",
            actions.anyVisible ? "◉" : "○",
            actions.anyVisible
              ? `Sembunyikan anggota grup ${group} yang tidak terkunci`
              : `Tampilkan anggota grup ${group} yang tidak terkunci`,
            actions.onToggleVisibility,
          ),
          groupActionButton(group, "group-rename", "✎", `Rename grup ${group}`, actions.onRenameGroup),
          groupActionButton(
            group,
            "group-duplicate",
            "⧉",
            `Duplikat grup ${group} (anggota terkunci dilewati)`,
            actions.onDuplicateGroup,
          ),
          groupActionButton(
            group,
            "group-ungroup",
            "⊟",
            `Ungroup ${group} (anggota terkunci tetap bergrup)`,
            actions.onUngroup,
          ),
          groupActionButton(
            group,
            "group-delete",
            "✕",
            `Hapus grup ${group} (anggota terkunci tidak dihapus)`,
            actions.onDeleteGroup,
          ),
        )
      : null,
    lock
      ? el("button", {
          class: `studio-lock${lock.state !== "none" ? " studio-lock--on" : ""}`,
          type: "button",
          title:
            lock.state === "all"
              ? `Buka kunci semua objek grup ${group}`
              : `Kunci semua objek grup ${group}`,
          text: lock.state === "all" ? "🔒" : lock.state === "some" ? "🔐" : "🔓",
          "aria-pressed": lock.state === "all" ? "true" : "false",
          "data-hier-group": group,
          "data-hier-action": "group-lock",
          onclick: (event: MouseEvent) => {
            event.stopPropagation();
            lock.onToggle();
          },
        })
      : null,
  );
}

export function hierarchyItemRow(
  item: SceneItem,
  grouped: boolean,
  active: boolean,
  handlers: HierarchyRowHandlers,
): HTMLElement {
  const locked = item.locked === true;
  return el(
    "div",
    {
      class: `studio-tree-row${active ? " studio-tree-row--active" : ""}${grouped ? " studio-tree-row--grouped" : ""}${locked ? " studio-tree-row--locked" : ""}`,
      role: "button",
      tabindex: 0,
      title: locked
        ? `${item.instanceName} · ${item.entryName} · terkunci (klik 🔒 untuk membuka)`
        : `${item.instanceName} · ${item.entryName} · seret untuk reorder/pindah grup`,
      "data-hier-id": item.instanceId,
      "data-hier-action": "row",
      onclick: (event: MouseEvent) =>
        handlers.onSelect(item.instanceId, event.ctrlKey || event.shiftKey || event.metaKey),
      ondblclick: () => handlers.onRename(item.instanceId),
      // P9-4: unlocked rows are draggable; locked rows are drop
      // targets only (dropping next to one changes nothing about it).
      ...(handlers.onDragStart
        ? {
            draggable: locked ? "false" : "true",
            ondragstart: (event: DragEvent) => handlers.onDragStart?.(item.instanceId, event),
            ondragover: (event: DragEvent) => handlers.onDragOver?.(item.instanceId, event),
            ondrop: (event: DragEvent) => handlers.onDrop?.(item.instanceId, event),
            ondragend: () => handlers.onDragEnd?.(),
          }
        : {}),
    },
    el("button", {
      class: "studio-eye",
      type: "button",
      disabled: locked,
      title: locked
        ? "Terkunci — buka kunci dulu untuk mengubah visibility"
        : item.visible
          ? "Sembunyikan di viewport"
          : "Tampilkan di viewport",
      text: item.visible ? "◉" : "○",
      "data-hier-id": item.instanceId,
      "data-hier-action": "eye",
      onclick: (event: MouseEvent) => {
        event.stopPropagation();
        handlers.onToggleVisibility(item.instanceId);
      },
    }),
    el("button", {
      class: `studio-lock${locked ? " studio-lock--on" : ""}`,
      type: "button",
      title: locked ? "Buka kunci objek" : "Kunci objek (tidak bisa dipilih/diubah/dihapus)",
      text: locked ? "🔒" : "🔓",
      "aria-pressed": locked ? "true" : "false",
      "data-hier-id": item.instanceId,
      "data-hier-action": "lock",
      onclick: (event: MouseEvent) => {
        event.stopPropagation();
        handlers.onToggleLock(item.instanceId);
      },
    }),
    el("span", { class: "studio-tree-id", text: item.modelId !== null ? `#${item.modelId}` : "#—" }),
    el("span", { class: "studio-tree-name", text: truncate(item.instanceName, 22) }),
    el(
      "span",
      { class: "studio-tree-actions" },
      el("button", {
        class: "studio-mini",
        type: "button",
        disabled: locked,
        title: locked ? "Terkunci — buka kunci dulu" : "Rename",
        text: "✎",
        "data-hier-id": item.instanceId,
        "data-hier-action": "rename",
        onclick: (event: MouseEvent) => {
          event.stopPropagation();
          handlers.onRename(item.instanceId);
        },
      }),
      el("button", {
        class: "studio-mini",
        type: "button",
        disabled: locked,
        title: locked ? "Terkunci — buka kunci dulu" : "Duplicate",
        text: "⧉",
        "data-hier-id": item.instanceId,
        "data-hier-action": "duplicate",
        onclick: (event: MouseEvent) => {
          event.stopPropagation();
          handlers.onDuplicate(item.instanceId);
        },
      }),
      el("button", {
        class: "studio-mini",
        type: "button",
        disabled: locked,
        title: locked ? "Terkunci — buka kunci dulu" : "Hapus",
        text: "✕",
        "data-hier-id": item.instanceId,
        "data-hier-action": "delete",
        onclick: (event: MouseEvent) => {
          event.stopPropagation();
          handlers.onDelete(item.instanceId);
        },
      }),
    ),
  );
}
