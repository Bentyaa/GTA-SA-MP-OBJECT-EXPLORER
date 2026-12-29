// P12-6 workflow/accessibility pure helpers (headless-testable).
// Positioning clamps and keyboard-navigation index math shared by the
// header menus, context menu, pie menu and modal focus trap. The view
// owns the DOM; this module only decides numbers, so no second
// shortcut registry or command list lives here.

export interface ClampInput {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  margin?: number;
}

/** Keep a floating menu fully inside the viewport when it fits;
 *  an oversized menu pins to the margin instead of going negative. */
export function clampMenuPosition(input: ClampInput): { x: number; y: number } {
  const margin = input.margin ?? 4;
  const maxX = Math.max(margin, input.viewportWidth - input.width - margin);
  const maxY = Math.max(margin, input.viewportHeight - input.height - margin);
  return {
    x: Math.min(Math.max(input.x, margin), maxX),
    y: Math.min(Math.max(input.y, margin), maxY),
  };
}

/** Pie-menu centre clamp: every radial item (centre ± radius ± half
 *  item) stays on screen when the viewport is large enough. */
export function clampPieCenter(
  x: number,
  y: number,
  radius: number,
  viewportWidth: number,
  viewportHeight: number,
  itemHalf = 70,
): { x: number; y: number } {
  const extent = radius + itemHalf;
  const clampAxis = (value: number, size: number): number => {
    if (size <= extent * 2) return size / 2;
    return Math.min(Math.max(value, extent), size - extent);
  };
  return { x: clampAxis(x, viewportWidth), y: clampAxis(y, viewportHeight) };
}

/**
 * Next focusable index for ArrowDown/ArrowUp/Home/End menu
 * navigation. Disabled entries are skipped, movement wraps, and a
 * list with nothing enabled (or an unknown key) returns -1.
 */
export function nextMenuIndex(
  enabled: readonly boolean[],
  current: number,
  key: string,
): number {
  const count = enabled.length;
  if (count === 0 || !enabled.some(Boolean)) return -1;
  if (key === "Home") return enabled.findIndex(Boolean);
  if (key === "End") {
    for (let i = count - 1; i >= 0; i -= 1) if (enabled[i]) return i;
    return -1;
  }
  if (key !== "ArrowDown" && key !== "ArrowUp") return -1;
  const step = key === "ArrowDown" ? 1 : -1;
  let index = current;
  for (let hops = 0; hops < count; hops += 1) {
    index = (index + step + count) % count;
    if (enabled[index]) return index;
  }
  return -1;
}

/**
 * Modal Tab trap: given the focusable count and the currently
 * focused index (-1 when focus is outside the list), return the
 * index Tab / Shift+Tab should move to, wrapping at both ends.
 * Returns -1 when there is nothing focusable (panel itself).
 */
export function trapTabIndex(count: number, current: number, shift: boolean): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return shift ? count - 1 : 0;
  return (current + (shift ? -1 : 1) + count) % count;
}

/** True when a key event target is a text-entry surface whose keys
 *  must never be captured by global shortcuts. Mirrors the view's
 *  isTypingTarget tag rule for headless verification. */
export function isTypingTag(tagName: string, isContentEditable: boolean): boolean {
  return (
    isContentEditable ||
    tagName === "INPUT" ||
    tagName === "TEXTAREA" ||
    tagName === "SELECT"
  );
}
