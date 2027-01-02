import type { RouteId, ViewContext } from "../lib/context";
import { el, icon, replace, type IconName } from "../ui/dom";
import {
  clampLayoutValue,
  createResizeHandle,
  DEFAULT_LAYOUT,
  loadLayout,
  resetLayout,
  saveLayout,
} from "./layout";

export interface Shell {
  root: HTMLElement;
  view: HTMLElement;
  title: HTMLElement;
  subtitle: HTMLElement;
  statusBadge: HTMLElement;
  refreshButton: HTMLButtonElement;
  setActive(route: RouteId): void;
  setSubtitle(text: string): void;
  setTitle(text: string): void;
  setStatusBadge(text: string, tone: "ok" | "warn" | "error"): void;
  setBusy(busy: boolean): void;
  onRefresh(handler: () => void): void;
  onNavigate(handler: (route: RouteId) => void): void;
}

export type ViewRenderer = (container: HTMLElement, ctx: ViewContext) => void;

interface NavEntry {
  route: RouteId;
  label: string;
  icon: IconName;
  hint: string;
}

const NAV: NavEntry[] = [
  { route: "dashboard", label: "Dashboard", icon: "dashboard", hint: "Ringkasan database" },
  { route: "objects", label: "Object Database", icon: "database", hint: "Cari Model ID & nama" },
  { route: "viewer", label: "3D Explorer", icon: "cube", hint: "Viewer 3D interaktif" },
  { route: "studio", label: "Mapping Studio", icon: "cube", hint: "Scene editor 3D & export Pawn" },
  { route: "textures", label: "Texture Browser", icon: "layers", hint: "Inspeksi tekstur TXD" },
  { route: "collision", label: "Collision Explorer", icon: "tag", hint: "Inspeksi COL" },
  { route: "favorites", label: "Favorites", icon: "sparkle", hint: "Model favorit" },
  { route: "assets", label: "Asset Importer", icon: "search", hint: "Scan IMG & impor IDE" },
  { route: "ide", label: "IDE Catalog", icon: "database", hint: "Discovery IDE & coverage Model ID" },
  { route: "gta5", label: "GTA V Browser", icon: "cube", hint: "Reader GTA V (terpisah dari GTA SA)" },
  { route: "settings", label: "Settings", icon: "info", hint: "Pengaturan viewer & cache" },
];

