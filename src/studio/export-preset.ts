// Export-dialog preset defaults + sanitizing (Phase 10 P10-4 Stage 3).
//
// Pure module: no DOM, no IPC. Persistence lives in Rust
// (src-tauri/src/scenes.rs ExportPresetRow, migration 0017) behind
// the wrappers in src/lib/scenes.ts; the view owns dialog wiring.
//
// DEFAULT_EXPORT_PRESET is exactly the export dialog's previous
// hard-coded initial state, except scope: the old dialog picked
// "selected" when a selection existed, which is a per-open UI choice,
// so the stored default scope is "all" and the view may still
// override it on open. Treat the constant as read-only — spread it
// before mutating.

import type { SceneExportPreset } from "../lib/types";
import { PAWN_FLOAT_MAX, type PawnTarget } from "./pawn";

export const DEFAULT_EXPORT_PRESET: SceneExportPreset = {
  scope: "all",
  target: "streamer",
  precision: 3,
  comments: true,
  groupComments: true,
  playerId: 0,
  drawDistance: 0,
  worldId: -1,
  interiorId: -1,
  streamerPlayerId: -1,
  streamDistance: 300,
  streamerDrawDistance: 0,
  areaId: -1,
  priority: 0,
  skipInvisible: true,
};

const SCOPES: readonly SceneExportPreset["scope"][] = ["all", "selected"];
const TARGETS: readonly PawnTarget[] = ["samp", "player", "streamer", "streamer-ex"];
/** Signed 32-bit Pawn cell range, mirroring Rust validation. */
const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}

function boolOr(raw: unknown, fallback: boolean): boolean {
  return typeof raw === "boolean" ? raw : fallback;
}

/** Integer field: must be a whole number inside the i32 cell range. */
function intOr(raw: unknown, fallback: number): number {
  return typeof raw === "number" &&
    Number.isInteger(raw) &&
    raw >= INT32_MIN &&
    raw <= INT32_MAX
    ? raw
    : fallback;
}

/** Distance field: must be a finite Pawn Float. */
function floatOr(raw: unknown, fallback: number): number {
  return typeof raw === "number" && Number.isFinite(raw) && Math.abs(raw) <= PAWN_FLOAT_MAX
    ? raw
    : fallback;
}

/**
 * Builds a valid preset from untrusted data (stored JSON, old
 * payloads, partial objects). Every field falls back independently
 * to DEFAULT_EXPORT_PRESET when missing or invalid — the same bounds
 * Rust enforces on save — so one bad field never discards the rest,
 * and the result always passes Rust validation. Unknown extra
 * fields are dropped. Always returns a fresh object.
 */
export function sanitizeExportPreset(raw: unknown): SceneExportPreset {
  const d = DEFAULT_EXPORT_PRESET;
  if (!isRecord(raw)) return { ...d };
  const precision =
    typeof raw.precision === "number" &&
    Number.isInteger(raw.precision) &&
    raw.precision >= 0 &&
    raw.precision <= 6
      ? raw.precision
      : d.precision;
  return {
    scope: SCOPES.includes(raw.scope as SceneExportPreset["scope"])
      ? (raw.scope as SceneExportPreset["scope"])
      : d.scope,
    target: TARGETS.includes(raw.target as PawnTarget)
      ? (raw.target as PawnTarget)
      : d.target,
    precision,
    comments: boolOr(raw.comments, d.comments),
    groupComments: boolOr(raw.groupComments, d.groupComments),
    playerId: intOr(raw.playerId, d.playerId),
    drawDistance: floatOr(raw.drawDistance, d.drawDistance),
    worldId: intOr(raw.worldId, d.worldId),
    interiorId: intOr(raw.interiorId, d.interiorId),
    streamerPlayerId: intOr(raw.streamerPlayerId, d.streamerPlayerId),
    streamDistance: floatOr(raw.streamDistance, d.streamDistance),
    streamerDrawDistance: floatOr(raw.streamerDrawDistance, d.streamerDrawDistance),
    areaId: intOr(raw.areaId, d.areaId),
    priority: intOr(raw.priority, d.priority),
    skipInvisible: boolOr(raw.skipInvisible, d.skipInvisible),
  };
}

/** Field-by-field equality (both presets assumed already sanitized). */
export function presetEquals(a: SceneExportPreset, b: SceneExportPreset): boolean {
  return (
    a.scope === b.scope &&
    a.target === b.target &&
    a.precision === b.precision &&
    a.comments === b.comments &&
    a.groupComments === b.groupComments &&
    a.playerId === b.playerId &&
    a.drawDistance === b.drawDistance &&
    a.worldId === b.worldId &&
    a.interiorId === b.interiorId &&
    a.streamerPlayerId === b.streamerPlayerId &&
    a.streamDistance === b.streamDistance &&
    a.streamerDrawDistance === b.streamerDrawDistance &&
    a.areaId === b.areaId &&
    a.priority === b.priority &&
    a.skipInvisible === b.skipInvisible
  );
}
