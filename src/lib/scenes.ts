// IPC wrappers for Mapping Studio scenes (SQLite persistence, Phase 4).

import { call } from "./api";
import type { ExportFileResult } from "./export-file";
import type { SceneDetail, SceneObjectRow, SceneSummary } from "./types";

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
