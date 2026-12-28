// IPC wrappers for Mapping Studio scenes (SQLite persistence, Phase 4).

import { call } from "./api";
import type { ExportFileResult, ExportFolderInfo } from "./export-file";
import type {
  SceneBookmark,
  SceneDetail,
  SceneDraft,
  SceneDraftSummary,
  SceneExportHistoryEntry,
  SceneExportPreset,
  SceneObjectRow,
  SceneRemoveBuilding,
  SceneSummary,
  GroupTemplateRow,
} from "./types";

export function sceneList(): Promise<SceneSummary[]> {
  return call<SceneSummary[]>("scene_list");
}

export function sceneCreate(name: string, description?: string): Promise<SceneSummary> {
  return call<SceneSummary>("scene_create", { name, description: description ?? "" });
}

export function sceneLoad(sceneId: number): Promise<SceneDetail> {
  return call<SceneDetail>("scene_load", { sceneId });
}

export function sceneSave(sceneId: number, objects: SceneObjectRow[]): Promise<SceneSummary> {
  return call<SceneSummary>("scene_save", { sceneId, objects });
}

export function sceneRename(sceneId: number, name: string): Promise<SceneSummary> {
  return call<SceneSummary>("scene_rename", { sceneId, name });
}

export function sceneDuplicate(sceneId: number): Promise<SceneSummary> {
  return call<SceneSummary>("scene_duplicate", { sceneId });
}

export function sceneDelete(sceneId: number): Promise<number> {
  return call<number>("scene_delete", { sceneId });
}

/** Replaces a scene's camera bookmarks (P9-6); returns persisted list. */
export function sceneBookmarksSave(
  sceneId: number,
  bookmarks: SceneBookmark[],
): Promise<SceneBookmark[]> {
  return call<SceneBookmark[]>("scene_bookmarks_save", { sceneId, bookmarks });
}

/** Replaces a scene's RemoveBuilding entries; returns persisted list. */
export function sceneRemoveBuildingsSave(
  sceneId: number,
  removeBuildings: SceneRemoveBuilding[],
): Promise<SceneRemoveBuilding[]> {
  return call<SceneRemoveBuilding[]>("scene_remove_buildings_save", {
    sceneId,
    removeBuildings,
  });
}

/**
 * Writes the autosave draft (P9-6) for a scene, or for never-saved
 * work when sceneId is null. Never touches the manual save rows.
 */
export function sceneDraftSave(
  sceneId: number | null,
  sceneName: string,
  baseUpdatedAt: string,
  objects: SceneObjectRow[],
  removeBuildings: SceneRemoveBuilding[] = [],
): Promise<SceneDraftSummary> {
  return call<SceneDraftSummary>("scene_draft_save", {
    sceneId,
    sceneName,
    baseUpdatedAt,
    objects,
    removeBuildings,
  });
}

export function sceneDraftList(): Promise<SceneDraftSummary[]> {
  return call<SceneDraftSummary[]>("scene_draft_list");
}

export function sceneDraftLoad(draftKey: string): Promise<SceneDraft | null> {
  return call<SceneDraft | null>("scene_draft_load", { draftKey });
}

export function sceneDraftClear(draftKey: string): Promise<number> {
  return call<number>("scene_draft_clear", { draftKey });
}

/**
 * Saves export-dialog settings (P10-4 Stage 3) as the global
 * fallback always, plus the scene's own preset when sceneId is not
 * null (null = never-saved work). Returns the persisted preset.
 */
export function sceneExportPresetSave(
  sceneId: number | null,
  preset: SceneExportPreset,
): Promise<SceneExportPreset> {
  return call<SceneExportPreset>("scene_export_preset_save", { sceneId, preset });
}

/** Global fallback export preset; null before the first export. */
export function exportPresetGlobalLoad(): Promise<SceneExportPreset | null> {
  return call<SceneExportPreset | null>("export_preset_global_load");
}

/**
 * Records one completed export in the scene's history (pruned to
 * the 50 newest server-side); returns the newest 20, newest first.
 */
export function sceneExportHistoryRecord(
  sceneId: number,
  target: string,
  objectCount: number,
  fileName: string,
  path: string,
): Promise<SceneExportHistoryEntry[]> {
  return call<SceneExportHistoryEntry[]>("scene_export_history_record", {
    sceneId,
    target,
    objectCount,
    fileName,
    path,
  });
}

/** Lists all group templates (P10-11), payload JSON verbatim. */
export function groupTemplateList(): Promise<GroupTemplateRow[]> {
  return call<GroupTemplateRow[]>("group_template_list");
}

/** Saves a new template; duplicate names are rejected server-side. */
export function groupTemplateSave(
  name: string,
  payloadJson: string,
): Promise<GroupTemplateRow> {
  return call<GroupTemplateRow>("group_template_save", { name, payloadJson });
}

export function groupTemplateRename(
  id: number,
  name: string,
): Promise<GroupTemplateRow> {
  return call<GroupTemplateRow>("group_template_rename", { id, name });
}

/** Deletes only the template row; scenes are never touched. */
export function groupTemplateDelete(id: number): Promise<number> {
  return call<number>("group_template_delete", { id });
}

/** Guarded `.pwn` export (P0-1): conflict unless overwrite is confirmed. */
export function exportPawnFile(
  fileName: string,
  content: string,
  overwrite = false,
  expectedSize: number | null = null,
  expectedModifiedMs: number | null = null,
): Promise<ExportFileResult> {
  return call<ExportFileResult>("export_pawn_file", {
    fileName, content, overwrite, expectedSize, expectedModifiedMs,
  });
}

/** Current export folder: user choice when set, else the default (P10-13). */
export function exportFolderGet(): Promise<ExportFolderInfo> {
  return call<ExportFolderInfo>("export_folder_get");
}

/**
 * Validates + persists a user-chosen export folder. The backend
 * rejects production paths (incl. symlink/junction targets),
 * non-folders, and unwritable folders; rejection changes nothing.
 */
export function exportFolderSet(path: string): Promise<ExportFolderInfo> {
  return call<ExportFolderInfo>("export_folder_set", { path });
}

/** Back to the default Documents exports folder. */
export function exportFolderReset(): Promise<ExportFolderInfo> {
  return call<ExportFolderInfo>("export_folder_reset");
}
