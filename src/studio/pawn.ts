// Pawn exporter for the Mapping Studio.
//
// Function signatures below are verified against upstream sources:
//  * open.mp docs / SA-MP Wiki:
//      CreateObject(modelid, Float:X, Float:Y, Float:Z, Float:rX, Float:rY, Float:rZ, Float:DrawDistance = 0.0)
//      CreatePlayerObject(playerid, modelid, Float:X, Float:Y, Float:Z, Float:rX, Float:rY, Float:rZ, Float:DrawDistance = 0.0)
//  * samp-streamer-plugin streamer.inc v2.9.6 (Streamer_IncludeFileVersion = 0x296):
//      native CreateDynamicObject(modelid, Float:x, Float:y, Float:z, Float:rx, Float:ry, Float:rz,
//          worldid = -1, interiorid = -1, playerid = -1,
//          Float:streamdistance = STREAMER_OBJECT_SD, Float:drawdistance = STREAMER_OBJECT_DD,
//          areaid = -1, priority = 0);
//      native CreateDynamicObjectEx(modelid, Float:x, Float:y, Float:z, Float:rx, Float:ry, Float:rz,
//          Float:streamdistance = STREAMER_OBJECT_SD, Float:drawdistance = STREAMER_OBJECT_DD,
//          const worlds[] = { -1 }, const interiors[] = { -1 }, const players[] = { -1 },
//          const areas[] = { -1 }, priority = 0, maxworlds = sizeof worlds, ...);
//
// SA-MP, open.mp and streamer 2.9.6 have NO scale parameter/native for objects.
// Scale is a preview-only property: an object with scale != 1 is still written
// to the code (without scale) and reported in `warnings` + a trailing comment.

export type PawnTarget = "samp" | "player" | "streamer" | "streamer-ex";

export interface PawnExportItem {
  instanceId: string;
  instanceName: string;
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
  groupName: string;
  entryName?: string;
}

export interface PawnExportOptions {
  target: PawnTarget;
  /** Decimal places, 0..6. */
  precision: number;
  /** Emit `// <instance name>` comments above each call. */
  comments: boolean;
  /** Emit `// Group: <name>` headers when the group changes. */
  groupComments: boolean;
  /** Skip objects hidden in the viewport (default true). */
  skipInvisible?: boolean;
  sceneName?: string;
  /** `playerid` for CreatePlayerObject (default 0). */
  playerId?: number;
  /** DrawDistance for CreateObject/CreatePlayerObject (0 = omit / default). */
  drawDistance?: number;
  /** Streamer CreateDynamicObject parameters. */
  worldId?: number;
  interiorId?: number;
  streamerPlayerId?: number;
  streamDistance?: number;
  streamerDrawDistance?: number;
  areaId?: number;
  priority?: number;
}

export interface SkippedObject {
  instanceId: string;
  instanceName: string;
  entryName: string;
  reason: string;
}

export interface PawnExportResult {
  code: string;
  exported: number;
  skipped: SkippedObject[];
  warnings: string[];
}

export const TARGET_LABELS: Record<PawnTarget, string> = {
  samp: "CreateObject (SA-MP / open.mp)",
  player: "CreatePlayerObject",
  streamer: "CreateDynamicObject (streamer)",
  "streamer-ex": "CreateDynamicObjectEx (streamer)",
};

const STREAMER_OBJECT_SD = 300.0;
const STREAMER_OBJECT_DD = 0.0;
const SCALE_EPSILON = 1e-3;

function clampPrecision(value: number): number {
  if (!Number.isFinite(value)) return 3;
  return Math.max(0, Math.min(6, Math.round(value)));
}

/** Fixed-precision number without "-0.000". */
export function formatPawnNumber(value: number, precision: number): string {
  const p = clampPrecision(precision);
  const factor = 10 ** p;
  const safeValue = Number.isFinite(value) ? value : 0;
  const rounded = Math.round((safeValue + Math.sign(safeValue) * Number.EPSILON) * factor) / factor;
  const safe = Object.is(rounded, -0) || Math.abs(rounded) < 0.5 / factor ? 0 : rounded;
  return safe.toFixed(p);
}

