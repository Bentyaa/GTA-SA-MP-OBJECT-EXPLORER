// Shared IPC payload types. Field names mirror the Rust structs in
// src-tauri/src/models.rs (serialized as camelCase).

export interface ObjectRecord {
  modelId: number;
  name: string;
  category: string;
  definition: string;
  source: string;
  createdAt: string;
  updatedAt: string;
}

export interface DbStatus {
  path: string;
  exists: boolean;
  schemaVersion: number;
  objectCount: number;
  categoryCount: number;
  databaseBytes: number;
  sqliteVersion: string;
}

export interface CategoryCount {
  name: string;
  count: number;
}

export type SortKey =
  | "relevance"
  | "model_id_asc"
  | "model_id_desc"
  | "name_asc"
  | "name_desc";

export interface SearchRequest {
  query: string;
  category?: string;
  sort?: SortKey;
  limit?: number;
  offset?: number;
}

export interface SearchResult {
  total: number;
  limit: number;
  offset: number;
  query: string;
  sort: SortKey;
  category: string | null;
  items: ObjectRecord[];
}

export const DEFAULT_PAGE_SIZE = 50;

// ------------------------------------------------------------- Asset Engine

export interface AssetSource {
  id: number;
  path: string;
  kind: string;
  label: string;
  firstSeenAt: string;
  lastScanAt: string | null;
}

export interface ScanRun {
  id: number;
  sourceId: number;
  sourcePath: string;
  kind: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  progress: number;
  entriesSeen: number;
  entriesAccepted: number;
  entriesInvalid: number;
  entriesSkipped: number;
  bytesTotal: number;
  durationMs: number;
  error: string;
}

export interface ImportLogRow {
  id: number;
  scanId: number | null;
  level: string;
  message: string;
  createdAt: string;
}

export interface ImgEntryRow {
  id: number;
  scanId: number;
  sourceId: number;
  indexNo: number;
  name: string;
  extension: string;
  offsetSector: number;
  sizeSector: number;
  offsetBytes: number;
  sizeBytes: number;
  boundsOk: boolean;
  isDuplicate: boolean;
}

export interface IdeModelRow {
  id: number;
  scanId: number;
  sourceId: number;
  fileName: string;
  section: string;
  lineNo: number;
  modelId: number;
  modelName: string;
  txdName: string;
  drawDistance: number | null;
  flags: number | null;
  extra: string;
  isDuplicate: boolean;
  dffResolved: boolean;
  txdResolved: boolean;
  colResolved: boolean;
}

export interface AssetOverview {
  imgSources: number;
  ideSources: number;
  imgEntries: number;
  imgEntriesOutOfBounds: number;
  imgDuplicates: number;
  ideModels: number;
  ideDuplicates: number;
  dffTotal: number;
  dffResolved: number;
  txdTotal: number;
  txdResolved: number;
  colTotal: number;
  colResolved: number;
  sources: AssetSource[];
  scans: ScanRun[];
  logs: ImportLogRow[];
}

export interface ImgEntryPage {
  total: number;
  limit: number;
  offset: number;
  query: string;
  items: ImgEntryRow[];
}

export interface IdeModelPage {
  total: number;
  limit: number;
  offset: number;
  query: string;
  items: IdeModelRow[];
}

export interface ImgImportSummary {
  scanId: number;
  sourceId: number;
  path: string;
  status: string;
  entriesSeen: number;
  entriesAccepted: number;
  entriesSkipped: number;
  duplicates: number;
  outOfBounds: number;
  /** COL models indexed (body-validated) during this scan. */
  colModelsIndexed: number;
  bytesTotal: number;
  durationMs: number;
  warnings: string[];
}

export interface IdeImportSummary {
  scanId: number;
  sourceId: number;
  path: string;
  status: string;
  linesTotal: number;
  modelsImported: number;
  invalidLines: number;
  duplicateModelIds: number;
  dffLinked: number;
  txdLinked: number;
  colLinked: number;
  colConflicts: number;
  colUnsupported: number;
  /** Header-only COL matches (incl. unsupported): reported, not linked. */
  colHeaderOnly: number;
  /** Malformed COL matches: reported, not linked. */
  colMalformed: number;
  colNotInIndex: number;
  durationMs: number;
  warnings: string[];
}

export interface RwProbe {
  kind: string;
  chunkType: number | null;
  chunkSize: number | null;
  chunkVersion: number | null;
  colVersion: string | null;
}

export interface AssetListQuery {
  sourceId?: number;
  query?: string;
  limit?: number;
  offset?: number;
}

// ------------------------------------------------------ Phase 2 advanced

export interface GeometrySummary {
  flags: number;
  numTextures: number;
  vertices: number;
  triangles: number;
  normals: number;
  hasNormals: boolean;
  prelit: number;
  materials: number;
  uvSets: number;
  boundingSphere: [number, number, number, number];
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
  textureNames: string[];
}