export function createShell(mount: HTMLElement): Shell {
  // Mutable handler slots keep the DOM closure free of `shell` forward references.
  const handlers: {
    refresh: (() => void) | null;
    navigate: ((route: RouteId) => void) | null;
  } = { refresh: null, navigate: null };

  const navButtons = new Map<RouteId, HTMLButtonElement>();

  const brand = el(
    "div",
    { class: "brand" },
    el("div", { class: "brand-mark" }, icon("cube", 20)),
    el(
      "div",
      { class: "brand-text" },
      el("div", { class: "brand-title", text: "Object Explorer" }),
      el("div", { class: "brand-sub", text: "SA-MP · Tauri 2" }),
    ),
  );

  const nav = el(
    "nav",
    { class: "nav", "aria-label": "Navigasi utama" },
    el("div", { class: "nav-label", text: "Workspace" }),
    ...NAV.flatMap((entry) => {
      const section = entry.route === "gta5"
        ? [el("div", { class: "nav-label", text: "GTA V (Phase 13)" })]
        : [];
      const button = el(
        "button",
        {
          class: "nav-item",
          type: "button",
          title: entry.hint,
          onclick: () => handlers.navigate?.(entry.route),
        },
        icon(entry.icon, 17),
        el("span", { text: entry.label }),
      );
      navButtons.set(entry.route, button);
      return [...section, button];
    }),
  );

  const collapseButton = el("button", {
    class: "sidebar-collapse-btn",
    type: "button",
    text: "«",
    title: "Kecilkan sidebar (ikon saja)",
    "aria-label": "Kecilkan sidebar",
    "aria-pressed": "false",
  });
  const resetLayoutButton = el("button", {
    class: "sidebar-reset-btn",
    type: "button",
    text: "Reset layout",
    title: "Kembalikan ukuran sidebar & panel ke bawaan",
  });
  const sidebarFooter = el(
    "div",
    { class: "sidebar-footer" },
    el("span", { class: "phase-chip" }, el("span", { class: "phase-dot" }), "PHASE 5"),
    el("span", { class: "sidebar-footer-text", text: "Local SQLite · offline" }),
    el("span", { class: "sidebar-footer-text", text: "v0.1.0" }),
    resetLayoutButton,
  );

  const sidebar = el(
    "aside",
    { class: "sidebar" },
    el("div", { class: "sidebar-brand-row" }, brand, collapseButton),
    nav,
    sidebarFooter,
  );

  const title = el("h1", { class: "topbar-title", text: "Dashboard" });
  const subtitle = el("p", { class: "topbar-subtitle", text: "Memuat status database…" });
  const statusBadge = el("span", { class: "status-badge status-badge--warn", text: "Memuat" });

  const refreshButton = el(
    "button",
    {
      class: "btn btn--accent",
      type: "button",
      onclick: () => {
        if (handlers.refresh) {
          handlers.refresh();
        }
      },
    },
    icon("refresh", 15),
    el("span", { text: "Refresh" }),
  );

  const topbar = el(
    "header",
    { class: "topbar" },
    el("div", { class: "topbar-titles" }, title, subtitle),
    el("div", { class: "topbar-actions" }, statusBadge, refreshButton),
  );

  const view = el("main", { class: "workspace-body", id: "view", role: "region" });
  const workspace = el("section", { class: "workspace" }, topbar, view);
  const root = el("div", { class: "shell" }, sidebar, workspace);

  // Layout yang bisa diatur pengguna: sidebar collapsible + seret
  // lebar; ukuran tersimpan dan bisa di-reset (panel Studio ikut).
  let layout = loadLayout();
  function applySidebarLayout(): void {
    const width = layout.sidebarCollapsed ? 56 : layout.sidebarWidth;
    root.style.gridTemplateColumns = `${width}px minmax(0, 1fr)`;
    root.classList.toggle("shell--sidebar-collapsed", layout.sidebarCollapsed);
    collapseButton.textContent = layout.sidebarCollapsed ? "»" : "«";
    collapseButton.title = layout.sidebarCollapsed
      ? "Lebarkan sidebar"
      : "Kecilkan sidebar (ikon saja)";
    collapseButton.setAttribute("aria-label", collapseButton.title);
    collapseButton.setAttribute("aria-pressed", String(layout.sidebarCollapsed));
  }
  collapseButton.addEventListener("click", () => {
    layout = { ...layout, sidebarCollapsed: !layout.sidebarCollapsed };
    saveLayout(layout);
    applySidebarLayout();
  });
  resetLayoutButton.addEventListener("click", () => {
    layout = resetLayout();
    applySidebarLayout();
  });
  let dragStartWidth = layout.sidebarWidth;
  const sidebarHandle = createResizeHandle({
    axis: "x",
    label: "Lebar sidebar",
    onDelta: (delta, phase) => {
      if (layout.sidebarCollapsed) return;
      if (phase === "start") dragStartWidth = layout.sidebarWidth;
      layout = {
        ...layout,
        sidebarWidth: clampLayoutValue("sidebarWidth", dragStartWidth + delta),
      };
      applySidebarLayout();
      if (phase === "end") {
        dragStartWidth = layout.sidebarWidth;
        saveLayout(layout);
      }
    },
    onReset: () => {
      layout = { ...layout, sidebarWidth: DEFAULT_LAYOUT.sidebarWidth, sidebarCollapsed: false };
      dragStartWidth = layout.sidebarWidth;
      saveLayout(layout);
      applySidebarLayout();
    },
  });
  sidebarHandle.classList.add("sidebar-resize-handle");
  sidebar.appendChild(sidebarHandle);
  applySidebarLayout();

  replace(mount, root);

  return {
    root,
    view,
    title,
    subtitle,
    statusBadge,
    refreshButton,
    setActive(route: RouteId) {
      for (const [key, button] of navButtons) {
        if (key === route) {
          button.setAttribute("aria-current", "page");
        } else {
          button.removeAttribute("aria-current");
        }
      }
    },
    setSubtitle(text: string) {
      subtitle.textContent = text;
    },
    setTitle(text: string) {
      title.textContent = text;
      document.title = `${text} · Object Explorer`;
    },
    setStatusBadge(text: string, tone: "ok" | "warn" | "error") {
      statusBadge.textContent = text;
      statusBadge.className = `status-badge status-badge--${tone}`;
    },
    setBusy(busy: boolean) {
      refreshButton.disabled = busy;
    },
    onRefresh(handler: () => void) {
      handlers.refresh = handler;
    },
    onNavigate(handler: (route: RouteId) => void) {
      handlers.navigate = handler;
    },
  };
}
