import type { DbStatus } from "./types";

export type RouteId =
  | "dashboard"
  | "objects"
  | "assets"
  | "ide"
  | "viewer"
  | "studio"
  | "textures"
  | "collision"
  | "favorites"
  | "settings"
  | "gta5";

export type BadgeTone = "ok" | "warn" | "error";

/** Services the shell exposes to each view. */
export interface ViewContext {
  /** Latest database status snapshot, or null when unavailable. */
  status: DbStatus | null;
  /** Last backend error message, if any. */
  backendError: string | null;
  /** Re-reads status from the backend and refreshes the shell. */
  reloadStatus(): Promise<void>;
  navigate(route: RouteId): void;
  /** Updates the topbar subtitle for the current view. */
  setSubtitle(text: string): void;
  /** Updates the topbar status badge. */
  setStatusBadge(text: string, tone: BadgeTone): void;
  /** Toggles the refresh button disabled state. */
  setBusy(busy: boolean): void;
}
