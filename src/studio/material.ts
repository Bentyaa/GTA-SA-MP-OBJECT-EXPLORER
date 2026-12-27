// Material slots for scene objects: texture+color (Phase 7 P7-2) and
// material-text (P7-3).
//
// Pure helpers shared by the scene model, the inspector editor, and the
// Pawn exporter. API facts (PAWN_COMPATIBILITY_AUDIT.md §5.1, verified
// against open.mp docs / SA-MP Wiki mirror):
//  * materialindex (slot) is 0-15 per object, unique across both kinds.
//  * texture slot: modelid is the model that owns the replacement
//    texture; 0 makes the slot alpha (transparent), -1 changes only the
//    color and leaves the texture alone (txd/texture names then unused).
//    materialcolor is ARGB (not RGBA); 0 keeps the existing color.
//  * text slot: text max 2048 characters, fontsize max 255, font/back
//    colors ARGB, alignment 0 left / 1 center / 2 right, material size
//    from the OBJECT_MATERIAL_SIZE_* constants. Defaults per the
//    documented signature: size 256x128, font "Arial", fontsize 24,
//    bold 1, fontcolor 0xFFFFFFFF, backcolor 0, alignment 0.
// Whether the SetDynamicObjectMaterial(Text) variants validate
// identically is not verified upstream (audit §5.1); the same rules are
// applied to every target here and stated as such in the export header.
//
// Text length is limited both by character count (code points) and by
// UTF-8 byte length: a Pawn string is bytes, so a text of 2048
// multi-byte characters would exceed the documented 2048 limit on the
// wire. Over-limit text is rejected with the reason recorded, never
// truncated silently.

import type { MaterialSlot } from "../lib/types";

export type { MaterialSlot };

export const MATERIAL_SLOT_MIN = 0;
export const MATERIAL_SLOT_MAX = 15;
/** Sanity cap for txd/texture names; real GTA names are far shorter. */
export const MATERIAL_NAME_MAX = 256;
/** Largest unsigned 32-bit ARGB value. */
export const COLOR_ARGB_MAX = 0xffffffff;
/** Documented material-text length limit (open.mp Limits). */
export const MATERIAL_TEXT_MAX = 2048;
/** Documented fontsize limit. */
export const MATERIAL_FONT_SIZE_MAX = 255;
/** Sanity cap for a font face name; real font names are far shorter. */
export const MATERIAL_FONT_FACE_MAX = 64;

export interface MaterialSizeOption {
  value: number;
  name: string;
  label: string;
}

/** OBJECT_MATERIAL_SIZE_* values (a_samp), in documented order. */
export const MATERIAL_SIZES: MaterialSizeOption[] = [
  { value: 10, name: "OBJECT_MATERIAL_SIZE_32x32", label: "32×32" },
  { value: 20, name: "OBJECT_MATERIAL_SIZE_64x32", label: "64×32" },
  { value: 30, name: "OBJECT_MATERIAL_SIZE_64x64", label: "64×64" },
  { value: 40, name: "OBJECT_MATERIAL_SIZE_128x32", label: "128×32" },
  { value: 50, name: "OBJECT_MATERIAL_SIZE_128x64", label: "128×64" },
  { value: 60, name: "OBJECT_MATERIAL_SIZE_128x128", label: "128×128" },
  { value: 70, name: "OBJECT_MATERIAL_SIZE_256x32", label: "256×32" },
  { value: 80, name: "OBJECT_MATERIAL_SIZE_256x64", label: "256×64" },
  { value: 90, name: "OBJECT_MATERIAL_SIZE_256x128", label: "256×128" },
  { value: 100, name: "OBJECT_MATERIAL_SIZE_256x256", label: "256×256" },
  { value: 110, name: "OBJECT_MATERIAL_SIZE_512x64", label: "512×64" },
  { value: 120, name: "OBJECT_MATERIAL_SIZE_512x128", label: "512×128" },
  { value: 130, name: "OBJECT_MATERIAL_SIZE_512x256", label: "512×256" },
  { value: 140, name: "OBJECT_MATERIAL_SIZE_512x512", label: "512×512" },
];

