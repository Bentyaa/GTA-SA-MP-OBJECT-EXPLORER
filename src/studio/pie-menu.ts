// Blender B5 pie menu model (pure, headless-testable). Radial subset
// of the B4 context-menu actions; the view maps item ids to the same
// existing handlers, so pie and context menu can never diverge in
// behaviour. Locked objects are never selected, so a pie opened with
// no selection shows only safe empty-context actions — no mutation
// item is offered without an unlocked selection.

export interface PieMenuInput {
  selectedCount: number;
  anySelectedVisible?: boolean;
}

export interface PieMenuItem {
  id: string;
  label: string;
  /** 1-based number key while the pie is open. */
  digit: string;
  /** Letter key while the pie is open (lowercase). */
  hotkey: string;
  /** Slot angle in degrees, 0 = east, counter-clockwise positive. */
  angleDeg: number;
  danger?: boolean;
}

export interface PieMenuModel {
  kind: "selection" | "empty";
  title: string;
  items: PieMenuItem[];
}

// Blender pie order: west, east, south, north, then diagonals.
const SLOT_ANGLES = [180, 0, 270, 90, 225, 315, 135, 45];

const SELECTION_ITEMS: [string, string, string][] = [
  ["move", "Move (G)", "g"],
  ["rotate", "Rotate (R)", "r"],
  ["scale", "Scale (S)", "s"],
  ["duplicate-grab", "Duplicate + Grab", "d"],
  ["hide", "Hide (H)", "h"],
  ["lock", "Lock (L)", "l"],
  ["focus", "Focus Selected", "f"],
  ["delete", "Delete… (X)", "x"],
];

const EMPTY_ITEMS: [string, string, string][] = [
  ["add-asset", "Add Asset… (Shift+A)", "a"],
  ["select-all", "Select All (A)", "s"],
  ["frame-all", "Frame All (Home)", "f"],
  ["properties", "Open Properties (Scene)", "p"],
];

export function buildPieMenu(input: PieMenuInput): PieMenuModel {
  const selection = input.selectedCount > 0;
  const source = selection ? SELECTION_ITEMS : EMPTY_ITEMS;
  const items = source.map(([id, label, hotkey], index): PieMenuItem => ({
    id,
    label:
      id === "hide" && input.anySelectedVisible === false
        ? "Show (H)"
        : label,
    digit: String(index + 1),
    hotkey,
    angleDeg: SLOT_ANGLES[index],
    danger: id === "delete" ? true : undefined,
  }));
  return {
    kind: selection ? "selection" : "empty",
    title: selection
      ? input.selectedCount === 1
        ? "Object"
        : `${input.selectedCount} Objek`
      : "Object",
    items,
  };
}

/** Item for a key pressed while the pie is open, else null. */
export function pieItemForKey(
  model: PieMenuModel,
  key: string,
): PieMenuItem | null {
  const k = key.toLowerCase();
  return (
    model.items.find((item) => item.digit === k || item.hotkey === k) ?? null
  );
}

/** Pie must never open over modal/typing/dialog/mode interactions. */
export interface PieBlockState {
  modalTransform?: boolean;
  typing?: boolean;
  dialogOpen?: boolean;
  placement?: boolean;
  boxSelect?: boolean;
  circleSelect?: boolean;
  measure?: boolean;
}

export function pieMenuBlocked(state: PieBlockState): string | null {
  if (state.modalTransform) return "modal-transform";
  if (state.typing) return "typing";
  if (state.dialogOpen) return "dialog";
  if (state.placement) return "placement";
  if (state.boxSelect) return "box-select";
  if (state.circleSelect) return "circle-select";
  if (state.measure) return "measure";
  return null;
}
