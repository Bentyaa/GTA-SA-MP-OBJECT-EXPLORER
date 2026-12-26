import {
  clearGlbCache,
  ensureGlb,
  explorerModels,
  favoritesList,
  favoritesToggle,
  glbCacheInfo,
  listConversions,
  modelDetails,
  readGlbBytes,
  textureThumbnail,
} from "../lib/api";
import type { ViewContext } from "../lib/context";
import type {
  ExplorerModel,
  FavoriteRow,
  GlbCacheInfo,
  ModelDetails,
} from "../lib/types";
import { formatBytes, formatNumber, truncate } from "../lib/format";
import { el, icon, replace } from "../ui/dom";
import { queueStudioEntry } from "../studio/library";
import {
  Viewer3D,
  type BackgroundPreset,
  type CameraPreset,
  type DisplayMode,
  type LightingPreset,
} from "../three/viewer";

const PAGE_SIZE = 40;

interface ViewerPrefs {
  cacheLimit: number;
  lighting: LightingPreset;
  background: BackgroundPreset;
  autoFit: boolean;
  grid: boolean;
  axes: boolean;
  shadows: boolean;
}

const PREFS_KEY = "object-explorer.viewer-prefs";

function loadPrefs(): ViewerPrefs {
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
    if (!raw) {
      return defaults;
    }
    return { ...defaults, ...(JSON.parse(raw) as Partial<ViewerPrefs>) };
  } catch {
    return defaults;
  }
}

export function savePrefs(prefs: ViewerPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Preferences are best-effort; storage failure must not break the viewer.
  }
}