export const MATERIAL_TEXT_DEFAULTS = {
  text: "",
  materialSize: 90,
  fontFace: "Arial",
  fontSize: 24,
  bold: true,
  fontColorARGB: 0xffffffff,
  backColorARGB: 0,
  textAlignment: 0,
} as const;

export function materialSizeName(value: number): string | null {
  return MATERIAL_SIZES.find((s) => s.value === value)?.name ?? null;
}

export function isTextSlot(m: MaterialSlot): boolean {
  return m.kind === "text";
}

/** A fresh, immediately valid text slot (documented defaults). */
export function defaultTextSlot(slot: number, text = "Teks"): MaterialSlot {
  return {
    slot,
    kind: "text",
    modelId: -1,
    txdName: "",
    textureName: "",
    colorARGB: 0,
    ...MATERIAL_TEXT_DEFAULTS,
    text,
  };
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
/** Control chars other than the whitespace a text slot may contain. */
const TEXT_CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/**
 * Canonical deep copy of one slot. Texture slots drop the text fields;
 * text slots fill missing text fields with the documented defaults and
 * neutralize the texture fields. An unknown kind is preserved verbatim
 * so validation can reject it instead of the clone silently rewriting it.
 */
export function cloneMaterialSlot(m: MaterialSlot): MaterialSlot {
  if (m.kind === "text") {
    return {
      slot: m.slot,
      kind: "text",
      modelId: -1,
      txdName: "",
      textureName: "",
      colorARGB: 0,
      text: m.text ?? MATERIAL_TEXT_DEFAULTS.text,
      materialSize: m.materialSize ?? MATERIAL_TEXT_DEFAULTS.materialSize,
      fontFace: m.fontFace ?? MATERIAL_TEXT_DEFAULTS.fontFace,
      fontSize: m.fontSize ?? MATERIAL_TEXT_DEFAULTS.fontSize,
      bold: m.bold ?? MATERIAL_TEXT_DEFAULTS.bold,
      fontColorARGB: m.fontColorARGB ?? MATERIAL_TEXT_DEFAULTS.fontColorARGB,
      backColorARGB: m.backColorARGB ?? MATERIAL_TEXT_DEFAULTS.backColorARGB,
      textAlignment: m.textAlignment ?? MATERIAL_TEXT_DEFAULTS.textAlignment,
    };
  }
  const base: MaterialSlot = {
    slot: m.slot,
    kind: "texture",
    modelId: m.modelId,
    txdName: m.txdName,
    textureName: m.textureName,
    colorARGB: m.colorARGB,
  };
  if (m.kind !== undefined && m.kind !== "texture") {
    base.kind = m.kind;
  }
  return base;
}

/** Deep copy, sorted by slot ascending (the canonical in-memory order). */
export function cloneMaterials(materials: readonly MaterialSlot[] | undefined | null): MaterialSlot[] {
  if (!materials) return [];
  return materials.map(cloneMaterialSlot).sort((a, b) => a.slot - b.slot);
}

export function materialsEqual(
  a: readonly MaterialSlot[] | undefined | null,
  b: readonly MaterialSlot[] | undefined | null,
): boolean {
  return JSON.stringify(cloneMaterials(a)) === JSON.stringify(cloneMaterials(b));
}

/** First unused slot 0-15, or null when all 16 slots are taken. */
export function nextFreeMaterialSlot(materials: readonly MaterialSlot[]): number | null {
  const used = new Set(materials.map((m) => m.slot));
  for (let slot = MATERIAL_SLOT_MIN; slot <= MATERIAL_SLOT_MAX; slot += 1) {
    if (!used.has(slot)) return slot;
  }
  return null;
}

function nameError(label: string, value: unknown): string | null {
  if (typeof value !== "string") return `${label} bukan teks`;
  if (value.length > MATERIAL_NAME_MAX) {
    return `${label} melebihi ${MATERIAL_NAME_MAX} karakter`;
  }
  if (CONTROL_CHARS.test(value)) return `${label} mengandung karakter kontrol`;
  return null;
}

function argbError(label: string, value: unknown): string | null {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > COLOR_ARGB_MAX) {
    return `${label} harus bilangan bulat 0..0xFFFFFFFF (ARGB)`;
  }
  return null;
}

