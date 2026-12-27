// Pre-export scene validation (Phase 9 P9-9).
//
// Pure checker over the items that are in export scope. It never blocks
// export by itself: every finding is reported with a severity and the
// instance ids it belongs to, so the UI can list them as clickable
// rows that jump to the object, and the user decides whether to fix
// or export anyway. The rules mirror what the Pawn exporter
// (src/studio/pawn.ts) actually does, so the report predicts the
// export instead of inventing new limits:
//
//  * unknown / invalid Model ID (null, non-integer, 0, negative,
//    beyond the Pawn cell, or the P9-8 import placeholder marker
//    `unknown-<id>.dff` / "(tidak dikenal)"): exporter skips it.
//  * non-finite or beyond-Pawn-Float coordinates/rotation: skipped.
//  * |x| or |y| beyond the normal map boundary 3000: exported, with
//    the exporter's camera-collision warning.
//  * invalid material slots (validateMaterials, source model beyond
//    the Pawn cell): object exported WITHOUT its material lines.
//  * material slot at/above the model's known material count: the
//    preview cannot map it (P7-4) and in-game behaviour for such a
//    slot is unproven (P2-2 scope); exported as-is, warned here.
//    When the material count is not known, that is stated once as an
//    aggregate info instead of pretending the slots were verified.
//  * exact duplicates (same Model ID and identical position +
//    rotation): exported twice, z-fighting in game; warned.
//  * invisible items in scope: skipped when skipInvisible is on
//    (exporter default), exported when it is off — either way the
//    report says which, answering the old skipInvisible decision.
//  * locked items in scope: still exported (P9-1), reported as info
//    so nobody is surprised they are in the output.
//  * target object limit: samp/player above MAX_OBJECTS 1000 will
//    fail to create objects above the limit on the server. Streamer
//    targets have no documented limit applied here — none is
//    invented.
//  * scale != 1: preview-only, exported without scale.
//
// An optional knownModelIds set lets a caller that has checked the
// index flag Model IDs absent from it. Without it, only the explicit
// unknown markers above are flagged: a bare numeric Model ID is never
// declared unknown from thin air.

import { validateMaterials, type MaterialSlot } from "./material";
import { PAWN_CELL_MAX, PAWN_FLOAT_MAX, PAWN_MAX_OBJECTS, type PawnTarget } from "./pawn";

export type SceneIssueSeverity = "error" | "warning" | "info";

export type SceneIssueCode =
  | "empty-scope"
  | "unknown-model"
  | "invalid-model"
  | "invalid-coordinate"
  | "outside-map-boundary"
  | "rotation-normalized"
  | "invalid-material"
  | "material-slot-beyond-model"
  | "material-count-unknown"
  | "exact-duplicate"
  | "duplicate-instance-id"
  | "invisible-in-scope"
  | "locked-in-scope"
  | "scale-preview-only"
  | "target-object-limit";

export interface SceneCheckItem {
  instanceId: string;
  instanceName: string;
  entryName: string;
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
  locked: boolean;
  materials?: MaterialSlot[];
  /**
   * Known material count of this item's model (template/DB), or
   * null/undefined when it has not been read. Only consulted for
   * items that carry material slots.
   */
  materialCount?: number | null;
}

export interface SceneCheckOptions {
  target: PawnTarget;
  /** Mirror of the exporter option; default true like exportPawn. */
  skipInvisible?: boolean;
  /** Model IDs proven present in the index, when the caller checked. */
  knownModelIds?: ReadonlySet<number>;
}

export interface SceneIssue {
  code: SceneIssueCode;
  severity: SceneIssueSeverity;
  message: string;
  /** Objects this finding belongs to (empty for scope-level findings). */
  instanceIds: string[];
}

export interface SceneCheckResult {
  issues: SceneIssue[];
  counts: { error: number; warning: number; info: number; total: number };
  /** Items handed to the checker (the export scope). */
  checked: number;
  /** Items the exporter would write a call for. */
  wouldExport: number;
  /** Items the exporter would skip (invisible/invalid). */
  wouldSkip: number;
  /** Documented object limit for the target, null when none applies. */
  targetLimit: number | null;
  /** wouldExport above targetLimit (0 when within / no limit). */
  overLimitBy: number;
}