export interface DffSummary {
  entryName: string;
  version: number;
  frames: number;
  frameNames: string[];
  geometries: number;
  atomics: number;
  vertices: number;
  triangles: number;
  materials: number;
  geometry: GeometrySummary[];
  warnings: string[];
}

export interface RasterSummary {
  name: string;
  maskName: string;
  width: number;
  height: number;
  depth: number;
  levels: number;
  d3dFormat: string;
  rasterFormat: string;
  compression: number;
  dataSize: number;
  status: string;
}

export interface TxdSummary {
  entryName: string;
  version: number;
  textures: number;
  rasters: number;
  decodedRasters: number;
  unsupportedRasters: number;
  items: RasterSummary[];
  warnings: string[];
}

export interface ColEntrySummary {
  magic: string;
  name: string;
  modelId: number;
  flags: number;
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
  boundingSphere: [number, number, number, number];
  bodyBytes: number;
  bodySupported: boolean;
  /** "ok" | "unsupported: …" | "malformed: …" — as decoded by the backend. */
  bodyStatus: string;
  vertexCount: number;
  faceCount: number;
  faceGroupCount: number;
  shadowFaceCount: number;
  collisionSpheres: number;
  collisionBoxes: number;
  paddingBytes: number;
  trailingBytes: number;
}

// ------------------------------------------- Phase 5: collision payload
// Mirror of the Collision* structs in src-tauri/src/assets/summary.rs.
// All coordinates are GTA Z-up; the viewer converts (x, y, z) -> (x, z, -y).

export interface CollisionSphereOut {
  center: [number, number, number];
  radius: number;
  /** 4 raw TSurface bytes (material, flag, brightness, light). */
  surface: [number, number, number, number];
}

export interface CollisionBoxOut {
  min: [number, number, number];
  max: [number, number, number];
  surface: [number, number, number, number];
}

export interface CollisionFaceGroupOut {
  min: [number, number, number];
  max: [number, number, number];
  startFace: number;
  endFace: number;
}

export interface CollisionMeshOut {
  /** Flat xyz triplets (GTA Z-up). */
  positions: number[];
  /** Triangle indices (3 per face) into the vertex list. */
  indices: number[];
  faceMaterials: number[];
  faceLights: number[];
  vertexCount: number;
  faceCount: number;
}

export interface CollisionShadowOut {
  positions: number[];
  indices: number[];
  faceMaterials: number[];
}

export interface CollisionModelOut {
  magic: string;
  name: string;
  modelId: number;
  flags: number;
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
  boundingSphere: [number, number, number, number];
  bodySupported: boolean;
  /** "ok" | "unsupported: …" | "malformed: …". Geometry is empty unless ok. */
  bodyStatus: string;
  bodyBytes: number;
  spheres: CollisionSphereOut[];
  boxes: CollisionBoxOut[];
  mesh: CollisionMeshOut | null;
  faceGroups: CollisionFaceGroupOut[];
  shadow: CollisionShadowOut | null;
  materialMin: number | null;
  materialMax: number | null;
  paddingBytes: number;
  trailingBytes: number;
  warnings: string[];
}

export interface CollisionPayload {
  entryName: string;
  magic: string;
  models: CollisionModelOut[];
  warnings: string[];
  /** Mesh vertices/faces only (shadow excluded). */
  totalVertices: number;
  totalFaces: number;
  totalSpheres: number;
  totalBoxes: number;
  supportedModels: number;
  /** Models whose body was not decoded (unsupported + malformed). */
  unsupportedModels: number;
}

export interface ColSummary {
  entryName: string;
  magic: string;
  models: number;
  entries: ColEntrySummary[];
  warnings: string[];
}

export interface ConvertResult {
  entryName: string;
  status: string;
  glbPath: string;
  glbBytes: number;
  vertexCount: number;
  triangleCount: number;
  materialCount: number;
  textureCount: number;
  geometryCount: number;
  frameCount: number;
  textureStatus: string;
  durationMs: number;
  cached: boolean;
  warnings: string[];
}

export interface ConversionRow {
  id: number;
  entryName: string;
  outputPath: string;
  outputBytes: number;
  vertexCount: number;
  triangleCount: number;
  materialCount: number;
  textureCount: number;
  status: string;
  note: string;
  createdAt: string;
}

// -------------------------------------------------------- Phase 3 (viewer)

export interface ExplorerModel {
  entryName: string;
  modelId: number | null;
  modelName: string | null;
  section: string | null;
  txdName: string | null;
  sizeBytes: number;
  glbCached: boolean;
  dblResolved: boolean;
  /** P6-3: definitions sharing this name; displayed one is resolver winner. */
  ideDefinitions: number;
  ideCategory: string | null;
  /**
   * P10-6: the winning DFF entry exists in the scanned catalogue.
   * Explorer lists catalogue entries, so this is true for listed
   * items; definitions without a DFF entry are not listed at all.
   */
  dffResolved: boolean;
  /**
   * P10-6: stored TXD relation of the winning IDE definition
   * (IDE-name tier only). null = no IDE definition (unknown,
   * not missing).
   */
  txdResolved: boolean | null;
  /** P10-6: stored COL relation (body-valid only); null = no IDE definition. */
  colResolved: boolean | null;
  /** P10-6/P7-1c: winning definition's stored relations are stale. */
  relationsStale: boolean;
}

