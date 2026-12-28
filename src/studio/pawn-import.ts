// Pawn import for the Mapping Studio (Phase 9 P9-8).
//
// Pure parser: no DOM, no IPC. It accepts the object creation calls the
// Studio exporter emits (plus the common gamemode spellings around
// them) and the material calls connected through a captured handle:
//
//   CreateObject / CreatePlayerObject /
//   CreateDynamicObject / CreateDynamicObjectEx
//   SetObjectMaterial[Text] / SetPlayerObjectMaterial[Text] /
//   SetDynamicObjectMaterial[Text]
//   RemoveBuildingForPlayer (scene-level data of its own: the native
//   is per-player, so it is never turned into a scene object)
//
// Honesty rules, mirroring the exporter:
//  * Only literal arguments are read (numbers, strings, the documented
//    OBJECT_MATERIAL_SIZE_* constants, STREAMER_OBJECT_SD/DD, and the
//    `playerid` variable for player targets). A variable, expression,
//    or function call in an argument makes that statement skipped with
//    the reason recorded — values are never guessed.
//  * Every statement that is not a recognised object/material call is
//    reported in `skipped` with its line number. Comments are counted,
//    and the exporter's own `// Group:` / instance-name comments are
//    read back so an export -> import round-trip keeps groups/names.
//  * Per-object creation parameters the scene cannot store (world,
//    interior, distances, ...) are kept in `params`; when they are
//    uniform across the import they are also returned as
//    `suggestedExport` so re-exporting can reproduce the source.
//    Non-uniform parameters produce a warning, not a silent choice.
//  * A later material call for a slot replaces the earlier one, which
//    is what the server does; the replacement is warned about.

import {
  MATERIAL_SIZES,
  MATERIAL_TEXT_DEFAULTS,
  cloneMaterials,
  validateMaterials,
  type MaterialSlot,
} from "./material";
import { groupPathFromDisplay } from "./groups";
import { PAWN_CELL_MAX, PAWN_FLOAT_MAX, type PawnCallOptions, type PawnTarget } from "./pawn";

export interface PawnImportParams {
  playerId?: number | "playerid";
  drawDistance?: number;
  worldId?: number;
  interiorId?: number;
  streamerPlayerId?: number;
  streamDistance?: number;
  streamerDrawDistance?: number;
  areaId?: number;
  priority?: number;
  /** CreateDynamicObjectEx multi-value arrays, when longer than 1. */
  worlds?: number[];
  interiors?: number[];
  players?: number[];
  areas?: number[];
}

export interface ImportedPawnObject {
  /** 1-based line of the creation call in the source. */
  line: number;
  sourceFunction: string;
  target: PawnTarget;
  /** Captured handle text (`obj_1`, `gObjects[3]`), or null when bare. */
  handle: string | null;
  instanceName: string | null;
  groupName: string;
  modelId: number;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  materials: MaterialSlot[];
  params: PawnImportParams;
}

