// IPC wrappers for Mapping Studio scenes (SQLite persistence, Phase 4).

import { call } from "./api";
import type { ExportFileResult } from "./export-file";
import type {
  SceneBookmark,
  SceneDetail,
  SceneDraft,
  SceneDraftSummary,
  SceneObjectRow,
  SceneRemoveBuilding,
  SceneSummary,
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
