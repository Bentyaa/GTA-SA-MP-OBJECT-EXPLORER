// Pawn exporter for the Mapping Studio + the single shared Pawn call
// generator used by both the Studio exporter and the viewer Inspector
// (Phase 6 P6-4; see PAWN_COMPATIBILITY_AUDIT.md).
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
//
// Material slots ARE exported (texture+color P7-2, material-text P7-3):
// an object with valid materials captures its handle
// (`new obj_<n> = Create…(…);`) followed by one Set…Material[Text] call
// per slot, in slot order (signatures per PAWN_COMPATIBILITY_AUDIT.md
// §5.1):
//   samp:         SetObjectMaterial(objectid, materialindex, modelid,
//                     txdname[], texturename[], materialcolor = 0)
//                 SetObjectMaterialText(objectid, text[], materialindex = 0,
//                     materialsize, fontface[], fontsize, bold, fontcolor,
//                     backcolor, textalignment)
//   player:       SetPlayerObjectMaterial(playerid, objectid, ...)
//                 SetPlayerObjectMaterialText(playerid, objectid, text[], ...)
//   streamer(-ex): SetDynamicObjectMaterial(objectid, materialindex, modelid,
//                     const txdname[], const texturename[], materialcolor = 0)
//                 SetDynamicObjectMaterialText(objectid, materialindex,
//                     const text[], materialsize, ...) — note materialindex
//                     BEFORE text, unlike the built-in order.
// Objects without materials keep the exact pre-P7-2 call line (no handle
// capture). Invalid material data is never emitted: the object is
// exported without its material lines and a warning records why
// (over-limit text/fontSize included — never truncated silently).
// Collision toggle is still NOT exported; the header states that.
//
// Validation rules (audit B1-B5, R1-R7; nothing is changed silently):
//  * Non-finite coordinates/rotation: object skipped with a recorded
//    reason, never silently exported as 0.
//  * modelId 0: skipped with a recorded reason (server behaviour for
//    model 0 is unverified, so it is never exported silently).
//  * Non-finite global parameters (player/world/interior/area/priority/
//    distances): export throws a clear error instead of emitting an
//    invalid literal. Only parameters the chosen target uses are checked.
//  * Streamer streamdistance < 0 is the documented "static" behaviour
//    (always visible): exported as-is with a recorded note.
//  * Draw distance < 0 is unverified: never emitted; the documented
//    default (omitted for samp/player, 0.0 for streamer) is used and a
//    warning is recorded.
//  * Rotation is normalized to [0, 360); a warning records any change.
//  * samp/player exports above MAX_OBJECTS (1000) carry a footer warning.
//  * Coordinates beyond the normal map boundary (|x| or |y| > 3000),
//    interior ids outside the documented 0..255 (-1 = all interiors for
//    streamer), other negative ids below the documented -1 default,
//    streamdistance 0 / > 600, precision 0 / clamped precision, and
//    truncated non-integer parameters are all recorded as warnings.
//    Ranges the audit could not verify (world/player/area upper bounds,
//    priority range, modelId upper bound) are deliberately NOT invented;
//    they are documented as unverified in PAWN_COMPATIBILITY_AUDIT.md.
//  * P7-6 extreme inputs: the only hard bounds applied are the Pawn
//    language representation itself, not invented API limits — integers
//    must fit a signed 32-bit cell, and Float values must fit the finite
//    single-precision range a 32-bit cell holds (a finite double such as
//    1e308 is rejected/skipped with a recorded reason instead of becoming
//    the invalid literal `Infinity.000`). A distance that is non-zero
//    but rounds to 0.000 at the chosen precision is warned about, because
//    the emitted 0 changes its meaning (e.g. a tiny negative
//    streamdistance loses the documented static behaviour).

import {
  cloneMaterials,
  escapePawnString,
  formatColorARGB,
  hasNonAscii,
  isTextSlot,
  materialSizeName,
  validateMaterials,
  type MaterialSlot,
} from "./material";
import { groupDisplayPath } from "./groups";

export type { MaterialSlot };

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
  /** Material slots, texture+color (P7-2) and text (P7-3); absent/empty = none. */
  materials?: MaterialSlot[];
}

/** Transform + model for a single generated call (viewer + Studio share this). */
export interface PawnCallInput {
  modelId: number | null;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
}

export interface PawnCallOptions {
  target: PawnTarget;
  /** Decimal places, 0..6. */
  precision: number;
  /**
   * `playerid` for CreatePlayerObject (default 0). The Studio exporter
   * writes this literal (retained P6-4 behaviour; Bent has not decided
   * literal vs variable for the Studio). The viewer passes
   * `playerIdMode: "variable"` so its single call reads `playerid`,
   * matching an OnPlayerConnect-style paste context. The difference is
   * an explicit context parameter, not two generators.
   */
  playerId?: number;
  playerIdMode?: "literal" | "variable";
  /** DrawDistance for CreateObject/CreatePlayerObject (0 = omit / default). */
  drawDistance?: number;
  /** Streamer CreateDynamicObject parameters (global for the export). */
  worldId?: number;
  interiorId?: number;
  streamerPlayerId?: number;
  streamDistance?: number;
  streamerDrawDistance?: number;
  areaId?: number;
  priority?: number;
}