export interface ImportedRemoveBuilding {
  /** 1-based line of the call in the source. */
  line: number;
  modelId: number;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface PawnImportSkipped {
  line: number;
  text: string;
  reason: string;
}

export interface PawnImportResult {
  objects: ImportedPawnObject[];
  removeBuildings: ImportedRemoveBuilding[];
  skipped: PawnImportSkipped[];
  warnings: string[];
  /** Comment lines seen (exporter group/name comments are consumed). */
  commentLines: number;
  materialCalls: number;
  /** Uniform creation parameters, ready to feed back into exportPawn. */
  suggestedExport: PawnCallOptions | null;
}

export const PAWN_IMPORT_MAX_OBJECTS = 20000;
export const PAWN_IMPORT_MAX_REMOVE_BUILDINGS = 20000;
export const PAWN_IMPORT_MAX_CHARS = 8 * 1024 * 1024;

const CREATE_FUNCTIONS: Record<string, PawnTarget> = {
  CreateObject: "samp",
  CreatePlayerObject: "player",
  CreateDynamicObject: "streamer",
  CreateDynamicObjectEx: "streamer-ex",
};

const MATERIAL_FUNCTIONS = new Set([
  "SetObjectMaterial",
  "SetObjectMaterialText",
  "SetPlayerObjectMaterial",
  "SetPlayerObjectMaterialText",
  "SetDynamicObjectMaterial",
  "SetDynamicObjectMaterialText",
]);

const KNOWN_CONSTANTS: Record<string, number> = {
  STREAMER_OBJECT_SD: 300,
  STREAMER_OBJECT_DD: 0,
  ...Object.fromEntries(MATERIAL_SIZES.map((s) => [s.name, s.value])),
};

// ------------------------------------------------------------------ lexing

interface CommentInfo {
  line: number;
  text: string;
}

/**
 * Replaces comments with spaces (newlines kept, so line numbers stay
 * exact) and returns the comments. String literals are preserved
 * verbatim, including `//` inside them.
 */
function stripComments(source: string): { code: string; comments: CommentInfo[] } {
  const comments: CommentInfo[] = [];
  let out = "";
  let line = 1;
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1] ?? "";
    if (ch === '"') {
      // String literal: copy through the closing quote, honouring escapes.
      let j = i + 1;
      while (j < source.length) {
        if (source[j] === "\\") j += 2;
        else if (source[j] === '"') {
          j += 1;
          break;
        } else if (source[j] === "\n") break;
        else j += 1;
      }
      out += source.slice(i, j);
      i = j;
      continue;
    }
    if (ch === "/" && next === "/") {
      let j = i;
      while (j < source.length && source[j] !== "\n") j += 1;
      comments.push({ line, text: source.slice(i + 2, j).trim() });
      out += " ".repeat(j - i);
      i = j;
      continue;
    }
    if (ch === "/" && next === "*") {
      const startLine = line;
      let j = i + 2;
      let text = "";
      while (j < source.length && !(source[j] === "*" && source[j + 1] === "/")) {
        if (source[j] === "\n") line += 1;
        text += source[j];
        j += 1;
      }
      j = Math.min(source.length, j + 2);
      comments.push({ line: startLine, text: text.trim() });
      out += source
        .slice(i, j)
        .replace(/[^\n]/g, " ");
      i = j;
      continue;
    }
    if (ch === "\n") line += 1;
    out += ch;
    i += 1;
  }
  return { code: out, comments };
}

interface Statement {
  line: number;
  text: string;
}

/**
 * Splits comment-free code into statements. A statement ends at a
 * top-level `;`, at a brace, or at a preprocessor line. A recognised
 * call whose parentheses balance also ends the statement even without
 * a semicolon (common in pasted mapping snippets).
 */
function splitStatements(code: string): Statement[] {
  const statements: Statement[] = [];
  let start = 0;
  let startLine = 1;
  let line = 1;
  let depth = 0;
  let inString = false;

  const flush = (end: number): void => {
    const raw = code.slice(start, end);
    const text = raw.trim();
    if (text) {
      const leading = raw.length - raw.trimStart().length;
      const lineOffset = raw.slice(0, leading).split("\n").length - 1;
      statements.push({ line: startLine + lineOffset, text });
    }
    start = end;
    startLine = line;
  };

  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === "\n") {
      line += 1;
      // Preprocessor line ends here.
      if (code.slice(start, i).trimStart().startsWith("#")) flush(i);
      continue;
    }
    if (inString) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "(" || ch === "[" || ch === "{") {
      if (ch === "{" && depth === 0) {
        flush(i);
        start = i + 1;
        startLine = line;
        continue;
      }
      depth += 1;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      if (ch === "}" && depth === 0) {
        flush(i);
        start = i + 1;
        startLine = line;
        continue;
      }
      depth = Math.max(0, depth - 1);
      if (ch === ")" && depth === 0) {
        // Call balanced: statement may end here without a semicolon
        // when the next non-space character starts a new statement.
        const rest = code.slice(i + 1);
        const nextNonSpace = rest.match(/^\s*(\S)/)?.[1] ?? "";
        const soFar = code.slice(start, i + 1);
        if (
          nextNonSpace !== ";" &&
          nextNonSpace !== "" &&
          /(?:CreateObject|CreatePlayerObject|CreateDynamicObjectEx?|Set(?:Player|Dynamic)?ObjectMaterial(?:Text)?)\s*\(/.test(
            soFar,
          ) &&
          !/[+\-*/%<>=!&|?:,]$/.test(soFar.trimEnd())
        ) {
          flush(i + 1);
        }
      }
    } else if (ch === ";" && depth === 0) {
      flush(i);
      start = i + 1;
      startLine = line;
    }
  }
  flush(code.length);
  return statements;
}

