// COL2/COL3 body-layout research over real local GTA SA assets.
//
// Usage: node scripts/col-research.mjs
//
// Reads the `.col` entries recorded in the app SQLite index (gta3.img) and the
// legacy files in models/coll, then validates every field described by the
// community format documentation (GTAModding "Collision File"):
//   * header fields, sizes and offsets (offsets are relative to file offset +4)
//   * section tiling (spheres 20 B, boxes 28 B, vertices 6 B, faces 8 B)
//   * face groups (delimiter u32 + N*28 B placed right before the face array)
//   * vertex fixed-point decode (int16 / 128) against the header bounding box
//   * face index range (vertex count is derived from max index)
//   * COL3 shadow mesh
// Output: validation/col-research.json + console summary. Research only — the
// app's COL parser is NOT modified by this script.

import { execFileSync } from "node:child_process";
import { mkdirSync, openSync, readSync, closeSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, "../validation");
const DB_PATH =
  process.env.OBJECT_EXPLORER_DB ||
  resolve(homedir(), "AppData/Roaming/com.databyte.gtasamp.objectexplorer/objects.sqlite3");
const LEGACY_COLL = "D:\\GTA\\GTA SAMP ORI\\models\\coll";
// Guard (P7-6) before sqlite/readFileSync touches either path.
assertNoForbiddenPathsOrExit("col-research", {
  "env OBJECT_EXPLORER_DB": DB_PATH,
  "models/coll legacy": LEGACY_COLL,
});

function sqliteJson(sql) {
  const out = execFileSync("sqlite3", ["-cmd", ".timeout 8000", "-json", DB_PATH, sql], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const text = out.trim();
  return text ? JSON.parse(text) : [];
}

function readAt(path, offset, size) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(size);
    readSync(fd, buf, 0, size, offset);
    return buf;
  } finally {
    closeSync(fd);
  }
}

const u8 = (b, o) => b.readUInt8(o);
const u16 = (b, o) => b.readUInt16LE(o);
const u32 = (b, o) => b.readUInt32LE(o);
const i16 = (b, o) => b.readInt16LE(o);
const f32 = (b, o) => b.readFloatLE(o);

function vec3(b, o) {
  return [f32(b, o), f32(b, o + 4), f32(b, o + 8)];
}

/** Cuts a latin1-decoded field at the first NUL byte. */
function cstr(text) {
  const nul = String.fromCharCode(0);
  const i = text.indexOf(nul);
  return i < 0 ? text : text.slice(0, i);
}

