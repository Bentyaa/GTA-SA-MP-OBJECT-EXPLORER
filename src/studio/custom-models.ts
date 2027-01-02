// Model Custom + editor collision (folder model SA-MP 0.3.DL/open.mp).
//
// Backend contract (Tauri commands, built in parallel):
//   custom_models_scan(folder, pawn_path?)
//     -> { folder, models: [{ new_id, name, dff_file, txd_file,
//          geometry_count, vertex_count, triangle_count,
//          collision_source, collision_faces }], diagnostics }
//   custom_model_payload(folder, name)
//     -> { name, positions, normals, uvs, indices,
//          groups: [{ start, count, texture, color }],
//          textures: [{ name, data_url }] }
//   custom_collision_load(folder, name)
//     -> { name, source, vertices: [[x,y,z]], faces: [[a,b,c]] }
//   custom_collision_save(folder, name, vertices, faces)
//     -> { saved_path, backup_path, faces }
//
// Field names are normalised from snake_case AND camelCase so the UI
// keeps working whichever serde naming the backend ships. Payload
// arrays are accepted flat ([x,y,z,x,y,z…]) or nested ([[x,y,z],…]).
//
// Rendering: a payload is turned into a synthetic GLB (same axis
// conversion as the backend GLB pipeline: GTA Z-up (x,y,z) ->
// glTF/Three Y-up (x,z,-y), UV v flipped) and served through the
// Studio3D loadGlb callback. The existing template/instancing/
// picking/gizmo/hide/lock machinery therefore applies unchanged to
// negative-ID scene objects; no second model renderer exists.
//
// Collision overlay: Studio3D exposes no public scene/camera handle
// (and src/three/studio.ts is out of scope for this feature), so the
// collision wireframe is drawn by a small transparent overlay
// renderer whose camera is synced every frame from
// Studio3D.cameraInfo() and whose transform follows the anchored
// scene item. It intentionally draws on top of the model (no depth
// sharing with the main renderer) — that is the requested
// "wireframe+transparan di atas model" behaviour.

import * as THREE from "three";
import { call } from "../lib/api";
import { gtaToThreePosition, gtaTransformToThree } from "../lib/coords";
import { el, replace } from "../ui/dom";
import type { SceneItem } from "./model";

// ------------------------------------------------------------------ types

export interface CustomModelInfo {
  newId: number | null;
  name: string;
  dffFile: string;
  txdFile: string;
  geometryCount: number;
  vertexCount: number;
  triangleCount: number;
  collisionSource: string;
  collisionFaces: number;
}

export interface CustomScanResult {
  folder: string;
  models: CustomModelInfo[];
  diagnostics: string[];
}

export interface CustomGroup {
  start: number;
  count: number;
  texture: string | number | null;
  color: unknown;
}

export interface CustomPayload {
  name: string;
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  groups: CustomGroup[];
  textures: { name: string; dataUrl: string }[];
}

export interface CollisionData {
  name: string;
  source: string;
  vertices: [number, number, number][];
  faces: [number, number, number][];
}

export interface CollisionSaveResult {
  savedPath: string;
  backupPath: string;
  faces: number;
}

type Raw = Record<string, unknown>;

function pick(raw: Raw, ...keys: string[]): unknown {
  for (const key of keys) {
    if (raw[key] !== undefined && raw[key] !== null) return raw[key];
  }
  return null;
}

function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asString(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

/** Flat or nested numeric array -> flat number[]. */
export function flattenNumbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const out: number[] = [];
  for (const entry of value) {
    if (Array.isArray(entry)) {
      for (const inner of entry) out.push(asNumber(inner));
    } else {
      out.push(asNumber(entry));
    }
  }
  return out;
}

function diagnosticText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const raw = value as Raw;
    const message = pick(raw, "message", "text", "detail", "error");
    const level = pick(raw, "level", "severity", "kind");
    const text = message !== null ? String(message) : JSON.stringify(value);
    return level !== null ? `[${String(level)}] ${text}` : text;
  }
  return String(value);
}

export function normalizeScan(raw: unknown): CustomScanResult {
  const root = (raw ?? {}) as Raw;
  const modelsRaw = Array.isArray(root.models) ? root.models : [];
  const models: CustomModelInfo[] = modelsRaw.map((entry) => {
    const m = (entry ?? {}) as Raw;
    const newIdRaw = pick(m, "new_id", "newId", "id");
    return {
      newId: newIdRaw === null ? null : asNumber(newIdRaw),
      name: asString(pick(m, "name")),
      dffFile: asString(pick(m, "dff_file", "dffFile")),
      txdFile: asString(pick(m, "txd_file", "txdFile")),
      geometryCount: asNumber(pick(m, "geometry_count", "geometryCount")),
      vertexCount: asNumber(pick(m, "vertex_count", "vertexCount")),
      triangleCount: asNumber(pick(m, "triangle_count", "triangleCount")),
      collisionSource: asString(pick(m, "collision_source", "collisionSource")),
      collisionFaces: asNumber(pick(m, "collision_faces", "collisionFaces")),
    };
  });
  const diagnostics = Array.isArray(root.diagnostics)
    ? root.diagnostics.map(diagnosticText)
    : [];
  return { folder: asString(root.folder), models, diagnostics };
}

export function normalizePayload(raw: unknown): CustomPayload {
  const root = (raw ?? {}) as Raw;
  const groupsRaw = Array.isArray(root.groups) ? root.groups : [];
  const texturesRaw = Array.isArray(root.textures) ? root.textures : [];
  return {
    name: asString(root.name),
    positions: flattenNumbers(root.positions),
    normals: flattenNumbers(root.normals),
    uvs: flattenNumbers(root.uvs),
    indices: flattenNumbers(root.indices).map((i) => Math.trunc(i)),
    groups: groupsRaw.map((entry) => {
      const g = (entry ?? {}) as Raw;
      const texture = pick(g, "texture", "texture_name", "textureName");
      return {
        start: Math.max(0, Math.trunc(asNumber(g.start))),
        count: Math.max(0, Math.trunc(asNumber(g.count))),
        texture:
          typeof texture === "string" || typeof texture === "number" ? texture : null,
        color: pick(g, "color", "colour", "base_color", "baseColor"),
      };
    }),
    textures: texturesRaw.map((entry) => {
      const t = (entry ?? {}) as Raw;
      return {
        name: asString(t.name),
        dataUrl: asString(pick(t, "data_url", "dataUrl", "url")),
      };
    }),
  };
}

export function normalizeCollision(raw: unknown): CollisionData {
  const root = (raw ?? {}) as Raw;
  const toTriples = (value: unknown): [number, number, number][] => {
    if (!Array.isArray(value)) return [];
    if (value.length > 0 && !Array.isArray(value[0])) {
      const flat = flattenNumbers(value);
      const out: [number, number, number][] = [];
      for (let i = 0; i + 2 < flat.length; i += 3) {
        out.push([flat[i], flat[i + 1], flat[i + 2]]);
      }
      return out;
    }
    return value.map((entry) => {
      const a = Array.isArray(entry) ? entry : [];
      return [asNumber(a[0]), asNumber(a[1]), asNumber(a[2])] as [number, number, number];
    });
  };
  return {
    name: asString(root.name),
    source: asString(root.source),
    vertices: toTriples(root.vertices),
    faces: toTriples(root.faces).map(
      (f) => [Math.trunc(f[0]), Math.trunc(f[1]), Math.trunc(f[2])] as [number, number, number],
    ),
  };
}

