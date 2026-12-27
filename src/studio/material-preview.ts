// Material preview planning for the Studio viewport (Phase 7 P7-4).
//
// Pure logic, no Three.js: given a template's materials (with the DFF
// provenance the GLB converter embeds in `extras.gtoe`, P7-4) and an
// item's material slots, decide which template material each SA-MP
// materialindex maps to and what the preview should show. The Three.js
// side (src/three/studio.ts) only executes the plan.
//
// Slot mapping, stated explicitly (never guessed silently):
//  * The converter records, per GLB material, its DFF geometry index
//    and every DFF material-list index collapsed into it by the
//    texture-name dedup. That part is exact data, not inference.
//  * Single-geometry model (the normal map-object case): slot N is
//    DFF material N of geometry 0. Basis "dff-single-geometry".
//  * Multi-geometry model: how the game numbers materialindex across
//    geometries/atomics is NOT proven by anything in this repo, so
//    the preview uses flattened DFF order (geometry order, then
//    material-list order) and labels it as an assumption everywhere
//    it is shown. Basis "dff-flattened-multi-geometry". The visual
//    protocol (IN_GAME_VALIDATION_PROTOCOL.md) is where Bent's
//    screenshot can prove or refute it for a multi-geometry model.
//  * GLB without provenance extras (pre-P7-4 cache served through the
//    identity fallback, or a foreign GLB): slot N maps to the Nth
//    unique material in primitive traversal order. Basis
//    "unprovenanced-order", labelled unproven — GLB order differs
//    from DFF slot order whenever dedup collapsed materials.
//  * Slot beyond the model's material count: unmapped. The preview
//    changes nothing for that slot and says so; the export still
//    emits it (the game may do something we cannot prove here).

import { MATERIAL_SIZES, cloneMaterials, type MaterialSlot } from "./material";

/** DFF provenance of one GLB material (`extras.gtoe` in the GLB). */
export interface DffMaterialProvenance {
  dffGeometry: number;
  dffMaterialIndices: number[];
  dffTextureName: string | null;
}

export type SlotMappingBasis =
  | "dff-single-geometry"
  | "dff-flattened-multi-geometry"
  | "unprovenanced-order"
  | "unmapped";

export interface SlotMapping {
  slot: number;
  /** Indices into the template material list the slot applies to. */
  templateMaterials: number[];
  basis: SlotMappingBasis;
  /** Human-readable reason, shown in the inspector preview status. */
  note: string;
}

export interface TemplateSlotMap {
  basis: Exclude<SlotMappingBasis, "unmapped">;
  geometryCount: number;
  /** Total DFF material-list entries (provenanced) or unique GLB materials. */
  materialCount: number;
  /** slot -> template material indices, for every mappable slot. */
  bySlot: Map<number, number[]>;
}

/** Reads `extras.gtoe` provenance from a GLTFLoader material userData. */
export function provenanceFromUserData(userData: unknown): DffMaterialProvenance | null {
  if (!userData || typeof userData !== "object") return null;
  const gtoe = (userData as Record<string, unknown>).gtoe;
  if (!gtoe || typeof gtoe !== "object") return null;
  const g = gtoe as Record<string, unknown>;
  if (!Number.isInteger(g.dffGeometry) || (g.dffGeometry as number) < 0) return null;
  if (!Array.isArray(g.dffMaterialIndices)) return null;
  const indices = g.dffMaterialIndices.filter(
    (v): v is number => Number.isInteger(v) && (v as number) >= 0,
  );
  if (indices.length !== g.dffMaterialIndices.length) return null;
  return {
    dffGeometry: g.dffGeometry as number,
    dffMaterialIndices: indices,
    dffTextureName: typeof g.dffTextureName === "string" ? g.dffTextureName : null,
  };
}

/**
 * Builds the slot map for one template from its unique materials in
 * primitive traversal order (the order the Three.js side collects).
 */