/** Parses one COL2/COL3 entry (starting at a FourCC) and validates it. */
function analyseEntry(entry) {
  const magic = entry.subarray(0, 4).toString("latin1");
  const report = {
    magic,
    sizeField: u32(entry, 4),
    entryBytes: entry.length,
    name: "",
    modelId: 0,
    ok: true,
    problems: [],
  };
  const problem = (msg) => {
    report.ok = false;
    report.problems.push(msg);
  };

  if (magic === "COLL" || magic === "COL1") {
    report.name = cstr(entry.subarray(8, 30).toString("latin1"));
    report.legacy = true;
    return report;
  }
  if (magic !== "COL2" && magic !== "COL3") {
    problem(`unknown magic ${JSON.stringify(magic)}`);
    return report;
  }

  // Header (GTAModding "Collision File").
  report.name = cstr(entry.subarray(8, 30).toString("latin1"));
  report.modelId = u16(entry, 0x1e);
  const bboxMin = vec3(entry, 0x20);
  const bboxMax = vec3(entry, 0x2c);
  const radius = f32(entry, 0x44);
  report.bboxMin = bboxMin.map((v) => +v.toFixed(3));
  report.bboxMax = bboxMax.map((v) => +v.toFixed(3));
  report.radius = +radius.toFixed(3);

  report.numSpheres = u16(entry, 0x48);
  report.numBoxes = u16(entry, 0x4a);
  report.numFaces = u16(entry, 0x4c);
  report.numLinesOrCones = u8(entry, 0x4e);
  report.pad4e = u8(entry, 0x4f);
  report.flags = u32(entry, 0x50);
  const off = {
    spheres: u32(entry, 0x54),
    boxes: u32(entry, 0x58),
    lines: u32(entry, 0x5c),
    vertices: u32(entry, 0x60),
    faces: u32(entry, 0x64),
    planes: u32(entry, 0x68),
    shadowFaces: 0,
    shadowVertices: 0,
    shadowFaceArray: 0,
  };
  if (magic === "COL3") {
    report.numShadowFaces = u32(entry, 0x6c);
    off.shadowVertices = u32(entry, 0x70);
    off.shadowFaceArray = u32(entry, 0x74);
  }
  report.flagsDecoded = {
    cones: (report.flags & 1) !== 0,
    notEmpty: (report.flags & 2) !== 0,
    faceGroups: (report.flags & 8) !== 0,
    shadowMesh: (report.flags & 16) !== 0,
  };
  if (report.pad4e !== 0) problem(`padding byte at 0x4F is ${report.pad4e}, expected 0`);

  // Offsets are relative to (entry start + 4).
  const abs = (rel) => rel + 4;
  const end = entry.length;
  // COL2 header ends at 0x6C (6 section offsets); COL3 appends the 12-byte
  // shadow-mesh block → 0x78.
  const headerEnd = magic === "COL3" ? 0x78 : 0x6c;

  // --- spheres / boxes -----------------------------------------------------
  if (report.numSpheres > 0) {
    const start = abs(off.spheres);
    if (start < headerEnd || start + report.numSpheres * 20 > end) problem("sphere array out of bounds");
    else {
      for (let i = 0; i < report.numSpheres; i += 1) {
        const p = start + i * 20;
        const c = vec3(entry, p);
        const r = f32(entry, p + 12);
        if (![c[0], c[1], c[2], r].every(Number.isFinite) || r < 0) problem(`sphere ${i} invalid`);
        const surface = [u8(entry, p + 16), u8(entry, p + 17), u8(entry, p + 18), u8(entry, p + 19)];
        if (surface[1] > 1) problem(`sphere ${i} surface flag byte = ${surface[1]} (>1)`);
      }
    }
  }
  if (report.numBoxes > 0) {
    const start = abs(off.boxes);
    if (start < headerEnd || start + report.numBoxes * 28 > end) problem("box array out of bounds");
    else {
      for (let i = 0; i < report.numBoxes; i += 1) {
        const p = start + i * 28;
        const mn = vec3(entry, p);
        const mx = vec3(entry, p + 12);
        if (![...mn, ...mx].every(Number.isFinite)) problem(`box ${i} invalid`);
        for (let k = 0; k < 3; k += 1) if (mn[k] > mx[k] + 1e-4) problem(`box ${i} min>max on axis ${k}`);
      }
    }
  }

  // --- mesh ----------------------------------------------------------------
  const vertStart = abs(off.vertices);
  const faceStart = abs(off.faces);
  report.vertexOffsetAbs = vertStart;
  report.faceOffsetAbs = faceStart;
  report.vertexBytes = faceStart - vertStart;

  if (report.numFaces > 0) {
    if (vertStart < headerEnd || faceStart < vertStart || faceStart + report.numFaces * 8 > end) {
      problem("mesh arrays out of bounds");
    } else {
      // Face groups sit directly before the face array:
      //   [groupCount u32][TFaceGroup * groupCount]
      let groupCount = 0;
      let groupBytes = 0;
      if (report.flagsDecoded.faceGroups) {
        groupCount = u32(entry, faceStart - 4);
        report.faceGroupCount = groupCount;
        if (groupCount > 1000) problem(`face group count ${groupCount} > 1000`);
        groupBytes = 4 + groupCount * 28;
        if (faceStart - groupBytes < vertStart) problem("face groups overlap vertex array");
      } else {
        report.faceGroupCount = 0;
      }
      const payload = faceStart - vertStart - groupBytes;
      // 6 bytes per vertex. When the vertex count is odd the array is followed
      // by 2 padding bytes so the next section stays 4-byte aligned
      // (GTAModding: padding exists when (VertexCount*6) mod 4 != 0).
      const pad = payload % 6;
      if ((pad !== 0 && pad !== 2) || payload - pad <= 0) {
        problem(`vertex region ${payload} B is not 6*N (+2 pad)`);
      }
      const vertexCount = (payload - pad) / 6;
      report.vertexCount = vertexCount;
      report.vertexPad = pad;
      if (vertexCount > 32767) problem(`vertex count ${vertexCount} > 32767`);

      // Vertices: int16 fixed point / 128; must sit inside the header bbox.
      let outside = 0;
      for (let i = 0; i < vertexCount; i += 1) {
        const p = vertStart + i * 6;
        const v = [i16(entry, p) / 128, i16(entry, p + 2) / 128, i16(entry, p + 4) / 128];
        for (let k = 0; k < 3; k += 1) {
          if (v[k] < bboxMin[k] - 0.05 || v[k] > bboxMax[k] + 0.05) outside += 1;
        }
      }
      report.verticesOutsideBBoxAxisSamples = outside;

      // Face groups: 28 bytes — min/max box + startFace/endFace u16.
      let groupBadRange = 0;
      let groupMaxFaces = 0;
      if (groupCount > 0) {
        const gBase = faceStart - groupBytes;
        for (let g = 0; g < groupCount; g += 1) {
          const p = gBase + g * 28;
          const mn = vec3(entry, p);
          const mx = vec3(entry, p + 12);
          const startFace = u16(entry, p + 24);
          const endFace = u16(entry, p + 26);
          const boxOk = [...mn, ...mx].every(Number.isFinite);
          if (!boxOk) groupBadRange += 1;
          if (endFace < startFace || endFace >= report.numFaces || startFace >= report.numFaces) groupBadRange += 1;
          groupMaxFaces = Math.max(groupMaxFaces, endFace - startFace + 1);
        }
      }
      report.faceGroupMaxFaces = groupMaxFaces;
      report.faceGroupBadRange = groupBadRange;

      // Faces: 3x u16 vertex index + material u8 + light u8 (8 bytes).
      let maxIndex = 0;
      let badIndex = 0;
      const mats = new Set();
      for (let f = 0; f < report.numFaces; f += 1) {
        const p = faceStart + f * 8;
        const a = u16(entry, p);
        const b = u16(entry, p + 2);
        const c = u16(entry, p + 4);
        maxIndex = Math.max(maxIndex, a, b, c);
        if (a >= vertexCount || b >= vertexCount || c >= vertexCount) badIndex += 1;
        mats.add(u8(entry, p + 6));
      }
      report.maxFaceVertexIndex = maxIndex;
      report.derivedVertexCount = maxIndex + 1;
      report.vertexCountMatchesMaxIndex = maxIndex + 1 === vertexCount;
      report.trailingUnusedVertices = vertexCount - (maxIndex + 1);
      report.facesWithOutOfRangeIndex = badIndex;
      report.materialValues = [...mats].sort((x, y) => x - y);
      if (maxIndex + 1 > vertexCount) {
        problem(`max face index ${maxIndex} exceeds vertex region count ${vertexCount}`);
      }
      if (badIndex > 0) problem(`${badIndex} faces reference vertices out of range`);
      report.faceEndAbs = faceStart + report.numFaces * 8;
    }
  } else {
    report.vertexCount = 0;
  }

  // --- COL3 shadow mesh ----------------------------------------------------
  if (magic === "COL3" && report.numShadowFaces > 0) {
    const svStart = abs(off.shadowVertices);
    const sfStart = abs(off.shadowFaceArray);
    report.shadowVertexCount = (sfStart - svStart) / 6;
    report.shadowFaceBytes = report.numShadowFaces * 8;
    report.shadowEndAbs = sfStart + report.shadowFaceBytes;
    if (svStart < headerEnd || sfStart < svStart) problem("shadow mesh offsets invalid");
    if (report.shadowEndAbs !== end) {
      problem(`shadow mesh ends at ${report.shadowEndAbs}, entry length ${end}`);
    }
    for (let f = 0; f < report.numShadowFaces; f += 1) {
      const p = sfStart + f * 8;
      for (const k of [0, 2, 4]) {
        if (u16(entry, p + k) >= report.shadowVertexCount) problem("shadow face index out of range");
      }
    }
  }

  // --- tiling: the last section must end exactly at the entry end ----------
  const ends = [headerEnd];
  if (report.numSpheres > 0) ends.push(abs(off.spheres) + report.numSpheres * 20);
  if (report.numBoxes > 0) ends.push(abs(off.boxes) + report.numBoxes * 28);
  if (report.numFaces > 0 && report.faceEndAbs !== undefined) ends.push(report.faceEndAbs);
  if (magic === "COL3" && report.numShadowFaces > 0 && report.shadowEndAbs !== undefined) {
    ends.push(report.shadowEndAbs);
  }
  report.lastSectionEnd = Math.max(...ends);
  report.tilingExact = report.lastSectionEnd === end;
  if (!report.tilingExact) problem(`sections end at ${report.lastSectionEnd}, entry length ${end}`);

  return report;
}