export function renderViewer(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Interactive 3D Object Explorer");

  const prefs = loadPrefs();
  let viewer: Viewer3D | null = null;
  let disposed = false;

  // ---- state
  const state: {
    query: string;
    offset: number;
    total: number;
    items: ExplorerModel[];
    selected: string | null;
    loading: boolean;
    favorites: Set<string>;
    textureCache: Map<string, string>;
    details: ModelDetails | null;
  } = {
    query: "",
    offset: 0,
    total: 0,
    items: [],
    selected: null,
    loading: false,
    favorites: new Set(),
    textureCache: new Map(),
    details: null,
  };

  // ---------------- layout skeleton
  const listHost = el("div", { class: "viewer-list" });
  const viewportHost = el("div", { class: "viewer-canvas-host" });
  const overlay = el("div", { class: "viewer-overlay" });
  const topControlsHost = el("div", { class: "viewer-controls" });
  const inspectorHost = el("div", { class: "viewer-inspector" });

  const root = el(
    "div",
    { class: "viewer-shell" },
    el(
      "aside",
      { class: "viewer-pane viewer-pane--left" },
      el(
        "div",
        { class: "viewer-pane-head" },
        el("h2", { class: "panel-title", text: "Models" }),
        el("span", { class: "panel-hint", text: "DFF di arsip" }),
        el(
          "button",
          {
            class: "pane-collapse pane-collapse--left",
            type: "button",
            title: "Lipat panel kiri",
            onclick: () => root.classList.toggle("left-collapsed"),
          },
          el("span", { class: "collapse-label", text: "◀" }),
        ),
      ),
      listHost,
    ),
    el(
      "section",
      { class: "viewer-stage" },
      el("div", { class: "viewer-canvas-wrap" }, viewportHost, overlay),
      topControlsHost,
    ),
    el(
      "aside",
      { class: "viewer-pane viewer-pane--right" },
      el(
        "div",
        { class: "viewer-pane-head" },
        el("h2", { class: "panel-title", text: "Inspector" }),
        el("span", { class: "panel-hint", text: "Data nyata" }),
        el(
          "button",
          {
            class: "pane-collapse pane-collapse--right",
            type: "button",
            title: "Lipat panel kanan",
            onclick: () => root.classList.toggle("right-collapsed"),
          },
          el("span", { class: "collapse-label", text: "▶" }),
        ),
      ),
      inspectorHost,
    ),
  );
  replace(container, root);

  // ---------------- viewer bootstrap (lazy, once)
  function getViewer(): Viewer3D {
    if (!viewer) {
      viewer = new Viewer3D(viewportHost);
      viewer.cacheLimit = prefs.cacheLimit;
      viewer.autoFit = prefs.autoFit;
      viewer.setLighting(prefs.lighting);
      viewer.setBackground(prefs.background);
      viewer.setGridVisible(prefs.grid);
      viewer.setAxesVisible(prefs.axes);
      if (!prefs.shadows) {
        // Lighting preset "flat" disables shadow map; otherwise leave as set.
        viewer.setLighting(prefs.lighting);
      }
    }
    return viewer;
  }

  // ---------------- model list (paginated, lazy)
  function renderList(): void {
    const rows = state.items.map((m) => {
      const selected = state.selected === m.entryName;
      const star = state.favorites.has(m.entryName) ? "★" : "☆";
      return el(
        "button",
        {
          class: selected ? "model-row model-row--active" : "model-row",
          type: "button",
          title: m.modelName ? `${m.modelName} · ${m.entryName}` : m.entryName,
          onclick: () => void selectModel(m),
        },
        el(
          "span",
          { class: "model-row-id" },
          m.modelId !== null ? `#${m.modelId}` : "—",
        ),
        el(
          "span",
          { class: "model-row-main" },
          el("span", { class: "model-row-name", text: m.modelName ?? m.entryName }),
          el(
            "span",
            { class: "model-row-sub" },
            el("span", { text: truncate(m.entryName, 26) }),
            m.glbCached ? el("span", { class: "badge badge--ok", text: "GLB" }) : null,
            el("span", { text: star }),
          ),
        ),
      );
    });

    const pager = el(
      "div",
      { class: "pager" },
      el(
        "button",
        {
          class: "pager-btn",
          type: "button",
          disabled: state.offset <= 0,
          onclick: () => {
            state.offset = Math.max(0, state.offset - PAGE_SIZE);
            void loadModels();
          },
        },
        icon("chevronLeft", 14),
      ),
      el("span", {
        class: "pager-info",
        text: `${Math.floor(state.offset / PAGE_SIZE) + 1} / ${Math.max(1, Math.ceil(state.total / PAGE_SIZE))}`,
      }),
      el(
        "button",
        {
          class: "pager-btn",
          type: "button",
          disabled: state.offset + PAGE_SIZE >= state.total,
          onclick: () => {
            state.offset += PAGE_SIZE;
            void loadModels();
          },
        },
        icon("chevronRight", 14),
      ),
    );

    replace(
      listHost,
      el("div", { class: "viewer-search" }, el("div", {
        class: "form-label",
        text: `${formatNumber(state.total)} DFF`,
      })),
      el("div", { class: "model-list" }, ...rows),
      rows.length === 0
        ? el("div", { class: "empty-state" }, el("div", { class: "empty-title", text: "Tidak ada model" }), el("div", { class: "empty-text", text: state.query ? "Coba kata kunci lain." : "Scan IMG dan impor IDE dulu di Asset Importer." }))
        : null,
      pager,
    );
  }

  async function loadModels(): Promise<void> {
    state.loading = true;
    try {
      const page = await explorerModels({
        query: state.query,
        limit: PAGE_SIZE,
        offset: state.offset,
      });
      state.items = page.items;
      state.total = page.total;
    } catch (error) {
      state.items = [];
      state.total = 0;
      showError(error instanceof Error ? error.message : String(error));
    } finally {
      state.loading = false;
      renderList();
    }
  }

  // ---------------- toolbar (display, lighting, camera, background)
  function renderControls(): void {
    const modeButtons: { mode: DisplayMode; label: string }[] = [
      { mode: "textured", label: "Textured" },
      { mode: "solid", label: "Solid" },
      { mode: "wireframe", label: "Wire" },
      { mode: "material", label: "Material" },
      { mode: "bbox", label: "BBox" },
    ];
    const camButtons: { preset: CameraPreset; label: string }[] = [
      { preset: "front", label: "Front" },
      { preset: "back", label: "Back" },
      { preset: "left", label: "Left" },
      { preset: "right", label: "Right" },
      { preset: "top", label: "Top" },
      { preset: "bottom", label: "Bottom" },
      { preset: "iso", label: "Iso" },
    ];
    const lightOptions: { value: LightingPreset; label: string }[] = [
      { value: "studio", label: "Studio" },
      { value: "outdoor", label: "Outdoor" },
      { value: "dim", label: "Dim" },
      { value: "flat", label: "Flat" },
    ];
    const bgOptions: { value: BackgroundPreset; label: string }[] = [
      { value: "obsidian", label: "Obsidian" },
      { value: "void", label: "Void" },
      { value: "slate", label: "Slate" },
      { value: "graphite", label: "Graphite" },
    ];

    const row1 = el(
      "div",
      { class: "control-row" },
      el("span", { class: "control-label", text: "Mode" }),
      el(
        "div",
        { class: "segmented" },
        ...modeButtons.map((b) =>
          el("button", {
            class: viewer?.getDisplayMode() === b.mode ? "seg seg--active" : "seg",
            type: "button",
            text: b.label,
            onclick: () => {
              viewer?.setDisplayMode(b.mode);
              renderControls();
            },
          }),
        ),
      ),
      el("span", { class: "control-label", text: "Grid" }),
      toggleButton("Grid", prefs.grid, (v) => {
        prefs.grid = v;
        viewer?.setGridVisible(v);
        savePrefs(prefs);
      }),
      toggleButton("Axes", prefs.axes, (v) => {
        prefs.axes = v;
        viewer?.setAxesVisible(v);
        savePrefs(prefs);
      }),
    );

    const row2 = el(
      "div",
      { class: "control-row" },
      el("span", { class: "control-label", text: "Camera" }),
      el(
        "div",
        { class: "segmented segmented--wrap" },
        ...camButtons.map((b) =>
          el("button", {
            class: "seg",
            type: "button",
            text: b.label,
            onclick: () => viewer?.setCameraPreset(b.preset),
          }),
        ),
        el("button", {
          class: "seg",
          type: "button",
          text: "Fit",
          onclick: () => viewer?.fitCamera(),
        }),
        el("button", {
          class: "seg",
          type: "button",
          text: "Reset",
          onclick: () => {
            viewer?.fitCamera();
          },
        }),
      ),
      el("span", { class: "control-label", text: "Light" }),
      el(
        "select",
        {
          class: "select select--compact",
          "aria-label": "Lighting preset",
          onchange: (event: Event) => {
            prefs.lighting = (event.target as HTMLSelectElement).value as LightingPreset;
            viewer?.setLighting(prefs.lighting);
            savePrefs(prefs);
          },
        },
        ...lightOptions.map((o) =>
          el("option", { value: o.value, text: o.label, selected: prefs.lighting === o.value }),
        ),
      ),
      el(
        "select",
        {
          class: "select select--compact",
          "aria-label": "Background preset",
          onchange: (event: Event) => {
            prefs.background = (event.target as HTMLSelectElement).value as BackgroundPreset;
            viewer?.setBackground(prefs.background);
            savePrefs(prefs);
          },
        },
        ...bgOptions.map((o) =>
          el("option", { value: o.value, text: o.label, selected: prefs.background === o.value }),
        ),
      ),
    );

    replace(topControlsHost, row1, row2);
  }

  function toggleButton(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
    return el("button", {
      class: value ? "seg seg--active" : "seg",
      type: "button",
      text: label,
      onclick: () => {
        onChange(!value);
        renderControls();
      },
    });
  }

  // ---------------- overlay notifications
  let overlayTimer = 0;
  function showOverlay(text: string, kind: "info" | "error" | "ok" = "info"): void {
    replace(
      overlay,
      el("div", { class: `viewer-toast viewer-toast--${kind}`, text }),
    );
    window.clearTimeout(overlayTimer);
    overlayTimer = window.setTimeout(() => replace(overlay), 3200);
  }

  function showError(text: string): void {
    replace(
      overlay,
      el("div", { class: "viewer-error" }, icon("alert", 16), el("span", { text })),
    );
  }

  // ---------------- selection / load
  async function selectModel(model: ExplorerModel): Promise<void> {
    if (state.selected === model.entryName) {
      return;
    }
    state.selected = model.entryName;
    renderList();
    showOverlay(`Memuat ${model.entryName}…`);

    try {
      // 1) Make sure GLB is in the conversion cache (cheap on cache hit).
      const conv = await ensureGlb(model.entryName);
      if (conv.status !== "ok") {
        showError(`Konversi ${model.entryName}: ${conv.status}`);
        return;
      }
      // 2) Read raw bytes over local IPC (ArrayBuffer) and parse in Three.js.
      const buffer = await readGlbBytes(model.entryName);
      const stats = await getViewer().load(model.entryName, buffer);
      showOverlay(
        `${model.entryName}: ${formatNumber(stats.triangles)} triangle, ${formatNumber(stats.materials)} material, ${formatNumber(stats.textures)} tekstur`,
        "ok",
      );

      // 3) Metadata from SQLite (never fabricated).
      const details = await modelDetails(model.entryName);
      state.details = details;
      renderInspector(model, details, stats);
      // Trigger GLB cache badge refresh on next list render.
      model.glbCached = true;
      renderList();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showError(message);
    }
  }

  // ---------------- inspector
  function renderInspector(
    model: ExplorerModel,
    details: ModelDetails,
    stats: {
      meshes: number;
      triangles: number;
      vertices: number;
      materials: number;
      textures: number;
      size: [number, number, number];
    },
  ): void {
    const unknown = (v: unknown): string => (v === null || v === undefined || v === "" ? "Unknown" : String(v));
    const vec = (v: [number, number, number] | null): string =>
      v ? `${v[0].toFixed(2)}, ${v[1].toFixed(2)}, ${v[2].toFixed(2)}` : "Unknown";
    const dims = details.dimensions ?? stats.size;

    const sections: HTMLElement[] = [];

    // --- Model
    sections.push(
      el(
        "section",
        { class: "inspector-block" },
        el("h3", { class: "inspector-title", text: "Model" }),
        kv("Model ID", details.modelId !== null ? `#${details.modelId}` : "Unknown"),
        kv("Model name", unknown(details.modelName)),
        kv("Section", unknown(details.section)),
        kv("DFF file", details.entryName),
        kv("TXD file", unknown(details.txdName)),
        kv(
          "Conversion",
          details.glbStatus === "ok" ? (details.cached ? "cached" : "ok") : details.glbStatus,
        ),
      ),
    );

    // --- Geometry
    sections.push(
      el(
        "section",
        { class: "inspector-block" },
        el("h3", { class: "inspector-title", text: "Geometry" }),
        kv("Vertices", formatNumber(stats.vertices)),
        kv("Triangles", formatNumber(stats.triangles)),
        kv("Meshes", formatNumber(stats.meshes)),
        kv("Geometries", details.geometryCount !== null ? formatNumber(details.geometryCount) : `${stats.meshes} (GLB)`),
        kv("Materials", formatNumber(stats.materials)),
        kv("Textures", formatNumber(stats.textures)),
        kv("BBox min", vec(details.bboxMin)),
        kv("BBox max", vec(details.bboxMax)),
        kv("Dimensions", vec(dims)),
        kv("Alpha", details.hasAlpha || stats.textures > 0 ? (details.hasAlpha ? "ya" : "tidak") : "Unknown"),
      ),
    );

    // --- Collision
    sections.push(
      el(
        "section",
        { class: "inspector-block" },
        el("h3", { class: "inspector-title", text: "Collision" }),
        kv("COL available", details.colAvailable ? "ya" : "tidak"),
        kv("COL entry", unknown(details.colEntry)),
      ),
    );

    // --- Textures (thumbnails, lazy)
    const texItems = details.textureNames.slice(0, 8);
    const texHost = el("div", { class: "tex-strip" });
    sections.push(
      el(
        "section",
        { class: "inspector-block" },
        el("h3", { class: "inspector-title", text: `Textures (${formatNumber(details.textureNames.length)})` }),
        texItems.length > 0
          ? texHost
          : el("div", { class: "inspector-empty", text: "Tidak ada tekstur ter-resolve." }),
      ),
    );

    // --- Pawn generator
    const pawn = createPawnGenerator(details, model);

    // --- favorite button
    const favButton = el(
      "button",
      {
        class: state.favorites.has(model.entryName) ? "btn btn--accent" : "btn",
        type: "button",
        onclick: () => void toggleFavorite(model),
      },
      icon("sparkle", 14),
      el("span", { text: state.favorites.has(model.entryName) ? "Hapus favorit" : "Simpan favorit" }),
    );

    const toStudioButton = el(
      "button",
      {
        class: "btn",
        type: "button",
        title: "Tambahkan model ini ke Scene Mapping Studio",
        onclick: () => {
          queueStudioEntry({
            entryName: model.entryName,
            modelId: model.modelId,
            modelName: model.modelName ?? "",
            section: model.section,
            sizeBytes: model.sizeBytes,
          });
          ctx.navigate("studio");
        },
      },
      icon("cube", 14),
      el("span", { text: "Tambah ke Mapping Studio" }),
    );

    sections.push(el("div", { class: "inspector-actions" }, favButton, toStudioButton));

    replace(inspectorHost, ...sections, pawn);

    // Load thumbnails asynchronously (uses server-side cache).
    if (texItems.length > 0 && details.txdName) {
      void loadThumbnails(texHost, details, texItems);
    } else if (texItems.length > 0) {
      // No IDE txd name: try to discover via texture browser on the DFF name is
      // not possible without a TXD entry; thumbnails stay hidden rather than
      // guessing a wrong TXD.
      replace(
        texHost,
        el("div", {
          class: "inspector-empty",
          text: "Nama TXD tidak ada di IDE; thumbnail dilewati.",
        }),
      );
    }
  }

  async function loadThumbnails(
    host: HTMLElement,
    details: ModelDetails,
    names: string[],
  ): Promise<void> {
    const txdFile = details.txdName
      ? details.txdName.toLowerCase().endsWith(".txd")
        ? details.txdName.toLowerCase()
        : `${details.txdName.toLowerCase()}.txd`
      : null;
    if (!txdFile) {
      return;
    }
    for (const name of names) {
      if (disposed) {
        return;
      }
      const cacheKey = `${txdFile}|${name.toLowerCase()}`;
      let data = state.textureCache.get(cacheKey);
      if (!data) {
        try {
          data = await textureThumbnail(txdFile, name);
          state.textureCache.set(cacheKey, data);
        } catch {
          data = "";
        }
      }
      const card = el(
        "div",
        { class: "tex-card", title: name },
        data
          ? el("img", { class: "tex-thumb", src: data, alt: name })
          : el("div", { class: "tex-thumb tex-thumb--empty", text: "n/a" }),
        el("span", { class: "tex-name", text: truncate(name, 12) }),
      );
      host.appendChild(card);
    }
  }

  function kv(label: string, value: string): HTMLElement {
    return el(
      "div",
      { class: "inspector-row" },
      el("dt", { text: label }),
      el("dd", { text: value }),
    );
  }

  async function toggleFavorite(model: ExplorerModel): Promise<void> {
    try {
      const active = await favoritesToggle(
        model.modelId,
        model.entryName,
        model.modelName ?? model.entryName,
      );
      if (active) {
        state.favorites.add(model.entryName);
      } else {
        state.favorites.delete(model.entryName);
      }
      renderList();
      if (state.details) {
        const stats = getViewerStats();
        if (stats) {
          renderInspector(model, state.details, stats);
        }
      }
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
    }
  }

  function getViewerStats() {
    if (!viewer || !state.details) {
      return null;
    }
    const info = viewer.rendererInfo();
    // Prefer DB stats; fall back to renderer info for unknown values.
    return {
      meshes: info.geometries,
      triangles: state.details.triangleCount ?? 0,
      vertices: state.details.vertexCount ?? 0,
      materials: state.details.materialCount ?? 0,
      textures: state.details.textureCount ?? 0,
      size: state.details.dimensions ?? [0, 0, 0],
    };
  }

  // ---------------- Pawn generator
  function createPawnGenerator(details: ModelDetails, model: ExplorerModel): HTMLElement {
    const inputs = {
      modelId: el("input", {
        class: "input input--compact",
        type: "number",
        min: "0",
        value: details.modelId !== null ? String(details.modelId) : "",
        placeholder: "Model ID",
      }),
      x: el("input", { class: "input input--compact", type: "number", step: "0.01", value: "0" }),
      y: el("input", { class: "input input--compact", type: "number", step: "0.01", value: "0" }),
      z: el("input", { class: "input input--compact", type: "number", step: "0.01", value: "0" }),
      rx: el("input", { class: "input input--compact", type: "number", step: "0.01", value: "0" }),
      ry: el("input", { class: "input input--compact", type: "number", step: "0.01", value: "0" }),
      rz: el("input", { class: "input input--compact", type: "number", step: "0.01", value: "0" }),
    };

    const target = el(
      "select",
      { class: "select select--compact", "aria-label": "Pawn target" },
      el("option", { value: "streamer", text: "CreateDynamicObject (streamer)" }),
      el("option", { value: "samp", text: "CreateObject (SA-MP)" }),
      el("option", { value: "player", text: "CreatePlayerObject" }),
    );

    const output = el("pre", { class: "pawn-output" });

    const generate = (): string => {
      const id = Number(inputs.modelId.value);
      const nums = [
        Number(inputs.x.value),
        Number(inputs.y.value),
        Number(inputs.z.value),
        Number(inputs.rx.value),
        Number(inputs.ry.value),
        Number(inputs.rz.value),
      ];
      if (!Number.isInteger(id) || id < 0) {
        return "// Model ID harus bilangan bulat ≥ 0";
      }
      if (nums.some((n) => !Number.isFinite(n))) {
        return "// Koordinat/rotasi harus angka valid";
      }
      const [x, y, z, rx, ry, rz] = nums.map((n) => Number(n.toFixed(3)));
      switch (target.value) {
        case "samp":
          return `CreateObject(${id}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz});`;
        case "player":
          return `CreatePlayerObject(playerid, ${id}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz});`;
        default:
          return `CreateDynamicObject(${id}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}, -1, -1, -1, 300.0, 300.0);`;
      }
    };

    const update = (): void => {
      output.textContent = generate();
    };
    for (const input of Object.values(inputs)) {
      input.addEventListener("input", update);
    }
    target.addEventListener("change", update);

    const copy = async (text: string, label: string): Promise<void> => {
      try {
        await navigator.clipboard.writeText(text);
        showOverlay(`${label} disalin`, "ok");
      } catch {
        // Fallback for WebViews that block the async clipboard API.
        const area = document.createElement("textarea");
        area.value = text;
        document.body.appendChild(area);
        area.select();
        try {
          document.execCommand("copy");
          showOverlay(`${label} disalin`, "ok");
        } catch {
          showOverlay("Gagal menyalin", "error");
        }
        area.remove();
      }
    };

    const buttons = el(
      "div",
      { class: "pawn-actions" },
      el(
        "button",
        {
          class: "btn",
          type: "button",
          onclick: () => void copy(inputs.modelId.value || String(details.modelId ?? ""), "Model ID"),
        },
        el("span", { text: "Copy Model ID" }),
      ),
      el(
        "button",
        {
          class: "btn btn--accent",
          type: "button",
          onclick: () => void copy(output.textContent ?? "", "Pawn Code"),
        },
        el("span", { text: "Copy Pawn Code" }),
      ),
    );

    update();

    return el(
      "section",
      { class: "inspector-block inspector-pawn" },
      el("h3", { class: "inspector-title", text: "Pawn Code Generator" }),
      el(
        "div",
        { class: "pawn-grid" },
        el("label", {}, el("span", { text: "Model ID" }), inputs.modelId),
        el("label", {}, el("span", { text: "X" }), inputs.x),
        el("label", {}, el("span", { text: "Y" }), inputs.y),
        el("label", {}, el("span", { text: "Z" }), inputs.z),
        el("label", {}, el("span", { text: "RX" }), inputs.rx),
        el("label", {}, el("span", { text: "RY" }), inputs.ry),
        el("label", {}, el("span", { text: "RZ" }), inputs.rz),
        el("label", { class: "pawn-target" }, el("span", { text: "Fungsi" }), target),
      ),
      output,
      buttons,
      el(
        "div",
        { class: "inspector-empty", text: `${model.entryName}${details.modelId !== null ? ` · model #${details.modelId}` : ""}` },
      ),
    );
  }

  // ---------------- header (search + cache info)
  const searchInput = el("input", {
    class: "input",
    type: "search",
    placeholder: "Cari model / DFF / Model ID…",
    "aria-label": "Cari model untuk viewer",
  });
  let searchTimer = 0;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.query = searchInput.value;
      state.offset = 0;
      void loadModels();
    }, 200);
  });

  const cacheLabel = el("span", { class: "panel-hint", text: "cache —" });

  // Put the search above the controls inside the stage if desired; instead we
  // render it at the top of the left pane for a compact layout.
  listHost.before(
    el(
      "div",
      { class: "viewer-search" },
      searchInput,
      cacheLabel,
    ),
  );

  renderControls();
  void refreshFavorites();
  void refreshCacheInfo();
  void loadModels();

  async function refreshFavorites(): Promise<void> {
    try {
      const rows: FavoriteRow[] = await favoritesList();
      state.favorites = new Set(rows.map((r) => r.entryName));
      renderList();
    } catch {
      // favorites optional
    }
  }

  async function refreshCacheInfo(): Promise<void> {
    try {
      const info: GlbCacheInfo = await glbCacheInfo();
      cacheLabel.textContent = `cache ${formatNumber(info.entries)} · ${formatBytes(info.bytes)}`;
      void listConversions;
      void clearGlbCache;
    } catch {
      cacheLabel.textContent = "cache —";
    }
  }

  // ---------------- cleanup on route change
  const cleanup = (): void => {
    disposed = true;
    viewer?.dispose();
    viewer = null;
  };
  window.addEventListener("hashchange", cleanup, { once: true });

  void ctx;
}
