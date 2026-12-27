import { clearGlbCache, glbCacheInfo } from "../lib/api";
import type { ViewContext } from "../lib/context";
import type { GlbCacheInfo } from "../lib/types";
import { formatBytes, formatNumber } from "../lib/format";
import { el, icon, replace } from "../ui/dom";

const PREFS_KEY = "object-explorer.viewer-prefs";

interface ViewerPrefs {
  cacheLimit: number;
  lighting: string;
  background: string;
  autoFit: boolean;
  grid: boolean;
  axes: boolean;
  shadows: boolean;
}

function readPrefs(): ViewerPrefs {
  const defaults: ViewerPrefs = {
    cacheLimit: 3,
    lighting: "studio",
    background: "obsidian",
    autoFit: true,
    grid: true,
    axes: true,
    shadows: true,
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? { ...defaults, ...(JSON.parse(raw) as Partial<ViewerPrefs>) } : defaults;
  } catch {
    return defaults;
  }
}

function writePrefs(prefs: ViewerPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // storage optional
  }
}

export function renderSettings(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Pengaturan viewer & cache (lokal)");

  const prefs = readPrefs();
  const cacheHost = el("div", {});

  const cacheLimit = el("input", {
    class: "input input--compact",
    type: "number",
    min: "1",
    max: "6",
    value: String(prefs.cacheLimit),
    onchange: (event: Event) => {
      prefs.cacheLimit = Math.max(1, Math.min(6, Number((event.target as HTMLInputElement).value) || 3));
      writePrefs(prefs);
    },
  });
  const autoFit = el("input", {
    type: "checkbox",
    checked: prefs.autoFit,
    onchange: (event: Event) => {
      prefs.autoFit = (event.target as HTMLInputElement).checked;
      writePrefs(prefs);
    },
  });
  const grid = el("input", {
    type: "checkbox",
    checked: prefs.grid,
    onchange: (event: Event) => {
      prefs.grid = (event.target as HTMLInputElement).checked;
      writePrefs(prefs);
    },
  });
  const axes = el("input", {
    type: "checkbox",
    checked: prefs.axes,
    onchange: (event: Event) => {
      prefs.axes = (event.target as HTMLInputElement).checked;
      writePrefs(prefs);
    },
  });
  const shadows = el("input", {
    type: "checkbox",
    checked: prefs.shadows,
    onchange: (event: Event) => {
      prefs.shadows = (event.target as HTMLInputElement).checked;
      writePrefs(prefs);
    },
  });

  const root = el(
    "div",
    { class: "view" },
    el(
      "section",
      { class: "panel" },
      el(
        "div",
        { class: "panel-head" },
        icon("info", 15),
        el("h2", { class: "panel-title", text: "Viewer Preferences" }),
        el("span", { class: "panel-hint", text: "disimpan di localStorage" }),
      ),
      el(
        "div",
        { class: "panel-body stack" },
        el("label", { class: "settings-row" }, el("span", { text: "Model cache limit (1–6)" }), cacheLimit),
        el("label", { class: "settings-row" }, el("span", { text: "Auto-fit camera saat model dimuat" }), autoFit),
        el("label", { class: "settings-row" }, el("span", { text: "Grid default" }), grid),
        el("label", { class: "settings-row" }, el("span", { text: "Axes default" }), axes),
        el("label", { class: "settings-row" }, el("span", { text: "Shadows" }), shadows),
      ),
    ),
    el(
      "section",
      { class: "panel" },
      el(
        "div",
        { class: "panel-head" },
        icon("database", 15),
        el("h2", { class: "panel-title", text: "GLB Conversion Cache" }),
      ),
      cacheHost,
    ),
  );
  replace(container, root);

  async function loadCache(): Promise<void> {
    try {
      const info: GlbCacheInfo = await glbCacheInfo();
      replace(
        cacheHost,
        el(
          "div",
          { class: "panel-body stack" },
          el(
            "dl",
            { class: "kv" },
            el("dt", { text: "Directory" }),
            el("dd", { text: info.dir }),
            el("dt", { text: "Entries" }),
            el("dd", { text: formatNumber(info.entries) }),
            el("dt", { text: "Total size" }),
            el("dd", { text: formatBytes(info.bytes) }),
            ...(info.legacyEntries > 0
              ? [
                  el("dt", { text: "Cache lama (pra-P7-1b)" }),
                  el("dd", {
                    text: `${formatNumber(info.legacyEntries)} entri · ${formatBytes(info.legacyBytes)} — tidak dipakai sebagai GLB winner saat ini; terhapus hanya lewat tombol di bawah`,
                  }),
                ]
              : []),
          ),
          el(
            "div",
            { class: "form-actions" },
            el(
              "button",
              {
                class: "btn",
                type: "button",
                onclick: () => void clearCache(),
              },
              icon("close", 14),
              el("span", { text: "Hapus semua cache GLB" }),
            ),
          ),
        ),
      );
    } catch (error) {
      replace(
        cacheHost,
        el(
          "div",
          { class: "notice notice--danger", style: "margin:16px" },
          icon("alert", 16),
          el("div", {}, el("div", { class: "notice-title", text: "Gagal membaca cache" }), el("div", { class: "notice-text", text: error instanceof Error ? error.message : String(error) })),
        ),
      );
    }
  }

  async function clearCache(): Promise<void> {
    await clearGlbCache();
    await loadCache();
  }

  void loadCache();
}
