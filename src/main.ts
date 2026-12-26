import "./styles/theme.css";

import { getDbStatus, isTauriRuntime } from "./lib/api";
import type { BadgeTone, RouteId, ViewContext } from "./lib/context";
import type { DbStatus } from "./lib/types";
import { el, icon, replace } from "./ui/dom";
import { createShell, type ViewRenderer } from "./ui/shell";
import { renderAssets } from "./views/assets";
import { renderCollision } from "./views/collision";
import { renderDashboard } from "./views/dashboard";
import { renderFavorites } from "./views/favorites";
import { renderIdeCatalog } from "./views/ide";
import { renderObjects } from "./views/objects";
import { renderSettings } from "./views/settings";
import { renderStudio } from "./views/studio";
import { renderTextures } from "./views/textures";
import { renderViewer } from "./views/viewer";

interface RouteDefinition {
  title: string;
  render: ViewRenderer;
}

const ROUTES: Record<RouteId, RouteDefinition> = {
  dashboard: { title: "Dashboard", render: renderDashboard },
  objects: { title: "Object Database", render: renderObjects },
  viewer: { title: "3D Explorer", render: renderViewer },
  studio: { title: "Mapping Studio", render: renderStudio },
  textures: { title: "Texture Browser", render: renderTextures },
  collision: { title: "Collision Explorer", render: renderCollision },
  favorites: { title: "Favorites", render: renderFavorites },
  assets: { title: "Asset Importer", render: renderAssets },
  ide: { title: "IDE Catalog", render: renderIdeCatalog },
  settings: { title: "Settings", render: renderSettings },
};

const ROUTE_IDS: RouteId[] = [
  "dashboard",
  "objects",
  "viewer",
  "studio",
  "textures",
  "collision",
  "favorites",
  "assets",
  "ide",
  "settings",
];

function parseRoute(hash: string): RouteId {
  const clean = hash.replace(/^#\/?/, "").toLowerCase();
  return (ROUTE_IDS as string[]).includes(clean) ? (clean as RouteId) : "dashboard";
}

async function bootstrap(): Promise<void> {
  const mount = document.getElementById("app");
  if (!mount) {
    throw new Error("Missing #app mount point");
  }

  const shell = createShell(mount);

  const state: {
    status: DbStatus | null;
    backendError: string | null;
    route: RouteId;
  } = { status: null, backendError: null, route: parseRoute(window.location.hash) };

  const ctx: ViewContext = {
    get status() {
      return state.status;
    },
    get backendError() {
      return state.backendError;
    },
    async reloadStatus() {
      shell.setBusy(true);
      try {
        state.status = await getDbStatus();
        state.backendError = null;
        applyStatusBadge(state.status);
      } catch (error) {
        state.status = null;
        state.backendError = error instanceof Error ? error.message : String(error);
        shell.setStatusBadge("Backend offline", "error");
      } finally {
        shell.setBusy(false);
      }
    },
    navigate(route: RouteId) {
      if (window.location.hash !== `#/${route}`) {
        window.location.hash = `#/${route}`;
      } else {
        render(route);
      }
    },
    setSubtitle(text: string) {
      shell.setSubtitle(text);
    },
    setStatusBadge(text: string, tone: BadgeTone) {
      shell.setStatusBadge(text, tone);
    },
    setBusy(busy: boolean) {
      shell.setBusy(busy);
    },
  };

  function applyStatusBadge(status: DbStatus): void {
    shell.setStatusBadge(
      `${status.objectCount.toLocaleString("id-ID")} objects · SQLite ${status.sqliteVersion.split(".")[0]}`,
      "ok",
    );
  }

  // Backend offline banner: shown once above views when IPC is unavailable.
  function renderBackendBanner(): HTMLElement | null {
    if (!state.backendError) {
      return null;
    }
    return el(
      "div",
      { class: "notice notice--danger", style: "margin-bottom:18px" },
      icon("alert", 18),
      el(
        "div",
        {},
        el("div", { class: "notice-title", text: "Backend lokal tidak tersedia" }),
        el("div", { class: "notice-text", text: state.backendError }),
      ),
    );
  }

  async function render(route: RouteId): Promise<void> {
    state.route = route;
    shell.setActive(route);
    const definition = ROUTES[route];
    shell.setTitle(definition.title);

    const host = el("div", { class: "route-host" });
    const banner = renderBackendBanner();

    replace(shell.view, banner ?? "", host);

    // Views render into their own container; the view root has no padding of
    // its own so `.view` padding on the shell is not doubled.
    definition.render(host, ctx);
  }

  window.addEventListener("hashchange", () => void render(parseRoute(window.location.hash)));

  shell.onRefresh(() => {
    void (async () => {
      await ctx.reloadStatus();
      await render(state.route);
    })();
  });

  shell.onNavigate((route) => ctx.navigate(route));

  // Initial load. The database status is fetched first so that views can show
  // a meaningful badge and banner on first paint.
  if (!isTauriRuntime()) {
    state.backendError =
      "Aplikasi ini berjalan di luar shell Tauri (browser biasa). Database SQLite lokal dan IPC tidak aktif. Jalankan `npm run tauri dev` untuk mode aplikasi penuh.";
    shell.setStatusBadge("Browser mode", "warn");
    await render(state.route);
    return;
  }

  await ctx.reloadStatus();
  await render(state.route);
}

void bootstrap();
