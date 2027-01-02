// Mapping Studio view — offline 3D mapping editor (Phase 4).
//
// Layout: Object Library (left) · Three.js viewport + toolbar (centre) ·
// Scene hierarchy + inspector (right) · status bar (bottom).
// All scene mutations go through commands (undo/redo) and the SceneDoc model;
// visuals are derived from the doc via Studio3D + src/lib/coords.ts.

import { ensureGlb, modelDetails, readGlbBytes, textureBrowser, textureImage } from "../lib/api";
import type { ViewContext } from "../lib/context";
import { formatBytes, formatNumber, formatTimestamp, truncate } from "../lib/format";
import {
  exportFolderGet,
  exportFolderReset,
  exportFolderSet,
  exportPawnFile,
  exportPresetGlobalLoad,
  sceneExportHistoryRecord,
  sceneExportPresetSave,
  groupTemplateDelete,
  groupTemplateList,
  groupTemplateRename,
  groupTemplateSave,
  sceneBookmarksSave,
  sceneCreate,
  sceneDelete,
  sceneDraftClear,
  sceneDraftList,
  sceneDraftLoad,
  sceneDraftSave,
  sceneDuplicate,
  sceneList,
  sceneLoad,
  sceneRemoveBuildingsSave,
  sceneRename,
  sceneSave,
} from "../lib/scenes";
import type {
  ExplorerFacet,
  ExplorerSort,
  ExplorerStatusFilter,
  ModelDetails,
  SceneBookmark,
  SceneDetail,
  SceneDraftSummary,
  SceneExportHistoryEntry,
  SceneExportPreset,
  GroupTemplateRow,
  SceneRemoveBuilding,
  SceneSummary,
} from "../lib/types";
import { exportWithOverwriteDialog, type ExportFolderInfo } from "../lib/export-file";
import {
  exportFolderInputProblem,
  isSameExportFolder,
  normalizeExportFolderInput,
} from "../lib/export-folder";
import {
  findRecoverableDrafts,
  peekPendingRecovery,
  promptRecoveryDraft,
  recoveryGate,
  takePendingRecovery,
} from "../lib/recovery";
import { el, icon, replace } from "../ui/dom";
import {
  clampLayoutValue,
  createResizeHandle,
  DEFAULT_LAYOUT,
  LAYOUT_RESET_EVENT,
  loadLayout,
  resetLayout,
  saveLayout,
  type LayoutState,
} from "../ui/layout";
import {
  confirmAction,
  modalIsOpen,
  openModal,
  promptText,
  setModalBody,
  type ModalHandle,
} from "../ui/modal";
import { Studio3D, type GizmoMode, type GizmoProbeSpec, type StudioSnap, type TransformSpaceMode } from "../three/studio";
import {
  AddItemsCommand,
  GroupCommand,
  ImportItemsCommand,
  LockCommand,
  MaterialCommand,
  RemoveBuildingDeleteCommand,
  RemoveItemsCommand,
  RenameCommand,
  ReplaceModelCommand,
  ReorderCommand,
  TransformCommand,
  VisibilityCommand,
  type IndexedItem,
  type TransformChange,
} from "../studio/commands";
import { History } from "../studio/history";
import {
  MATERIAL_SIZES,
  MATERIAL_TEXT_MAX,
  cloneMaterials,
  colorARGBText,
  defaultTextSlot,
  isTextSlot,
  materialsEqual,
  nextFreeMaterialSlot,
  parseColorARGB,
  utf8ByteLength,
  validateMaterials,
  type MaterialSlot,
} from "../studio/material";
import {
  EMPTY_HIERARCHY_FILTER,
  buildGroupVisibilityChanges,
  buildHierarchyList,
  buildNestGroupChanges,
  buildRenameGroupChanges,
  buildUngroupChanges,
  clampHierarchyScrollTop,
  computeGroupDrop,
  computeItemDrop,
  computeItemDropOnGroup,
  dropPositionFromOffset,
  groupDisplayPath,
  groupLeafName,
  groupMembers,
  groupParentPath,
  groupSummaries,
  hierarchyFilterActive,
  hierarchyGroupHead,
  hierarchyItemRow,
  hierarchyScrollTopToReveal,
  hierarchyWindow,
  uniqueGroupCopyName,
  validateGroupRename,
  type DropPosition,
  type HierarchyFilter,
  type HierarchyList,
  type HierarchyRowHandlers,
  type HierarchyWindow,
} from "../studio/hierarchy";
import {
  clearRecent,
  loadFavoriteEntries,
  loadRecent,
  pushRecent,
  searchLibrary,
  takeQueuedStudioEntry,
  toLibraryEntry,
  type LibraryEntry,
  type LibrarySearchFilters,
} from "../studio/library";
import { SHORTCUTS, matchShortcut, shortcutGroups } from "../studio/shortcuts";
import {
  buildContextMenu,
  isContextMenuClick,
  type ContextMenuModel,
} from "../studio/context-menu";
import {
  buildPieMenu,
  pieItemForKey,
  pieMenuBlocked,
  type PieMenuModel,
} from "../studio/pie-menu";
import { groupPathFromDisplay, validateGroupPath } from "../studio/groups";
import {
  clampMenuPosition,
  clampPieCenter,
  isTypingTag,
  nextMenuIndex,
} from "../studio/workflow-a11y";
import {
  applyModalDeltaWithPivot,
  createModalState,
  feedModalKey,
  medianPivot,
  modalDelta,
  modalIndicatorText,
  modalSnapEffective,
  type ModalMode,
  type ModalState,
  type PivotMode,
} from "../studio/modal-transform";
import {
  applyTransform,
  itemFromRow,
  newInstanceId,
  rowFromItem,
  SceneDoc,
  transformOf,
  type SceneItem,
  type TransformValues,
} from "../studio/model";
import {
  buildBatchTransformChanges,
  buildNudgeChanges,
  buildResetChanges,
  commonTransformValues,
  isNudgeKey,
  parseTransformInput,
  type TransformPart,
} from "../studio/transform-edit";
import {
  buildAlignChanges,
  buildArrayCopies,
  buildDistributeChanges,
  buildMirrorChanges,
  type AlignMode,
  type ArrangeAxis,
  type ArrangeResult,
} from "../studio/arrange";
import {
  buildReplaceModelPlan,
  stepPlacementRotation,
  type PlacementHit,
} from "../studio/placement";
import { buildDropPlan, snappedAnchorZ, type DropPlan } from "../studio/surface";
import {
  formatMeasureState,
  type MeasureHit,
} from "../studio/measurement";
import type { MeasureInfo } from "../three/studio";
import {
  autosaveDelayMs,
  autosaveDue,
  defaultBookmarkName,
  draftKeyForScene,
  jumpCoordinateFromFields,
  parseJumpCoordinate,
  uniqueBookmarkName,
  validateBookmark,
  type Vec3 as GtaVec3,
} from "../studio/environment";
import {
  exportPawn,
  TARGET_LABELS,
  type PawnExportOptions,
  type PawnExportResult,
  type PawnExportItem,
  type PawnTarget,
} from "../studio/pawn";
import {
  DEFAULT_EXPORT_PRESET,
  sanitizeExportPreset,
} from "../studio/export-preset";
import {
  checkScene,
  type SceneCheckItem,
  type SceneCheckResult,
  type SceneIssue,
} from "../studio/scene-check";
import {
  buildPasteItems,
  clipboardCount,
  getClipboard,
  serializeClipboard,
  setClipboard,
  type PasteMode,
} from "../studio/clipboard";
import {
  buildTemplateItems,
  parseTemplatePayload,
  serializeTemplate,
  templateNameTaken,
  templateSummary,
  validateTemplateName,
} from "../studio/templates";
import {
  PAWN_IMPORT_MAX_CHARS,
  parsePawnImport,
  type PawnImportResult,
} from "../studio/pawn-import";
import {
  CustomModelsPanel,
  type CustomModelInfo,
} from "../studio/custom-models";

interface StudioPrefs {
  snapEnabled: boolean;
  snapTranslate: number;
  snapRotate: number;
  snapScale: number;
  gridVisible: boolean;
  gridSize: number;
  gridStep: number;
  axesVisible: boolean;
  space: TransformSpaceMode;
  mode: GizmoMode;
  /** P9-2 uniform-scale lock in the inspector (proportional axes). */
  uniformScale: boolean;
  /** P9-6 grid centre follows the orbit target (snapped to steps). */
  gridFollow: boolean;
  /** P9-6 autosave draft on/off (draft never overwrites manual save). */
  autosaveEnabled: boolean;
  /** P10-5 RemoveBuilding 3D marker spheres on/off. */
  removeBuildingMarkersVisible: boolean;
  /** P10-8 gizmo surface snap; default off (approved drag feel). */
  surfaceSnapEnabled: boolean;
  /** B5 circle-select radius in client px (wheel-adjustable). */
  circleRadius: number;
  /** P12-2 modal rotate/scale pivot; default Median Point. */
  pivotMode: PivotMode;
}

const PREFS_KEY = "object-explorer.studio-prefs";
const LAST_SCENE_KEY = "object-explorer.studio-last-scene";
const LIB_PAGE_SIZE = 40;

const DEFAULT_PREFS: StudioPrefs = {
  snapEnabled: false,
  snapTranslate: 1,
  snapRotate: 15,
  snapScale: 0.1,
  gridVisible: true,
  gridSize: 100,
  gridStep: 1,
  axesVisible: true,
  space: "world",
  mode: "translate",
  uniformScale: false,
  gridFollow: true,
  autosaveEnabled: true,
  removeBuildingMarkersVisible: true,
  surfaceSnapEnabled: false,
  circleRadius: 60,
  pivotMode: "median",
};

function loadPrefs(): StudioPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<StudioPrefs>) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(prefs: StudioPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // best effort
  }
}

function rememberSceneId(id: number | null): void {
  try {
    if (id === null) localStorage.removeItem(LAST_SCENE_KEY);
    else localStorage.setItem(LAST_SCENE_KEY, String(id));
  } catch {
    // ignore
  }
}

function lastSceneId(): number | null {
  try {
    const raw = localStorage.getItem(LAST_SCENE_KEY);
    if (!raw) return null;
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

const TRANSFORM_FIELDS: { key: keyof TransformValues; label: string; group: "pos" | "rot" | "scale" }[] = [
  { key: "x", label: "X", group: "pos" },
  { key: "y", label: "Y", group: "pos" },
  { key: "z", label: "Z", group: "pos" },
  { key: "rx", label: "RX", group: "rot" },
  { key: "ry", label: "RY", group: "rot" },
  { key: "rz", label: "RZ", group: "rot" },
  { key: "sx", label: "SX", group: "scale" },
  { key: "sy", label: "SY", group: "scale" },
  { key: "sz", label: "SZ", group: "scale" },
];

function fmtVec(values: number[], precision = 2): string {
  return values.map((v) => (Number.isFinite(v) ? v.toFixed(precision) : "Unknown")).join(", ");
}

function safeFileName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, "_");
  return (cleaned || "mapping").slice(0, 80);
}

function almostEqual(a: number, b: number, eps = 1e-4): boolean {
  return Math.abs(a - b) <= eps;
}

function transformEquals(a: TransformValues, b: TransformValues): boolean {
  return (Object.keys(a) as (keyof TransformValues)[]).every((k) => almostEqual(a[k], b[k]));
}