/** P10-6: one facet value + count over the text-query match set. */
export interface ExplorerFacet {
  value: string;
  count: number;
}

export interface ExplorerPage {
  total: number;
  limit: number;
  offset: number;
  query: string;
  items: ExplorerModel[];
  /**
   * P10-6: category counts over entries matching the text query
   * (and withModelId), before category/section/status filters.
   * "none" = no IDE definition. Count desc, then value asc.
   */
  categoryFacets: ExplorerFacet[];
  /** P10-6: same match set as categoryFacets, by IDE section. */
  sectionFacets: ExplorerFacet[];
  /** P10-6: backend wall time for the query, milliseconds. */
  queryMs: number;
}

/** P10-6 resolve-status filter; "all"/"" = no filter. */
export type ExplorerStatusFilter = "resolved" | "missing" | "unknown" | "all" | "";

/** P10-6 sort whitelist; default is "name-asc" (pre-P10-6 order). */
export type ExplorerSort =
  | "name-asc"
  | "name-desc"
  | "model-id-asc"
  | "model-id-desc"
  | "size-asc"
  | "size-desc";

export interface ExplorerQuery {
  query?: string;
  limit?: number;
  offset?: number;
  withModelId?: boolean;
  /**
   * P10-6: winning definition's IDE category
   * (map|core|gameplay|samp|unreferenced|unknown), "none" for
   * entries without a definition; absent/empty/"all" = no filter.
   */
  category?: string;
  /** P10-6: winning definition's IDE section, or "none"; absent/empty/"all" = no filter. */
  section?: string;
  dffStatus?: ExplorerStatusFilter;
  txdStatus?: ExplorerStatusFilter;
  colStatus?: ExplorerStatusFilter;
  sort?: ExplorerSort;
}

export interface ModelDetails {
  entryName: string;
  modelId: number | null;
  modelName: string | null;
  section: string | null;
  txdName: string | null;
  colAvailable: boolean;
  colEntry: string | null;
  // Phase 6 P6-2 provenance (additive).
  dffArchive: string | null;
  dffArchiveLabel: string | null;
  dffArchives: string[];
  txdArchive: string | null;
  txdArchiveLabel: string | null;
  txdArchives: string[];
  /** ide | basename | content | ide-unresolved | null */
  txdResolution: string | null;
  ideFile: string | null;
  ideLineNo: number | null;
  ideDefinitions: number;
  ideCategory: string | null;
  ideResolutionReason: string | null;
  colArchive: string | null;
  colArchiveLabel: string | null;
  colModelName: string | null;
  colHeaderModelId: number | null;
  colMagic: string | null;
  colBodyStatus: string | null;
  colResolution: string | null;
  colProvenance: string | null;
  colConflict: string | null;
  glbStatus: string;
  glbPath: string;
  glbBytes: number;
  vertexCount: number | null;
  triangleCount: number | null;
  geometryCount: number | null;
  frameCount: number | null;
  materialCount: number | null;
  textureCount: number | null;
  hasAlpha: boolean;
  bboxMin: [number, number, number] | null;
  bboxMax: [number, number, number] | null;
  dimensions: [number, number, number] | null;
  textureNames: string[];
  cached: boolean;
}

export interface TextureEntry {
  name: string;
  txdName: string;
  maskName: string;
  dataSize: number;
  decoderStatus: string;
  width: number;
  height: number;
  depth: number;
  levels: number;
  d3dFormat: string;
  rasterFormat: string;
  compression: number;
  hasAlphaHint: boolean;
  status: string;
  material: string;
}

export interface TexturePage {
  total: number;
  limit: number;
  offset: number;
  query: string;
  items: TextureEntry[];
}

export interface GlbCacheInfo {
  dir: string;
  entries: number;
  bytes: number;
  /** Pre-P7-1b cache rows: never served as the current winner's GLB. */
  legacyEntries: number;
  legacyBytes: number;
}

export interface FavoriteRow {
  id: number;
  modelId: number | null;
  entryName: string;
  label: string;
  createdAt: string;
}

export interface PawnPresetRow {
  id: number;
  name: string;
  modelId: number;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  target: string;
  createdAt: string;
}

export interface PawnPresetInput {
  name: string;
  modelId: number;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  target: string;
}

// --------------------------------------------------------- Phase 4 (studio)