/** Splits an argument list on top-level commas. */
function splitArgs(inner: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let inString = false;
  let current = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (inString) {
      current += ch;
      if (ch === "\\") {
        current += inner[i + 1] ?? "";
        i += 1;
      } else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      args.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "" || args.length > 0) args.push(current.trim());
  return args;
}

// ------------------------------------------------------------- literal args

type Literal =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "array"; values: number[] }
  | { kind: "identifier"; name: string };

const NUMBER_RE =
  /^[+-]?(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*)?\.\d+(?:[eE][+-]?\d+)?|\d[\d_]*(?:\.\d*)?(?:[eE][+-]?\d+)?)$/;

function parseNumberLiteral(text: string): number | null {
  const clean = text.replace(/_/g, "");
  if (!NUMBER_RE.test(clean)) return null;
  let value: number;
  const sign = clean.startsWith("-") ? -1 : 1;
  const body = clean.replace(/^[+-]/, "");
  if (/^0[xX]/.test(body)) value = sign * Number.parseInt(body.slice(2), 16);
  else if (/^0[bB]/.test(body)) value = sign * Number.parseInt(body.slice(2), 2);
  else value = Number(clean);
  return Number.isFinite(value) ? value : null;
}

function decodePawnString(inner: string): string | null {
  let out = "";
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const esc = inner[i + 1];
    if (esc === undefined) return null;
    i += 1;
    switch (esc) {
      case "n": out += "\n"; break;
      case "r": out += "\r"; break;
      case "t": out += "\t"; break;
      case "\\": out += "\\"; break;
      case '"': out += '"'; break;
      case "'": out += "'"; break;
      case "%": out += "%"; break;
      case "0": out += "\0"; break;
      default:
        // Unknown escape: Pawn would produce the escaped character
        // itself for most, but guessing risks corrupting text.
        return null;
    }
  }
  return out;
}

function parseLiteral(raw: string): Literal | null {
  const text = raw.trim();
  if (text === "") return null;
  if (text.startsWith('"')) {
    if (!text.endsWith('"') || text.length < 2) return null;
    const value = decodePawnString(text.slice(1, -1));
    return value === null ? null : { kind: "string", value };
  }
  if (text.startsWith("{") && text.endsWith("}")) {
    const inner = text.slice(1, -1).trim();
    if (inner === "") return { kind: "array", values: [] };
    const values: number[] = [];
    for (const part of splitArgs(inner)) {
      const n = parseNumberLiteral(part);
      if (n === null) return null;
      values.push(n);
    }
    return { kind: "array", values };
  }
  if (text.startsWith("(") && text.endsWith(")")) {
    return parseLiteral(text.slice(1, -1));
  }
  const number = parseNumberLiteral(text);
  if (number !== null) return { kind: "number", value: number };
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(text)) {
    if (text in KNOWN_CONSTANTS) return { kind: "number", value: KNOWN_CONSTANTS[text] };
    return { kind: "identifier", name: text };
  }
  const indexed = /^([A-Za-z_][A-Za-z0-9_]*)\s*\[\s*([^\]]+)\]$/.exec(text);
  if (indexed && parseNumberLiteral(indexed[2].trim()) !== null) {
    return { kind: "identifier", name: `${indexed[1]}[${indexed[2].trim()}]` };
  }
  // Tag cast on a literal, e.g. Float:300 or _:0xFF0000.
  const cast = /^[A-Za-z_][A-Za-z0-9_]*\s*:\s*(.+)$/.exec(text);
  if (cast) return parseLiteral(cast[1]);
  return null;
}

