import type {
  AssetListQuery,
  ColBackfillSummary,
  ColLinkReport,
  ColRelinkSummary,
  AssetOverview,
  CategoryCount,
  CollisionPayload,
  ColSummary,
  ConversionRow,
  ConvertResult,
  DbStatus,
  DffSummary,
  ExplorerPage,
  ExplorerQuery,
  FavoriteRow,
  GlbCacheInfo,
  IdeCoverage,
  IdeDiscovery,
  IdeImportSummary,
  IdeModelPage,
  ImgDiscovery,
  ImgDiscoveryReport,
  ImgEntryPage,
  ImgImportSummary,
  ImgScanBatchResult,
  ModelDetails,
  ResolverPage,
  BenchmarkRow,
  CorpusReport,
  Gta5InspectResult,
  BatchResult,
  ConvertBenchmarkRow,
  ConvertExportResult,
  ConvertInspectResult,
  ConvertOptions,
  Gta5OpenResult,
  ModelDiagnostic,
  ResolverReport,
  ObjectRecord,
  PawnPresetInput,
  PawnPresetRow,
  RwProbe,
  SearchRequest,
  SearchResult,
  TexturePage,
  TxdSummary,
} from "./types";
import type { ExportFileResult } from "./export-file";

/** Error surfaced when the UI runs outside the Tauri shell (plain browser). */
export class BackendUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackendUnavailableError";
  }
}

type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

let cachedInvoke: InvokeFn | null = null;

/** True only inside the Tauri webview, where the IPC bridge exists. */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function backend(): Promise<InvokeFn> {
  if (!isTauriRuntime()) {
    throw new BackendUnavailableError(
      "Aplikasi berjalan di luar shell Tauri. Jalankan lewat `npm run tauri dev` untuk mengaktifkan database SQLite lokal.",
    );
  }
  if (!cachedInvoke) {
    const mod = await import("@tauri-apps/api/core");
    cachedInvoke = mod.invoke as InvokeFn;
  }
  return cachedInvoke;
}

function normalizeError(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }
  return new Error(typeof error === "string" ? error : JSON.stringify(error));
}

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = await backend();
  try {
    return await invoke<T>(cmd, args);
  } catch (error) {
    throw normalizeError(error);
  }
}

export function getDbStatus(): Promise<DbStatus> {
  return call<DbStatus>("db_status");
}

export function searchObjects(request: SearchRequest): Promise<SearchResult> {
  return call<SearchResult>("search_objects", { request });
}

export function getObject(modelId: number): Promise<ObjectRecord | null> {
  return call<ObjectRecord | null>("get_object", { modelId });
}

export function listCategories(): Promise<CategoryCount[]> {
  return call<CategoryCount[]>("list_categories");
}

// ------------------------------------------------------------- Asset Engine

export function scanImgArchive(path: string): Promise<ImgImportSummary> {
  return call<ImgImportSummary>("scan_img_archive", { path });
}

export function importIdeFile(path: string): Promise<IdeImportSummary> {
  return call<IdeImportSummary>("import_ide_file", { path });
}

export function cancelImport(): Promise<boolean> {
  return call<boolean>("cancel_import");
}

export function assetOverview(): Promise<AssetOverview> {
  return call<AssetOverview>("asset_overview");
}

export function listImgEntries(query: AssetListQuery): Promise<ImgEntryPage> {
  return call<ImgEntryPage>("list_img_entries", { query });
}

export function listIdeModels(query: AssetListQuery): Promise<IdeModelPage> {
  return call<IdeModelPage>("list_ide_models", { query });
}

export function probeImgEntry(sourceId: number, offsetBytes: number): Promise<RwProbe> {
  return call<RwProbe>("probe_img_entry", { sourceId, offsetBytes });
}

// --------------------------------------------------- Phase 2 advanced APIs

export function decodeDffEntry(entryName: string): Promise<DffSummary> {
  return call<DffSummary>("decode_dff_entry", { entryName });
}

export function decodeTxdEntry(entryName: string): Promise<TxdSummary> {
  return call<TxdSummary>("decode_txd_entry", { entryName });
}

export function decodeColEntry(entryName: string): Promise<ColSummary> {
  return call<ColSummary>("decode_col_entry", { entryName });
}

/** Full COL geometry (spheres/boxes/mesh/shadow) for the viewer overlay. */
export function collisionPayload(entryName: string): Promise<CollisionPayload> {
  return call<CollisionPayload>("collision_payload", { entryName });
}

export function convertEntryToGlb(
  entryName: string,
  outDir?: string,
): Promise<ConvertResult> {
  return call<ConvertResult>("convert_entry_to_glb", { entryName, outDir });
}

export function listConversions(): Promise<ConversionRow[]> {
  return call<ConversionRow[]>("list_conversions");
}

// ------------------------------------------------------------ Phase 3 APIs