export function normalizeSaveResult(raw: unknown): CollisionSaveResult {
  const root = (raw ?? {}) as Raw;
  return {
    savedPath: asString(pick(root, "saved_path", "savedPath", "path")),
    backupPath: asString(pick(root, "backup_path", "backupPath")),
    faces: asNumber(pick(root, "faces", "face_count", "faceCount")),
  };
}

// ------------------------------------------------------------- invoke API

export async function customModelsScan(
  folder: string,
  pawnPath: string,
): Promise<CustomScanResult> {
  const raw = await call<unknown>("custom_models_scan", {
    folder,
    pawnPath: pawnPath.trim() ? pawnPath.trim() : null,
  });
  return normalizeScan(raw);
}

export async function customModelPayload(
  folder: string,
  name: string,
): Promise<CustomPayload> {
  return normalizePayload(await call<unknown>("custom_model_payload", { folder, name }));
}

export async function customCollisionLoad(
  folder: string,
  name: string,
): Promise<CollisionData> {
  return normalizeCollision(await call<unknown>("custom_collision_load", { folder, name }));
}

export async function customCollisionSave(
  folder: string,
  name: string,
  vertices: [number, number, number][],
  faces: [number, number, number][],
): Promise<CollisionSaveResult> {
  return normalizeSaveResult(
    await call<unknown>("custom_collision_save", { folder, name, vertices, faces }),
  );
}

// ------------------------------------------------- payload -> synthetic GLB

/** Material colour in any plausible backend shape -> [r,g,b,a] 0..1. */
export function colorToRgba(color: unknown): [number, number, number, number] {
  if (Array.isArray(color)) {
    const parts = color.map((c) => asNumber(c));
    const scale = parts.some((p) => p > 1) ? 255 : 1;
    return [
      clamp01((parts[0] ?? 1) / scale),
      clamp01((parts[1] ?? 1) / scale),
      clamp01((parts[2] ?? 1) / scale),
      clamp01((parts[3] ?? scale) / scale),
    ];
  }
  if (typeof color === "number" && Number.isFinite(color)) {
    const v = Math.trunc(color) >>> 0;
    if (v > 0xffffff) {
      // 0xAARRGGBB (SA material colour convention).
      return [((v >> 16) & 0xff) / 255, ((v >> 8) & 0xff) / 255, (v & 0xff) / 255, ((v >> 24) & 0xff) / 255];
    }
    return [((v >> 16) & 0xff) / 255, ((v >> 8) & 0xff) / 255, (v & 0xff) / 255, 1];
  }
  if (typeof color === "string") {
    const hex = color.trim().replace(/^#/, "").replace(/^0x/i, "");
    if (/^[0-9a-fA-F]{6}$/.test(hex) || /^[0-9a-fA-F]{8}$/.test(hex)) {
      return colorToRgba(parseInt(hex, 16));
    }
  }
  return [1, 1, 1, 1];
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 1));
}

function decodeDataUrl(dataUrl: string): { bytes: Uint8Array; mime: string } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl.trim());
  const mime = match?.[1] || "image/png";
  const body = match ? match[3] : dataUrl.trim();
  if (!body) return null;
  try {
    const binary = atob(body.replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return { bytes, mime };
  } catch {
    return null;
  }
}

function computeNormals(positions: Float32Array, indices: number[]): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const ux = positions[b * 3] - ax, uy = positions[b * 3 + 1] - ay, uz = positions[b * 3 + 2] - az;
    const vx = positions[c * 3] - ax, vy = positions[c * 3 + 1] - ay, vz = positions[c * 3 + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const idx of [a, b, c]) {
      normals[idx * 3] += nx;
      normals[idx * 3 + 1] += ny;
      normals[idx * 3 + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (len > 0) {
      normals[i] /= len;
      normals[i + 1] /= len;
      normals[i + 2] /= len;
    } else {
      normals[i + 1] = 1;
    }
  }
  return normals;
}

/**
 * Builds a GLB ArrayBuffer from a custom model payload, mirroring the
 * backend GLB writer (axis conversion, UV v-flip, double-sided,
 * MASK cutout / BLEND when material alpha < 1, repeat wrapping so
 * tiled UVs keep tiling). Throws with an Indonesian message when the
 * payload carries no usable geometry — never fabricates a model.
 */