class ArgError extends Error {}

function numArg(args: Literal[], index: number, name: string): number {
  const arg = args[index];
  if (!arg || arg.kind !== "number") {
    throw new ArgError(
      `argumen ${name} bukan literal angka` +
        (arg?.kind === "identifier" ? ` (variabel/konstanta ${arg.name})` : ""),
    );
  }
  return arg.value;
}

function intArg(args: Literal[], index: number, name: string): number {
  const value = numArg(args, index, name);
  if (!Number.isInteger(value)) {
    throw new ArgError(`argumen ${name} harus bilangan bulat (${value})`);
  }
  return value;
}

function stringArg(args: Literal[], index: number, name: string): string {
  const arg = args[index];
  if (!arg || arg.kind !== "string") {
    throw new ArgError(`argumen ${name} bukan literal string`);
  }
  return arg.value;
}

function arrayArg(args: Literal[], index: number, name: string): number[] {
  const arg = args[index];
  if (!arg || arg.kind !== "array") {
    throw new ArgError(`argumen ${name} bukan literal array { ... }`);
  }
  return arg.values;
}

function checkArgCount(fn: string, args: Literal[], min: number, max: number): void {
  if (args.length < min || args.length > max) {
    throw new ArgError(
      `${fn} menerima ${min === max ? min : `${min}-${max}`} argumen, ditemukan ${args.length}`,
    );
  }
}

// ------------------------------------------------------------------- calls

interface ParsedCall {
  fn: string;
  handle: string | null;
  args: Literal[];
}

const CALL_RE =
  /^(?:(?:new|static|stock|public)\s+)?(?:[A-Za-z_][A-Za-z0-9_]*\s*:\s*)?([A-Za-z_][A-Za-z0-9_]*(?:\s*\[[^\]]*\])?)\s*=\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)$/;
const BARE_CALL_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)$/;

function parseCallStatement(text: string): ParsedCall | null {
  const assigned = CALL_RE.exec(text);
  if (assigned) {
    const [, handle, fn, inner] = assigned;
    const args = splitArgs(inner).map(parseLiteral);
    if (args.some((a) => a === null)) {
      // Keep the call so the caller can report the exact reason.
      return { fn, handle: handle.replace(/\s+/g, ""), args: args as Literal[] };
    }
    return { fn, handle: handle.replace(/\s+/g, ""), args: args as Literal[] };
  }
  const bare = BARE_CALL_RE.exec(text);
  if (bare) {
    const [, fn, inner] = bare;
    return { fn, handle: null, args: splitArgs(inner).map(parseLiteral) as Literal[] };
  }
  return null;
}

function ensureLiteralArgs(call: ParsedCall): void {
  call.args.forEach((arg, index) => {
    if (arg === null || arg === undefined) {
      throw new ArgError(
        `argumen ke-${index + 1} bukan literal yang dikenal (ekspresi/variabel tidak ditebak)`,
      );
    }
  });
}

