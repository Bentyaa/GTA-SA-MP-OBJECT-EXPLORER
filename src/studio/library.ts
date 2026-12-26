// Object Library data for the Mapping Studio: server-side search (paginated,
// never loads the full catalogue), favorites from SQLite, recent entries from
// localStorage.

import { explorerModels, favoritesList } from "../lib/api";
import type { ExplorerModel, ExplorerPage, FavoriteRow } from "../lib/types";

const RECENT_KEY = "object-explorer.studio-recent";
const RECENT_LIMIT = 12;

export interface LibraryEntry {
  entryName: string;
  modelId: number | null;
  modelName: string;
  section: string | null;
  sizeBytes: number;
}

export function toLibraryEntry(model: ExplorerModel): LibraryEntry {
  return {
    entryName: model.entryName,
    modelId: model.modelId,
    modelName: model.modelName ?? "",
    section: model.section,
    sizeBytes: model.sizeBytes,
  };
}

export function entryFromFavorite(row: FavoriteRow): LibraryEntry {
  return {
    entryName: row.entryName,
    modelId: row.modelId,
    modelName: row.label,
    section: null,
    sizeBytes: 0,
  };
}

export function loadRecent(): LibraryEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LibraryEntry[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e) => e && typeof e.entryName === "string")
      .map((e) => ({
        entryName: e.entryName,
        modelId: typeof e.modelId === "number" ? e.modelId : null,
        modelName: typeof e.modelName === "string" ? e.modelName : "",
        section: typeof e.section === "string" ? e.section : null,
        sizeBytes: typeof e.sizeBytes === "number" ? e.sizeBytes : 0,
      }));
  } catch {
    return [];
  }
}

export function pushRecent(entry: LibraryEntry): LibraryEntry[] {
  const current = loadRecent().filter((e) => e.entryName !== entry.entryName);
  const next = [entry, ...current].slice(0, RECENT_LIMIT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // best effort only
  }
  return next;
}

export function clearRecent(): void {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    // ignore
  }
}

export function searchLibrary(query: string, offset: number, limit = 40): Promise<ExplorerPage> {
  return explorerModels({ query, limit, offset });
}

export async function loadFavoriteEntries(): Promise<LibraryEntry[]> {
  const rows = await favoritesList();
  return rows.map(entryFromFavorite);
}

// "Add to Mapping Studio" hand-off from the Phase 3 3D Explorer: the entry is
// queued in localStorage and consumed once when the studio view boots.
const PENDING_KEY = "object-explorer.studio-pending";

export function queueStudioEntry(entry: LibraryEntry): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(entry));
  } catch {
    // best effort
  }
}

export function takeQueuedStudioEntry(): LibraryEntry | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_KEY);
    const parsed = JSON.parse(raw) as Partial<LibraryEntry>;
    if (!parsed || typeof parsed.entryName !== "string" || !parsed.entryName) return null;
    return {
      entryName: parsed.entryName,
      modelId: typeof parsed.modelId === "number" ? parsed.modelId : null,
      modelName: typeof parsed.modelName === "string" ? parsed.modelName : "",
      section: typeof parsed.section === "string" ? parsed.section : null,
      sizeBytes: typeof parsed.sizeBytes === "number" ? parsed.sizeBytes : 0,
    };
  } catch {
    return null;
  }
}