export function buildCustomGlb(payload: CustomPayload): ArrayBuffer {
  const vertexCount = Math.floor(payload.positions.length / 3);
  if (vertexCount === 0 || payload.indices.length < 3) {
    throw new Error(
      `Payload model custom "${payload.name}" kosong (vertex ${vertexCount}, indeks ${payload.indices.length})`,
    );
  }
  const positions = new Float32Array(vertexCount * 3);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertexCount; i += 1) {
    const x = payload.positions[i * 3];
    const y = payload.positions[i * 3 + 1];
    const z = payload.positions[i * 3 + 2];
    // GTA Z-up -> glTF/Three Y-up, identical to the backend pipeline.
    positions[i * 3] = x;
    positions[i * 3 + 1] = z;
    positions[i * 3 + 2] = -y;
    min[0] = Math.min(min[0], x); max[0] = Math.max(max[0], x);
    min[1] = Math.min(min[1], z); max[1] = Math.max(max[1], z);
    min[2] = Math.min(min[2], -y); max[2] = Math.max(max[2], -y);
  }
  const validIndices = payload.indices.filter((i) => i >= 0 && i < vertexCount);
  let normals: Float32Array;
  if (payload.normals.length >= vertexCount * 3) {
    normals = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i += 1) {
      const nx = payload.normals[i * 3];
      const ny = payload.normals[i * 3 + 1];
      const nz = payload.normals[i * 3 + 2];
      const len = Math.hypot(nx, ny, nz);
      if (len > 0) {
        normals[i * 3] = nx / len;
        normals[i * 3 + 1] = nz / len;
        normals[i * 3 + 2] = -ny / len;
      } else {
        normals[i * 3 + 1] = 1;
      }
    }
  } else {
    normals = computeNormals(positions, validIndices);
  }
  const uvs = new Float32Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i += 1) {
    uvs[i * 2] = payload.uvs[i * 2] ?? 0;
    // GTA V is top-down; glTF expects bottom-up (backend GLB does this).
    uvs[i * 2 + 1] = 1 - (payload.uvs[i * 2 + 1] ?? 0);
  }

  const groups = (payload.groups.length > 0
    ? payload.groups
    : [{ start: 0, count: payload.indices.length, texture: null, color: null }]
  )
    .map((g) => ({
      ...g,
      start: Math.min(g.start, payload.indices.length),
      count: Math.min(g.count, Math.max(0, payload.indices.length - g.start)),
    }))
    .filter((g) => g.count >= 3);
  if (groups.length === 0) {
    throw new Error(`Payload model custom "${payload.name}" tidak punya grup segitiga valid`);
  }

  // Textures: decode each data URL once; a broken one is dropped from
  // its material (colour only) instead of failing the whole model.
  const textureIndexByKey = new Map<string, number>();
  const images: { bytes: Uint8Array; mime: string; name: string }[] = [];
  payload.textures.forEach((tex, i) => {
    const decoded = decodeDataUrl(tex.dataUrl);
    if (!decoded) return;
    const index = images.length;
    images.push({ ...decoded, name: tex.name || `texture_${i}` });
    textureIndexByKey.set(tex.name.toLowerCase(), index);
    textureIndexByKey.set(tex.name.toLowerCase().replace(/\.[a-z0-9]+$/i, ""), index);
    textureIndexByKey.set(`#${i}`, index);
  });
  const textureFor = (texture: string | number | null): number | null => {
    if (texture === null || texture === "") return null;
    if (typeof texture === "number") return textureIndexByKey.get(`#${texture}`) ?? null;
    const key = texture.toLowerCase();
    return (
      textureIndexByKey.get(key) ??
      textureIndexByKey.get(key.replace(/\.[a-z0-9]+$/i, "")) ??
      null
    );
  };

  const binParts: Uint8Array[] = [];
  let binLength = 0;
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const pushView = (bytes: Uint8Array, target?: number): number => {
    while (binLength % 4 !== 0) {
      binParts.push(new Uint8Array([0]));
      binLength += 1;
    }
    const view: Record<string, unknown> = { buffer: 0, byteOffset: binLength, byteLength: bytes.length };
    if (target !== undefined) view.target = target;
    bufferViews.push(view);
    binParts.push(bytes);
    binLength += bytes.length;
    return bufferViews.length - 1;
  };
  const pushAccessor = (
    view: number,
    componentType: number,
    count: number,
    type: string,
    bounds?: { min: number[]; max: number[] },
  ): number => {
    const acc: Record<string, unknown> = { bufferView: view, componentType, count, type };
    if (bounds) {
      acc.min = bounds.min;
      acc.max = bounds.max;
    }
    accessors.push(acc);
    return accessors.length - 1;
  };
  const f32Bytes = (data: Float32Array): Uint8Array =>
    new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();

  const posAcc = pushAccessor(pushView(f32Bytes(positions), 34962), 5126, vertexCount, "VEC3", { min, max });
  const normAcc = pushAccessor(pushView(f32Bytes(normals), 34962), 5126, vertexCount, "VEC3");
  const uvAcc = pushAccessor(pushView(f32Bytes(uvs), 34962), 5126, vertexCount, "VEC2");

  const materials: Record<string, unknown>[] = [];
  const primitives: Record<string, unknown>[] = [];
  for (const group of groups) {
    const slice = payload.indices
      .slice(group.start, group.start + group.count)
      .filter((i) => i >= 0 && i < vertexCount);
    if (slice.length < 3) continue;
    const indexData = new Uint32Array(slice);
    const idxAcc = pushAccessor(
      pushView(new Uint8Array(indexData.buffer).slice(), 34963),
      5125,
      slice.length,
      "SCALAR",
    );
    const rgba = colorToRgba(group.color);
    const texIndex = textureFor(group.texture);
    const pbr: Record<string, unknown> = {
      baseColorFactor: rgba,
      metallicFactor: 0,
      roughnessFactor: 0.9,
    };
    if (texIndex !== null) pbr.baseColorTexture = { index: texIndex };
    const material: Record<string, unknown> = {
      name: typeof group.texture === "string" && group.texture ? group.texture : payload.name,
      pbrMetallicRoughness: pbr,
      doubleSided: true,
    };
    if (rgba[3] < 0.999) material.alphaMode = "BLEND";
    else if (texIndex !== null) {
      material.alphaMode = "MASK";
      material.alphaCutoff = 0.5;
    }
    materials.push(material);
    primitives.push({
      attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
      indices: idxAcc,
      material: materials.length - 1,
      mode: 4,
    });
  }
  if (primitives.length === 0) {
    throw new Error(`Payload model custom "${payload.name}" tidak punya segitiga valid`);
  }

  while (binLength % 4 !== 0) {
    binParts.push(new Uint8Array([0]));
    binLength += 1;
  }
  const gltf: Record<string, unknown> = {
    asset: { version: "2.0", generator: "GTA SA-MP Object Explorer (model custom)" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: payload.name }],
    meshes: [{ name: payload.name, primitives }],
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLength }],
  };
  if (images.length > 0) {
    gltf.images = images.map((img) => ({
      bufferView: pushView(img.bytes),
      mimeType: img.mime,
      name: img.name,
    }));
    // Image views were appended after the buffer length was measured;
    // recompute so buffers[0] covers the whole BIN chunk.
    while (binLength % 4 !== 0) {
      binParts.push(new Uint8Array([0]));
      binLength += 1;
    }
    (gltf.buffers as Record<string, unknown>[])[0].byteLength = binLength;
    gltf.samplers = [{ wrapS: 10497, wrapT: 10497, magFilter: 9729, minFilter: 9987 }];
    gltf.textures = images.map((_, i) => ({ source: i, sampler: 0 }));
  }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPadded = Math.ceil(jsonBytes.length / 4) * 4;
  const total = 12 + 8 + jsonPadded + 8 + binLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([0x67, 0x6c, 0x54, 0x46], 0); // glTF
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonPadded, true);
  out.set([0x4a, 0x53, 0x4f, 0x4e], 16); // JSON
  out.set(jsonBytes, 20);
  for (let i = 20 + jsonBytes.length; i < 20 + jsonPadded; i += 1) out[i] = 0x20;
  const binStart = 20 + jsonPadded;
  view.setUint32(binStart, binLength, true);
  out.set([0x42, 0x49, 0x4e, 0x00], binStart + 4); // BIN\0
  let offset = binStart + 8;
  for (const part of binParts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out.buffer;
}

// ------------------------------------------------------ collision editing

export type Vec3Tuple = [number, number, number];

export interface CollisionBounds {
  min: Vec3Tuple;
  max: Vec3Tuple;
  center: Vec3Tuple;
}

export function collisionBounds(vertices: Vec3Tuple[]): CollisionBounds | null {
  if (vertices.length === 0) return null;
  const min: Vec3Tuple = [Infinity, Infinity, Infinity];
  const max: Vec3Tuple = [-Infinity, -Infinity, -Infinity];
  for (const v of vertices) {
    for (let i = 0; i < 3; i += 1) {
      min[i] = Math.min(min[i], v[i]);
      max[i] = Math.max(max[i], v[i]);
    }
  }
  return {
    min,
    max,
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
  };
}

/** Drops orphan vertices and remaps face indices (for saving). */
export function compactCollision(
  vertices: Vec3Tuple[],
  faces: Vec3Tuple[],
): { vertices: Vec3Tuple[]; faces: Vec3Tuple[] } {
  const remap = new Map<number, number>();
  const outVertices: Vec3Tuple[] = [];
  const outFaces: Vec3Tuple[] = [];
  for (const face of faces) {
    if (face.some((i) => i < 0 || i >= vertices.length)) continue;
    const mapped = face.map((i) => {
      let next = remap.get(i);
      if (next === undefined) {
        next = outVertices.length;
        remap.set(i, next);
        outVertices.push([...vertices[i]] as Vec3Tuple);
      }
      return next;
    }) as Vec3Tuple;
    outFaces.push(mapped);
  }
  return { vertices: outVertices, faces: outFaces };
}

/**
 * Editable collision of one model: vertices/faces in model-local GTA
 * coordinates, one selected face, and a simple snapshot undo stack
 * (independent from the scene undo history — Ctrl+Z in the viewport
 * still belongs to the scene).
 */
export class CollisionEditState {
  name = "";
  source = "";
  vertices: Vec3Tuple[] = [];
  faces: Vec3Tuple[] = [];
  selectedFace: number | null = null;
  dirty = false;
  private undoStack: { vertices: Vec3Tuple[]; faces: Vec3Tuple[] }[] = [];