/** Normal map boundary, same constant the exporter warns about. */
export const SCENE_MAP_BOUNDARY = 3000;

const SCALE_EPSILON = 1e-3;
const UNKNOWN_ENTRY = /^unknown-\d+\.dff$/i;

function label(item: SceneCheckItem): string {
  return item.instanceName || item.entryName || item.instanceId;
}

function isUnknownMarked(item: SceneCheckItem): boolean {
  return UNKNOWN_ENTRY.test(item.entryName ?? "") || (item.modelName ?? "").includes("(tidak dikenal)");
}

/** Why the exporter would skip this item for model/coordinate reasons. */
function exportSkipReason(item: SceneCheckItem): { code: SceneIssueCode; reason: string } | null {
  if (item.modelId === null || typeof item.modelId !== "number" || !Number.isInteger(item.modelId)) {
    return { code: "unknown-model", reason: "Model ID tidak diketahui (tidak ada di IDE)" };
  }
  if (item.modelId === 0) {
    return {
      code: "invalid-model",
      reason: "Model ID 0 tidak diekspor (bukan definisi IDE objek; perilaku server belum terverifikasi)",
    };
  }
  if (item.modelId < 0) {
    return { code: "invalid-model", reason: `Model ID ${item.modelId} negatif tidak diekspor` };
  }
  if (item.modelId > PAWN_CELL_MAX) {
    return {
      code: "invalid-model",
      reason: `Model ID ${item.modelId} melewati cell Pawn 32-bit terbesar (${PAWN_CELL_MAX})`,
    };
  }
  const fields: [string, number][] = [
    ["x", item.x],
    ["y", item.y],
    ["z", item.z],
    ["rx", item.rx],
    ["ry", item.ry],
    ["rz", item.rz],
  ];
  const bad = fields.filter(([, v]) => !Number.isFinite(v)).map(([name]) => name);
  if (bad.length > 0) {
    return {
      code: "invalid-coordinate",
      reason: `koordinat/rotasi tidak valid (${bad.join(", ")} bukan angka finite)`,
    };
  }
  const extreme = fields.filter(([, v]) => Math.abs(v) > PAWN_FLOAT_MAX).map(([name]) => name);
  if (extreme.length > 0) {
    return {
      code: "invalid-coordinate",
      reason:
        `koordinat/rotasi ekstrem (${extreme.join(", ")} melewati Float Pawn finite terbesar) — ` +
        "tidak ada representasi Float 32-bit",
    };
  }
  return null;
}

/**
 * Checks the export scope and returns every finding. Pure: no DOM, no
 * IPC, no mutation of the items. Export is never blocked here; the
 * caller shows the report and lets the user proceed.
 */
