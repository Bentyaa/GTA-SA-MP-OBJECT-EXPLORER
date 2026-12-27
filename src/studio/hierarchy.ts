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
  | { kind: "group"; group: string; count: number; top: number; height: number }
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
 */
export function buildHierarchyList(
  items: SceneItem[],
  filter: HierarchyFilter = EMPTY_HIERARCHY_FILTER,
): HierarchyList {
  const shown = filterHierarchyItems(items, filter);
  const groups = new Map<string, SceneItem[]>();
  for (const item of shown) {
    const key = item.group || "";
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }
  const rows: HierarchyRow[] = [];
  const itemRowIndex = new Map<string, number>();
  let top = 0;
  for (const [group, bucket] of groups) {
    if (group) {
      rows.push({ kind: "group", group, count: bucket.length, top, height: HIERARCHY_GROUP_HEIGHT });
      top += HIERARCHY_GROUP_HEIGHT;
    }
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
}

export interface HierarchyGroupLock {
  /** Lock state across the whole group (not just filtered rows). */
  state: "all" | "some" | "none";
  onToggle(): void;
}

export function hierarchyGroupHead(
  group: string,
  count: number,
  lock?: HierarchyGroupLock,
): HTMLElement {
  return el(
    "div",
    { class: "studio-group-head", "data-hier-group": group },
    el("span", { class: "studio-group-name", text: truncate(group, 28) }),
    el("span", { class: "panel-hint", text: `${count}` }),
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
        : `${item.instanceName} · ${item.entryName}`,
      "data-hier-id": item.instanceId,
      "data-hier-action": "row",
      onclick: (event: MouseEvent) =>
        handlers.onSelect(item.instanceId, event.ctrlKey || event.shiftKey || event.metaKey),
      ondblclick: () => handlers.onRename(item.instanceId),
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
