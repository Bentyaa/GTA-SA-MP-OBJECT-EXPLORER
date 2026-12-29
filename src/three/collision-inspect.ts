// P11-4: pure collision inspection helpers (no Three.js), so the
// measurement/selection logic is headless-testable. All coordinates
// are GTA Z-up exactly as decoded from the COL file; nothing here
// invents geometry — every number derives from the payload.

import type { CollisionModelOut } from "../lib/types";

export type CollisionSelection =
  | { kind: "face"; index: number }
  | { kind: "sphere"; index: number }
  | { kind: "box"; index: number }
  | { kind: "faceGroup"; index: number };

export interface CollisionMeasurement {
  /** Header bbox size (x, y, z) GTA; null when header not verified. */
  headerSize: [number, number, number] | null;
  headerDiagonal: number | null;
  boundingSphereRadius: number | null;
  /** Mesh vertex bounds size; null when no mesh. */
  meshSize: [number, number, number] | null;
  meshDiagonal: number | null;
  meshCenter: [number, number, number] | null;
  spheres: number;
  boxes: number;
  faces: number;
  faceGroups: number;
  shadowFaces: number;
  degenerateFaces: number;
  /** Faces not covered by any face group (spatial diagnostic). */
  uncoveredFaces: number;
  overlappingGroupFaces: number;
}

const sub = (a: readonly number[], b: readonly number[]): [number, number, number] => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const len = (v: readonly number[]): number =>
  Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);

export function measureCollision(model: CollisionModelOut): CollisionMeasurement {
  const headerVerified = model.magic === "COL2" || model.magic === "COL3" || model.magic === "COLL";
  const headerSize = headerVerified ? sub(model.bboxMax, model.bboxMin) : null;

  let meshSize: [number, number, number] | null = null;
  let meshCenter: [number, number, number] | null = null;
  let degenerateFaces = 0;
  const mesh = model.mesh;
  if (mesh && mesh.positions.length >= 3) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 2 < mesh.positions.length; i += 3) {
      for (let k = 0; k < 3; k += 1) {
        min[k] = Math.min(min[k], mesh.positions[i + k]);
        max[k] = Math.max(max[k], mesh.positions[i + k]);
      }
    }
    meshSize = sub(max, min);
    meshCenter = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    for (let f = 0; f + 2 < mesh.indices.length; f += 3) {
      const [a, b, c] = [mesh.indices[f], mesh.indices[f + 1], mesh.indices[f + 2]];
      if (a === b || b === c || a === c) degenerateFaces += 1;
    }
  }

  const faces = mesh ? Math.floor(mesh.indices.length / 3) : 0;
  let uncoveredFaces = 0;
  let overlappingGroupFaces = 0;
  if (model.faceGroups.length > 0 && faces > 0) {
    const covered = new Array<boolean>(faces).fill(false);
    for (const g of model.faceGroups) {
      for (let f = g.startFace; f <= g.endFace && f < faces; f += 1) {
        if (f < 0) continue;
        if (covered[f]) overlappingGroupFaces += 1;
        covered[f] = true;
      }
    }
    uncoveredFaces = covered.filter((c) => !c).length;
  }

  return {
    headerSize,
    headerDiagonal: headerSize ? len(headerSize) : null,
    boundingSphereRadius: headerVerified ? model.boundingSphere[3] : null,
    meshSize,
    meshDiagonal: meshSize ? len(meshSize) : null,
    meshCenter,
    spheres: model.spheres.length,
    boxes: model.boxes.length,
    faces,
    faceGroups: model.faceGroups.length,
    shadowFaces: model.shadow ? Math.floor(model.shadow.indices.length / 3) : 0,
    degenerateFaces,
    uncoveredFaces,
    overlappingGroupFaces,
  };
}

export interface CollisionElementInfo {
  selection: CollisionSelection;
  title: string;
  rows: Array<[string, string]>;
}

const fmt = (v: number): string => (Math.round(v * 1000) / 1000).toString();
const vec = (v: readonly number[]): string => `(${v.map(fmt).join(", ")})`;
const surfaceRows = (s: readonly number[]): Array<[string, string]> => [
  ["Surface material", String(s[0] ?? 0)],
  ["Surface flag/brightness/light", `${s[1] ?? 0} / ${s[2] ?? 0} / ${s[3] ?? 0}`],
];

/** Human-readable inspector rows for one selected element, or null. */
export function describeCollisionElement(
  model: CollisionModelOut,
  selection: CollisionSelection,
): CollisionElementInfo | null {
  if (selection.kind === "face") {
    const mesh = model.mesh;
    const f = selection.index;
    if (!mesh || f < 0 || f * 3 + 2 >= mesh.indices.length) return null;
    const idx = [mesh.indices[f * 3], mesh.indices[f * 3 + 1], mesh.indices[f * 3 + 2]];
    const pts = idx.map((vi) => [
      mesh.positions[vi * 3],
      mesh.positions[vi * 3 + 1],
      mesh.positions[vi * 3 + 2],
    ]);
    if (pts.some((p) => p.some((v) => v === undefined))) return null;
    const e1 = sub(pts[1], pts[0]);
    const e2 = sub(pts[2], pts[0]);
    const cross = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const area = len(cross) / 2;
    const group = model.faceGroups.findIndex((g) => f >= g.startFace && f <= g.endFace);
    return {
      selection,
      title: `Face collision #${f}`,
      rows: [
        ["Vertex indeks", idx.join(", ")],
        ["Vertex GTA", pts.map(vec).join(" ")],
        ["Material byte", String(mesh.faceMaterials[f] ?? 0)],
        ["Light byte", String(mesh.faceLights[f] ?? 0)],
        ["Luas", `${fmt(area)} m²`],
        ["Panjang sisi", [len(e1), len(sub(pts[2], pts[1])), len(e2)].map(fmt).join(" / ")],
        ["Face group", group >= 0 ? `#${group}` : "tidak tercakup"],
        ["Degenerat", idx[0] === idx[1] || idx[1] === idx[2] || idx[0] === idx[2] ? "ya" : "tidak"],
      ],
    };
  }
  if (selection.kind === "sphere") {
    const s = model.spheres[selection.index];
    if (!s) return null;
    return {
      selection,
      title: `Sphere collision #${selection.index}`,
      rows: [
        ["Pusat GTA", vec(s.center)],
        ["Radius", fmt(s.radius)],
        ["Diameter", fmt(s.radius * 2)],
        ...surfaceRows(s.surface),
      ],
    };
  }
  if (selection.kind === "box") {
    const b = model.boxes[selection.index];
    if (!b) return null;
    const size = sub(b.max, b.min);
    return {
      selection,
      title: `Box collision #${selection.index}`,
      rows: [
        ["Min GTA", vec(b.min)],
        ["Max GTA", vec(b.max)],
        ["Ukuran", vec(size)],
        ["Diagonal", fmt(len(size))],
        ...surfaceRows(b.surface),
      ],
    };
  }
  const g = model.faceGroups[selection.index];
  if (!g) return null;
  return {
    selection,
    title: `Face group #${selection.index}`,
    rows: [
      ["Min GTA", vec(g.min)],
      ["Max GTA", vec(g.max)],
      ["Ukuran", vec(sub(g.max, g.min))],
      ["Rentang face", `${g.startFace}–${g.endFace} (${g.endFace - g.startFace + 1} face)`],
    ],
  };
}
