import {
  clearGlbCache,
  collisionPayload,
  ensureGlb,
  explorerModels,
  favoritesList,
  favoritesToggle,
  glbCacheInfo,
  listConversions,
  modelDetails,
  modelDiagnostic,
  readGlbBytes,
  textureThumbnail,
} from "../lib/api";
import type { ViewContext } from "../lib/context";
import type {
  CollisionPayload,
  ExplorerModel,
  FavoriteRow,
  GlbCacheInfo,
  ModelDetails,
  ModelDiagnostic,
} from "../lib/types";
import { formatBytes, formatNumber, truncate } from "../lib/format";
import { el, icon, replace } from "../ui/dom";
import { queueStudioEntry } from "../studio/library";
import { generatePawnCall, type PawnTarget } from "../studio/pawn";
import { takeQueuedViewerEntry } from "../lib/pending-viewer";
import {
  DEFAULT_COLLISION_OPTIONS,
  Viewer3D,
  type BackgroundPreset,
  type CameraPreset,
  type CollisionOptions,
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
    diagnostic: ModelDiagnostic | null;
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
    diagnostic: null,
  };

  // ---- collision overlay state (Phase 5)
  let selectionToken = 0;
  let collisionData: CollisionPayload | null = null;
  let collisionError: string | null = null;
  let collisionLoading = false;
  let collisionOptions: CollisionOptions = { ...DEFAULT_COLLISION_OPTIONS };
  let collisionHost: HTMLElement | null = null;
  let collisionDetails: ModelDetails | null = null;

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
      viewer.onCollisionSelect = () => renderCollisionBlock();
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
    const token = ++selectionToken;
    // Reset the collision overlay first so a previous model's geometry can
    // never linger over the newly selected one.
    collisionData = null;
    collisionError = null;
    collisionLoading = false;
    collisionDetails = null;
    viewer?.setCollision(null);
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
      if (token !== selectionToken || state.selected !== model.entryName) {
        return; // stale selection; a newer model owns the inspector now
      }
      state.details = details;
      // P11-6 diagnostic is explanatory only; failure never blocks preview.
      state.diagnostic = await modelDiagnostic(model.entryName).catch(() => null);
      if (token !== selectionToken || state.selected !== model.entryName) return;
      renderInspector(model, details, stats);
      // 4) Collision overlay from the sibling COL entry, when there is one.
      if (details.colAvailable && details.colEntry) {
        void loadCollision(model, details, token);
      }
      // Trigger GLB cache badge refresh on next list render.
      model.glbCached = true;
      renderList();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showError(message);
    }
  }

  // ---------------- collision overlay (Phase 5)
  async function loadCollision(
    model: ExplorerModel,
    details: ModelDetails,
    token: number,
  ): Promise<void> {
    if (!details.colEntry) {
      return;
    }
    collisionLoading = true;
    collisionError = null;
    renderCollisionBlock();
    try {
      const payload = await collisionPayload(details.colEntry);
      if (token !== selectionToken || state.selected !== model.entryName || disposed) {
        return; // stale async result for a model that is no longer selected
      }
      collisionData = payload;
      const wanted = details.modelName ?? model.entryName.replace(/\.dff$/i, "");
      getViewer().setCollision(payload, wanted);
      getViewer().setCollisionOptions(collisionOptions);
    } catch (error) {
      if (token !== selectionToken || state.selected !== model.entryName || disposed) {
        return;
      }
      collisionData = null;
      collisionError = error instanceof Error ? error.message : String(error);
      viewer?.setCollision(null);
    } finally {
      if (token === selectionToken && state.selected === model.entryName) {
        collisionLoading = false;
        renderCollisionBlock();
      }
    }
  }

  function collisionToggle(
    label: string,
    key: keyof CollisionOptions,
  ): HTMLElement {
    const input = el("input", {
      type: "checkbox",
      checked: collisionOptions[key],
      onchange: (event: Event) => {
        collisionOptions = {
          ...collisionOptions,
          [key]: (event.target as HTMLInputElement).checked,
        };
        viewer?.setCollisionOptions(collisionOptions);
      },
    });
    return el(
      "label",
      { class: "collision-toggle" },
      input,
      el("span", { text: label }),
    );
  }

  function renderCollisionBlock(): void {
    if (!collisionHost || !collisionDetails) {
      return;
    }
    const details = collisionDetails;
    const rows: HTMLElement[] = [
      kv("COL tersedia (body-valid)", details.colAvailable ? "ya" : "tidak"),
      kv("Status body COL", details.colBodyStatus ?? "—"),
      kv("COL entry", details.colEntry ?? "—"),
      kv("Arsip COL", details.colArchiveLabel ?? "—"),
      kv(
        "Resolusi COL",
        details.colResolution
          ? `${details.colResolution}${details.colModelName ? ` · model ${details.colModelName}` : ""}` +
              `${details.colHeaderModelId !== null ? ` · header #${details.colHeaderModelId}` : ""}` +
              `${details.colMagic ? ` · ${details.colMagic}` : ""}`
          : "—",
      ),
    ];
    if (details.colConflict) {
      rows.push(
        el("div", {
          class: "collision-status collision-status--error",
          text: `Selisih header COL tercatat — nama dipakai (nama-dulu P6-3): ${details.colConflict}`,
        }),
      );
    } else if (details.colProvenance) {
      rows.push(el("div", { class: "collision-note", text: details.colProvenance }));
    }

    if (!details.colAvailable || !details.colEntry) {
      rows.push(
        el("div", {
          class: "collision-status collision-status--none",
          text: details.colEntry
            ? `COL ditemukan tetapi tidak body-valid (${details.colResolution ?? "status tidak diketahui"}); ` +
              "overlay collision tidak ditampilkan dan tidak dihitung resolved."
            : "Tidak ada COL untuk model ini; overlay collision tidak ditampilkan.",
        }),
      );
    } else if (collisionLoading) {
      rows.push(
        el("div", {
          class: "collision-status",
          text: `Memuat collision dari ${details.colEntry}…`,
        }),
      );
    } else if (collisionError) {
      rows.push(
        el("div", {
          class: "collision-status collision-status--error",
          text: `Gagal memuat collision: ${collisionError}`,
        }),
      );
    } else if (collisionData) {
      const info = viewer?.collisionInfo();
      const model =
        info && info.modelIndex >= 0 ? collisionData.models[info.modelIndex] : undefined;
      if (!model) {
        rows.push(
          el("div", {
            class: "collision-status collision-status--error",
            text: "Payload collision kosong (tidak ada model di entry COL).",
          }),
        );
      } else {
        const statusKind = model.bodyStatus.startsWith("unsupported")
          ? "unsupported"
          : model.bodyStatus.startsWith("malformed")
            ? "malformed"
            : "ok";
        const statusText =
          statusKind === "ok"
            ? "ok — body COL ter-decode dari file"
            : statusKind === "unsupported"
              ? `${model.bodyStatus} — body tidak didukung, tidak ada geometri yang digambar`
              : `${model.bodyStatus} — body rusak, tidak ada geometri yang digambar`;
        rows.push(
          el("div", {
            class: `collision-status collision-status--${statusKind}`,
            text: statusText,
          }),
          kv(
            "Model COL",
            `${model.name || "(tanpa nama)"} · #${model.modelId} · ${model.magic}` +
              (info?.matchedByName ? " · cocok nama" : " · pilihan pertama"),
          ),
          kv(
            "Model di payload",
            `${formatNumber(collisionData.models.length)} (${formatNumber(collisionData.supportedModels)} ok, ${formatNumber(collisionData.unsupportedModels)} tidak ter-decode)`,
          ),
          kv("Sphere", formatNumber(model.spheres.length)),
          kv("Box", formatNumber(model.boxes.length)),
          kv("Vertex", formatNumber(model.mesh?.vertexCount ?? 0)),
          kv("Face", formatNumber(model.mesh?.faceCount ?? 0)),
          kv("Face group", formatNumber(model.faceGroups.length)),
          kv("Shadow face", formatNumber(model.shadow ? model.shadow.indices.length / 3 : 0)),
          kv(
            "Material byte",
            model.materialMin !== null && model.materialMax !== null
              ? `${model.materialMin}–${model.materialMax}`
              : "—",
          ),
        );
        if (info?.boxesTruncated || info?.spheresTruncated) {
          rows.push(
            el("div", {
              class: "collision-note",
              text:
                `Helper primitif dibatasi: sphere digambar ${formatNumber(info.spheresDrawn)}/${formatNumber(info.spheres)}, ` +
                `box ${formatNumber(info.boxesDrawn)}/${formatNumber(info.boxes)}.`,
            }),
          );
        }
        // P11-4 measurement readout + selected element inspector.
        const meas = info?.measurement;
        if (meas) {
          const v3 = (v: [number, number, number] | null) =>
            v ? v.map((x) => (Math.round(x * 100) / 100).toString()).join(" × ") : "—";
          rows.push(
            kv("Ukuran bbox header", `${v3(meas.headerSize)}${meas.headerDiagonal ? ` · diagonal ${(Math.round(meas.headerDiagonal * 100) / 100).toString()}` : ""}`),
            kv("Ukuran mesh collision", `${v3(meas.meshSize)}${meas.meshDiagonal ? ` · diagonal ${(Math.round(meas.meshDiagonal * 100) / 100).toString()}` : ""}`),
            kv("Radius bounding sphere", meas.boundingSphereRadius !== null ? (Math.round(meas.boundingSphereRadius * 100) / 100).toString() : "—"),
          );
          if (meas.degenerateFaces > 0 || meas.uncoveredFaces > 0 || meas.overlappingGroupFaces > 0) {
            rows.push(el("div", {
              class: "collision-note",
              text: `Diagnostic: ${meas.degenerateFaces} face degenerat · ${meas.uncoveredFaces} face tanpa face group · ${meas.overlappingGroupFaces} face tumpang tindih group.`,
            }));
          }
        }
        if (info?.selected) {
          rows.push(el("div", { class: "collision-status collision-status--ok", text: info.selected.title }));
          for (const [k, v] of info.selected.rows) rows.push(kv(k, v));
        } else if (model.bodySupported) {
          rows.push(el("div", {
            class: "collision-note",
            text: "Klik face/sphere/box collision di viewport untuk inspect elemen.",
          }));
        }
        const warnings = [...collisionData.warnings, ...model.warnings];
        if (warnings.length > 0) {
          rows.push(
            el(
              "div",
              { class: "collision-warnings" },
              ...warnings.slice(0, 4).map((w) => el("div", { text: w })),
            ),
          );
        }
      }
    }

    rows.push(
      el("div", {
        class: "collision-note",
        text: "Warna per indeks material file — nama material belum diverifikasi.",
      }),
      el(
        "div",
        { class: "collision-toggles" },
        collisionToggle("Tampilkan collision", "visible"),
        collisionToggle("Solid", "solid"),
        collisionToggle("Wireframe", "wireframe"),
        collisionToggle("BBox + bounding sphere", "bounds"),
        collisionToggle("Sembunyikan model", "hideModel"),
        collisionToggle("Overlay shadow", "shadow"),
        collisionToggle("Primitif sphere/box", "primitives"),
        collisionToggle("Face group", "faceGroups"),
      ),
    );
    replace(collisionHost, ...rows);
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

    // --- Provenance (Phase 6 P6-2): where every asset came from.
    const archiveText = (label: string | null, all: string[]): string =>
      label
        ? all.length > 1
          ? `${label} (+${all.length - 1} arsip lain: ${all.join(", ")})`
          : label
        : "Unknown";
    sections.push(
      el(
        "section",
        { class: "inspector-block" },
        el("h3", { class: "inspector-title", text: "Provenance" }),
        kv("Arsip DFF", archiveText(details.dffArchiveLabel, details.dffArchives)),
        kv(
          "Arsip TXD",
          details.txdArchiveLabel
            ? `${archiveText(details.txdArchiveLabel, details.txdArchives)}` +
                `${details.txdResolution ? ` · tingkat ${details.txdResolution}` : ""}`
            : details.txdResolution
              ? `tidak ter-resolve · tingkat ${details.txdResolution}`
              : "Unknown",
        ),
        kv(
          "IDE",
          details.ideFile
            ? `${details.ideFile} · section ${unknown(details.section)} · baris ${details.ideLineNo ?? "?"}` +
                `${details.ideCategory ? ` · kategori ${details.ideCategory}` : ""}` +
                `${details.ideDefinitions > 1 ? ` · ${details.ideDefinitions} definisi senama (pemenang resolver P6-3 ditampilkan)` : ""}`
            : "tidak ada definisi IDE",
        ),
        details.ideResolutionReason
          ? kv("Keputusan resolver", details.ideResolutionReason)
          : null,
        kv(
          "Arsip COL",
          details.colEntry
            ? `${details.colEntry} di ${details.colArchiveLabel ?? "Unknown"}` +
                `${details.colResolution ? ` · ${details.colResolution}` : ""}`
            : details.colConflict
              ? "selisih header tercatat (lihat Collision)"
              : "tidak ada",
        ),
      ),
    );

    // --- P11-6 resolver diagnostic (why this DFF/TXD/COL)
    const diag = state.diagnostic;
    if (diag) {
      const lines: string[] = [];
      if (diag.dff) lines.push(`DFF: ${diag.dff.chosen.archiveLabel} (faktor ${diag.dff.decidingFactor})`);
      if (diag.txd) lines.push(`TXD: ${diag.txd.chosen.archiveLabel} (faktor ${diag.txd.decidingFactor})`);
      if (diag.col) lines.push(`COL: ${diag.col.status}${diag.col.chosen ? ` · ${diag.col.chosen}` : ""}`);
      for (const m of diag.missing) lines.push(`Hilang: ${m}`);
      for (const c of diag.conflicts) lines.push(`Konflik: ${c}`);
      for (const u of diag.unsupported) lines.push(`Tidak didukung: ${u}`);
      for (const n of diag.notes) lines.push(n);
      sections.push(
        el(
          "section",
          { class: "inspector-block" },
          el("h3", { class: "inspector-title", text: "Diagnostic resolver (P11-6)" }),
          ...(lines.length
            ? lines.map((text) => el("div", { class: "collision-note", text }))
            : [el("div", { class: "collision-note", text: "Tidak ada masalah terdeteksi." })]),
        ),
      );
    }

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

    // --- Collision (Phase 5 overlay; content refreshed async by loadCollision)
    collisionDetails = details;
    collisionHost = el("div", { class: "collision-host" });
    sections.push(
      el(
        "section",
        { class: "inspector-block" },
        el("h3", { class: "inspector-title", text: "Collision" }),
        collisionHost,
      ),
    );
    renderCollisionBlock();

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
        min: "1",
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

    // One shared generator with the Studio exporter (src/studio/pawn.ts,
    // P6-4): same defaults (streamer draw distance 0.0 = game default),
    // same validation. The only explicit context difference is the
    // player target: the viewer writes the `playerid` variable (paste
    // context such as OnPlayerConnect), the Studio writes a literal.
    const generate = (): string => {
      const rawId = inputs.modelId.value.trim();
      const num = (input: HTMLInputElement): number =>
        input.value.trim() === "" ? Number.NaN : Number(input.value);
      const result = generatePawnCall(
        {
          modelId: rawId === "" ? null : Number(rawId),
          x: num(inputs.x),
          y: num(inputs.y),
          z: num(inputs.z),
          rx: num(inputs.rx),
          ry: num(inputs.ry),
          rz: num(inputs.rz),
        },
        {
          target: target.value as PawnTarget,
          precision: 3,
          playerIdMode: "variable",
        },
        model.entryName,
      );
      if (result.call === null) {
        return `// ${result.skipReason ?? "Input tidak valid"}`;
      }
      const notes = result.warnings.map((w) => `// WARNING ${w}`);
      return [result.call, ...notes].join("\n");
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
      el("div", {
        class: "inspector-empty",
        text:
          "Generator satu objek ini tidak mengatur material; slot tekstur+warna dan teks diatur di " +
          "inspector Mapping Studio dan diekspor dari sana (SetObjectMaterial[Text] dan sejenisnya). " +
          "Collision toggle belum didukung. Target player memakai variabel " +
          "playerid (konteks tempel seperti OnPlayerConnect); ekspor Studio menulis literal.",
      }),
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
  void loadModels().then(async () => {
    // Cross-view hand-off (P6-2): COL entry / IDE missing -> viewer.
    const pending = takeQueuedViewerEntry();
    if (!pending || disposed) return;
    try {
      const page = await explorerModels({
        query: pending.replace(/\.dff$/i, ""),
        limit: PAGE_SIZE,
        offset: 0,
      });
      const match = page.items.find(
        (m) => m.entryName.toLowerCase() === pending.toLowerCase(),
      );
      if (match) {
        await selectModel(match);
      } else {
        showError(`Model ${pending} tidak ditemukan di arsip ter-scan; tidak ada yang dipilih.`);
      }
    } catch (error) {
      showError(error instanceof Error ? error.message : String(error));
    }
  });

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

  // Debug/validation hook (used by CDP scripts): read collision state and
  // flip overlay options without driving the DOM.
  const debugHook = {
    collisionInfo: () => getViewer().collisionInfo(),
    setCollisionOptions: (options: Partial<CollisionOptions>) => {
      collisionOptions = { ...collisionOptions, ...options };
      return getViewer().setCollisionOptions(collisionOptions);
    },
    selected: () => state.selected,
    selectCollision: (sel: Parameters<Viewer3D["selectCollision"]>[0]) =>
      getViewer().selectCollision(sel),
    pickCollisionCenter: () => {
      const host = viewportHost.getBoundingClientRect();
      return getViewer().pickCollision(host.left + host.width / 2, host.top + host.height / 2);
    },
  };
  (window as unknown as { __objectExplorerViewer?: typeof debugHook }).__objectExplorerViewer =
    debugHook;

  // ---------------- cleanup on route change
  const cleanup = (): void => {
    disposed = true;
    selectionToken += 1;
    const w = window as unknown as { __objectExplorerViewer?: typeof debugHook };
    if (w.__objectExplorerViewer === debugHook) {
      delete w.__objectExplorerViewer;
    }
    viewer?.dispose();
    viewer = null;
  };
  window.addEventListener("hashchange", cleanup, { once: true });

  void ctx;
}
