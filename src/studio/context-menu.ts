// Blender B4 viewport context menu model (pure, headless-testable).
// The view maps each item id to an existing command handler; this
// module only decides which items a context shows and whether they
// are enabled. Locked objects expose only safe items (unlock, focus,
// properties) — no mutation item is ever enabled for them.

export type ContextMenuKind = "locked" | "single" | "many" | "empty";

export interface ContextMenuInput {
  /** Id of the locked object under the cursor, when clicked. */
  lockedId?: string | null;
  /** Unlocked selected ids (locked items are never selected). */
  selectedIds: readonly string[];
  /** Selected items that belong to a group/Collection. */
  groupedSelectedCount?: number;
  /** Any selected item visible (Hide) vs all hidden (Show). */
  anySelectedVisible?: boolean;
}

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  enabled: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
}

export interface ContextMenuModel {
  kind: ContextMenuKind;
  title: string;
  items: ContextMenuItem[];
}

const item = (
  id: string,
  label: string,
  shortcut: string | undefined,
  enabled = true,
  extra: Partial<ContextMenuItem> = {},
): ContextMenuItem => ({ id, label, shortcut, enabled, ...extra });

export function buildContextMenu(input: ContextMenuInput): ContextMenuModel {
  if (input.lockedId) {
    return {
      kind: "locked",
      title: "Objek Terkunci",
      items: [
        item("unlock", "Buka Kunci (Unlock)", undefined),
        item("focus", "Fokus / Tampilkan di Outliner", undefined),
        item("properties", "Open Properties", undefined),
      ],
    };
  }
  const count = input.selectedIds.length;
  if (count === 0) {
    return {
      kind: "empty",
      title: "Object",
      items: [
        item("add-asset", "Add Asset…", "Shift+A"),
        item("select-all", "Select All", "A"),
        item("frame-all", "Frame All", "Home"),
        item("properties", "Open Properties (Scene)", undefined, true, {
          separatorBefore: true,
        }),
      ],
    };
  }
  const single = count === 1;
  return {
    kind: single ? "single" : "many",
    title: single ? "Object" : `${count} Objek`,
    items: [
      item("move", "Move (Grab)", "G"),
      item("rotate", "Rotate", "R"),
      item("scale", "Scale", "S"),
      item("duplicate-grab", "Duplicate + Grab", "Shift+D", true, {
        separatorBefore: true,
      }),
      item("rename", "Rename…", "F2", single),
      item("move-collection", "Move to Collection…", "M"),
      item("join-group", "Join ke Grup (Collection baru)", "Ctrl+J", count >= 2),
      item(
        "separate",
        "Separate dari Grup",
        "P",
        (input.groupedSelectedCount ?? 0) > 0,
      ),
      item(
        "hide",
        input.anySelectedVisible === false ? "Tampilkan (Show)" : "Hide",
        "H",
        true,
        { separatorBefore: true },
      ),
      item("lock", "Lock (Kunci)", "L"),
      item("focus", "Focus Selected", "Numpad ."),
      item("properties", "Open Properties", undefined),
      item("delete", "Delete…", "X", true, {
        separatorBefore: true,
        danger: true,
      }),
    ],
  };
}

/** Right-click opens the menu only without drag (right-drag pans). */
export const CONTEXT_MENU_DRAG_THRESHOLD_PX = 4;

export function isContextMenuClick(
  down: { x: number; y: number } | null,
  up: { x: number; y: number },
): boolean {
  if (!down) return false;
  return (
    Math.hypot(up.x - down.x, up.y - down.y) <=
    CONTEXT_MENU_DRAG_THRESHOLD_PX
  );
}