/** One RemoveBuildingForPlayer entry (scene-level, per-player native). */
export interface RemoveBuildingInput {
  modelId: number;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface PawnExportOptions extends PawnCallOptions {
  /**
   * Scene RemoveBuilding entries. Emitted for every target in their
   * own OnPlayerConnect section: RemoveBuildingForPlayer is a native
   * SA-MP per-player call, not a streamer/object call, so it never
   * belongs in the OnGameModeInit object section.
   */
  removeBuildings?: RemoveBuildingInput[];
  /** Emit `// <instance name>` comments above each call. */
  comments: boolean;
  /** Emit `// Group: <name>` headers when the group changes. */
  groupComments: boolean;
  /** Skip objects hidden in the viewport (default true). */
  skipInvisible?: boolean;
  sceneName?: string;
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
  /** RemoveBuildingForPlayer lines emitted (invalid ones are warned). */
  removeBuildingsExported: number;
  skipped: SkippedObject[];
  warnings: string[];
}

export interface PawnCallResult {
  /** The call line, or null when the input was rejected (see skipReason). */
  call: string | null;
  skipReason: string | null;
  warnings: string[];
}

export const TARGET_LABELS: Record<PawnTarget, string> = {
  samp: "CreateObject (SA-MP / open.mp)",
  player: "CreatePlayerObject",
  streamer: "CreateDynamicObject (streamer)",
  "streamer-ex": "CreateDynamicObjectEx (streamer)",
};

/** Documented MAX_OBJECTS for CreateObject/CreatePlayerObject (audit §2.1). */
export const PAWN_MAX_OBJECTS = 1000;

const STREAMER_OBJECT_SD = 300.0;
const STREAMER_OBJECT_DD = 0.0;
const SCALE_EPSILON = 1e-3;
/** Normal map boundary; camera-collision behaviour changes beyond ±3000. */
const MAP_BOUNDARY = 3000;
/** Streamer cell distance default; streamdistance above it loses indexing. */
const STREAMER_CELL_DISTANCE = 600;
/** Documented interior count (open.mp Limits: Interiors 256). */
const MAX_INTERIOR_ID = 255;
/** Signed 32-bit Pawn cell range: the hard bound for integer literals. */
export const PAWN_CELL_MIN = -2147483648;
export const PAWN_CELL_MAX = 2147483647;
/**
 * Largest finite Pawn Float: a Float lives in one 32-bit cell as
 * single-precision, so a finite double beyond this has no finite Pawn
 * representation. This is a language bound, not an API limit.
 */
export const PAWN_FLOAT_MAX = 3.4028234663852886e38;

function clampPrecision(value: number): number {
  if (!Number.isFinite(value)) return 3;
  return Math.max(0, Math.min(6, Math.round(value)));
}

/** Expands exponential notation ("1e+21") into plain digits. */
function expandExponential(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!match) return text;
  const [, sign, intPart, fracPart = "", expText] = match;
  const exp = Number(expText);
  const digits = intPart + fracPart;
  const point = intPart.length + exp;
  if (point <= 0) return `${sign}0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return `${sign}${digits}${"0".repeat(point - digits.length)}`;
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

/**
 * Fixed-precision number without "-0.000" and without exponential
 * notation. Throws on non-finite input instead of silently returning 0
 * (audit B1): callers must validate/skip before formatting.
 */
export function formatPawnNumber(value: number, precision: number): string {
  if (!Number.isFinite(value)) {
    throw new RangeError(`formatPawnNumber: nilai bukan angka finite (${String(value)})`);
  }
  if (Math.abs(value) > PAWN_FLOAT_MAX) {
    // Without this guard the rounding multiplication below overflows to
    // Infinity and the literal would come out as `Infinity.000`.
    throw new RangeError(
      `formatPawnNumber: nilai ${String(value)} melewati Float Pawn finite terbesar ` +
        `(${PAWN_FLOAT_MAX}) — tidak ada representasi Float 32-bit untuk nilai ini`,
    );
  }
  const p = clampPrecision(precision);
  const factor = 10 ** p;
  const rounded = Math.round((value + Math.sign(value) * Number.EPSILON) * factor) / factor;
  const safe = Object.is(rounded, -0) || Math.abs(rounded) < 0.5 / factor ? 0 : rounded;
  const text = expandExponential(safe.toFixed(p));
  return p > 0 && !text.includes(".") ? `${text}.${"0".repeat(p)}` : text;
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

/** Integer literal without exponential notation; input must be finite. */
function intText(n: number): string {
  return BigInt(Math.trunc(n)).toString();
}

/** Normalizes an angle to [0, 360). Input must be finite. */
export function normalizePawnRotation(degrees: number): number {
  const wrapped = degrees % 360;
  const normalized = wrapped < 0 ? wrapped + 360 : wrapped;
  return Object.is(normalized, -0) ? 0 : normalized;
}

/** Rotation literal: normalized, and a rounded-up 360.000 wraps to 0. */
function rotationText(degrees: number, precision: number): string {
  const text = formatPawnNumber(normalizePawnRotation(degrees), precision);
  return Number(text) >= 360 ? formatPawnNumber(0, precision) : text;
}

interface ResolvedOptions {
  target: PawnTarget;
  precision: number;
  playerId: number;
  playerIdMode: "literal" | "variable";
  drawDistance: number;
  worldId: number;
  interiorId: number;
  streamerPlayerId: number;
  streamDistance: number;
  streamerDrawDistance: number;
  areaId: number;
  priority: number;
}

function requireFinite(name: string, value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(
      `Parameter ekspor ${name} bukan angka finite — ekspor dibatalkan, perbaiki nilai parameter tersebut`,
    );
  }
  return value;
}

function resolveIntParam(
  name: string,
  value: number | undefined,
  fallback: number,
  warnings: string[],
): number {
  const raw = requireFinite(name, value ?? fallback);
  const truncated = Math.trunc(raw);
  if (truncated !== raw) {
    warnings.push(`parameter ${name} ${raw} bukan bilangan bulat — dipotong menjadi ${truncated}`);
  }
  if (truncated < PAWN_CELL_MIN || truncated > PAWN_CELL_MAX) {
    // Same rejection pattern as a non-finite global parameter: a literal
    // outside the signed 32-bit cell cannot be written honestly (whether
    // pawncc would wrap or error is unverified, so it is never emitted).
    throw new RangeError(
      `Parameter ekspor ${name} ${truncated} di luar cell Pawn 32-bit ` +
        `(${PAWN_CELL_MIN}..${PAWN_CELL_MAX}) — ekspor dibatalkan, perbaiki nilai parameter tersebut`,
    );
  }
  return truncated;
}

/** Finite + representable as a Pawn Float, else the export is rejected. */
function requirePawnFloat(name: string, value: number): number {
  requireFinite(name, value);
  if (Math.abs(value) > PAWN_FLOAT_MAX) {
    throw new RangeError(
      `Parameter ekspor ${name} ${String(value)} melewati Float Pawn finite terbesar ` +
        `(${PAWN_FLOAT_MAX}) — ekspor dibatalkan, perbaiki nilai parameter tersebut`,
    );
  }
  return value;
}

/**
 * Records a warning when a non-zero distance rounds to 0 at the chosen
 * precision: the emitted 0.000 does not mean what the input meant.
 */
function warnIfRoundsToZero(
  name: string,
  value: number,
  precision: number,
  consequence: string,
  warnings: string[],
): void {
  if (value !== 0 && Number(formatPawnNumber(value, precision)) === 0) {
    warnings.push(
      `${name} ${value} ter-rounding menjadi ${formatPawnNumber(0, precision)} pada presisi ${precision}: ${consequence}`,
    );
  }
}

/**
 * Validates the global export parameters for the chosen target and
 * records every adjustment as a warning. Non-finite values throw.
 */
function resolveOptions(options: PawnCallOptions): { resolved: ResolvedOptions; warnings: string[] } {
  const warnings: string[] = [];
  const target = options.target;
  const isStreamer = target === "streamer" || target === "streamer-ex";

  let precision: number;
  if (!Number.isFinite(options.precision)) {
    precision = 3;
    warnings.push("presisi bukan angka finite — memakai presisi default 3");
  } else {
    precision = clampPrecision(options.precision);
    if (precision !== options.precision) {
      warnings.push(`presisi ${options.precision} di luar rentang 0-6 — memakai presisi ${precision}`);
    }
  }
  if (precision === 0) {
    warnings.push(
      "presisi 0 membulatkan koordinat/rotasi ke bilangan bulat (geser sampai 0.5 unit)",
    );
  }

  const resolved: ResolvedOptions = {
    target,
    precision,
    playerId: 0,
    playerIdMode: options.playerIdMode ?? "literal",
    drawDistance: 0,
    worldId: -1,
    interiorId: -1,
    streamerPlayerId: -1,
    streamDistance: STREAMER_OBJECT_SD,
    streamerDrawDistance: STREAMER_OBJECT_DD,
    areaId: -1,
    priority: 0,
  };

  if (target === "player" && resolved.playerIdMode === "literal") {
    resolved.playerId = resolveIntParam("playerId", options.playerId, 0, warnings);
    if (resolved.playerId < 0) {
      warnings.push(
        `playerId ${resolved.playerId} negatif: tidak ada arti khusus terdokumentasi untuk CreatePlayerObject ` +
          "(0 adalah player pertama); perilaku server belum terverifikasi",
      );
    }
  }

  if (target === "samp" || target === "player") {
    resolved.drawDistance = requirePawnFloat("drawDistance", options.drawDistance ?? 0);
    if (resolved.drawDistance < 0) {
      warnings.push(
        `drawDistance ${resolved.drawDistance} negatif belum terverifikasi — parameter dihilangkan ` +
          "(jarak render default dipakai)",
      );
      resolved.drawDistance = 0;
    } else {
      warnIfRoundsToZero(
        "drawDistance",
        resolved.drawDistance,
        precision,
        "nilai 0 berarti jarak render default, bukan jarak sangat kecil yang diminta",
        warnings,
      );
    }
  }

  if (isStreamer) {
    resolved.worldId = resolveIntParam("worldId", options.worldId, -1, warnings);
    resolved.interiorId = resolveIntParam("interiorId", options.interiorId, -1, warnings);
    resolved.streamerPlayerId = resolveIntParam(
      "streamerPlayerId",
      options.streamerPlayerId,
      -1,
      warnings,
    );
    resolved.areaId = resolveIntParam("areaId", options.areaId, -1, warnings);
    resolved.priority = resolveIntParam("priority", options.priority, 0, warnings);
    resolved.streamDistance = requirePawnFloat(
      "streamDistance",
      options.streamDistance ?? STREAMER_OBJECT_SD,
    );
    resolved.streamerDrawDistance = requirePawnFloat(
      "streamerDrawDistance",
      options.streamerDrawDistance ?? STREAMER_OBJECT_DD,
    );

    if (resolved.worldId < -1) {
      warnings.push(
        `worldId ${resolved.worldId} di bawah default -1 (semua virtual world); perilaku nilai ini belum terverifikasi`,
      );
    }
    if (resolved.interiorId < -1 || resolved.interiorId > MAX_INTERIOR_ID) {
      warnings.push(
        `interiorId ${resolved.interiorId} di luar 0-${MAX_INTERIOR_ID} ` +
          "(-1 = semua interior; batas interiors terdokumentasi 256); perilaku server untuk nilai ini belum terverifikasi",
      );
    }
    if (resolved.streamerPlayerId < -1) {
      warnings.push(
        `streamerPlayerId ${resolved.streamerPlayerId} di bawah default -1; perilaku nilai ini belum terverifikasi`,
      );
    }
    if (resolved.areaId < -1) {
      warnings.push(
        `areaId ${resolved.areaId} di bawah default -1; perilaku nilai ini belum terverifikasi`,
      );
    }
    if (
      resolved.streamDistance !== 0 &&
      Number(formatPawnNumber(resolved.streamDistance, precision)) === 0
    ) {
      // e.g. -0.0001 at precision 3: the emitted 0.000 is neither the
      // documented negative-static behaviour nor a verified 0.
      warnIfRoundsToZero(
        "streamDistance",
        resolved.streamDistance,
        precision,
        resolved.streamDistance < 0
          ? "perilaku static streamer (nilai negatif) hilang dan 0 belum terverifikasi (default streamer 300.0)"
          : "0 belum terverifikasi (default streamer 300.0)",
        warnings,
      );
    } else if (resolved.streamDistance < 0) {
      warnings.push(
        `streamDistance ${resolved.streamDistance} negatif: objek menjadi static resmi streamer ` +
          "(cek jarak diabaikan, selalu visible) — diekspor apa adanya",
      );
    } else if (resolved.streamDistance === 0) {
      warnings.push(
        "streamDistance 0 belum terverifikasi (default streamer 300.0) — diekspor apa adanya",
      );
    } else if (resolved.streamDistance > STREAMER_CELL_DISTANCE) {
      warnings.push(
        `streamDistance ${resolved.streamDistance} melewati cell distance bawaan streamer 600.0: ` +
          "kehilangan manfaat spatial indexing, performa bisa memburuk",
      );
    }
    if (resolved.streamerDrawDistance < 0) {
      warnings.push(
        `streamerDrawDistance ${resolved.streamerDrawDistance} negatif belum terverifikasi — ` +
          "memakai 0.0 (jarak render bawaan game per objek)",
      );
      resolved.streamerDrawDistance = 0;
    } else {
      warnIfRoundsToZero(
        "streamerDrawDistance",
        resolved.streamerDrawDistance,
        precision,
        "nilai 0 berarti jarak render bawaan game per objek, bukan jarak sangat kecil yang diminta",
        warnings,
      );
    }
  }

  return { resolved, warnings };
}

/**
 * Returns a skip reason when the model/transform cannot be exported
 * honestly, or null when the input is exportable.
 */
function inputSkipReason(input: PawnCallInput): string | null {
  if (input.modelId === null || typeof input.modelId !== "number" || !Number.isInteger(input.modelId)) {
    return "Model ID tidak diketahui (tidak ada di IDE)";
  }
  if (input.modelId === 0) {
    return "Model ID 0 tidak diekspor (bukan definisi IDE objek; perilaku server untuk model 0 belum terverifikasi)";
  }
  if (input.modelId < 0) {
    return `Model ID ${input.modelId} negatif tidak diekspor`;
  }
  if (input.modelId > PAWN_CELL_MAX) {
    return (
      `Model ID ${input.modelId} melewati cell Pawn 32-bit terbesar (${PAWN_CELL_MAX}) — tidak diekspor`
    );
  }
  const fields: [string, number][] = [
    ["x", input.x],
    ["y", input.y],
    ["z", input.z],
    ["rx", input.rx],
    ["ry", input.ry],
    ["rz", input.rz],
  ];
  const bad = fields.filter(([, v]) => !Number.isFinite(v)).map(([name]) => name);
  if (bad.length > 0) {
    return `koordinat/rotasi tidak valid (${bad.join(", ")} bukan angka finite) — tidak diekspor sebagai 0`;
  }
  const extreme = fields.filter(([, v]) => Math.abs(v) > PAWN_FLOAT_MAX).map(([name]) => name);
  if (extreme.length > 0) {
    return (
      `koordinat/rotasi ekstrem (${extreme.join(", ")} melewati Float Pawn finite terbesar ` +
      `${PAWN_FLOAT_MAX}) — tidak ada representasi Float 32-bit, tidak diekspor`
    );
  }
  return null;
}

/** Per-object warnings for an exportable input (rotation, far coords). */
function inputWarnings(input: PawnCallInput, label: string): string[] {
  const warnings: string[] = [];
  const rotations: [string, number][] = [
    ["rx", input.rx],
    ["ry", input.ry],
    ["rz", input.rz],
  ];
  const changed = rotations.filter(([, v]) => v < 0 || v >= 360);
  if (changed.length > 0) {
    const detail = changed
      .map(([name, v]) => `${name} ${v} -> ${normalizePawnRotation(v)}`)
      .join(", ");
    warnings.push(`[${label}] rotasi dinormalisasi ke rentang 0-360 (${detail})`);
  }
  if (Math.abs(input.x) > MAP_BOUNDARY || Math.abs(input.y) > MAP_BOUNDARY) {
    warnings.push(
      `[${label}] koordinat (${input.x}, ${input.y}) jauh di luar batas map normal ` +
        `(${MAP_BOUNDARY}): perilaku camera-collision berubah di sana dan objek praktis tidak terjangkau player`,
    );
  }
  return warnings;
}

/** Builds one call line from a validated input + resolved options. */
function buildCall(input: PawnCallInput, modelId: number, r: ResolvedOptions): string {
  const p = r.precision;
  const x = formatPawnNumber(input.x, p);
  const y = formatPawnNumber(input.y, p);
  const z = formatPawnNumber(input.z, p);
  const rx = rotationText(input.rx, p);
  const ry = rotationText(input.ry, p);
  const rz = rotationText(input.rz, p);

  switch (r.target) {
    case "samp": {
      const tail = r.drawDistance > 0 ? `, ${formatPawnNumber(r.drawDistance, p)}` : "";
      return `CreateObject(${intText(modelId)}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}${tail});`;
    }
    case "player": {
      const player = r.playerIdMode === "variable" ? "playerid" : intText(r.playerId);
      const tail = r.drawDistance > 0 ? `, ${formatPawnNumber(r.drawDistance, p)}` : "";
      return `CreatePlayerObject(${player}, ${intText(modelId)}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}${tail});`;
    }
    case "streamer": {
      const sd = formatPawnNumber(r.streamDistance, p);
      const dd = formatPawnNumber(r.streamerDrawDistance, p);
      const tail =
        r.areaId !== -1 || r.priority !== 0 ? `, ${intText(r.areaId)}, ${intText(r.priority)}` : "";
      return (
        `CreateDynamicObject(${intText(modelId)}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}, ` +
        `${intText(r.worldId)}, ${intText(r.interiorId)}, ${intText(r.streamerPlayerId)}, ${sd}, ${dd}${tail});`
      );
    }
    case "streamer-ex": {
      const sd = formatPawnNumber(r.streamDistance, p);
      const dd = formatPawnNumber(r.streamerDrawDistance, p);
      return (
        `CreateDynamicObjectEx(${intText(modelId)}, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}, ${sd}, ${dd}, ` +
        `{${intText(r.worldId)}}, {${intText(r.interiorId)}}, {${intText(r.streamerPlayerId)}}, ` +
        `{${intText(r.areaId)}}, ${intText(r.priority)});`
      );
    }
    default:
      return "";
  }
}

/** Set…Material function name per export target (audit §5.1). */
export function materialFunctionName(target: PawnTarget): string {
  switch (target) {
    case "samp":
      return "SetObjectMaterial";
    case "player":
      return "SetPlayerObjectMaterial";
    case "streamer":
    case "streamer-ex":
      return "SetDynamicObjectMaterial";
    default:
      return "SetObjectMaterial";
  }
}

/**
 * One Set…Material line for a validated slot. Parameter order differs per
 * target: player inserts playerid before the object handle; streamer uses
 * the same order as samp after the handle. modelId 0 (alpha) / -1 (color
 * only) pass through verbatim; unused names are emitted as "".
 */
function buildMaterialCall(
  handle: string,
  slot: MaterialSlot,
  r: ResolvedOptions,
): string {
  const args = [
    String(slot.slot),
    intText(slot.modelId),
    `"${escapePawnString(slot.txdName.trim())}"`,
    `"${escapePawnString(slot.textureName.trim())}"`,
    formatColorARGB(slot.colorARGB),
  ];
  if (r.target === "player") {
    const player = r.playerIdMode === "variable" ? "playerid" : intText(r.playerId);
    return `SetPlayerObjectMaterial(${player}, ${handle}, ${args.join(", ")});`;
  }
  return `${materialFunctionName(r.target)}(${handle}, ${args.join(", ")});`;
}

/** Set…MaterialText function name per export target (audit §5.1). */
export function materialTextFunctionName(target: PawnTarget): string {
  switch (target) {
    case "samp":
      return "SetObjectMaterialText";
    case "player":
      return "SetPlayerObjectMaterialText";
    case "streamer":
    case "streamer-ex":
      return "SetDynamicObjectMaterialText";
    default:
      return "SetObjectMaterialText";
  }
}

/**
 * One Set…MaterialText line for a validated text slot. Parameter order
 * differs per target (audit §5.1): built-in samp/player put `text`
 * before `materialindex`; streamer puts `materialindex` before `text`.
 * All parameters are emitted explicitly (no reliance on defaults);
 * materialSize is the numeric OBJECT_MATERIAL_SIZE_* value with the
 * constant name as a trailing comment, so the line compiles whether or
 * not the target include defines the constant. Text/font strings are
 * escaped; `%` stays literal (plain string, not a format string) and
 * non-ASCII is emitted raw UTF-8 with a recorded export warning.
 */
function buildMaterialTextCall(
  handle: string,
  slot: MaterialSlot,
  r: ResolvedOptions,
): string {
  const text = `"${escapePawnString(slot.text ?? "")}"`;
  const tail = [
    String(slot.materialSize),
    `"${escapePawnString((slot.fontFace ?? "Arial").trim())}"`,
    String(slot.fontSize),
    slot.bold ? "1" : "0",
    formatColorARGB(slot.fontColorARGB ?? 0xffffffff),
    formatColorARGB(slot.backColorARGB ?? 0),
    String(slot.textAlignment),
  ];
  const sizeName = materialSizeName(slot.materialSize as number);
  const comment = sizeName ? ` // ${sizeName}` : "";
  if (r.target === "player") {
    const player = r.playerIdMode === "variable" ? "playerid" : intText(r.playerId);
    return `SetPlayerObjectMaterialText(${player}, ${handle}, ${text}, ${slot.slot}, ${tail.join(", ")});${comment}`;
  }
  if (r.target === "streamer" || r.target === "streamer-ex") {
    return `SetDynamicObjectMaterialText(${handle}, ${slot.slot}, ${text}, ${tail.join(", ")});${comment}`;
  }
  return `SetObjectMaterialText(${handle}, ${text}, ${slot.slot}, ${tail.join(", ")});${comment}`;
}