function parseCreate(
  call: ParsedCall,
  line: number,
  instanceName: string | null,
  groupName: string,
): ImportedPawnObject {
  ensureLiteralArgs(call);
  const target = CREATE_FUNCTIONS[call.fn];
  const args = call.args;
  const params: PawnImportParams = {};
  let offset = 0;

  if (target === "player") {
    checkArgCount(call.fn, args, 8, 9);
    const player = args[0];
    if (player.kind === "identifier" && player.name === "playerid") {
      params.playerId = "playerid";
    } else {
      params.playerId = intArg(args, 0, "playerid");
    }
    offset = 1;
    if (args.length > 8) params.drawDistance = numArg(args, 8, "DrawDistance");
  } else if (target === "samp") {
    checkArgCount(call.fn, args, 7, 8);
    if (args.length > 7) params.drawDistance = numArg(args, 7, "DrawDistance");
  } else if (target === "streamer") {
    checkArgCount(call.fn, args, 7, 14);
    if (args.length > 7) params.worldId = intArg(args, 7, "worldid");
    if (args.length > 8) params.interiorId = intArg(args, 8, "interiorid");
    if (args.length > 9) params.streamerPlayerId = intArg(args, 9, "playerid");
    if (args.length > 10) params.streamDistance = numArg(args, 10, "streamdistance");
    if (args.length > 11) params.streamerDrawDistance = numArg(args, 11, "drawdistance");
    if (args.length > 12) params.areaId = intArg(args, 12, "areaid");
    if (args.length > 13) params.priority = intArg(args, 13, "priority");
  } else {
    checkArgCount(call.fn, args, 7, 16);
    if (args.length > 7) params.streamDistance = numArg(args, 7, "streamdistance");
    if (args.length > 8) params.streamerDrawDistance = numArg(args, 8, "drawdistance");
    const arrays: [number, string, "worlds" | "interiors" | "players" | "areas", "worldId" | "interiorId" | "streamerPlayerId" | "areaId"][] = [
      [9, "worlds", "worlds", "worldId"],
      [10, "interiors", "interiors", "interiorId"],
      [11, "players", "players", "streamerPlayerId"],
      [12, "areas", "areas", "areaId"],
    ];
    for (const [index, name, plural, singular] of arrays) {
      if (args.length > index) {
        const values = arrayArg(args, index, name);
        if (values.length === 1) params[singular] = values[0];
        else if (values.length > 1) params[plural] = values;
      }
    }
    if (args.length > 13) params.priority = intArg(args, 13, "priority");
    // maxworlds/maxinteriors/... only restate the array sizes.
  }

  const modelId = intArg(args, offset, "modelid");
  if (modelId <= 0) {
    throw new ArgError(`modelid ${modelId} tidak valid (harus > 0)`);
  }
  if (modelId > PAWN_CELL_MAX) {
    throw new ArgError(`modelid ${modelId} melewati cell Pawn 32-bit`);
  }
  const names = ["x", "y", "z", "rx", "ry", "rz"];
  const values = names.map((name, i) => numArg(args, offset + 1 + i, name));
  values.forEach((value, i) => {
    if (Math.abs(value) > PAWN_FLOAT_MAX) {
      throw new ArgError(`${names[i]} melewati Float Pawn finite terbesar`);
    }
  });

  return {
    line,
    sourceFunction: call.fn,
    target,
    handle: call.handle,
    instanceName,
    groupName,
    modelId,
    x: values[0],
    y: values[1],
    z: values[2],
    rx: values[3],
    ry: values[4],
    rz: values[5],
    materials: [],
    params,
  };
}

function handleArg(args: Literal[], index: number): string {
  const arg = args[index];
  if (!arg || arg.kind !== "identifier") {
    throw new ArgError("handle objek bukan variabel yang terhubung ke Create…");
  }
  return arg.name;
}