export function explorerModels(request: ExplorerQuery): Promise<ExplorerPage> {
  return call<ExplorerPage>("explorer_models", { request });
}

export function modelDetails(entryName: string): Promise<ModelDetails> {
  return call<ModelDetails>("model_details", { entryName });
}

export function ensureGlb(entryName: string): Promise<ConvertResult> {
  return call<ConvertResult>("ensure_glb", { entryName });
}

/** Returns raw GLB bytes (Tauri 2 raw IPC response → ArrayBuffer). */
export async function readGlbBytes(entryName: string): Promise<ArrayBuffer> {
  const invoke = await backend();
  try {
    const raw = await invoke<ArrayBuffer | Uint8Array | number[]>("read_glb_bytes", {
      entryName,
    });
    if (raw instanceof ArrayBuffer) {
      return raw;
    }
    if (raw instanceof Uint8Array) {
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
    }
    if (Array.isArray(raw)) {
      return new Uint8Array(raw).buffer;
    }
    throw new Error("Unexpected GLB response type");
  } catch (error) {
    throw normalizeError(error);
  }
}

export function glbTextureInfo(
  entryName: string,
  query: string,
  limit?: number,
  offset?: number,
): Promise<TexturePage> {
  return call<TexturePage>("glb_texture_info", { entryName, query, limit, offset });
}

export function textureThumbnail(txdEntry: string, rasterName: string): Promise<string> {
  return call<string>("texture_thumbnail", { txdEntry, rasterName });
}

/** P7-4: full-resolution TXD raster PNG data URI ("" = raster absent). */
export function textureImage(txdEntry: string, rasterName: string): Promise<string> {
  return call<string>("texture_image", { txdEntry, rasterName });
}

export function textureBrowser(
  txdEntry: string,
  query: string,
  limit?: number,
  offset?: number,
): Promise<TexturePage> {
  return call<TexturePage>("texture_browser", { txdEntry, query, limit, offset });
}

export function glbCacheInfo(): Promise<GlbCacheInfo> {
  return call<GlbCacheInfo>("glb_cache_info");
}

export function clearGlbCache(entryName?: string): Promise<number> {
  return call<number>("clear_glb_cache", { entryName: entryName ?? null });
}

export function favoritesList(): Promise<FavoriteRow[]> {
  return call<FavoriteRow[]>("favorites_list");
}

export function favoritesToggle(
  modelId: number | null,
  entryName: string,
  label: string,
): Promise<boolean> {
  return call<boolean>("favorites_toggle", { modelId, entryName, label });
}

export function pawnPresetSave(input: PawnPresetInput): Promise<PawnPresetRow> {
  return call<PawnPresetRow>("pawn_preset_save", { input });
}

export function pawnPresetList(): Promise<PawnPresetRow[]> {
  return call<PawnPresetRow[]>("pawn_preset_list");
}

export function pawnPresetDelete(id: number): Promise<number> {
  return call<number>("pawn_preset_delete", { id });
}

// --------------------------------------------------- Phase 5: IDE catalogue

export function ideDiscover(path: string): Promise<IdeDiscovery> {
  return call<IdeDiscovery>("ide_discover", { path });
}

export function ideLatestDiscovery(): Promise<IdeDiscovery | null> {
  return call<IdeDiscovery | null>("ide_latest_discovery");
}

export function ideCoverage(): Promise<IdeCoverage> {
  return call<IdeCoverage>("ide_coverage");
}

// ------------------------------------------- Phase 6: IMG discovery (P6-1)

/** Read-only: list IMG archives declared by gta.dat / found under models. No scan. */
export function imgDiscover(path: string): Promise<ImgDiscovery> {
  return call<ImgDiscovery>("img_discover", { path });
}

/**
 * Scan the selected IMG archives first, then re-import the given IDE files
 * (backend enforces that order) and return the discovery report.
 */
export function imgScanBatch(
  imgPaths: string[],
  idePaths: string[],
  includeSamp: boolean,
  includeUnreferenced: boolean,
): Promise<ImgScanBatchResult> {
  return call<ImgScanBatchResult>("img_scan_batch", {
    imgPaths,
    idePaths,
    includeSamp,
    includeUnreferenced,
  });
}

export function imgDiscoveryReport(
  includeSamp: boolean,
  includeUnreferenced: boolean,
): Promise<ImgDiscoveryReport> {
  return call<ImgDiscoveryReport>("img_discovery_report", {
    includeSamp,
    includeUnreferenced,
  });
}

// ------------------------------------------- Phase 6: COL index (P6-2)

/** Fill/refresh the validated COL index for already-scanned archives. Idempotent. */
export function backfillColIndex(): Promise<ColBackfillSummary> {
  return call<ColBackfillSummary>("backfill_col_index");
}

/** Recompute COL relations from the index without re-importing IDE. */
export function relinkColRelations(): Promise<ColRelinkSummary> {
  return call<ColRelinkSummary>("relink_col_relations");
}