/** Row from the `scenes` table with live object count. */
export interface SceneSummary {
  id: number;
  name: string;
  description: string;
  objectCount: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * One material slot on a scene object (Phase 7 P7-2 texture+color,
 * P7-3 text). Mirrors `MaterialSlotRow` in src-tauri/src/scenes.rs.
 * `slot` is materialindex 0-15, unique per object across both kinds.
 *
 * kind "texture" (absent in pre-P7-3 payloads = texture): `modelId` is
 * the texture-source model (0 = alpha/transparent, -1 = color only,
 * texture names unused), `colorARGB` is an unsigned 32-bit ARGB value
 * (0 = keep the existing material color).
 *
 * kind "text": `text` (<= 2048 chars and <= 2048 UTF-8 bytes),
 * `materialSize` (an OBJECT_MATERIAL_SIZE_* value), `fontFace`,
 * `fontSize` (0-255), `bold`, `fontColorARGB`/`backColorARGB` (ARGB),
 * `textAlignment` (0 left / 1 center / 2 right). Texture fields are
 * unused for text slots. Missing text fields take the documented
 * SetObjectMaterialText defaults (see src/studio/material.ts).
 */
export interface MaterialSlot {
  slot: number;
  kind?: "texture" | "text";
  modelId: number;
  txdName: string;
  textureName: string;
  colorARGB: number;
  text?: string;
  materialSize?: number;
  fontFace?: string;
  fontSize?: number;
  bold?: boolean;
  fontColorARGB?: number;
  backColorARGB?: number;
  textAlignment?: number;
}

/**
 * One placed object in a saved scene. Transform is stored in GTA/SA-MP space:
 * position X/Y/Z + rotation rx/ry/rz in degrees (intrinsic ZXY) + preview scale.
 */
export interface SceneObjectRow {
  instanceId: string;
  instanceName: string;
  entryName: string;
  modelId: number | null;
  modelName: string;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  sx: number;
  sy: number;
  sz: number;
  visible: boolean;
  /**
   * Hierarchy safety lock (P9-1). Optional so payloads/scenes from
   * before the feature (no locked field) load as unlocked.
   */
  locked?: boolean;
  groupName: string;
  /**
   * Material slots (P7-2). Optional so payloads/scenes from before the
   * feature (no materials field at all) still load as "no material".
   */
  materials?: MaterialSlot[];
}

/** One named camera bookmark per scene (P9-6, GTA coordinates). */
export interface SceneBookmark {
  id?: number | null;
  name: string;
  camera: [number, number, number];
  target: [number, number, number];
}

/**
 * One RemoveBuildingForPlayer entry stored with the scene. It is
 * scene data of its own, not an object: the native is per-player, so
 * export emits it in an OnPlayerConnect section for every target.
 */
export interface SceneRemoveBuilding {
  id?: number | null;
  modelId: number;
  x: number;
  y: number;
  z: number;
  radius: number;
}

/** Autosave draft metadata (P9-6), without the object payload. */
export interface SceneDraftSummary {
  draftKey: string;
  sceneId: number | null;
  sceneName: string;
  /** Scene updatedAt the draft was based on ("" = unsaved scene). */
  baseUpdatedAt: string;
  objectCount: number;
  updatedAt: string;
}

/** One autosave draft with objects; separate from the manual save. */
export interface SceneDraft extends SceneDraftSummary {
  objects: SceneObjectRow[];
  /** RemoveBuilding entries; absent in pre-feature drafts. */
  removeBuildings?: SceneRemoveBuilding[];
}

/**
 * Export-dialog settings persisted per scene + as one global fallback
 * (Phase 10 P10-4 Stage 3, migration 0017). Mirrors `ExportPresetRow`
 * in src-tauri/src/scenes.rs; defaults/sanitizing live in
 * src/studio/export-preset.ts. `scope` is "all" | "selected",
 * `target` a PawnTarget from src/studio/pawn.ts.
 */
export interface SceneExportPreset {
  scope: "all" | "selected";
  target: "samp" | "player" | "streamer" | "streamer-ex";
  /** Decimal places, 0..6. */
  precision: number;
  comments: boolean;
  groupComments: boolean;
  playerId: number;
  drawDistance: number;
  worldId: number;
  interiorId: number;
  streamerPlayerId: number;
  streamDistance: number;
  streamerDrawDistance: number;
  areaId: number;
  priority: number;
  skipInvisible: boolean;
}

/** One completed export of a scene (P10-4 Stage 3), newest first. */
export interface SceneExportHistoryEntry {
  id: number;
  sceneId: number;
  exportedAt: string;
  target: string;
  objectCount: number;
  fileName: string;
  path: string;
}

/**
 * One group template/prefab (Phase 10 P10-11 Stage 7, migration
 * 0019). payloadJson is EXACTLY the P10-2 clipboard payload
 * (gtoe-object-clipboard v1); see src/studio/templates.ts.
 */
export interface GroupTemplateRow {
  id: number;
  name: string;
  payloadJson: string;
  objectCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SceneDetail extends SceneSummary {
  objects: SceneObjectRow[];
  /** Camera bookmarks (P9-6); absent in pre-P9-6 payloads. */
  bookmarks?: SceneBookmark[];
  /** RemoveBuilding entries; absent in pre-feature payloads. */
  removeBuildings?: SceneRemoveBuilding[];
  /**
   * Last export-dialog settings for this scene (P10-4 Stage 3);
   * null/absent when the scene was never exported.
   */
  exportPreset?: SceneExportPreset | null;
  /** Newest export-history rows (max 20); absent in old payloads. */
  exportHistory?: SceneExportHistoryEntry[];
}

// -------------------------------------------------- Phase 5 (IDE catalogue)

export interface IdeCandidateFile {
  path: string;
  relativePath: string;
  category: "map" | "core" | "gameplay" | "samp" | "unreferenced" | string;
  declaredBy: string;
  exists: boolean;
  sizeBytes: number;
  modelDefs: number;
  lineErrors: number;
  duplicateRows: number;
  sections: string[];
  imported: boolean;
  importedRows: number;
  lastImportedAt: string | null;
  lastScanStatus: string | null;
  parseError: string;
}

export interface IdeDiscoverySummary {
  declaredMissing: string[];
  filesTotal: number;
  filesExisting: number;
  defsByCategory: Record<string, number>;
  filesByCategory: Record<string, number>;
}

export interface IdeDiscovery {
  id: number;
  createdAt: string;
  installRoot: string;
  gtaDat: string;
  totalRefs: number;
  foundRefs: number;
  missingRefs: number;
  summary: IdeDiscoverySummary;
  files: IdeCandidateFile[];
}

export interface IdeSourceCoverage {
  path: string;
  label: string;
  modelRows: number;
  dffResolved: number;
  txdResolved: number;
  colResolved: number;
  lastScanAt: string | null;
  lastStatus: string | null;
}

export interface DuplicateModelEntry {
  file: string;
  section: string;
  modelId: number;
  modelName: string;
  txdName: string;
  lineNo: number;
  category: string;
  completeness: number;
  /** Completeness from frozen relations of a stale category. */
  relationsStale: boolean;
  chosen: boolean;
}

export interface DuplicateModelId {
  modelId: number;
  entries: DuplicateModelEntry[];
  decidingFactor: string;
  reason: string;
}

export interface MissingReference {
  modelId: number;
  modelName: string;
  txdName: string;
  file: string;
  section: string;
}

export interface MissingBySource {
  file: string;
  missingDff: number;
  missingTxd: number;
  missingCol: number;
}

export interface IdeCoverage {
  sources: IdeSourceCoverage[];
  definitions: number;
  uniqueModelIds: number;
  idMin: number | null;
  idMax: number | null;
  duplicateRows: number;
  duplicateIdsTotal: number;
  duplicateIds: DuplicateModelId[];
  dffResolved: number;
  txdResolved: number;
  colResolved: number;
  missingDffCount: number;
  missingTxdCount: number;
  missingColCount: number;
  missingDffSample: MissingReference[];
  missingTxdSample: MissingReference[];
  missingColSample: MissingReference[];
  missingBySource: MissingBySource[];
  dffTotal: number;
  dffWithIde: number;
  unresolvedDffCount: number;
  unresolvedDffSample: string[];
  coveragePct: number;
}



// ------------------------------------------- Phase 6: IMG discovery (P6-1)

export interface ImgCandidate {
  path: string;
  relativePath: string;
  declaredBy: "gta.dat" | "models-scan" | "gta.dat+models-scan" | string;
  exists: boolean;
  sizeBytes: number;
  scanned: boolean;
  lastScanStatus: string | null;
  lastScanAt: string | null;
  entryCount: number;
}

export interface CategoryStale {
  category: string;
  stale: boolean;
  reason: string;
}

export interface ImgDiscovery {
  installRoot: string;
  gtaDat: string;
  declaredMissing: string[];
  archives: ImgCandidate[];
  coverageStale: boolean;
  staleReason: string;
  staleCategories: CategoryStale[];
}

export interface ImgScanBatchItem {
  path: string;
  ok: boolean;
  error: string | null;
  summary: ImgImportSummary | null;
}

export interface IdeImportBatchItem {
  path: string;
  ok: boolean;
  error: string | null;
  summary: IdeImportSummary | null;
}

export interface ImgArchiveReport {
  path: string;
  label: string;
  /** Newest IMG scan run status; cancelled/failed is never "completed". */
  status: string;
  /** Entries of the latest completed scan only. */
  entries: number;
  byExtension: Record<string, number>;
  /** Stored entries from non-completed runs, counted separately. */
  partialEntries: number;
}

export interface NewlyResolved {
  kind: string;
  name: string;
  ideFile: string;
  category: string;
}

export interface MissingAssetRef {
  kind: string;
  name: string;
  ideFile: string;
  category: string;
  modelId: number;
  modelName: string;
  classification: string;
}

export interface NameConflict {
  name: string;
  archives: string[];
  winnerArchive: string;
  decidingFactor: string;
  reason: string;
}

export interface ImgDiscoveryReport {
  includeSamp: boolean;
  includeUnreferenced: boolean;
  categoriesIncluded: string[];
  coverageStale: boolean;
  staleReason: string;
  staleCategories: CategoryStale[];
  /** Definitions counted below (selected categories only). */
  definitionsIncluded: number;
  /** Definitions excluded because their category was not selected. */
  definitionsExcluded: number;
  archives: ImgArchiveReport[];
  dffResolved: number;
  dffMissing: number;
  txdResolved: number;
  txdMissing: number;
  newlyResolved: NewlyResolved[];
  /** Possibly capped by the backend; missingTotal is the real count. */
  missing: MissingAssetRef[];
  missingTotal: number;
  /** Possibly capped by the backend; nameConflictTotal is the real count. */
  nameConflicts: NameConflict[];
  nameConflictTotal: number;
}

export interface ImgScanBatchResult {
  scans: ImgScanBatchItem[];
  ideImports: IdeImportBatchItem[];
  stoppedBeforeIde: boolean;
  coverageStale: boolean;
  staleCategories: CategoryStale[];
  report: ImgDiscoveryReport;
}

// ------------------------------------------- Phase 6/7: COL index (P6-2, P7-1a body states)

export interface ColBackfillSummary {
  colEntriesChecked: number;
  colEntriesIndexed: number;
  colEntriesFailed: number;
  modelsIndexed: number;
  bodyValidModels: number;
  headerOnlyModels: number;
  malformedModels: number;
  unsupportedModels: number;
  byMagic: Record<string, number>;
  entryStatusCounts: Record<string, number>;
  colEntryByteLimit: number;
  errors: string[];
  durationMs: number;
}

export interface ColRelinkSummary {
  definitions: number;
  colResolvedBefore: number;
  /** Body-valid links only (P7-1a). */
  colResolvedAfter: number;
  colLinkBodyValid: number;
  colLinkHeaderOnly: number;
  colLinkMalformed: number;
  phase6BaselineColLink: number;
  colLinkBodyValidDeltaVsBaseline: number;
  colLinkPairDeltaVsBaseline: number;
  byResolution: Record<string, number>;
  conflicts: number;
  headerMismatch: number;
  idPointsElsewhere: number;
  nameMultipleDistinct: number;
  unsupported: number;
  notInIndex: number;
  indexModels: number;
  durationMs: number;
}

export interface ColArchiveIndexReport {
  archivePath: string;
  archiveLabel: string;
  colEntries: number;
  colEntriesIndexed: number;
  modelsIndexed: number;
  bodyValidModels: number;
  headerOnlyModels: number;
  malformedModels: number;
  unsupportedModels: number;
}

export interface ColRelationSample {
  modelId: number;
  modelName: string;
  ideFile: string;
  section: string;
  lineNo: number;
  resolution: string;
  provenance: string;
}

export interface UnresolvedDffItem {
  entryName: string;
  archives: string[];
  classification: "opt-in-not-imported" | "similar-name" | "no-ide" | string;
  detail: string;
  similarTo: string | null;
}

export interface UnresolvedDffClassification {
  total: number;
  byClass: Record<string, number>;
  optInCheck: string;
  optInFilesChecked: number;
  optInFilesUnreadable: number;
  items: UnresolvedDffItem[];
  itemsTruncated: boolean;
}

export interface ColLinkReport {
  indexModels: number;
  indexEmpty: boolean;
  colEntriesTotal: number;
  colEntriesIndexed: number;
  byMagic: Record<string, number>;
  indexBodyValidModels: number;
  indexHeaderOnlyModels: number;
  indexMalformedModels: number;
  unsupportedIndexedModels: number;
  colEntryStatusCounts: Record<string, number>;
  colEntryByteLimit: number;
  archives: ColArchiveIndexReport[];
  definitions: number;
  colResolved: number;
  colUnresolved: number;
  /** Live link pair (body-valid, header-only) + malformed vs baseline. */
  colLinkBodyValid: number;
  colLinkHeaderOnly: number;
  colLinkMalformed: number;
  phase6BaselineColLink: number;
  colLinkBodyValidDeltaVsBaseline: number;
  colLinkPairDeltaVsBaseline: number;
  byResolution: Record<string, number>;
  unresolvedByReason: Record<string, number>;
  txdByResolution: Record<string, number>;
  conflictTotal: number;
  conflictSample: ColRelationSample[];
  headerMismatchTotal: number;
  idPointsElsewhereTotal: number;
  nameMultipleDistinctTotal: number;
  unsupportedSample: ColRelationSample[];
  headerOnlySample: ColRelationSample[];
  malformedSample: ColRelationSample[];
  notInIndexSample: ColRelationSample[];
  unresolvedDff: UnresolvedDffClassification;
}

// ------------------------------------------- Phase 6: resolver (P6-3)

export interface IdeDefinition {
  ideModelId: number;
  modelId: number;
  modelName: string;
  txdName: string;
  section: string;
  fileName: string;
  sourcePath: string;
  lineNo: number;
  category: string;
  categorySource: string;
  discoveryOrder: number | null;
  dffResolved: boolean;
  txdResolved: boolean;
  colResolved: boolean;
  completeness: number;
  /** Frozen relations behind completeness are stale for this category. */
  relationsStale: boolean;
}

export interface DefinitionDecision {
  modelId: number;
  modelName: string;
  chosen: IdeDefinition;
  losers: IdeDefinition[];
  decidingFactor: string;
  reason: string;
}

export interface EntryCandidate {
  entryId: number;
  entryName: string;
  archivePath: string;
  archiveLabel: string;
  indexNo: number;
  sizeBytes: number;
  offsetBytes: number;
  discoveryOrder: number | null;
  isDuplicate: boolean;
}

export interface EntryDecision {
  name: string;
  chosen: EntryCandidate;
  losers: EntryCandidate[];
  decidingFactor: string;
  reason: string;
}

export interface ResolverEvidence {
  snapshotId: number | null;
  gtaDat: string | null;
  gtaDatReadable: boolean;
  declaredImgArchives: string[];
  definitionsByCategory: Record<string, number>;
  categorySources: Record<string, number>;
  staleCategories: string[];
  note: string;
}

export interface ResolverPage {
  total: number;
  limit: number;
  offset: number;
  items: DefinitionDecision[];
  entryConflictTotal: number;
  entryConflicts: EntryDecision[];
  evidence: ResolverEvidence;
}

export interface ColLiveSummary {
  definitions: number;
  /** Body-valid links only (P7-1a). */
  resolved: number;
  bodyValid: number;
  headerOnly: number;
  malformed: number;
  phase6BaselineColLink: number;
  bodyValidDeltaVsBaseline: number;
  pairDeltaVsBaseline: number;
  byStatus: Record<string, number>;
  headerMismatch: number;
  idPointsElsewhere: number;
  nameMultipleDistinct: number;
  unsupported: number;
  notInIndex: number;
  indexModels: number;
}

export interface ResolverReport {
  evidence: ResolverEvidence;
  coverage: {
    definitions: number;
    uniqueModelIds: number;
    dffResolved: number;
    txdResolved: number;
    colResolved: number;
  };
  duplicateIdsTotal: number;
  duplicateDecisions: DefinitionDecision[];
  duplicateDecisionsTruncated: boolean;
  decidingFactors: Record<string, number>;
  entryConflictTotal: number;
  entryConflicts: EntryDecision[];
  entryConflictsTruncated: boolean;
  colLive: ColLiveSummary;
}

// ------------------------------------------- Phase 11: diagnostic (P11-6/P11-7)

export interface ColDiagnostic {
  status: string;
  resolved: boolean;
  provenance: string;
  chosen: string | null;
  headerMismatch: boolean;
  idPointsElsewhere: boolean;
  nameMultipleDistinct: boolean;
  nameMatches: number;
  idMatches: number;
}

export interface ModelDiagnostic {
  entryName: string;
  modelName: string;
  ide: DefinitionDecision | null;
  dff: EntryDecision | null;
  txdName: string | null;
  txdResolution: string | null;
  txd: EntryDecision | null;
  col: ColDiagnostic | null;
  missing: string[];
  conflicts: string[];
  unsupported: string[];
  notes: string[];
}

export interface CorpusReport {
  definitions: number;
  uniqueModelIds: number;
  duplicateModelIds: number;
  entriesByExtension: Record<string, number>;
  entriesTotal: number;
  entriesInvalidBounds: number;
  entriesDuplicateFlagged: number;
  entryConflictNames: number;
  colIndexModels: number;
  colBodyValid: number;
  colHeaderOnly: number;
  colMalformed: number;
  colUnsupported: number;
  missingDff: number;
  missingTxd: number;
  missingCol: number;
  definitionsComplete: number;
  conversionsByStatus: Record<string, number>;
  conversionFailures: number;
  /** Not recorded separately anywhere; null, never invented. */
  previewFailures: number | null;
  missingDffSample: string[];
  missingTxdSample: string[];
  processingMs: number;
  batchSize: number;
  note: string;
}

export interface BenchmarkRow {
  assets: number;
  decisionMs: number;
  decisionsPerSecond: number;
}

// ------------------------------------------- Phase 13: GTA V reader
export type Gta5SupportStatus =
  | "FULLY_SUPPORTED" | "PARTIALLY_SUPPORTED" | "HEADER_ONLY"
  | "UNSUPPORTED" | "MALFORMED" | "UNVERIFIED";
export interface Gta5Diagnostic { code: string; message: string }
export interface Gta5Counts {
  geometries: number; vertices: number; triangles: number;
  materials: number; textures: number; entities: number;
  archetypes: number; boundsNodes: number; drawables: number;
  rooms: number; portals: number;
}
export interface Gta5ResourceSummary {
  id: string; name: string; relativePath: string; kind: string;
  kindLabel: string; status: Gta5SupportStatus; sizeBytes: number;
  counts: Gta5Counts; diagnostics: Gta5Diagnostic[];
  provenanceSource: string; archiveEntry: string | null; fromCache: boolean;
}
export interface Gta5GraphNode { id: string; kind: string; name: string; provenance: string }
export interface Gta5GraphEdge { from: string; to: string; relation: string; resolved: boolean }
export interface Gta5Graph {
  nodes: Gta5GraphNode[]; edges: Gta5GraphEdge[]; diagnostics: Gta5Diagnostic[];
}
export interface Gta5OpenResult {
  rootPath: string; rootKind: string; resources: Gta5ResourceSummary[];
  graph: Gta5Graph; diagnostics: Gta5Diagnostic[];
  cacheVersion: number; cacheHits: number; cacheMisses: number;
}
/** Deep CW-XML parse; field names mirror the Rust model (snake_case). */
export interface Gta5DeepParse {
  status: Gta5SupportStatus;
  resource: { kind: string; [key: string]: unknown };
  provenance: { source: string; archive_entry: string | null; source_bytes: number };
  diagnostics: Gta5Diagnostic[];
}
export interface Gta5SegmentInfo {
  status: Gta5SupportStatus;
  header: { version: number; system_flags: number; graphics_flags: number } | null;
  inflated_bytes: number | null; page_multiple_8192: boolean;
  name_strings: { offset: number; text: string }[];
  provenance: { source: string; archive_entry: string | null; source_bytes: number };
  diagnostics: Gta5Diagnostic[];
}
export interface Gta5InspectResult {
  summary: Gta5ResourceSummary; deep: Gta5DeepParse | null;
  segment: Gta5SegmentInfo | null;
  archive: {
    status: Gta5SupportStatus; entry_count: number; names_bytes: number;
    encryption: number;
    entries: { name: string; kind: string; stored_size: number;
      uncompressed_size: number; diagnostics: Gta5Diagnostic[] }[];
    diagnostics: Gta5Diagnostic[];
  } | null;
  diagnostics: Gta5Diagnostic[]; fingerprint: string;
  cacheVersion: number; fromCache: boolean;
}

// ------------------------------------------- Phase 14: conversion
export interface ConvertOptions {
  scale: number; uvVFlip: boolean; lod: string | null;
  exportDff: boolean; exportTxd: boolean; exportCol: boolean;
  txdFormat: string; colVersion: string; modelId: number;
  overwrite: { fileName: string; existingSize: number | null; existingModifiedMs: number | null }[];
}
export interface ConvertMetrics {
  submeshes: number; vertices: number; triangles: number;
  materials: number; textures: number; texturesWithPixels: number;
  entities: number; collisionPrimitives: number;
  boundsMin: number[] | null; boundsMax: number[] | null;
}
export interface CompatCheck {
  name: string; limit: string; actual: string; verdict: string; reason: string;
}
export interface CompatibilityReport {
  asset_name: string | null; status: string; checks: CompatCheck[];
  reasons: string[]; collision_metrics: unknown;
}
export interface ConvertPreviewGeometry {
  positions: number[][]; normals: number[][]; colours0: number[][];
  indices: number[]; shaderIndex: number | null;
}
export interface ConvertAssetInspect {
  name: string | null; metrics: ConvertMetrics; compat: CompatibilityReport;
  diagnostics: Gta5Diagnostic[]; materialNames: string[]; textureNames: string[];
  preview: ConvertPreviewGeometry[]; previewTruncated: boolean;
}
export interface ConvertInspectResult {
  source: string; status: Gta5SupportStatus;
  assets: ConvertAssetInspect[]; diagnostics: Gta5Diagnostic[];
}
export interface ExportedFile {
  file_name: string; status: string; path: string | null; bytes: number;
  existing_size: number | null; existing_modified_ms: number | null;
  diagnostics: Gta5Diagnostic[];
}
export interface ConvertAssetExport {
  name: string | null; compatStatus: string; files: ExportedFile[];
  roundTrip: Record<string, unknown>; diagnostics: Gta5Diagnostic[];
}
export interface ConvertExportResult {
  source: string; folder: string; assets: ConvertAssetExport[];
}
export interface BatchItemReport {
  source: string; status: string; compatStatuses: string[];
  filesWritten: number; filesConflict: number; filesBlocked: number;
  diagnostics: Gta5Diagnostic[];
}
export interface BatchResult {
  items: BatchItemReport[]; converted: number; failed: number;
  cancelled: number; elapsedMs: number;
}
export interface ConvertBenchmarkRow {
  resources: number; parseMs: number; convertMs: number; exportMs: number;
  totalMs: number; resourcesPerSecond: number; vertices: number;
  triangles: number; outputBytes: number; approxIrBytes: number; failures: number;
}