function parseMaterial(call: ParsedCall): { handle: string; slot: MaterialSlot } {
  ensureLiteralArgs(call);
  const args = call.args;
  const isPlayer = call.fn.startsWith("SetPlayerObject");
  const isText = call.fn.endsWith("MaterialText");
  const isDynamic = call.fn.startsWith("SetDynamicObject");
  let handle: string;
  let rest: Literal[];

  if (isPlayer) {
    const player = args[0];
    if (!(player?.kind === "identifier" && player.name === "playerid") &&
        player?.kind !== "number") {
      throw new ArgError("playerid bukan literal/playerid");
    }
    handle = handleArg(args, 1);
    rest = args.slice(2);
  } else {
    handle = handleArg(args, 0);
    rest = args.slice(1);
  }

  if (!isText) {
    checkArgCount(call.fn, rest, 4, 5);
    return {
      handle,
      slot: {
        slot: intArg(rest, 0, "materialindex"),
        kind: "texture",
        modelId: intArg(rest, 1, "modelid"),
        txdName: stringArg(rest, 2, "txdname"),
        textureName: stringArg(rest, 3, "texturename"),
        colorARGB: rest.length > 4 ? intArg(rest, 4, "materialcolor") >>> 0 : 0,
      },
    };
  }

  // Text: built-in order is (text, materialindex, ...), streamer order
  // is (materialindex, text, ...). Remaining parameters have documented
  // defaults and may be omitted from the end.
  checkArgCount(call.fn, rest, 2, 9);
  const text = isDynamic ? stringArg(rest, 1, "text") : stringArg(rest, 0, "text");
  const slotIndex = isDynamic ? intArg(rest, 0, "materialindex") : intArg(rest, 1, "materialindex");
  const tail = rest.slice(2);
  const pick = <T,>(index: number, fallback: T, read: () => T): T =>
    tail.length > index ? read() : fallback;
  return {
    handle,
    slot: {
      slot: slotIndex,
      kind: "text",
      modelId: -1,
      txdName: "",
      textureName: "",
      colorARGB: 0,
      text,
      materialSize: pick(0, MATERIAL_TEXT_DEFAULTS.materialSize, () => intArg(tail, 0, "materialsize")),
      fontFace: pick(1, MATERIAL_TEXT_DEFAULTS.fontFace, () => stringArg(tail, 1, "fontface")),
      fontSize: pick(2, MATERIAL_TEXT_DEFAULTS.fontSize, () => intArg(tail, 2, "fontsize")),
      bold: pick(3, MATERIAL_TEXT_DEFAULTS.bold, () => intArg(tail, 3, "bold") !== 0),
      fontColorARGB: pick(4, MATERIAL_TEXT_DEFAULTS.fontColorARGB, () => intArg(tail, 4, "fontcolor") >>> 0),
      backColorARGB: pick(5, MATERIAL_TEXT_DEFAULTS.backColorARGB, () => intArg(tail, 5, "backcolor") >>> 0),
      textAlignment: pick(6, MATERIAL_TEXT_DEFAULTS.textAlignment, () => intArg(tail, 6, "textalignment")),
    },
  };
}

function parseRemoveBuilding(
  call: ParsedCall,
  line: number,
  warnings: string[],
): ImportedRemoveBuilding {
  ensureLiteralArgs(call);
  checkArgCount(call.fn, call.args, 6, 6);
  const player = call.args[0];
  if (!(player.kind === "identifier" && player.name === "playerid")) {
    if (player.kind === "number" && Number.isInteger(player.value)) {
      warnings.push(
        `baris ${line}: RemoveBuildingForPlayer memakai playerid literal ${player.value}; ` +
          "scene tidak menyimpannya, ekspor ulang memakai variabel playerid (OnPlayerConnect)",
      );
    } else {
      throw new ArgError("playerid bukan literal/playerid");
    }
  }
  const modelId = intArg(call.args, 1, "modelid");
  if (modelId <= 0) throw new ArgError(`modelid ${modelId} tidak valid (harus > 0)`);
  if (modelId > PAWN_CELL_MAX) {
    throw new ArgError(`modelid ${modelId} melewati cell Pawn 32-bit`);
  }
  const names = ["x", "y", "z", "radius"];
  const values = names.map((name, i) => numArg(call.args, 2 + i, name));
  values.forEach((value, i) => {
    if (Math.abs(value) > PAWN_FLOAT_MAX) {
      throw new ArgError(`${names[i]} melewati Float Pawn finite terbesar`);
    }
  });
  if (values[3] < 0) throw new ArgError(`radius ${values[3]} negatif`);
  return { line, modelId, x: values[0], y: values[1], z: values[2], radius: values[3] };
}

// -------------------------------------------------------------------- main