/** UTF-8 byte length; a Pawn string is bytes, not code points. */
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function hasNonAscii(text: string): boolean {
  return /[^\u0000-\u007f]/.test(text);
}

function validateTextureSlot(m: MaterialSlot, where: string, errors: string[]): void {
  if (!Number.isInteger(m.modelId) || m.modelId < -1) {
    errors.push(
      `${where}: modelId sumber tekstur harus bilangan bulat >= -1 ` +
        "(0 = alpha, -1 = warna saja)",
    );
  }
  const txdError = nameError(`${where}: txdName`, m.txdName);
  if (txdError) errors.push(txdError);
  const textureError = nameError(`${where}: textureName`, m.textureName);
  if (textureError) errors.push(textureError);
  if (typeof m.modelId === "number" && m.modelId > 0) {
    if (typeof m.txdName === "string" && m.txdName.trim() === "") {
      errors.push(`${where}: txdName kosong untuk modelId sumber ${m.modelId}`);
    }
    if (typeof m.textureName === "string" && m.textureName.trim() === "") {
      errors.push(`${where}: textureName kosong untuk modelId sumber ${m.modelId}`);
    }
  }
  const colorError = argbError(`${where}: colorARGB`, m.colorARGB);
  if (colorError) errors.push(colorError);
}

function validateTextSlot(raw: MaterialSlot, where: string, errors: string[]): void {
  const m = cloneMaterialSlot(raw);
  if (typeof m.text !== "string") {
    errors.push(`${where}: text bukan teks`);
  } else {
    const chars = [...m.text].length;
    const bytes = utf8ByteLength(m.text);
    if (chars > MATERIAL_TEXT_MAX || bytes > MATERIAL_TEXT_MAX) {
      errors.push(
        `${where}: teks ${chars} karakter / ${bytes} byte UTF-8 melebihi batas ` +
          `${MATERIAL_TEXT_MAX} — ditolak, tidak dipotong diam-diam`,
      );
    }
    if (TEXT_CONTROL_CHARS.test(m.text)) {
      errors.push(`${where}: teks mengandung karakter kontrol (selain baris baru/tab)`);
    }
  }
  if (!Number.isInteger(m.materialSize) || materialSizeName(m.materialSize as number) === null) {
    errors.push(
      `${where}: materialSize harus salah satu OBJECT_MATERIAL_SIZE_* ` +
        `(${MATERIAL_SIZES.map((s) => s.value).join("/")})`,
    );
  }
  if (typeof m.fontFace !== "string" || m.fontFace.trim() === "") {
    errors.push(`${where}: fontFace kosong`);
  } else if (m.fontFace.length > MATERIAL_FONT_FACE_MAX) {
    errors.push(`${where}: fontFace melebihi ${MATERIAL_FONT_FACE_MAX} karakter`);
  } else if (CONTROL_CHARS.test(m.fontFace)) {
    errors.push(`${where}: fontFace mengandung karakter kontrol`);
  }
  if (
    !Number.isInteger(m.fontSize) ||
    (m.fontSize as number) < 0 ||
    (m.fontSize as number) > MATERIAL_FONT_SIZE_MAX
  ) {
    errors.push(
      `${where}: fontSize harus bilangan bulat 0-${MATERIAL_FONT_SIZE_MAX} — ` +
        "ditolak, tidak dipotong diam-diam",
    );
  }
  if (typeof m.bold !== "boolean") {
    errors.push(`${where}: bold harus boolean`);
  }
  const fontColorError = argbError(`${where}: fontColorARGB`, m.fontColorARGB);
  if (fontColorError) errors.push(fontColorError);
  const backColorError = argbError(`${where}: backColorARGB`, m.backColorARGB);
  if (backColorError) errors.push(backColorError);
  if (!Number.isInteger(m.textAlignment) || ![0, 1, 2].includes(m.textAlignment as number)) {
    errors.push(`${where}: textAlignment harus 0 (kiri), 1 (tengah), atau 2 (kanan)`);
  }
}