export function buildTemplateSlotMap(
  provenances: readonly (DffMaterialProvenance | null)[],
): TemplateSlotMap {
  const allProvenanced = provenances.length > 0 && provenances.every((p) => p !== null);
  if (!allProvenanced) {
    const bySlot = new Map<number, number[]>();
    provenances.forEach((_, i) => bySlot.set(i, [i]));
    return {
      basis: "unprovenanced-order",
      geometryCount: 0,
      materialCount: provenances.length,
      bySlot,
    };
  }
  const prov = provenances as DffMaterialProvenance[];
  const geometries = [...new Set(prov.map((p) => p.dffGeometry))].sort((a, b) => a - b);
  // Flattened DFF order: geometry ascending, then material-list index
  // ascending. A GLB material owning several DFF indices (dedup)
  // claims every flattened slot those indices land on.
  const entries: { geometry: number; index: number; templateMaterial: number }[] = [];
  prov.forEach((p, templateMaterial) => {
    for (const index of p.dffMaterialIndices) {
      entries.push({ geometry: p.dffGeometry, index, templateMaterial });
    }
  });
  entries.sort((a, b) => a.geometry - b.geometry || a.index - b.index);
  const bySlot = new Map<number, number[]>();
  entries.forEach((entry, slot) => {
    const list = bySlot.get(slot) ?? [];
    if (!list.includes(entry.templateMaterial)) list.push(entry.templateMaterial);
    bySlot.set(slot, list);
  });
  return {
    basis: geometries.length <= 1 ? "dff-single-geometry" : "dff-flattened-multi-geometry",
    geometryCount: geometries.length,
    materialCount: entries.length,
    bySlot,
  };
}

/** Mapping for one slot against a template slot map. */
export function mapSlot(map: TemplateSlotMap, slot: number): SlotMapping {
  const templateMaterials = map.bySlot.get(slot);
  if (!templateMaterials || templateMaterials.length === 0) {
    return {
      slot,
      templateMaterials: [],
      basis: "unmapped",
      note:
        `slot ${slot} di luar daftar material model ini ` +
        `(${map.materialCount} material) — preview tidak mengubah apa pun ` +
        "untuk slot ini; ekspor tetap menulisnya apa adanya",
    };
  }
  const note =
    map.basis === "dff-single-geometry"
      ? `slot ${slot} = material DFF #${slot} geometry 0 (provenance GLB)`
      : map.basis === "dff-flattened-multi-geometry"
        ? `slot ${slot} = material DFF urutan flatten ${map.geometryCount} geometry ` +
          "(asumsi pemetaan flatten multi-geometry, belum terbukti di game; " +
          "alternatif penomoran per-atomic juga belum terbukti)"
        : `slot ${slot} = material GLB urutan ke-${slot} ` +
          "(GLB tanpa provenance DFF — pemetaan belum terbukti)";
  return { slot, templateMaterials: [...templateMaterials], basis: map.basis, note };
}

/** Stable signature of a slot list, for sharing preview materials. */
export function materialsSignature(materials: readonly MaterialSlot[] | undefined | null): string {
  return JSON.stringify(cloneMaterials(materials));
}

/** TXD entry name for a slot txdName (`name` or `name.txd`, any case). */
export function txdEntryName(txdName: string): string {
  const trimmed = txdName.trim().toLowerCase();
  return trimmed.endsWith(".txd") ? trimmed : `${trimmed}.txd`;
}

export interface ArgbParts {
  a: number;
  r: number;
  g: number;
  b: number;
  /** 0xRRGGBB for Three.js Color.setHex. */
  rgbHex: number;
  /** a / 255. */
  opacity: number;
}

export function argbParts(colorARGB: number): ArgbParts {
  const v = colorARGB >>> 0;
  const a = (v >>> 24) & 0xff;
  const r = (v >>> 16) & 0xff;
  const g = (v >>> 8) & 0xff;
  const b = v & 0xff;
  return { a, r, g, b, rgbHex: (r << 16) | (g << 8) | b, opacity: a / 255 };
}