function uniformSuggestedExport(objects: ImportedPawnObject[], warnings: string[]): PawnCallOptions | null {
  if (objects.length === 0) return null;
  const multi = objects.filter(
    (o) => o.params.worlds || o.params.interiors || o.params.players || o.params.areas,
  );
  if (multi.length > 0) {
    warnings.push(
      `${multi.length} objek CreateDynamicObjectEx memakai array multi-nilai ` +
        "(worlds/interiors/players/areas): scene tidak menyimpannya, ekspor ulang memakai nilai tunggal",
    );
  }
  const targets = new Set(objects.map((o) => o.target));
  if (targets.size > 1) {
    warnings.push(
      `target campuran (${Array.from(targets).join(", ")}): parameter ekspor bersama tidak disarankan otomatis`,
    );
    return null;
  }
  const target = objects[0].target;
  const keys: (keyof PawnImportParams)[] = [
    "playerId", "drawDistance", "worldId", "interiorId", "streamerPlayerId",
    "streamDistance", "streamerDrawDistance", "areaId", "priority",
  ];
  const suggested: PawnCallOptions = { target, precision: 3 };
  let uniform = true;
  for (const key of keys) {
    const values = new Set(objects.map((o) => JSON.stringify(o.params[key] ?? null)));
    if (values.size > 1) {
      uniform = false;
      warnings.push(
        `parameter ${key} berbeda antar-objek (${Array.from(values).join(", ")}): ` +
          "scene tidak menyimpan parameter per objek, ekspor ulang memakai satu nilai global",
      );
      continue;
    }
    const value = objects[0].params[key];
    if (value === undefined) continue;
    if (key === "playerId") {
      if (value === "playerid") suggested.playerIdMode = "variable";
      else suggested.playerId = value as number;
    } else {
      (suggested as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return uniform ? suggested : { target, precision: 3 };
}

/**
 * Parses Pawn source into importable objects. Never throws on bad
 * input: unrecognised or invalid statements land in `skipped` with
 * line numbers, and the caller decides whether to import the rest.
 */
export function parsePawnImport(source: string): PawnImportResult {
  const warnings: string[] = [];
  const skipped: PawnImportSkipped[] = [];
  const objects: ImportedPawnObject[] = [];
  const removeBuildings: ImportedRemoveBuilding[] = [];
  let materialCalls = 0;

  if (source.length > PAWN_IMPORT_MAX_CHARS) {
    return {
      objects,
      removeBuildings,
      skipped: [{ line: 1, text: "", reason: `sumber melebihi ${PAWN_IMPORT_MAX_CHARS} karakter` }],
      warnings,
      commentLines: 0,
      materialCalls,
      suggestedExport: null,
    };
  }

  const { code, comments } = stripComments(source.replace(/^\uFEFF/, ""));
  const commentByLine = new Map<number, string>();
  for (const comment of comments) {
    if (!commentByLine.has(comment.line)) commentByLine.set(comment.line, comment.text);
  }

  const statements = splitStatements(code);
  const byHandle = new Map<string, ImportedPawnObject>();
  let currentGroup = "";
  let pendingName: string | null = null;
  let pendingNameLine = -10;

  // Exporter comments sit on the lines directly above the call (group
  // header, then instance name). Track them by walking comment lines
  // in order and expiring a pending name after a few lines.
  const sortedComments = [...comments].sort((a, b) => a.line - b.line);
  let commentIndex = 0;
  const consumeCommentsBefore = (line: number): void => {
    while (commentIndex < sortedComments.length && sortedComments[commentIndex].line < line) {
      const comment = sortedComments[commentIndex];
      commentIndex += 1;
      const groupMatch = /^Group:\s*(.+)$/.exec(comment.text);
      if (groupMatch) {
        const name = groupMatch[1].replace(/\s*\(lanjutan\)\s*$/, "").trim();
        currentGroup = name === "(tanpa grup)" ? "" : groupPathFromDisplay(name);
        pendingName = null;
        continue;
      }
      if (
        comment.text &&
        !/^(GTA SA-MP Object Explorer|Scene:|Target:|Objects:|Material:|Catatan|---|SKIPPED|WARNING|\(tidak ada objek|RemoveBuilding)/.test(
          comment.text,
        )
      ) {
        // Instance comment: `// <name> — <model> [scale preview-only]`.
        const name = comment.text
          .replace(/\s*\[scale preview-only\]\s*$/, "")
          .split(/\s+—\s+/)[0]
          .trim();
        if (name) {
          pendingName = name;
          pendingNameLine = comment.line;
        }
      }
    }
  };

  for (const statement of statements) {
    consumeCommentsBefore(statement.line);
    const text = statement.text;
    const snippet = text.replace(/\s+/g, " ").slice(0, 120);
    const call = parseCallStatement(text);

    if (!call) {
      skipped.push({
        line: statement.line,
        text: snippet,
        reason: text.startsWith("#")
          ? "preprocessor/include tidak diimpor"
          : "bukan panggilan objek/material yang dikenal",
      });
      pendingName = null;
      continue;
    }

    if (call.fn in CREATE_FUNCTIONS) {
      if (objects.length >= PAWN_IMPORT_MAX_OBJECTS) {
        skipped.push({
          line: statement.line,
          text: snippet,
          reason: `melebihi batas import ${PAWN_IMPORT_MAX_OBJECTS} objek`,
        });
        continue;
      }
      try {
        const name =
          pendingName && statement.line - pendingNameLine <= 3 ? pendingName : null;
        const object = parseCreate(call, statement.line, name, currentGroup);
        objects.push(object);
        if (object.handle) byHandle.set(object.handle, object);
      } catch (error) {
        skipped.push({
          line: statement.line,
          text: snippet,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
      pendingName = null;
      continue;
    }

    if (MATERIAL_FUNCTIONS.has(call.fn)) {
      try {
        const { handle, slot } = parseMaterial(call);
        const object = byHandle.get(handle);
        if (!object) {
          throw new ArgError(`handle ${handle} tidak terhubung ke objek hasil Create… sebelumnya`);
        }
        const next = cloneMaterials([
          ...object.materials.filter((m) => m.slot !== slot.slot),
          slot,
        ]);
        const errors = validateMaterials(next);
        if (errors.length > 0) {
          throw new ArgError(errors.join("; "));
        }
        if (object.materials.some((m) => m.slot === slot.slot)) {
          warnings.push(
            `baris ${statement.line}: slot material ${slot.slot} pada ${handle} ditimpa panggilan berikutnya (perilaku server)`,
          );
        }
        object.materials = next;
        materialCalls += 1;
      } catch (error) {
        skipped.push({
          line: statement.line,
          text: snippet,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
      pendingName = null;
      continue;
    }

    if (call.fn === "RemoveBuildingForPlayer") {
      if (call.handle !== null) {
        skipped.push({
          line: statement.line,
          text: snippet,
          reason: "RemoveBuildingForPlayer dengan handle tidak dikenal (native ini tidak mengembalikan objek)",
        });
      } else if (removeBuildings.length >= PAWN_IMPORT_MAX_REMOVE_BUILDINGS) {
        skipped.push({
          line: statement.line,
          text: snippet,
          reason: `melebihi batas import ${PAWN_IMPORT_MAX_REMOVE_BUILDINGS} remove building`,
        });
      } else {
        try {
          removeBuildings.push(parseRemoveBuilding(call, statement.line, warnings));
        } catch (error) {
          skipped.push({
            line: statement.line,
            text: snippet,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
      pendingName = null;
      continue;
    }

    skipped.push({
      line: statement.line,
      text: snippet,
      reason: `panggilan ${call.fn} tidak dikenal untuk import objek`,
    });
    pendingName = null;
  }

  return {
    objects,
    removeBuildings,
    skipped,
    warnings,
    commentLines: comments.length,
    materialCalls,
    suggestedExport: uniformSuggestedExport(objects, warnings),
  };
}
