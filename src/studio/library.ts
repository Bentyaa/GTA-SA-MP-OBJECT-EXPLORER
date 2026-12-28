// Object Library data for the Mapping Studio: server-side search (paginated,
// never loads the full catalogue), favorites from SQLite, recent entries from
// localStorage.

import { explorerModels, favoritesList } from "../lib/api";
import type {
  ExplorerModel,
  ExplorerPage,
  ExplorerQuery,
  FavoriteRow,
} from "../lib/types";

const RECENT_KEY = "object-explorer.studio-recent";
const RECENT_LIMIT = 12;

export interface LibraryEntry {
  entryName: string;
  modelId: number | null;
  modelName: string;
  section: string | null;
  sizeBytes: number;
  // P10-6 badge data from the explorer page. Optional: favorites,
  // recents stored before P10-6 and hand-built entries do not carry
  // it, and absence means "unknown", never a fabricated status.
  ideCategory?: string | null;
  ideDefinitions?: number;
  dffResolved?: boolean;
  /** null = no IDE definition (unknown); undefined = not carried. */
  txdResolved?: boolean | null;
  colResolved?: boolean | null;
  relationsStale?: boolean;
}

/** P10-6 optional server-side filters for searchLibrary. */
export type LibrarySearchFilters = Pick<
  ExplorerQuery,
  "category" | "section" | "dffStatus" | "txdStatus" | "colStatus" | "sort" | "withModelId"
>;

export function toLibraryEntry(model: ExplorerModel): LibraryEntry {
  return {
    entryName: model.entryName,
    modelId: model.modelId,
    modelName: model.modelName ?? "",
    section: model.section,
    sizeBytes: model.sizeBytes,
    ideCategory: model.ideCategory,
    ideDefinitions: model.ideDefinitions,
    dffResolved: model.dffResolved,
    txdResolved: model.txdResolved,
    colResolved: model.colResolved,
    relationsStale: model.relationsStale,
  };
}

/** Keeps only well-typed P10-6 badge fields from stored JSON. */
function badgeFields(e: Partial<LibraryEntry>): Partial<LibraryEntry> {
  const out: Partial<LibraryEntry> = {};
  if (typeof e.ideCategory === "string" || e.ideCategory === null) out.ideCategory = e.ideCategory;
  if (typeof e.ideDefinitions === "number") out.ideDefinitions = e.ideDefinitions;
  if (typeof e.dffResolved === "boolean") out.dffResolved = e.dffResolved;
  if (typeof e.txdResolved === "boolean" || e.txdResolved === null) out.txdResolved = e.txdResolved;
  if (typeof e.colResolved === "boolean" || e.colResolved === null) out.colResolved = e.colResolved;
  if (typeof e.relationsStale === "boolean") out.relationsStale = e.relationsStale;
  return out;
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
        ...badgeFields(e),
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

/**
 * Server-side library search. The 4th argument carries the P10-6
 * category/section/status/sort filters; omitting it keeps the exact
 * pre-P10-6 behaviour (name-asc, no filters). The returned page
 * includes category/section facets and queryMs for the filter UI.
 */
export function searchLibrary(
  query: string,
  offset: number,
  limit = 40,
  filters?: LibrarySearchFilters,
): Promise<ExplorerPage> {
  return explorerModels({ query, limit, offset, ...filters });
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
      ...badgeFields(parsed),
    };
  } catch {
    return null;
  }
}