/**
 * Validates a material slot list. Returns human-readable errors (empty =
 * valid). Nothing is fixed up silently: duplicates (across both kinds),
 * out-of-range slots, missing texture names for a real source model,
 * non-ARGB colors, and over-limit text/fontSize are all reported so the
 * caller can refuse/warn with the reason recorded.
 */
export function validateMaterials(materials: readonly MaterialSlot[] | undefined | null): string[] {
  if (materials === undefined || materials === null) return [];
  if (!Array.isArray(materials)) return ["materials bukan daftar slot"];
  const errors: string[] = [];
  if (materials.length > MATERIAL_SLOT_MAX + 1) {
    errors.push(`material melebihi ${MATERIAL_SLOT_MAX + 1} slot (${materials.length})`);
  }
  const seen = new Set<number>();
  for (const m of materials) {
    const where = `slot ${String(m?.slot)}`;
    if (!m || typeof m !== "object") {
      errors.push("slot material bukan objek");
      continue;
    }
    if (!Number.isInteger(m.slot) || m.slot < MATERIAL_SLOT_MIN || m.slot > MATERIAL_SLOT_MAX) {
      errors.push(`${where}: slot harus bilangan bulat ${MATERIAL_SLOT_MIN}-${MATERIAL_SLOT_MAX}`);
    } else if (seen.has(m.slot)) {
      errors.push(`${where}: slot duplikat`);
    } else {
      seen.add(m.slot);
    }
    if (m.kind === undefined || m.kind === "texture") {
      validateTextureSlot(m, where, errors);
    } else if (m.kind === "text") {
      validateTextSlot(m, where, errors);
    } else {
      errors.push(`${where}: kind material tidak dikenal (${String(m.kind)})`);
    }
  }
  return errors;
}

/**
 * Parses a color typed in the inspector. Accepted forms: `0xAARRGGBB`,
 * `#AARRGGBB`, `#RRGGBB` (alpha FF), bare `AARRGGBB`/`RRGGBB` hex, and
 * `0` (keep existing color). Returns null for anything else.
 */
export function parseColorARGB(text: string): number | null {
  const raw = text.trim();
  if (raw === "0") return 0;
  const match = /^(?:0x|#)?([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(raw);
  if (!match) return null;
  const hex = match[1].length === 6 ? `FF${match[1]}` : match[1];
  return Number.parseInt(hex, 16) >>> 0;
}

/** `0` for keep-existing, otherwise a padded `0xAARRGGBB` literal. */
export function formatColorARGB(colorARGB: number): string {
  if (colorARGB === 0) return "0";
  return `0x${(colorARGB >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

/** Inspector display form: always the full ARGB hex, including zero. */
export function colorARGBText(colorARGB: number): string {
  return `0x${(colorARGB >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

/**
 * Escapes a string for a double-quoted Pawn string literal: backslash,
 * quote, newline/CR/tab. A literal `%` needs no escape in a plain string
 * (only format strings interpret it), and non-ASCII characters are
 * emitted raw as UTF-8 — the exporter records a warning for those,
 * because how pawncc encodes them depends on the source file encoding.
 */
export function escapePawnString(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}