function commentText(raw: string, max = 72): string {
  const clean = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function hasScale(item: PawnExportItem): boolean {
  return (
    Math.abs(item.sx - 1) > SCALE_EPSILON ||
    Math.abs(item.sy - 1) > SCALE_EPSILON ||
    Math.abs(item.sz - 1) > SCALE_EPSILON
  );
}

function intText(n: number): string {
  return String(Math.trunc(n));
}

function callFor(
  item: PawnExportItem,
  modelId: number,
  options: PawnExportOptions,
  precision: number,
): string {
  const x = formatPawnNumber(item.x, precision);
  const y = formatPawnNumber(item.y, precision);
  const z = formatPawnNumber(item.z, precision);
  const rx = formatPawnNumber(item.rx, precision);
  const ry = formatPawnNumber(item.ry, precision);
  const rz = formatPawnNumber(item.rz, precision);

  switch (options.target) {
    case "samp": {
      const dd = options.drawDistance ?? 0;
      const tail = dd > 0 ? `, ${formatPawnNumber(dd, precision)}` : "";
      return `CreateObject(${intText(modelId)}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}${tail});`;
    }
    case "player": {
      const playerId = Math.trunc(options.playerId ?? 0);
      const dd = options.drawDistance ?? 0;
      const tail = dd > 0 ? `, ${formatPawnNumber(dd, precision)}` : "";
      return `CreatePlayerObject(${intText(playerId)}, ${intText(modelId)}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}${tail});`;
    }
    case "streamer": {
      const worldId = Math.trunc(options.worldId ?? -1);
      const interiorId = Math.trunc(options.interiorId ?? -1);
      const playerId = Math.trunc(options.streamerPlayerId ?? -1);
      const sd = formatPawnNumber(options.streamDistance ?? STREAMER_OBJECT_SD, precision);
      const dd = formatPawnNumber(options.streamerDrawDistance ?? STREAMER_OBJECT_DD, precision);
      const areaId = Math.trunc(options.areaId ?? -1);
      const priority = Math.trunc(options.priority ?? 0);
      const tail = areaId !== -1 || priority !== 0 ? `, ${intText(areaId)}, ${intText(priority)}` : "";
      return `CreateDynamicObject(${intText(modelId)}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}, ${intText(worldId)}, ${intText(interiorId)}, ${intText(playerId)}, ${sd}, ${dd}${tail});`;
    }
    case "streamer-ex": {
      const worldId = Math.trunc(options.worldId ?? -1);
      const interiorId = Math.trunc(options.interiorId ?? -1);
      const playerId = Math.trunc(options.streamerPlayerId ?? -1);
      const areaId = Math.trunc(options.areaId ?? -1);
      const priority = Math.trunc(options.priority ?? 0);
      const sd = formatPawnNumber(options.streamDistance ?? STREAMER_OBJECT_SD, precision);
      const dd = formatPawnNumber(options.streamerDrawDistance ?? STREAMER_OBJECT_DD, precision);
      return (
        `CreateDynamicObjectEx(${intText(modelId)}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}, ${sd}, ${dd}, ` +
        `{${intText(worldId)}}, {${intText(interiorId)}}, {${intText(playerId)}}, {${intText(areaId)}}, ${intText(priority)});`
      );
    }
    default:
      return "";
  }
}

function isExportableId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Exports scene items as Pawn source. Pure function — no DOM, no IPC. */
export function exportPawn(items: PawnExportItem[], options: PawnExportOptions): PawnExportResult {
  const precision = clampPrecision(options.precision);
  const skipInvisible = options.skipInvisible !== false;
  const skipped: SkippedObject[] = [];
  const warnings: string[] = [];
  const body: string[] = [];
  let exported = 0;
  let lastGroup = "";
  let groupHeaderWritten = false;

  for (const item of items) {
    const label = commentText(item.instanceName || item.entryName || item.instanceId || "object", 48);
    const entry = item.entryName ?? "";

    if (skipInvisible && !item.visible) {
      skipped.push({
        instanceId: item.instanceId,
        instanceName: item.instanceName,
        entryName: entry,
        reason: "disembunyikan di viewport",
      });
      continue;
    }
    if (!isExportableId(item.modelId)) {
      skipped.push({
        instanceId: item.instanceId,
        instanceName: item.instanceName,
        entryName: entry,
        reason: "Model ID tidak diketahui (tidak ada di IDE)",
      });
      continue;
    }

    const scalePreviewOnly = hasScale(item);
    if (scalePreviewOnly) {
      const scaleText = [item.sx, item.sy, item.sz].map((s) => formatPawnNumber(s, 3)).join(", ");
      warnings.push(
        `[${label}] skala (${scaleText}) tidak didukung ${TARGET_LABELS[options.target]} — diekspor tanpa skala`,
      );
    }

    if (options.groupComments) {
      const group = item.groupName ?? "";
      if (group !== lastGroup || !groupHeaderWritten) {
        if (body.length > 0) body.push("");
        body.push(`// Group: ${group ? commentText(group) : "(tanpa grup)"}`);
        lastGroup = group;
        groupHeaderWritten = true;
      }
    }

    if (options.comments) {
      const modelSuffix = item.modelName ? ` — ${commentText(item.modelName)}` : "";
      const scaleSuffix = scalePreviewOnly ? " [scale preview-only]" : "";
      body.push(`// ${label}${modelSuffix}${scaleSuffix}`);
    }

    const call = callFor(item, item.modelId, options, precision);
    body.push(scalePreviewOnly && !options.comments ? `${call} // scale preview-only` : call);
    exported += 1;
  }

  const lines: string[] = [];
  lines.push("// GTA SA-MP Object Explorer — Mapping Studio");
  if (options.sceneName) {
    lines.push(`// Scene: ${commentText(options.sceneName)}`);
  }
  lines.push(`// Target: ${TARGET_LABELS[options.target]} (${options.target})`);
  lines.push(`// Objects: exported ${exported}, skipped ${skipped.length}, scale warnings ${warnings.length}`);
  lines.push("// Paste these calls into OnGameModeInit (or another init callback).");
  const includeName = options.target === "samp" || options.target === "player" ? "a_samp" : "streamer";
  lines.push(`#include <${includeName}>`);
  lines.push("");

  if (body.length === 0) {
    lines.push("// (tidak ada objek yang diekspor)");
  } else {
    lines.push(...body);
  }

  if (skipped.length > 0 || warnings.length > 0) {
    lines.push("");
    lines.push(`// --- Catatan export (${skipped.length} dilewati, ${warnings.length} peringatan) ---`);
    for (const s of skipped) {
      lines.push(
        `// SKIPPED [${commentText(s.instanceName || s.instanceId, 40)}] ${commentText(s.entryName, 40)}: ${commentText(s.reason, 80)}`,
      );
    }
    for (const w of warnings) {
      lines.push(`// WARNING ${commentText(w, 140)}`);
    }
  }
  lines.push("");

  return { code: lines.join("\r\n"), exported, skipped, warnings };
}