function analyseFile(buf, label) {
  const entries = [];
  let pos = 0;
  while (pos + 8 <= buf.length) {
    const magic = buf.subarray(pos, pos + 4).toString("latin1");
    if (!/^COL[L1234]$/.test(magic)) break;
    const size = u32(buf, pos + 4);
    const total = 8 + size;
    if (total <= 8 || pos + total > buf.length) {
      entries.push({ magic, sizeField: size, ok: false, problems: ["entry exceeds file bounds"] });
      break;
    }
    entries.push(analyseEntry(buf.subarray(pos, pos + total)));
    pos += total;
  }
  return { label, fileBytes: buf.length, walkedBytes: pos, entries };
}

function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const rows = sqliteJson(
    "SELECT e.name AS name, e.size_bytes AS size, e.offset_bytes AS offset, s.path AS path " +
      "FROM img_entries e JOIN asset_sources s ON s.id = e.source_id " +
      "WHERE e.extension = 'col' ORDER BY e.name",
  );

  const files = [];
  for (const row of rows) {
    const buf = readAt(row.path, Number(row.offset), Number(row.size));
    files.push(analyseFile(buf, row.name));
  }
  for (const name of ["peds.col", "vehicles.col", "weapons.col"]) {
    try {
      files.push(analyseFile(readFileSync(`${LEGACY_COLL}\\${name}`), `models/coll/${name}`));
    } catch {
      // optional legacy files
    }
  }

  const all = files.flatMap((f) => f.entries);
  const byMagic = {};
  for (const e of all) byMagic[e.magic] = (byMagic[e.magic] ?? 0) + 1;
  const body = all.filter((e) => e.magic === "COL2" || e.magic === "COL3");
  const summary = {
    files: files.length,
    entries: all.length,
    byMagic,
    entriesWithMesh: body.filter((e) => e.numFaces > 0).length,
    tilingExact: body.filter((e) => e.tilingExact).length,
    vertexCountMatchesMaxIndex: body.filter((e) => e.vertexCountMatchesMaxIndex).length,
    entriesWithTrailingUnusedVertices: body.filter((e) => (e.trailingUnusedVertices ?? 0) > 0).length,
    maxTrailingUnusedVertices: Math.max(0, ...body.map((e) => e.trailingUnusedVertices ?? 0)),
    shadowMeshEntries: body.filter((e) => (e.numShadowFaces ?? 0) > 0).length,
    faceGroupEntries: body.filter((e) => (e.faceGroupCount ?? 0) > 0).length,
    totalMeshFaces: body.reduce((s, e) => s + (e.numFaces ?? 0), 0),
    totalMeshVertices: body.reduce((s, e) => s + (e.vertexCount ?? 0), 0),
    totalSpheres: body.reduce((s, e) => s + (e.numSpheres ?? 0), 0),
    totalBoxes: body.reduce((s, e) => s + (e.numBoxes ?? 0), 0),
    facesOutOfRangeTotal: body.reduce((s, e) => s + (e.facesWithOutOfRangeIndex ?? 0), 0),
    verticesOutsideBBoxSamples: body.reduce((s, e) => s + (e.verticesOutsideBBoxAxisSamples ?? 0), 0),
    faceGroupBadRangeTotal: body.reduce((s, e) => s + (e.faceGroupBadRange ?? 0), 0),
    failed: body
      .filter((e) => !e.ok)
      .slice(0, 20)
      .map((e) => ({ name: e.name, magic: e.magic, problems: e.problems })),
    failedCount: body.filter((e) => !e.ok).length,
    materialMin: Math.min(...body.flatMap((e) => e.materialValues ?? [0])),
    materialMax: Math.max(...body.flatMap((e) => e.materialValues ?? [0])),
    maxGroupFaces: Math.max(0, ...body.map((e) => e.faceGroupMaxFaces ?? 0)),
    vertexPadValues: [...new Set(body.map((e) => e.vertexPad).filter((v) => v !== undefined))],
    flagValues: [...new Set(body.map((e) => e.flags))].sort((a, b) => a - b),
  };

  writeFileSync(
    resolve(OUT_DIR, "col-research.json"),
    JSON.stringify({ generatedAt: new Date().toISOString(), summary, files }, null, 2),
  );
  console.log(JSON.stringify(summary, null, 2));
  console.log("detailed evidence: validation/col-research.json");
}

main();