/** Why a RemoveBuilding entry cannot be exported, or null. */
export function removeBuildingSkipReason(entry: RemoveBuildingInput): string | null {
  if (!Number.isInteger(entry.modelId) || entry.modelId <= 0) {
    return `modelid ${entry.modelId} tidak valid (harus bilangan bulat > 0)`;
  }
  if (entry.modelId > PAWN_CELL_MAX) {
    return `modelid ${entry.modelId} melewati cell Pawn 32-bit`;
  }
  for (const [name, value] of [["x", entry.x], ["y", entry.y], ["z", entry.z], ["radius", entry.radius]] as const) {
    if (!Number.isFinite(value) || Math.abs(value) > PAWN_FLOAT_MAX) {
      return `${name} bukan Float Pawn finite`;
    }
  }
  if (entry.radius < 0) return `radius ${entry.radius} negatif`;
  return null;
}

/** One RemoveBuildingForPlayer line; entry must pass the check above. */
export function buildRemoveBuildingCall(entry: RemoveBuildingInput, precision: number): string {
  const n = (v: number) => formatPawnNumber(v, precision);
  return (
    `RemoveBuildingForPlayer(playerid, ${intText(entry.modelId)}, ` +
    `${n(entry.x)}, ${n(entry.y)}, ${n(entry.z)}, ${n(entry.radius)});`
  );
}

