import "./styles/theme.css";

import { getDbStatus, isTauriRuntime } from "./lib/api";
import {
  findRecoverableDrafts,
  promptRecoveryDraft,
  promptRecoveryError,
  recoveryGate,
  setPendingRecovery,
} from "./lib/recovery";
import type { BadgeTone, RouteId, ViewContext } from "./lib/context";
import type { DbStatus } from "./lib/types";
import { el, icon, replace } from "./ui/dom";
import { createShell, type ViewRenderer } from "./ui/shell";


interface RouteDefinition {
  title: string;
  /**
   * P10-13 code-splitting: each view is its own chunk, loaded on first
   * navigation (three.js only ships with viewer/studio chunks). The
   * initial bundle is the shell + dashboard path only.
   */
  load: () => Promise<ViewRenderer>;
}

const ROUTES: Record<RouteId, RouteDefinition> = {
  dashboard: {
    title: "Dashboard",
    load: () => import("./views/dashboard").then((m) => m.renderDashboard),
  },
  objects: {
    title: "Object Database",
    load: () => import("./views/objects").then((m) => m.renderObjects),
  },
  viewer: {
    title: "3D Explorer",
    load: () => import("./views/viewer").then((m) => m.renderViewer),
  },
  studio: {
    title: "Mapping Studio",
    load: () => import("./views/studio").then((m) => m.renderStudio),
  },
  textures: {
    title: "Texture Browser",
    load: () => import("./views/textures").then((m) => m.renderTextures),
  },
  collision: {
    title: "Collision Explorer",
    load: () => import("./views/collision").then((m) => m.renderCollision),
  },
  favorites: {
    title: "Favorites",
    load: () => import("./views/favorites").then((m) => m.renderFavorites),
  },
  assets: {
    title: "Asset Importer",
    load: () => import("./views/assets").then((m) => m.renderAssets),
  },
  ide: {
    title: "IDE Catalog",
    load: () => import("./views/ide").then((m) => m.renderIdeCatalog),
  },
  gta5: {
    title: "GTA V Asset Browser",
    load: () => import("./views/gta5").then((m) => m.renderGta5),
  },
  settings: {
    title: "Settings",
    load: () => import("./views/settings").then((m) => m.renderSettings),
  },
};

/** Loaded view renderers, cached so revisits render synchronously. */
const rendererCache = new Map<RouteId, ViewRenderer>();
/** Monotonic render token: a slow chunk load must not paint over a
 * newer navigation. */
let renderToken = 0;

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
  "gta5",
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
    /** P10-1 one-line recovery outcome shown above the view. */
    recoveryNotice: string | null;
  } = {
    status: null,
    backendError: null,
    route: parseRoute(window.location.hash),
    recoveryNotice: null,
  };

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

  function renderRecoveryNotice(): HTMLElement | null {
    if (!state.recoveryNotice) return null;
    return el(
      "div",
      { class: "notice notice--info", style: "margin-bottom:18px" },
      icon("alert", 18),
      el("div", {}, el("div", { class: "notice-text", text: state.recoveryNotice })),
    );
  }

  /**
   * P10-1: offer crash-recovery at app startup, on the dashboard (or
   * whichever non-Studio route opens first) — not only after entering
   * Mapping Studio. The shared session gate guarantees no second
   * modal when Studio is entered afterwards; Pulihkan opens Studio
   * with the draft loaded dirty; Buang/Nanti change nothing else.
   * IPC failure is shown honestly with a retry, never swallowed.
   */
  async function checkStartupRecovery(): Promise<void> {
    if (state.route === "studio") return; // Studio prompts itself.
    let drafts;
    try {
      drafts = await findRecoverableDrafts();
    } catch (error) {
      promptRecoveryError(
        error instanceof Error ? error.message : String(error),
        () => void checkStartupRecovery(),
      );
      return;
    }
    const draft = drafts.find((d) => recoveryGate.shouldPrompt(d));
    if (!draft) return;
    promptRecoveryDraft(draft, {
      onRecover: (d) => {
        setPendingRecovery(d.draftKey);
        ctx.navigate("studio");
      },
      onDiscard: () => {
        state.recoveryNotice =
          "Draft autosave dibuang. Scene tersimpan manual tidak berubah.";
        void render(state.route);
      },
      onError: (message) => {
        state.recoveryNotice = message;
        void render(state.route);
      },
    });
  }

  async function render(route: RouteId): Promise<void> {
    const token = ++renderToken;
    state.route = route;
    shell.setActive(route);
    const definition = ROUTES[route];
    shell.setTitle(definition.title);

    const host = el("div", { class: "route-host" });
    const banner = renderBackendBanner();

    replace(shell.view, banner ?? "", renderRecoveryNotice() ?? "", host);

    let renderer = rendererCache.get(route);
    if (!renderer) {
      replace(host, el("div", { class: "notice", text: "Memuat tampilan…" }));
      try {
        renderer = await definition.load();
      } catch (error) {
        // Chunk load failure is shown honestly with a retry, never a
        // blank view.
        if (token !== renderToken) return;
        const retry = el("button", {
          class: "btn",
          type: "button",
          text: "Coba lagi",
          onclick: () => void render(route),
        });
        replace(
          host,
          el(
            "div",
            { class: "notice notice--danger" },
            el("div", {
              class: "notice-text",
              text: `Tampilan gagal dimuat: ${error instanceof Error ? error.message : String(error)}`,
            }),
            retry,
          ),
        );
        return;
      }
      rendererCache.set(route, renderer);
      if (token !== renderToken) return; // navigated away while loading
      replace(host);
    }

    // Views render into their own container; the view root has no padding of
    // its own so `.view` padding on the shell is not doubled.
    renderer(host, ctx);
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
  // Validation/introspection hook (same pattern as the Studio hook).
  (window as unknown as Record<string, unknown>).__objectExplorerRecovery = {
    checkStartup: () => checkStartupRecovery(),
    findDrafts: () => findRecoverableDrafts(),
    promptedKeys: () => recoveryGate.promptedKeys(),
    route: () => state.route,
  };
  // P10-1: recovery is offered at startup, not only inside Studio.
  void checkStartupRecovery();
}

void bootstrap();