/** COL index + link report with unresolved reasons and DFF classification. */
export function colLinkReport(): Promise<ColLinkReport> {
  return call<ColLinkReport>("col_link_report");
}

// ------------------------------------------- Phase 6: resolver (P6-3)

/** Paginated duplicate Model ID decisions with winner/losers/reason. */
export function resolverDecisions(
  limit?: number,
  offset?: number,
): Promise<ResolverPage> {
  return call<ResolverPage>("resolver_decisions", {
    limit: limit ?? null,
    offset: offset ?? null,
  });
}

/** Full resolver report (duplicates, entry conflicts, COL name-first). */
export function resolverReport(): Promise<ResolverReport> {
  return call<ResolverReport>("resolver_report");
}

/** Guarded resolver report export (P0-1): conflict unless overwrite confirmed. */
export function exportResolverReport(
  fileName: string | null = null,
  overwrite = false,
  expectedSize: number | null = null,
  expectedModifiedMs: number | null = null,
): Promise<ExportFileResult> {
  return call<ExportFileResult>("export_resolver_report", {
    fileName, overwrite, expectedSize, expectedModifiedMs,
  });
}

// ------------------------------------------- Phase 11: diagnostic (P11-6/P11-7)

/** Per-model resolver diagnostic (winner/losers/reason/missing/conflicts). */
export function modelDiagnostic(entryName: string): Promise<ModelDiagnostic> {
  return call<ModelDiagnostic>("model_diagnostic", { entryName });
}

/** Corpus validation aggregate over the existing index (read-only). */
export function corpusReport(): Promise<CorpusReport> {
  return call<CorpusReport>("corpus_report");
}

/** Synthetic resolver-decision benchmark 100/500/1000 assets. */
export function corpusBenchmark(): Promise<BenchmarkRow[]> {
  return call<BenchmarkRow[]>("corpus_benchmark");
}

// ------------------------------------------- Phase 13: GTA V browser

/** Open a user-chosen GTA V file/folder/RPF (read-only). */
export function gta5OpenPath(path: string): Promise<Gta5OpenResult> {
  return call<Gta5OpenResult>("gta5_open_path", { path });
}

/** Inspect one GTA V resource (`path` or `archive.rpf#entry`). */
export function gta5InspectPath(path: string): Promise<Gta5InspectResult> {
  return call<Gta5InspectResult>("gta5_inspect_path", { path });
}

// ------------------------------------------- Phase 14: conversion

/** Compat analysis + metrics + converted-IR preview, nothing written. */
export function gta5ConvertInspect(path: string, options: ConvertOptions): Promise<ConvertInspectResult> {
  return call<ConvertInspectResult>("gta5_convert_inspect", { path, options });
}

/** Export selected DFF/TXD/COL to a user folder (Phase 8 overwrite). */
export function gta5ConvertExport(
  path: string, folder: string, basename: string | null, options: ConvertOptions,
): Promise<ConvertExportResult> {
  return call<ConvertExportResult>("gta5_convert_export", { path, folder, basename, options });
}

/** Batch convert with per-item isolation; cancel via gta5ConvertCancel. */
export function gta5ConvertBatch(
  paths: string[], folder: string, options: ConvertOptions,
): Promise<BatchResult> {
  return call<BatchResult>("gta5_convert_batch", { paths, folder, options });
}

export function gta5ConvertCancel(): Promise<void> {
  return call<void>("gta5_convert_cancel");
}

/** Synthetic parse+convert+export benchmark 1/100/500/1000. */
export function gta5ConvertBenchmark(): Promise<ConvertBenchmarkRow[]> {
  return call<ConvertBenchmarkRow[]>("gta5_convert_benchmark");
}

// ------------------------------------------- Phase 15: MLO interior

/** Parse+reconstruct+validate MLO from a ytyp/ymap file or folder. */
export function gta5MloLoad(path: string): Promise<import("./interior").MloLoadResult> {
  return call("gta5_mlo_load", { path });
}

// ------------------------------------------- Phase 16: interior conversion

export function convert16Analyze(
  path: string, options: import("./interior").InteriorExportOptions,
): Promise<import("./interior").InteriorConversion> {
  return call("convert16_analyze", { path, options });
}
export function convert16Export(
  path: string, folder: string, options: import("./interior").InteriorExportOptions,
): Promise<import("./interior").InteriorExportResult> {
  return call("convert16_export", { path, folder, options });
}
export function convert16Batch(
  paths: string[], folder: string, options: import("./interior").InteriorExportOptions,
): Promise<import("./interior").InteriorBatchResult> {
  return call("convert16_batch", { paths, folder, options });
}
export function convert16Cancel(): Promise<void> {
  return call<void>("convert16_cancel");
}
export function convert16Benchmark(): Promise<import("./interior").InteriorBenchmarkRow[]> {
  return call("convert16_benchmark");
}