export function checkScene(
  items: readonly SceneCheckItem[],
  options: SceneCheckOptions,
): SceneCheckResult {
  const skipInvisible = options.skipInvisible !== false;
  const issues: SceneIssue[] = [];
  let wouldExport = 0;
  let wouldSkip = 0;

  if (items.length === 0) {
    issues.push({
      code: "empty-scope",
      severity: "error",
      message: "Tidak ada objek dalam cakupan ekspor — hasil ekspor akan kosong.",
      instanceIds: [],
    });
  }

  const seenIds = new Map<string, number>();
  for (const item of items) {
    seenIds.set(item.instanceId, (seenIds.get(item.instanceId) ?? 0) + 1);
  }
  for (const [id, count] of seenIds) {
    if (count > 1) {
      issues.push({
        code: "duplicate-instance-id",
        severity: "error",
        message: `instanceId "${id}" dipakai ${count} objek — identitas scene tidak unik.`,
        instanceIds: [id],
      });
    }
  }

  const materialCountUnknownIds: string[] = [];

  for (const item of items) {
    const name = label(item);
    const skip = exportSkipReason(item);
    const invisibleSkipped = skipInvisible && !item.visible;

    if (skip !== null) {
      issues.push({
        code: skip.code,
        severity: "error",
        message: `[${name}] ${skip.reason} — objek akan dilewati saat ekspor.`,
        instanceIds: [item.instanceId],
      });
    } else if (
      options.knownModelIds !== undefined &&
      item.modelId !== null &&
      !options.knownModelIds.has(item.modelId)
    ) {
      issues.push({
        code: "unknown-model",
        severity: "warning",
        message:
          `[${name}] Model ID ${item.modelId} tidak ada di indeks yang dicek — ` +
          "tetap diekspor apa adanya, perilaku server untuk model ini belum terverifikasi.",
        instanceIds: [item.instanceId],
      });
    } else if (isUnknownMarked(item)) {
      issues.push({
        code: "unknown-model",
        severity: "warning",
        message:
          `[${name}] Model ID ${item.modelId} ditandai tidak dikenal (hasil import tanpa ` +
          "entry di indeks) — tetap diekspor apa adanya; ganti model lewat Replace Model " +
          "bila ini bukan model yang dimaksud.",
        instanceIds: [item.instanceId],
      });
    }

    if (skip === null) {
      if (Math.abs(item.x) > SCENE_MAP_BOUNDARY || Math.abs(item.y) > SCENE_MAP_BOUNDARY) {
        issues.push({
          code: "outside-map-boundary",
          severity: "warning",
          message:
            `[${name}] koordinat (${item.x}, ${item.y}) di luar batas map normal ` +
            `±${SCENE_MAP_BOUNDARY} — perilaku camera-collision berubah di sana dan objek ` +
            "praktis tidak terjangkau player.",
          instanceIds: [item.instanceId],
        });
      }
      const rotations: [string, number][] = [
        ["rx", item.rx],
        ["ry", item.ry],
        ["rz", item.rz],
      ];
      const changed = rotations.filter(([, v]) => v < 0 || v >= 360);
      if (changed.length > 0) {
        issues.push({
          code: "rotation-normalized",
          severity: "info",
          message:
            `[${name}] rotasi di luar 0-360 (${changed
              .map(([axis, v]) => `${axis} ${v}`)
              .join(", ")}) — dinormalisasi exporter ke rentang 0-360.`,
          instanceIds: [item.instanceId],
        });
      }
    }

    const materials = item.materials ?? [];
    if (materials.length > 0) {
      const errors = validateMaterials(materials);
      for (const slot of materials) {
        if (Number.isInteger(slot.modelId) && slot.modelId > PAWN_CELL_MAX) {
          errors.push(
            `slot ${slot.slot}: modelId sumber ${slot.modelId} melewati cell Pawn 32-bit terbesar (${PAWN_CELL_MAX})`,
          );
        }
      }
      if (errors.length > 0) {
        issues.push({
          code: "invalid-material",
          severity: "error",
          message:
            `[${name}] material invalid (${errors.join("; ")}) — objek diekspor ` +
            "tanpa baris materialnya.",
          instanceIds: [item.instanceId],
        });
      } else if (
        item.materialCount === null ||
        item.materialCount === undefined ||
        !Number.isInteger(item.materialCount) ||
        item.materialCount < 0
      ) {
        materialCountUnknownIds.push(item.instanceId);
      } else {
        const beyond = materials.filter((slot) => slot.slot >= (item.materialCount as number));
        if (beyond.length > 0) {
          issues.push({
            code: "material-slot-beyond-model",
            severity: "warning",
            message:
              `[${name}] slot material ${beyond.map((slot) => slot.slot).join(", ")} ` +
              `melebihi jumlah material model (${item.materialCount}) — preview tidak ` +
              "memetakannya dan perilaku slot itu di game belum terbukti; tetap diekspor apa adanya.",
            instanceIds: [item.instanceId],
          });
        }
      }
    }

    if (!item.visible) {
      issues.push({
        code: "invisible-in-scope",
        severity: "warning",
        message: invisibleSkipped
          ? `[${name}] tak terlihat di viewport dan skipInvisible aktif — tidak ikut terekspor.`
          : `[${name}] tak terlihat di viewport tetapi skipInvisible mati — ikut terekspor ` +
            "dan akan muncul di game.",
        instanceIds: [item.instanceId],
      });
    }
    if (item.locked) {
      issues.push({
        code: "locked-in-scope",
        severity: "info",
        message: `[${name}] terkunci dan masuk cakupan ekspor — tetap terekspor (lock hanya melindungi dari edit).`,
        instanceIds: [item.instanceId],
      });
    }
    const scaleFinite = [item.sx, item.sy, item.sz].every((s) => Number.isFinite(s));
    if (
      !scaleFinite ||
      Math.abs(item.sx - 1) > SCALE_EPSILON ||
      Math.abs(item.sy - 1) > SCALE_EPSILON ||
      Math.abs(item.sz - 1) > SCALE_EPSILON
    ) {
      issues.push({
        code: "scale-preview-only",
        severity: "warning",
        message: scaleFinite
          ? `[${name}] skala (${item.sx}, ${item.sy}, ${item.sz}) hanya preview — diekspor tanpa skala.`
          : `[${name}] skala bukan angka finite — diekspor tanpa skala (skala hanya preview).`,
        instanceIds: [item.instanceId],
      });
    }

    if (invisibleSkipped || skip !== null) wouldSkip += 1;
    else wouldExport += 1;
  }

  if (materialCountUnknownIds.length > 0) {
    issues.push({
      code: "material-count-unknown",
      severity: "info",
      message:
        `${materialCountUnknownIds.length} objek bermaterial yang jumlah material modelnya ` +
        "belum terbaca — slotnya tidak bisa diverifikasi terhadap model (buka/preview " +
        "modelnya lalu cek lagi).",
      instanceIds: materialCountUnknownIds,
    });
  }

  // Exact duplicates: same Model ID at the identical position and
  // rotation. Grouped into one finding per duplicate set so a stack
  // of copies is one clickable row, not N rows.
  const duplicateGroups = new Map<string, SceneCheckItem[]>();
  for (const item of items) {
    if (item.modelId === null) continue;
    const key = [
      item.modelId,
      item.x,
      item.y,
      item.z,
      item.rx,
      item.ry,
      item.rz,
    ].join("|");
    const group = duplicateGroups.get(key);
    if (group) group.push(item);
    else duplicateGroups.set(key, [item]);
  }
  for (const group of duplicateGroups.values()) {
    if (group.length < 2) continue;
    const first = group[0];
    issues.push({
      code: "exact-duplicate",
      severity: "warning",
      message:
        `${group.length} objek duplikat persis: Model ID ${first.modelId} di ` +
        `(${first.x}, ${first.y}, ${first.z}) rotasi (${first.rx}, ${first.ry}, ${first.rz}) — ` +
        `${group.map(label).join(", ")}. Semuanya terekspor dan akan z-fighting di game.`,
      instanceIds: group.map((item) => item.instanceId),
    });
  }

  const targetLimit =
    options.target === "samp" || options.target === "player" ? PAWN_MAX_OBJECTS : null;
  const overLimitBy = targetLimit === null ? 0 : Math.max(0, wouldExport - targetLimit);
  if (targetLimit !== null && overLimitBy > 0) {
    issues.push({
      code: "target-object-limit",
      severity: "error",
      message:
        `Ekspor ${wouldExport} objek melebihi MAX_OBJECTS ${targetLimit} untuk target ` +
        `${options.target} (${overLimitBy} di atas batas) — objek di atas batas akan gagal ` +
        "dibuat di server (INVALID_OBJECT_ID); pertimbangkan target streamer. " +
        "Ekspor tetap boleh dilanjutkan.",
      instanceIds: [],
    });
  }

  const counts = { error: 0, warning: 0, info: 0, total: issues.length };
  for (const issue of issues) counts[issue.severity] += 1;

  return {
    issues,
    counts,
    checked: items.length,
    wouldExport,
    wouldSkip,
    targetLimit,
    overLimitBy,
  };
}