/**
 * The one shared Pawn call generator (Studio exporter + viewer).
 * Pure function — no DOM, no IPC. Throws a clear error when a global
 * parameter for the chosen target is not a finite number; returns
 * `call: null` with a recorded reason for an unexportable object.
 */
export function generatePawnCall(
  input: PawnCallInput,
  options: PawnCallOptions,
  label = "object",
): PawnCallResult {
  const { resolved, warnings } = resolveOptions(options);
  const skipReason = inputSkipReason(input);
  if (skipReason !== null) {
    return { call: null, skipReason, warnings };
  }
  warnings.push(...inputWarnings(input, label));
  return { call: buildCall(input, input.modelId as number, resolved), skipReason: null, warnings };
}

/** Exports scene items as Pawn source. Pure function — no DOM, no IPC. */
export function exportPawn(items: PawnExportItem[], options: PawnExportOptions): PawnExportResult {
  const { resolved, warnings } = resolveOptions(options);
  const skipInvisible = options.skipInvisible !== false;
  const skipped: SkippedObject[] = [];
  const body: string[] = [];
  let exported = 0;
  let materialHandles = 0;
  let lastGroup: string | null = null;
  const seenGroups = new Set<string>();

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
    const skipReason = inputSkipReason(item);
    if (skipReason !== null) {
      skipped.push({
        instanceId: item.instanceId,
        instanceName: item.instanceName,
        entryName: entry,
        reason: skipReason,
      });
      continue;
    }

    warnings.push(...inputWarnings(item, label));

    const scaleFinite = [item.sx, item.sy, item.sz].every((s) => Number.isFinite(s));
    const scalePreviewOnly = !scaleFinite || hasScale(item);
    if (!scaleFinite) {
      warnings.push(
        `[${label}] skala bukan angka finite — diekspor tanpa skala (skala hanya preview)`,
      );
    } else if (scalePreviewOnly) {
      // Extreme finite scale must not reach the formatter (it would throw
      // now, and used to print Infinity in the warning): show it raw.
      const scaleText = [item.sx, item.sy, item.sz]
        .map((s) => (Math.abs(s) > PAWN_FLOAT_MAX ? String(s) : formatPawnNumber(s, 3)))
        .join(", ");
      warnings.push(
        `[${label}] skala (${scaleText}) tidak didukung ${TARGET_LABELS[options.target]} — diekspor tanpa skala`,
      );
    }

    if (options.groupComments) {
      const group = item.groupName ?? "";
      if (group !== lastGroup) {
        if (body.length > 0) body.push("");
        const continued = seenGroups.has(group) ? " (lanjutan)" : "";
        body.push(`// Group: ${group ? commentText(groupDisplayPath(group)) : "(tanpa grup)"}${continued}`);
        seenGroups.add(group);
        lastGroup = group;
      }
    }

    if (options.comments) {
      const modelSuffix = item.modelName ? ` — ${commentText(item.modelName)}` : "";
      const scaleSuffix = scalePreviewOnly ? " [scale preview-only]" : "";
      body.push(`// ${label}${modelSuffix}${scaleSuffix}`);
    }

    const call = buildCall(item, item.modelId as number, resolved);
    const materials = cloneMaterials(item.materials);
    const materialErrors = materials.length > 0 ? validateMaterials(materials) : [];
    // Material source modelId is an integer literal too: same cell bound.
    for (const slot of materials) {
      if (Number.isInteger(slot.modelId) && slot.modelId > PAWN_CELL_MAX) {
        materialErrors.push(
          `slot ${slot.slot}: modelId sumber ${slot.modelId} melewati cell Pawn 32-bit terbesar (${PAWN_CELL_MAX})`,
        );
      }
    }
    if (materialErrors.length > 0) {
      // Never emit invalid material lines, and never drop them silently:
      // the object itself is exported, the reason is recorded.
      warnings.push(
        `[${label}] material tidak diekspor (${materialErrors.join("; ")}) — objek diekspor tanpa material`,
      );
    }
    if (materials.length > 0 && materialErrors.length === 0) {
      materialHandles += 1;
      const handle = `obj_${materialHandles}`;
      const captured = `new ${handle} = ${call}`;
      body.push(
        scalePreviewOnly && !options.comments ? `${captured} // scale preview-only` : captured,
      );
      for (const slot of materials) {
        body.push(
          isTextSlot(slot)
            ? buildMaterialTextCall(handle, slot, resolved)
            : buildMaterialCall(handle, slot, resolved),
        );
        if (
          isTextSlot(slot) &&
          (hasNonAscii(slot.text ?? "") || hasNonAscii(slot.fontFace ?? ""))
        ) {
          warnings.push(
            `[${label}] slot teks ${slot.slot} mengandung karakter non-ASCII — diekspor apa adanya ` +
              "sebagai UTF-8; hasil di server bergantung encoding file sumber saat dikompilasi pawncc",
          );
        }
      }
    } else {
      body.push(scalePreviewOnly && !options.comments ? `${call} // scale preview-only` : call);
    }
    exported += 1;
  }

  if ((options.target === "samp" || options.target === "player") && exported > PAWN_MAX_OBJECTS) {
    warnings.push(
      `ekspor ${exported} objek melebihi MAX_OBJECTS ${PAWN_MAX_OBJECTS} untuk target ` +
        `${options.target}: objek di atas batas akan gagal dibuat di server (INVALID_OBJECT_ID); ` +
        "pertimbangkan target streamer",
    );
  }

  const removalLines: string[] = [];
  for (const entry of options.removeBuildings ?? []) {
    const reason = removeBuildingSkipReason(entry);
    if (reason !== null) {
      warnings.push(`[RemoveBuilding model ${entry.modelId}] tidak diekspor: ${reason}`);
      continue;
    }
    removalLines.push(buildRemoveBuildingCall(entry, resolved.precision));
  }

  const includeName = options.target === "samp" || options.target === "player" ? "a_samp" : "streamer";
  const lines: string[] = [];
  lines.push("// GTA SA-MP Object Explorer — Mapping Studio");
  if (options.sceneName) {
    lines.push(`// Scene: ${commentText(options.sceneName)}`);
  }
  lines.push(`// Target: ${TARGET_LABELS[options.target]} (${options.target})`);
  lines.push(
    `// Objects: exported ${exported}, skipped ${skipped.length}, warnings ${warnings.length}` +
      (removalLines.length > 0 ? `, removeBuilding ${removalLines.length}` : ""),
  );
  lines.push(
    `// Material: slot tekstur+warna diekspor sebagai ${materialFunctionName(options.target)}, ` +
      `slot teks sebagai ${materialTextFunctionName(options.target)} ` +
      "(objek bermaterial menangkap handle obj_<n>; modelId sumber 0 = alpha, -1 = warna saja, " +
      "warna ARGB, 0 = warna lama; teks maks 2048, fontSize maks 255). " +
      "Collision toggle belum didukung ekspor ini.",
  );
  if (options.target === "player" && resolved.playerIdMode === "variable") {
    lines.push(
      "// Catatan target player: panggilan memakai variabel playerid; tempel di konteks yang " +
        "memiliki variabel itu (mis. OnPlayerConnect), objek hanya tampil untuk player tersebut.",
    );
  } else if (options.target === "player") {
    lines.push(
      `// Catatan target player: playerid ditulis sebagai literal ${intText(resolved.playerId)} ` +
        "(perilaku Studio dipertahankan); objek hanya tampil untuk player itu, jadi pastikan " +
        "player tersebut terhubung saat panggilan dijalankan — menempel di OnGameModeInit " +
        `menargetkan player ${intText(resolved.playerId)}.`,
    );
  }
  if (options.target === "streamer" || options.target === "streamer-ex") {
    lines.push(
      "// Catatan streamer: world/interior/player/area/priority bersifat global untuk semua objek " +
        "ekspor ini" +
        (options.target === "streamer-ex"
          ? "; array Ex selalu satu elemen (multi-world/interior/player/area belum diekspresikan)."
          : "."),
    );
  }
  if (includeName === "a_samp") {
    // The samp/player targets are labelled SA-MP / open.mp because the
    // call signatures match, but <a_samp> itself is the SA-MP include:
    // never present it as the open.mp include. open.mp compilation of
    // this export is unverified (no qawno run yet, audit §2.5).
    lines.push(
      "// Catatan include: <a_samp> adalah include SA-MP; untuk open.mp ganti baris include " +
        "di bawah dengan include open.mp proyekmu (signatur panggilan sama menurut docs open.mp, " +
        "tetapi kompilasi open.mp hasil ekspor ini belum terverifikasi).",
    );
  }
  lines.push("// --- Bagian 1: include — taruh di atas file gamemode, di luar fungsi apa pun ---");
  lines.push(`#include <${includeName}>`);
  // Paste context follows the target: a player-variable call has no
  // playerid inside OnGameModeInit, and a literal player call only works
  // once that player is connected.
  const pasteContext =
    options.target === "player" && resolved.playerIdMode === "variable"
      ? "tempel di dalam OnPlayerConnect (atau callback lain yang memiliki variabel playerid), " +
        "BUKAN di OnGameModeInit yang tidak memiliki playerid"
      : options.target === "player"
        ? `tempel di kode yang berjalan setelah player ${intText(resolved.playerId)} terhubung ` +
          "(mis. OnPlayerConnect untuk player itu); OnGameModeInit hanya benar bila player " +
          "tersebut sudah terhubung saat itu"
        : "tempel di dalam OnGameModeInit (atau callback init lain)";
  lines.push(
    `// --- Bagian 2: panggilan objek — ${pasteContext}, ` +
      "JANGAN tempel #include di atas ke dalam fungsi ---",
  );
  lines.push("");

  if (body.length === 0) {
    lines.push("// (tidak ada objek yang diekspor)");
  } else {
    lines.push(...body);
  }

  if (removalLines.length > 0) {
    lines.push("");
    lines.push(
      "// --- Bagian 3: RemoveBuildingForPlayer — native SA-MP per-player, BUKAN streamer; " +
        "tempel di dalam OnPlayerConnect (memakai variabel playerid), jangan di OnGameModeInit ---",
    );
    lines.push(...removalLines);
  }

  if (skipped.length > 0 || warnings.length > 0) {
    lines.push("");
    lines.push(`// --- Catatan export (${skipped.length} dilewati, ${warnings.length} peringatan) ---`);
    for (const s of skipped) {
      lines.push(
        `// SKIPPED [${commentText(s.instanceName || s.instanceId, 40)}] ${commentText(s.entryName, 40)}: ${commentText(s.reason, 160)}`,
      );
    }
    for (const w of warnings) {
      lines.push(`// WARNING ${commentText(w, 220)}`);
    }
  }
  lines.push("");

  return {
    code: lines.join("\r\n"),
    exported,
    removeBuildingsExported: removalLines.length,
    skipped,
    warnings,
  };
}