/** Canvas pixel size for an OBJECT_MATERIAL_SIZE_* value, or null. */
export function materialSizeDims(materialSize: number): { width: number; height: number } | null {
  const option = MATERIAL_SIZES.find((s) => s.value === materialSize);
  if (!option) return null;
  const match = /(\d+)x(\d+)$/.exec(option.name);
  if (!match) return null;
  return { width: Number(match[1]), height: Number(match[2]) };
}

export type TextureLoadState = "pending" | "loaded" | "missing" | "error" | "not-needed";

export interface SlotPreviewPlan {
  slot: number;
  kind: "texture" | "color-only" | "alpha" | "text";
  /** Replacement texture to load, when the slot names one. */
  textureSource: { txdEntry: string; textureName: string } | null;
  /** Tint ARGB to apply (0 = keep the material's own color). */
  tintARGB: number;
  /** Preview status line for the inspector (Indonesian, honest). */
  status: string;
}

/**
 * What the preview should do for one slot, given whether its
 * replacement texture could be loaded from the app index. A missing
 * texture never invents a substitute: the original texture stays and
 * only the tint (if any) is applied, labelled as such.
 */
export function planSlotPreview(
  rawSlot: MaterialSlot,
  textureState: TextureLoadState,
): SlotPreviewPlan {
  const slot = cloneMaterials([rawSlot])[0];
  if (slot.kind === "text") {
    return {
      slot: slot.slot,
      kind: "text",
      textureSource: null,
      tintARGB: 0,
      status:
        `slot ${slot.slot} teks: canvas ${materialSizeDims(slot.materialSize ?? 90)?.width ?? "?"}×` +
        `${materialSizeDims(slot.materialSize ?? 90)?.height ?? "?"} ` +
        "(aproksimasi font/wrap; hasil game bisa beda)",
    };
  }
  if (slot.modelId === 0) {
    return {
      slot: slot.slot,
      kind: "alpha",
      textureSource: null,
      tintARGB: 0,
      status: `slot ${slot.slot} alpha (modelId 0): material transparan di preview`,
    };
  }
  if (slot.modelId === -1) {
    return {
      slot: slot.slot,
      kind: "color-only",
      textureSource: null,
      tintARGB: slot.colorARGB,
      status:
        slot.colorARGB === 0
          ? `slot ${slot.slot} warna saja tanpa warna (0): tampilan asli`
          : `slot ${slot.slot} warna saja: tint ARGB di atas tekstur asli`,
    };
  }
  const source = { txdEntry: txdEntryName(slot.txdName), textureName: slot.textureName };
  const status =
    textureState === "loaded"
      ? `slot ${slot.slot} tekstur ${slot.textureName} dari ${source.txdEntry}` +
        (slot.colorARGB !== 0 ? " + tint ARGB" : "")
      : textureState === "pending"
        ? `slot ${slot.slot} tekstur ${slot.textureName} dari ${source.txdEntry}: memuat…`
        : `slot ${slot.slot} tekstur ${slot.textureName} tidak ditemukan di indeks aplikasi ` +
          `(${source.txdEntry}) — preview mempertahankan tekstur asli` +
          (slot.colorARGB !== 0 ? " + tint ARGB" : "") +
          "; ekspor tetap menulis slot apa adanya";
  return {
    slot: slot.slot,
    kind: "texture",
    textureSource: source,
    tintARGB: slot.colorARGB,
    status,
  };
}

// ---------------------------------------------------------- material text

export interface TextSegment {
  text: string;
  /** 0xRRGGBB from a {RRGGBB} code, or null for the slot font color. */
  colorHex: number | null;
}

/**
 * Splits material text into colour segments. `{RRGGBB}` codes (SA-MP
 * inline colour) switch colour; `~n~` becomes a newline and other
 * `~x~` codes are dropped (they have no canvas equivalent here).
 * Everything else is literal, including a lone `{` or `~`.
 */
