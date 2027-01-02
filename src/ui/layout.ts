// Layout panel yang bisa diatur sendiri oleh pengguna: sidebar utama
// collapsible + drag-resize, panel kiri/kanan Mapping Studio
// drag-resize lebar, dan pembagi tinggi antar panel (Add Asset vs
// Model Custom, Outliner vs Properties). Ukuran tersimpan di
// localStorage; reset mengembalikan bawaan. Logika murni di sini
// diuji headless oleh scripts/test-layout.mjs.

export interface LayoutState {
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  studioLeftWidth: number;
  studioRightWidth: number;
  /** Tinggi panel Model Custom (px) di panel kiri Studio. */
  studioCustomHeight: number;
  /** Tinggi panel Properties (px) di panel kanan Studio. */
  studioPropertiesHeight: number;
}

export const LAYOUT_KEY = "object-explorer.layout.v1";
export const LAYOUT_RESET_EVENT = "object-explorer:layout-reset";

export const DEFAULT_LAYOUT: LayoutState = {
  sidebarWidth: 232,
  sidebarCollapsed: false,
  studioLeftWidth: 286,
  studioRightWidth: 356,
  studioCustomHeight: 320,
  studioPropertiesHeight: 380,
};

export const LAYOUT_LIMITS: Record<
  Exclude<keyof LayoutState, "sidebarCollapsed">,
  { min: number; max: number }
> = {
  sidebarWidth: { min: 160, max: 420 },
  studioLeftWidth: { min: 200, max: 640 },
  studioRightWidth: { min: 220, max: 640 },
  studioCustomHeight: { min: 140, max: 900 },
  studioPropertiesHeight: { min: 160, max: 900 },
};

export function clampLayoutValue(
  key: Exclude<keyof LayoutState, "sidebarCollapsed">,
  value: number,
): number {
  const { min, max } = LAYOUT_LIMITS[key];
  if (!Number.isFinite(value)) return DEFAULT_LAYOUT[key];
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function normalizeLayout(raw: unknown): LayoutState {
  const source =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    sidebarWidth: clampLayoutValue("sidebarWidth", Number(source.sidebarWidth)),
    sidebarCollapsed: source.sidebarCollapsed === true,
    studioLeftWidth: clampLayoutValue(
      "studioLeftWidth",
      Number(source.studioLeftWidth),
    ),
    studioRightWidth: clampLayoutValue(
      "studioRightWidth",
      Number(source.studioRightWidth),
    ),
    studioCustomHeight: clampLayoutValue(
      "studioCustomHeight",
      Number(source.studioCustomHeight),
    ),
    studioPropertiesHeight: clampLayoutValue(
      "studioPropertiesHeight",
      Number(source.studioPropertiesHeight),
    ),
  };
}

export function parseLayout(text: string | null): LayoutState {
  if (!text) return { ...DEFAULT_LAYOUT };
  try {
    return normalizeLayout(JSON.parse(text));
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function loadLayout(): LayoutState {
  try {
    return parseLayout(localStorage.getItem(LAYOUT_KEY));
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function saveLayout(state: LayoutState): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(normalizeLayout(state)));
  } catch {
    // localStorage penuh/diblokir: layout tetap berlaku sesi ini.
  }
}

export function resetLayout(): LayoutState {
  try {
    localStorage.removeItem(LAYOUT_KEY);
  } catch {
    // abaikan
  }
  const fresh = { ...DEFAULT_LAYOUT };
  window.dispatchEvent(new CustomEvent(LAYOUT_RESET_EVENT));
  return fresh;
}

export interface ResizeHandleOptions {
  axis: "x" | "y";
  label: string;
  /** Dipanggil dengan delta px dari posisi awal drag / langkah keyboard. */
  onDelta: (delta: number, phase: "start" | "move" | "end") => void;
  /** Klik dua kali pada handle. */
  onReset?: () => void;
}

/**
 * Handle seret untuk mengubah ukuran panel. Pointer capture supaya
 * seretan tidak lepas di luar handle; keyboard panah menggeser 10px
 * (Shift = 1px); klik dua kali reset bila onReset diberikan.
 */
export function createResizeHandle(options: ResizeHandleOptions): HTMLElement {
  const handle = document.createElement("div");
  handle.className =
    options.axis === "x"
      ? "layout-resize-handle layout-resize-handle--x"
      : "layout-resize-handle layout-resize-handle--y";
  handle.setAttribute("role", "separator");
  handle.setAttribute(
    "aria-orientation",
    options.axis === "x" ? "vertical" : "horizontal",
  );
  handle.setAttribute("aria-label", options.label);
  handle.title = `${options.label} — seret untuk mengubah ukuran, klik dua kali untuk reset`;
  handle.tabIndex = 0;
  handle.dataset.layoutHandle = options.label;

  let startPos: number | null = null;
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    startPos = options.axis === "x" ? event.clientX : event.clientY;
    options.onDelta(0, "start");
    handle.setPointerCapture(event.pointerId);
    handle.classList.add("layout-resize-handle--active");
    document.body.classList.add(
      options.axis === "x" ? "layout-resizing-x" : "layout-resizing-y",
    );
  });
  handle.addEventListener("pointermove", (event) => {
    if (startPos === null) return;
    const pos = options.axis === "x" ? event.clientX : event.clientY;
    options.onDelta(pos - startPos, "move");
  });
  const finish = (event: PointerEvent) => {
    if (startPos === null) return;
    const pos = options.axis === "x" ? event.clientX : event.clientY;
    options.onDelta(pos - startPos, "end");
    startPos = null;
    handle.classList.remove("layout-resize-handle--active");
    document.body.classList.remove("layout-resizing-x", "layout-resizing-y");
  };
  handle.addEventListener("pointerup", finish);
  handle.addEventListener("pointercancel", finish);
  handle.addEventListener("dblclick", () => options.onReset?.());
  handle.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 1 : 10;
    let delta = 0;
    if (options.axis === "x") {
      if (event.key === "ArrowRight") delta = step;
      if (event.key === "ArrowLeft") delta = -step;
    } else {
      if (event.key === "ArrowDown") delta = step;
      if (event.key === "ArrowUp") delta = -step;
    }
    if (delta !== 0) {
      event.preventDefault();
      options.onDelta(0, "start");
      options.onDelta(delta, "end");
    }
  });
  return handle;
}