  load(data: CollisionData): void {
    this.name = data.name;
    this.source = data.source;
    this.vertices = data.vertices.map((v) => [...v] as Vec3Tuple);
    this.faces = data.faces
      .filter((f) => f.every((i) => i >= 0 && i < this.vertices.length))
      .map((f) => [...f] as Vec3Tuple);
    this.selectedFace = null;
    this.dirty = false;
    this.undoStack = [];
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  private snapshot(): void {
    this.undoStack.push({
      vertices: this.vertices.map((v) => [...v] as Vec3Tuple),
      faces: this.faces.map((f) => [...f] as Vec3Tuple),
    });
    if (this.undoStack.length > 50) this.undoStack.shift();
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.vertices = prev.vertices;
    this.faces = prev.faces;
    this.selectedFace = null;
    this.dirty = true;
    return true;
  }

  deleteSelectedFace(): boolean {
    if (this.selectedFace === null || this.selectedFace >= this.faces.length) return false;
    this.snapshot();
    this.faces.splice(this.selectedFace, 1);
    this.selectedFace = null;
    this.dirty = true;
    return true;
  }

  /** Horizontal quad (2 triangles) centred at (cx, cy) on plane z. */
  addFloorQuad(cx: number, cy: number, z: number, width: number, depth: number): void {
    this.snapshot();
    const base = this.vertices.length;
    const hw = Math.abs(width) / 2;
    const hd = Math.abs(depth) / 2;
    this.vertices.push(
      [cx - hw, cy - hd, z],
      [cx + hw, cy - hd, z],
      [cx + hw, cy + hd, z],
      [cx - hw, cy + hd, z],
    );
    // Winding gives an upward (+Z) normal for the first triangle.
    this.faces.push([base, base + 1, base + 2], [base, base + 2, base + 3]);
    this.selectedFace = this.faces.length - 2;
    this.dirty = true;
  }

  /**
   * Vertical quad (2 triangles). axis "x": wall runs along X at y=cy;
   * axis "y": wall runs along Y at x=cx. zBottom is the lower edge.
   */
  addWallQuad(
    cx: number,
    cy: number,
    zBottom: number,
    width: number,
    height: number,
    axis: "x" | "y",
  ): void {
    this.snapshot();
    const base = this.vertices.length;
    const hw = Math.abs(width) / 2;
    const top = zBottom + Math.abs(height);
    if (axis === "x") {
      this.vertices.push(
        [cx - hw, cy, zBottom],
        [cx + hw, cy, zBottom],
        [cx + hw, cy, top],
        [cx - hw, cy, top],
      );
    } else {
      this.vertices.push(
        [cx, cy - hw, zBottom],
        [cx, cy + hw, zBottom],
        [cx, cy + hw, top],
        [cx, cy - hw, top],
      );
    }
    this.faces.push([base, base + 1, base + 2], [base, base + 2, base + 3]);
    this.selectedFace = this.faces.length - 2;
    this.dirty = true;
  }

  markSaved(): void {
    this.dirty = false;
  }
}

// ------------------------------------------------------------------- panel

export interface CustomCameraInfo {
  camera: Vec3Tuple;
  target: Vec3Tuple;
  projection: "perspective" | "orthographic";
  orthoFrustumHeight: number | null;
  near: number;
  far: number;
}

export interface CustomModelsHost {
  viewportHost: HTMLElement;
  getItems(): SceneItem[];
  getSelectedItem(): SceneItem | null;
  selectItem(id: string): void;
  cameraInfo(): CustomCameraInfo | null;
  confirm(options: {
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
  }): Promise<boolean>;
  toast(text: string, tone?: "info" | "ok" | "error"): void;
  /** Folder (re)loaded: refresh visuals of matching negative-ID items. */
  onModelsLoaded(models: CustomModelInfo[]): void;
}

const PATHS_KEY = "object-explorer.custom-models-paths";

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function fmtInt(n: number): string {
  return n.toLocaleString("id-ID");
}

export class CustomModelsPanel {
  readonly element: HTMLElement;
  private host: CustomModelsHost;
  private folderInput: HTMLInputElement;
  private pawnInput: HTMLInputElement;
  private statusEl: HTMLElement;
  private diagnosticsEl: HTMLElement;
  private listEl: HTMLElement;
  private editorEl: HTMLElement;
  private loadButton: HTMLButtonElement;

  private folder = "";
  private models: CustomModelInfo[] = [];
  private selectedName: string | null = null;
  private glbCache = new Map<string, Promise<ArrayBuffer>>();
  private collision = new CollisionEditState();
  private collisionLoadedFor: string | null = null;
  private showCollision = true;
  private complexMode = false;
  private busy = false;
  private disposed = false;

  // Overlay renderer (lazy: no extra WebGL context until needed).
  private overlayRenderer: THREE.WebGLRenderer | null = null;
  private overlayScene = new THREE.Scene();
  private overlayGroup = new THREE.Group();
  private perspCamera = new THREE.PerspectiveCamera(50, 1, 0.05, 20000);
  private orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 40000);
  private collisionMesh: THREE.Mesh | null = null;
  private collisionWire: THREE.Mesh | null = null;
  private highlightMesh: THREE.Mesh | null = null;
  private raf = 0;
  private pointerDownAt: { x: number; y: number } | null = null;