export function renderStudio(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Mapping Studio — 3D scene editor offline");

  const prefs = loadPrefs();
  const doc = new SceneDoc();

  let studio: Studio3D | null = null;
  // Panel Model Custom + editor collision (src/studio/custom-models.ts);
  // dibuat sebelum init, sesudah semua helper view terdefinisi.
  let customPanel: CustomModelsPanel | null = null;
  let disposed = false;
  let sceneMeta: SceneSummary | null = null;
  let sceneName = "Untitled Scene";
  let dirty = false;
  let lastExportPath: string | null = null;
  let spawnCounter = 0;
  let liveDragging = false;
  let inspectorInputs: Partial<Record<keyof TransformValues, HTMLInputElement>> = {};
  // P9-2: relative Δ position mode for the multi-select inspector.
  // View state only; reset whenever the selection becomes single/empty.
  let relativePosMode = false;
  // P9-3 arrangement toolbar state (view only, not persisted).
  let arrangeAxis: ArrangeAxis = "x";
  let alignMode: AlignMode = "center";
  // P9-5 placement mode (view state): entry being placed, rz step
  // rotation, and how many objects this session has placed. Each
  // click is its own AddItemsCommand = one undo per placement.
  let placementEntry: LibraryEntry | null = null;
  let placementRotationDeg = 0;
  let placementCount = 0;
  let placementHit: PlacementHit | null = null;
  // P10-3 box select mode (view state, toolbar toggle). Mutually
  // exclusive with placement mode; selection only, never undo.
  let boxSelectMode = false;
  // B3 circle select mode (C). Eksklusif dengan letak/box/ukur/modal.
  let circleSelectMode = false;
  // P10-12 measure mode (view state, toolbar toggle). Mutually
  // exclusive with placement and box select; viewport-only, never
  // scene data / selection / undo.
  let measureMode = false;
  let measureState: MeasureInfo | null = null;
  // Blender B2 modal transform: snapshot of the unlocked selection at
  // modal start; preview applies modalDelta to the snapshot, confirm
  // records one TransformCommand, cancel re-applies the snapshot
  // exactly (no undo entry, no partial change).
  let modalTransform: {
    state: ModalState;
    ids: string[];
    before: Map<string, TransformValues>;
    mouseOrigin: { x: number; y: number } | null;
    /** P12-2 median of unlocked snapshot positions, fixed at start. */
    pivot: { x: number; y: number; z: number };
  } | null = null;
  // P9-6 environment: camera bookmarks for the open scene (persisted
  // per scene; held in memory until an unsaved scene is first saved),
  // jump-to-coordinate field state (survives toolbar rebuilds), and
  // autosave draft bookkeeping. The draft lives in its own table and
  // never overwrites the manual save.
  let bookmarks: SceneBookmark[] = [];
  let selectedBookmarkName = "";
  // RemoveBuilding entries: scene-level data of their own (per-player
  // native), persisted with the scene and in the autosave draft.
  let removeBuildings: SceneRemoveBuilding[] = [];
  const removeBuildingBinding = {
    get: () => removeBuildings.map((e) => ({ ...e })),
    set: (entries: SceneRemoveBuilding[]) => {
      removeBuildings = entries.map((e) => ({ ...e }));
      syncRemoveBuildingMarkers();
    },
  };
  // P10-4 export preset/history for the open scene. Preset null =
  // none stored for this scene yet (dialog falls back to the global
  // last-used preset, then defaults). History only ever records
  // files actually written; a cancelled overwrite records nothing.
  let exportPreset: SceneExportPreset | null = null;
  let exportHistory: SceneExportHistoryEntry[] = [];

  function syncRemoveBuildingMarkers(): void {
    studio?.setRemoveBuildingMarkers(removeBuildings, prefs.removeBuildingMarkersVisible);
  }
  const jumpFields = { x: "", y: "", z: "" };
  let autosaveTimer = 0;
  let firstDirtyAt: number | null = null;
  let lastChangeAt: number | null = null;
  let lastAutosavedAt: string | null = null;
  /** P10-1: last recovery-check IPC failure, surfaced honestly. */
  let lastRecoveryError: string | null = null;
  let autosaveInFlight = false;

  const detailCache = new Map<string, ModelDetails>();
  const detailPromises = new Map<string, Promise<ModelDetails | null>>();

  const libState: {
    tab: "objects" | "favorites" | "recent";
    query: string;
    offset: number;
    total: number;
    items: LibraryEntry[];
    favorites: LibraryEntry[];
    recent: LibraryEntry[];
    loading: boolean;
    // P10-6 advanced search (server-side filters/sort + facets).
    filters: Required<Omit<LibrarySearchFilters, "withModelId">>;
    categoryFacets: ExplorerFacet[];
    sectionFacets: ExplorerFacet[];
    queryMs: number | null;
  } = {
    tab: "objects",
    query: "",
    offset: 0,
    total: 0,
    items: [],
    favorites: [],
    recent: loadRecent(),
    loading: false,
    filters: {
      category: "",
      section: "",
      dffStatus: "",
      txdStatus: "",
      colStatus: "",
      sort: "name-asc",
    },
    categoryFacets: [],
    sectionFacets: [],
    queryMs: null,
  };

  // ------------------------------------------------------------ DOM skeleton
  const overlay = el("div", { class: "studio-overlay", "aria-live": "polite" });
  const viewportHost = el("div", { class: "studio-canvas-host" });
  const toolbar = el("div", { class: "studio-toolbar", role: "toolbar", "aria-label": "Pengaturan tool" });
  const sceneLabelEl = el("span", { class: "panel-hint", text: "belum disimpan" });
  const libCount = el("span", { class: "panel-hint", text: "" });
  const libList = el("div", { class: "studio-lib-list" });
  const libPager = el("div", { class: "studio-lib-pager" });
  let libTimer = 0;

  const libSearch = el("input", {
    class: "input input--compact",
    type: "search",
    placeholder: "Cari Model ID / nama / DFF…",
    "aria-label": "Cari objek",
    autocomplete: "off",
    spellcheck: "false",
    oninput: (event: Event) => {
      libState.query = (event.target as HTMLInputElement).value;
      libState.offset = 0;
      window.clearTimeout(libTimer);
      libTimer = window.setTimeout(() => void loadLibrary(), 180);
    },
  });

  // P10-6 filter controls. Category/section options come from the
  // backend facets of the text-query match set (counts shown); status
  // filters read the stored relations of the resolver-winning IDE
  // definition (TXD = IDE-name tier; stale relations are badged).
  const libFilterHost = el("div", { class: "studio-lib-filters" });
  function libFilterSelect(
    label: string,
    aria: string,
    options: [string, string][],
    value: string,
    onChange: (value: string) => void,
  ): HTMLElement {
    const select = el(
      "select",
      {
        class: "select select--compact studio-lib-filter",
        "aria-label": aria,
        title: aria,
        onchange: (event: Event) => {
          onChange((event.target as HTMLSelectElement).value);
          libState.offset = 0;
          void loadLibrary();
        },
      },
      ...options.map(([v, text]) =>
        el("option", { value: v, text, selected: v === value }),
      ),
    );
    return el(
      "label",
      { class: "studio-lib-filter-field" },
      el("span", { class: "control-label", text: label }),
      select,
    );
  }
  const STATUS_OPTIONS: [string, string][] = [
    ["", "Semua"],
    ["resolved", "Ada"],
    ["missing", "Hilang"],
    ["unknown", "Tanpa IDE"],
  ];
  function facetOptions(
    facets: ExplorerFacet[],
    current: string,
    allLabel: string,
  ): [string, string][] {
    const options: [string, string][] = [["", allLabel]];
    for (const facet of facets) {
      options.push([
        facet.value,
        `${facet.value === "none" ? "Tanpa IDE" : facet.value} (${formatNumber(facet.count)})`,
      ]);
    }
    if (current && !facets.some((f) => f.value === current)) {
      options.push([current, current === "none" ? "Tanpa IDE" : current]);
    }
    return options;
  }
  function renderLibraryFilters(): void {
    libFilterHost.hidden = libState.tab !== "objects";
    if (libState.tab !== "objects") return;
    const f = libState.filters;
    replace(
      libFilterHost,
      libFilterSelect(
        "Kategori",
        "Filter kategori IDE",
        facetOptions(libState.categoryFacets, f.category, "Semua kategori"),
        f.category,
        (v) => (f.category = v),
      ),
      libFilterSelect(
        "Section",
        "Filter section IDE",
        facetOptions(libState.sectionFacets, f.section, "Semua section"),
        f.section,
        (v) => (f.section = v),
      ),
      libFilterSelect("DFF", "Status DFF", STATUS_OPTIONS, f.dffStatus, (v) =>
        (f.dffStatus = v as ExplorerStatusFilter),
      ),
      libFilterSelect("TXD", "Status TXD (relasi IDE tersimpan)", STATUS_OPTIONS, f.txdStatus, (v) =>
        (f.txdStatus = v as ExplorerStatusFilter),
      ),
      libFilterSelect("COL", "Status COL (body-valid)", STATUS_OPTIONS, f.colStatus, (v) =>
        (f.colStatus = v as ExplorerStatusFilter),
      ),
      libFilterSelect(
        "Urut",
        "Urutan hasil library",
        [
          ["name-asc", "Nama A–Z"],
          ["name-desc", "Nama Z–A"],
          ["model-id-asc", "Model ID ↑"],
          ["model-id-desc", "Model ID ↓"],
          ["size-asc", "Ukuran ↑"],
          ["size-desc", "Ukuran ↓"],
        ],
        f.sort,
        (v) => (f.sort = v as ExplorerSort),
      ),
      el("p", {
        class: "panel-hint studio-lib-filter-note",
        text: "Filter pada definisi pemenang resolver; duplikat tetap terhitung. TXD/COL dari relasi tersimpan.",
      }),
    );
  }

  const tabDefs: { key: "objects" | "favorites" | "recent"; label: string }[] = [
    { key: "objects", label: "Objects" },
    { key: "favorites", label: "Favorites" },
    { key: "recent", label: "Recent" },
  ];
  const tabButtons = new Map<"objects" | "favorites" | "recent", HTMLButtonElement>();

  const addAssetHost = el(
    "div",
    { class: "studio-add-asset" },
    el(
      "div",
      { class: "studio-pane-head" },
      el("h2", { class: "panel-title", text: "Add Asset" }),
      libCount,
    ),
    el(
      "div",
      { class: "studio-tabs" },
      ...tabDefs.map((def) => {
        const button = el("button", {
          class: "seg",
          type: "button",
          text: def.label,
          title: `Tab Add Asset: ${def.label}`,
          "aria-pressed": String(def.key === "objects"),
          onclick: () => {
            libState.tab = def.key;
            libState.offset = 0;
            renderLibrary();
            if (def.key === "objects") void loadLibrary();
          },
        });
        tabButtons.set(def.key, button);
        return button;
      }),
    ),
    el("div", { class: "studio-lib-search" }, libSearch),
    libFilterHost,
    libList,
    libPager,
  );
  const leftPane = el(
    "aside",
    { class: "studio-pane studio-pane--left" },
    addAssetHost,
  );

  const placementBar = el("div", {
    class: "studio-placement-bar",
    hidden: true,
    "data-placement-bar": "true",
  });
  const modalBar = el("div", {
    class: "studio-placement-bar blender-modal-bar",
    hidden: true,
    "data-modal-bar": "true",
    role: "status",
    "aria-live": "polite",
    "aria-label": "Status transform modal",
  });
  const stage = el(
    "section",
    { class: "studio-stage" },
    toolbar,
    el("div", { class: "studio-canvas-wrap" }, viewportHost, overlay, placementBar, modalBar),
  );

  const hierarchyHost = el("div", {
    class: "studio-hierarchy",
    tabindex: -1,
    "aria-label": "Scene hierarchy",
  });
  // P9-1 hierarchy search/filter. View state only: filtering never
  // touches the document, selection, or undo history.
  const hierarchyFilter: HierarchyFilter = { ...EMPTY_HIERARCHY_FILTER };
  // P9-4 collapsed groups. View state only: never saved with the
  // scene, never in undo history, and ignored while a filter is
  // active so search matches stay visible.
  const collapsedGroups = new Set<string>();
  const hierarchyFilterCount = el("span", { class: "panel-hint studio-hier-filter-count", text: "" });
  const hierarchySearch = el("input", {
    class: "input input--compact studio-hier-search",
    type: "search",
    placeholder: "Cari nama / Model ID / grup…",
    "aria-label": "Cari di hierarchy",
    autocomplete: "off",
    spellcheck: "false",
    "data-hier-filter": "query",
    oninput: (event: Event) => {
      hierarchyFilter.query = (event.target as HTMLInputElement).value;
      refreshHierarchy();
    },
  });
  const hierarchyVisibleOnlyBtn = el("button", {
    class: "seg studio-hier-filter-btn",
    type: "button",
    text: "Visible",
    title: "Hanya objek visible di viewport",
    "aria-pressed": "false",
    "data-hier-filter": "visible-only",
    onclick: () => {
      hierarchyFilter.visibleOnly = !hierarchyFilter.visibleOnly;
      syncHierarchyFilterButtons();
      refreshHierarchy();
    },
  });
  const hierarchyLockedOnlyBtn = el("button", {
    class: "seg studio-hier-filter-btn",
    type: "button",
    text: "🔒",
    title: "Hanya objek terkunci",
    "aria-pressed": "false",
    "data-hier-filter": "locked-only",
    onclick: () => {
      hierarchyFilter.lockedOnly = !hierarchyFilter.lockedOnly;
      syncHierarchyFilterButtons();
      refreshHierarchy();
    },
  });
  function syncHierarchyFilterButtons(): void {
    hierarchyVisibleOnlyBtn.classList.toggle("seg--active", hierarchyFilter.visibleOnly);
    hierarchyVisibleOnlyBtn.setAttribute("aria-pressed", String(hierarchyFilter.visibleOnly));
    hierarchyLockedOnlyBtn.classList.toggle("seg--active", hierarchyFilter.lockedOnly);
    hierarchyLockedOnlyBtn.setAttribute("aria-pressed", String(hierarchyFilter.lockedOnly));
  }
  const hierarchyFilterBar = el(
    "div",
    { class: "studio-hier-filter" },
    hierarchySearch,
    hierarchyVisibleOnlyBtn,
    hierarchyLockedOnlyBtn,
    hierarchyFilterCount,
  );
  const inspectorHost = el("div", { class: "studio-inspector" });
  // B1 Blender workspace: Properties with vertical icon tabs. Existing
  // inspector sections are tagged data-prop-tab in refreshInspector;
  // switching tabs only toggles visibility, edit handlers unchanged.
  type PropTab = "object" | "transform" | "material" | "scene" | "export";
  let propTab: PropTab = "object";
  const propTabDefs: { key: PropTab; icon: string; label: string }[] = [
    { key: "object", icon: "⬢", label: "Object" },
    { key: "transform", icon: "✥", label: "Transform" },
    { key: "material", icon: "◐", label: "Material" },
    { key: "scene", icon: "▦", label: "Scene" },
    { key: "export", icon: "⇪", label: "Export" },
  ];
  const propTabButtons = new Map<PropTab, HTMLButtonElement>();
  function applyPropTab(): void {
    for (const [key, btn] of propTabButtons) {
      btn.classList.toggle("blender-prop-tab--active", key === propTab);
      btn.setAttribute("aria-pressed", String(key === propTab));
    }
    for (const section of inspectorHost.querySelectorAll<HTMLElement>("[data-prop-tab]")) {
      section.hidden = section.dataset.propTab !== propTab;
    }
  }
  function setPropTab(tab: PropTab): void {
    propTab = tab;
    applyPropTab();
  }
  const propTabRail = el(
    "div",
    { class: "blender-prop-tabs", role: "tablist", "aria-label": "Properties" },
    ...propTabDefs.map((def) => {
      const btn = el("button", {
        class: "blender-prop-tab",
        type: "button",
        text: def.icon,
        title: `Properties: ${def.label}`,
        "aria-label": `Properties ${def.label}`,
        "data-prop-tab-btn": def.key,
        onclick: () => setPropTab(def.key),
      });
      propTabButtons.set(def.key, btn);
      return btn;
    }),
  );
  const propertiesHost = el(
    "div",
    { class: "blender-properties" },
    el("div", { class: "studio-pane-head blender-properties-head" },
      el("h2", { class: "panel-title", text: "Properties" })),
    el("div", { class: "blender-properties-body" }, inspectorHost, propTabRail),
  );
  const outlinerHost = el(
    "div",
    { class: "studio-outliner" },
    el("div", { class: "studio-pane-head" }, el("h2", { class: "panel-title", text: "Outliner" }), sceneLabelEl),
    hierarchyFilterBar,
    hierarchyHost,
  );
  const rightPane = el(
    "aside",
    { class: "studio-pane studio-pane--right" },
    outlinerHost,
    propertiesHost,
  );

  // Layout panel yang bisa diatur pengguna (seret handle, tersimpan).
  let panelLayout: LayoutState = loadLayout();
  function applyPanelLayout(): void {
    const left = addAssetCollapsed ? 0 : panelLayout.studioLeftWidth;
    mainRow.style.gridTemplateColumns =
      `${left}px ${addAssetCollapsed ? 0 : 6}px 44px minmax(0, 1fr) 6px ${panelLayout.studioRightWidth}px`;
    leftWidthHandle.hidden = addAssetCollapsed;
    propertiesHost.style.height = `${panelLayout.studioPropertiesHeight}px`;
    propertiesHost.style.flex = "none";
    if (customPanel) {
      customPanel.element.style.height = `${panelLayout.studioCustomHeight}px`;
      customPanel.element.style.flex = "none";
      customPanel.element.style.maxHeight = "none";
    }
  }
  function persistPanelLayout(): void {
    // Pertahankan pilihan sidebar yang mungkin berubah di shell.
    const stored = loadLayout();
    panelLayout = {
      ...panelLayout,
      sidebarWidth: stored.sidebarWidth,
      sidebarCollapsed: stored.sidebarCollapsed,
    };
    saveLayout(panelLayout);
  }
  function resetPanelLayout(): void {
    panelLayout = resetLayout();
    applyPanelLayout();
  }
  const onLayoutReset = () => {
    panelLayout = { ...DEFAULT_LAYOUT };
    applyPanelLayout();
  };
  window.addEventListener(LAYOUT_RESET_EVENT, onLayoutReset);
  function panelResize(
    axis: "x" | "y",
    label: string,
    key: "studioLeftWidth" | "studioRightWidth" | "studioCustomHeight" | "studioPropertiesHeight",
    sign: 1 | -1,
  ): HTMLElement {
    let startValue = panelLayout[key];
    return createResizeHandle({
      axis,
      label,
      onDelta: (delta, phase) => {
        if (phase === "start") startValue = panelLayout[key];
        panelLayout = {
          ...panelLayout,
          [key]: clampLayoutValue(key, startValue + sign * delta),
        };
        applyPanelLayout();
        if (phase === "end") persistPanelLayout();
      },
      onReset: () => {
        panelLayout = { ...panelLayout, [key]: DEFAULT_LAYOUT[key] };
        applyPanelLayout();
        persistPanelLayout();
      },
    });
  }
  const leftWidthHandle = panelResize("x", "Lebar panel kiri", "studioLeftWidth", 1);
  const rightWidthHandle = panelResize("x", "Lebar panel kanan", "studioRightWidth", -1);
  const leftSplitHandle = panelResize("y", "Tinggi Add Asset / Model Custom", "studioCustomHeight", -1);
  const rightSplitHandle = panelResize("y", "Tinggi Outliner / Properties", "studioPropertiesHeight", -1);
  leftPane.appendChild(leftSplitHandle);
  rightPane.insertBefore(rightSplitHandle, propertiesHost);

  const statusLeft = el("span", { class: "studio-status-item", text: "0 objek", title: "Jumlah objek, seleksi, terkunci, RemoveBuilding, dan undo berikutnya" });
  const statusCenter = el("span", { class: "studio-status-item studio-status-item--center", text: "belum disimpan", role: "status", title: "Mode aktif / status simpan scene" });
  const statusRight = el("span", { class: "studio-status-item studio-status-item--right", text: "Export: —", title: "Path ekspor Pawn terakhir" });
  const footer = el("footer", { class: "studio-status", "aria-label": "Status bar" }, statusLeft, statusCenter, statusRight);

  // B1 Blender header menus; P12-1 made them the command centre:
  // the old five-row toolbar is gone, every former toolbar command
  // lives here, on the tool rail, or in the slim settings strip.
  const headerSceneEl = el("span", { class: "blender-header-scene", text: "belum disimpan" });
  let openMenuName: string | null = null;
  const menuHosts = new Map<string, HTMLElement>();
  const menuButtons = new Map<string, HTMLButtonElement>();
  // P12-1: menu items may carry a stable id plus dynamic label /
  // checked / disabled state, refreshed by refreshMenuStates() so
  // toggles and counts stay truthful without rebuilding the header.
  interface BlenderMenuItem {
    label: string;
    title?: string;
    id?: string;
    dynamicLabel?: () => string;
    checked?: () => boolean;
    disabled?: () => boolean;
    action: () => void;
  }
  const menuItemRefs: { item: BlenderMenuItem; btn: HTMLButtonElement }[] = [];
  function closeMenus(): void {
    openMenuName = null;
    for (const host of menuHosts.values()) host.hidden = true;
    for (const btn of menuButtons.values()) btn.setAttribute("aria-expanded", "false");
  }
  function refreshMenuStates(): void {
    for (const { item, btn } of menuItemRefs) {
      const base = item.dynamicLabel ? item.dynamicLabel() : item.label;
      const on = item.checked ? item.checked() : null;
      btn.textContent = on === null ? base : `${on ? "✓ " : "   "}${base}`;
      btn.disabled = item.disabled ? item.disabled() : false;
      if (on !== null) btn.setAttribute("aria-checked", String(on));
    }
  }
  const MENU_ORDER = ["File", "Edit", "Add", "Object", "Select", "View"];
  function openMenuByName(name: string, focusFirst = false): void {
    const host = menuHosts.get(name);
    const btn = menuButtons.get(name);
    if (!host || !btn) return;
    closeMenus();
    openMenuName = name;
    host.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    refreshMenuStates();
    if (focusFirst) {
      host.querySelector<HTMLButtonElement>(".blender-menu-item:not(:disabled)")?.focus();
    }
  }
  function blenderMenu(name: string, items: BlenderMenuItem[]): HTMLElement {
    const dropdown = el(
      "div",
      { class: "blender-menu-dropdown", hidden: true, role: "menu", "aria-label": name, "data-blender-menu": name },
      ...items.map((item) => {
        const btn = el("button", {
          class: "blender-menu-item",
          type: "button",
          role: item.checked ? "menuitemcheckbox" : "menuitem",
          text: item.label,
          title: item.title ?? item.label,
          ...(item.id ? { "data-menu-item": item.id } : {}),
          onclick: () => {
            closeMenus();
            item.action();
          },
          onkeydown: (event: KeyboardEvent) => {
            // P12-6: full menu keyboard nav. Esc returns focus to the
            // header button and never falls through to the global
            // escape-clear-selection shortcut.
            const buttons = [...dropdown.querySelectorAll<HTMLButtonElement>(".blender-menu-item")];
            const current = buttons.indexOf(btn);
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              closeMenus();
              menuButtons.get(name)?.focus();
            } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
              event.preventDefault();
              const next = nextMenuIndex(buttons.map((b) => !b.disabled), current, event.key);
              if (next >= 0) buttons[next].focus();
            } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
              event.preventDefault();
              const at = MENU_ORDER.indexOf(name);
              const step = event.key === "ArrowRight" ? 1 : -1;
              const sibling = MENU_ORDER[(at + step + MENU_ORDER.length) % MENU_ORDER.length];
              openMenuByName(sibling, true);
            } else if (event.key === "Tab") {
              closeMenus();
            }
          },
        });
        menuItemRefs.push({ item, btn });
        return btn;
      }),
    );
    menuHosts.set(name, dropdown);
    const menuBtn = el("button", {
      class: "blender-menu-btn",
      type: "button",
      text: name,
      "aria-haspopup": "menu",
      "aria-expanded": "false",
      "data-blender-menu-btn": name,
      onclick: () => {
        const was = openMenuName === name;
        closeMenus();
        if (!was) {
          openMenuName = name;
          dropdown.hidden = false;
          menuBtn.setAttribute("aria-expanded", "true");
          refreshMenuStates();
        }
      },
      onmouseenter: () => {
        // Blender behaviour: once a menu is open, hovering a sibling
        // header button switches to that menu.
        if (openMenuName && openMenuName !== name) {
          closeMenus();
          openMenuName = name;
          dropdown.hidden = false;
          menuBtn.setAttribute("aria-expanded", "true");
          refreshMenuStates();
        }
      },
      onkeydown: (event: KeyboardEvent) => {
        if (event.key === "Escape" && openMenuName === name) {
          event.preventDefault();
          event.stopPropagation();
          closeMenus();
          menuBtn.focus();
        } else if (event.key === "ArrowDown") {
          event.preventDefault();
          openMenuByName(name, true);
        } else if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && openMenuName) {
          event.preventDefault();
          const at = MENU_ORDER.indexOf(name);
          const step = event.key === "ArrowRight" ? 1 : -1;
          const sibling = MENU_ORDER[(at + step + MENU_ORDER.length) % MENU_ORDER.length];
          openMenuByName(sibling);
          menuButtons.get(sibling)?.focus();
        }
      },
    });
    menuButtons.set(name, menuBtn);
    return el("div", { class: "blender-menu" }, menuBtn, dropdown);
  }
  let addAssetCollapsed = false;
  function setAddAssetCollapsed(on: boolean): void {
    addAssetCollapsed = on;
    leftPane.hidden = on;
    root.classList.toggle("blender-add-collapsed", on);
    applyPanelLayout();
  }
  const header = el(
    "header",
    { class: "blender-header" },
    blenderMenu("File", [
      { label: "Baru", action: () => void newSceneFlow() },
      { label: "Scenes…", action: openSceneManager },
      { label: "Simpan (Ctrl+S)", action: () => void saveScene() },
      { label: "Save As…", action: () => void saveSceneAs() },
      { label: "Import Pawn…", action: openImportDialog },
      { label: "Export Pawn…", id: "file-export", action: () => void openExportDialog() },
      { label: "Autosave draft", id: "file-autosave", checked: () => prefs.autosaveEnabled, title: "Draft autosave terpisah dari simpan manual; ditawarkan untuk dipulihkan setelah crash", action: () => toggleAutosave() },
    ]),
    blenderMenu("Edit", [
      { label: "Undo (Ctrl+Z)", id: "edit-undo", dynamicLabel: () => history.canUndo() ? `Undo: ${history.undoLabel()} (Ctrl+Z)` : "Undo (Ctrl+Z)", disabled: () => !history.canUndo(), action: () => history.undo() },
      { label: "Redo (Ctrl+Y)", id: "edit-redo", dynamicLabel: () => history.canRedo() ? `Redo: ${history.redoLabel()} (Ctrl+Y)` : "Redo (Ctrl+Y)", disabled: () => !history.canRedo(), action: () => history.redo() },
      { label: "Salin (Ctrl+C)", action: () => copySelection() },
      { label: "Tempel (Ctrl+V)", id: "edit-paste", dynamicLabel: () => clipboardCount() > 0 ? `Tempel (${clipboardCount()}) (Ctrl+V)` : "Tempel (Ctrl+V)", action: () => pasteClipboard("in-place") },
      { label: "Tempel di Kamera", action: () => pasteClipboard("at-camera") },
      { label: "Duplikat (Ctrl+D)", action: () => duplicateSelection() },
      { label: "Duplicate + Grab (Shift+D)", action: duplicateAndGrab },
      { label: "Hapus… (X/Delete)", action: () => void deleteSelectionWithConfirm() },
      { label: "? Pintasan & Riwayat", action: openShortcutsDialog },
      { label: "Riwayat Undo/Redo", title: "Riwayat undo/redo, klik untuk melompat", action: openShortcutsDialog },
    ]),
    blenderMenu("Add", [
      { label: "Add Asset… (Shift+A)", action: openAddAssetMenu },
      { label: "Add Asset panel on/off", action: () => setAddAssetCollapsed(!addAssetCollapsed) },
      { label: "Template…", action: () => void openTemplatesDialog() },
      { label: "RemoveBuilding…", id: "add-remove-building", dynamicLabel: () => `RemoveBuilding (${removeBuildings.length})…`, title: "Lihat/hapus entry RemoveBuildingForPlayer scene ini", action: () => openRemoveBuildingsDialog() },
    ]),
    blenderMenu("Object", [
      { label: "Move to Collection… (M)", action: moveSelectionToCollection },
      { label: "Join ke Grup (Ctrl+J)", action: () => groupSelection() },
      { label: "Group (Ctrl+G)", action: () => groupSelection() },
      { label: "Separate dari Grup (P)", action: ungroupSelection },
      { label: "Ungroup (Ctrl+Shift+G)", action: ungroupSelection },
      { label: "Rename… (F2)", action: () => { const only = selectedIds()[0]; if (only) void renameItem(only); } },
      { label: "🔒 Kunci seleksi (L)", action: lockSelection },
      { label: "Align", action: alignSelection },
      { label: "Distribute", action: distributeSelection },
      { label: "Mirror", action: mirrorSelection },
      { label: "Array…", action: () => void arraySelectionFlow() },
      { label: "Turunkan ke Permukaan", action: () => dropSelectionToSurface() },
      { label: "Cek Scene…", action: openSceneCheckDialog },
      { label: "Gizmo Move (W)", id: "object-gizmo-move", checked: () => prefs.mode === "translate", action: () => setMode("translate") },
      { label: "Gizmo Rotate (E)", id: "object-gizmo-rotate", checked: () => prefs.mode === "rotate", action: () => setMode("rotate") },
      { label: "Gizmo Scale (R)", id: "object-gizmo-scale", checked: () => prefs.mode === "scale", action: () => setMode("scale") },
      { label: "Space World", id: "object-space-world", checked: () => prefs.space === "world", title: "Sumbu world", action: () => setSpace("world") },
      { label: "Space Local", id: "object-space-local", checked: () => prefs.space === "local", title: "Sumbu lokal objek", action: () => setSpace("local") },
      { label: "Snap Gizmo", id: "object-snap", checked: () => prefs.snapEnabled, title: "Aktif/nonaktifkan snapping gizmo (nilai POS/ROT/SCL di strip pengaturan)", action: () => toggleSnap() },
      { label: "Snap Permukaan", id: "object-surface-snap", checked: () => prefs.surfaceSnapEnabled, title: "Saat gizmo Move/grab modal horizontal, pivot menempel ke permukaan scene/grid di bawahnya (bukan tanah GTA asli). Bawaan mati", action: () => toggleSurfaceSnap() },
      { label: "Pivot: Median Point", id: "object-pivot-median", checked: () => prefs.pivotMode === "median", title: "Rotate/scale modal multi-objek mengelilingi titik median seleksi (bawaan Blender)", action: () => setPivotMode("median") },
      { label: "Pivot: Individual Origins", id: "object-pivot-individual", checked: () => prefs.pivotMode === "individual", title: "Rotate/scale modal tiap objek di originnya sendiri", action: () => setPivotMode("individual") },
    ]),
    blenderMenu("Select", [
      { label: "Select All (A)", action: () => selectAllBlender() },
      { label: "Deselect All (Alt+A)", action: () => selectIds([]) },
      { label: "Box Select (B)", id: "select-box", checked: () => boxSelectMode, action: () => setBoxSelectMode(!boxSelectMode) },
      { label: "Circle Select (C)", id: "select-circle", checked: () => circleSelectMode, title: "Lingkaran kursor; Shift+seret mengurangi; roda mouse radius; Esc keluar", action: () => setCircleSelectMode(!circleSelectMode) },
      { label: "Hide Selected (H)", action: () => toggleVisibilitySelection() },
      { label: "Unhide All (Alt+H)", action: () => unhideAll() },
      { label: "Hide Unselected (Shift+H)", action: () => hideUnselected() },
      { label: "Ukur (Measure)", id: "select-measure", checked: () => measureMode, action: () => setMeasureMode(!measureMode) },
    ]),
    blenderMenu("View", [
      { label: "Front (Numpad 1)", title: "Tampilan depan; alternatif tanpa numpad", action: () => ensureStudio().setViewPreset("front") },
      { label: "Right (Numpad 3)", title: "Tampilan kanan; alternatif tanpa numpad", action: () => ensureStudio().setViewPreset("right") },
      { label: "Top (Numpad 7)", title: "Tampilan atas; alternatif tanpa numpad", action: () => ensureStudio().setViewPreset("top") },
      { label: "Ortografik/Perspektif (Numpad 5)", action: () => { ensureStudio().toggleOrthographic(); refreshStatus(); } },
      { label: "Focus Selected (Numpad .)", action: () => focusSelectedView() },
      { label: "Frame All (Home)", action: () => ensureStudio().frameAll() },
      { label: "Fit / Fokus (F)", action: () => ensureStudio().frameSelection() },
      { label: "Back", title: "Tampilan belakang", action: () => ensureStudio().setCameraPreset("back") },
      { label: "Left", title: "Tampilan kiri", action: () => ensureStudio().setCameraPreset("left") },
      { label: "Bottom", title: "Tampilan bawah", action: () => ensureStudio().setCameraPreset("bottom") },
      { label: "Iso", title: "Tampilan isometrik", action: () => ensureStudio().setCameraPreset("iso") },
      { label: "Grid", id: "view-grid", checked: () => prefs.gridVisible, action: () => {
        prefs.gridVisible = !prefs.gridVisible;
        savePrefs(prefs);
        ensureStudio().setGrid(prefs.gridVisible, prefs.gridSize, prefs.gridStep);
        refreshToolbar();
      } },
      { label: "Axes", id: "view-axes", checked: () => prefs.axesVisible, action: () => {
        prefs.axesVisible = !prefs.axesVisible;
        savePrefs(prefs);
        ensureStudio().setAxesVisible(prefs.axesVisible);
        refreshToolbar();
      } },
      { label: "Penanda RemoveBuilding", id: "view-rb-markers", checked: () => prefs.removeBuildingMarkersVisible, title: "Tampil/sembunyi bola penanda 3D RemoveBuilding (klik penanda membuka daftar entry; objek selalu menang picking)", action: () => {
        prefs.removeBuildingMarkersVisible = !prefs.removeBuildingMarkersVisible;
        savePrefs(prefs);
        syncRemoveBuildingMarkers();
        refreshToolbar();
      } },
      { label: "Grid Ikuti Kamera", id: "view-grid-follow", checked: () => prefs.gridFollow, title: "Grid mengikuti target kamera, ter-snap ke langkah grid; mati = grid di origin", action: () => toggleGridFollow() },
      { label: "Add Asset panel", id: "view-add-asset", checked: () => !addAssetCollapsed, action: () => setAddAssetCollapsed(!addAssetCollapsed) },
      { label: "Reset Layout Panel", id: "view-reset-layout", title: "Kembalikan ukuran sidebar & panel ke bawaan", action: () => resetPanelLayout() },
    ]),
    el("span", { class: "blender-header-spacer" }),
    headerSceneEl,
  );
  header.addEventListener("click", (event) => event.stopPropagation());
  document.addEventListener("click", closeMenus);

  // B1 left tool rail (Blender T-panel pattern), wired to existing modes.
  const toolRail = el(
    "nav",
    { class: "blender-tool-rail", "aria-label": "Tools" },
    ...([
      ["⬚", "Select Box (B) — seret kotak seleksi", () => setBoxSelectMode(!boxSelectMode)],
      ["◯", "Circle Select (C) — lingkaran kursor, Shift mengurangi, roda mouse radius", () => setCircleSelectMode(!circleSelectMode)],
      ["✛", "Cursor — mode pilih biasa (keluar Box/Circle/Ukur)", () => { setBoxSelectMode(false); setCircleSelectMode(false); setMeasureMode(false); }],
      ["✥", "Move (W)", () => setMode("translate")],
      ["⟳", "Rotate (E)", () => setMode("rotate")],
      ["⤢", "Scale (R)", () => setMode("scale")],
      ["✦", "Grab (G) — modal move seleksi", () => { startModalTransform("grab"); }],
      ["📏", "Annotate / Measure — ukur jarak", () => setMeasureMode(!measureMode)],
    ] as [string, string, () => void][]).map(([icon, title, action], index) =>
      el("button", {
        class: "blender-tool-btn",
        type: "button",
        text: icon,
        title,
        "aria-label": title,
        "aria-pressed": "false",
        "data-blender-tool": String(index),
        onclick: action,
      }),
    ),
  );

  const mainRow = el("div", { class: "blender-main" }, leftPane, leftWidthHandle, toolRail, stage, rightWidthHandle, rightPane);
  applyPanelLayout();
  const root = el("div", { class: "studio-shell blender-shell" }, header, mainRow, footer);
  replace(container, root);

  // --------------------------------------------------------------- utilities
  let overlayTimer = 0;
  function toast(text: string, tone: "info" | "ok" | "error" = "info"): void {
    replace(overlay, el("div", { class: `viewer-toast viewer-toast--${tone}`, role: tone === "error" ? "alert" : "status", text }));
    window.clearTimeout(overlayTimer);
    overlayTimer = window.setTimeout(() => replace(overlay), 3200);
  }

  function fallbackCopy(text: string): boolean {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }

  async function copyText(text: string, label: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      toast(`${label} disalin`, "ok");
    } catch {
      if (fallbackCopy(text)) toast(`${label} disalin`, "ok");
      else toast("Gagal menyalin", "error");
    }
  }

  // ----------------------------------------------------------- studio engine
  function applySnap(): void {
    if (!studio) return;
    const snap: StudioSnap = prefs.snapEnabled
      ? { translate: prefs.snapTranslate, rotate: prefs.snapRotate, scale: prefs.snapScale }
      : { translate: null, rotate: null, scale: null };
    studio.setSnap(snap);
    studio.setSurfaceSnap(prefs.surfaceSnapEnabled);
    if (placementEntry) {
      studio.setPlacementSnap(prefs.snapEnabled && prefs.snapTranslate > 0 ? prefs.snapTranslate : null);
      refreshPlacementBar();
    }
  }

  function ensureStudio(): Studio3D {
    if (studio) return studio;
    studio = new Studio3D(
      viewportHost,
      async (entryName: string) => {
        // Model custom: objek ber-ID negatif yang cocok newid folder
        // yang dimuat dirender dari payload DFF/TXD aslinya (GLB
        // sintetis), menggantikan placeholder unknown-<id>.dff.
        const customGlb = customPanel
          ? await customPanel.glbForEntry(entryName)
          : null;
        if (customGlb) return customGlb;
        const conv = await ensureGlb(entryName);
        if (conv.status !== "ok") {
          throw new Error(`Konversi ${entryName}: ${conv.status}`);
        }
        return readGlbBytes(entryName);
      },
      {
        onSelectionChange(ids: string[]) {
          // Picking in the viewport: keep the doc, the Three selection (gizmo /
          // outline helpers) and the panels in sync. Locked items are
          // unpickable in Studio3D; filter again here so the doc
          // selection invariant holds whatever the caller sends (P9-1).
          const selectable = ids.filter((id) => !doc.get(id)?.locked);
          doc.selection = new Set(selectable);
          studio?.setSelection(selectable);
          ids = selectable;
          // Picking in the viewport scrolls the (single) target row into view.
          refreshHierarchy(ids.length === 1 ? ids[0] : null);
          refreshInspector();
          refreshStatus();
        },
        onTransformStart() {
          liveDragging = true;
        },
        onTransformLive(ids: string[]) {
          for (const id of ids) {
            const item = doc.get(id);
            const t = studio?.readItemTransform(id);
            if (item && t && !item.locked) applyTransform(item, t);
          }
          dirty = true;
          scheduleAutosave();
          updateInspectorValues();
          refreshStatus();
        },
        onTransformCommit(ids: string[], label: string, before: Map<string, TransformValues>) {
          liveDragging = false;
          const changes: TransformChange[] = [];
          for (const id of ids) {
            const item = doc.get(id);
            const prev = before.get(id);
            if (!item || !prev || item.locked) continue;
            const after = transformOf(item);
            if (!transformEquals(prev, after)) changes.push({ id, before: prev, after });
          }
          if (changes.length === 0) return;
          history.pushApplied(new TransformCommand(doc, changes, label));
        },
        onError(message: string) {
          toast(message, "error");
        },
        onPlacementMove(hit: PlacementHit | null) {
          placementHit = hit;
          refreshPlacementBar();
        },
        onPlacementCommit(hit: PlacementHit) {
          void commitPlacement(hit);
        },
        onMeasureChange(info: MeasureInfo) {
          measureState = info;
          measureMode = info.active;
          refreshStatus();
        },
        onCircleRadiusChange(radius: number) {
          prefs.circleRadius = radius;
          savePrefs(prefs);
        },
        onCircleSelectExit() {
          circleSelectMode = false;
          refreshToolbar();
          refreshStatus();
        },
        onLockedClick(id: string) {
          const item = doc.get(id);
          if (!item) return;
          toast(
            `"${item.instanceName}" terkunci — klik 🔒 di baris hierarchy-nya untuk membuka kunci`,
            "info",
          );
          refreshHierarchy(id);
        },
        onRemoveBuildingMarker(index: number) {
          // P10-5: marker click opens the entry list focused on that
          // entry. Objects always win picking in Studio3D, so this
          // never steals an object click; selection is untouched.
          openRemoveBuildingsDialog(index);
        },
        onMaterialPreviewChange(id: string) {
          // Texture arrival / mapping change: refresh the preview
          // status block when the affected object is selected. Guard
          // against refresh loops while the inspector is being edited.
          if (disposed || !doc.selection.has(id)) return;
          const active = document.activeElement;
          if (active && inspectorHost.contains(active)) return;
          refreshInspector();
        },
      },
      // P7-4 preview texture source: full-resolution TXD raster from
      // the app index (resolver winner), "" when the raster is absent.
      (txdEntry: string, textureName: string) => textureImage(txdEntry, textureName),
    );
    studio.setGrid(prefs.gridVisible, prefs.gridSize, prefs.gridStep);
    studio.setGridFollow(prefs.gridFollow);
    studio.setAxesVisible(prefs.axesVisible);
    studio.setMode(prefs.mode);
    studio.setSpace(prefs.space);
    syncRemoveBuildingMarkers();
    applySnap();
    return studio;
  }

  function syncVisuals(): void {
    const s = ensureStudio();
    const ids = new Set(doc.items.map((item) => item.instanceId));
    for (const existing of s.itemIds()) {
      if (!ids.has(existing)) s.removeItem(existing);
    }
    for (const item of doc.items) {
      if (s.hasVisual(item.instanceId)) s.syncItem(item);
      else s.addItem(item);
    }
    s.setSelection(Array.from(doc.selection));
    syncRemoveBuildingMarkers();
  }

  // P6-5 measurement (scripts/bench-hierarchy.mjs): after virtualizing the
  // hierarchy, syncVisuals over every item is the largest remaining undo/
  // redo cost at 5.000 objects (~7-9 ms headless + instanced flush), while
  // a single command itself is <0,1 ms. Commands therefore report the ids
  // they touch; small changes sync only those visuals, rename/group skip
  // visual sync entirely, and anything unknown/large falls back to the
  // full syncVisuals() so behaviour cannot drift.
  const PARTIAL_SYNC_MAX_IDS = 64;
  function syncVisualsPartial(ids: readonly string[]): void {
    const s = ensureStudio();
    for (const id of new Set(ids)) {
      const item = doc.get(id);
      if (item) {
        if (s.hasVisual(id)) s.updateItemVisual(item);
        else s.addItem(item);
      } else if (s.hasVisual(id)) {
        s.removeItem(id);
      }
    }
    s.setSelection(Array.from(doc.selection));
  }

  const history = new History((cmd) => {
    doc.pruneSelection();
    dirty = true;
    scheduleAutosave();
    if (!liveDragging && cmd.affectsVisuals !== false) {
      if (cmd.affectedIds && cmd.affectedIds.length <= PARTIAL_SYNC_MAX_IDS) {
        syncVisualsPartial(cmd.affectedIds);
      } else {
        syncVisuals();
      }
    }
    refreshAll();
  });

  // ------------------------------------------------- B2 modal transform
  function modalReady(): boolean {
    return (
      !placementEntry && !boxSelectMode && !circleSelectMode && !measureMode &&
      doc.selectedItems().some((item) => !item.locked)
    );
  }

  function modalIndicator(): string {
    if (!modalTransform) return "";
    return modalIndicatorText(modalTransform.state, {
      pivotMode: prefs.pivotMode,
      snap: modalSnapEffective(modalTransform.state, prefs.snapEnabled),
      surfaceSnap: prefs.surfaceSnapEnabled,
    });
  }

  function refreshModalBar(): void {
    if (!modalTransform) {
      modalBar.hidden = true;
      modalBar.textContent = "";
      return;
    }
    modalBar.hidden = false;
    modalBar.textContent = modalIndicator();
  }

  function applyModalPreview(): void {
    if (!modalTransform) return;
    const { state, ids, before, pivot } = modalTransform;
    // P12-3: grid snap follows the gizmo snap preference (default
    // off, baseline unchanged) unless Ctrl toggled it for this
    // modal; typed numeric values are never snapped (modalDelta).
    const snapOn = modalSnapEffective(state, prefs.snapEnabled);
    const delta = modalDelta(state, {
      worldPerPixel: 0.05,
      uniformScale: prefs.uniformScale,
      snap: snapOn
        ? { translate: prefs.snapTranslate, rotate: prefs.snapRotate, scale: prefs.snapScale }
        : null,
    });
    const preview = new Map<string, TransformValues>();
    for (const id of ids) {
      const item = doc.get(id);
      const snap0 = before.get(id);
      if (item && snap0 && !item.locked) {
        preview.set(id, applyModalDeltaWithPivot(snap0, delta, prefs.pivotMode, pivot));
      }
    }
    // P12-3 surface snap: mouse grab with horizontal movement only
    // (axis Z / planes that move Z never snap, same rule as P10-8
    // gizmo), typed values stay exact. The median anchor sticks to
    // the scene surface/grid below it and the whole selection
    // shifts by the same dz. Scene geometry only — never GTA
    // terrain. Locked items are not in ids and never move.
    const horizontalGrab =
      state.mode === "grab" && state.numeric === "" &&
      state.axis !== "z" && state.plane !== "x" && state.plane !== "y";
    if (prefs.surfaceSnapEnabled && horizontalGrab && preview.size > 0 && studio) {
      const anchor = medianPivot([...preview.values()]);
      const hits = studio.surfaceHitsBelow(anchor.x, anchor.y, anchor.z, ids);
      const dz = snappedAnchorZ(hits, anchor.z) - anchor.z;
      if (dz !== 0) {
        for (const [id, t] of preview) preview.set(id, { ...t, z: t.z + dz });
      }
    }
    for (const [id, t] of preview) {
      const item = doc.get(id);
      if (item && !item.locked) applyTransform(item, t);
    }
    syncVisualsPartial(ids);
    updateInspectorValues();
    refreshModalBar();
    refreshStatus();
  }

  function onModalPointerMove(event: PointerEvent): void {
    if (!modalTransform) return;
    if (!modalTransform.mouseOrigin) {
      modalTransform.mouseOrigin = { x: event.clientX, y: event.clientY };
      return;
    }
    modalTransform.state = {
      ...modalTransform.state,
      mouseDx: event.clientX - modalTransform.mouseOrigin.x,
      mouseDy: event.clientY - modalTransform.mouseOrigin.y,
    };
    applyModalPreview();
  }

  function swallowNextPointerUp(event: PointerEvent): void {
    event.preventDefault();
    event.stopPropagation();
    window.removeEventListener("pointerup", swallowNextPointerUp, true);
  }

  function onModalPointerDown(event: PointerEvent): void {
    if (!modalTransform) return;
    if (event.button !== 0 && event.button !== 2) return;
    event.preventDefault();
    event.stopPropagation();
    // The matching pointerup must not reach viewport picking.
    window.addEventListener("pointerup", swallowNextPointerUp, true);
    if (event.button === 0) confirmModalTransform();
    else cancelModalTransform();
  }

  function onModalContextMenu(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
  }

  function detachModalPointer(): void {
    window.removeEventListener("pointermove", onModalPointerMove, true);
    window.removeEventListener("pointerdown", onModalPointerDown, true);
    window.removeEventListener("contextmenu", onModalContextMenu, true);
  }

  function startModalTransform(mode: ModalMode): boolean {
    if (modalTransform) {
      modalTransform.state = { ...modalTransform.state, mode };
      applyModalPreview();
      return true;
    }
    if (placementEntry || boxSelectMode || circleSelectMode || measureMode) {
      toast("Selesaikan mode letak/box/circle select/ukur dulu untuk transform modal", "info");
      return false;
    }
    const items = doc.selectedItems().filter((item) => !item.locked);
    if (items.length === 0) {
      toast(
        doc.selection.size > 0
          ? "Objek terpilih terkunci — buka kunci dulu untuk transform modal"
          : "Pilih objek dulu untuk transform modal (G/R/S)",
        "info",
      );
      return false;
    }
    modalTransform = {
      state: createModalState(mode),
      ids: items.map((item) => item.instanceId),
      before: new Map(items.map((item) => [item.instanceId, transformOf(item)])),
      mouseOrigin: null,
      pivot: medianPivot(items.map((item) => transformOf(item))),
    };
    window.addEventListener("pointermove", onModalPointerMove, true);
    window.addEventListener("pointerdown", onModalPointerDown, true);
    window.addEventListener("contextmenu", onModalContextMenu, true);
    refreshModalBar();
    refreshStatus();
    return true;
  }

  function confirmModalTransform(): boolean {
    if (!modalTransform) return false;
    const { ids, before, state } = modalTransform;
    modalTransform = null;
    detachModalPointer();
    refreshModalBar();
    const changes: TransformChange[] = [];
    for (const id of ids) {
      const item = doc.get(id);
      const prev = before.get(id);
      if (!item || !prev || item.locked) continue;
      const after = transformOf(item);
      if (!transformEquals(prev, after)) changes.push({ id, before: prev, after });
    }
    if (changes.length === 0) {
      refreshStatus();
      return true;
    }
    const label =
      state.mode === "grab" ? `Grab ${changes.length} objek (modal)` :
      state.mode === "rotate" ? `Putar ${changes.length} objek (modal)` :
      `Skala ${changes.length} objek (modal)`;
    history.pushApplied(new TransformCommand(doc, changes, label));
    return true;
  }

  function cancelModalTransform(): boolean {
    if (!modalTransform) return false;
    const { ids, before } = modalTransform;
    modalTransform = null;
    detachModalPointer();
    for (const id of ids) {
      const item = doc.get(id);
      const prev = before.get(id);
      if (item && prev && !item.locked) applyTransform(item, { ...prev });
    }
    syncVisualsPartial(ids);
    updateInspectorValues();
    refreshModalBar();
    refreshStatus();
    return true;
  }

  function modalTransformInfo(): Record<string, unknown> {
    if (!modalTransform) return { active: false };
    const { state, ids } = modalTransform;
    return {
      active: true,
      mode: state.mode,
      axis: state.axis,
      plane: state.plane,
      numeric: state.numeric,
      mouseDx: state.mouseDx,
      mouseDy: state.mouseDy,
      ids: [...ids],
      pivotMode: prefs.pivotMode,
      pivot: { ...modalTransform.pivot },
      snap: modalSnapEffective(state, prefs.snapEnabled),
      snapOverride: state.snapOverride,
      surfaceSnap: prefs.surfaceSnapEnabled,
      indicator: modalIndicator(),
      barVisible: !modalBar.hidden,
      barText: modalBar.textContent,
    };
  }

  // ---------------------------------------------------------------- library
  async function refreshFavorites(): Promise<void> {
    try {
      libState.favorites = await loadFavoriteEntries();
    } catch {
      libState.favorites = [];
    }
    if (libState.tab === "favorites") renderLibrary();
  }

  async function loadLibrary(): Promise<void> {
    libState.loading = true;
    try {
      const page = await searchLibrary(
        libState.query,
        libState.offset,
        LIB_PAGE_SIZE,
        libState.filters,
      );
      libState.items = page.items.map(toLibraryEntry);
      libState.total = page.total;
      libState.categoryFacets = page.categoryFacets;
      libState.sectionFacets = page.sectionFacets;
      libState.queryMs = page.queryMs;
    } catch (error) {
      libState.items = [];
      libState.total = 0;
      toast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      libState.loading = false;
      renderLibrary();
    }
  }

  function libraryRow(entry: LibraryEntry): HTMLElement {
    const active = placementEntry?.entryName === entry.entryName;
    return el(
      "button",
      {
        class: `model-row studio-lib-row${active ? " studio-lib-row--placing" : ""}`,
        type: "button",
        draggable: true,
        "data-lib-entry": entry.entryName,
        title:
          `Klik: mode letak ${entry.entryName} (klik grid/permukaan, R rotasi 15°, Esc batal). ` +
          "Shift+klik: tambah spiral lama. Seret ke viewport: letak sekali.",
        onclick: (event: MouseEvent) => {
          if (event.shiftKey) void addEntryToScene(entry);
          else if (placementEntry?.entryName === entry.entryName) void cancelPlacement();
          else void startPlacement(entry);
        },
        ondragstart: (event: DragEvent) => {
          event.dataTransfer?.setData(
            "application/x-gtoe-library-entry",
            JSON.stringify(entry),
          );
          event.dataTransfer?.setData("text/plain", entry.entryName);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
          void startPlacement(entry);
        },
        ondragend: () => {
          // A cancelled drag (no drop) exits placement; a drop has
          // already committed and exited in the drop handler.
          if (placementEntry?.entryName === entry.entryName && placementCount === 0) {
            void cancelPlacement();
          }
        },
      },
      el("span", { class: "model-row-id", text: entry.modelId !== null ? `#${entry.modelId}` : "—" }),
      el(
        "span",
        { class: "model-row-main" },
        el("span", { class: "model-row-name", text: entry.modelName || entry.entryName }),
        el(
          "span",
          { class: "model-row-sub" },
          entry.modelName ? el("span", { text: truncate(entry.entryName, 26) }) : null,
          entry.sizeBytes > 0 ? el("span", { text: formatBytes(entry.sizeBytes) }) : null,
          entry.ideCategory
            ? el("span", { class: "studio-lib-badge", text: entry.ideCategory })
            : null,
          entry.section
            ? el("span", { class: "studio-lib-badge", text: entry.section })
            : null,
          entry.txdResolved !== undefined
            ? el("span", {
                class: "studio-lib-badge",
                text: `TXD ${entry.txdResolved === null ? "?" : entry.txdResolved ? "✓" : "✗"}`,
              })
            : null,
          entry.colResolved !== undefined
            ? el("span", {
                class: "studio-lib-badge",
                text: `COL ${entry.colResolved === null ? "?" : entry.colResolved ? "✓" : "✗"}`,
              })
            : null,
          entry.ideDefinitions !== undefined && entry.ideDefinitions > 1
            ? el("span", {
                class: "studio-lib-badge",
                text: `${entry.ideDefinitions} definisi`,
              })
            : null,
          entry.relationsStale
            ? el("span", { class: "studio-lib-badge studio-lib-badge--warn", text: "relasi basi" })
            : null,
        ),
      ),
      el("span", { class: "studio-lib-add", text: "+" }),
    );
  }

  function renderLibrary(): void {
    renderLibraryFilters();
    for (const [key, button] of tabButtons) {
      button.className = libState.tab === key ? "seg seg--active" : "seg";
      button.setAttribute("aria-pressed", String(libState.tab === key));
    }

    const list =
      libState.tab === "objects"
        ? libState.items
        : libState.tab === "favorites"
          ? libState.favorites
          : libState.recent;

    const emptyText =
      libState.tab === "objects"
        ? libState.loading
          ? "Memuat…"
          : libState.query
            ? "Tidak ada model yang cocok dengan query/filter."
            : "Belum ada DFF. Scan IMG dan impor IDE di Asset Importer."
        : libState.tab === "favorites"
          ? "Belum ada favorit. Tandai model dari 3D Explorer."
          : "Belum ada objek terbaru.";

    if (list.length === 0) {
      replace(libList, el("div", { class: "empty-state", role: "status" }, el("div", { class: "empty-text", text: emptyText })));
    } else {
      replace(libList, ...list.map(libraryRow));
    }

    if (libState.tab === "objects") {
      libCount.textContent =
        `${formatNumber(libState.total)} DFF` +
        (libState.queryMs !== null ? ` · ${Math.round(libState.queryMs)} ms` : "");
      const page = Math.floor(libState.offset / LIB_PAGE_SIZE) + 1;
      const pages = Math.max(1, Math.ceil(libState.total / LIB_PAGE_SIZE));
      replace(
        libPager,
        el(
          "button",
          {
            class: "pager-btn",
            type: "button",
            title: "Halaman sebelumnya",
            disabled: libState.offset <= 0,
            onclick: () => {
              libState.offset = Math.max(0, libState.offset - LIB_PAGE_SIZE);
              void loadLibrary();
            },
          },
          icon("chevronLeft", 14),
        ),
        el("span", { class: "pager-info", text: `${page} / ${pages}` }),
        el(
          "button",
          {
            class: "pager-btn",
            type: "button",
            title: "Halaman berikutnya",
            disabled: libState.offset + LIB_PAGE_SIZE >= libState.total,
            onclick: () => {
              libState.offset += LIB_PAGE_SIZE;
              void loadLibrary();
            },
          },
          icon("chevronRight", 14),
        ),
      );
    } else if (libState.tab === "favorites") {
      libCount.textContent = `${libState.favorites.length} favorit`;
      replace(libPager);
    } else {
      libCount.textContent = `${libState.recent.length} terakhir`;
      replace(
        libPager,
        el("button", {
          class: "btn btn--ghost btn--compact",
          type: "button",
          text: "Bersihkan recent",
          onclick: () => {
            clearRecent();
            libState.recent = [];
            renderLibrary();
          },
        }),
      );
    }
  }

  // -------------------------------------------------------- scene mutations
  function nextSpawn(): [number, number, number] {
    const target = studio ? studio.viewTargetGta() : [0, 0, 0];
    const k = spawnCounter;
    spawnCounter += 1;
    const radius = 2 + (k % 24) * 0.75;
    const angle = k * 2.399963229728653;
    return [
      Math.round((target[0] + Math.cos(angle) * radius) * 100) / 100,
      Math.round((target[1] + Math.sin(angle) * radius) * 100) / 100,
      target[2],
    ];
  }

  function createItemFromEntry(
    entry: LibraryEntry,
    position?: [number, number, number],
    rotationZ = 0,
  ): SceneItem {
    const [x, y, z] = position ?? nextSpawn();
    return {
      instanceId: newInstanceId(),
      instanceName: doc.uniqueName(entry.modelName || entry.entryName),
      entryName: entry.entryName,
      modelId: entry.modelId,
      modelName: entry.modelName,
      x,
      y,
      z,
      rx: 0,
      ry: 0,
      rz: rotationZ,
      sx: 1,
      sy: 1,
      sz: 1,
      visible: true,
      locked: false,
      group: "",
      materials: [],
    };
  }

  async function addEntryToScene(entry: LibraryEntry, position?: [number, number, number]): Promise<string> {
    const item = createItemFromEntry(entry, position);
    const index = doc.items.length;
    history.execute(new AddItemsCommand(doc, [{ item, index }]));
    libState.recent = pushRecent(entry);
    if (libState.tab === "recent") renderLibrary();
    void ensureDetails(entry.entryName).then(() => {
      if (doc.selection.has(item.instanceId)) refreshInspector();
    });
    return item.instanceId;
  }

  // ------------------------------------------------------ placement (P9-5)
  function placementSnapStep(): number | null {
    return prefs.snapEnabled && prefs.snapTranslate > 0 ? prefs.snapTranslate : null;
  }

  let placementBarText: HTMLElement | null = null;
  function refreshPlacementBar(): void {
    if (!placementEntry) {
      placementBar.hidden = true;
      placementBarText = null;
      replace(placementBar);
      return;
    }
    placementBar.hidden = false;
    const hitText = placementHit
      ? `${fmtVec(placementHit.point)} · ${placementHit.surface === "object" ? "permukaan objek" : "grid"}` +
        (placementSnapStep() !== null ? ` · snap ${placementSnapStep()}` : "")
      : "arahkan kursor ke viewport";
    const text =
      `Mode letak: ${placementEntry.entryName} · ${hitText} · rotasi ${placementRotationDeg}°` +
      (placementCount > 0 ? ` · terletak ${placementCount}` : "");
    // Pointermove fires constantly: update the text node in place
    // instead of rebuilding the bar (and its button) every move.
    if (placementBarText && placementBar.contains(placementBarText)) {
      placementBarText.textContent = text;
      return;
    }
    placementBarText = el("span", { class: "studio-placement-text", text });
    replace(
      placementBar,
      placementBarText,
      el("span", {
        class: "studio-placement-hint",
        text: "Klik letak (berulang) · R/Shift+R rotasi 15° · Esc selesai",
      }),
      el("button", {
        class: "btn btn--ghost btn--compact",
        type: "button",
        text: "Selesai",
        onclick: () => void cancelPlacement(),
      }),
    );
  }

  async function startPlacement(entry: LibraryEntry): Promise<void> {
    if (boxSelectMode) setBoxSelectMode(false);
    if (circleSelectMode) setCircleSelectMode(false);
    if (measureMode) setMeasureMode(false);
    placementEntry = entry;
    placementRotationDeg = 0;
    placementCount = 0;
    placementHit = null;
    refreshPlacementBar();
    renderLibrary();
    await ensureStudio().setPlacement(entry.entryName, {
      rotationDeg: 0,
      snapStep: placementSnapStep(),
    });
    if (!disposed && placementEntry?.entryName === entry.entryName) {
      refreshPlacementBar();
      refreshStatus();
    }
  }

  async function cancelPlacement(): Promise<void> {
    if (!placementEntry) return;
    const placed = placementCount;
    placementEntry = null;
    placementHit = null;
    placementCount = 0;
    refreshPlacementBar();
    renderLibrary();
    await ensureStudio().setPlacement(null);
    // Restore gizmo/selection helpers for the current selection.
    ensureStudio().setSelection(Array.from(doc.selection));
    if (placed > 0) toast(`Mode letak selesai: ${placed} objek`, "ok");
    refreshStatus();
  }

  async function commitPlacement(hit: PlacementHit): Promise<string | null> {
    const entry = placementEntry;
    if (!entry) return null;
    const item = createItemFromEntry(entry, hit.point, placementRotationDeg);
    history.execute(new AddItemsCommand(doc, [{ item, index: doc.items.length }]));
    placementCount += 1;
    libState.recent = pushRecent(entry);
    if (libState.tab === "recent") renderLibrary();
    refreshPlacementBar();
    void ensureDetails(entry.entryName);
    return item.instanceId;
  }

  function rotatePlacement(direction: 1 | -1): void {
    if (!placementEntry) return;
    placementRotationDeg = stepPlacementRotation(placementRotationDeg, direction);
    ensureStudio().setPlacementRotation(placementRotationDeg);
    refreshPlacementBar();
  }

  /** Material count of the target model, template first, DB fallback. */
  async function targetMaterialCount(entryName: string): Promise<number | null> {
    const s = ensureStudio();
    await s.ensureTemplate(entryName);
    const info = s.templateMaterialInfo(entryName);
    if (info) return info.materialCount;
    const details = await ensureDetails(entryName);
    return details?.materialCount ?? null;
  }

  /**
   * Replace model for the given items (P9-5): transform/name/group/
   * visibility preserved, material slots kept only when valid on the
   * new model (dropped slots reported), locked items refused, one
   * undo for the whole batch.
   */
  async function replaceModelForItems(
    ids: string[],
    entry: LibraryEntry,
    materialCountOverride?: number | null,
  ): Promise<{ replaced: string[]; droppedSlots: number[]; errors: string[] }> {
    const items = ids
      .map((id) => doc.get(id))
      .filter((item): item is SceneItem => item !== undefined);
    const materialCount =
      materialCountOverride !== undefined
        ? materialCountOverride
        : await targetMaterialCount(entry.entryName);
    const changes = [];
    const droppedSlots: number[] = [];
    const errors: string[] = [];
    for (const item of items) {
      const plan = buildReplaceModelPlan(
        item,
        { entryName: entry.entryName, modelId: entry.modelId, modelName: entry.modelName },
        materialCount,
      );
      if (plan.change) {
        changes.push(plan.change);
        droppedSlots.push(...plan.droppedSlots);
      } else if (plan.error) {
        errors.push(plan.error);
      }
    }
    if (changes.length === 0) {
      if (errors.length > 0) toast(errors[0], "info");
      return { replaced: [], droppedSlots, errors };
    }
    history.execute(
      new ReplaceModelCommand(
        doc,
        changes,
        changes.length === 1
          ? `Ganti model ${items[0]?.instanceName ?? ""} → ${entry.entryName}`
          : `Ganti model ${changes.length} objek → ${entry.entryName}`,
      ),
    );
    libState.recent = pushRecent(entry);
    if (libState.tab === "recent") renderLibrary();
    void ensureDetails(entry.entryName).then(() => refreshInspector());
    const droppedText =
      droppedSlots.length > 0
        ? ` Slot material ${Array.from(new Set(droppedSlots)).sort((a, b) => a - b).join(", ")} dibuang (tidak ada di model baru).`
        : "";
    toast(`Model diganti ke ${entry.entryName}.${droppedText}`, droppedSlots.length ? "info" : "ok");
    return { replaced: changes.map((c) => c.id), droppedSlots, errors };
  }

  /** Search-and-pick modal for replace model (selection-wide). */
  function openReplaceModelDialog(): void {
    const ids = selectedIds();
    if (ids.length === 0) {
      toast("Pilih objek dulu untuk ganti model", "info");
      return;
    }
    const resultsHost = el("div", { class: "studio-replace-results" });
    let timer = 0;
    const runSearch = async (query: string): Promise<void> => {
      replace(resultsHost, el("div", { class: "inspector-empty", text: "Mencari katalog…" }));
      try {
        const page = await searchLibrary(query, 0, 30);
        const entries = page.items.map(toLibraryEntry);
        if (entries.length === 0) {
          replace(resultsHost, el("div", { class: "inspector-empty", text: "Tidak ada model yang cocok." }));
          return;
        }
        replace(
          resultsHost,
          ...entries.map((entry) =>
            el(
              "button",
              {
                class: "model-row studio-lib-row",
                type: "button",
                "data-replace-entry": entry.entryName,
                title: `Ganti model ${ids.length} objek terpilih menjadi ${entry.entryName}`,
                onclick: () => {
                  handle.close();
                  void replaceModelForItems(ids, entry);
                },
              },
              el("span", { class: "model-row-id", text: entry.modelId !== null ? `#${entry.modelId}` : "—" }),
              el(
                "span",
                { class: "model-row-main" },
                el("span", { class: "model-row-name", text: entry.modelName || entry.entryName }),
                el("span", { class: "model-row-sub" }, el("span", { text: truncate(entry.entryName, 30) })),
              ),
            ),
          ),
        );
      } catch (error) {
        replace(
          resultsHost,
          el("div", {
            class: "inspector-empty",
            text: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    };
    const search = el("input", {
      class: "input input--compact",
      type: "search",
      placeholder: "Cari Model ID / nama / DFF…",
      "aria-label": "Cari model pengganti",
      autocomplete: "off",
      spellcheck: "false",
      oninput: (event: Event) => {
        const query = (event.target as HTMLInputElement).value;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void runSearch(query), 180);
      },
    });
    const body = el(
      "div",
      { class: "studio-replace-dialog" },
      el("p", {
        class: "panel-hint",
        text:
          `Transform, nama, grup, dan visibility ${ids.length} objek dipertahankan. ` +
          "Slot material hanya dipertahankan bila ada di model baru; sisanya dilaporkan. " +
          "Objek terkunci tidak diganti.",
      }),
      search,
      resultsHost,
    );
    const handle = openModal({ title: "Ganti Model", body, width: 560 });
    void runSearch("");
    window.setTimeout(() => search.focus(), 0);
  }

  function ensureDetails(entryName: string): Promise<ModelDetails | null> {
    const cached = detailCache.get(entryName);
    if (cached) return Promise.resolve(cached);
    const pending = detailPromises.get(entryName);
    if (pending) return pending;
    const promise = modelDetails(entryName)
      .then((details) => {
        detailCache.set(entryName, details);
        return details;
      })
      .catch(() => null)
      .finally(() => {
        detailPromises.delete(entryName);
      });
    detailPromises.set(entryName, promise);
    return promise;
  }

  function selectedIds(): string[] {
    return doc.items.filter((item) => doc.selection.has(item.instanceId)).map((item) => item.instanceId);
  }

  function selectIds(ids: string[], additive = false): void {
    // P9-1: locked items can never be selected, through any path.
    const selectable = ids.filter((id) => {
      const item = doc.get(id);
      return item !== undefined && !item.locked;
    });
    if (additive) {
      const next = new Set(doc.selection);
      for (const id of selectable) {
        if (next.has(id)) next.delete(id);
        else next.add(id);
      }
      doc.selection = next;
    } else {
      doc.selection = new Set(selectable);
    }
    doc.pruneSelection();
    ensureStudio().setSelection(Array.from(doc.selection));
    // A single selection is revealed in the hierarchy (no-op when the row
    // is already visible, e.g. clicked there); multi-selection keeps the
    // current scroll position instead of jumping.
    refreshHierarchy(
      !additive && doc.selection.size === 1 ? Array.from(doc.selection)[0] : null,
    );
    refreshInspector();
    refreshStatus();
  }

  // ------------------------------------------------------ selection actions
  /** Toast + true when the item exists and is locked (P9-1 guard). */
  function lockedToast(item: SceneItem | undefined, action: string): boolean {
    if (!item?.locked) return false;
    toast(`"${item.instanceName}" terkunci — buka kunci (🔒) dulu untuk ${action}`, "info");
    return true;
  }

  function setLocked(ids: string[], locked: boolean, label?: string): void {
    const changes = ids
      .map((id) => doc.get(id))
      .filter((item): item is SceneItem => item !== undefined && item.locked !== locked)
      .map((item) => ({ id: item.instanceId, before: item.locked, after: locked }));
    if (changes.length === 0) return;
    history.execute(
      new LockCommand(
        doc,
        changes,
        label ??
          (changes.length === 1
            ? `${locked ? "Kunci" : "Buka kunci"} ${doc.get(changes[0].id)?.instanceName ?? ""}`
            : `${locked ? "Kunci" : "Buka kunci"} ${changes.length} objek`),
      ),
    );
  }

  function toggleLock(id: string): void {
    const item = doc.get(id);
    if (!item) return;
    setLocked([id], !item.locked);
  }

  function lockSelection(): void {
    const items = doc.selectedItems().filter((item) => !item.locked);
    if (items.length === 0) {
      toast("Tidak ada objek terpilih yang bisa dikunci", "info");
      return;
    }
    setLocked(
      items.map((item) => item.instanceId),
      true,
    );
    toast(`${items.length} objek dikunci`, "ok");
  }

  function toggleGroupLock(group: string): void {
    const members = groupMembers(doc.items, group);
    if (members.length === 0) return;
    const lockAll = members.some((item) => !item.locked);
    setLocked(
      members.map((item) => item.instanceId),
      lockAll,
      `${lockAll ? "Kunci" : "Buka kunci"} grup ${groupDisplayPath(group)} (${members.length} objek)`,
    );
  }

  function duplicateSelection(): string[] {
    // Locked items cannot be duplicated (P9-1); selection already
    // excludes them, the filter is defence in depth.
    const items = doc.selectedItems().filter((item) => !item.locked);
    if (items.length === 0) return [];
    const base = doc.items.length;
    const cloneIds: string[] = [];
    const entries: IndexedItem[] = items.map((item, i) => {
      const clone: SceneItem = {
        ...item,
        instanceId: newInstanceId(),
        instanceName: doc.uniqueName(item.instanceName),
        locked: false,
        x: item.x + 2,
        y: item.y + 2,
        // Deep copy: editing the duplicate's slots must not edit the original.
        materials: cloneMaterials(item.materials),
      };
      cloneIds.push(clone.instanceId);
      return { item: clone, index: base + i };
    });
    history.execute(new AddItemsCommand(doc, entries));
    // A duplicate selects the new copies (not the originals), like a DCC tool.
    doc.selection = new Set(cloneIds);
    ensureStudio().setSelection(cloneIds);
    refreshHierarchy(cloneIds.length === 1 ? cloneIds[0] : null);
    refreshInspector();
    refreshStatus();
    toast(`${entries.length} objek diduplikasi`, "ok");
    return cloneIds;
  }

  // ------------------------------------------- P10-2 copy-paste / P10-3 box
  // Clipboard internal aplikasi (modul clipboard.ts): bertahan antar
  // scene dan antar kunjungan Studio dalam sesi aplikasi. Objek
  // terkunci tidak ikut tersalin; RemoveBuilding data scene dan
  // tidak ikut copy-paste objek. Ctrl+V = Paste in Place (terkunci),
  // Paste at Camera perintah alternatif di toolbar.
  function copySelection(): number {
    const items = doc.selectedItems();
    if (items.length === 0) {
      toast("Pilih objek dulu untuk menyalin (Ctrl+C)", "info");
      return 0;
    }
    const result = serializeClipboard(items);
    if (!result.payload) {
      toast("Objek terpilih terkunci semua — tidak ada yang disalin", "info");
      return 0;
    }
    setClipboard(result.payload);
    refreshToolbar();
    toast(
      `${result.copied} objek disalin` +
        (result.skippedLocked > 0 ? ` (${result.skippedLocked} terkunci dilewati)` : ""),
      "ok",
    );
    return result.copied;
  }

  function pasteClipboard(mode: PasteMode): string[] {
    const payload = getClipboard();
    if (!payload) {
      toast("Clipboard kosong — salin objek dulu (Ctrl+C)", "info");
      return [];
    }
    const target = ensureStudio().viewTargetGta();
    const items = buildPasteItems(payload, {
      mode,
      cameraTarget: { x: target[0], y: target[1], z: target[2] },
      takenNames: doc.items.map((item) => item.instanceName),
      newId: newInstanceId,
    });
    const base = doc.items.length;
    const entries: IndexedItem[] = items.map((item, i) => ({ item, index: base + i }));
    // Satu AddItemsCommand = satu undo untuk seluruh paste.
    history.execute(new AddItemsCommand(doc, entries));
    const ids = items.map((item) => item.instanceId);
    doc.selection = new Set(ids);
    ensureStudio().setSelection(ids);
    refreshHierarchy(ids.length === 1 ? ids[0] : null);
    refreshInspector();
    refreshStatus();
    toast(
      mode === "at-camera"
        ? `${items.length} objek ditempel di target kamera`
        : `${items.length} objek ditempel di tempat (paste in place)`,
      "ok",
    );
    return ids;
  }

  // ------------------------------------------- P10-11 group templates
  // Template = payload clipboard P10-2 yang sama persis, disimpan
  // persisten lintas scene/sesi (migrasi 0019). Sisipkan memakai
  // builder paste yang sama: id baru, nama unik, tidak terkunci,
  // satu undo. Objek terkunci dilewati saat menyimpan template.
  async function saveSelectionAsTemplate(
    name?: string,
  ): Promise<GroupTemplateRow | null> {
    const items = doc.selectedItems();
    if (items.length === 0) {
      toast("Pilih objek/grup dulu untuk disimpan sebagai template", "info");
      return null;
    }
    const serialized = serializeTemplate(items);
    if (!serialized.payloadJson) {
      toast("Objek terpilih terkunci semua — template tidak disimpan", "info");
      return null;
    }
    let templateName = name;
    if (templateName === undefined) {
      const existing = await groupTemplateList().catch(() => [] as GroupTemplateRow[]);
      const value = await promptText({
        title: "Simpan Template",
        label: "Nama template",
        value: "",
        confirmLabel: "Simpan",
        validate: (v) => {
          const checked = validateTemplateName(v);
          if ("error" in checked) return checked.error;
          return templateNameTaken(checked.name, existing)
            ? `Template bernama "${checked.name}" sudah ada`
            : null;
        },
      });
      if (value === null) return null;
      templateName = value;
    }
    const checked = validateTemplateName(templateName);
    if ("error" in checked) {
      toast(checked.error, "error");
      return null;
    }
    try {
      const saved = await groupTemplateSave(checked.name, serialized.payloadJson);
      toast(
        `Template "${saved.name}" disimpan (${saved.objectCount} objek` +
          (serialized.skippedLocked > 0
            ? `, ${serialized.skippedLocked} terkunci dilewati`
            : "") +
          ")",
        "ok",
      );
      return saved;
    } catch (error) {
      toast(
        `Gagal menyimpan template: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return null;
    }
  }

  async function insertTemplate(id: number, mode: PasteMode): Promise<string[]> {
    let row: GroupTemplateRow | undefined;
    try {
      row = (await groupTemplateList()).find((t) => t.id === id);
    } catch (error) {
      toast(
        `Gagal membaca template: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return [];
    }
    if (!row) {
      toast("Template tidak ditemukan", "error");
      return [];
    }
    const payload = parseTemplatePayload(row.payloadJson);
    if (!payload) {
      toast(`Template "${row.name}" rusak — payload tidak valid, tidak disisipkan`, "error");
      return [];
    }
    const target = ensureStudio().viewTargetGta();
    const items = buildTemplateItems(payload, {
      mode,
      cameraTarget: { x: target[0], y: target[1], z: target[2] },
      takenNames: doc.items.map((item) => item.instanceName),
      newId: newInstanceId,
    });
    const base = doc.items.length;
    const entries: IndexedItem[] = items.map((item, i) => ({ item, index: base + i }));
    // Satu AddItemsCommand = satu undo untuk seluruh sisipan.
    history.execute(new AddItemsCommand(doc, entries));
    const ids = items.map((item) => item.instanceId);
    doc.selection = new Set(ids);
    ensureStudio().setSelection(ids);
    refreshHierarchy(ids.length === 1 ? ids[0] : null);
    refreshInspector();
    refreshStatus();
    toast(
      mode === "at-camera"
        ? `Template "${row.name}" disisipkan di target kamera (${items.length} objek)`
        : `Template "${row.name}" disisipkan di tempat (${items.length} objek)`,
      "ok",
    );
    return ids;
  }

  async function openTemplatesDialog(): Promise<void> {
    const host = el("div", { class: "studio-export-warnings" });
    const render = async (): Promise<void> => {
      let templates: GroupTemplateRow[];
      try {
        templates = await groupTemplateList();
      } catch (error) {
        replace(
          host,
          el("div", {
            class: "modal-text",
            text: `Gagal membaca template: ${error instanceof Error ? error.message : String(error)}`,
          }),
        );
        return;
      }
      if (templates.length === 0) {
        replace(
          host,
          el("div", {
            class: "modal-text",
            text: "Belum ada template. Pilih objek/grup di scene, lalu klik \u201cSimpan seleksi sebagai template\u201d.",
          }),
        );
        return;
      }
      replace(
        host,
        ...templates.map((row) => {
          const payload = parseTemplatePayload(row.payloadJson);
          return el(
            "div",
            { class: "studio-btn-row", "data-template-row": String(row.id) },
            el("span", {
              text: payload
                ? `${row.name} — ${templateSummary(payload)}`
                : `${row.name} — payload rusak, tidak bisa disisipkan`,
            }),
            el("button", {
              class: "btn btn--compact",
              type: "button",
              text: "Sisipkan di Kamera",
              title: "Sisipkan template dengan jangkar di target kamera, susunan relatif utuh (satu undo)",
              disabled: !payload,
              "data-template-insert-camera": String(row.id),
              onclick: () => {
                handle.close();
                void insertTemplate(row.id, "at-camera");
              },
            }),
            el("button", {
              class: "btn btn--compact",
              type: "button",
              text: "Di Tempat",
              title: "Sisipkan di posisi tersimpan persis (satu undo)",
              disabled: !payload,
              "data-template-insert-place": String(row.id),
              onclick: () => {
                handle.close();
                void insertTemplate(row.id, "in-place");
              },
            }),
            el("button", {
              class: "btn btn--ghost btn--compact",
              type: "button",
              text: "Rename",
              "data-template-rename": String(row.id),
              onclick: async () => {
                const value = await promptText({
                  title: "Rename Template",
                  label: "Nama template",
                  value: row.name,
                  confirmLabel: "Rename",
                  validate: (v) => {
                    const checked = validateTemplateName(v);
                    if ("error" in checked) return checked.error;
                    return templateNameTaken(checked.name, templates, row.id)
                      ? `Template bernama "${checked.name}" sudah ada`
                      : null;
                  },
                });
                if (value === null) return;
                try {
                  await groupTemplateRename(row.id, value.trim());
                  await render();
                } catch (error) {
                  toast(
                    `Gagal rename template: ${error instanceof Error ? error.message : String(error)}`,
                    "error",
                  );
                }
              },
            }),
            el("button", {
              class: "btn btn--danger btn--compact",
              type: "button",
              text: "Hapus",
              title: "Hapus template ini saja; scene tidak disentuh",
              "data-template-delete": String(row.id),
              onclick: async () => {
                const ok = await confirmAction({
                  title: "Hapus Template",
                  message: `Hapus template "${row.name}"? Scene dan objek yang sudah disisipkan tidak terpengaruh.`,
                  confirmLabel: "Hapus",
                  danger: true,
                });
                if (!ok) return;
                try {
                  await groupTemplateDelete(row.id);
                  toast(`Template "${row.name}" dihapus`, "ok");
                  await render();
                } catch (error) {
                  toast(
                    `Gagal menghapus template: ${error instanceof Error ? error.message : String(error)}`,
                    "error",
                  );
                }
              },
            }),
          );
        }),
      );
    };
    const body = el(
      "div",
      { class: "studio-export" },
      el("div", {
        class: "studio-export-summary",
        text:
          "Template menyimpan seleksi/grup (objek + material + susunan relatif + " +
          "grup bersarang) dengan model data clipboard yang sama, persisten lintas " +
          "scene dan sesi. Sisipan membuat instance baru tidak terkunci, satu undo. " +
          "Objek terkunci dilewati saat menyimpan; RemoveBuilding tidak ikut.",
      }),
      el("button", {
        class: "btn btn--compact",
        type: "button",
        text: "Simpan seleksi sebagai template",
        "data-template-save-selection": "1",
        onclick: async () => {
          if (await saveSelectionAsTemplate()) await render();
        },
      }),
      host,
    );
    const handle = openModal({
      title: "Template Grup",
      body,
      actions: [
        el("button", { class: "btn", type: "button", text: "Tutup", onclick: () => handle.close() }),
      ],
      width: 760,
    });
    await render();
  }

  function setMeasureMode(on: boolean): void {
    if (on && placementEntry) void cancelPlacement();
    if (on && boxSelectMode) setBoxSelectMode(false);
    if (on && circleSelectMode) setCircleSelectMode(false);
    measureMode = on;
    measureState = ensureStudio().setMeasureMode(on);
    measureMode = measureState.active;
    refreshToolbar();
    refreshStatus();
    if (on) {
      toast(
        "Mode Ukur: klik titik A lalu B (permukaan objek/grid, titik persis tanpa snap); klik ketiga ukur baru; Esc keluar. Seleksi/objek tidak berubah",
        "info",
      );
    }
  }

  function setBoxSelectMode(on: boolean): void {
    if (on && placementEntry) void cancelPlacement();
    if (on && measureMode) setMeasureMode(false);
    if (on && circleSelectMode) setCircleSelectMode(false);
    boxSelectMode = on;
    ensureStudio().setBoxSelectMode(on);
    refreshToolbar();
    refreshStatus();
    if (on) {
      toast(
        "Mode Box Select: seret kotak untuk memilih (pivot di dalam kotak; terkunci/tak terlihat dilewati; Shift+seret menambah; Esc keluar)",
        "info",
      );
    }
  }

  function setCircleSelectMode(on: boolean): void {
    if (on && placementEntry) void cancelPlacement();
    if (on && measureMode) setMeasureMode(false);
    if (on && boxSelectMode) setBoxSelectMode(false);
    if (on) ensureStudio().setCircleRadius(prefs.circleRadius);
    const info = ensureStudio().setCircleSelectMode(on);
    circleSelectMode = info.active;
    refreshToolbar();
    refreshStatus();
    if (on && circleSelectMode) {
      toast(
        "Mode Circle Select: klik/seret menambah pivot di dalam lingkaran (terkunci/tak terlihat dilewati); Shift+seret mengurangi; roda mouse radius; Esc/klik kanan keluar",
        "info",
      );
    }
  }

  /** B3 A: pilih semua tidak terkunci (sama seperti Ctrl+A lama). */
  function selectAllBlender(): void {
    selectIds(doc.items.filter((item) => !item.locked).map((item) => item.instanceId));
  }

  function focusSelectedView(): void {
    if (!ensureStudio().focusSelected()) {
      toast("Tidak ada seleksi untuk difokuskan (Numpad .)", "info");
    }
  }

  // ------------------------------------------------------- P9-3 arrange
  // Align/distribute/mirror run on the selection as ONE TransformCommand
  // (one undo). Locked items are never in the selection, and the pure
  // builders in src/studio/arrange.ts also exclude them from the
  // reference values, so a locked object can never silently become the
  // align target, a distribute endpoint, or shift the mirror centroid.
  function applyArrange(result: ArrangeResult, label: string, minUsed: number): boolean {
    if (result.usedIds.length < minUsed) {
      toast(`Pilih minimal ${minUsed} objek tidak terkunci`, "info");
      return false;
    }
    if (result.changes.length === 0) {
      toast("Tidak ada yang berubah", "info");
      return false;
    }
    history.execute(new TransformCommand(doc, result.changes, label));
    const skipped =
      result.lockedSkippedIds.length > 0
        ? ` · ${result.lockedSkippedIds.length} terkunci dilewati`
        : "";
    toast(`${label}: ${result.changes.length} objek${skipped}`, "ok");
    return true;
  }

  function alignSelection(): void {
    const axisLabel = arrangeAxis.toUpperCase();
    const modeLabel = alignMode === "min" ? "minimum" : alignMode === "max" ? "maksimum" : "tengah";
    applyArrange(
      buildAlignChanges(doc.selectedItems(), arrangeAxis, alignMode),
      `Align ${axisLabel} ${modeLabel}`,
      2,
    );
  }

  function distributeSelection(): void {
    applyArrange(
      buildDistributeChanges(doc.selectedItems(), arrangeAxis),
      `Distribute ${arrangeAxis.toUpperCase()}`,
      3,
    );
  }

  function mirrorSelection(): void {
    applyArrange(
      buildMirrorChanges(doc.selectedItems(), arrangeAxis),
      `Mirror ${arrangeAxis.toUpperCase()}`,
      1,
    );
  }

  // ------------------------------------------------- P10-8 surface tools
  // Drop to surface: each selected pivot lands on the visible scene
  // mesh under it (locked objects are surfaces) or grid z = 0. This
  // is editor geometry only — NOT real GTA ground. Selected items
  // are excluded as surfaces for each other; locked items in the
  // input are skipped and counted; the batch is one undo.
  function dropItemsToSurface(items: readonly SceneItem[]): DropPlan {
    const s = ensureStudio();
    const excludeIds = items.map((item) => item.instanceId);
    const plan = buildDropPlan(items, (item) =>
      s.surfaceHitsBelow(item.x, item.y, item.z, excludeIds),
    );
    if (plan.changes.length > 0) {
      history.execute(
        new TransformCommand(
          doc,
          plan.changes.map(({ id, before, after }) => ({ id, before, after })),
          plan.changes.length === 1
            ? "Turunkan ke permukaan"
            : `Turunkan ${plan.changes.length} objek ke permukaan`,
        ),
      );
    }
    return plan;
  }

  function dropSelectionToSurface(): DropPlan {
    const items = doc.selectedItems();
    if (items.length === 0) {
      toast("Pilih objek dulu untuk diturunkan ke permukaan", "info");
      return { changes: [], restingIds: [], lockedSkippedIds: [], noSurfaceIds: [] };
    }
    const plan = dropItemsToSurface(items);
    const parts: string[] = [];
    if (plan.changes.length > 0) parts.push(`${plan.changes.length} objek turun ke permukaan scene/grid`);
    if (plan.restingIds.length > 0) parts.push(`${plan.restingIds.length} sudah menempel`);
    if (plan.lockedSkippedIds.length > 0) parts.push(`${plan.lockedSkippedIds.length} terkunci dilewati`);
    if (plan.noSurfaceIds.length > 0) parts.push(`${plan.noSurfaceIds.length} tanpa permukaan di bawah (tidak dinaikkan)`);
    toast(
      parts.length > 0 ? parts.join(" · ") : "Tidak ada yang berubah",
      plan.changes.length > 0 ? "ok" : "info",
    );
    return plan;
  }

  function parseVec3(raw: string): { x: number; y: number; z: number } | null {
    const parts = raw.split(",").map((part) => Number(part.trim()));
    if (parts.length !== 3 || !parts.every((value) => Number.isFinite(value))) return null;
    return { x: parts[0], y: parts[1], z: parts[2] };
  }

  /**
   * Linear array from the selection: count copies per source at
   * k·offset with composed rotation offset. One AddItemsCommand, so
   * the whole array is one undo; the copies become the selection.
   * Materials/group/visibility are cloned from each source (deep copy).
   */
  function arraySelectionWith(
    count: number,
    offset: { x: number; y: number; z: number },
    rotationOffset: { rx: number; ry: number; rz: number },
  ): { ok: boolean; created: number; error: string | null; lockedSkipped: number } {
    const result = buildArrayCopies(doc.selectedItems(), { count, offset, rotationOffset });
    if (result.error) {
      toast(result.error, "error");
      return { ok: false, created: 0, error: result.error, lockedSkipped: result.lockedSkippedIds.length };
    }
    const base = doc.items.length;
    const cloneIds: string[] = [];
    const entries: IndexedItem[] = result.copies.map((copy, i) => {
      const source = doc.get(copy.sourceId) as SceneItem;
      const clone: SceneItem = {
        ...source,
        ...copy.transform,
        instanceId: newInstanceId(),
        instanceName: doc.uniqueName(source.instanceName),
        locked: false,
        materials: cloneMaterials(source.materials),
      };
      cloneIds.push(clone.instanceId);
      return { item: clone, index: base + i };
    });
    history.execute(new AddItemsCommand(doc, entries));
    doc.selection = new Set(cloneIds);
    ensureStudio().setSelection(cloneIds);
    refreshHierarchy(cloneIds.length === 1 ? cloneIds[0] : null);
    refreshInspector();
    refreshStatus();
    toast(`Array: ${entries.length} salinan dibuat`, "ok");
    return { ok: true, created: entries.length, error: null, lockedSkipped: result.lockedSkippedIds.length };
  }

  async function arraySelectionFlow(): Promise<void> {
    const selected = doc.selectedItems().filter((item) => !item.locked);
    if (selected.length === 0) {
      toast("Pilih objek tidak terkunci untuk array", "info");
      return;
    }
    const countRaw = await promptText({
      title: "Array Linear",
      label: "Jumlah salinan per objek (1–500)",
      value: "5",
      confirmLabel: "Lanjut",
      validate: (v) => {
        const n = Number(v.trim());
        return Number.isInteger(n) && n >= 1 && n <= 500
          ? null
          : "Jumlah harus bilangan bulat 1–500";
      },
    });
    if (countRaw === null) return;
    const offsetRaw = await promptText({
      title: "Array Linear",
      label: "Offset posisi per langkah X,Y,Z (unit GTA)",
      value: "6,0,0",
      confirmLabel: "Lanjut",
      validate: (v) => (parseVec3(v) ? null : "Format: dx,dy,dz (angka)"),
    });
    if (offsetRaw === null) return;
    const rotRaw = await promptText({
      title: "Array Linear",
      label: "Offset rotasi per langkah RX,RY,RZ (derajat)",
      value: "0,0,0",
      confirmLabel: "Buat Array",
      validate: (v) => (parseVec3(v) ? null : "Format: drx,dry,drz (angka)"),
    });
    if (rotRaw === null) return;
    const offset = parseVec3(offsetRaw) as { x: number; y: number; z: number };
    const rot = parseVec3(rotRaw) as { x: number; y: number; z: number };
    arraySelectionWith(Number(countRaw.trim()), offset, { rx: rot.x, ry: rot.y, rz: rot.z });
  }

  function deleteSelection(): void {
    const ids = selectedIds().filter((id) => !doc.get(id)?.locked);
    if (ids.length === 0) return;
    const entries: IndexedItem[] = ids
      .map((id) => ({ item: doc.get(id) as SceneItem, index: doc.indexOf(id) }))
      .filter((e) => Boolean(e.item));
    history.execute(new RemoveItemsCommand(doc, entries));
    toast(`${entries.length} objek dihapus`, "ok");
  }

  function groupSelection(parentPath = ""): void {
    const items = doc.selectedItems().filter((item) => !item.locked);
    if (items.length < 2) {
      toast("Pilih minimal 2 objek untuk grup", "info");
      return;
    }
    const sep = "\u001f";
    const used = new Set(
      groupSummaries(doc.items).map((summary) => summary.group.toLowerCase()),
    );
    let n = 1;
    const candidate = (): string =>
      parentPath ? `${parentPath}${sep}Group ${n}` : `Group ${n}`;
    while (used.has(candidate().toLowerCase())) n += 1;
    const name = candidate();
    const changes = items.map((item) => ({ id: item.instanceId, before: item.group, after: name }));
    history.execute(
      new GroupCommand(doc, changes, `Group ${items.length} objek → ${groupDisplayPath(name)}`),
    );
    toast(`Dibuat ${groupDisplayPath(name)}`, "ok");
  }

  function ungroupSelection(): void {
    // One level up: nested items move to the parent group, top-level
    // items become ungrouped (the pre-P10-10 behaviour).
    const items = doc.selectedItems().filter((item) => item.group !== "" && !item.locked);
    if (items.length === 0) {
      toast("Tidak ada objek bergrup yang dipilih", "info");
      return;
    }
    const changes = items.map((item) => ({
      id: item.instanceId,
      before: item.group,
      after: groupParentPath(item.group),
    }));
    history.execute(new GroupCommand(doc, changes, `Ungroup ${items.length} objek`));
  }

  // ------------------------------------------- B4 object workflow
  /** Shift+D: duplicate (one undo) then Grab modal on the copies.
   * Cancelling Grab keeps the duplicate in place (Blender-like);
   * confirming Grab is a second undo step. Material/transform are
   * preserved by duplicateSelection (deep-copied slots, +2 offset). */
  function duplicateAndGrab(): void {
    if (placementEntry || boxSelectMode || circleSelectMode || measureMode) {
      toast("Selesaikan mode letak/box/circle select/ukur dulu untuk Shift+D", "info");
      return;
    }
    const clones = duplicateSelection();
    if (clones.length === 0) {
      toast("Pilih objek tidak terkunci dulu untuk duplikat (Shift+D)", "info");
      return;
    }
    startModalTransform("grab");
  }

  /** X/Delete/context Delete: confirm first, then the existing
   * RemoveItemsCommand delete (one undo). Locked never included. */
  async function deleteSelectionWithConfirm(): Promise<void> {
    const ids = selectedIds().filter((id) => !doc.get(id)?.locked);
    if (ids.length === 0) {
      toast("Tidak ada objek terpilih yang bisa dihapus", "info");
      return;
    }
    const names = ids
      .map((id) => doc.get(id)?.instanceName ?? id)
      .slice(0, 5)
      .join(", ");
    const ok = await confirmAction({
      title: "Hapus Objek",
      message:
        `Hapus ${ids.length} objek terpilih (${names}${ids.length > 5 ? ", …" : ""})? ` +
        "Bisa di-undo (Ctrl+Z). Objek terkunci tidak ikut terhapus.",
      confirmLabel: "Hapus",
      danger: true,
    });
    if (!ok) return;
    const entries: IndexedItem[] = ids
      .map((id) => doc.get(id))
      .filter((item): item is SceneItem => item !== undefined && !item.locked)
      .map((item) => ({ item, index: doc.indexOf(item.instanceId) }));
    if (entries.length === 0) return;
    history.execute(new RemoveItemsCommand(doc, entries));
    toast(`${entries.length} objek dihapus`, "ok");
  }

  /** M: move selection to an existing nested Collection or a new
   * group path typed as "Rumah / Dapur". One GroupCommand undo;
   * locked skipped (never selected, filtered again here). */
  function moveSelectionToCollection(): void {
    const items = doc.selectedItems().filter((item) => !item.locked);
    if (items.length === 0) {
      toast("Pilih objek tidak terkunci dulu untuk Move to Collection (M)", "info");
      return;
    }
    const apply = (target: string): void => {
      const problem = validateGroupPath(target);
      if (problem) {
        toast(problem, "error");
        return;
      }
      const changes = items
        .filter((item) => item.group !== target)
        .map((item) => ({ id: item.instanceId, before: item.group, after: target }));
      if (changes.length === 0) {
        toast("Seleksi sudah di Collection itu", "info");
        return;
      }
      history.execute(
        new GroupCommand(
          doc,
          changes,
          `Move to Collection ${target ? groupDisplayPath(target) : "(tanpa grup)"} (${changes.length} objek)`,
        ),
      );
      toast(
        `${changes.length} objek → ${target ? groupDisplayPath(target) : "(tanpa grup)"}`,
        "ok",
      );
    };
    const groups = groupSummaries(doc.items);
    const newName = el("input", {
      class: "input",
      type: "text",
      placeholder: "Collection baru, mis. Rumah / Dapur",
      autocomplete: "off",
      "data-move-collection-new": "1",
    });
    const body = el(
      "div",
      { class: "studio-export" },
      el("div", {
        class: "studio-export-summary",
        text: `Pindahkan ${items.length} objek terpilih ke Collection (nested group yang sama, bukan sistem baru). Satu undo.`,
      }),
      ...groups.map((summary) =>
        el("button", {
          class: "btn btn--compact blender-collection-choice",
          type: "button",
          text: `${"— ".repeat(summary.depth - 1)}${groupDisplayPath(summary.group)} (${summary.memberIds.length})`,
          "data-move-collection": summary.group,
          onclick: () => {
            handle.close();
            apply(summary.group);
          },
        }),
      ),
      el("button", {
        class: "btn btn--compact blender-collection-choice",
        type: "button",
        text: "(Tanpa grup / Scene Collection)",
        "data-move-collection": "",
        onclick: () => {
          handle.close();
          apply("");
        },
      }),
      newName,
    );
    const handle = openModal({
      title: "Move to Collection (M)",
      body,
      width: 460,
      actions: [
        el("button", {
          class: "btn",
          type: "button",
          text: "Batal",
          onclick: () => handle.close(),
        }),
        el("button", {
          class: "btn btn--accent",
          type: "button",
          text: "Buat & Pindahkan",
          "data-move-collection-create": "1",
          onclick: () => {
            const target = groupPathFromDisplay(newName.value.trim());
            if (!target) {
              toast("Nama Collection baru tidak boleh kosong", "error");
              newName.focus();
              return;
            }
            handle.close();
            apply(target);
          },
        }),
      ],
    });
    window.setTimeout(() => newName.focus(), 0);
  }

  /** Shift+A: open the Add Asset panel and focus library search. */
  function openAddAssetMenu(): void {
    setAddAssetCollapsed(false);
    libState.tab = "objects";
    renderLibrary();
    window.setTimeout(() => {
      libSearch.focus();
      libSearch.select();
    }, 0);
    toast("Add Asset: cari lalu klik/seret objek ke viewport (Shift+A)", "info");
  }

  // B4 viewport context menu (right click without drag; right-drag
  // still pans). Menu model is pure (context-menu.ts); every item
  // calls an existing handler.
  let contextMenuEl: HTMLElement | null = null;
  let contextMenuState: {
    model: ContextMenuModel;
    lockedId: string | null;
    x: number;
    y: number;
  } | null = null;
  let rightDownAt: { x: number; y: number } | null = null;

  function closeContextMenu(): void {
    contextMenuEl?.remove();
    contextMenuEl = null;
    contextMenuState = null;
  }

  function contextMenuInfo(): Record<string, unknown> {
    if (!contextMenuState) return { open: false, items: [] };
    return {
      open: true,
      kind: contextMenuState.model.kind,
      title: contextMenuState.model.title,
      lockedId: contextMenuState.lockedId,
      x: contextMenuState.x,
      y: contextMenuState.y,
      selected: selectedIds(),
      items: contextMenuState.model.items.map((entry) => ({ ...entry })),
    };
  }

  function runContextMenuAction(id: string): void {
    const lockedId = contextMenuState?.lockedId ?? null;
    closeContextMenu();
    runObjectMenuAction(id, lockedId);
  }

  /** Shared B4/B5 action runner: context menu and pie menu ids map
   * to the same existing handlers, never two implementations. */
  function runObjectMenuAction(id: string, lockedId: string | null): void {
    switch (id) {
      case "unlock":
        if (lockedId) toggleLock(lockedId);
        return;
      case "focus":
        if (lockedId) {
          const item = doc.get(lockedId);
          if (item) {
            refreshHierarchy(lockedId);
            jumpToPoint([item.x, item.y, item.z]);
          }
        } else {
          focusSelectedView();
        }
        return;
      case "properties":
        setPropTab(lockedId || doc.selection.size === 0 ? "scene" : "object");
        if (lockedId) refreshHierarchy(lockedId);
        return;
      case "move":
        startModalTransform("grab");
        return;
      case "rotate":
        startModalTransform("rotate");
        return;
      case "scale":
        startModalTransform("scale");
        return;
      case "duplicate-grab":
        duplicateAndGrab();
        return;
      case "rename": {
        const only = selectedIds()[0];
        if (only) void renameItem(only);
        return;
      }
      case "move-collection":
        moveSelectionToCollection();
        return;
      case "join-group":
        groupSelection();
        return;
      case "separate":
        ungroupSelection();
        return;
      case "hide":
        toggleVisibilitySelection();
        return;
      case "lock":
        lockSelection();
        return;
      case "delete":
        void deleteSelectionWithConfirm();
        return;
      case "add-asset":
        openAddAssetMenu();
        return;
      case "select-all":
        selectAllBlender();
        return;
      case "frame-all":
        ensureStudio().frameAll();
        return;
      default:
        return;
    }
  }

  function openContextMenuAt(clientX: number, clientY: number): Record<string, unknown> {
    closeContextMenu();
    closeMenus();
    const s = ensureStudio();
    const hitId = s.pickAt(clientX, clientY);
    const lockedId = hitId === null ? s.pickAt(clientX, clientY, true) : null;
    if (hitId !== null && !doc.selection.has(hitId)) {
      // Blender: right-clicking an unselected object selects it first.
      selectIds([hitId]);
    }
    const selected = doc.selectedItems().filter((item) => !item.locked);
    const model = buildContextMenu({
      lockedId,
      selectedIds: lockedId ? [] : selected.map((item) => item.instanceId),
      groupedSelectedCount: selected.filter((item) => item.group !== "").length,
      anySelectedVisible: selected.some((item) => item.visible),
    });
    contextMenuState = { model, lockedId, x: clientX, y: clientY };
    const menu = el(
      "div",
      {
        class: "blender-context-menu",
        role: "menu",
        "aria-label": model.title,
        "data-context-menu": model.kind,
        style: `left:${clientX}px;top:${clientY}px`,
      },
      el("div", { class: "blender-context-title", text: model.title }),
      ...model.items.map((entry) =>
        el("button", {
          class:
            "blender-context-item" +
            (entry.danger ? " blender-context-item--danger" : "") +
            (entry.separatorBefore ? " blender-context-item--sep" : ""),
          type: "button",
          role: "menuitem",
          disabled: !entry.enabled,
          title: entry.shortcut ? `${entry.label} (${entry.shortcut})` : entry.label,
          "data-context-action": entry.id,
          onclick: () => runContextMenuAction(entry.id),
          onkeydown: (event: KeyboardEvent) => {
            const buttons = [...menu.querySelectorAll<HTMLButtonElement>(".blender-context-item")];
            const current = buttons.indexOf(event.currentTarget as HTMLButtonElement);
            if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
              event.preventDefault();
              const next = nextMenuIndex(buttons.map((b) => !b.disabled), current, event.key);
              if (next >= 0) buttons[next].focus();
            } else if (event.key === "Tab") {
              closeContextMenu();
            }
          },
        },
        el("span", { text: entry.label }),
        entry.shortcut
          ? el("span", { class: "blender-context-shortcut", text: entry.shortcut })
          : null,
        ),
      ),
    );
    document.body.appendChild(menu);
    contextMenuEl = menu;
    // P12-6: clamp fully inside the window (all four edges, also
    // oversized menus) via the pure helper.
    const rect = menu.getBoundingClientRect();
    const clamped = clampMenuPosition({
      x: clientX, y: clientY, width: rect.width, height: rect.height,
      viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
    });
    menu.style.left = `${clamped.x}px`;
    menu.style.top = `${clamped.y}px`;
    contextMenuState.x = clamped.x;
    contextMenuState.y = clamped.y;
    menu.querySelector<HTMLButtonElement>(".blender-context-item:not(:disabled)")?.focus();
    return contextMenuInfo();
  }


  // B5 pie menu (Q / ~): radial subset of the context-menu actions
  // at the cursor. Blocked during modal transform, typing, dialogs,
  // and placement/box/circle/measure modes; Esc, Q/~, or an outside
  // click cancels; digit/letter keys run an item.
  let pieMenuEl: HTMLElement | null = null;
  let pieMenuState: { model: PieMenuModel; x: number; y: number } | null = null;
  let lastViewportPointer: { x: number; y: number } | null = null;

  function closePieMenu(): void {
    pieMenuEl?.remove();
    pieMenuEl = null;
    pieMenuState = null;
  }

  function pieMenuInfo(): Record<string, unknown> {
    if (!pieMenuState) return { open: false, items: [] };
    return {
      open: true,
      kind: pieMenuState.model.kind,
      title: pieMenuState.model.title,
      x: pieMenuState.x,
      y: pieMenuState.y,
      selected: selectedIds(),
      items: pieMenuState.model.items.map((entry) => ({ ...entry })),
    };
  }

  function runPieMenuAction(id: string): void {
    if (!pieMenuState) return;
    const known = pieMenuState.model.items.some((entry) => entry.id === id);
    closePieMenu();
    if (known) runObjectMenuAction(id, null);
  }

  function openPieMenuAt(clientX?: number, clientY?: number): Record<string, unknown> {
    if (pieMenuState) {
      closePieMenu();
      return pieMenuInfo();
    }
    const blocked = pieMenuBlocked({
      modalTransform: modalTransform !== null,
      dialogOpen: modalIsOpen(),
      placement: placementEntry !== null,
      boxSelect: boxSelectMode,
      circleSelect: circleSelectMode,
      measure: measureMode,
    });
    if (blocked) return { open: false, blocked, items: [] };
    closeContextMenu();
    closeMenus();
    const rect = viewportHost.getBoundingClientRect();
    const rawX = clientX ?? lastViewportPointer?.x ?? rect.left + rect.width / 2;
    const rawY = clientY ?? lastViewportPointer?.y ?? rect.top + rect.height / 2;
    // P12-6: radial items must not spill off-screen at the edges.
    const { x, y } = clampPieCenter(rawX, rawY, 118, window.innerWidth, window.innerHeight);
    const selected = doc.selectedItems().filter((item) => !item.locked);
    const model = buildPieMenu({
      selectedCount: selected.length,
      anySelectedVisible: selected.some((item) => item.visible),
    });
    pieMenuState = { model, x, y };
    const radius = 118;
    const menu = el(
      "div",
      {
        class: "blender-pie-menu",
        role: "menu",
        "aria-label": model.title,
        "data-pie-menu": model.kind,
        style: `left:${x}px;top:${y}px`,
      },
      el("div", { class: "blender-pie-title", text: model.title }),
      ...model.items.map((entry) => {
        const rad = (entry.angleDeg * Math.PI) / 180;
        const dx = Math.cos(rad) * radius;
        const dy = -Math.sin(rad) * radius;
        return el("button", {
          class:
            "blender-pie-item" + (entry.danger ? " blender-pie-item--danger" : ""),
          type: "button",
          role: "menuitem",
          "data-pie-action": entry.id,
          title: `${entry.label} — tombol ${entry.digit} / ${entry.hotkey.toUpperCase()}`,
          style: `transform:translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`,
          onclick: () => runPieMenuAction(entry.id),
        },
        el("span", { class: "blender-pie-digit", text: entry.digit }),
        el("span", { text: entry.label }),
        );
      }),
    );
    document.body.appendChild(menu);
    pieMenuEl = menu;
    return pieMenuInfo();
  }

  // ------------------------------------------------- P9-4 group actions
  // Every group action is one command (one undo) and skips locked
  // members, reporting how many were skipped. Select/collapse are
  // view state and deliberately not undoable.
  function lockedSkippedNote(count: number): string {
    return count > 0 ? ` · ${count} terkunci dilewati` : "";
  }

  function toggleGroupCollapsed(group: string): void {
    if (collapsedGroups.has(group)) collapsedGroups.delete(group);
    else collapsedGroups.add(group);
    refreshHierarchy();
  }

  function selectGroup(group: string): void {
    const members = groupMembers(doc.items, group).filter((item) => !item.locked);
    if (members.length === 0) {
      toast(`Grup ${groupDisplayPath(group)}: tidak ada anggota tidak terkunci untuk dipilih`, "info");
      return;
    }
    selectIds(members.map((item) => item.instanceId));
  }

  function renameGroup(group: string, rawName: string): boolean {
    const error = validateGroupRename(doc.items, group, rawName);
    if (error) {
      toast(error, "error");
      return false;
    }
    const next = rawName.trim();
    const { changes, lockedSkippedIds } = buildRenameGroupChanges(doc.items, group, next);
    if (changes.length === 0) {
      toast(`Grup ${groupDisplayPath(group)}: semua anggota terkunci, tidak ada yang di-rename`, "info");
      return false;
    }
    const parent = groupParentPath(group);
    const targetPath = parent ? `${parent}\u001f${next}` : next;
    for (const collapsed of Array.from(collapsedGroups)) {
      if (collapsed === group || collapsed.startsWith(`${group}\u001f`)) {
        collapsedGroups.delete(collapsed);
        collapsedGroups.add(targetPath + collapsed.slice(group.length));
      }
    }
    history.execute(
      new GroupCommand(doc, changes, `Rename grup ${groupDisplayPath(group)} → ${next}`),
    );
    toast(
      `Grup ${groupDisplayPath(group)} → ${next} (${changes.length} objek${lockedSkippedNote(lockedSkippedIds.length)})`,
      "ok",
    );
    return true;
  }

  async function renameGroupFlow(group: string): Promise<void> {
    const value = await promptText({
      title: "Rename Grup",
      label: `Nama baru untuk grup ${groupDisplayPath(group)}`,
      value: groupLeafName(group),
      confirmLabel: "Rename",
      validate: (v) => validateGroupRename(doc.items, group, v),
    });
    if (value !== null) renameGroup(group, value);
  }

  function toggleGroupVisibility(group: string): void {
    const { changes, lockedSkippedIds, after } = buildGroupVisibilityChanges(doc.items, group);
    if (changes.length === 0) {
      toast(`Grup ${groupDisplayPath(group)}: tidak ada anggota tidak terkunci yang berubah`, "info");
      return;
    }
    history.execute(
      new VisibilityCommand(
        doc,
        changes,
        `${after ? "Tampilkan" : "Sembunyikan"} grup ${groupDisplayPath(group)}`,
      ),
    );
    toast(
      `Grup ${groupDisplayPath(group)} ${after ? "ditampilkan" : "disembunyikan"} (${changes.length} objek${lockedSkippedNote(lockedSkippedIds.length)})`,
      "ok",
    );
  }

  function duplicateGroup(group: string): string[] {
    const members = groupMembers(doc.items, group);
    const sources = members.filter((item) => !item.locked);
    if (sources.length === 0) {
      toast(`Grup ${groupDisplayPath(group)}: semua anggota terkunci, tidak ada yang diduplikat`, "info");
      return [];
    }
    const copyName = uniqueGroupCopyName(doc.items, group);
    const base = doc.items.length;
    const cloneIds: string[] = [];
    const entries: IndexedItem[] = sources.map((item, i) => {
      const clone: SceneItem = {
        ...item,
        instanceId: newInstanceId(),
        instanceName: doc.uniqueName(item.instanceName),
        locked: false,
        group: copyName + item.group.slice(group.length),
        x: item.x + 2,
        y: item.y + 2,
        materials: cloneMaterials(item.materials),
      };
      cloneIds.push(clone.instanceId);
      return { item: clone, index: base + i };
    });
    history.execute(new AddItemsCommand(doc, entries));
    doc.selection = new Set(cloneIds);
    ensureStudio().setSelection(cloneIds);
    refreshHierarchy(cloneIds.length === 1 ? cloneIds[0] : null);
    refreshInspector();
    refreshStatus();
    toast(
      `Grup ${groupDisplayPath(group)} diduplikat → ${groupDisplayPath(copyName)} (${entries.length} objek${lockedSkippedNote(members.length - sources.length)})`,
      "ok",
    );
    return cloneIds;
  }

  function deleteGroup(group: string): void {
    const members = groupMembers(doc.items, group);
    const entries: IndexedItem[] = members
      .filter((item) => !item.locked)
      .map((item) => ({ item, index: doc.indexOf(item.instanceId) }));
    if (entries.length === 0) {
      toast(`Grup ${groupDisplayPath(group)}: semua anggota terkunci, tidak ada yang dihapus`, "info");
      return;
    }
    history.execute(new RemoveItemsCommand(doc, entries));
    toast(
      `Grup ${groupDisplayPath(group)} dihapus (${entries.length} objek${lockedSkippedNote(members.length - entries.length)})`,
      "ok",
    );
  }

  function ungroupGroup(group: string): void {
    const { changes, lockedSkippedIds } = buildUngroupChanges(doc.items, group);
    if (changes.length === 0) {
      toast(`Grup ${groupDisplayPath(group)}: semua anggota terkunci, tetap bergrup`, "info");
      return;
    }
    history.execute(new GroupCommand(doc, changes, `Ungroup ${groupDisplayPath(group)}`));
    toast(
      `Grup ${groupDisplayPath(group)} dilepas (${changes.length} objek${lockedSkippedNote(lockedSkippedIds.length)})`,
      "ok",
    );
  }

  /** P10-10: move a whole group subtree under another group (or top). */
  function nestGroup(group: string, parentPath: string): boolean {
    const result = buildNestGroupChanges(doc.items, group, parentPath);
    if (result.error) {
      toast(result.error, "error");
      return false;
    }
    if (result.changes.length === 0) {
      toast(
        `Grup ${groupDisplayPath(group)}: semua anggota terkunci, tidak dipindah`,
        "info",
      );
      return false;
    }
    const targetPath = parentPath
      ? `${parentPath}\u001f${groupLeafName(group)}`
      : groupLeafName(group);
    for (const collapsed of Array.from(collapsedGroups)) {
      if (collapsed === group || collapsed.startsWith(`${group}\u001f`)) {
        collapsedGroups.delete(collapsed);
        collapsedGroups.add(targetPath + collapsed.slice(group.length));
      }
    }
    history.execute(
      new GroupCommand(
        doc,
        result.changes,
        `Pindah grup ${groupDisplayPath(group)} → ${groupDisplayPath(targetPath)}`,
      ),
    );
    toast(
      `Grup ${groupDisplayPath(targetPath)} (${result.changes.length} objek${lockedSkippedNote(result.lockedSkippedIds.length)})`,
      "ok",
    );
    return true;
  }

  async function nestGroupFlow(group: string): Promise<void> {
    const value = await promptText({
      title: "Pindah Grup ke Dalam Grup Lain",
      label: `Grup tujuan untuk ${groupDisplayPath(group)} (jalur, mis. Rumah / Lantai 1; kosong = tingkat atas)`,
      value: groupDisplayPath(groupParentPath(group)),
      confirmLabel: "Pindah",
      validate: (v) => {
        const parentPath = v.trim()
          ? v.split(" / ").map((seg) => seg.trim()).filter(Boolean).join("\u001f")
          : "";
        return buildNestGroupChanges(doc.items, group, parentPath).error;
      },
    });
    if (value === null) return;
    const parentPath = value.trim()
      ? value.split(" / ").map((seg) => seg.trim()).filter(Boolean).join("\u001f")
      : "";
    nestGroup(group, parentPath);
  }

  function promoteGroup(group: string): boolean {
    const parent = groupParentPath(group);
    if (!parent) return false;
    return nestGroup(group, groupParentPath(parent));
  }

  /**
   * Applies a hierarchy drag result as one ReorderCommand. Selection
   * is preserved (dragging never selects/deselects); scroll is kept
   * by refreshHierarchy inside the history listener.
   */
  function applyReorder(
    order: string[],
    groupChange: { id: string; before: string; after: string } | null,
    label: string,
  ): boolean {
    const beforeOrder = doc.items.map((item) => item.instanceId);
    const orderChanged = order.some((id, i) => id !== beforeOrder[i]);
    if (!orderChanged && (!groupChange || groupChange.before === groupChange.after)) {
      return false;
    }
    history.execute(
      new ReorderCommand(
        doc,
        beforeOrder,
        order,
        groupChange && groupChange.before !== groupChange.after ? [groupChange] : [],
        label,
      ),
    );
    return true;
  }

  function moveItemInHierarchy(
    draggedId: string,
    target: { itemId: string } | { group: string },
    position: DropPosition,
  ): boolean {
    const dragged = doc.get(draggedId);
    if (!dragged || lockedToast(dragged, "memindahkannya di hierarchy")) return false;
    const result =
      "itemId" in target
        ? computeItemDrop(doc.items, draggedId, target.itemId, position)
        : computeItemDropOnGroup(doc.items, draggedId, target.group);
    if (!result) return false;
    return applyReorder(
      result.order,
      { id: draggedId, before: dragged.group, after: result.group },
      `Pindah ${dragged.instanceName} di hierarchy`,
    );
  }

  function moveGroupInHierarchy(
    group: string,
    target: { group: string } | { itemId: string },
    position: DropPosition,
  ): boolean {
    const result = computeGroupDrop(doc.items, group, target, position);
    if (!result) return false;
    if (result.cycle) {
      toast(
        `Grup ${groupDisplayPath(group)} tidak bisa dipindah ke dalam subgrupnya sendiri`,
        "info",
      );
      return false;
    }
    if (result.lockedMemberIds.length > 0) {
      toast(
        `Grup ${groupDisplayPath(group)} tidak bisa dipindah: ${result.lockedMemberIds.length} anggota terkunci tidak boleh ikut bergerak`,
        "info",
      );
      return false;
    }
    return applyReorder(result.order, null, `Pindah grup ${groupDisplayPath(group)}`);
  }

  function toggleVisibility(id: string): void {
    const item = doc.get(id);
    if (!item || lockedToast(item, "mengubah visibility")) return;
    history.execute(
      new VisibilityCommand(
        doc,
        [{ id, before: item.visible, after: !item.visible }],
        `${item.visible ? "Sembunyikan" : "Tampilkan"} ${item.instanceName}`,
      ),
    );
  }

  /** P10-7 H: hide the selection, or show it again when all hidden.
   * Locked items are never in the selection and are skipped again
   * here; one VisibilityCommand = one undo. */
  function toggleVisibilitySelection(): void {
    const items = doc.selectedItems().filter((item) => !item.locked);
    if (items.length === 0) {
      toast("Tidak ada objek terpilih untuk disembunyikan/ditampilkan", "info");
      return;
    }
    const after = !items.some((item) => item.visible);
    const changes = items
      .filter((item) => item.visible !== after)
      .map((item) => ({ id: item.instanceId, before: item.visible, after }));
    if (changes.length === 0) return;
    history.execute(
      new VisibilityCommand(
        doc,
        changes,
        `${after ? "Tampilkan" : "Sembunyikan"} ${changes.length} objek terpilih`,
      ),
    );
    if (!after) {
      toast(
        `${changes.length} objek disembunyikan — tekan H lagi untuk menampilkan, atau klik ○ di hierarchy`,
        "info",
      );
    }
  }

  /**
   * B3 Alt+H: tampilkan semua tersembunyi. Objek terkunci tidak
   * pernah diubah (yang terkunci+tersembunyi tetap tersembunyi dan
   * terhitung di toast). Satu VisibilityCommand = satu undo.
   */
  function unhideAll(): void {
    const changes = doc.items
      .filter((item) => !item.locked && !item.visible)
      .map((item) => ({ id: item.instanceId, before: false, after: true }));
    const lockedHidden = doc.items.filter((item) => item.locked && !item.visible).length;
    if (changes.length === 0) {
      toast(
        lockedHidden > 0
          ? `Tidak ada yang ditampilkan; ${lockedHidden} terkunci tersembunyi tidak diubah`
          : "Tidak ada objek tersembunyi",
        "info",
      );
      return;
    }
    history.execute(
      new VisibilityCommand(doc, changes, `Tampilkan ${changes.length} objek (Alt+H)`),
    );
    toast(
      `${changes.length} objek ditampilkan${lockedHidden > 0 ? ` · ${lockedHidden} terkunci tersembunyi tidak diubah` : ""}`,
      "ok",
    );
  }

  /**
   * B3 Shift+H: sembunyikan yang tidak dipilih. Terkunci tidak
   * pernah diubah; seleksi sendiri tidak berubah. Satu undo.
   */
  function hideUnselected(): void {
    const changes = doc.items
      .filter((item) => !item.locked && item.visible && !doc.selection.has(item.instanceId))
      .map((item) => ({ id: item.instanceId, before: true, after: false }));
    if (changes.length === 0) {
      toast("Tidak ada objek tak terpilih yang terlihat untuk disembunyikan", "info");
      return;
    }
    history.execute(
      new VisibilityCommand(doc, changes, `Sembunyikan ${changes.length} objek tak terpilih (Shift+H)`),
    );
    toast(`${changes.length} objek disembunyikan — Alt+H menampilkan semua`, "info");
  }

  /** P10-7: help panel generated from the same SHORTCUTS registry the
   * keyboard handler dispatches on, plus the undo/redo timeline with
   * click-to-jump. Rebuilt after a jump so labels/position stay true. */
  function openShortcutsDialog(): void {
    const body = el("div", { class: "studio-shortcuts-dialog" });
    const render = (): void => {
      const timeline = history.timeline();
      replace(
        body,
        el("h3", { class: "panel-title", text: "Pintasan keyboard" }),
        ...shortcutGroups().flatMap((group) => [
          el("h4", { class: "studio-shortcuts-group", text: group.group }),
          el(
            "div",
            { class: "studio-shortcuts-list" },
            ...group.shortcuts.map((def) =>
              el(
                "div",
                { class: "studio-shortcut-row", "data-shortcut-id": def.id },
                el("kbd", { class: "studio-kbd", text: def.keys }),
                el("span", { text: def.label }),
              ),
            ),
          ),
        ]),
        el("h3", { class: "panel-title", text: "Riwayat undo/redo" }),
        el("p", {
          class: "panel-hint",
          text:
            timeline.labels.length === 0
              ? "Belum ada operasi. Riwayat muncul setelah edit pertama."
              : `Posisi ${timeline.current}/${timeline.labels.length}. Klik entri untuk melompat ke keadaan setelah operasi itu; klik “Awal” untuk sebelum operasi pertama.`,
        }),
        el(
          "div",
          { class: "studio-history-list" },
          el("button", {
            class: `studio-history-row${timeline.current === 0 ? " studio-history-row--current" : ""}`,
            type: "button",
            text: "Awal (sebelum operasi pertama)",
            "data-history-position": "0",
            disabled: timeline.current === 0,
            onclick: () => {
              history.jumpTo(0);
              render();
            },
          }),
          ...timeline.labels.map((label, index) =>
            el("button", {
              class:
                "studio-history-row" +
                (timeline.current === index + 1 ? " studio-history-row--current" : "") +
                (index >= timeline.current ? " studio-history-row--undone" : ""),
              type: "button",
              text: `${index + 1}. ${label}`,
              "data-history-position": String(index + 1),
              disabled: timeline.current === index + 1,
              onclick: () => {
                history.jumpTo(index + 1);
                render();
              },
            }),
          ),
        ),
      );
    };
    render();
    openModal({
      title: "Pintasan & Riwayat",
      body,
      width: 640,
      actions: [
        el("button", {
          class: "btn",
          type: "button",
          text: "Tutup",
          onclick: (event: Event) =>
            (event.currentTarget as HTMLElement)
              .closest(".modal-backdrop")
              ?.querySelector<HTMLButtonElement>(".modal-close")
              ?.click(),
        }),
      ],
    });
  }

  // --------------------------------------------------------------- hierarchy
  async function renameItem(id: string): Promise<void> {
    const item = doc.get(id);
    if (!item || lockedToast(item, "rename")) return;
    const value = await promptText({
      title: "Rename Instance",
      label: "Nama instance",
      value: item.instanceName,
      confirmLabel: "Rename",
      validate: (v) => (v.trim() ? null : "Nama tidak boleh kosong"),
    });
    if (value === null) return;
    const next = value.trim();
    if (next === item.instanceName) return;
    history.execute(new RenameCommand(doc, id, item.instanceName, next));
  }

  // Virtualized hierarchy (P6-5): only the visible window (+ overscan) of
  // the grouped row list is in the DOM; spacer divs keep the scrollbar
  // geometry identical to the full list. Selection/grouping/undo live in
  // the doc, so non-rendered items behave exactly as before.
  // hierarchyVirtualized=false renders every row (pre-P6-5 behaviour) and
  // exists only so validation can measure baseline vs virtualized in the
  // same build (debug hook setHierarchyVirtualization).
  const HIERARCHY_PADDING = 6; // .studio-hierarchy vertical padding (px)
  let hierarchyList: HierarchyList = buildHierarchyList([]);
  let hierarchyVirtualized = true;
  let hierarchyWindowState: HierarchyWindow = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
  let hierarchyScrollRaf = 0;
  let hierarchyLastClientHeight = 0;

  // P9-4 drag state. The payload lives here (dataTransfer.getData is
  // unavailable during dragover); dataTransfer only carries a label so
  // the drag is a real HTML5 drag in WebView2.
  type HierarchyDrag =
    | { kind: "item"; id: string }
    | { kind: "group"; group: string };
  let hierarchyDrag: HierarchyDrag | null = null;
  let hierarchyDropMark: HTMLElement | null = null;

  function clearHierarchyDropMark(): void {
    hierarchyDropMark?.classList.remove(
      "studio-hier-drop-before",
      "studio-hier-drop-after",
      "studio-hier-drop-into",
    );
    hierarchyDropMark = null;
  }

  function markHierarchyDrop(
    event: DragEvent,
    position: DropPosition | "into",
  ): void {
    const node = event.currentTarget as HTMLElement;
    if (hierarchyDropMark !== node) clearHierarchyDropMark();
    node.classList.remove(
      "studio-hier-drop-before",
      "studio-hier-drop-after",
      "studio-hier-drop-into",
    );
    node.classList.add(`studio-hier-drop-${position}`);
    hierarchyDropMark = node;
  }

  function hierarchyDragPosition(event: DragEvent): DropPosition {
    const node = event.currentTarget as HTMLElement;
    const rect = node.getBoundingClientRect();
    return dropPositionFromOffset(event.clientY - rect.top, rect.height);
  }

  /** Auto-scroll the virtual list while dragging near its edges. */
  function hierarchyDragAutoScroll(event: DragEvent): void {
    const rect = hierarchyHost.getBoundingClientRect();
    const edge = 28;
    if (event.clientY < rect.top + edge) hierarchyHost.scrollTop -= 18;
    else if (event.clientY > rect.bottom - edge) hierarchyHost.scrollTop += 18;
  }

  function beginHierarchyDrag(drag: HierarchyDrag, event: DragEvent): void {
    hierarchyDrag = drag;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      try {
        event.dataTransfer.setData(
          "text/plain",
          drag.kind === "item" ? `item:${drag.id}` : `group:${drag.group}`,
        );
      } catch {
        // Internal state above is authoritative either way.
      }
    }
  }

  function endHierarchyDrag(): void {
    hierarchyDrag = null;
    clearHierarchyDropMark();
  }

  function hierarchyDragOver(event: DragEvent, position: DropPosition | "into"): void {
    if (!hierarchyDrag) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    markHierarchyDrop(event, position);
    hierarchyDragAutoScroll(event);
  }

  const hierarchyHandlers: HierarchyRowHandlers = {
    onSelect: (id, additive) => {
      // Clicking a locked row changes nothing (and keeps the current
      // selection); the 🔒 button is the way to unlock it.
      if (lockedToast(doc.get(id), "memilihnya")) return;
      selectIds([id], additive);
    },
    onRename: (id) => void renameItem(id),
    onDuplicate: (id) => {
      if (lockedToast(doc.get(id), "duplikat")) return;
      selectIds([id]);
      duplicateSelection();
    },
    onDelete: (id) => {
      if (lockedToast(doc.get(id), "menghapus")) return;
      selectIds([id]);
      deleteSelection();
    },
    onToggleVisibility: (id) => toggleVisibility(id),
    onToggleLock: (id) => toggleLock(id),
    onDragStart: (id, event) => {
      if (doc.get(id)?.locked) {
        event.preventDefault();
        return;
      }
      beginHierarchyDrag({ kind: "item", id }, event);
    },
    onDragOver: (id, event) => {
      if (hierarchyDrag?.kind === "item" && hierarchyDrag.id === id) return;
      hierarchyDragOver(event, hierarchyDragPosition(event));
    },
    onDrop: (id, event) => {
      event.preventDefault();
      const drag = hierarchyDrag;
      const position = hierarchyDragPosition(event);
      endHierarchyDrag();
      if (!drag) return;
      if (drag.kind === "item") moveItemInHierarchy(drag.id, { itemId: id }, position);
      else moveGroupInHierarchy(drag.group, { itemId: id }, position);
    },
    onDragEnd: () => endHierarchyDrag(),
  };

  function hierarchyViewportHeight(): number {
    return Math.max(0, hierarchyHost.clientHeight - HIERARCHY_PADDING * 2);
  }

  function captureHierarchyFocus(): { id: string; action: string } | null {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !hierarchyHost.contains(active)) return null;
    const id = active.dataset.hierId;
    const action = active.dataset.hierAction;
    return id && action ? { id, action } : null;
  }

  function restoreHierarchyFocus(captured: { id: string; action: string } | null): void {
    if (!captured) return;
    for (const node of hierarchyHost.querySelectorAll<HTMLElement>("[data-hier-id]")) {
      if (node.dataset.hierId === captured.id && node.dataset.hierAction === captured.action) {
        node.focus({ preventScroll: true });
        return;
      }
    }
    // Item still exists but its row is outside the rendered window: keep
    // keyboard context on the list instead of dropping focus to <body>.
    // A deleted item intentionally does not steal focus.
    if (doc.get(captured.id)) hierarchyHost.focus({ preventScroll: true });
  }

  /**
   * Renders the current window of hierarchyList. When scrollContent is
   * given it is the content-coordinate scrollTop to apply; otherwise the
   * current scroll position is preserved across the DOM replacement.
   */
  function renderHierarchyWindow(scrollContent?: number): void {
    if (hierarchyList.rows.length === 0) return; // empty state owns the host
    const viewport = hierarchyViewportHeight();
    const currentContent = hierarchyHost.scrollTop - HIERARCHY_PADDING;
    const targetContent =
      scrollContent !== undefined
        ? clampHierarchyScrollTop(hierarchyList, scrollContent, viewport)
        : clampHierarchyScrollTop(hierarchyList, currentContent, viewport);
    const win = hierarchyVirtualized
      ? hierarchyWindow(hierarchyList, targetContent, viewport)
      : {
          start: 0,
          end: hierarchyList.rows.length,
          topSpacer: 0,
          bottomSpacer: 0,
        };
    hierarchyWindowState = win;

    const blocks: HTMLElement[] = [];
    if (win.topSpacer > 0) {
      blocks.push(el("div", { class: "studio-tree-spacer", style: `height:${win.topSpacer}px` }));
    }
    for (let i = win.start; i < win.end; i += 1) {
      const row = hierarchyList.rows[i];
      if (row.kind === "group") {
        const members = groupMembers(doc.items, row.group);
        const lockedCount = members.filter((item) => item.locked).length;
        blocks.push(
          hierarchyGroupHead(
            row.group,
            row.count,
            {
              state: lockedCount === 0 ? "none" : lockedCount === members.length ? "all" : "some",
              onToggle: () => toggleGroupLock(row.group),
            },
            {
              collapsed: row.collapsed,
              anyVisible: members.some((item) => !item.locked && item.visible),
              onToggleCollapse: () => toggleGroupCollapsed(row.group),
              onSelectGroup: () => selectGroup(row.group),
              onRenameGroup: () => void renameGroupFlow(row.group),
              onToggleVisibility: () => toggleGroupVisibility(row.group),
              onDuplicateGroup: () => duplicateGroup(row.group),
              onUngroup: () => ungroupGroup(row.group),
              onDeleteGroup: () => deleteGroup(row.group),
              onCreateSubgroup: () => groupSelection(row.group),
              onNestGroup: () => void nestGroupFlow(row.group),
              onPromoteGroup:
                row.depth > 1 ? () => promoteGroup(row.group) : undefined,
              onDragStart: (event) =>
                beginHierarchyDrag({ kind: "group", group: row.group }, event),
              onDragOver: (event) => {
                if (hierarchyDrag?.kind === "group" && hierarchyDrag.group === row.group) return;
                // Item onto a header joins the group; group onto a
                // header reorders before/after by pointer half.
                hierarchyDragOver(
                  event,
                  hierarchyDrag?.kind === "item" ? "into" : hierarchyDragPosition(event),
                );
              },
              onDrop: (event) => {
                event.preventDefault();
                const drag = hierarchyDrag;
                const position = hierarchyDragPosition(event);
                endHierarchyDrag();
                if (!drag) return;
                if (drag.kind === "item") {
                  moveItemInHierarchy(drag.id, { group: row.group }, position);
                } else {
                  moveGroupInHierarchy(drag.group, { group: row.group }, position);
                }
              },
              onDragEnd: () => endHierarchyDrag(),
            },
          ),
        );
      } else {
        blocks.push(
          hierarchyItemRow(row.item, row.grouped, doc.selection.has(row.item.instanceId), hierarchyHandlers, row.depth),
        );
      }
    }
    if (win.bottomSpacer > 0) {
      blocks.push(el("div", { class: "studio-tree-spacer", style: `height:${win.bottomSpacer}px` }));
    }

    const capturedFocus = captureHierarchyFocus();
    const savedScrollTop = hierarchyHost.scrollTop;
    replace(hierarchyHost, el("div", { class: "studio-tree" }, ...blocks));
    // Replacing children can reset scrollTop; restore/apply explicitly.
    hierarchyHost.scrollTop =
      scrollContent !== undefined ? targetContent + HIERARCHY_PADDING : savedScrollTop;
    restoreHierarchyFocus(capturedFocus);
  }

  /**
   * Rebuilds the logical row list from the doc and renders its window.
   * Scroll position and focus are preserved; pass revealId to scroll that
   * item's row into view (viewport picking / single selection).
   */
  function refreshHierarchy(revealId: string | null = null): void {
    // Revealing a single item expands its group (view state) so the
    // row exists; multi-selection never touches collapse or scroll.
    if (revealId !== null) {
      const item = doc.get(revealId);
      if (item?.group) {
        const segments = item.group.split("\u001f");
        for (let i = 1; i <= segments.length; i += 1) {
          collapsedGroups.delete(segments.slice(0, i).join("\u001f"));
        }
      }
    }
    hierarchyList = buildHierarchyList(doc.items, hierarchyFilter, collapsedGroups);
    hierarchyFilterCount.textContent = hierarchyFilterActive(hierarchyFilter)
      ? `${hierarchyList.filteredCount}/${doc.items.length}`
      : "";
    if (doc.items.length === 0 || hierarchyList.rows.length === 0) {
      hierarchyWindowState = { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
      replace(
        hierarchyHost,
        el(
          "div",
          { class: "studio-tree-empty", role: "status" },
          el("div", {
            class: "empty-text",
            text:
              doc.items.length === 0
                ? "Scene kosong. Klik objek di Object Library untuk menambahkan."
                : "Tidak ada objek yang cocok dengan filter hierarchy.",
          }),
        ),
      );
      hierarchyHost.scrollTop = 0;
      return;
    }
    if (revealId !== null) {
      const index = hierarchyList.itemRowIndex.get(revealId);
      if (index !== undefined) {
        const viewport = hierarchyViewportHeight();
        const currentContent = hierarchyHost.scrollTop - HIERARCHY_PADDING;
        renderHierarchyWindow(
          hierarchyScrollTopToReveal(hierarchyList, index, currentContent, viewport),
        );
        return;
      }
    }
    renderHierarchyWindow();
  }

  hierarchyHost.addEventListener(
    "scroll",
    () => {
      if (!hierarchyVirtualized || hierarchyScrollRaf !== 0) return;
      hierarchyScrollRaf = window.requestAnimationFrame(() => {
        hierarchyScrollRaf = 0;
        if (!disposed) renderHierarchyWindow();
      });
    },
    { passive: true },
  );

  const hierarchyResizeObserver =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          const height = hierarchyHost.clientHeight;
          if (Math.abs(height - hierarchyLastClientHeight) < 1) return;
          hierarchyLastClientHeight = height;
          if (!disposed && hierarchyList.rows.length > 0) renderHierarchyWindow();
        })
      : null;
  hierarchyResizeObserver?.observe(hierarchyHost);

  // --------------------------------------------------------------- inspector
  let inspectorCurrentLine: HTMLElement | null = null;

  function roundDisplay(value: number): string {
    const rounded = Math.round(value * 1000) / 1000;
    return String(rounded === 0 ? 0 : rounded);
  }

  /**
   * P9-2: one inspector field edit across the whole selection (single
   * selection is the one-item case). Only the edited field is applied;
   * mixed values in other fields keep each item's own value. Empty or
   * invalid input is no edit at all, so a mixed "—" field left alone
   * never overwrites anything. Locked items never change (they cannot
   * be selected, and the batch builder + TransformCommand skip them
   * again). The whole batch is one TransformCommand = one undo step.
   */
  function commitTransformField(
    key: keyof TransformValues,
    input: HTMLInputElement,
  ): void {
    const selected = doc.selectedItems().filter((item) => !item.locked);
    const value = parseTransformInput(input.value);
    if (selected.length === 0 || value === null) {
      refreshInspector();
      return;
    }
    const relative = relativePosMode && selected.length > 1 &&
      (key === "x" || key === "y" || key === "z");
    const changes = buildBatchTransformChanges(
      selected,
      { [key]: value },
      {
        relativeKeys: relative ? new Set([key]) : undefined,
        uniformScale: prefs.uniformScale,
      },
    );
    if (changes.length === 0) {
      refreshInspector();
      return;
    }
    const label =
      selected.length === 1
        ? `Ubah ${key.toUpperCase()} ${selected[0].instanceName}`
        : `${relative ? "Geser Δ" : "Ubah"} ${key.toUpperCase()} ${changes.length} objek`;
    history.execute(new TransformCommand(doc, changes, label));
  }

  /** P9-2 reset one transform part for the selection, one undo step. */
  function resetTransformPart(part: TransformPart): void {
    const selected = doc.selectedItems().filter((item) => !item.locked);
    const changes = buildResetChanges(selected, part);
    if (changes.length === 0) return;
    const partLabel = part === "pos" ? "posisi" : part === "rot" ? "rotasi" : "skala";
    const label =
      selected.length === 1
        ? `Reset ${partLabel} ${selected[0].instanceName}`
        : `Reset ${partLabel} ${changes.length} objek`;
    history.execute(new TransformCommand(doc, changes, label));
  }

  /**
   * P9-2 keyboard nudge: arrows move X/Y, PageUp/PageDown move Z, by
   * the configured snap translate step (Shift ×10, Alt ×0.1). One
   * command per press; holding the key merges into one undo step via
   * mergeKey while the selection is unchanged.
   */
  function nudgeSelection(event: KeyboardEvent): boolean {
    const key = event.key.toLowerCase();
    if (!isNudgeKey(key)) return false;
    const selected = doc.selectedItems().filter((item) => !item.locked);
    if (selected.length === 0) return false;
    const changes = buildNudgeChanges(selected, key, prefs.snapTranslate, {
      shiftKey: event.shiftKey,
      altKey: event.altKey,
    });
    if (changes.length === 0) return false;
    const mergeKey = `nudge:${selected.map((item) => item.instanceId).join(",")}`;
    history.execute(
      new TransformCommand(
        doc,
        changes,
        selected.length === 1
          ? `Geser ${selected[0].instanceName}`
          : `Geser ${changes.length} objek`,
        mergeKey,
      ),
    );
    return true;
  }

  function updateInspectorValues(): void {
    const selected = doc.selectedItems();
    if (selected.length === 0) return;
    if (selected.length === 1) {
      const item = selected[0];
      for (const field of TRANSFORM_FIELDS) {
        const input = inspectorInputs[field.key];
        if (input && document.activeElement !== input) {
          input.value = roundDisplay(item[field.key]);
        }
      }
      if (inspectorCurrentLine) {
        inspectorCurrentLine.textContent = `${fmtVec([item.x, item.y, item.z])} · rot ${fmtVec([item.rx, item.ry, item.rz])} · scale ${fmtVec([item.sx, item.sy, item.sz])}`;
      }
      return;
    }
    // Multi-select: shared fields show the common value, mixed fields
    // show "—" as placeholder with an empty box (P9-2).
    const common = commonTransformValues(selected);
    for (const field of TRANSFORM_FIELDS) {
      const input = inspectorInputs[field.key];
      if (!input || document.activeElement === input) continue;
      const entry = common[field.key];
      const relativeField =
        relativePosMode && field.group === "pos";
      input.value = relativeField || entry.mixed || entry.value === null
        ? ""
        : roundDisplay(entry.value);
      input.placeholder = relativeField ? "Δ" : entry.mixed ? "—" : "";
      input.classList.toggle("studio-num--mixed", entry.mixed && !relativeField);
    }
  }

  // ------------------------------------------ material editor (P7-2/P7-3)
  /** Validates then records a material edit as one undoable command. */
  function commitMaterials(item: SceneItem, next: MaterialSlot[], label: string): void {
    if (lockedToast(item, "mengubah material")) {
      refreshInspector();
      return;
    }
    const errors = validateMaterials(next);
    if (errors.length > 0) {
      toast(`Material tidak valid: ${errors[0]}`, "error");
      refreshInspector();
      return;
    }
    if (materialsEqual(item.materials, next)) {
      refreshInspector();
      return;
    }
    history.execute(
      new MaterialCommand(doc, [{ id: item.instanceId, before: item.materials, after: next }], label),
    );
  }

  function addMaterialSlot(item: SceneItem, kind: "texture" | "text" = "texture"): void {
    const slot = nextFreeMaterialSlot(item.materials);
    if (slot === null) {
      toast("Semua 16 slot material (0-15) sudah terpakai", "info");
      return;
    }
    // Defaults are valid immediately: color-only texture slot (modelId
    // -1), or a text slot with the documented SetObjectMaterialText
    // defaults. The mapper then edits the fields.
    const fresh: MaterialSlot =
      kind === "text"
        ? defaultTextSlot(slot)
        : { slot, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0 };
    commitMaterials(
      item,
      [...item.materials, fresh],
      `Tambah slot material ${kind === "text" ? "teks " : ""}${slot} ${item.instanceName}`,
    );
  }

  function patchMaterialSlot(
    item: SceneItem,
    slot: number,
    patch: Partial<MaterialSlot>,
    label: string,
  ): void {
    commitMaterials(
      item,
      item.materials.map((m) => (m.slot === slot ? { ...m, ...patch } : m)),
      label,
    );
  }

  /**
   * Catalog picker for one slot: search the app catalogue for a texture
   * source model (fills modelId + txdName from the IDE definition), then
   * list that TXD's textures via textureBrowser. Manual inputs above stay
   * available when the catalogue has no match (validated on commit).
   */
  function materialCatalogPanel(item: SceneItem, slot: MaterialSlot): HTMLElement {
    const host = el("div", { class: "studio-material-catalog" });
    const resultsHost = el("div", { class: "studio-material-catalog-results" });
    const searchInput = el("input", {
      class: "input input--compact",
      type: "search",
      placeholder: "Cari model sumber tekstur (nama / Model ID)…",
      "aria-label": `Cari model sumber slot ${slot.slot}`,
    });
    const runSearch = async (): Promise<void> => {
      const query = searchInput.value.trim();
      if (!query) return;
      replace(resultsHost, el("div", { class: "inspector-empty", text: "Mencari katalog…" }));
      try {
        const page = await searchLibrary(query, 0, 25);
        const candidates = page.items.filter((m) => m.modelId !== null && m.txdName);
        if (candidates.length === 0) {
          replace(
            resultsHost,
            el("div", {
              class: "inspector-empty",
              text: "Tidak ada model ber-TXD di katalog untuk pencarian ini — isi manual di atas.",
            }),
          );
          return;
        }
        const modelSelect = el(
          "select",
          { class: "select select--compact", "aria-label": "Pilih model sumber dari katalog" },
          el("option", { value: "", text: "— pilih model sumber —" }),
          ...candidates.map((m, i) =>
            el("option", {
              value: String(i),
              text: `#${m.modelId} ${m.modelName ?? m.entryName} → ${m.txdName}.txd`,
            }),
          ),
        );
        const textureHost = el("div", {});
        modelSelect.addEventListener("change", () => {
          const chosen = candidates[Number(modelSelect.value)];
          if (!chosen || chosen.modelId === null || !chosen.txdName) return;
          const chosenModelId = chosen.modelId;
          const chosenTxdName = chosen.txdName;
          void (async () => {
            replace(textureHost, el("div", { class: "inspector-empty", text: "Memuat tekstur TXD…" }));
            try {
              const textures = await textureBrowser(
                `${chosenTxdName.toLowerCase()}.txd`,
                "",
                200,
                0,
              );
              if (textures.items.length === 0) {
                replace(
                  textureHost,
                  el("div", {
                    class: "inspector-empty",
                    text: `TXD ${chosenTxdName}.txd tidak memuat raster terbaca — isi nama tekstur manual.`,
                  }),
                );
                return;
              }
              const textureSelect = el(
                "select",
                { class: "select select--compact", "aria-label": "Pilih tekstur dari TXD" },
                el("option", { value: "", text: "— pilih tekstur —" }),
                ...textures.items.map((t) =>
                  el("option", { value: t.name, text: `${t.name} (${t.width}×${t.height})` }),
                ),
              );
              textureSelect.addEventListener("change", () => {
                if (!textureSelect.value) return;
                patchMaterialSlot(
                  item,
                  slot.slot,
                  {
                    modelId: chosenModelId,
                    txdName: chosenTxdName,
                    textureName: textureSelect.value,
                  },
                  `Material slot ${slot.slot} ${item.instanceName} dari katalog`,
                );
              });
              replace(
                textureHost,
                el(
                  "label",
                  { class: "studio-field studio-field--wide" },
                  el("span", { text: `Tekstur di ${chosenTxdName}.txd (${textures.total})` }),
                  textureSelect,
                ),
              );
            } catch (error) {
              replace(
                textureHost,
                el("div", {
                  class: "inspector-empty",
                  text: `Gagal memuat TXD: ${error instanceof Error ? error.message : String(error)}`,
                }),
              );
            }
          })();
        });
        replace(
          resultsHost,
          el(
            "label",
            { class: "studio-field studio-field--wide" },
            el("span", { text: `Model sumber (${candidates.length})` }),
            modelSelect,
          ),
          textureHost,
        );
      } catch (error) {
        replace(
          resultsHost,
          el("div", {
            class: "inspector-empty",
            text: `Katalog tidak tersedia: ${error instanceof Error ? error.message : String(error)} — isi manual di atas.`,
          }),
        );
      }
    };
    searchInput.addEventListener("keydown", (event: KeyboardEvent) => {
      if (event.key === "Enter") void runSearch();
    });
    replace(
      host,
      el(
        "div",
        { class: "studio-material-catalog-row" },
        searchInput,
        el("button", {
          class: "btn btn--ghost btn--compact",
          type: "button",
          text: "Cari",
          onclick: () => void runSearch(),
        }),
      ),
      resultsHost,
    );
    return host;
  }

  function materialSlotEditor(item: SceneItem, slot: MaterialSlot): HTMLElement {
    const catalogHost = el("div", {});
    let catalogOpen = false;
    const text = isTextSlot(slot);
    const numField = (
      label: string,
      value: number,
      apply: (v: number) => Partial<MaterialSlot>,
      opts: { min?: string; max?: string } = {},
    ): HTMLElement => {
      const input = el("input", {
        class: "input input--compact studio-num",
        type: "number",
        step: "1",
        min: opts.min,
        max: opts.max,
        value: String(value),
        "aria-label": `${label} slot ${slot.slot}`,
        onchange: () => {
          const raw = Number(input.value);
          if (!Number.isInteger(raw)) {
            toast(`${label} harus bilangan bulat`, "error");
            refreshInspector();
            return;
          }
          patchMaterialSlot(item, slot.slot, apply(raw), `Ubah material slot ${slot.slot} ${item.instanceName}`);
        },
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === "Enter") input.blur();
        },
      });
      return el("label", { class: "studio-field" }, el("span", { text: label }), input);
    };
    const textField = (
      label: string,
      value: string,
      apply: (v: string) => Partial<MaterialSlot>,
      placeholder: string,
    ): HTMLElement => {
      const input = el("input", {
        class: "input input--compact",
        type: "text",
        value,
        placeholder,
        "aria-label": `${label} slot ${slot.slot}`,
        onchange: () =>
          patchMaterialSlot(
            item,
            slot.slot,
            apply(input.value.trim()),
            `Ubah material slot ${slot.slot} ${item.instanceName}`,
          ),
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === "Enter") input.blur();
        },
      });
      return el("label", { class: "studio-field" }, el("span", { text: label }), input);
    };
    /** ARGB text input + RGB picker (alpha preserved) for one color field. */
    const colorRow = (
      label: string,
      value: number,
      apply: (v: number) => Partial<MaterialSlot>,
      extra?: HTMLElement,
    ): HTMLElement => {
      const colorText = el("input", {
        class: "input input--compact studio-num",
        type: "text",
        value: colorARGBText(value),
        placeholder: "0xAARRGGBB",
        "aria-label": `${label} slot ${slot.slot}`,
        onchange: () => {
          const parsed = parseColorARGB(colorText.value);
          if (parsed === null) {
            toast("Warna harus ARGB: 0xAARRGGBB, #RRGGBB, atau 0", "error");
            refreshInspector();
            return;
          }
          patchMaterialSlot(item, slot.slot, apply(parsed), `${label} slot ${slot.slot} ${item.instanceName}`);
        },
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === "Enter") colorText.blur();
        },
      });
      const rgbHex = `#${(value & 0xffffff).toString(16).padStart(6, "0")}`;
      const colorPick = el("input", {
        class: "studio-color-pick",
        type: "color",
        value: rgbHex,
        title: "Pilih warna RGB (alpha ARGB dipertahankan)",
        "aria-label": `Pilih ${label} slot ${slot.slot}`,
        onchange: () => {
          const rgb = Number.parseInt(colorPick.value.slice(1), 16);
          const alpha = value === 0 ? 0xff000000 : value & 0xff000000;
          patchMaterialSlot(
            item,
            slot.slot,
            apply((alpha | rgb) >>> 0),
            `${label} slot ${slot.slot} ${item.instanceName}`,
          );
        },
      });
      return el(
        "div",
        { class: "studio-material-color-row" },
        el("label", { class: "studio-field" }, el("span", { text: label }), colorText),
        colorPick,
        extra ?? null,
      );
    };

    const kindSelect = el(
      "select",
      {
        class: "select select--compact",
        "aria-label": `Jenis slot ${slot.slot}`,
        onchange: () => {
          const kind = kindSelect.value === "text" ? "text" : "texture";
          if ((kind === "text") === text) return;
          // Switching kind replaces the slot with that kind's valid
          // default (one undoable command; undo restores the old slot).
          const fresh: MaterialSlot =
            kind === "text"
              ? defaultTextSlot(slot.slot)
              : { slot: slot.slot, kind: "texture", modelId: -1, txdName: "", textureName: "", colorARGB: 0 };
          commitMaterials(
            item,
            item.materials.map((m) => (m.slot === slot.slot ? fresh : m)),
            `Ubah jenis slot ${slot.slot} ${item.instanceName} menjadi ${kind === "text" ? "teks" : "tekstur"}`,
          );
        },
      },
      el("option", { value: "texture", text: "Tekstur + warna", selected: !text ? true : undefined }),
      el("option", { value: "text", text: "Teks", selected: text ? true : undefined }),
    );

    const head = el(
      "div",
      { class: "studio-material-slot-head" },
      el("strong", { text: `Slot ${slot.slot}` }),
      el("span", {
        class: "studio-material-slot-kind",
        text: text
          ? `teks "${(slot.text ?? "").replace(/\s+/g, " ").slice(0, 32)}"`
          : slot.modelId === -1
            ? "warna saja"
            : slot.modelId === 0
              ? "alpha (transparan)"
              : `tekstur dari model #${slot.modelId}`,
      }),
      kindSelect,
      el("button", {
        class: "btn btn--danger btn--compact",
        type: "button",
        text: "Hapus slot",
        onclick: () =>
          commitMaterials(
            item,
            item.materials.filter((m) => m.slot !== slot.slot),
            `Hapus slot material ${slot.slot} ${item.instanceName}`,
          ),
      }),
    );

    if (!text) {
      return el(
        "div",
        { class: "studio-material-slot" },
        head,
        el(
          "div",
          { class: "studio-grid-2" },
          numField("Slot 0-15", slot.slot, (v) => ({ slot: v }), { min: "0", max: "15" }),
          numField("Model sumber (-1/0/id)", slot.modelId, (v) => ({ modelId: v }), { min: "-1" }),
          textField("TXD name", slot.txdName, (v) => ({ txdName: v }), "mis. mattextures"),
          textField("Texture name", slot.textureName, (v) => ({ textureName: v }), "mis. wallbrick"),
        ),
        colorRow("Warna ARGB (0 = lama)", slot.colorARGB, (v) => ({ colorARGB: v }),
          el("button", {
            class: "btn btn--ghost btn--compact",
            type: "button",
            text: "Katalog TXD…",
            onclick: () => {
              catalogOpen = !catalogOpen;
              replace(catalogHost, ...(catalogOpen ? [materialCatalogPanel(item, slot)] : []));
            },
          }),
        ),
        catalogHost,
      );
    }

    // Text slot editor (P7-3). No maxlength on the textarea: over-limit
    // text is rejected with a recorded reason, never truncated silently.
    const slotText = slot.text ?? "";
    const counter = el("span", {
      class: "studio-material-text-count",
      text: `${[...slotText].length} karakter / ${utf8ByteLength(slotText)} byte (maks ${MATERIAL_TEXT_MAX})`,
    });
    const area = el("textarea", {
      class: "input studio-material-text",
      rows: "3",
      value: slotText,
      placeholder: "Teks material (maks 2048)",
      "aria-label": `Teks slot ${slot.slot}`,
      oninput: () => {
        counter.textContent =
          `${[...area.value].length} karakter / ${utf8ByteLength(area.value)} byte (maks ${MATERIAL_TEXT_MAX})`;
      },
      onchange: () =>
        patchMaterialSlot(
          item,
          slot.slot,
          { text: area.value },
          `Teks slot ${slot.slot} ${item.instanceName}`,
        ),
    });
    const sizeSelect = el(
      "select",
      {
        class: "select select--compact",
        "aria-label": `Ukuran material slot ${slot.slot}`,
        onchange: () =>
          patchMaterialSlot(
            item,
            slot.slot,
            { materialSize: Number(sizeSelect.value) },
            `Ukuran teks slot ${slot.slot} ${item.instanceName}`,
          ),
      },
      ...MATERIAL_SIZES.map((size) =>
        el("option", {
          value: String(size.value),
          text: `${size.label} (${size.name.replace("OBJECT_MATERIAL_SIZE_", "")})`,
          selected: size.value === slot.materialSize ? true : undefined,
        }),
      ),
    );
    const alignSelect = el(
      "select",
      {
        class: "select select--compact",
        "aria-label": `Alignment teks slot ${slot.slot}`,
        onchange: () =>
          patchMaterialSlot(
            item,
            slot.slot,
            { textAlignment: Number(alignSelect.value) },
            `Alignment teks slot ${slot.slot} ${item.instanceName}`,
          ),
      },
      el("option", { value: "0", text: "Kiri (0)", selected: slot.textAlignment === 0 ? true : undefined }),
      el("option", { value: "1", text: "Tengah (1)", selected: slot.textAlignment === 1 ? true : undefined }),
      el("option", { value: "2", text: "Kanan (2)", selected: slot.textAlignment === 2 ? true : undefined }),
    );
    const boldBox = el("input", {
      type: "checkbox",
      checked: slot.bold === true,
      "aria-label": `Bold slot ${slot.slot}`,
      onchange: () =>
        patchMaterialSlot(
          item,
          slot.slot,
          { bold: boldBox.checked },
          `Bold teks slot ${slot.slot} ${item.instanceName}`,
        ),
    });
    return el(
      "div",
      { class: "studio-material-slot" },
      head,
      el(
        "label",
        { class: "studio-field studio-field--wide" },
        el("span", { text: "Teks" }),
        area,
        counter,
      ),
      el(
        "div",
        { class: "studio-grid-2" },
        numField("Slot 0-15", slot.slot, (v) => ({ slot: v }), { min: "0", max: "15" }),
        el("label", { class: "studio-field" }, el("span", { text: "Ukuran material" }), sizeSelect),
        textField("Font", slot.fontFace ?? "Arial", (v) => ({ fontFace: v }), "mis. Arial"),
        numField("Font size 0-255", slot.fontSize ?? 24, (v) => ({ fontSize: v }), { min: "0", max: "255" }),
        el("label", { class: "studio-field" }, el("span", { text: "Alignment" }), alignSelect),
        el("label", { class: "studio-field studio-material-bold" }, boldBox, el("span", { text: "Bold" })),
      ),
      colorRow("Warna font ARGB", slot.fontColorARGB ?? 0xffffffff, (v) => ({ fontColorARGB: v })),
      colorRow("Warna latar ARGB (0 = transparan)", slot.backColorARGB ?? 0, (v) => ({ backColorARGB: v })),
    );
  }

  /**
   * P7-4 preview status per slot: mapping basis (provenance DFF /
   * asumsi flatten multi-geometry / GLB tanpa provenance / tidak
   * terpetakan) and what the viewport actually shows, including the
   * honest fallbacks (tekstur tidak di indeks, teks aproksimasi).
   */
  function materialPreviewStatusBlock(item: SceneItem): HTMLElement {
    if (item.materials.length === 0) {
      return el("div", {
        class: "inspector-empty studio-material-preview-status",
        text: "Preview: tanpa material — tampilan asli model.",
      });
    }
    const status = studio?.materialPreviewStatus(item.instanceId) ?? null;
    if (!status) {
      return el("div", {
        class: "inspector-empty studio-material-preview-status",
        text: "Preview: menunggu viewport/template…",
      });
    }
    const basisText =
      status.mappingBasis === "dff-single-geometry"
        ? `pemetaan slot dari provenance DFF (${status.materialCount} material, 1 geometry)`
        : status.mappingBasis === "dff-flattened-multi-geometry"
          ? `pemetaan slot asumsi flatten ${status.geometryCount} geometry ` +
            `(${status.materialCount} material) — belum terbukti di game`
          : status.mappingBasis === "unprovenanced-order"
            ? "GLB tanpa provenance DFF — pemetaan urutan material, belum terbukti"
            : "template belum termuat";
    return el(
      "div",
      { class: "studio-material-preview-status" },
      el("div", { class: "inspector-empty", text: `Preview viewport: ${basisText}.` }),
      ...status.slots.map((slot) =>
        el("div", {
          class: "inspector-empty",
          text: `${slot.applied ? "✓" : "—"} ${slot.status} (${slot.note})`,
        }),
      ),
    );
  }

  function materialSection(item: SceneItem): HTMLElement {
    return el(
      "section",
      { class: "inspector-block", "data-prop-tab": "material" },
      el("h3", { class: "inspector-title", text: `Material tekstur/warna + teks (${item.materials.length}/16)` }),
      el("div", {
        class: "inspector-empty",
        text:
          "Slot 0-15 unik per objek, jenis tekstur+warna atau teks. Model sumber 0 = alpha, " +
          "-1 = warna saja. Diekspor sebagai Set…Material / Set…MaterialText per target; " +
          "teks maks 2048, font size maks 255 (lebih ditolak, tidak dipotong). " +
          "Preview slot tampil langsung di viewport (P7-4); status pemetaan per slot di bawah.",
      }),
      ...cloneMaterials(item.materials).map((slot) => materialSlotEditor(item, slot)),
      materialPreviewStatusBlock(item),
      el(
        "div",
        { class: "studio-btn-row" },
        el("button", {
          class: "btn btn--compact",
          type: "button",
          text: "+ Tambah slot tekstur",
          disabled: item.materials.length >= 16,
          onclick: () => addMaterialSlot(item, "texture"),
        }),
        el("button", {
          class: "btn btn--compact",
          type: "button",
          text: "+ Tambah slot teks",
          disabled: item.materials.length >= 16,
          onclick: () => addMaterialSlot(item, "text"),
        }),
      ),
    );
  }

  /** Multi-select: copy the first selected object's slots to all selected. */
  function applyMaterialsToSelection(): void {
    const selected = doc.selectedItems();
    if (selected.length < 2) return;
    const source = selected[0];
    const changes = selected
      .slice(1)
      .filter((item) => !item.locked && !materialsEqual(item.materials, source.materials))
      .map((item) => ({
        id: item.instanceId,
        before: item.materials,
        after: cloneMaterials(source.materials),
      }));
    if (changes.length === 0) {
      toast("Semua objek terpilih sudah punya material yang sama", "info");
      return;
    }
    history.execute(
      new MaterialCommand(
        doc,
        changes,
        `Terapkan material ${source.instanceName} ke ${changes.length} objek`,
      ),
    );
    toast(`Material ${source.instanceName} diterapkan ke ${changes.length} objek`, "ok");
  }

  /**
   * P9-2 transform inspector section, shared by single and multi
   * selection. Multi: common values show, mixed fields show "—" with
   * an empty box; editing one field applies only that field to every
   * selected (unlocked) object as one undo step. Relative Δ mode
   * (multi only) adds the typed delta to each item's own position.
   * Uniform-scale lock scales the other axes proportionally.
   */
  function buildTransformSection(selected: SceneItem[]): HTMLElement {
    const multi = selected.length > 1;
    const common = commonTransformValues(selected);
    const inputs: Partial<Record<keyof TransformValues, HTMLInputElement>> = {};
    const fieldRows = TRANSFORM_FIELDS.map((field) => {
      const entry = common[field.key];
      const relativeField = multi && relativePosMode && field.group === "pos";
      const mixed = multi && entry.mixed;
      const input = el("input", {
        class: `input input--compact studio-num${mixed && !relativeField ? " studio-num--mixed" : ""}`,
        type: "number",
        step: field.group === "rot" ? "1" : "0.01",
        value:
          relativeField || entry.value === null ? "" : roundDisplay(entry.value),
        placeholder: relativeField ? "Δ" : mixed ? "—" : "",
        "aria-label": multi
          ? `${field.label} ${selected.length} objek${mixed ? " (nilai campuran)" : ""}`
          : `${field.label} ${selected[0].instanceName}`,
        "data-transform-field": field.key,
        title: mixed
          ? "Nilai campuran — ketik nilai untuk menerapkan ke semua, kosongkan untuk membiarkan"
          : relativeField
            ? "Delta relatif: ditambahkan ke posisi masing-masing objek"
            : "",
        onchange: () => commitTransformField(field.key, input),
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === "Enter") input.blur();
        },
      });
      inputs[field.key] = input;
      return el("label", { class: "studio-field" }, el("span", { text: field.label }), input);
    });
    inspectorInputs = inputs;

    const toggleRow = el(
      "div",
      { class: "studio-btn-row" },
      multi
        ? segButton(
            relativePosMode ? "Δ Relatif: On" : "Δ Relatif: Off",
            relativePosMode,
            "Mode relatif posisi: nilai X/Y/Z ditambahkan sebagai delta ke tiap objek",
            () => {
              relativePosMode = !relativePosMode;
              refreshInspector();
            },
          )
        : null,
      segButton(
        prefs.uniformScale ? "Uniform scale: On" : "Uniform scale: Off",
        prefs.uniformScale,
        "Kunci proporsi skala: mengubah satu sumbu skala mengubah sumbu lain secara proporsional",
        () => {
          prefs.uniformScale = !prefs.uniformScale;
          savePrefs(prefs);
          refreshInspector();
        },
      ),
    );

    return el(
      "section",
      { class: "inspector-block", "data-prop-tab": "transform" },
      el("h3", {
        class: "inspector-title",
        text: multi
          ? `Transform bersama (${selected.length} objek)`
          : "Transform (GTA / SA-MP)",
      }),
      el("div", { class: "studio-grid-3" }, ...fieldRows),
      toggleRow,
      el(
        "div",
        { class: "studio-btn-row" },
        el("button", {
          class: "btn btn--ghost btn--compact",
          type: "button",
          text: "Reset posisi",
          title: "Posisi ke 0, 0, 0 (satu undo)",
          onclick: () => resetTransformPart("pos"),
        }),
        el("button", {
          class: "btn btn--ghost btn--compact",
          type: "button",
          text: "Reset rotasi",
          title: "Rotasi ke 0, 0, 0 (satu undo)",
          onclick: () => resetTransformPart("rot"),
        }),
        el("button", {
          class: "btn btn--ghost btn--compact",
          type: "button",
          text: "Reset skala",
          title: "Skala ke 1, 1, 1 (satu undo)",
          onclick: () => resetTransformPart("scale"),
        }),
      ),
      el("div", {
        class: "inspector-empty",
        text:
          (multi
            ? "Field “—” = nilai campuran; hanya field yang diubah yang diterapkan ke semua. "
            : "") +
          "Rotasi derajat urutan ZXY (SA-MP). Skala hanya preview — tidak diekspor ke Pawn. " +
          "Nudge: panah = X/Y, PageUp/PageDown = Z, langkah snap (Shift ×10, Alt ×0,1).",
      }),
    );
  }

  // B1 Scene/Export property tabs: existing scene/export commands and
  // real counts only (no fabricated statistics).
  function sceneExportSections(): HTMLElement[] {
    const sceneSection = el(
      "section",
      { class: "inspector-block", "data-prop-tab": "scene" },
      el("h3", { class: "inspector-title", text: "Scene" }),
      el("div", { class: "inspector-empty",
        text: `${sceneMeta?.name ?? sceneName} · ${doc.items.length} objek · ` +
          `${doc.items.filter((i) => i.locked).length} terkunci · ` +
          `RemoveBuilding ${removeBuildings.length} · bookmark ${bookmarks.length}` }),
      el("div", { class: "studio-btn-row" },
        el("button", { class: "btn btn--compact", type: "button", text: "Scenes…", onclick: openSceneManager }),
        el("button", { class: "btn btn--compact", type: "button", text: "Cek Scene…", onclick: openSceneCheckDialog }),
        el("button", { class: "btn btn--compact", type: "button", text: "Template…", onclick: () => void openTemplatesDialog() }),
        el("button", { class: "btn btn--compact", type: "button",
          text: `RemoveBuilding (${removeBuildings.length})`,
          onclick: () => openRemoveBuildingsDialog() }),
      ),
    );
    const exportSection = el(
      "section",
      { class: "inspector-block", "data-prop-tab": "export" },
      el("h3", { class: "inspector-title", text: "Export" }),
      el("div", { class: "inspector-empty",
        text: exportPreset
          ? `Preset: target ${exportPreset.target}, scope ${exportPreset.scope}, presisi ${exportPreset.precision}. Riwayat ekspor scene ini: ${exportHistory.length}.`
          : `Belum ada preset scene. Riwayat ekspor scene ini: ${exportHistory.length}.` }),
      el("div", { class: "studio-btn-row" },
        el("button", { class: "btn btn--accent btn--compact", type: "button", text: "Export Pawn…",
          onclick: () => void openExportDialog() }),
        el("button", { class: "btn btn--compact", type: "button", text: "Import Pawn…", onclick: openImportDialog }),
      ),
    );
    return [sceneSection, exportSection];
  }

  function refreshInspector(): void {
    inspectorInputs = {};
    inspectorCurrentLine = null;
    const selected = doc.selectedItems();

    if (selected.length <= 1) relativePosMode = false;
    if (selected.length === 0) {
      replace(
        inspectorHost,
        el(
          "section",
          { class: "inspector-block", "data-prop-tab": "object" },
          el("h3", { class: "inspector-title", text: "Selected Object Inspector" }),
          el("div", {
            class: "inspector-empty",
            text: "Belum ada objek terpilih. Klik objek di viewport atau hierarchy.",
          }),
        ),
        ...sceneExportSections(),
      );
      applyPropTab();
      return;
    }

    if (selected.length > 1) {
      const names = selected.slice(0, 6).map((item) => item.instanceName).join(", ");
      const materialSummary = selected
        .map((item) => `${item.instanceName}: ${item.materials.length} slot`)
        .join(" · ");
      replace(
        inspectorHost,
        el(
          "section",
          { class: "inspector-block", "data-prop-tab": "object" },
          el("h3", { class: "inspector-title", text: `Multi-selection (${selected.length})` }),
          el("div", { class: "inspector-empty", text: names + (selected.length > 6 ? ", …" : "") }),
          el("div", { class: "inspector-empty", text: `Material — ${materialSummary}` }),
          el(
            "div",
            { class: "studio-btn-row" },
            el("button", {
              class: "btn btn--compact",
              type: "button",
              text: `Terapkan material ${selected[0].instanceName} ke semua`,
              title: "Salin slot material objek terpilih pertama ke semua objek terpilih (satu undo)",
              onclick: applyMaterialsToSelection,
            }),
            el("button", { class: "btn btn--compact", type: "button", text: "🔒 Kunci semua", title: "Kunci semua objek terpilih (tidak bisa dipilih/diubah/dihapus sampai dibuka)", onclick: lockSelection }),
            el("button", { class: "btn btn--compact", type: "button", text: "Group", onclick: groupSelection }),
            el("button", { class: "btn btn--compact", type: "button", text: "Ungroup", onclick: ungroupSelection }),
            el("button", { class: "btn btn--compact", type: "button", text: "Duplicate", onclick: duplicateSelection }),
            el("button", { class: "btn btn--compact", type: "button", text: "Ganti model…", title: "Ganti model semua objek terpilih, transform dipertahankan", onclick: openReplaceModelDialog }),
            el("button", { class: "btn btn--danger btn--compact", type: "button", text: "Hapus", onclick: deleteSelection }),
          ),
        ),
        buildTransformSection(selected),
        ...sceneExportSections(),
      );
      applyPropTab();
      return;
    }

    const item = selected[0];
    const headerSection = el(
      "section",
      { class: "inspector-block studio-inspector-head", "data-prop-tab": "object" },
      el("h3", { class: "inspector-title", text: "Selected Object" }),
      el(
        "label",
        { class: "studio-field studio-field--wide" },
        el("span", { text: "Nama" }),
        el("input", {
          class: "input input--compact",
          type: "text",
          value: item.instanceName,
          "aria-label": "Nama instance",
          onchange: (event: Event) => {
            const input = event.target as HTMLInputElement;
            if (item.locked) {
              input.value = item.instanceName;
              return;
            }
            const next = input.value.trim();
            if (!next) {
              input.value = item.instanceName;
              return;
            }
            if (next !== item.instanceName) {
              history.execute(new RenameCommand(doc, item.instanceId, item.instanceName, next));
            }
          },
        }),
      ),
      el(
        "div",
        { class: "studio-btn-row" },
        el("button", { class: "btn btn--ghost btn--compact", type: "button", text: "🔒 Kunci", title: "Kunci objek (tidak bisa dipilih/diubah/dihapus sampai dibuka dari hierarchy)", onclick: () => toggleLock(item.instanceId) }),
        el("button", { class: "btn btn--ghost btn--compact", type: "button", text: "Duplicate", onclick: duplicateSelection }),
        el("button", { class: "btn btn--ghost btn--compact", type: "button", text: "Group", onclick: groupSelection }),
        el("button", { class: "btn btn--ghost btn--compact", type: "button", text: "Ganti model…", title: "Ganti model, transform dipertahankan; slot material tidak valid dilaporkan", onclick: openReplaceModelDialog }),
        el("button", { class: "btn btn--danger btn--compact", type: "button", text: "Hapus", onclick: deleteSelection }),
      ),
    );

    const transformSection = buildTransformSection(selected);

    // Model information: DB metadata first, GLB template stats as fallback.
    const details = detailCache.get(item.entryName);
    const stats = studio?.templateStats(item.entryName) ?? null;
    const unknown = (value: unknown): string =>
      value === null || value === undefined || value === "" ? "Unknown" : String(value);
    const countText = (db: number | null | undefined, fallback: number | null | undefined): string =>
      typeof db === "number"
        ? formatNumber(db)
        : typeof fallback === "number"
          ? formatNumber(fallback)
          : "Unknown";

    const kv = (label: string, value: string): HTMLElement =>
      el("div", { class: "inspector-row" }, el("dt", { text: label }), el("dd", { text: value }));

    const currentLine = el("dd", {
      text: `${fmtVec([item.x, item.y, item.z])} · rot ${fmtVec([item.rx, item.ry, item.rz])} · scale ${fmtVec([item.sx, item.sy, item.sz])}`,
    });
    inspectorCurrentLine = currentLine;

    const modelSection = el(
      "section",
      { class: "inspector-block", "data-prop-tab": "object" },
      el("h3", { class: "inspector-title", text: "Model Information" }),
      el(
        "dl",
        { class: "studio-kv" },
        kv("Model ID", item.modelId !== null ? `#${item.modelId}` : "Unknown"),
        kv("Model name", item.modelName || unknown(details?.modelName)),
        kv("DFF file", item.entryName),
        kv("TXD file", unknown(details?.txdName)),
        kv("Vertices", countText(details?.vertexCount, stats?.vertices)),
        kv("Triangles", countText(details?.triangleCount, stats?.triangles)),
        kv("Materials", countText(details?.materialCount, stats?.materials)),
        kv("Textures", countText(details?.textureCount, stats?.textures)),
        kv("Dimensions", details?.dimensions ? fmtVec(details.dimensions) : "Unknown"),
        kv("Group", item.group ? groupDisplayPath(item.group) : "—"),
        kv("Visible", item.visible ? "ya" : "tidak"),
        kv("Locked", item.locked ? "ya 🔒" : "tidak"),
        kv("Original transform", "0.00, 0.00, 0.00 · rot 0.00, 0.00, 0.00 (asset frame, Z-up)"),
        el("div", { class: "inspector-row" }, el("dt", { text: "Current transform" }), currentLine),
      ),
    );

    if (!details) {
      void ensureDetails(item.entryName).then(() => {
        if (doc.selection.size === 1 && doc.selection.has(item.instanceId)) {
          refreshInspector();
        }
      });
    }

    replace(inspectorHost, headerSection, transformSection, materialSection(item), modelSection, ...sceneExportSections());
    applyPropTab();
  }

  // -------------------------------------------------------------- persistence
  function applySceneDetail(detail: SceneDetail): void {
    void cancelPlacement();
    doc.replaceAll(detail.objects.map(itemFromRow));
    collapsedGroups.clear();
    doc.selection.clear();
    history.clear();
    bookmarks = (detail.bookmarks ?? []).map((b) => ({ ...b }));
    selectedBookmarkName = bookmarks[0]?.name ?? "";
    removeBuildings = (detail.removeBuildings ?? []).map((e) => ({ ...e }));
    exportPreset = detail.exportPreset ? sanitizeExportPreset(detail.exportPreset) : null;
    exportHistory = (detail.exportHistory ?? []).map((e) => ({ ...e }));
    resetAutosaveBookkeeping();
    sceneMeta = {
      id: detail.id,
      name: detail.name,
      description: detail.description,
      objectCount: detail.objectCount,
      createdAt: detail.createdAt,
      updatedAt: detail.updatedAt,
    };
    sceneName = detail.name;
    dirty = false;
    lastExportPath = null;
    rememberSceneId(detail.id);
    syncVisuals();
    ensureStudio().frameSelection();
    refreshAll();
  }

  async function saveScene(): Promise<boolean> {
    ensureStudio();
    if (!sceneMeta) return saveSceneAs();
    try {
      const summary = await sceneSave(sceneMeta.id, doc.toRows());
      sceneMeta = summary;
      sceneName = summary.name;
      dirty = false;
      resetAutosaveBookkeeping();
      rememberSceneId(summary.id);
      await persistBookmarks();
      if (!(await persistRemoveBuildings())) dirty = true;
      refreshAll();
      toast(`Scene "${summary.name}" tersimpan (${summary.objectCount} objek)`, "ok");
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
      return false;
    }
  }

  async function saveSceneAs(): Promise<boolean> {
    const suggested = sceneMeta ? `${sceneMeta.name} copy` : sceneName;
    const name = await promptText({
      title: "Save Scene As",
      label: "Nama scene",
      value: suggested,
      confirmLabel: "Simpan",
      validate: (value) => (value.trim() ? null : "Nama tidak boleh kosong"),
    });
    if (name === null) return false;
    try {
      const created = await sceneCreate(name.trim(), "");
      const saved = await sceneSave(created.id, doc.toRows());
      sceneMeta = saved;
      sceneName = saved.name;
      dirty = false;
      resetAutosaveBookkeeping();
      rememberSceneId(saved.id);
      await persistBookmarks();
      if (!(await persistRemoveBuildings())) dirty = true;
      if (exportPreset) {
        await sceneExportPresetSave(saved.id, exportPreset).catch(() => null);
      }
      // The never-saved draft is now superseded by this manual save.
      await sceneDraftClear(draftKeyForScene(null)).catch(() => 0);
      refreshAll();
      toast(`Tersimpan sebagai "${saved.name}"`, "ok");
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
      return false;
    }
  }

  async function newSceneFlow(): Promise<void> {
    if (dirty) {
      const ok = await confirmAction({
        title: "Scene baru",
        message: "Ada perubahan yang belum disimpan. Buang perubahan dan buat scene baru?",
        confirmLabel: "Buang & Baru",
        danger: true,
      });
      if (!ok) return;
    }
    if (dirty) {
      // Explicit discard: the autosave draft of the abandoned work
      // goes with it, so it is not offered again at next launch.
      await sceneDraftClear(draftKeyForScene(sceneMeta?.id ?? null)).catch(() => 0);
    }
    void cancelPlacement();
    doc.replaceAll([]);
    collapsedGroups.clear();
    doc.selection.clear();
    history.clear();
    bookmarks = [];
    selectedBookmarkName = "";
    removeBuildings = [];
    exportPreset = null;
    exportHistory = [];
    resetAutosaveBookkeeping();
    sceneMeta = null;
    sceneName = "Untitled Scene";
    dirty = false;
    lastExportPath = null;
    spawnCounter = 0;
    rememberSceneId(null);
    syncVisuals();
    ensureStudio().frameSelection();
    refreshAll();
    toast("Scene baru dibuat", "info");
  }

  async function loadSceneById(id: number): Promise<boolean> {
    try {
      if (dirty && sceneMeta?.id !== id) {
        await sceneDraftClear(draftKeyForScene(sceneMeta?.id ?? null)).catch(() => 0);
      }
      const detail = await sceneLoad(id);
      applySceneDetail(detail);
      toast(`Scene "${detail.name}" dibuka`, "ok");
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
      return false;
    }
  }

  async function bootstrapScene(): Promise<void> {
    const remembered = lastSceneId();
    if (remembered !== null) {
      try {
        const detail = await sceneLoad(remembered);
        applySceneDetail(detail);
        return;
      } catch {
        // Scene was deleted outside the app — fall through to the next option.
        rememberSceneId(null);
      }
    }
    try {
      const scenes = await sceneList();
      if (scenes.length > 0) {
        const detail = await sceneLoad(scenes[0].id);
        applySceneDetail(detail);
        return;
      }
    } catch {
      // ignore: start with an empty unsaved scene
    }
    refreshAll();
  }

  // ------------------------------------------------- P9-6 environment
  function resetAutosaveBookkeeping(): void {
    window.clearTimeout(autosaveTimer);
    autosaveTimer = 0;
    firstDirtyAt = null;
    lastChangeAt = null;
    lastAutosavedAt = null;
  }

  /**
   * Schedules an autosave draft write (debounced, max-wait capped).
   * The draft is separate from the manual save and labelled as such;
   * it only ever becomes the scene through explicit recovery.
   */
  function scheduleAutosave(): void {
    if (disposed || !prefs.autosaveEnabled) return;
    const now = Date.now();
    if (firstDirtyAt === null) firstDirtyAt = now;
    lastChangeAt = now;
    window.clearTimeout(autosaveTimer);
    const delay = autosaveDelayMs({ now, firstDirtyAt, lastChangeAt });
    autosaveTimer = window.setTimeout(() => {
      if (
        autosaveDue({
          enabled: prefs.autosaveEnabled,
          dirty,
          now: Date.now(),
          firstDirtyAt,
          lastChangeAt,
        })
      ) {
        void autosaveNow();
      } else if (dirty && prefs.autosaveEnabled) {
        scheduleAutosave();
      }
    }, delay);
  }

  async function autosaveNow(force = false): Promise<SceneDraftSummary | null> {
    if (autosaveInFlight || (!dirty && !force)) return null;
    autosaveInFlight = true;
    try {
      const summary = await sceneDraftSave(
        sceneMeta?.id ?? null,
        sceneMeta?.name ?? sceneName,
        sceneMeta?.updatedAt ?? "",
        doc.toRows(),
        removeBuildings,
      );
      lastAutosavedAt = summary.updatedAt;
      firstDirtyAt = null;
      lastChangeAt = null;
      refreshStatus();
      return summary;
    } catch (error) {
      toast(
        `Autosave draft gagal: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return null;
    } finally {
      autosaveInFlight = false;
    }
  }

  async function persistBookmarks(): Promise<void> {
    if (!sceneMeta) return;
    try {
      bookmarks = await sceneBookmarksSave(sceneMeta.id, bookmarks);
      if (!bookmarks.some((b) => b.name === selectedBookmarkName)) {
        selectedBookmarkName = bookmarks[0]?.name ?? "";
      }
    } catch (error) {
      toast(
        `Bookmark gagal tersimpan: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
    }
  }

  async function persistRemoveBuildings(): Promise<boolean> {
    if (!sceneMeta) return true;
    try {
      removeBuildings = await sceneRemoveBuildingsSave(sceneMeta.id, removeBuildings);
      return true;
    } catch (error) {
      toast(
        `RemoveBuilding gagal tersimpan: ${error instanceof Error ? error.message : String(error)}`,
        "error",
      );
      return false;
    }
  }

  async function addBookmark(name?: string): Promise<SceneBookmark | null> {
    const state = ensureStudio().cameraStateGta();
    const bookmark: SceneBookmark = {
      id: null,
      name: uniqueBookmarkName(
        bookmarks.map((b) => b.name),
        name?.trim() || defaultBookmarkName(bookmarks.map((b) => b.name)),
      ),
      camera: state.camera,
      target: state.target,
    };
    const problem = validateBookmark(bookmark);
    if (problem) {
      toast(problem, "error");
      return null;
    }
    bookmarks = [...bookmarks, bookmark];
    selectedBookmarkName = bookmark.name;
    await persistBookmarks();
    refreshToolbar();
    toast(
      sceneMeta
        ? `Bookmark "${bookmark.name}" tersimpan`
        : `Bookmark "${bookmark.name}" dibuat (tersimpan saat scene disimpan)`,
      "ok",
    );
    return bookmarks.find((b) => b.name === bookmark.name) ?? bookmark;
  }

  function goBookmark(name: string): boolean {
    const bookmark = bookmarks.find((b) => b.name === name);
    if (!bookmark) return false;
    selectedBookmarkName = bookmark.name;
    ensureStudio().setCameraStateGta(bookmark.camera, bookmark.target);
    refreshStatus();
    return true;
  }

  async function deleteBookmark(name: string): Promise<boolean> {
    const before = bookmarks.length;
    bookmarks = bookmarks.filter((b) => b.name !== name);
    if (bookmarks.length === before) return false;
    if (selectedBookmarkName === name) {
      selectedBookmarkName = bookmarks[0]?.name ?? "";
    }
    await persistBookmarks();
    refreshToolbar();
    return true;
  }

  function jumpToPoint(point: GtaVec3): boolean {
    ensureStudio().jumpToGta(point);
    jumpFields.x = String(point[0]);
    jumpFields.y = String(point[1]);
    jumpFields.z = String(point[2]);
    refreshStatus();
    return true;
  }

  function jumpFromFields(): boolean {
    // A pasted "x, y, z" in the X field is accepted as a whole.
    const pasted =
      jumpFields.y.trim() === "" && jumpFields.z.trim() === ""
        ? parseJumpCoordinate(jumpFields.x)
        : null;
    const point =
      pasted ?? jumpCoordinateFromFields(jumpFields.x, jumpFields.y, jumpFields.z);
    if (!point) {
      toast("Koordinat lompat tidak valid — isi X, Y, Z angka (maks ±20000)", "error");
      return false;
    }
    jumpToPoint(point);
    toast(`Kamera lompat ke ${fmtVec(point)}`, "ok");
    return true;
  }

  /**
   * Applies a recovered draft as the current document. The manual
   * save is untouched until Bent explicitly saves; the draft itself
   * stays until that manual save clears it.
   */
  async function recoverDraft(draftKey: string): Promise<boolean> {
    try {
      const draft = await sceneDraftLoad(draftKey);
      if (!draft) return false;
      void cancelPlacement();
      if (draft.sceneId !== null) {
        const detail = await sceneLoad(draft.sceneId);
        sceneMeta = {
          id: detail.id,
          name: detail.name,
          description: detail.description,
          objectCount: detail.objectCount,
          createdAt: detail.createdAt,
          updatedAt: detail.updatedAt,
        };
        sceneName = detail.name;
        bookmarks = (detail.bookmarks ?? []).map((b) => ({ ...b }));
        rememberSceneId(detail.id);
      } else {
        sceneMeta = null;
        sceneName = draft.sceneName || "Untitled Scene";
        bookmarks = [];
      }
      selectedBookmarkName = bookmarks[0]?.name ?? "";
      removeBuildings = (draft.removeBuildings ?? []).map((e) => ({ ...e }));
      doc.replaceAll(draft.objects.map(itemFromRow));
      collapsedGroups.clear();
      doc.selection.clear();
      history.clear();
      dirty = true;
      resetAutosaveBookkeeping();
      lastAutosavedAt = draft.updatedAt;
      firstDirtyAt = Date.now();
      lastChangeAt = Date.now();
      syncVisuals();
      ensureStudio().frameSelection();
      refreshAll();
      toast(
        `Draft autosave dipulihkan (${draft.objectCount} objek, ${formatTimestamp(draft.updatedAt)}). ` +
          "Simpan manual untuk menjadikannya permanen.",
        "ok",
      );
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
      return false;
    }
  }

  /**
   * Finds drafts worth offering (newer than the manual save they were
   * based on). With prompt=true the newest one is offered in a modal:
   * Pulihkan / Buang draft / Nanti. Nothing is applied silently.
   */
  async function checkRecovery(
    prompt = true,
  ): Promise<SceneDraftSummary[]> {
    let drafts: SceneDraftSummary[] = [];
    try {
      drafts = await findRecoverableDrafts();
      lastRecoveryError = null;
    } catch (error) {
      // P10-1: never swallow the failure silently — the user is told
      // recovery could not be checked and the draft is untouched.
      lastRecoveryError =
        error instanceof Error ? error.message : String(error);
      if (prompt && !disposed) {
        toast(
          `Gagal memeriksa draft autosave: ${lastRecoveryError}. ` +
            "Draft yang mungkin ada tidak diubah.",
          "error",
        );
      }
      return [];
    }
    if (!prompt || drafts.length === 0 || disposed) return drafts;
    // Newest draft not yet offered this session (e.g. at startup on
    // the dashboard): never a second modal for the same draft version,
    // but a different draft may still be offered.
    const draft = drafts.find((d) => recoveryGate.shouldPrompt(d));
    if (!draft) return drafts;
    // Identical to what is already open: not a recovery, just clear it.
    if (draft.sceneId !== null && draft.sceneId === sceneMeta?.id && !dirty) {
      const loaded = await sceneDraftLoad(draft.draftKey).catch(() => null);
      if (
        loaded &&
        JSON.stringify(loaded.objects) === JSON.stringify(doc.toRows())
      ) {
        await sceneDraftClear(draft.draftKey).catch(() => 0);
        return drafts.slice(1);
      }
    }
    promptRecoveryDraft(draft, {
      onRecover: (d) => void recoverDraft(d.draftKey),
      onDiscard: () => toast("Draft autosave dibuang", "info"),
      onError: (message) => toast(message, "error"),
    });
    return drafts;
  }

  // ----------------------------------------------------------- scene manager
  function openSceneManager(): void {
    const body = el("div", { class: "studio-scene-manager" });
    const handle = openModal({ title: "Scenes", body, width: 760 });
    void renderSceneManager(handle);
  }

  async function renderSceneManager(handle: ModalHandle): Promise<void> {
    let scenes: SceneSummary[] = [];
    try {
      scenes = await sceneList();
    } catch (error) {
      setModalBody(handle, el("div", { class: "modal-text", text: error instanceof Error ? error.message : String(error) }));
      return;
    }

    const rows = scenes.map((scene) => {
      const isCurrent = sceneMeta?.id === scene.id;
      return el(
        "div",
        { class: `studio-scene-row${isCurrent ? " studio-scene-row--active" : ""}` },
        el(
          "div",
          { class: "studio-scene-info" },
          el(
            "div",
            { class: "studio-scene-name" },
            scene.name,
            isCurrent ? el("span", { class: "badge badge--ok", text: "aktif" }) : null,
          ),
          el("div", {
            class: "studio-scene-meta",
            text: `${formatNumber(scene.objectCount)} objek · diubah ${formatTimestamp(scene.updatedAt)}`,
          }),
        ),
        el(
          "div",
          { class: "studio-btn-row" },
          el("button", {
            class: "btn btn--accent btn--compact",
            type: "button",
            text: "Buka",
            onclick: () => {
              void (async () => {
                if (dirty && !isCurrent) {
                  const ok = await confirmAction({
                    title: "Buka scene",
                    message: "Perubahan yang belum disimpan akan dibuang. Lanjutkan?",
                    confirmLabel: "Buang & Buka",
                    danger: true,
                  });
                  if (!ok) return;
                }
                handle.close();
                await loadSceneById(scene.id);
              })();
            },
          }),
          el("button", {
            class: "btn btn--compact",
            type: "button",
            text: "Rename",
            onclick: () => {
              void (async () => {
                const name = await promptText({
                  title: "Rename Scene",
                  label: "Nama scene",
                  value: scene.name,
                  confirmLabel: "Rename",
                  validate: (v) => (v.trim() ? null : "Nama tidak boleh kosong"),
                });
                if (name === null) return;
                try {
                  const updated = await sceneRename(scene.id, name.trim());
                  if (sceneMeta?.id === scene.id) {
                    sceneMeta = updated;
                    sceneName = updated.name;
                    refreshAll();
                  }
                  await renderSceneManager(handle);
                } catch (error) {
                  toast(error instanceof Error ? error.message : String(error), "error");
                }
              })();
            },
          }),
          el("button", {
            class: "btn btn--compact",
            type: "button",
            text: "Duplikat",
            onclick: () => {
              void (async () => {
                try {
                  const copy = await sceneDuplicate(scene.id);
                  toast(`Scene "${copy.name}" dibuat`, "ok");
                  await renderSceneManager(handle);
                } catch (error) {
                  toast(error instanceof Error ? error.message : String(error), "error");
                }
              })();
            },
          }),
          el("button", {
            class: "btn btn--danger btn--compact",
            type: "button",
            text: "Hapus",
            onclick: () => {
              void (async () => {
                const ok = await confirmAction({
                  title: "Hapus scene",
                  message: `Hapus scene "${scene.name}" beserta ${scene.objectCount} objeknya? Tindakan ini permanen.`,
                  confirmLabel: "Hapus",
                  danger: true,
                });
                if (!ok) return;
                try {
                  await sceneDelete(scene.id);
                  if (sceneMeta?.id === scene.id) {
                    handle.close();
                    dirty = false;
                    await newSceneFlow();
                    return;
                  }
                  await renderSceneManager(handle);
                } catch (error) {
                  toast(error instanceof Error ? error.message : String(error), "error");
                }
              })();
            },
          }),
        ),
      );
    });

    const newButton = el(
      "button",
      {
        class: "btn btn--accent btn--compact",
        type: "button",
        text: "+ Scene baru",
        onclick: () => {
          void (async () => {
            const name = await promptText({
              title: "Scene Baru",
              label: "Nama scene",
              value: sceneName === "Untitled Scene" ? "Scene Baru" : sceneName,
              confirmLabel: "Buat",
              validate: (v) => (v.trim() ? null : "Nama tidak boleh kosong"),
            });
            if (name === null) return;
            try {
              const created = await sceneCreate(name.trim(), "");
              handle.close();
              if (dirty) {
                dirty = false;
              }
              await loadSceneById(created.id);
            } catch (error) {
              toast(error instanceof Error ? error.message : String(error), "error");
            }
          })();
        },
      },
    );

    setModalBody(
      handle,
      rows.length > 0
        ? el("div", { class: "studio-scene-list" }, ...rows)
        : el("div", { class: "modal-text", text: "Belum ada scene tersimpan di database." }),
      el("div", { class: "studio-btn-row studio-scene-new" }, newButton),
    );
  }


  // ------------------------------------------------------------ pawn import
  interface PawnImportSummary {
    imported: number;
    ids: string[];
    skipped: PawnImportResult["skipped"];
    warnings: string[];
    unknownModelIds: number[];
    lockedRetained: number;
    materialCalls: number;
    removeBuildings: number;
    suggestedExport: PawnImportResult["suggestedExport"];
  }

  async function importPawnText(
    text: string,
    mode: "append" | "replace",
  ): Promise<PawnImportSummary> {
    const result = parsePawnImport(text);
    const warnings = [...result.warnings];
    const lockedRetained =
      mode === "replace" ? doc.items.filter((item) => item.locked).length : 0;
    if (result.objects.length === 0 && result.removeBuildings.length === 0) {
      return {
        imported: 0,
        ids: [],
        skipped: result.skipped,
        warnings,
        unknownModelIds: [],
        lockedRetained,
        materialCalls: result.materialCalls,
        removeBuildings: 0,
        suggestedExport: result.suggestedExport,
      };
    }

    // Resolve each distinct Model ID against the local index. A model
    // that is not in the index is still imported, clearly labelled as
    // unknown with a placeholder entry, so mapping data is never lost
    // silently; it can be replaced later with Replace Model (P9-5).
    const resolved = new Map<number, LibraryEntry | null>();
    const unknownModelIds: number[] = [];
    for (const modelId of Array.from(new Set(result.objects.map((o) => o.modelId)))) {
      try {
        const page = await searchLibrary(String(modelId), 0, 200);
        const exact = page.items.filter((item) => item.modelId === modelId);
        if (exact.length > 0) {
          resolved.set(modelId, toLibraryEntry(exact[0]));
          if (exact.length > 1) {
            warnings.push(
              `Model ID ${modelId} punya ${exact.length} entry di indeks; memakai ${exact[0].entryName}`,
            );
          }
        } else {
          resolved.set(modelId, null);
          unknownModelIds.push(modelId);
        }
      } catch (error) {
        resolved.set(modelId, null);
        unknownModelIds.push(modelId);
        warnings.push(
          `Model ID ${modelId} tidak bisa dicek ke indeks (${error instanceof Error ? error.message : String(error)}); diimpor sebagai tidak dikenal`,
        );
      }
    }
    if (unknownModelIds.length > 0) {
      warnings.push(
        `Model ID tidak dikenal di indeks: ${unknownModelIds.join(", ")} — objek tetap diimpor berlabel "(tidak dikenal)" tanpa preview model`,
      );
    }
    if (lockedRetained > 0) {
      warnings.push(
        `${lockedRetained} objek terkunci dipertahankan saat mengganti isi scene (lock tidak bisa dihapus)`,
      );
    }

    const taken = new Set(doc.items.map((item) => item.instanceName.toLowerCase()));
    const uniqueImportedName = (base: string): string => {
      const stem = base.trim() || "Object";
      if (!taken.has(stem.toLowerCase())) {
        taken.add(stem.toLowerCase());
        return stem;
      }
      let n = 2;
      while (taken.has(`${stem} ${n}`.toLowerCase())) n += 1;
      const name = `${stem} ${n}`;
      taken.add(name.toLowerCase());
      return name;
    };

    const items: SceneItem[] = result.objects.map((object) => {
      const entry = resolved.get(object.modelId) ?? null;
      const modelName = entry
        ? entry.modelName || entry.entryName.replace(/\.dff$/i, "")
        : `Model ${object.modelId} (tidak dikenal)`;
      return {
        instanceId: newInstanceId(),
        instanceName: uniqueImportedName(object.instanceName ?? modelName),
        entryName: entry ? entry.entryName : `unknown-${object.modelId}.dff`,
        modelId: object.modelId,
        modelName,
        x: object.x,
        y: object.y,
        z: object.z,
        rx: object.rx,
        ry: object.ry,
        rz: object.rz,
        sx: 1,
        sy: 1,
        sz: 1,
        visible: true,
        locked: false,
        group: object.groupName,
        materials: cloneMaterials(object.materials),
      };
    });

    history.execute(
      new ImportItemsCommand(doc, items, mode, {
        ...removeBuildingBinding,
        imported: result.removeBuildings.map((e) => ({
          id: null,
          modelId: e.modelId,
          x: e.x,
          y: e.y,
          z: e.z,
          radius: e.radius,
        })),
      }),
    );
    if (items.length > 0) ensureStudio().frameSelection();
    return {
      imported: items.length,
      ids: items.map((item) => item.instanceId),
      skipped: result.skipped,
      warnings,
      unknownModelIds,
      lockedRetained,
      materialCalls: result.materialCalls,
      removeBuildings: result.removeBuildings.length,
      suggestedExport: result.suggestedExport,
    };
  }

  function openImportDialog(): void {
    let mode: "append" | "replace" = "append";
    let parsed: PawnImportResult | null = null;
    const summary = el("div", { class: "studio-export-summary" });
    const reportHost = el("div", { class: "studio-export-warnings" });
    const importButton = el("button", {
      class: "btn btn--accent",
      type: "button",
      text: "Import",
      disabled: true,
      "data-pawn-import-confirm": "true",
    });

    const update = (): void => {
      parsed = area.value.trim() ? parsePawnImport(area.value) : null;
      if (!parsed) {
        summary.textContent = "Tempel kode Pawn atau buka file .pwn untuk melihat pratinjau import.";
        replace(reportHost);
        importButton.disabled = true;
        return;
      }
      summary.textContent =
        `Siap import ${parsed.objects.length} objek · ${parsed.materialCalls} material · ` +
        `${parsed.removeBuildings.length} remove building · ` +
        `${parsed.skipped.length} baris dilewati · ${parsed.warnings.length} peringatan`;
      const shownSkipped = parsed.skipped.slice(0, 100);
      replace(
        reportHost,
        ...parsed.removeBuildings.slice(0, 100).map((e) =>
          el("div", {
            class: "studio-warning studio-warning--scale",
            text:
              `RemoveBuilding baris ${e.line}: model ${e.modelId} di ` +
              `(${e.x}, ${e.y}, ${e.z}) radius ${e.radius} — data scene per-player, bukan objek`,
          }),
        ),
        ...parsed.warnings.map((w) =>
          el("div", { class: "studio-warning studio-warning--scale", text: w }),
        ),
        ...shownSkipped.map((s) =>
          el("div", {
            class: "studio-warning",
            text: `Baris ${s.line} dilewati: ${s.reason}${s.text ? ` — ${s.text}` : ""}`,
          }),
        ),
        ...(parsed.skipped.length > shownSkipped.length
          ? [
              el("div", {
                class: "studio-warning",
                text: `…dan ${parsed.skipped.length - shownSkipped.length} baris dilewati lainnya`,
              }),
            ]
          : []),
      );
      importButton.disabled = parsed.objects.length === 0 && parsed.removeBuildings.length === 0;
    };

    const area = el("textarea", {
      class: "input studio-import-text",
      rows: "14",
      placeholder:
        "CreateDynamicObject(966, 1500.0, -2593.0, 13.5, 0.0, 0.0, 90.0);\n" +
        "new obj = CreateObject(...);\nSetObjectMaterial(obj, 0, ...);",
      "aria-label": "Kode Pawn yang diimpor",
      spellcheck: "false",
      "data-pawn-import-text": "true",
      oninput: update,
    });

    const fileInput = el("input", {
      type: "file",
      accept: ".pwn,.inc,.txt",
      "aria-label": "Buka file Pawn",
      "data-pawn-import-file": "true",
      onchange: () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        void (async () => {
          try {
            if (file.size > PAWN_IMPORT_MAX_CHARS) {
              toast(`File melebihi ${PAWN_IMPORT_MAX_CHARS} byte — import ditolak`, "error");
              return;
            }
            area.value = await file.text();
            update();
            toast(`File ${file.name} dimuat ke pratinjau import`, "ok");
          } catch (error) {
            toast(error instanceof Error ? error.message : String(error), "error");
          }
        })();
      },
    });

    const modeSelect = el(
      "select",
      {
        class: "select select--compact",
        "aria-label": "Mode import",
        "data-pawn-import-mode": "true",
        onchange: () => {
          mode = modeSelect.value === "replace" ? "replace" : "append";
        },
      },
      el("option", { value: "append", text: "Tambah ke scene saat ini" }),
      el("option", {
        value: "replace",
        text: "Ganti isi scene (objek terkunci dipertahankan)",
      }),
    );

    const body = el(
      "div",
      { class: "studio-export" },
      el("div", {
        class: "studio-export-summary",
        text:
          "Mendukung CreateObject, CreatePlayerObject, CreateDynamicObject, " +
          "CreateDynamicObjectEx, Set…Material/Text yang terhubung handle, dan " +
          "RemoveBuildingForPlayer (data scene per-player, diekspor di bagian OnPlayerConnect). " +
          "Argumen harus literal; baris lain dilaporkan dilewati, tidak ditebak. " +
          "Model ID yang tidak ada di indeks tetap diimpor berlabel tidak dikenal. " +
          "Satu import = satu undo.",
      }),
      el(
        "div",
        { class: "studio-btn-row" },
        el("label", { class: "studio-field" }, el("span", { text: "File .pwn" }), fileInput),
        el("label", { class: "studio-field" }, el("span", { text: "Mode" }), modeSelect),
      ),
      area,
      summary,
      reportHost,
    );

    importButton.addEventListener("click", () => {
      void (async () => {
        importButton.disabled = true;
        try {
          const result = await importPawnText(area.value, mode);
          if (result.imported === 0 && result.removeBuildings === 0) {
            toast("Tidak ada objek/remove building yang bisa diimpor dari kode itu", "error");
            update();
            return;
          }
          handle.close();
          toast(
            `Import Pawn: ${result.imported} objek, ${result.materialCalls} material, ` +
              `${result.removeBuildings} remove building, ` +
              `${result.skipped.length} baris dilewati` +
              (result.unknownModelIds.length
                ? `, model tidak dikenal: ${result.unknownModelIds.join(", ")}`
                : ""),
            "ok",
          );
        } catch (error) {
          toast(error instanceof Error ? error.message : String(error), "error");
          update();
        }
      })();
    });

    const actions = [
      el("button", { class: "btn", type: "button", text: "Batal", onclick: () => handle.close() }),
      importButton,
    ];
    const handle = openModal({ title: "Import Pawn", body, actions, width: 840 });
    update();
    window.setTimeout(() => area.focus(), 0);
  }

  // ------------------------------------------------------ remove building
  function deleteRemoveBuilding(index: number): boolean {
    if (index < 0 || index >= removeBuildings.length) return false;
    history.execute(new RemoveBuildingDeleteCommand(removeBuildingBinding, index));
    return true;
  }

  function openRemoveBuildingsDialog(focusIndex = -1): void {
    const host = el("div", { class: "studio-export-warnings" });
    const render = (): void => {
      if (removeBuildings.length === 0) {
        replace(
          host,
          el("div", {
            class: "modal-text",
            text:
              "Belum ada RemoveBuilding di scene ini. Import Pawn yang memuat " +
              "RemoveBuildingForPlayer akan menambahkannya sebagai data scene.",
          }),
        );
        return;
      }
      replace(
        host,
        ...removeBuildings.map((entry, index) =>
          el(
            "div",
            { class: "studio-btn-row", "data-remove-building-row": String(index) },
            el("span", {
              text:
                `${index === focusIndex ? "▶ " : ""}Model ${entry.modelId} · (${entry.x}, ${entry.y}, ${entry.z}) · radius ${entry.radius}`,
            }),
            el("button", {
              class: "btn btn--compact",
              type: "button",
              text: "Lihat",
              title: "Pindahkan kamera ke titik RemoveBuilding ini",
              onclick: () => {
                handle.close();
                jumpToPoint([entry.x, entry.y, entry.z]);
              },
            }),
            el("button", {
              class: "btn btn--danger btn--compact",
              type: "button",
              text: "Hapus",
              title: "Hapus entry ini (satu undo)",
              "data-remove-building-delete": String(index),
              onclick: () => {
                if (deleteRemoveBuilding(index)) render();
              },
            }),
          ),
        ),
      );
    };
    const body = el(
      "div",
      { class: "studio-export" },
      el("div", {
        class: "studio-export-summary",
        text:
          "RemoveBuildingForPlayer adalah native SA-MP per-player: entry di bawah " +
          "diekspor di bagian OnPlayerConnect untuk semua target, bukan sebagai objek. " +
          "Tersimpan bersama scene dan draft autosave.",
      }),
      host,
    );
    const handle = openModal({
      title: `RemoveBuilding (${removeBuildings.length})`,
      body,
      actions: [
        el("button", { class: "btn", type: "button", text: "Tutup", onclick: () => handle.close() }),
      ],
      width: 720,
    });
    render();
  }

  // ----------------------------------------------------------- pawn exporter
  function buildExportItems(scope: "all" | "selected"): PawnExportItem[] {
    const source = scope === "selected" ? doc.selectedItems() : doc.items;
    return source.map((item) => ({
      instanceId: item.instanceId,
      instanceName: item.instanceName,
      modelId: item.modelId,
      modelName: item.modelName,
      x: item.x,
      y: item.y,
      z: item.z,
      rx: item.rx,
      ry: item.ry,
      rz: item.rz,
      sx: item.sx,
      sy: item.sy,
      sz: item.sz,
      visible: item.visible,
      groupName: item.group,
      entryName: item.entryName,
      materials: cloneMaterials(item.materials),
    }));
  }

  // ------------------------------------------------- scene validation (P9-9)
  function buildCheckItems(
    scope: "all" | "selected",
    materialCountOverrides?: Record<string, number | null>,
  ): SceneCheckItem[] {
    const source = scope === "selected" ? doc.selectedItems() : doc.items;
    return source.map((item) => {
      // Material count only when already read (loaded template or
      // cached details); never fabricated, unknown stays null and the
      // checker states that honestly for material-carrying items.
      let materialCount: number | null =
        studio?.templateMaterialInfo(item.entryName)?.materialCount ??
        detailCache.get(item.entryName)?.materialCount ??
        null;
      if (materialCountOverrides && item.instanceId in materialCountOverrides) {
        materialCount = materialCountOverrides[item.instanceId];
      }
      return {
        instanceId: item.instanceId,
        instanceName: item.instanceName,
        entryName: item.entryName,
        modelId: item.modelId,
        modelName: item.modelName,
        x: item.x,
        y: item.y,
        z: item.z,
        rx: item.rx,
        ry: item.ry,
        rz: item.rz,
        sx: item.sx,
        sy: item.sy,
        sz: item.sz,
        visible: item.visible,
        locked: item.locked,
        materials: cloneMaterials(item.materials),
        materialCount,
      };
    });
  }

  function runSceneCheck(
    scope: "all" | "selected",
    target: PawnTarget,
    skipInvisible: boolean,
    materialCountOverrides?: Record<string, number | null>,
  ): SceneCheckResult {
    return checkScene(buildCheckItems(scope, materialCountOverrides), {
      target,
      skipInvisible,
    });
  }

  /**
   * Clicking a scene-check finding goes to its object: unlocked items
   * are selected (hierarchy reveals a single selection) and framed;
   * a locked-only finding cannot be selected (P9-1), so the camera
   * target jumps to it instead and the toast says why.
   */
  function gotoSceneIssue(issue: SceneIssue): void {
    const items = issue.instanceIds
      .map((id) => doc.get(id))
      .filter((item): item is SceneItem => item !== undefined);
    if (items.length === 0) return;
    const unlocked = items.filter((item) => !item.locked);
    if (unlocked.length > 0) {
      selectIds(unlocked.map((item) => item.instanceId));
      ensureStudio().frameSelection();
      if (unlocked.length < items.length) {
        toast(
          `${items.length - unlocked.length} objek terkunci dalam temuan ini tidak bisa dipilih`,
          "info",
        );
      }
    } else {
      const first = items[0];
      jumpToPoint([first.x, first.y, first.z]);
      toast(`"${first.instanceName}" terkunci — kamera diarahkan ke posisinya`, "info");
    }
  }

  const SCENE_ISSUE_SHOWN_MAX = 100;

  function renderSceneIssues(
    host: HTMLElement,
    result: SceneCheckResult,
    onGoto: (issue: SceneIssue) => void,
  ): void {
    const severityLabel = { error: "Error", warning: "Peringatan", info: "Info" } as const;
    const shown = result.issues.slice(0, SCENE_ISSUE_SHOWN_MAX);
    replace(
      host,
      el("div", {
        class: "studio-export-summary",
        text:
          result.counts.total === 0
            ? `Pemeriksaan scene: tidak ada masalah (${result.checked} objek dicek, ` +
              `${result.wouldExport} akan terekspor).`
            : `Pemeriksaan scene: ${result.counts.error} error · ` +
              `${result.counts.warning} peringatan · ${result.counts.info} info ` +
              `(${result.checked} objek dicek, ${result.wouldExport} akan terekspor, ` +
              `${result.wouldSkip} dilewati). Klik temuan untuk menuju objeknya. ` +
              "Ekspor tetap boleh dilanjutkan.",
      }),
      ...shown.map((issue) =>
        el("button", {
          class: `studio-issue studio-issue--${issue.severity}`,
          type: "button",
          "data-scene-issue": issue.code,
          "data-scene-issue-ids": issue.instanceIds.join(","),
          title:
            issue.instanceIds.length > 0
              ? "Klik untuk menuju objek ini"
              : "Temuan tingkat cakupan ekspor",
          text: `${severityLabel[issue.severity]}: ${issue.message}`,
          onclick: () => onGoto(issue),
        }),
      ),
      ...(result.issues.length > shown.length
        ? [
            el("div", {
              class: "studio-warning",
              text:
                `…dan ${result.issues.length - shown.length} temuan lain tidak ditampilkan ` +
                `(batas tampil ${SCENE_ISSUE_SHOWN_MAX}).`,
            }),
          ]
        : []),
    );
  }

  function openSceneCheckDialog(): void {
    if (doc.items.length === 0) {
      toast("Scene masih kosong — tidak ada yang dicek", "info");
      return;
    }
    const state = {
      scope: (doc.selection.size > 0 ? "selected" : "all") as "all" | "selected",
      target: "streamer" as PawnTarget,
      skipInvisible: true,
    };
    const issueHost = el("div", { class: "studio-export-warnings studio-issues" });
    const update = (): void => {
      renderSceneIssues(
        issueHost,
        runSceneCheck(state.scope, state.target, state.skipInvisible),
        (issue) => {
          handle.close();
          gotoSceneIssue(issue);
        },
      );
    };
    const select = (
      label: string,
      value: string,
      options: { value: string; label: string }[],
      onChange: (v: string) => void,
    ): HTMLElement => {
      const sel = el(
        "select",
        { class: "select select--compact", "aria-label": label },
        ...options.map((o) =>
          el("option", { value: o.value, text: o.label, selected: o.value === value }),
        ),
      );
      sel.addEventListener("change", () => {
        onChange(sel.value);
        update();
      });
      return el("label", { class: "studio-field" }, el("span", { text: label }), sel);
    };
    const skipBox = el("input", {
      type: "checkbox",
      checked: state.skipInvisible,
      "aria-label": "Lewati objek tak terlihat (skipInvisible)",
    });
    skipBox.addEventListener("change", () => {
      state.skipInvisible = skipBox.checked;
      update();
    });
    const body = el(
      "div",
      { class: "studio-export" },
      el(
        "div",
        { class: "studio-grid-2" },
        select(
          "Scope",
          state.scope,
          [
            { value: "all", label: "Semua objek scene" },
            { value: "selected", label: `Objek terpilih (${doc.selection.size})` },
          ],
          (v) => {
            state.scope = v === "selected" ? "selected" : "all";
          },
        ),
        select(
          "Target fungsi",
          state.target,
          (Object.keys(TARGET_LABELS) as PawnTarget[]).map((t) => ({
            value: t,
            label: TARGET_LABELS[t],
          })),
          (v) => {
            state.target = v as PawnTarget;
          },
        ),
      ),
      el(
        "div",
        { class: "studio-checks" },
        el(
          "label",
          { class: "studio-check" },
          skipBox,
          el("span", { text: "Lewati objek tak terlihat (skipInvisible)" }),
        ),
      ),
      issueHost,
    );
    const actions = [
      el("button", { class: "btn", type: "button", text: "Tutup", onclick: () => handle.close() }),
      el("button", {
        class: "btn btn--accent",
        type: "button",
        text: "Export Pawn…",
        onclick: () => {
          handle.close();
          void openExportDialog();
        },
      }),
    ];
    const handle = openModal({ title: "Cek Scene", body, actions, width: 840 });
    update();
  }

  async function openExportDialog(): Promise<void> {
    if (doc.items.length === 0) {
      toast("Scene masih kosong — tidak ada yang diekspor", "info");
      return;
    }

    // P10-4: open from this scene's stored preset; a scene without
    // one starts from the global last-used preset, then the old
    // hard-coded defaults. The preset only seeds the visible
    // controls — export content is exactly what the controls show.
    let stored = exportPreset;
    if (!stored) {
      stored = await exportPresetGlobalLoad()
        .then((g) => (g ? sanitizeExportPreset(g) : null))
        .catch(() => null);
    }
    const base = stored ?? { ...DEFAULT_EXPORT_PRESET };
    const state: SceneExportPreset = {
      ...base,
      // No stored preset at all keeps the pre-P10-4 first-open
      // behaviour; a stored "selected" with an empty selection
      // falls back to all for this open without rewriting it.
      scope: !stored && doc.selection.size > 0
        ? "selected"
        : base.scope === "selected" && doc.selection.size === 0
          ? "all"
          : base.scope,
    };
    let presetDirty = false;
    const persistPreset = (): void => {
      exportPreset = { ...state };
      void sceneExportPresetSave(sceneMeta?.id ?? null, exportPreset).catch((error) => {
        toast(
          `Preset ekspor gagal tersimpan: ${error instanceof Error ? error.message : String(error)}`,
          "error",
        );
      });
    };
    let lastResult: PawnExportResult | null = null;
    let lastCheck: SceneCheckResult | null = null;
    const issueHost = el("div", { class: "studio-export-warnings studio-issues" });
    const preview = el("pre", { class: "pawn-output studio-export-preview" });
    const summary = el("div", { class: "studio-export-summary" });
    const warningHost = el("div", { class: "studio-export-warnings" });
    const historyHost = el("div", { class: "studio-export-warnings" });
    const renderHistory = (): void => {
      if (!sceneMeta) {
        replace(historyHost, el("div", {
          class: "studio-export-summary",
          text: "Riwayat ekspor tercatat per scene tersimpan; scene ini belum disimpan.",
        }));
        return;
      }
      if (exportHistory.length === 0) {
        replace(historyHost, el("div", {
          class: "studio-export-summary",
          text: "Riwayat ekspor scene ini: belum ada ekspor .pwn yang tertulis.",
        }));
        return;
      }
      replace(
        historyHost,
        el("div", { class: "studio-export-summary", text: "Riwayat ekspor terakhir scene ini:" }),
        ...exportHistory.slice(0, 10).map((h) =>
          el("div", {
            class: "studio-warning",
            text: `${h.exportedAt} · ${h.target} · ${h.objectCount} objek · ${h.fileName} · ${h.path}`,
          }),
        ),
      );
    };

    // P10-13: user-chosen export folder. The backend validates,
    // canonicalizes, proves writable, and persists it; this row only
    // shows/edits it. Typing a different folder and pressing Export
    // applies it first — a rejection stops the export honestly,
    // nothing is written to the old or default folder instead.
    let exportFolder: ExportFolderInfo | null = null;
    const folderInput = el("input", {
      class: "input studio-export-folder-input",
      type: "text",
      "aria-label": "Folder ekspor",
      placeholder: "D:\\Exports",
      spellcheck: "false",
    });
    const folderStatus = el("div", { class: "studio-export-summary" });
    const renderFolder = (): void => {
      if (!exportFolder) {
        folderStatus.textContent = "Folder ekspor: memuat…";
        return;
      }
      if (document.activeElement !== folderInput) {
        folderInput.value = exportFolder.effectivePath;
      }
      folderStatus.textContent = exportFolder.problem
        ? `Folder ekspor pilihan bermasalah: ${exportFolder.problem} ` +
          "Ekspor akan gagal sampai folder diperbaiki atau direset ke default."
        : exportFolder.isCustom
          ? `Folder ekspor: pilihan pengguna (persisten). Default: ${exportFolder.defaultPath}`
          : "Folder ekspor: default (Documents). Ketik path absolut lalu Pakai folder ini untuk menggantinya.";
    };
    const applyFolderInput = async (): Promise<boolean> => {
      const typed = normalizeExportFolderInput(folderInput.value);
      if (exportFolder && isSameExportFolder(typed, exportFolder.effectivePath)) {
        return true;
      }
      if (typed.length === 0 && !exportFolder) return true; // backend decides
      const problem = exportFolderInputProblem(typed);
      if (problem) {
        toast(
          typed.length === 0
            ? "Folder ekspor kosong — isi path absolut atau tekan Folder default."
            : problem,
          "error",
        );
        return false;
      }
      try {
        exportFolder = await exportFolderSet(typed);
        renderFolder();
        toast(`Folder ekspor dipakai: ${exportFolder.effectivePath}`, "ok");
        return true;
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), "error");
        return false;
      }
    };
    const folderRow = el(
      "div",
      { class: "studio-export-folder" },
      el(
        "label",
        { class: "studio-field studio-export-folder-field" },
        el("span", { text: "Folder ekspor" }),
        folderInput,
      ),
      el("button", {
        class: "btn",
        type: "button",
        text: "Pakai folder ini",
        onclick: () => void applyFolderInput(),
      }),
      el("button", {
        class: "btn",
        type: "button",
        text: "Folder default",
        onclick: () => {
          void (async () => {
            try {
              exportFolder = await exportFolderReset();
              folderInput.value = exportFolder.effectivePath;
              renderFolder();
              toast(`Folder ekspor kembali ke default: ${exportFolder.effectivePath}`, "ok");
            } catch (error) {
              toast(error instanceof Error ? error.message : String(error), "error");
            }
          })();
        },
      }),
      folderStatus,
    );
    renderFolder();
    void exportFolderGet()
      .then((info) => {
        exportFolder = info;
        renderFolder();
      })
      .catch((error) => {
        folderStatus.textContent =
          `Folder ekspor tidak terbaca: ${error instanceof Error ? error.message : String(error)}`;
      });

    const update = (): void => {
      if (presetDirty) {
        presetDirty = false;
        persistPreset();
      }
      const options: PawnExportOptions = {
        target: state.target,
        precision: state.precision,
        comments: state.comments,
        groupComments: state.groupComments,
        sceneName: sceneMeta?.name ?? sceneName,
        playerId: state.playerId,
        drawDistance: state.drawDistance,
        worldId: state.worldId,
        interiorId: state.interiorId,
        streamerPlayerId: state.streamerPlayerId,
        streamDistance: state.streamDistance,
        streamerDrawDistance: state.streamerDrawDistance,
        areaId: state.areaId,
        priority: state.priority,
        skipInvisible: state.skipInvisible,
        // Scene-level per-player data: only with the whole scene,
        // never silently attached to a selected-objects export.
        removeBuildings: state.scope === "all" ? removeBuildings : [],
      };
      // P9-9 pre-export check: reported, clickable, never blocking.
      lastCheck = runSceneCheck(state.scope, state.target, state.skipInvisible);
      renderSceneIssues(issueHost, lastCheck, (issue) => {
        handle.close();
        gotoSceneIssue(issue);
      });
      try {
        lastResult = exportPawn(buildExportItems(state.scope), options);
      } catch (error) {
        // Rejected global parameter (non-finite / outside Pawn cell or
        // Float range): show the reason instead of stale preview code.
        lastResult = null;
        const message = error instanceof Error ? error.message : String(error);
        preview.textContent = `// Ekspor ditolak: ${message}`;
        summary.textContent = "Ekspor ditolak — perbaiki parameter di atas";
        replace(warningHost, el("div", { class: "studio-warning", text: message }));
        return;
      }
      preview.textContent = lastResult.code;
      summary.textContent =
        `Export ${lastResult.exported} objek · ${lastResult.removeBuildingsExported} remove building · ` +
        `${lastResult.skipped.length} dilewati · ` +
        `${lastResult.warnings.length} peringatan` +
        (lastCheck && lastCheck.counts.total > 0
          ? ` · cek scene: ${lastCheck.counts.error} error, ${lastCheck.counts.warning} peringatan, ${lastCheck.counts.info} info (ekspor tetap boleh)`
          : " · cek scene bersih");
      replace(
        warningHost,
        ...lastResult.skipped.map((s) =>
          el("div", {
            class: "studio-warning",
            text: `Dilewati: ${s.instanceName || s.instanceId} (${s.entryName}) — ${s.reason}`,
          }),
        ),
        ...lastResult.warnings.map((w) => el("div", { class: "studio-warning studio-warning--scale", text: w })),
      );
    };

    const num = (
      label: string,
      value: number,
      onChange: (v: number) => void,
      opts: { step?: string; min?: string; integer?: boolean } = {},
    ): HTMLElement => {
      const input = el("input", {
        class: "input input--compact studio-num",
        type: "number",
        step: opts.step ?? "1",
        min: opts.min,
        value: String(value),
        "aria-label": label,
      });
      input.addEventListener("change", () => {
        const raw = Number(input.value);
        const next = Number.isFinite(raw) ? (opts.integer ? Math.trunc(raw) : raw) : value;
        onChange(next);
        presetDirty = true;
        update();
      });
      return el("label", { class: "studio-field" }, el("span", { text: label }), input);
    };

    const select = (
      label: string,
      value: string,
      options: { value: string; label: string }[],
      onChange: (v: string) => void,
    ): HTMLElement => {
      const sel = el(
        "select",
        { class: "select select--compact", "aria-label": label },
        ...options.map((o) => el("option", { value: o.value, text: o.label, selected: o.value === value })),
      );
      sel.addEventListener("change", () => {
        onChange(sel.value);
        presetDirty = true;
        update();
      });
      return el("label", { class: "studio-field" }, el("span", { text: label }), sel);
    };

    const check = (label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement => {
      const box = el("input", { type: "checkbox", checked: value, "aria-label": label });
      box.addEventListener("change", () => {
        onChange(box.checked);
        presetDirty = true;
        update();
      });
      return el("label", { class: "studio-check" }, box, el("span", { text: label }));
    };

    const body = el(
      "div",
      { class: "studio-export" },
      el(
        "div",
        { class: "studio-grid-2" },
        select(
          "Scope",
          state.scope,
          [
            { value: "all", label: "Semua objek scene" },
            { value: "selected", label: `Objek terpilih (${doc.selection.size})` },
          ],
          (v) => {
            state.scope = v === "selected" ? "selected" : "all";
          },
        ),
        select(
          "Target fungsi",
          state.target,
          (Object.keys(TARGET_LABELS) as PawnTarget[]).map((t) => ({ value: t, label: TARGET_LABELS[t] })),
          (v) => {
            state.target = v as PawnTarget;
          },
        ),
        num(
          "Presisi desimal (0–6)",
          state.precision,
          (v) => {
            state.precision = Math.max(0, Math.min(6, Math.round(v)));
          },
          { min: "0", step: "1", integer: true },
        ),
        num(
          "playerid (CreatePlayerObject)",
          state.playerId,
          (v) => {
            state.playerId = v;
          },
          { integer: true },
        ),
        num(
          "DrawDistance (CreateObject)",
          state.drawDistance,
          (v) => {
            state.drawDistance = v;
          },
          { min: "0", step: "10" },
        ),
      ),
      el(
        "div",
        { class: "studio-grid-3" },
        num("World ID", state.worldId, (v) => { state.worldId = v; }, { integer: true }),
        num("Interior ID", state.interiorId, (v) => { state.interiorId = v; }, { integer: true }),
        num("Player ID (streamer)", state.streamerPlayerId, (v) => { state.streamerPlayerId = v; }, { integer: true }),
        num(
          "Stream distance (negatif = static)",
          state.streamDistance,
          (v) => { state.streamDistance = v; },
          { step: "10" },
        ),
        num(
          "Draw distance (streamer)",
          state.streamerDrawDistance,
          (v) => { state.streamerDrawDistance = v; },
          { min: "0", step: "10" },
        ),
        num("Area ID", state.areaId, (v) => { state.areaId = v; }, { integer: true }),
        num("Priority", state.priority, (v) => { state.priority = v; }, { integer: true }),
      ),
      el(
        "div",
        { class: "studio-checks" },
        check("Komentar nama objek", state.comments, (v) => {
          state.comments = v;
        }),
        check("Komentar grup", state.groupComments, (v) => {
          state.groupComments = v;
        }),
        check("Lewati objek tak terlihat (skipInvisible)", state.skipInvisible, (v) => {
          state.skipInvisible = v;
        }),
      ),
      el("div", {
        class: "studio-export-summary",
        text:
          "Material tekstur+warna dan teks diekspor per slot (Set…Material/Set…MaterialText " +
          "per target, handle obj_<n> hanya untuk objek bermaterial); " +
          "collision belum didukung ekspor ini. " +
          "RemoveBuilding scene diekspor di bagian OnPlayerConnect (native per-player) " +
          "hanya pada scope semua objek. " +
          "Target player menulis playerid literal sesuai field di atas. " +
          "Header hasil ekspor memisahkan bagian #include dan bagian panggilan sesuai target " +
          "(OnGameModeInit, atau konteks player untuk target player).",
      }),
      folderRow,
      historyHost,
      issueHost,
      summary,
      warningHost,
      preview,
    );

    const actions = [
      el("button", { class: "btn", type: "button", text: "Tutup", onclick: () => handle.close() }),
      el("button", {
        class: "btn",
        type: "button",
        text: "Copy Pawn code",
        onclick: () => void copyText(preview.textContent ?? "", "Pawn code"),
      }),
      el("button", {
        class: "btn btn--accent",
        type: "button",
        text: "Export .pwn",
        onclick: () => {
          void (async () => {
            if (!lastResult) return;
            if (!(await applyFolderInput())) return;
            const fileName = `${safeFileName(sceneMeta?.name ?? sceneName)}.pwn`;
            try {
              const code = lastResult.code;
              const path = await exportWithOverwriteDialog(fileName, (name, ow, sz, ms) =>
                exportPawnFile(name, code, ow, sz, ms));
              if (path === null) {
                toast("Export dibatalkan, file lama tidak diubah.", "info");
                return;
              }
              lastExportPath = path;
              // P10-4 history: only a file actually written counts;
              // the cancelled-overwrite path above records nothing.
              if (sceneMeta && lastResult) {
                const fileName = path.split(/[\\/]/).pop() ?? path;
                exportHistory = await sceneExportHistoryRecord(
                  sceneMeta.id,
                  state.target,
                  lastResult.exported,
                  fileName,
                  path,
                ).catch(() => exportHistory);
                renderHistory();
              }
              refreshStatus();
              toast(`Export tersimpan: ${path}`, "ok");
            } catch (error) {
              toast(error instanceof Error ? error.message : String(error), "error");
            }
          })();
        },
      }),
    ];

    const handle = openModal({ title: "Export Pawn", body, actions, width: 840 });
    renderHistory();
    update();
  }

  // ----------------------------------------------------------------- toolbar
  function segButton(
    label: string,
    active: boolean,
    title: string,
    onClick: () => void,
    dataAttr?: string,
  ): HTMLButtonElement {
    return el("button", {
      class: active ? "seg seg--active" : "seg",
      type: "button",
      title,
      text: label,
      "aria-pressed": String(active),
      ...(dataAttr ? { [dataAttr]: "true" } : {}),
      onclick: onClick,
    });
  }

  function setMode(mode: GizmoMode): void {
    prefs.mode = mode;
    savePrefs(prefs);
    ensureStudio().setMode(mode);
    refreshToolbar();
  }

  function setSpace(space: TransformSpaceMode): void {
    prefs.space = space;
    savePrefs(prefs);
    ensureStudio().setSpace(space);
    refreshToolbar();
  }

  function snapNum(label: string, value: number, title: string, onCommit: (v: number) => void): HTMLElement {
    const input = el("input", {
      class: "input input--compact studio-snap-num",
      type: "number",
      step: "any",
      min: "0",
      value: String(value),
      title,
      "aria-label": title,
    });
    input.addEventListener("change", () => {
      const next = Number(input.value);
      if (Number.isFinite(next) && next > 0) {
        onCommit(next);
        savePrefs(prefs);
        applySnap();
      } else {
        input.value = String(value);
      }
    });
    return el("label", { class: "studio-inline-field" }, el("span", { class: "control-label", text: label }), input);
  }

  // P12-1 toggle helpers shared by header menus (former toolbar
  // segButtons). Each persists prefs and refreshes menu/strip state.
  function toggleSnap(): void {
    prefs.snapEnabled = !prefs.snapEnabled;
    savePrefs(prefs);
    applySnap();
    refreshToolbar();
  }
  function setPivotMode(mode: PivotMode): void {
    prefs.pivotMode = mode;
    savePrefs(prefs);
    if (modalTransform) applyModalPreview();
    refreshToolbar();
  }
  function toggleSurfaceSnap(): void {
    prefs.surfaceSnapEnabled = !prefs.surfaceSnapEnabled;
    savePrefs(prefs);
    applySnap();
    refreshToolbar();
  }
  function toggleGridFollow(): void {
    prefs.gridFollow = !prefs.gridFollow;
    savePrefs(prefs);
    ensureStudio().setGridFollow(prefs.gridFollow);
    refreshToolbar();
  }
  function toggleAutosave(): void {
    prefs.autosaveEnabled = !prefs.autosaveEnabled;
    savePrefs(prefs);
    if (!prefs.autosaveEnabled) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = 0;
    } else if (dirty) {
      scheduleAutosave();
    }
    refreshToolbar();
  }

  // P12-1 tool-rail active state: box/circle/measure modes and the
  // gizmo mode light their rail button (aria-pressed + accent).
  function syncToolRail(): void {
    const active = [
      boxSelectMode,
      circleSelectMode,
      !boxSelectMode && !circleSelectMode && !measureMode,
      prefs.mode === "translate",
      prefs.mode === "rotate",
      prefs.mode === "scale",
      false, // Grab is momentary (modal), never a sticky tool
      measureMode,
    ];
    toolRail.querySelectorAll<HTMLButtonElement>("[data-blender-tool]").forEach((btn, i) => {
      btn.classList.toggle("blender-tool-btn--active", Boolean(active[i]));
      btn.setAttribute("aria-pressed", String(Boolean(active[i])));
    });
  }

  // P12-1 slim tool-settings strip: only stateful settings that
  // need visible fields live here (snap values, grid size/step,
  // arrange axis/mode, camera bookmarks, jump-to-coordinate, draft
  // status). Every command button of the old five-row toolbar moved
  // to the header menus / tool rail / shortcuts; see
  // PHASE_12_TOOLBAR_REPORT.md for the full inventory.
  function refreshToolbar(): void {
    syncToolRail();
    refreshMenuStates();
    const gridSizeSel = el(
      "select",
      {
        class: "select select--compact",
        "aria-label": "Ukuran grid",
        title: "Ukuran grid (View > Grid untuk on/off)",
        onchange: (event: Event) => {
          prefs.gridSize = Number((event.target as HTMLSelectElement).value);
          savePrefs(prefs);
          ensureStudio().setGrid(prefs.gridVisible, prefs.gridSize, prefs.gridStep);
        },
      },
      ...[25, 50, 100, 200, 500].map((size) =>
        el("option", { value: String(size), text: `${size} m`, selected: size === prefs.gridSize }),
      ),
    );
    const gridStepSel = el(
      "select",
      {
        class: "select select--compact",
        "aria-label": "Skala grid",
        title: "Langkah grid",
        onchange: (event: Event) => {
          prefs.gridStep = Number((event.target as HTMLSelectElement).value);
          savePrefs(prefs);
          ensureStudio().setGrid(prefs.gridVisible, prefs.gridSize, prefs.gridStep);
        },
      },
      ...[0.5, 1, 2, 5, 10].map((step) =>
        el("option", { value: String(step), text: `${step} m`, selected: step === prefs.gridStep }),
      ),
    );
    // P9-3 arrangement settings (axis/mode); Align/Distribute/
    // Mirror/Array commands live in the Object menu.
    const axisSel = el(
      "select",
      {
        class: "select select--compact",
        "aria-label": "Sumbu penataan",
        title: "Sumbu GTA untuk align/distribute/mirror (Object menu)",
        onchange: (event: Event) => {
          arrangeAxis = (event.target as HTMLSelectElement).value as ArrangeAxis;
        },
      },
      ...(["x", "y", "z"] as ArrangeAxis[]).map((axis) =>
        el("option", { value: axis, text: axis.toUpperCase(), selected: axis === arrangeAxis }),
      ),
    );
    const alignModeSel = el(
      "select",
      {
        class: "select select--compact",
        "aria-label": "Mode align",
        title: "Target align dari posisi objek tidak terkunci",
        onchange: (event: Event) => {
          alignMode = (event.target as HTMLSelectElement).value as AlignMode;
        },
      },
      el("option", { value: "min", text: "Min", selected: alignMode === "min" }),
      el("option", { value: "center", text: "Tengah", selected: alignMode === "center" }),
      el("option", { value: "max", text: "Max", selected: alignMode === "max" }),
    );
    // P9-6 camera bookmarks + jump-to-coordinate. Jump field state
    // lives outside the DOM so strip rebuilds never eat typed values.
    const bookmarkSel = el(
      "select",
      {
        class: "select select--compact studio-bookmark-select",
        "aria-label": "Bookmark kamera",
        title: "Bookmark kamera scene ini",
        onchange: (event: Event) => {
          selectedBookmarkName = (event.target as HTMLSelectElement).value;
        },
      },
      ...(bookmarks.length > 0
        ? bookmarks.map((b) =>
            el("option", {
              value: b.name,
              text: `${b.name} (${fmtVec(b.target, 0)})`,
              selected: b.name === selectedBookmarkName,
            }),
          )
        : [el("option", { value: "", text: "Belum ada bookmark" })]),
    );
    const jumpInput = (label: string, key: "x" | "y" | "z"): HTMLElement => {
      const input = el("input", {
        class: "input input--compact studio-snap-num",
        type: "text",
        inputmode: "decimal",
        value: jumpFields[key],
        placeholder: label,
        title: `Koordinat GTA ${label} tujuan lompat`,
        "aria-label": `Koordinat ${label}`,
        "data-jump-field": key,
        oninput: (event: Event) => {
          jumpFields[key] = (event.target as HTMLInputElement).value;
        },
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === "Enter") jumpFromFields();
        },
      });
      return el("label", { class: "studio-inline-field" },
        el("span", { class: "control-label", text: label }), input);
    };
    const strip = el(
      "div",
      { class: "control-row studio-settings-strip", "data-settings-strip": "true" },
      el("span", { class: "control-label", text: "Pivot" }),
      segButton("Median", prefs.pivotMode === "median",
        "Pivot Median Point: rotate/scale modal multi mengelilingi titik median seleksi",
        () => setPivotMode("median"), "data-pivot-median"),
      segButton("Individual", prefs.pivotMode === "individual",
        "Pivot Individual Origins: rotate/scale modal tiap objek di originnya",
        () => setPivotMode("individual"), "data-pivot-individual"),
      el("span", { class: "studio-strip-sep" }),
      el("span", { class: "control-label", text: "Snap" }),
      segButton("Grid", prefs.snapEnabled,
        "Snap grid gizmo + modal G/R/S (Ctrl saat modal = toggle sementara; nilai POS/ROT/SCL di kanan)",
        () => toggleSnap(), "data-snap-grid"),
      segButton("Permukaan", prefs.surfaceSnapEnabled,
        "Snap permukaan scene/grid saat gizmo Move / grab modal horizontal (bukan tanah GTA asli)",
        () => toggleSurfaceSnap(), "data-snap-surface"),
      snapNum("POS", prefs.snapTranslate, "Snap posisi (unit); on/off di Object > Snap Gizmo", (v) => {
        prefs.snapTranslate = v;
      }),
      snapNum("ROT", prefs.snapRotate, "Snap rotasi (derajat)", (v) => {
        prefs.snapRotate = v;
      }),
      snapNum("SCL", prefs.snapScale, "Snap skala", (v) => {
        prefs.snapScale = v;
      }),
      el("span", { class: "studio-strip-sep" }),
      el("span", { class: "control-label", text: "Grid" }),
      el("label", { class: "studio-inline-field" }, el("span", { class: "control-label", text: "SIZE" }), gridSizeSel),
      el("label", { class: "studio-inline-field" }, el("span", { class: "control-label", text: "STEP" }), gridStepSel),
      el("span", { class: "studio-strip-sep" }),
      el("span", { class: "control-label", text: "Tata" }),
      axisSel,
      alignModeSel,
      el("span", { class: "studio-strip-sep" }),
      el("span", { class: "control-label", text: "Area" }),
      bookmarkSel,
      el("button", {
        class: "btn btn--ghost btn--compact",
        type: "button",
        text: "Ke Bookmark",
        title: "Pindahkan kamera persis ke bookmark terpilih",
        disabled: bookmarks.length === 0,
        onclick: () => {
          if (!goBookmark(selectedBookmarkName)) {
            toast("Pilih bookmark dulu", "info");
          }
        },
      }),
      el("button", {
        class: "btn btn--ghost btn--compact",
        type: "button",
        text: "+ Bookmark",
        title: "Simpan posisi + target kamera sekarang sebagai bookmark scene",
        onclick: () => {
          void (async () => {
            const name = await promptText({
              title: "Bookmark Kamera",
              label: "Nama area",
              value: defaultBookmarkName(bookmarks.map((b) => b.name)),
              confirmLabel: "Simpan Bookmark",
              validate: (v) => (v.trim() ? null : "Nama tidak boleh kosong"),
            });
            if (name !== null) await addBookmark(name);
          })();
        },
      }),
      el("button", {
        class: "btn btn--ghost btn--compact",
        type: "button",
        text: "Hapus Bookmark",
        title: "Hapus bookmark terpilih",
        disabled: bookmarks.length === 0,
        onclick: () => void deleteBookmark(selectedBookmarkName),
      }),
      el("span", { class: "studio-strip-sep" }),
      el("span", { class: "control-label", text: "Lompat" }),
      jumpInput("X", "x"),
      jumpInput("Y", "y"),
      jumpInput("Z", "z"),
      el("button", {
        class: "btn btn--ghost btn--compact",
        type: "button",
        text: "Lompat",
        title: "Pindahkan target kamera ke koordinat GTA X/Y/Z (sudut pandang tetap)",
        onclick: () => jumpFromFields(),
      }),
      el("span", { class: "studio-toolbar-spacer" }),
      el("span", {
        class: "panel-hint",
        text: lastAutosavedAt
          ? `draft ${formatTimestamp(lastAutosavedAt)}`
          : "draft —",
        title: "Autosave draft terakhir (bukan simpan manual); on/off di File > Autosave draft",
      }),
    );
    replace(toolbar, strip);
  }

  // ------------------------------------------------------------------ status
  function refreshSceneLabel(): void {
    const state = dirty
      ? "● belum disimpan"
      : sceneMeta
        ? `tersimpan ${formatTimestamp(sceneMeta.updatedAt)}`
        : "belum disimpan";
    sceneLabelEl.textContent = sceneMeta ? `${truncate(sceneMeta.name, 18)} · ${state}` : `${sceneName} · ${state}`;
    headerSceneEl.textContent = sceneLabelEl.textContent;
  }

  function refreshStatus(): void {
    const undoPart = history.canUndo() ? ` · undo: ${history.undoLabel()}` : "";
    const lockedCount = doc.items.filter((item) => item.locked).length;
    statusLeft.textContent = `${formatNumber(doc.items.length)} objek · ${formatNumber(doc.selection.size)} dipilih${lockedCount > 0 ? ` · 🔒 ${formatNumber(lockedCount)}` : ""}${removeBuildings.length > 0 ? ` · RemoveBuilding ${formatNumber(removeBuildings.length)}` : ""}${undoPart}`;

    const state = dirty
      ? "belum disimpan"
      : sceneMeta
        ? `tersimpan · ${formatTimestamp(sceneMeta.updatedAt)}`
        : "belum disimpan";
    let perf = "";
    if (studio) {
      const info = studio.rendererInfo();
      perf = ` · ${formatNumber(info.calls)} draw · ${formatNumber(info.triangles)} tri`;
      const memory = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
      if (memory && typeof memory.usedJSHeapSize === "number") {
        perf += ` · RAM ${formatBytes(memory.usedJSHeapSize)}`;
      }
    }
    const draftPart =
      dirty && lastAutosavedAt
        ? ` · draft autosave ${formatTimestamp(lastAutosavedAt)}`
        : "";
    statusCenter.textContent = modalTransform
      ? modalIndicator()
      : placementEntry
      ? `Mode letak ${placementEntry.entryName} · rotasi ${placementRotationDeg}° · klik letak, R rotasi, Esc selesai`
      : measureMode
        ? formatMeasureState({
            a: measureState?.a ?? null,
            b: measureState?.b ?? null,
          }) + (measureState?.hover && measureState?.label && !measureState?.b
            ? ` · pratinjau ${measureState.label}`
            : "")
      : circleSelectMode
        ? "Mode Circle Select · klik/seret menambah pivot di dalam lingkaran · Shift+seret mengurangi · roda mouse radius · Esc/klik kanan keluar"
      : boxSelectMode
        ? "Mode Box Select · seret kotak (pivot di dalam kotak; terkunci/tak terlihat dilewati) · Shift+seret menambah · Esc keluar"
      : `${sceneMeta ? sceneMeta.name : sceneName} · ${state}${draftPart}${perf}`;
    statusRight.textContent = lastExportPath ? `Export: ${lastExportPath}` : "Export: —";
    refreshSceneLabel();
  }

  function refreshAll(): void {
    refreshToolbar();
    refreshHierarchy();
    refreshInspector();
    refreshStatus();
  }

  // -------------------------------------------------------------- shortcuts
  function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return isTypingTag(target.tagName, target.isContentEditable);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (disposed) return;
    // B2: while the modal transform runs, its keys are consumed here
    // through the pure feedModalKey state machine (registry entries
    // escape-modal/modal-axis/modal-numeric/modal-confirm document
    // them for the help panel; no key runs two commands).
    if (modalTransform && !modalIsOpen() && !isTypingTarget(event.target)) {
      const result = feedModalKey(modalTransform.state, event.key, event.shiftKey, prefs.snapEnabled);
      if (result.handled) {
        event.preventDefault();
        modalTransform.state = result.state;
        if (result.action === "confirm") confirmModalTransform();
        else if (result.action === "cancel") cancelModalTransform();
        else applyModalPreview();
        return;
      }
    }
    // B5: while the pie menu is open its digit/letter/Esc/Q keys win;
    // typing and dialogs never reach here (pie cannot open over them,
    // and a dialog opening closes it via the outside-click handler).
    if (contextMenuEl && !modalIsOpen() && !isTypingTarget(event.target)) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeContextMenu();
        return;
      }
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) &&
          !(event.target instanceof HTMLElement && contextMenuEl.contains(event.target))) {
        event.preventDefault();
        const buttons = [...contextMenuEl.querySelectorAll<HTMLButtonElement>(".blender-context-item")];
        const next = nextMenuIndex(buttons.map((b) => !b.disabled), -1, event.key === "ArrowUp" ? "End" : "Home");
        if (next >= 0) buttons[next].focus();
        return;
      }
    }
    if (pieMenuState && !modalIsOpen() && !isTypingTarget(event.target)) {
      const key = event.key.toLowerCase();
      if (key === "escape" || key === "q" || key === "~") {
        event.preventDefault();
        closePieMenu();
        return;
      }
      const entry = pieItemForKey(pieMenuState.model, event.key);
      if (entry && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        runPieMenuAction(entry.id);
        return;
      }
    }
    // P10-7: dispatch comes from the SHORTCUTS registry, the same list
    // the help panel renders. Guards (modal blocks everything, typing
    // only allows Ctrl+S, placement Esc/R win) live in matchShortcut.
    const id = matchShortcut(event, {
      modalOpen: modalIsOpen(),
      typing: isTypingTarget(event.target),
      placement: placementEntry !== null,
      boxSelect: boxSelectMode,
      circleSelect: circleSelectMode,
      measure: measureMode,
      modalReady: modalReady(),
      modalTransform: modalTransform !== null,
    });
    if (!id) return;
    switch (id) {
      case "save":
        event.preventDefault();
        void saveScene();
        return;
      case "escape-placement":
        event.preventDefault();
        void cancelPlacement();
        return;
      case "placement-rotate":
        event.preventDefault();
        rotatePlacement(event.shiftKey ? -1 : 1);
        return;
      case "undo":
        event.preventDefault();
        history.undo();
        return;
      case "redo":
      case "redo-alt":
        event.preventDefault();
        history.redo();
        return;
      case "duplicate":
        event.preventDefault();
        duplicateSelection();
        return;
      case "copy":
        event.preventDefault();
        copySelection();
        return;
      case "paste-in-place":
        event.preventDefault();
        pasteClipboard("in-place");
        return;
      case "paste-at-camera":
        event.preventDefault();
        pasteClipboard("at-camera");
        return;
      case "group":
        event.preventDefault();
        groupSelection();
        return;
      case "ungroup":
        event.preventDefault();
        ungroupSelection();
        return;
      case "select-all":
        event.preventDefault();
        selectIds(doc.items.filter((item) => !item.locked).map((item) => item.instanceId));
        return;
      case "delete":
      case "delete-backspace":
      case "delete-x":
        event.preventDefault();
        void deleteSelectionWithConfirm();
        return;
      case "duplicate-grab":
        event.preventDefault();
        duplicateAndGrab();
        return;
      case "move-collection":
        event.preventDefault();
        moveSelectionToCollection();
        return;
      case "add-menu":
        event.preventDefault();
        openAddAssetMenu();
        return;
      case "rename-f2": {
        event.preventDefault();
        const only = selectedIds()[0];
        if (only) void renameItem(only);
        else toast("Pilih satu objek untuk rename (F2)", "info");
        return;
      }
      case "join-group":
        event.preventDefault();
        groupSelection();
        return;
      case "separate-group":
        event.preventDefault();
        ungroupSelection();
        return;
      case "escape-box-select":
        event.preventDefault();
        ensureStudio().cancelBoxDrag();
        setBoxSelectMode(false);
        return;
      case "select-all-blender":
        event.preventDefault();
        selectAllBlender();
        return;
      case "deselect-all":
        event.preventDefault();
        selectIds([]);
        return;
      case "box-select-mode":
        event.preventDefault();
        setBoxSelectMode(!boxSelectMode);
        return;
      case "circle-select-mode":
        event.preventDefault();
        setCircleSelectMode(!circleSelectMode);
        return;
      case "escape-circle-select":
        event.preventDefault();
        ensureStudio().cancelCircleSelect();
        circleSelectMode = false;
        refreshToolbar();
        refreshStatus();
        return;
      case "unhide-all":
        event.preventDefault();
        unhideAll();
        return;
      case "hide-unselected":
        event.preventDefault();
        hideUnselected();
        return;
      case "escape-measure":
        event.preventDefault();
        setMeasureMode(false);
        return;
      case "escape-clear-selection":
        selectIds([]);
        return;
      case "toggle-visibility":
        event.preventDefault();
        toggleVisibilitySelection();
        return;
      case "toggle-lock":
        event.preventDefault();
        lockSelection();
        return;
      case "nudge":
        // Ctrl/Meta+arrow stays with the OS/browser (registry mod:false);
        // Shift/Alt are the coarse/fine modifiers read by nudgeSelection.
        if (nudgeSelection(event)) event.preventDefault();
        return;
      case "modal-grab":
        event.preventDefault();
        startModalTransform("grab");
        return;
      case "modal-rotate":
        event.preventDefault();
        startModalTransform("rotate");
        return;
      case "modal-scale":
        event.preventDefault();
        startModalTransform("scale");
        return;
      case "escape-modal":
        event.preventDefault();
        cancelModalTransform();
        return;
      case "modal-axis":
      case "modal-numeric":
      case "modal-confirm":
        // Consumed by the modal intercept above; unreachable in
        // practice, kept so the switch stays exhaustive over ids.
        event.preventDefault();
        return;
      case "gizmo-translate":
        setMode("translate");
        return;
      case "gizmo-rotate":
        setMode("rotate");
        return;
      case "gizmo-scale":
        setMode("scale");
        return;
      case "frame-selection":
        ensureStudio().frameSelection();
        return;
      case "view-front":
        event.preventDefault();
        ensureStudio().setViewPreset("front");
        return;
      case "view-right":
        event.preventDefault();
        ensureStudio().setViewPreset("right");
        return;
      case "view-top":
        event.preventDefault();
        ensureStudio().setViewPreset("top");
        return;
      case "view-ortho-toggle":
        event.preventDefault();
        ensureStudio().toggleOrthographic();
        refreshStatus();
        return;
      case "view-focus-selected":
        event.preventDefault();
        focusSelectedView();
        return;
      case "view-frame-all":
        event.preventDefault();
        ensureStudio().frameAll();
        return;
      case "pie-menu":
      case "pie-menu-tilde":
        event.preventDefault();
        openPieMenuAt();
        return;
      case "help":
        event.preventDefault();
        openShortcutsDialog();
        return;
    }
  }
  window.addEventListener("keydown", onKeyDown);

  // Drag library -> viewport (P9-5): dragover moves the ghost, drop
  // places once and exits placement. The entry travels in the
  // DataTransfer so a drop works even without dragstart state.
  function libraryEntryFromDrag(event: DragEvent): LibraryEntry | null {
    const raw = event.dataTransfer?.getData("application/x-gtoe-library-entry");
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<LibraryEntry>;
        if (parsed && typeof parsed.entryName === "string" && parsed.entryName) {
          return {
            entryName: parsed.entryName,
            modelId: typeof parsed.modelId === "number" ? parsed.modelId : null,
            modelName: typeof parsed.modelName === "string" ? parsed.modelName : "",
            section: typeof parsed.section === "string" ? parsed.section : null,
            sizeBytes: typeof parsed.sizeBytes === "number" ? parsed.sizeBytes : 0,
          };
        }
      } catch {
        // fall through to placement state
      }
    }
    return placementEntry;
  }
  const onViewportDragOver = (event: DragEvent): void => {
    if (!placementEntry && !event.dataTransfer?.types.includes("application/x-gtoe-library-entry")) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    ensureStudio().updatePlacementAt(event.clientX, event.clientY);
  };
  const onViewportDrop = (event: DragEvent): void => {
    const entry = libraryEntryFromDrag(event);
    if (!entry) return;
    event.preventDefault();
    // Capture the hit at drop-event time, before any await: starting
    // placement (drop without a preceding dragstart) re-renders the
    // library/bar and loads the ghost template, and the camera/layout
    // may settle meanwhile, so raycasting the stale client coords
    // afterwards lands offset from where the user actually dropped
    // (Windows validation: ~0.3 GTA units). Snap is refreshed from
    // prefs first so a not-yet-started placement cannot use a stale
    // snap step.
    const studio = ensureStudio();
    studio.setPlacementSnap(placementSnapStep());
    const hit = studio.placementPointAt(event.clientX, event.clientY);
    void (async () => {
      if (placementEntry?.entryName !== entry.entryName) await startPlacement(entry);
      if (hit) await commitPlacement(hit);
      await cancelPlacement();
    })();
  };
  viewportHost.addEventListener("dragover", onViewportDragOver);
  viewportHost.addEventListener("drop", onViewportDrop);

  // B4 context menu: right click without drag opens it; right-drag
  // keeps panning (OrbitControls owns the drag, we only observe).
  // Modal transform right-click cancels the modal (B2) and placement/
  // box/circle/measure modes keep their own right-button meaning.
  const onViewportPointerDown = (event: PointerEvent): void => {
    if (event.button === 0) closeContextMenu();
    if (event.button !== 2) return;
    rightDownAt = { x: event.clientX, y: event.clientY };
  };
  const onViewportPointerUp = (event: PointerEvent): void => {
    if (event.button !== 2) return;
    const down = rightDownAt;
    rightDownAt = null;
    if (modalTransform || placementEntry || boxSelectMode || circleSelectMode || measureMode) return;
    if (modalIsOpen()) return;
    if (!isContextMenuClick(down, { x: event.clientX, y: event.clientY })) return;
    openContextMenuAt(event.clientX, event.clientY);
  };
  const onViewportContextMenu = (event: Event): void => {
    event.preventDefault();
  };
  const onDocumentPointerDown = (event: PointerEvent): void => {
    if (contextMenuEl && !contextMenuEl.contains(event.target as Node)) {
      closeContextMenu();
    }
    if (pieMenuEl && !pieMenuEl.contains(event.target as Node)) {
      closePieMenu();
    }
  };
  viewportHost.addEventListener("pointermove", (event: PointerEvent) => {
    lastViewportPointer = { x: event.clientX, y: event.clientY };
  });
  viewportHost.addEventListener("pointerdown", onViewportPointerDown);
  viewportHost.addEventListener("pointerup", onViewportPointerUp);
  viewportHost.addEventListener("contextmenu", onViewportContextMenu);
  document.addEventListener("pointerdown", onDocumentPointerDown, true);

  // ------------------------------------------- model custom + collision
  /**
   * Folder model custom (di)muat: objek scene ber-ID negatif yang
   * cocok newid harus dirender ulang dari payload custom. Template
   * Studio3D di-cache per entryName dan tidak ada API publik untuk
   * membuangnya (src/three/studio.ts di luar cakupan fitur ini),
   * jadi entri cache entry terkait dibuang lewat akses terproteksi
   * lalu item ditambah ulang; seleksi dokumen tidak berubah.
   */
  function refreshCustomVisuals(models: CustomModelInfo[]): void {
    const newIds = new Set(
      models.map((m) => m.newId).filter((id): id is number => id !== null),
    );
    const dffNames = new Set(
      models.map((m) => (m.dffFile.split(/[\\/]/).pop() ?? "").toLowerCase()),
    );
    const affected = doc.items.filter(
      (item) =>
        item.modelId !== null &&
        item.modelId < 0 &&
        (newIds.has(item.modelId) ||
          dffNames.has((item.entryName.split(/[\\/]/).pop() ?? "").toLowerCase())),
    );
    if (affected.length === 0) return;
    const s = ensureStudio();
    const selection = Array.from(doc.selection);
    for (const item of affected) s.removeItem(item.instanceId);
    try {
      const internals = s as unknown as {
        templates?: Map<string, unknown>;
        templatePromises?: Map<string, unknown>;
      };
      for (const entryName of new Set(affected.map((item) => item.entryName))) {
        internals.templates?.delete(entryName);
        internals.templatePromises?.delete(entryName);
      }
    } catch {
      // Tanpa evict, template lama (placeholder/GTA) tetap tampil;
      // muat ulang aplikasi setelah folder dimuat untuk memaksa.
    }
    s.flushInstanced();
    for (const item of affected) s.addItem(item);
    s.setSelection(selection);
    refreshHierarchy();
    refreshInspector();
    refreshStatus();
  }

  customPanel = new CustomModelsPanel({
    viewportHost,
    getItems: () => doc.items,
    getSelectedItem: () => doc.selectedItems()[0] ?? null,
    selectItem: (id: string) => {
      selectIds([id]);
      refreshHierarchy(id);
      refreshInspector();
      refreshStatus();
    },
    cameraInfo: () => (studio ? studio.cameraInfo() : null),
    confirm: (options) => confirmAction(options),
    toast: (text, tone) => toast(text, tone ?? "info"),
    onModelsLoaded: (models) => refreshCustomVisuals(models),
  });
  leftPane.appendChild(customPanel.element);
  applyPanelLayout();

  // ------------------------------------------------------------- debug hook
  function patchTransform(id: string, patch: Partial<TransformValues>, label: string): boolean {
    const item = doc.get(id);
    if (!item || item.locked) return false;
    const before = transformOf(item);
    const after: TransformValues = { ...before, ...patch };
    if (after.sx === 0 || after.sy === 0 || after.sz === 0) return false;
    if (transformEquals(before, after)) return true;
    history.execute(new TransformCommand(doc, [{ id, before, after }], label));
    return true;
  }

  const debugApi = {
    ready: () => !disposed,
    state: () => ({
      sceneId: sceneMeta?.id ?? null,
      sceneName: sceneMeta?.name ?? sceneName,
      dirty,
      objectCount: doc.items.length,
      selected: selectedIds(),
      canUndo: history.canUndo(),
      canRedo: history.canRedo(),
      templates: studio ? studio.templateCount() : 0,
      mode: prefs.mode,
      space: prefs.space,
      snap: prefs.snapEnabled,
      grid: {
        visible: prefs.gridVisible,
        size: prefs.gridSize,
        step: prefs.gridStep,
        follow: prefs.gridFollow,
      },
      bookmarks: bookmarks.map((b) => ({ ...b })),
      removeBuildings: removeBuildings.map((e) => ({ ...e })),
      autosave: { enabled: prefs.autosaveEnabled, lastAutosavedAt },
    }),
    items: () => doc.items.map(rowFromItem),
    // P10-6/P10-7 introspection/control for validation.
    libraryInfo: () => ({
      tab: libState.tab,
      query: libState.query,
      offset: libState.offset,
      total: libState.total,
      queryMs: libState.queryMs,
      filters: { ...libState.filters },
      categoryFacets: libState.categoryFacets.map((f) => ({ ...f })),
      sectionFacets: libState.sectionFacets.map((f) => ({ ...f })),
      items: libState.items.map((e) => ({ ...e })),
      favorites: libState.favorites.length,
      recent: libState.recent.length,
    }),
    setLibrarySearch: async (
      query: string,
      filters?: Partial<LibrarySearchFilters>,
    ) => {
      libState.tab = "objects";
      libState.query = query;
      libSearch.value = query;
      if (filters) Object.assign(libState.filters, filters);
      libState.offset = 0;
      await loadLibrary();
      return debugApi.libraryInfo();
    },
    shortcutsInfo: () => ({
      shortcuts: SHORTCUTS.map((d) => ({ id: d.id, keys: d.keys, label: d.label, group: d.group })),
      timeline: history.timeline(),
    }),
    openShortcutsDialog: () => openShortcutsDialog(),
    historyTimeline: () => history.timeline(),
    jumpHistory: (position: number) => {
      const moved = history.jumpTo(position);
      return { moved, timeline: history.timeline() };
    },
    addObject: async (
      entryName: string,
      opts?: { modelId?: number | null; modelName?: string; at?: [number, number, number] },
    ) => {
      const entry: LibraryEntry = {
        entryName,
        modelId: opts?.modelId ?? null,
        modelName: opts?.modelName ?? entryName.replace(/\.dff$/i, ""),
        section: null,
        sizeBytes: 0,
      };
      return addEntryToScene(entry, opts?.at);
    },
    addMany: async (entryName: string, count: number, opts?: { modelId?: number | null; spacing?: number }) => {
      if (count <= 0) return [];
      const spacing = opts?.spacing ?? 6;
      const stem = entryName.replace(/\.dff$/i, "");
      const cols = Math.ceil(Math.sqrt(count));
      const rows = Math.ceil(count / cols);
      const taken = new Set(doc.items.map((it) => it.instanceName.toLowerCase()));
      let counter = 1;
      const nextName = (): string => {
        while (taken.has(`${stem} ${counter}`.toLowerCase())) counter += 1;
        const name = `${stem} ${counter}`;
        taken.add(name.toLowerCase());
        counter += 1;
        return name;
      };
      const base = doc.items.length;
      const entries: IndexedItem[] = [];
      for (let i = 0; i < count; i += 1) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const item: SceneItem = {
          instanceId: newInstanceId(),
          instanceName: nextName(),
          entryName,
          modelId: opts?.modelId ?? null,
          modelName: stem,
          x: Math.round((col - (cols - 1) / 2) * spacing * 100) / 100,
          y: Math.round((row - (rows - 1) / 2) * spacing * 100) / 100,
          z: 0,
          rx: 0,
          ry: 0,
          rz: 0,
          sx: 1,
          sy: 1,
          sz: 1,
          visible: true,
          locked: false,
          group: "",
          materials: [],
        };
        entries.push({ item, index: base + i });
      }
      history.execute(new AddItemsCommand(doc, entries));
      return entries.map((e) => e.item.instanceId);
    },
    select: (ids: string[]) => selectIds(ids),
    transform: (id: string, patch: Partial<TransformValues>) => patchTransform(id, patch, "Debug transform"),
    // P9-2 advanced transform introspection/control for validation.
    transformInfo: () => {
      const selected = doc.selectedItems();
      const common = commonTransformValues(selected);
      return {
        selected: selectedIds(),
        relativePosMode,
        uniformScale: prefs.uniformScale,
        snapTranslate: prefs.snapTranslate,
        common: Object.fromEntries(
          Object.entries(common).map(([k, v]) => [k, { mixed: v.mixed, value: v.value }]),
        ),
        fields: TRANSFORM_FIELDS.map((field) => {
          const input = inspectorInputs[field.key];
          return {
            key: field.key,
            value: input ? input.value : null,
            placeholder: input ? input.placeholder : null,
            mixed: input ? input.classList.contains("studio-num--mixed") : null,
          };
        }),
      };
    },
    setRelativePosMode: (enabled: boolean) => {
      relativePosMode = enabled && doc.selection.size > 1;
      refreshInspector();
      return debugApi.transformInfo();
    },
    setUniformScale: (enabled: boolean) => {
      prefs.uniformScale = enabled;
      savePrefs(prefs);
      refreshInspector();
      return debugApi.transformInfo();
    },
    commitTransformField: (key: keyof TransformValues, raw: string) => {
      const input = inspectorInputs[key];
      if (!input) return false;
      input.value = raw;
      commitTransformField(key, input);
      return true;
    },
    resetTransformPart: (part: TransformPart) => {
      resetTransformPart(part);
      return debugApi.transformInfo();
    },
    nudge: (key: string, modifiers?: { shiftKey?: boolean; altKey?: boolean }) =>
      nudgeSelection({
        key,
        shiftKey: modifiers?.shiftKey ?? false,
        altKey: modifiers?.altKey ?? false,
      } as KeyboardEvent),
    // Blender B2 modal transform hooks: drive the real handlers.
    startModalTransform: (mode: ModalMode) => startModalTransform(mode),
    modalTransformInfo: () => modalTransformInfo(),
    feedModalKey: (key: string, modifiers?: { shiftKey?: boolean }) => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        key,
        shiftKey: modifiers?.shiftKey ?? false,
        bubbles: true,
        cancelable: true,
      }));
      return modalTransformInfo();
    },
    confirmModalTransform: () => confirmModalTransform(),
    // P12-2/P12-3 pivot + modal snap introspection/control.
    pivotSnapInfo: () => ({
      pivotMode: prefs.pivotMode,
      snapEnabled: prefs.snapEnabled,
      snapTranslate: prefs.snapTranslate,
      snapRotate: prefs.snapRotate,
      snapScale: prefs.snapScale,
      surfaceSnapEnabled: prefs.surfaceSnapEnabled,
      modal: modalTransformInfo(),
      strip: {
        pivotMedian: Boolean(toolbar.querySelector("[data-pivot-median].seg--active")),
        pivotIndividual: Boolean(toolbar.querySelector("[data-pivot-individual].seg--active")),
        snapGrid: Boolean(toolbar.querySelector("[data-snap-grid].seg--active")),
        snapSurface: Boolean(toolbar.querySelector("[data-snap-surface].seg--active")),
      },
    }),
    setPivotMode: (mode: PivotMode) => {
      setPivotMode(mode);
      return debugApi.pivotSnapInfo();
    },
    setSnapValues: (translate: number, rotate: number, scale: number) => {
      if (translate > 0) prefs.snapTranslate = translate;
      if (rotate > 0) prefs.snapRotate = rotate;
      if (scale > 0) prefs.snapScale = scale;
      savePrefs(prefs);
      applySnap();
      refreshToolbar();
      return debugApi.pivotSnapInfo();
    },
    cancelModalTransform: () => cancelModalTransform(),
    duplicateSelected: () => duplicateSelection(),
    // P10-2/P10-3 clipboard + box select introspection for validation.
    clipboardInfo: () => ({
      count: clipboardCount(),
      payload: getClipboard(),
      boxSelectMode,
      studioBox: studio ? studio.boxSelectInfo() : null,
    }),
    copySelected: () => copySelection(),
    pasteClipboard: (mode: PasteMode = "in-place") => pasteClipboard(mode),
    // P10-11 template introspection/control for validation.
    templateInfo: async () => {
      const templates = await groupTemplateList();
      return templates.map((row) => ({
        id: row.id,
        name: row.name,
        objectCount: row.objectCount,
        payload: parseTemplatePayload(row.payloadJson),
      }));
    },
    saveTemplate: (name: string) => saveSelectionAsTemplate(name),
    insertTemplate: (id: number, mode: PasteMode = "at-camera") =>
      insertTemplate(id, mode),
    renameTemplate: (id: number, name: string) => groupTemplateRename(id, name),
    deleteTemplate: (id: number) => groupTemplateDelete(id),
    openTemplatesDialog: () => openTemplatesDialog(),
    setBoxSelectMode: (on: boolean) => {
      setBoxSelectMode(on);
      return debugApi.clipboardInfo();
    },
    // B3 selection/view hooks: drive the real handlers.
    circleSelectInfo: () => ({
      circleSelectMode,
      studio: studio ? studio.circleSelectInfo() : null,
      selected: selectedIds(),
      viewport: studio ? studio.viewportInfo() : null,
    }),
    setCircleSelectMode: (on: boolean) => {
      setCircleSelectMode(on);
      return debugApi.circleSelectInfo();
    },
    setCircleRadius: (radius: number) => {
      prefs.circleRadius = ensureStudio().setCircleRadius(radius).radius;
      savePrefs(prefs);
      return debugApi.circleSelectInfo();
    },
    applyCircleAt: (x: number, y: number, remove = false) => {
      ensureStudio().applyCircleAt(x, y, remove);
      return debugApi.circleSelectInfo();
    },
    cameraInfo: () => (studio ? studio.cameraInfo() : null),
    viewportInfo: () => (studio ? studio.viewportInfo() : null),
    setViewPreset: (preset: "front" | "right" | "top") => {
      ensureStudio().setViewPreset(preset);
      return debugApi.cameraInfo();
    },
    setOrthographic: (on: boolean) => {
      ensureStudio().setOrthographic(on);
      return debugApi.cameraInfo();
    },
    frameAll: () => {
      const ok = ensureStudio().frameAll();
      return { ok, camera: debugApi.cameraInfo() };
    },
    focusSelected: () => {
      const ok = ensureStudio().focusSelected();
      return { ok, camera: debugApi.cameraInfo() };
    },
    pressKey: (key: string, modifiers?: {
      shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean; code?: string;
    }) => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        key,
        code: modifiers?.code ?? "",
        shiftKey: modifiers?.shiftKey ?? false,
        altKey: modifiers?.altKey ?? false,
        ctrlKey: modifiers?.ctrlKey ?? false,
        bubbles: true,
        cancelable: true,
      }));
      return {
        selected: selectedIds(),
        circle: debugApi.circleSelectInfo(),
        camera: debugApi.cameraInfo(),
      };
    },
    projectedPivots: () => (studio ? studio.projectedPivots() : []),
    // P10-12 measurement introspection/control for validation.
    measurementInfo: () => ({
      measureMode,
      studio: studio ? studio.measureInfo() : null,
      viewport: studio ? studio.viewportInfo() : null,
      statusText: statusCenter.textContent,
      selected: selectedIds(),
      canUndo: history.canUndo(),
      canRedo: history.canRedo(),
      objectCount: doc.items.length,
      dirty,
    }),
    setMeasureMode: (on: boolean) => {
      setMeasureMode(on);
      return debugApi.measurementInfo();
    },
    clearMeasurement: () => {
      if (studio) measureState = studio.clearMeasurement();
      refreshStatus();
      return debugApi.measurementInfo();
    },
    measurePointAt: (clientX: number, clientY: number) =>
      studio ? studio.measurePointAt(clientX, clientY) : null,
    commitMeasureHit: (hit: MeasureHit) => {
      if (studio) measureState = studio.commitMeasureHit(hit);
      refreshStatus();
      return debugApi.measurementInfo();
    },
    // P9-5 placement introspection/control for validation.
    placementInfo: () => ({
      active: placementEntry !== null,
      entryName: placementEntry?.entryName ?? null,
      rotationDeg: placementRotationDeg,
      placedCount: placementCount,
      snapStep: placementSnapStep(),
      hit: placementHit,
      studio: studio ? studio.placementInfo() : null,
      barVisible: !placementBar.hidden,
      barText: placementBar.textContent,
    }),
    startPlacement: async (
      entryName: string,
      opts?: { modelId?: number | null; modelName?: string },
    ) => {
      await startPlacement({
        entryName,
        modelId: opts?.modelId ?? null,
        modelName: opts?.modelName ?? entryName.replace(/\.dff$/i, ""),
        section: null,
        sizeBytes: 0,
      });
      return debugApi.placementInfo();
    },
    cancelPlacement: async () => {
      await cancelPlacement();
      return debugApi.placementInfo();
    },
    rotatePlacement: (direction: 1 | -1 = 1) => {
      rotatePlacement(direction);
      return debugApi.placementInfo();
    },
    placementPointAt: (clientX: number, clientY: number) =>
      studio ? studio.placementPointAt(clientX, clientY) : null,
    updatePlacementAt: (clientX: number, clientY: number) =>
      studio ? studio.updatePlacementAt(clientX, clientY) : null,
    clientPointForGta: (point: [number, number, number]) =>
      studio ? studio.clientPointForGta(point) : null,
    setSnap: (enabled: boolean, translate?: number) => {
      prefs.snapEnabled = enabled;
      if (translate !== undefined && translate > 0) prefs.snapTranslate = translate;
      savePrefs(prefs);
      applySnap();
      refreshToolbar();
      return debugApi.placementInfo();
    },
    replaceModel: async (
      ids: string[],
      entryName: string,
      opts?: { modelId?: number | null; modelName?: string; materialCount?: number | null },
    ) =>
      replaceModelForItems(
        ids,
        {
          entryName,
          modelId: opts?.modelId ?? null,
          modelName: opts?.modelName ?? entryName.replace(/\.dff$/i, ""),
          section: null,
          sizeBytes: 0,
        },
        opts && "materialCount" in opts ? opts.materialCount : undefined,
      ),
    openReplaceModelDialog: () => openReplaceModelDialog(),
    // P9-3 arrangement introspection/control for validation. The
    // ids-taking variants feed explicit items (including locked ones)
    // into the pure builders so validation can prove locked items are
    // excluded from both the changes and the reference values.
    arrangeInfo: () => ({ axis: arrangeAxis, alignMode, selected: selectedIds() }),
    setArrangeAxis: (axis: ArrangeAxis) => {
      arrangeAxis = axis;
      refreshToolbar();
      return debugApi.arrangeInfo();
    },
    setAlignMode: (mode: AlignMode) => {
      alignMode = mode;
      refreshToolbar();
      return debugApi.arrangeInfo();
    },
    // P10-8 surface tools introspection/control for validation. The
    // ids variant feeds explicit items (including locked) into the
    // same drop path so locked-skip can be proven.
    surfaceInfo: () => ({
      surfaceSnapEnabled: prefs.surfaceSnapEnabled,
      studio: studio ? studio.surfaceSnapInfo() : null,
      viewport: studio ? studio.viewportInfo() : null,
    }),
    setSurfaceSnap: (enabled: boolean) => {
      prefs.surfaceSnapEnabled = enabled;
      savePrefs(prefs);
      applySnap();
      refreshToolbar();
      return debugApi.surfaceInfo();
    },
    dropToSurface: () => dropSelectionToSurface(),
    dropItemsToSurface: (ids: string[]) =>
      dropItemsToSurface(
        ids
          .map((id) => doc.get(id))
          .filter((item): item is SceneItem => item !== undefined),
      ),
    surfaceHitsBelow: (x: number, y: number, z: number, excludeIds: string[] = []) =>
      studio ? studio.surfaceHitsBelow(x, y, z, excludeIds) : [],
    alignSelected: () => {
      alignSelection();
      return debugApi.arrangeInfo();
    },
    distributeSelected: () => {
      distributeSelection();
      return debugApi.arrangeInfo();
    },
    mirrorSelected: () => {
      mirrorSelection();
      return debugApi.arrangeInfo();
    },
    arraySelected: (
      count: number,
      offset: { x: number; y: number; z: number },
      rotationOffset?: { rx: number; ry: number; rz: number },
    ) => arraySelectionWith(count, offset, rotationOffset ?? { rx: 0, ry: 0, rz: 0 }),
    arrangePreview: (
      kind: "align" | "distribute" | "mirror" | "array",
      ids: string[],
      opts?: {
        axis?: ArrangeAxis;
        mode?: AlignMode;
        count?: number;
        offset?: { x: number; y: number; z: number };
        rotationOffset?: { rx: number; ry: number; rz: number };
      },
    ) => {
      const items = ids
        .map((id) => doc.get(id))
        .filter((item): item is SceneItem => Boolean(item));
      const axis = opts?.axis ?? arrangeAxis;
      if (kind === "array") {
        const result = buildArrayCopies(items, {
          count: opts?.count ?? 1,
          offset: opts?.offset ?? { x: 0, y: 0, z: 0 },
          rotationOffset: opts?.rotationOffset,
        });
        return {
          copies: result.copies,
          usedIds: result.usedIds,
          lockedSkippedIds: result.lockedSkippedIds,
          error: result.error,
        };
      }
      const result =
        kind === "align"
          ? buildAlignChanges(items, axis, opts?.mode ?? alignMode)
          : kind === "distribute"
            ? buildDistributeChanges(items, axis)
            : buildMirrorChanges(items, axis);
      return {
        changes: result.changes,
        usedIds: result.usedIds,
        lockedSkippedIds: result.lockedSkippedIds,
        reference: result.reference,
      };
    },
    materials: (id: string) => {
      const item = doc.get(id);
      return item ? cloneMaterials(item.materials) : null;
    },
    setMaterials: (id: string, materials: MaterialSlot[]) => {
      const item = doc.get(id);
      if (!item || item.locked) return false;
      const errors = validateMaterials(materials);
      if (errors.length > 0) return false;
      commitMaterials(item, cloneMaterials(materials), `Set material ${item.instanceName}`);
      return true;
    },
    deleteSelected: () => deleteSelection(),
    groupSelected: () => groupSelection(),
    ungroupSelected: () => ungroupSelection(),
    rename: (id: string, name: string) => {
      const item = doc.get(id);
      if (!item || item.locked || !name.trim()) return false;
      history.execute(new RenameCommand(doc, id, item.instanceName, name.trim()));
      return true;
    },
    toggleVisible: (id: string) => toggleVisibility(id),
    toggleLock: (id: string) => toggleLock(id),
    setLocked: (ids: string[], locked: boolean) => setLocked(ids, locked),
    lockSelected: () => lockSelection(),
    toggleGroupLock: (group: string) => toggleGroupLock(group),
    // P9-4 advanced groups introspection/control for validation.
    groupInfo: () => ({
      groups: groupSummaries(doc.items),
      collapsedGroups: Array.from(collapsedGroups),
      order: doc.items.map((item) => item.instanceId),
      selected: selectedIds(),
    }),
    renameGroup: (group: string, name: string) => renameGroup(group, name),
    toggleGroupCollapsed: (group: string) => {
      toggleGroupCollapsed(group);
      return debugApi.groupInfo();
    },
    setGroupCollapsed: (group: string, collapsed: boolean) => {
      if (collapsed) collapsedGroups.add(group);
      else collapsedGroups.delete(group);
      refreshHierarchy();
      return debugApi.groupInfo();
    },
    selectGroup: (group: string) => {
      selectGroup(group);
      return debugApi.groupInfo();
    },
    toggleGroupVisibility: (group: string) => toggleGroupVisibility(group),
    duplicateGroup: (group: string) => duplicateGroup(group),
    deleteGroup: (group: string) => deleteGroup(group),
    ungroupGroup: (group: string) => ungroupGroup(group),
    // P10-10 nested groups introspection/control for validation.
    nestGroup: (group: string, parentPath: string) => nestGroup(group, parentPath),
    promoteGroup: (group: string) => promoteGroup(group),
    groupSelectedInto: (parentPath: string) => groupSelection(parentPath),
    moveItemInHierarchy: (
      draggedId: string,
      target: { itemId: string } | { group: string },
      position: DropPosition,
    ) => moveItemInHierarchy(draggedId, target, position),
    moveGroupInHierarchy: (
      group: string,
      target: { group: string } | { itemId: string },
      position: DropPosition,
    ) => moveGroupInHierarchy(group, target, position),
    hierarchyFilter: () => ({ ...hierarchyFilter }),
    setHierarchyFilter: (patch: Partial<HierarchyFilter>) => {
      if (patch.query !== undefined) {
        hierarchyFilter.query = patch.query;
        hierarchySearch.value = patch.query;
      }
      if (patch.visibleOnly !== undefined) hierarchyFilter.visibleOnly = patch.visibleOnly;
      if (patch.lockedOnly !== undefined) hierarchyFilter.lockedOnly = patch.lockedOnly;
      syncHierarchyFilterButtons();
      refreshHierarchy();
      return debugApi.hierarchyInfo();
    },
    // P9-6 environment introspection/control for validation.
    environmentInfo: () => ({
      bookmarks: bookmarks.map((b) => ({ ...b })),
      selectedBookmarkName,
      camera: studio ? studio.cameraStateGta() : null,
      grid: studio ? studio.gridInfo() : null,
      viewport: studio ? studio.viewportInfo() : null,
      gridFollow: prefs.gridFollow,
      autosave: {
        enabled: prefs.autosaveEnabled,
        dirty,
        lastAutosavedAt,
        draftKey: draftKeyForScene(sceneMeta?.id ?? null),
      },
      jumpFields: { ...jumpFields },
      recovery: {
        error: lastRecoveryError,
        promptedKeys: recoveryGate.promptedKeys(),
        pendingKey: peekPendingRecovery(),
      },
    }),
    addBookmark: (name?: string) => addBookmark(name),
    goBookmark: (name: string) => {
      const ok = goBookmark(name);
      return { ok, ...debugApi.environmentInfo() };
    },
    deleteBookmark: (name: string) => deleteBookmark(name),
    jumpTo: (x: number, y: number, z: number) => {
      const point = jumpCoordinateFromFields(String(x), String(y), String(z));
      if (!point) return { ok: false, ...debugApi.environmentInfo() };
      jumpToPoint(point);
      return { ok: true, ...debugApi.environmentInfo() };
    },
    jumpToText: (text: string) => {
      const point = parseJumpCoordinate(text);
      if (!point) return { ok: false, ...debugApi.environmentInfo() };
      jumpToPoint(point);
      return { ok: true, ...debugApi.environmentInfo() };
    },
    setGridFollow: (enabled: boolean) => {
      prefs.gridFollow = enabled;
      savePrefs(prefs);
      ensureStudio().setGridFollow(enabled);
      refreshToolbar();
      return debugApi.environmentInfo();
    },
    setAutosave: (enabled: boolean) => {
      prefs.autosaveEnabled = enabled;
      savePrefs(prefs);
      if (!enabled) {
        window.clearTimeout(autosaveTimer);
        autosaveTimer = 0;
      } else if (dirty) {
        scheduleAutosave();
      }
      refreshToolbar();
      return debugApi.environmentInfo();
    },
    autosaveNow: (force = false) => autosaveNow(force),
    draftList: () => sceneDraftList(),
    loadDraft: (draftKey: string) => sceneDraftLoad(draftKey),
    clearDraft: (draftKey: string) => sceneDraftClear(draftKey),
    recoverDraft: (draftKey: string) => recoverDraft(draftKey),
    checkRecovery: (prompt = false) => checkRecovery(prompt),
    undo: () => history.undo(),
    redo: () => history.redo(),
    save: () => saveScene(),
    saveAs: async (name: string) => {
      try {
        const created = await sceneCreate(name, "");
        const saved = await sceneSave(created.id, doc.toRows());
        sceneMeta = saved;
        sceneName = saved.name;
        dirty = false;
        resetAutosaveBookkeeping();
        rememberSceneId(saved.id);
        await persistBookmarks();
        if (!(await persistRemoveBuildings())) dirty = true;
        await sceneDraftClear(draftKeyForScene(null)).catch(() => 0);
        refreshAll();
        return saved;
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), "error");
        return null;
      }
    },
    openScene: (id: number) => loadSceneById(id),
    newScene: () => newSceneFlow(),
    clearScene: () => {
      void cancelPlacement();
      removeBuildings = [];
      exportPreset = null;
      exportHistory = [];
      doc.replaceAll([]);
      collapsedGroups.clear();
      doc.selection.clear();
      history.clear();
      syncVisuals();
      refreshAll();
    },
    exportPawn: (
      target: PawnTarget,
      scope: "all" | "selected",
      precision = 3,
      extra?: Partial<PawnExportOptions>,
    ) => {
      const result = exportPawn(buildExportItems(scope), {
        target,
        precision,
        comments: true,
        groupComments: true,
        sceneName: sceneMeta?.name ?? sceneName,
        removeBuildings: scope === "all" ? removeBuildings : [],
        ...extra,
      });
      return {
        exported: result.exported,
        removeBuildingsExported: result.removeBuildingsExported,
        skipped: result.skipped.length,
        warnings: result.warnings.length,
        code: result.code,
      };
    },
    readBack: (id: string) => (studio ? studio.readItemTransform(id) : null),
    gizmoProbe: (
      axisOrSpec: "x" | "y" | "z" | GizmoProbeSpec,
      pixels = 45,
    ) =>
      studio
        ? typeof axisOrSpec === "string"
          ? studio.gizmoProbe(axisOrSpec, pixels)
          : studio.gizmoProbe(axisOrSpec)
        : null,
    pickAt: (clientX: number, clientY: number) =>
      studio ? studio.pickAt(clientX, clientY) : null,
    instancedInfo: () => (studio ? studio.instancedInfo() : null),
    materialPreview: (id: string) => studio?.materialPreviewStatus(id) ?? null,
    materialPreviewInfo: () => studio?.materialPreviewInfo() ?? null,
    flushInstanced: () => studio?.flushInstanced(),
    listScenes: () => sceneList(),
    deleteScene: (id: number) => sceneDelete(id),
    openExportDialog: () => openExportDialog(),
    // P9-9 scene validation introspection/control for validation.
    sceneCheck: (
      scope: "all" | "selected" = "all",
      target: PawnTarget = "streamer",
      skipInvisible = true,
      materialCountOverrides?: Record<string, number | null>,
    ) => runSceneCheck(scope, target, skipInvisible, materialCountOverrides),
    openSceneCheckDialog: () => openSceneCheckDialog(),
    gotoSceneIssue: (instanceIds: string[]) =>
      gotoSceneIssue({
        code: "exact-duplicate",
        severity: "warning",
        message: "debug",
        instanceIds,
      }),
    // P9-8 pawn import introspection/control for validation.
    parsePawnImport: (text: string) => parsePawnImport(text),
    importPawnText: (text: string, mode: "append" | "replace" = "append") =>
      importPawnText(text, mode),
    openImportDialog: () => openImportDialog(),
    removeBuildings: () => removeBuildings.map((e) => ({ ...e })),
    exportPreset: () => (exportPreset ? { ...exportPreset } : null),
    // P10-13 export-folder introspection/control for validation.
    exportFolder: () => exportFolderGet(),
    setExportFolder: (path: string) => exportFolderSet(path),
    resetExportFolder: () => exportFolderReset(),
    exportHistory: () => exportHistory.map((e) => ({ ...e })),
    // B1 Blender layout introspection/control for validation.
    blenderLayout: () => ({
      menus: [...menuHosts.keys()],
      openMenu: openMenuName,
      propTab,
      addAssetCollapsed,
      panelLayout: { ...panelLayout },
      layoutHandles: root.querySelectorAll("[data-layout-handle]").length,
      outlinerHeight: hierarchyHost.clientHeight,
      outlinerRows: hierarchyHost.querySelectorAll(".studio-tree-row").length,
      propertiesTabs: propTabDefs.map((d) => d.key),
      toolButtons: toolRail.querySelectorAll("[data-blender-tool]").length,
      activeTools: [...toolRail.querySelectorAll("[data-blender-tool]")]
        .map((b, i) => (b.getAttribute("aria-pressed") === "true" ? i : -1))
        .filter((i) => i >= 0),
      toolbarHeight: toolbar.clientHeight,
      settingsStrip: Boolean(toolbar.querySelector("[data-settings-strip]")),
      menuItems: menuItemRefs.map(({ item, btn }) => ({
        id: item.id ?? null,
        label: btn.textContent,
        checked: btn.getAttribute("aria-checked"),
        disabled: btn.disabled,
      })),
      headerScene: headerSceneEl.textContent,
    }),
    setPropTab: (tab: PropTab) => { setPropTab(tab); return propTab; },
    setAddAssetCollapsed: (on: boolean) => { setAddAssetCollapsed(on); return addAssetCollapsed; },
    // B4 context menu / object workflow hooks (real handlers).
    contextMenuInfo: () => contextMenuInfo(),
    openContextMenuAt: (x: number, y: number) => openContextMenuAt(x, y),
    closeContextMenu: () => { closeContextMenu(); return contextMenuInfo(); },
    runContextMenuAction: (id: string) => { runContextMenuAction(id); return contextMenuInfo(); },
    pieMenuInfo: () => pieMenuInfo(),
    openPieMenu: (x?: number, y?: number) => openPieMenuAt(x, y),
    runPieMenuAction: (id: string) => { runPieMenuAction(id); return pieMenuInfo(); },
    duplicateAndGrab: () => { duplicateAndGrab(); return modalTransformInfo(); },
    deleteSelectionWithConfirm: () => deleteSelectionWithConfirm(),
    moveSelectionToCollection: () => moveSelectionToCollection(),
    openAddAssetMenu: () => { openAddAssetMenu(); return { addAssetCollapsed }; },
    openBlenderMenu: (name: string) => {
      closeMenus();
      const host = menuHosts.get(name);
      if (!host) return false;
      openMenuName = name;
      host.hidden = false;
      return true;
    },
    removeBuildingMarkers: () =>
      studio?.removeBuildingMarkerInfo() ?? { count: 0, visible: prefs.removeBuildingMarkersVisible, drawCalls: 0, skipped: 0 },
    setRemoveBuildingMarkersVisible: (on: boolean) => {
      prefs.removeBuildingMarkersVisible = on;
      savePrefs(prefs);
      syncRemoveBuildingMarkers();
      refreshToolbar();
      return studio?.removeBuildingMarkerInfo() ?? null;
    },
    pickRemoveBuildingMarker: (x: number, y: number) =>
      studio?.pickRemoveBuildingMarker(x, y) ?? null,
    deleteRemoveBuilding: (index: number) => deleteRemoveBuilding(index),
    openRemoveBuildingsDialog: () => openRemoveBuildingsDialog(),
    frame: () => ensureStudio().frameSelection(),
    templateStats: (entryName: string) => studio?.templateStats(entryName) ?? null,
    templateMaterials: (entryName: string) =>
      studio?.templateMaterialInfo(entryName) ?? null,
    loadTemplate: async (entryName: string) => {
      const s = ensureStudio();
      const tpl = await s.ensureTemplate(entryName);
      return tpl ? s.templateStats(entryName) : null;
    },
    grid: (visible: boolean, size: number, step: number) => {
      prefs.gridVisible = visible;
      prefs.gridSize = size;
      prefs.gridStep = step;
      savePrefs(prefs);
      ensureStudio().setGrid(visible, size, step);
      refreshToolbar();
    },
    setMode: (mode: GizmoMode, space?: TransformSpaceMode) => {
      setMode(mode);
      if (space) setSpace(space);
    },
    stats: () => {
      const s = ensureStudio();
      const memory = (performance as unknown as { memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number } })
        .memory;
      return {
        objects: doc.items.length,
        visuals: s.itemCount(),
        templates: s.templateCount(),
        instanced: s.instancedInfo(),
        renderer: s.rendererInfo(),
        memory: memory
          ? { usedJSHeapSize: memory.usedJSHeapSize ?? 0, jsHeapSizeLimit: memory.jsHeapSizeLimit ?? 0 }
          : null,
      };
    },
    measure: (frames = 60) => ensureStudio().measureFps(frames),
    // P6-5 hierarchy virtualization introspection/control for validation:
    // baseline (virtualization off = every row in DOM) vs virtualized can
    // be measured in the same build, and render/sync costs timed apart.
    hierarchyInfo: () => ({
      virtualized: hierarchyVirtualized,
      logicalItems: doc.items.length,
      filteredItems: hierarchyList.filteredCount,
      filter: { ...hierarchyFilter },
      lockedCount: doc.items.filter((item) => item.locked).length,
      collapsedGroups: Array.from(collapsedGroups),
      groups: groupSummaries(doc.items),
      logicalRows: hierarchyList.rows.length,
      renderedRows: hierarchyHost.querySelectorAll(".studio-tree-row").length,
      renderedGroupHeads: hierarchyHost.querySelectorAll(".studio-group-head").length,
      renderedElements: hierarchyHost.querySelectorAll("*").length,
      windowStart: hierarchyWindowState.start,
      windowEnd: hierarchyWindowState.end,
      totalHeight: hierarchyList.totalHeight,
      scrollTop: hierarchyHost.scrollTop,
      clientHeight: hierarchyHost.clientHeight,
      scrollHeight: hierarchyHost.scrollHeight,
      selected: selectedIds(),
      selectedRendered: Array.from(
        hierarchyHost.querySelectorAll<HTMLElement>(".studio-tree-row--active"),
      ).map((node) => node.dataset.hierId ?? null),
    }),
    setHierarchyVirtualization: (enabled: boolean) => {
      hierarchyVirtualized = enabled;
      refreshHierarchy();
      return debugApi.hierarchyInfo();
    },
    scrollHierarchyTo: (scrollTop: number) => {
      hierarchyHost.scrollTop = scrollTop;
      renderHierarchyWindow();
      return debugApi.hierarchyInfo();
    },
    revealHierarchy: (id: string) => {
      refreshHierarchy(id);
      return debugApi.hierarchyInfo();
    },
    measureHierarchyRender: () => {
      const t0 = performance.now();
      refreshHierarchy();
      return performance.now() - t0;
    },
    measureSyncVisuals: () => {
      const t0 = performance.now();
      syncVisuals();
      return performance.now() - t0;
    },
    customModels: () => (customPanel ? customPanel.info() : null),
  };

  // -------------------------------------------------------------------- init
  (window as unknown as Record<string, unknown>).__objectExplorerStudio = debugApi;

  ensureStudio();
  refreshAll();
  renderLibrary();
  void refreshFavorites();
  void loadLibrary();
  void (async () => {
    await bootstrapScene();
    // P10-1: Pulihkan chosen at startup (dashboard) loads the draft
    // dirty here without a second modal; otherwise offer the draft
    // explicitly — never applied silently, once per session.
    const pendingKey = takePendingRecovery();
    if (!disposed && pendingKey) {
      await recoverDraft(pendingKey);
    } else if (!disposed) {
      await checkRecovery(true);
    }
    // Object handed over from the 3D Explorer ("Tambah ke Mapping Studio").
    const queued = takeQueuedStudioEntry();
    if (queued && !disposed) {
      await addEntryToScene(queued);
      toast(`${queued.entryName} ditambahkan ke scene`, "ok");
    }
  })();

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    cancelModalTransform();
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener(LAYOUT_RESET_EVENT, onLayoutReset);
    viewportHost.removeEventListener("dragover", onViewportDragOver);
    viewportHost.removeEventListener("drop", onViewportDrop);
    viewportHost.removeEventListener("pointerdown", onViewportPointerDown);
    viewportHost.removeEventListener("pointerup", onViewportPointerUp);
    viewportHost.removeEventListener("contextmenu", onViewportContextMenu);
    document.removeEventListener("pointerdown", onDocumentPointerDown, true);
    closeContextMenu();
    if (hierarchyScrollRaf !== 0) window.cancelAnimationFrame(hierarchyScrollRaf);
    hierarchyResizeObserver?.disconnect();
    window.clearTimeout(overlayTimer);
    window.clearTimeout(libTimer);
    window.clearTimeout(autosaveTimer);
    if (customPanel) {
      customPanel.dispose();
      customPanel = null;
    }
    if (studio) {
      studio.dispose();
      studio = null;
    }
    delete (window as unknown as Record<string, unknown>).__objectExplorerStudio;
  };
  window.addEventListener("hashchange", cleanup, { once: true });

  // __VIEW_BODY__
}