export function parseTextSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let colorHex: number | null = null;
  let buffer = "";
  const flush = () => {
    if (buffer) segments.push({ text: buffer, colorHex });
    buffer = "";
  };
  for (let i = 0; i < text.length; i += 1) {
    const brace = /^\{([0-9a-fA-F]{6})\}/.exec(text.slice(i, i + 8));
    if (brace) {
      flush();
      colorHex = Number.parseInt(brace[1], 16);
      i += 7;
      continue;
    }
    const tilde = /^~([a-zA-Z])~/.exec(text.slice(i, i + 3));
    if (tilde) {
      if (tilde[1].toLowerCase() === "n") buffer += "\n";
      i += 2;
      continue;
    }
    buffer += text[i];
  }
  flush();
  return segments;
}

export interface TextDrawOp {
  text: string;
  x: number;
  y: number;
  colorHex: number | null;
}

export interface TextLayout {
  ops: TextDrawOp[];
  lines: number;
  /** True when wrapped lines exceeded the canvas height and were cut. */
  clipped: boolean;
}

/**
 * Lays material text out on the material-size canvas: word wrap at
 * canvas width, explicit newlines kept, alignment 0/1/2 =
 * left/center/right, top-aligned, line height 1.2 × fontSize. This
 * approximates the game renderer (exact font metrics/wrap there are
 * not provable from here) and is labelled as such in the UI.
 * `measure` returns the pixel width of a string in the chosen font.
 */
export function layoutMaterialText(
  text: string,
  options: {
    width: number;
    height: number;
    fontSize: number;
    textAlignment: number;
    measure: (s: string) => number;
  },
): TextLayout {
  const { width, height, measure } = options;
  const fontSize = Math.max(1, options.fontSize);
  const lineHeight = fontSize * 1.2;
  const segments = parseTextSegments(text);

  // Flatten to words carrying their colour; newlines are hard breaks.
  interface Word {
    text: string;
    colorHex: number | null;
    spaceBefore: boolean;
  }
  const paragraphs: Word[][] = [[]];
  for (const segment of segments) {
    const parts = segment.text.split("\n");
    parts.forEach((part, partIndex) => {
      if (partIndex > 0) paragraphs.push([]);
      const tokens = part.split(/(\s+)/).filter((t) => t.length > 0);
      let spaceBefore = paragraphs[paragraphs.length - 1].length > 0;
      for (const token of tokens) {
        if (/^\s+$/.test(token)) {
          spaceBefore = true;
          continue;
        }
        paragraphs[paragraphs.length - 1].push({
          text: token,
          colorHex: segment.colorHex,
          spaceBefore,
        });
        spaceBefore = false;
      }
    });
  }

  const spaceWidth = measure(" ");
  const lines: { words: Word[]; width: number }[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph.length === 0) {
      lines.push({ words: [], width: 0 });
      continue;
    }
    let current: Word[] = [];
    let currentWidth = 0;
    for (const word of paragraph) {
      const wordWidth = measure(word.text);
      const gap = current.length > 0 && word.spaceBefore ? spaceWidth : 0;
      if (current.length > 0 && currentWidth + gap + wordWidth > width) {
        lines.push({ words: current, width: currentWidth });
        current = [{ ...word, spaceBefore: false }];
        currentWidth = wordWidth;
      } else {
        current.push(word);
        currentWidth += gap + wordWidth;
      }
    }
    if (current.length > 0) lines.push({ words: current, width: currentWidth });
  }

  const ops: TextDrawOp[] = [];
  let clipped = false;
  lines.forEach((line, lineIndex) => {
    const y = lineIndex * lineHeight;
    if (y + fontSize > height && line.words.length > 0) {
      clipped = true;
      return;
    }
    let x =
      options.textAlignment === 1
        ? Math.max(0, (width - line.width) / 2)
        : options.textAlignment === 2
          ? Math.max(0, width - line.width)
          : 0;
    for (const word of line.words) {
      if (word.spaceBefore && x > 0) x += spaceWidth;
      ops.push({ text: word.text, x, y, colorHex: word.colorHex });
      x += measure(word.text);
    }
  });
  return { ops, lines: lines.length, clipped };
}