  constructor(host: CustomModelsHost) {
    this.host = host;
    let savedFolder = "";
    let savedPawn = "";
    try {
      const raw = localStorage.getItem(PATHS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { folder?: string; pawn?: string };
        savedFolder = parsed.folder ?? "";
        savedPawn = parsed.pawn ?? "";
      }
    } catch {
      // best effort
    }
    this.folderInput = el("input", {
      class: "input input--compact",
      type: "text",
      value: savedFolder,
      placeholder: "Folder model, mis. D:\\server\\models",
      "aria-label": "Path folder model custom",
      autocomplete: "off",
      spellcheck: "false",
      "data-custom-folder": "true",
    }) as HTMLInputElement;
    this.pawnInput = el("input", {
      class: "input input--compact",
      type: "text",
      value: savedPawn,
      placeholder: "File Pawn AddSimpleModel (opsional)",
      "aria-label": "Path file Pawn (opsional)",
      autocomplete: "off",
      spellcheck: "false",
      "data-custom-pawn": "true",
    }) as HTMLInputElement;
    this.loadButton = el("button", {
      class: "btn btn--accent btn--compact",
      type: "button",
      text: "Muat Folder",
      "data-custom-load": "true",
      onclick: () => void this.loadFolder(),
    }) as HTMLButtonElement;
    this.statusEl = el("div", {
      class: "panel-hint",
      role: "status",
      "data-custom-status": "true",
      text: "Folder belum dimuat.",
    });
    this.diagnosticsEl = el("div", { "data-custom-diagnostics": "true" });
    this.listEl = el("div", {
      "data-custom-list": "true",
      style: "display:flex;flex-direction:column;gap:3px;max-height:150px;overflow-y:auto",
    });
    this.editorEl = el("div", { "data-custom-editor": "true" });

    const body = el(
      "div",
      { style: "display:flex;flex-direction:column;gap:6px;padding:8px 10px;overflow-y:auto;min-height:0" },
      el("p", {
        class: "panel-hint",
        style: "margin:0;line-height:1.45",
        text:
          "Alur: 1) isi folder berisi .dff/.txd (+ file Pawn AddSimpleModel bila ada), klik Muat Folder. " +
          "2) Objek scene ber-ID negatif yang cocok newid otomatis tampil model aslinya. " +
          "3) Klik model di daftar untuk editor collision: aktifkan Mode Complex Collision, klik segitiga di viewport untuk memilih, hapus / tambah lantai / dinding, lalu Simpan Collision (backend membuat backup). " +
          "Aset GTA asli & folder production ditolak backend; error ditampilkan apa adanya.",
      }),
      this.folderInput,
      this.pawnInput,
      el("div", { class: "studio-btn-row" }, this.loadButton),
      this.statusEl,
      this.diagnosticsEl,
      this.listEl,
      this.editorEl,
    );
    let collapsed = false;
    const toggle = el("button", {
      class: "btn btn--ghost btn--compact",
      type: "button",
      text: "▾",
      title: "Ciutkan / bentangkan panel Model Custom",
      "aria-label": "Ciutkan atau bentangkan panel Model Custom",
      onclick: () => {
        collapsed = !collapsed;
        body.hidden = collapsed;
        toggle.textContent = collapsed ? "▸" : "▾";
      },
    });
    this.element = el(
      "section",
      {
        "aria-label": "Model Custom",
        "data-custom-models-panel": "true",
        style:
          "border-top:1px solid var(--line-subtle, rgba(127,127,127,.35));display:flex;flex-direction:column;min-height:0;max-height:52%",
      },
      el(
        "div",
        { class: "studio-pane-head", style: "padding:8px 10px" },
        el("h2", { class: "panel-title", text: "Model Custom" }),
        el("span", { style: "flex:1" }),
        toggle,
      ),
      body,
    );
    this.element.addEventListener("keydown", (event) => {
      // Undo khusus edit collision hanya saat fokus di panel ini;
      // Ctrl+Z di viewport tetap undo scene.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        const target = event.target as HTMLElement;
        if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
        event.preventDefault();
        this.undoCollision();
      }
    });
    host.viewportHost.addEventListener("pointerdown", this.onPointerDown, true);
    host.viewportHost.addEventListener("pointerup", this.onPointerUp, true);
    this.renderEditor();
  }

  dispose(): void {
    this.disposed = true;
    this.host.viewportHost.removeEventListener("pointerdown", this.onPointerDown, true);
    this.host.viewportHost.removeEventListener("pointerup", this.onPointerUp, true);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.clearOverlayMeshes();
    if (this.overlayRenderer) {
      this.overlayRenderer.dispose();
      this.overlayRenderer.forceContextLoss();
      this.overlayRenderer.domElement.remove();
      this.overlayRenderer = null;
    }
  }

  info(): Record<string, unknown> {
    return {
      folder: this.folder,
      models: this.models.length,
      selected: this.selectedName,
      collisionFaces: this.collision.faces.length,
      collisionDirty: this.collision.dirty,
      complexMode: this.complexMode,
      showCollision: this.showCollision,
    };
  }

  private setStatus(text: string, isError = false): void {
    this.statusEl.textContent = text;
    this.statusEl.style.color = isError ? "var(--accent-ember, #ff6b6b)" : "";
  }

  private rememberPaths(): void {
    try {
      localStorage.setItem(
        PATHS_KEY,
        JSON.stringify({ folder: this.folderInput.value, pawn: this.pawnInput.value }),
      );
    } catch {
      // best effort
    }
  }

  // ------------------------------------------------------------ scan/list

  async loadFolder(): Promise<void> {
    const folder = this.folderInput.value.trim();
    if (!folder) {
      this.setStatus("Isi path folder model custom dulu.", true);
      return;
    }
    if (this.busy) return;
    if (this.collision.dirty && this.folder && folder !== this.folder) {
      const ok = await this.host.confirm({
        title: "Edit collision belum disimpan",
        message:
          `Collision "${this.collisionLoadedFor}" dari folder lama punya edit yang belum disimpan. ` +
          "Memuat folder lain akan membuang edit itu. Lanjut?",
        confirmLabel: "Buang edit & muat folder",
        danger: true,
      });
      if (!ok) return;
      this.collisionLoadedFor = null;
      this.collision.load({ name: "", source: "", vertices: [], faces: [] });
    }
    this.busy = true;
    this.loadButton.disabled = true;
    this.setStatus(`Memuat folder ${folder} …`);
    try {
      const result = await customModelsScan(folder, this.pawnInput.value);
      if (this.disposed) return;
      this.folder = result.folder || folder;
      this.models = result.models;
      this.glbCache.clear();
      this.rememberPaths();
      const withId = this.models.filter((m) => m.newId !== null).length;
      this.setStatus(
        `${this.models.length} model ditemukan (${withId} punya newid dari Pawn). ` +
          "Objek scene ber-ID negatif yang cocok kini dirender model aslinya.",
      );
      replace(
        this.diagnosticsEl,
        ...result.diagnostics.map((d) =>
          el("div", { class: "panel-hint", style: "color:var(--accent-ember,#ff6b6b)", text: d }),
        ),
      );
      this.renderList();
      this.host.onModelsLoaded(this.models);
      // Keep the editor on the same model when it still exists.
      if (this.selectedName && this.models.some((m) => m.name === this.selectedName)) {
        void this.selectModel(this.selectedName, false);
      } else {
        this.selectedName = null;
        this.collisionLoadedFor = null;
        this.renderEditor();
        this.refreshOverlay();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.setStatus(`Gagal memuat folder: ${message}`, true);
      this.host.toast(`Model Custom: ${message}`, "error");
    } finally {
      this.busy = false;
      this.loadButton.disabled = false;
    }
  }

  private renderList(): void {
    replace(
      this.listEl,
      ...this.models.map((model) => {
        const active = model.name === this.selectedName;
        const row = el(
          "button",
          {
            class: `model-row${active ? " model-row--active" : ""}`,
            type: "button",
            title: `${model.dffFile}${model.txdFile ? ` · ${model.txdFile}` : ""} — klik untuk editor collision`,
            "data-custom-model": model.name,
            style: "text-align:left;width:100%",
            onclick: () => void this.selectModel(model.name, true),
          },
          el("span", {
            class: "model-row-id",
            text: model.newId !== null ? `#${model.newId}` : "—",
          }),
          el(
            "span",
            { class: "model-row-main" },
            el("span", { class: "model-row-name", text: model.name }),
            el("span", {
              class: "model-row-sub",
              text:
                `${fmtInt(model.triangleCount)} tri · ${fmtInt(model.vertexCount)} vertex · ` +
                `collision: ${model.collisionSource || "?"} (${fmtInt(model.collisionFaces)} face)`,
            }),
          ),
        );
        return row;
      }),
    );
  }

  private selectedModel(): CustomModelInfo | null {
    return this.models.find((m) => m.name === this.selectedName) ?? null;
  }

  /** Scene item anchoring the collision overlay for the selected model. */
  private anchorItem(): SceneItem | null {
    const model = this.selectedModel();
    if (!model) return null;
    const matches = (item: SceneItem): boolean =>
      (model.newId !== null && item.modelId === model.newId) ||
      (item.modelId !== null &&
        item.modelId < 0 &&
        basename(item.entryName).toLowerCase() === basename(model.dffFile).toLowerCase());
    const selected = this.host.getSelectedItem();
    if (selected && matches(selected)) return selected;
    return this.host.getItems().find(matches) ?? null;
  }

  async selectModel(name: string, selectSceneItem: boolean): Promise<void> {
    if (
      this.collision.dirty &&
      this.collisionLoadedFor !== null &&
      this.collisionLoadedFor !== name
    ) {
      const ok = await this.host.confirm({
        title: "Edit collision belum disimpan",
        message:
          `Collision "${this.collisionLoadedFor}" punya edit yang belum disimpan. ` +
          "Pindah model akan membuang edit itu. Lanjut?",
        confirmLabel: "Buang edit & pindah",
        danger: true,
      });
      if (!ok) return;
    }
    this.selectedName = name;
    this.renderList();
    if (selectSceneItem) {
      const anchor = this.anchorItem();
      if (anchor && !anchor.locked) this.host.selectItem(anchor.instanceId);
    }
    await this.loadCollision();
  }

  // ------------------------------------------------------- GLB for Studio3D

  /**
   * loadGlb hook: returns a synthetic GLB when entryName belongs to a
   * negative-ID scene object matching a loaded custom model (by newid,
   * by unknown-<id>.dff placeholder name, or by DFF file name);
   * null lets the normal GTA asset pipeline handle it.
   */
  async glbForEntry(entryName: string): Promise<ArrayBuffer | null> {
    if (this.models.length === 0 || !this.folder) return null;
    const entryBase = basename(entryName).toLowerCase();
    let model: CustomModelInfo | null = null;
    const placeholder = /^unknown-(-?\d+)\.dff$/i.exec(entryBase);
    if (placeholder) {
      const id = Number(placeholder[1]);
      model = this.models.find((m) => m.newId === id) ?? null;
    }
    if (!model) {
      const item = this.host
        .getItems()
        .find(
          (i) =>
            basename(i.entryName).toLowerCase() === entryBase &&
            i.modelId !== null &&
            i.modelId < 0,
        );
      if (item) {
        model =
          this.models.find((m) => m.newId === item.modelId) ??
          this.models.find(
            (m) => basename(m.dffFile).toLowerCase() === entryBase,
          ) ??
          null;
      }
    }
    if (!model) return null;
    const key = `${this.folder}|${model.name}`;
    let pending = this.glbCache.get(key);
    if (!pending) {
      const folder = this.folder;
      const name = model.name;
      pending = customModelPayload(folder, name).then((payload) => buildCustomGlb(payload));
      // A failed payload must not poison the cache forever.
      pending.catch(() => {
        if (this.glbCache.get(key) === pending) this.glbCache.delete(key);
      });
      this.glbCache.set(key, pending);
    }
    return pending;
  }

  // -------------------------------------------------------- collision UI

  private numInput(
    label: string,
    value: number,
    dataAttr: string,
  ): { field: HTMLElement; input: HTMLInputElement } {
    const input = el("input", {
      class: "input input--compact studio-num",
      type: "number",
      step: "0.1",
      value: String(Math.round(value * 1000) / 1000),
      "aria-label": label,
      [dataAttr]: "true",
    }) as HTMLInputElement;
    return {
      field: el("label", { class: "studio-field" }, el("span", { text: label }), input),
      input,
    };
  }

  private renderEditor(): void {
    const model = this.selectedModel();
    if (!model) {
      replace(
        this.editorEl,
        el("p", {
          class: "panel-hint",
          style: "margin:4px 0 0",
          text: "Editor collision: klik satu model di daftar di atas.",
        }),
      );
      return;
    }
    const bounds = collisionBounds(this.collision.vertices);
    const center = bounds?.center ?? [0, 0, 0];
    const size: Vec3Tuple = bounds
      ? [
          Math.max(1, bounds.max[0] - bounds.min[0]),
          Math.max(1, bounds.max[1] - bounds.min[1]),
          Math.max(1, bounds.max[2] - bounds.min[2]),
        ]
      : [4, 4, 3];
    const floorZ = bounds ? bounds.min[2] : 0;

    const floorCx = this.numInput("Lantai X tengah", center[0], "data-col-floor-cx");
    const floorCy = this.numInput("Lantai Y tengah", center[1], "data-col-floor-cy");
    const floorZIn = this.numInput("Lantai Z", floorZ, "data-col-floor-z");
    const floorW = this.numInput("Lantai lebar X", size[0], "data-col-floor-w");
    const floorD = this.numInput("Lantai dalam Y", size[1], "data-col-floor-d");
    const wallCx = this.numInput("Dinding X tengah", center[0], "data-col-wall-cx");
    const wallCy = this.numInput("Dinding Y tengah", center[1], "data-col-wall-cy");
    const wallZ = this.numInput("Dinding Z bawah", floorZ, "data-col-wall-z");
    const wallW = this.numInput("Dinding lebar", size[0], "data-col-wall-w");
    const wallH = this.numInput("Dinding tinggi", size[2], "data-col-wall-h");
    const wallAxis = el(
      "select",
      {
        class: "select select--compact",
        "aria-label": "Arah dinding",
        "data-col-wall-axis": "true",
      },
      el("option", { value: "x", text: "Sepanjang X" }),
      el("option", { value: "y", text: "Sepanjang Y" }),
    ) as HTMLSelectElement;

    const readNum = (input: HTMLInputElement, label: string): number | null => {
      const value = Number(input.value);
      if (!Number.isFinite(value)) {
        this.setStatus(`Nilai ${label} tidak valid: "${input.value}"`, true);
        return null;
      }
      return value;
    };
    const readAll = (
      fields: [HTMLInputElement, string][],
    ): number[] | null => {
      const out: number[] = [];
      for (const [input, label] of fields) {
        const value = readNum(input, label);
        if (value === null) return null;
        out.push(value);
      }
      return out;
    };

    const selectedFace = this.collision.selectedFace;
    const faceInfo =
      selectedFace === null
        ? "Belum ada segitiga terpilih."
        : `Segitiga #${selectedFace} terpilih (vertex ${this.collision.faces[selectedFace]?.join(", ") ?? "?"}).`;
    const anchor = this.anchorItem();

    replace(
      this.editorEl,
      el("h3", {
        class: "inspector-title",
        style: "margin:8px 0 4px",
        text: `Editor Collision — ${model.name}${model.newId !== null ? ` (#${model.newId})` : ""}`,
      }),
      el("p", {
        class: "panel-hint",
        style: "margin:0 0 6px;line-height:1.45",
        text:
          `Sumber: ${this.collision.source || model.collisionSource || "?"} · ` +
          `${fmtInt(this.collision.vertices.length)} vertex · ${fmtInt(this.collision.faces.length)} face` +
          `${this.collision.dirty ? " · ● edit belum disimpan" : ""}. ` +
          (anchor
            ? `Overlay mengikuti objek "${anchor.instanceName}" di scene.`
            : "Model ini belum ada di scene; overlay digambar di origin (0,0,0).") +
          ` ${faceInfo}`,
      }),
      el(
        "div",
        { class: "studio-btn-row" },
        el("button", {
          class: `btn btn--compact${this.complexMode ? " btn--accent" : ""}`,
          type: "button",
          text: `Mode Complex Collision: ${this.complexMode ? "Aktif" : "Mati"}`,
          title:
            "Aktif: klik segitiga collision di viewport untuk memilihnya (klik tidak mengubah seleksi objek). Seret tetap memutar kamera.",
          "aria-pressed": String(this.complexMode),
          "data-col-complex": "true",
          onclick: () => {
            this.complexMode = !this.complexMode;
            if (this.complexMode) this.showCollision = true;
            this.renderEditor();
            this.refreshOverlay();
          },
        }),
        el(
          "label",
          { class: "studio-check" },
          el("input", {
            type: "checkbox",
            checked: this.showCollision,
            "data-col-show": "true",
            onchange: (event: Event) => {
              this.showCollision = (event.target as HTMLInputElement).checked;
              this.refreshOverlay();
            },
          }),
          "Tampilkan collision",
        ),
      ),
      el(
        "div",
        { class: "studio-btn-row", style: "margin-top:6px" },
        el("button", {
          class: "btn btn--danger btn--compact",
          type: "button",
          text: "Hapus Segitiga",
          disabled: selectedFace === null,
          "data-col-delete": "true",
          onclick: () => {
            if (this.collision.deleteSelectedFace()) {
              this.afterCollisionEdit("Segitiga collision dihapus (belum disimpan).");
            }
          },
        }),
        el("button", {
          class: "btn btn--compact",
          type: "button",
          text: "Undo Edit",
          title: "Undo edit collision terakhir (juga Ctrl+Z saat fokus di panel ini)",
          disabled: !this.collision.canUndo,
          "data-col-undo": "true",
          onclick: () => this.undoCollision(),
        }),
        el("button", {
          class: "btn btn--compact",
          type: "button",
          text: "Muat Ulang Collision",
          "data-col-reload": "true",
          onclick: () => void this.loadCollision(true),
        }),
      ),
      el("h4", { class: "inspector-title", style: "margin:10px 0 4px", text: "Tambah Bidang Lantai" }),
      el(
        "div",
        { class: "studio-grid-3" },
        floorCx.field,
        floorCy.field,
        floorZIn.field,
        floorW.field,
        floorD.field,
      ),
      el("button", {
        class: "btn btn--compact",
        type: "button",
        text: "Tambah Lantai",
        "data-col-add-floor": "true",
        onclick: () => {
          const values = readAll([
            [floorCx.input, "lantai X"],
            [floorCy.input, "lantai Y"],
            [floorZIn.input, "lantai Z"],
            [floorW.input, "lantai lebar"],
            [floorD.input, "lantai dalam"],
          ]);
          if (!values) return;
          if (values[3] <= 0 || values[4] <= 0) {
            this.setStatus("Lebar/dalam lantai harus > 0.", true);
            return;
          }
          this.collision.addFloorQuad(values[0], values[1], values[2], values[3], values[4]);
          this.afterCollisionEdit("Bidang lantai ditambah (2 segitiga, belum disimpan).");
        },
      }),
      el("h4", { class: "inspector-title", style: "margin:10px 0 4px", text: "Tambah Dinding" }),
      el(
        "div",
        { class: "studio-grid-3" },
        wallCx.field,
        wallCy.field,
        wallZ.field,
        wallW.field,
        wallH.field,
        el(
          "label",
          { class: "studio-field" },
          el("span", { text: "Arah" }),
          wallAxis,
        ),
      ),
      el("button", {
        class: "btn btn--compact",
        type: "button",
        text: "Tambah Dinding",
        "data-col-add-wall": "true",
        onclick: () => {
          const values = readAll([
            [wallCx.input, "dinding X"],
            [wallCy.input, "dinding Y"],
            [wallZ.input, "dinding Z bawah"],
            [wallW.input, "dinding lebar"],
            [wallH.input, "dinding tinggi"],
          ]);
          if (!values) return;
          if (values[3] <= 0 || values[4] <= 0) {
            this.setStatus("Lebar/tinggi dinding harus > 0.", true);
            return;
          }
          this.collision.addWallQuad(
            values[0],
            values[1],
            values[2],
            values[3],
            values[4],
            wallAxis.value === "y" ? "y" : "x",
          );
          this.afterCollisionEdit("Dinding ditambah (2 segitiga, belum disimpan).");
        },
      }),
      el(
        "div",
        { class: "studio-btn-row", style: "margin-top:10px" },
        el("button", {
          class: "btn btn--accent btn--compact",
          type: "button",
          text: "Simpan Collision",
          title: "Tulis collision ke folder model; backend membuat backup file lama",
          disabled: !this.collision.dirty || this.busy,
          "data-col-save": "true",
          onclick: () => void this.saveCollision(),
        }),
      ),
      el("p", {
        class: "panel-hint",
        style: "margin:6px 0 0;line-height:1.45",
        text:
          "Koordinat bidang dalam ruang lokal model (sumbu GTA, Z ke atas), sama seperti vertex collision dari backend. " +
          "Simpan menulis ulang collision model ini saja; file lama dibackup backend.",
      }),
    );
  }

  private afterCollisionEdit(message: string): void {
    this.setStatus(message);
    this.renderEditor();
    this.refreshOverlay();
  }

  private undoCollision(): void {
    if (this.collision.undo()) {
      this.afterCollisionEdit("Edit collision di-undo.");
    }
  }

  async loadCollision(force = false): Promise<void> {
    const model = this.selectedModel();
    if (!model || !this.folder) return;
    if (this.collisionLoadedFor === model.name && !force) {
      this.renderEditor();
      this.refreshOverlay();
      return;
    }
    if (force && this.collision.dirty) {
      const ok = await this.host.confirm({
        title: "Muat ulang collision",
        message: `Edit collision "${model.name}" yang belum disimpan akan dibuang. Lanjut?`,
        confirmLabel: "Buang edit & muat ulang",
        danger: true,
      });
      if (!ok) return;
    }
    this.setStatus(`Memuat collision ${model.name} …`);
    try {
      const data = await customCollisionLoad(this.folder, model.name);
      if (this.disposed || this.selectedName !== model.name) return;
      this.collision.load(data);
      this.collisionLoadedFor = model.name;
      this.setStatus(
        `Collision ${model.name} dimuat: ${fmtInt(this.collision.faces.length)} face dari ${data.source || "?"}.`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.collision.load({ name: model.name, source: "", vertices: [], faces: [] });
      this.collisionLoadedFor = model.name;
      this.setStatus(`Gagal memuat collision: ${message}`, true);
      this.host.toast(`Collision ${model.name}: ${message}`, "error");
    }
    this.renderEditor();
    this.refreshOverlay();
  }

  async saveCollision(): Promise<void> {
    const model = this.selectedModel();
    if (!model || !this.folder || this.busy) return;
    const compact = compactCollision(this.collision.vertices, this.collision.faces);
    const ok = await this.host.confirm({
      title: "Simpan collision",
      message:
        `Tulis collision "${model.name}" (${fmtInt(compact.faces.length)} face, ` +
        `${fmtInt(compact.vertices.length)} vertex) ke folder:\n${this.folder}\n\n` +
        "Backend membuat backup file collision lama sebelum menimpa " +
        "(path backup ditampilkan setelah simpan). Aset GTA asli/production ditolak backend.",
      confirmLabel: "Simpan Collision",
    });
    if (!ok) return;
    this.busy = true;
    this.renderEditor();
    try {
      const result = await customCollisionSave(
        this.folder,
        model.name,
        compact.vertices,
        compact.faces,
      );
      if (this.disposed) return;
      this.collision.markSaved();
      model.collisionFaces = result.faces || compact.faces.length;
      this.renderList();
      this.setStatus(
        `Collision tersimpan: ${result.savedPath || model.name} (${fmtInt(result.faces)} face).` +
          (result.backupPath ? ` Backup: ${result.backupPath}` : ""),
      );
      this.host.toast(`Collision ${model.name} tersimpan`, "ok");
      // Muat ulang dari disk supaya editor menampilkan persis isi file.
      this.collisionLoadedFor = null;
      await this.loadCollision();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.setStatus(`Gagal menyimpan collision: ${message}`, true);
      this.host.toast(`Simpan collision: ${message}`, "error");
      this.renderEditor();
    } finally {
      this.busy = false;
      if (!this.disposed) this.renderEditor();
    }
  }

  // --------------------------------------------------------- overlay 3D

  private ensureOverlay(): THREE.WebGLRenderer {
    if (this.overlayRenderer) return this.overlayRenderer;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.pointerEvents = "none";
    canvas.dataset.customCollisionOverlay = "true";
    this.host.viewportHost.appendChild(canvas);
    this.overlayScene.add(this.overlayGroup);
    this.overlayRenderer = renderer;
    return renderer;
  }

  private clearOverlayMeshes(): void {
    for (const mesh of [this.collisionMesh, this.collisionWire, this.highlightMesh]) {
      if (!mesh) continue;
      this.overlayGroup.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.collisionMesh = null;
    this.collisionWire = null;
    this.highlightMesh = null;
  }

  /** Rebuilds overlay geometry from the current edit state. */
  refreshOverlay(): void {
    const visible =
      this.showCollision &&
      this.selectedName !== null &&
      this.collisionLoadedFor === this.selectedName &&
      this.collision.faces.length > 0;
    if (!visible) {
      this.clearOverlayMeshes();
      if (this.overlayRenderer) this.overlayRenderer.domElement.style.display = "none";
      return;
    }
    this.ensureOverlay().domElement.style.display = "block";
    this.clearOverlayMeshes();
    const positions = new Float32Array(this.collision.vertices.length * 3);
    this.collision.vertices.forEach((v, i) => {
      const t = gtaToThreePosition(v);
      positions[i * 3] = t[0];
      positions[i * 3 + 1] = t[1];
      positions[i * 3 + 2] = t[2];
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(this.collision.faces.flat());
    geometry.computeBoundingSphere();
    this.collisionMesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color: 0x35e0d6,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.collisionMesh.renderOrder = 10;
    this.collisionWire = new THREE.Mesh(
      geometry.clone(),
      new THREE.MeshBasicMaterial({
        color: 0x35e0d6,
        wireframe: true,
        transparent: true,
        opacity: 0.55,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.collisionWire.renderOrder = 11;
    this.overlayGroup.add(this.collisionMesh, this.collisionWire);
    this.refreshHighlight(positions);
    this.startOverlayLoop();
  }

  private refreshHighlight(positions?: Float32Array): void {
    if (this.highlightMesh) {
      this.overlayGroup.remove(this.highlightMesh);
      this.highlightMesh.geometry.dispose();
      (this.highlightMesh.material as THREE.Material).dispose();
      this.highlightMesh = null;
    }
    const faceIndex = this.collision.selectedFace;
    if (faceIndex === null || !this.collision.faces[faceIndex]) return;
    const source =
      positions ??
      (this.collisionMesh?.geometry.getAttribute("position")?.array as Float32Array | undefined);
    if (!source) return;
    const face = this.collision.faces[faceIndex];
    const tri = new Float32Array(9);
    face.forEach((vertexIndex, i) => {
      tri[i * 3] = source[vertexIndex * 3];
      tri[i * 3 + 1] = source[vertexIndex * 3 + 1];
      tri[i * 3 + 2] = source[vertexIndex * 3 + 2];
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(tri, 3));
    this.highlightMesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color: 0xff8c1a,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.highlightMesh.renderOrder = 12;
    this.overlayGroup.add(this.highlightMesh);
  }

  private startOverlayLoop(): void {
    if (this.raf || this.disposed) return;
    const tick = (): void => {
      this.raf = 0;
      if (this.disposed || !this.collisionMesh || !this.overlayRenderer) return;
      this.drawOverlay();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private syncOverlayCamera(): THREE.Camera | null {
    const info = this.host.cameraInfo();
    const host = this.host.viewportHost;
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    const renderer = this.ensureOverlay();
    const size = renderer.getSize(new THREE.Vector2());
    if (Math.abs(size.x - width) > 1 || Math.abs(size.y - height) > 1) {
      renderer.setSize(width, height, false);
    }
    if (!info) return null;
    const camPos = gtaToThreePosition(info.camera);
    const target = gtaToThreePosition(info.target);
    if (info.projection === "orthographic") {
      const frustumHeight = info.orthoFrustumHeight ?? 40;
      const aspect = width / height;
      this.orthoCamera.left = (-frustumHeight * aspect) / 2;
      this.orthoCamera.right = (frustumHeight * aspect) / 2;
      this.orthoCamera.top = frustumHeight / 2;
      this.orthoCamera.bottom = -frustumHeight / 2;
      this.orthoCamera.near = 0.05;
      this.orthoCamera.far = Math.max(info.far, 1000);
      this.orthoCamera.position.set(camPos[0], camPos[1], camPos[2]);
      this.orthoCamera.lookAt(target[0], target[1], target[2]);
      this.orthoCamera.updateProjectionMatrix();
      return this.orthoCamera;
    }
    this.perspCamera.aspect = width / height;
    // Studio3D perspective FOV is fixed at 50 (constructor); cameraInfo
    // does not expose it, so the overlay mirrors that constant.
    this.perspCamera.fov = 50;
    this.perspCamera.near = 0.05;
    this.perspCamera.far = Math.max(info.far, 1000);
    this.perspCamera.position.set(camPos[0], camPos[1], camPos[2]);
    this.perspCamera.lookAt(target[0], target[1], target[2]);
    this.perspCamera.updateProjectionMatrix();
    return this.perspCamera;
  }

  private syncOverlayTransform(): void {
    const anchor = this.anchorItem();
    if (!anchor) {
      this.overlayGroup.position.set(0, 0, 0);
      this.overlayGroup.quaternion.identity();
      this.overlayGroup.scale.set(1, 1, 1);
      this.overlayGroup.visible = true;
      return;
    }
    const t = gtaTransformToThree(
      [anchor.x, anchor.y, anchor.z],
      [anchor.rx, anchor.ry, anchor.rz],
      [anchor.sx, anchor.sy, anchor.sz],
    );
    this.overlayGroup.position.set(t.position[0], t.position[1], t.position[2]);
    this.overlayGroup.quaternion.set(
      t.quaternion[0],
      t.quaternion[1],
      t.quaternion[2],
      t.quaternion[3],
    );
    this.overlayGroup.scale.set(t.scale[0], t.scale[1], t.scale[2]);
    // Hidden anchor hides its collision too; locked stays visible
    // (lock protects the scene item, not the collision file).
    this.overlayGroup.visible = anchor.visible;
  }

  private drawOverlay(): void {
    const camera = this.syncOverlayCamera();
    if (!camera || !this.overlayRenderer) return;
    this.syncOverlayTransform();
    this.overlayRenderer.render(this.overlayScene, camera);
  }

  // ------------------------------------------------------------- picking

  private onPointerDown = (event: PointerEvent): void => {
    if (!this.complexMode || event.button !== 0) return;
    this.pointerDownAt = { x: event.clientX, y: event.clientY };
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (!this.complexMode || event.button !== 0 || !this.pointerDownAt) return;
    const moved = Math.hypot(
      event.clientX - this.pointerDownAt.x,
      event.clientY - this.pointerDownAt.y,
    );
    this.pointerDownAt = null;
    if (moved > 4 || !this.collisionMesh || !this.overlayGroup.visible) return;
    const faceIndex = this.pickFace(event.clientX, event.clientY);
    if (faceIndex === null) return;
    // The click belongs to collision editing: keep it away from
    // viewport object picking/deselect in Studio3D.
    event.preventDefault();
    event.stopPropagation();
    this.collision.selectedFace = faceIndex;
    this.refreshHighlight();
    this.renderEditor();
    this.setStatus(`Segitiga collision #${faceIndex} terpilih.`);
  };

  private pickFace(clientX: number, clientY: number): number | null {
    if (!this.collisionMesh) return null;
    const camera = this.syncOverlayCamera();
    if (!camera) return null;
    this.syncOverlayTransform();
    const rect = this.host.viewportHost.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObject(this.collisionMesh, false);
    for (const hit of hits) {
      if (typeof hit.faceIndex === "number") return hit.faceIndex;
    }
    return null;
  }
}
