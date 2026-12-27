// Phase 6 (P6-7) — validasi korpus COLL v1 + pencarian COL4 (Windows).
//
// Membaca file langsung (tanpa CDP, tanpa database aplikasi, aset GTA
// read-only, tanpa unduhan):
//   1. Seluruh populasi COLL dari <gta-dir>/models/coll/*.col di-walk dengan
//      aturan yang sama persis seperti parser Rust (src-tauri/src/assets/
//      col.rs): header 0x48, body sekuensial count u32 (sphere 20 B radius-
//      dulu, unknown harus 0, box 28 B, vertex 12 B f32[3], face 16 B
//      indeks u32 + TSurface), tiling exact sampai akhir entry.
//   2. Pencarian COL4 (dan COLL tambahan) di seluruh arsip ter-discovery
//      P6-1: DATA\PATHS\CARREC.IMG, DATA\SCRIPT\SCRIPT.IMG,
//      MODELS\CUTSCENE.IMG, models\gta3.img, models\gta_int.img,
//      models\player.img — hanya entry .col yang dibaca payload-nya.
//
// Hasil: validation/coll-col4-validation.json + COLL_COL4_VALIDATION_REPORT.md
// Exit codes: 0 lulus (semua COLL tiling exact kecuali entry korup asli
//     peds.col yang terdokumentasi dan terklasifikasi known-corrupt,
//     walk mencapai akhir file lewat resync bila perlu, 6 arsip ter-scan,
//     COL4 = 0) · 1 validasi gagal (COLL malformed di luar pola korup
//     terdokumentasi, walk berhenti sebelum akhir file, arsip hilang/
//     tidak ter-scan, populasi COLL kosong, atau COL4 ditemukan —
//     laporan tetap ditulis) · 2 prasyarat tidak terpenuhi (argumen
//     salah, --gta-dir atau models/coll tidak ada; TIDAK ada laporan).
//
// Koreksi dari run korpus pertama Bent (27 Des 2026, 7/14): layout
// section COLL terbukti tiling exact pada entry yang tidak korup; byte
// surface[1] sphere ped BUKAN flag 0/1 (nilai 2..12 berpola per indeks
// sphere), dan peds.col asli memang berisi entry korup terdokumentasi
// (cop/playert/mwat count + indeks face; male01/fatmale02/b_wom1 header
// kehilangan satu byte sehingga walk desync). Lihat
// COLL_COL4_RESEARCH.md §6. Entry korup tetap dilaporkan malformed,
// tidak diperbaiki diam-diam dan tidak dihitung tiling ok.
//
// Usage: node scripts/validate-coll-col4.mjs [--gta-dir <path>]

import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PrereqError, REPO_ROOT, VALIDATION_DIR, parseFlags, runMain, writeJson } from "./lib-cdp.mjs";

const USAGE = `validate-coll-col4.mjs — validasi korpus COLL v1 + pencarian COL4 (P6-7)

Usage:
  node scripts/validate-coll-col4.mjs [flags]

Flags:
  --gta-dir <path>   Direktori instalasi GTA
                     (default D:\\GTA\\GTA SAMP ORI, env GTA_DIR)

Membaca models/coll/*.col (populasi COLL, tiling exact per entry) dan
mencari COL4 di 6 arsip IMG ter-discovery P6-1. Aset hanya dibaca;
database aplikasi tidak disentuh; tidak ada unduhan.
Hasil: validation/coll-col4-validation.json + COLL_COL4_VALIDATION_REPORT.md.
Exit 0 lulus · 1 validasi gagal (laporan tetap ditulis) · 2 prasyarat
tidak terpenuhi (tidak ada laporan).`;

let flags;
try {
  flags = parseFlags(
    process.argv.slice(2),
    { "gta-dir": { type: "string", default: "D:\\GTA\\GTA SAMP ORI", env: "GTA_DIR" } },
    USAGE,
  );
} catch (error) {
  if (error instanceof PrereqError) {
    console.error(`[validate-coll-col4] PRASYARAT TIDAK TERPENUHI (exit 2): ${error.message}`);
    process.exit(2);
  }
  throw error;
}

// Arsip ter-discovery P6-1, nama/path persis dari data discovery.
const ARCHIVES = [
  "DATA\\PATHS\\CARREC.IMG",
  "DATA\\SCRIPT\\SCRIPT.IMG",
  "MODELS\\CUTSCENE.IMG",
  "models\\gta3.img",
  "models\\gta_int.img",
  "models\\player.img",
];

const HEADER_COLL_END = 0x48;
const MAX_SPHERES = 50_000;
const MAX_BOXES = 50_000;
const MAX_VERTICES = 200_000;
const MAX_FACES = 400_000;
// Batas tunggal P7-1d: 64 MiB, sama persis dengan parser Rust
// (col::MAX_ENTRY_BYTES), indeks COL, dan pembaca payload entry.
const MAX_COL_ENTRY_BYTES = 64 * 1024 * 1024;
const BBOX_SLACK = 0.05;

const u16 = (b, o) => b.readUInt16LE(o);
const u32 = (b, o) => b.readUInt32LE(o);
const f32 = (b, o) => b.readFloatLE(o);
const vec3 = (b, o) => [f32(b, o), f32(b, o + 4), f32(b, o + 8)];

function cstr(buf) {
  const nul = buf.indexOf(0);
  return buf.subarray(0, nul === -1 ? buf.length : nul).toString("latin1");
}

/**
 * Walk satu entry COLL persis seperti parser Rust. Mengembalikan counts
 * (null bila belum terbaca) + tilingOk + problems; tidak pernah menebak.
 */
function checkCollEntry(entry) {
  const result = {
    spheres: null,
    boxes: null,
    vertices: null,
    faces: null,
    unknown: null,
    sphereSurfaceFlags: [],
    verticesOutsideBBox: 0,
    tilingOk: false,
    problems: [],
  };
  const problem = (msg) => result.problems.push(msg);
  if (entry.length < HEADER_COLL_END) {
    problem(`header COLL terpotong (${entry.length} byte, perlu ${HEADER_COLL_END})`);
    return result;
  }
  const radius = f32(entry, 0x20);
  const center = vec3(entry, 0x24);
  const bboxMin = vec3(entry, 0x30);
  const bboxMax = vec3(entry, 0x3c);
  if (
    !Number.isFinite(radius) ||
    radius < 0 ||
    ![...center, ...bboxMin, ...bboxMax].every(Number.isFinite)
  ) {
    problem("bounding COLL non-finite atau radius negatif");
    return result;
  }
  result.bboxMin = bboxMin;
  result.bboxMax = bboxMax;
  result.boundingSphere = [...center, radius];

  let cursor = HEADER_COLL_END;
  const readCount = (what) => {
    if (cursor + 4 > entry.length) {
      problem(`count ${what} COLL terpotong di offset ${cursor} (entry ${entry.length} byte)`);
      return null;
    }
    const count = u32(entry, cursor);
    cursor += 4;
    return count;
  };
  const take = (count, record, what) => {
    const start = cursor;
    const stop = start + count * record;
    if (stop > entry.length) {
      problem(`array ${what} COLL [${start}..${stop}) melewati akhir entry ${entry.length}; tiling gagal`);
      return null;
    }
    cursor = stop;
    return start;
  };

  // Spheres (radius dulu, beda dari COL2/COL3).
  const ns = readCount("sphere");
  if (ns === null) return result;
  result.spheres = ns;
  if (ns > MAX_SPHERES) problem(`jumlah sphere ${ns} melebihi batas ${MAX_SPHERES}`);
  const spheresStart = take(ns, 20, "sphere");
  if (spheresStart === null) { result.spheres = null; return result; }
  for (let i = 0; i < ns; i += 1) {
    const p = spheresStart + i * 20;
    const r = f32(entry, p);
    const c = vec3(entry, p + 4);
    if (!c.every(Number.isFinite) || !Number.isFinite(r) || r < 0) {
      problem(`sphere #${i} non-finite atau radius negatif`);
    }
    // Byte surface[1] sphere COLL bukan flag 0/1 (bukti korpus ped:
    // nilai 2..12 berpola per indeks sphere, tiling tetap exact).
    // Dicatat apa adanya sebagai bukti pola, bukan masalah.
    result.sphereSurfaceFlags.push(entry[p + 17]);
  }

  // Unknown: terdokumentasi 0, ukuran record tidak dikenal.
  const unknown = readCount("unknown");
  if (unknown === null) return result;
  result.unknown = unknown;
  if (unknown !== 0) {
    problem(`section unknown COLL berisi ${unknown} (terdokumentasi 0, ukuran record tidak dikenal; tidak ditebak)`);
    return result;
  }

  // Boxes.
  const nb = readCount("box");
  if (nb === null) return result;
  result.boxes = nb;
  if (nb > MAX_BOXES) problem(`jumlah box ${nb} melebihi batas ${MAX_BOXES}`);
  const boxesStart = take(nb, 28, "box");
  if (boxesStart === null) { result.boxes = null; return result; }
  for (let i = 0; i < nb; i += 1) {
    const p = boxesStart + i * 28;
    const min = vec3(entry, p);
    const max = vec3(entry, p + 12);
    if (![...min, ...max].every(Number.isFinite)) problem(`box #${i} non-finite`);
    for (let k = 0; k < 3; k += 1) {
      if (min[k] > max[k] + 1e-4) problem(`box #${i} min > max pada sumbu ${k}`);
    }
  }

  // Vertices f32[3].
  const nv = readCount("vertex");
  if (nv === null) return result;
  result.vertices = nv;
  if (nv > MAX_VERTICES) problem(`jumlah vertex ${nv} melebihi batas ${MAX_VERTICES}`);
  const verticesStart = take(nv, 12, "vertex");
  if (verticesStart === null) { result.vertices = null; return result; }
  for (let i = 0; i < nv; i += 1) {
    const v = vec3(entry, verticesStart + i * 12);
    if (!v.every(Number.isFinite)) problem(`vertex #${i} non-finite`);
    for (let k = 0; k < 3; k += 1) {
      if (v[k] < bboxMin[k] - BBOX_SLACK || v[k] > bboxMax[k] + BBOX_SLACK) {
        result.verticesOutsideBBox += 1;
      }
    }
  }

  // Faces: indeks u32 + TSurface.
  const nf = readCount("face");
  if (nf === null) return result;
  result.faces = nf;
  if (nf > MAX_FACES) problem(`jumlah face ${nf} melebihi batas ${MAX_FACES}`);
  const facesStart = take(nf, 16, "face");
  if (facesStart === null) { result.faces = null; return result; }
  for (let f = 0; f < nf; f += 1) {
    const p = facesStart + f * 16;
    for (let k = 0; k < 3; k += 1) {
      const idx = u32(entry, p + k * 4);
      if (idx >= nv) problem(`face #${f} mereferensikan vertex ${idx} di luar ${nv}`);
      else if (idx > 0xffff) problem(`face #${f} indeks vertex ${idx} melebihi u16 payload; tidak dipotong`);
    }
  }

  if (cursor !== entry.length) {
    problem(
      `tiling COLL tidak exact: walk berakhir di ${cursor}, entry ${entry.length} byte (${entry.length - cursor} byte sisa tidak terhitung)`,
    );
    return result;
  }
  result.tilingOk = result.problems.length === 0;
  return result;
}

const KNOWN_MAGICS = new Set(["COLL", "COL2", "COL3", "COL4"]);

/**
 * Awal entry yang masuk akal untuk resync walk setelah entry korup
 * membuat walk desync (peds.col asli: male01/fatmale02/b_wom1 kehilangan
 * satu byte header, walk mendarat satu byte melewati entry berikutnya).
 * Cermin plausible_entry_end di col.rs: magic dikenal, ukuran muat dan
 * menutupi header versi, nama printable tidak kosong, bounds header
 * finite, dan entry berakhir tepat di EOF/padding nol/magic berikutnya.
 */
function plausibleEntryEnd(buf, offset) {
  if (offset + 8 > buf.length) return null;
  const magic = buf.subarray(offset, offset + 4).toString("latin1");
  if (!KNOWN_MAGICS.has(magic)) return null;
  const size = u32(buf, offset + 4);
  if (size > MAX_COL_ENTRY_BYTES) return null;
  const total = 8 + size;
  const headerMin = magic === "COLL" ? HEADER_COLL_END : magic === "COL2" ? 0x6c : magic === "COL3" ? 0x78 : 0x20;
  if (total < headerMin || offset + total > buf.length) return null;
  const entry = buf.subarray(offset, offset + total);
  const rawName = entry.subarray(8, 30);
  const nul = rawName.indexOf(0);
  const nameBytes = rawName.subarray(0, nul === -1 ? rawName.length : nul);
  if (nameBytes.length === 0 || ![...nameBytes].every((b) => b >= 0x20 && b < 0x7f)) return null;
  // Bounds header sengaja tidak dicek: target resync bisa jadi entry
  // korup missing-byte itu sendiri (b_wom1) yang bounds-nya bergeser;
  // ia harus tetap ditemukan lalu dilaporkan malformed oleh parser.
  const end = offset + total;
  // Alignment akhir boleh meleset satu byte untuk entry korup
  // missing-byte (ukuran deklarasi menghitung byte yang hilang, entry
  // berikutnya mulai di end - 1); terima kedua alignment.
  const aligned = (at) =>
    at === buf.length ||
    buf.subarray(at).every((b) => b === 0) ||
    (at + 4 <= buf.length && KNOWN_MAGICS.has(buf.subarray(at, at + 4).toString("latin1")));
  if (aligned(end) || (end > offset && aligned(end - 1))) return end;
  return null;
}

function findResync(buf, failedOffset, minOffset) {
  const SEARCH_WINDOW = 1024 * 1024;
  const start = Math.max(minOffset, failedOffset - 8);
  const stop = Math.min(buf.length - 8, failedOffset + SEARCH_WINDOW);
  for (let candidate = start; candidate <= stop; candidate += 1) {
    if (candidate !== failedOffset && plausibleEntryEnd(buf, candidate) !== null) return candidate;
  }
  return null;
}

/**
 * Entry korup asli peds.col yang terdokumentasi (COLL_COL4_RESEARCH.md
 * §6): pola masalahnya harus cocok, bukan sekadar namanya, supaya
 * kegagalan parser baru tidak tertutup klasifikasi ini.
 */
const KNOWN_CORRUPT_PEDS = [
  { name: "cop", pattern: /array box COLL/, note: "box count 133 korup (0x85) + indeks face korup di file asli" },
  { name: "playert", pattern: /mereferensikan vertex/, note: "indeks face korup di file asli" },
  { name: "mwat", pattern: /mereferensikan vertex/, note: "indeks face + material korup di file asli" },
  // Entry missing-byte: nama terbaca bergeser dan bisa berimbuhan byte
  // sampah sesudah prefix terdokumentasi (korpus Bent 27 Des 2026:
  // 'fatmale02\x02xÿÿÿÿ\x80\x070' bounding non-finite), jadi cocokkan
  // prefix nama + sumber peds.col + pola masalah bounding. Entry sehat
  // tidak pernah kena: tilingOk dikembalikan "ok" sebelum klasifikasi ini.
  { name: "male01", namePrefix: true, pattern: /bounding COLL non-finite|section unknown COLL|tiling|melewati akhir entry/, note: "header kehilangan satu byte di file asli" },
  { name: "fatmale02", namePrefix: true, pattern: /bounding COLL non-finite|section unknown COLL|tiling|melewati akhir entry/, note: "header kehilangan satu byte di file asli" },
  { name: "b_wom1", namePrefix: true, pattern: /bounding COLL non-finite|section unknown COLL|tiling|melewati akhir entry/, note: "header kehilangan satu byte di file asli" },
];

function classifyCollEntry(row) {
  if (row.tilingOk) return { classification: "ok", classificationNote: "" };
  const known = KNOWN_CORRUPT_PEDS.find(
    (k) =>
      (k.namePrefix ? row.name.startsWith(k.name) : row.name === k.name) &&
      row.source.toLowerCase().endsWith("peds.col") &&
      row.problems.some((msg) => k.pattern.test(msg)),
  );
  if (known) return { classification: "known-corrupt", classificationNote: known.note };
  return { classification: "malformed", classificationNote: "" };
}

/** Walk buffer .col (urutan entry tanpa padding; nol di ekor = padding). */
function walkColBuffer(buf, sourceLabel) {
  const entries = [];
  const problems = [];
  const resyncEvents = [];
  let offset = 0;
  let prevEntryStart = 0;
  let paddingBytes = 0;
  while (offset + 8 <= buf.length) {
    const magic = buf.subarray(offset, offset + 4).toString("latin1");
    if (!KNOWN_MAGICS.has(magic)) {
      if (buf.subarray(offset).every((b) => b === 0)) {
        paddingBytes = buf.length - offset;
        break;
      }
      const resumed = findResync(buf, offset, prevEntryStart + 8);
      if (resumed === null) {
        problems.push(
          `${sourceLabel}: magic tidak dikenal ${JSON.stringify(magic)} di offset ${offset}; ` +
            `tidak ada entry masuk akal untuk resync, walk berhenti (${buf.length - offset} byte tidak ter-walk)`,
        );
        break;
      }
      resyncEvents.push({
        source: sourceLabel,
        desyncOffset: offset,
        unknownMagic: magic,
        resumedOffset: resumed,
        skippedBytes: resumed - offset,
      });
      offset = resumed;
      continue;
    }
    prevEntryStart = offset;
    const size = u32(buf, offset + 4);
    const total = 8 + size;
    if (offset + total > buf.length) {
      problems.push(
        `${sourceLabel}: entry ${magic} di offset ${offset} mendeklarasikan ${total} byte, melewati buffer ${buf.length}; walk berhenti`,
      );
      break;
    }
    const entry = buf.subarray(offset, offset + total);
    const row = {
      source: sourceLabel,
      offset,
      magic,
      name: entry.length >= 30 ? cstr(entry.subarray(8, 30)) : "",
      modelId: magic !== "COL4" && entry.length >= 0x20 ? u16(entry, 0x1e) : 0,
      entryBytes: total,
    };
    if (magic === "COLL") {
      Object.assign(row, checkCollEntry(entry));
      Object.assign(row, classifyCollEntry(row));
    }
    entries.push(row);
    offset += total;
  }
  if (offset < buf.length && paddingBytes === 0 && problems.length === 0) {
    const rest = buf.subarray(offset);
    if (rest.every((b) => b === 0)) paddingBytes = rest.length;
    else problems.push(`${sourceLabel}: ${rest.length} byte sisa di offset ${offset} bukan padding nol`);
  }
  return { entries, problems, resyncEvents, paddingBytes, walkedBytes: offset };
}

function readAt(fd, offset, size) {
  const buf = Buffer.alloc(size);
  const read = readSync(fd, buf, 0, size, offset);
  return read === size ? buf : buf.subarray(0, read);
}

/** Scan satu IMG (VER2): direktori dibaca, payload hanya entry .col. */
function scanArchive(gtaDir, relativePath) {
  const absPath = join(gtaDir, ...relativePath.split("\\"));
  const report = {
    archive: relativePath,
    path: absPath,
    exists: existsSync(absPath),
    scanned: false,
    imgEntries: 0,
    colEntries: 0,
    byMagic: {},
    col4: [],
    coll: [],
    resyncEvents: [],
    problems: [],
  };
  if (!report.exists) {
    report.problems.push(`arsip tidak ditemukan: ${absPath}`);
    return report;
  }
  const fd = openSync(absPath, "r");
  try {
    const fileBytes = statSync(absPath).size;
    report.fileBytes = fileBytes;
    const header = readAt(fd, 0, 8);
    if (header.length < 8 || header.subarray(0, 4).toString("latin1") !== "VER2") {
      report.problems.push(`magic IMG bukan VER2: ${absPath}`);
      return report;
    }
    const declared = u32(header, 4);
    if (declared > 1_000_000 || 8 + declared * 32 > fileBytes) {
      report.problems.push(`direktori IMG mendeklarasikan ${declared} entry, tidak muat di file ${fileBytes} byte`);
      return report;
    }
    const directory = readAt(fd, 8, declared * 32);
    report.imgEntries = declared;
    for (let i = 0; i < declared; i += 1) {
      const base = i * 32;
      const offsetSector = u32(directory, base);
      const sizeSector = u32(directory, base + 4);
      const name = cstr(directory.subarray(base + 8, base + 32));
      if (!name.toLowerCase().endsWith(".col")) continue;
      report.colEntries += 1;
      const offsetBytes = offsetSector * 2048;
      const sizeBytes = sizeSector * 2048;
      if (sizeBytes > MAX_COL_ENTRY_BYTES) {
        report.problems.push(`${name}: payload ${sizeBytes} byte melebihi batas ${MAX_COL_ENTRY_BYTES}; tidak dibaca`);
        continue;
      }
      if (offsetBytes + sizeBytes > fileBytes) {
        report.problems.push(`${name}: payload [${offsetBytes}..${offsetBytes + sizeBytes}) di luar file ${fileBytes} byte`);
        continue;
      }
      const payload = readAt(fd, offsetBytes, sizeBytes);
      const walk = walkColBuffer(payload, `${relativePath}:${name}`);
      report.problems.push(...walk.problems);
      report.resyncEvents.push(...walk.resyncEvents);
      for (const row of walk.entries) {
        report.byMagic[row.magic] = (report.byMagic[row.magic] ?? 0) + 1;
        if (row.magic === "COL4") {
          report.col4.push({ entry: name, model: row.name, offset: row.offset, entryBytes: row.entryBytes });
        }
        if (row.magic === "COLL") report.coll.push({ entry: name, ...row });
      }
    }
    report.scanned = true;
    return report;
  } finally {
    closeSync(fd);
  }
}

function mdTable(headers, rows) {
  if (rows.length === 0) return "_(kosong)_\n";
  const esc = (v) => String(v ?? "").replace(/\|/g, "\\|");
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`),
    "",
  ].join("\n");
}

function buildMarkdown(report) {
  const s = report.summary;
  const lines = [];
  lines.push("# COLL_COL4_VALIDATION_REPORT.md — Validasi korpus COLL v1 + pencarian COL4 (P6-7)");
  lines.push("");
  lines.push(
    `> Dijalankan ${report.generatedAt} terhadap \`${report.gtaDir}\` (file langsung, aset read-only, ` +
      `database aplikasi tidak disentuh). Hasil: **${report.passed ? "LULUS" : "GAGAL"}** (exit ${report.passed ? 0 : 1}).`,
  );
  lines.push("");
  lines.push("## Ringkasan");
  lines.push("");
  lines.push(
    mdTable(
      ["Metrik", "Nilai"],
      [
        ["File models/coll/*.col", s.collFiles],
        ["Entry COLL (models/coll)", s.collEntriesLegacy],
        ["Entry COLL (di dalam IMG)", s.collEntriesInImg],
        ["COLL tiling exact", `${s.collTilingOk} / ${s.collEntriesTotal}`],
        ["COLL known-corrupt (korup asli peds.col, terdokumentasi)", s.collKnownCorrupt],
        ["COLL malformed di luar pola korup terdokumentasi", s.collMalformed],
        ["Resync walk (desync entry korup)", s.resyncEvents],
        ["Total sphere / box / vertex / face (COLL)", `${s.totalSpheres} / ${s.totalBoxes} / ${s.totalVertices} / ${s.totalFaces}`],
        ["Vertex di luar bbox header (sampel sumbu)", s.verticesOutsideBBox],
        ["Arsip IMG ter-scan", `${s.archivesScanned} / ${s.archivesTotal}`],
        ["Entry COL4 ditemukan", s.col4Total],
      ],
    ),
  );
  lines.push("## Populasi COLL per entry");
  lines.push("");
  lines.push(
    mdTable(
      ["Sumber", "Model", "Model ID header", "Sphere", "Box", "Vertex", "Face", "Klasifikasi", "Alasan"],
      report.collEntries.map((e) => [
        e.source,
        e.name,
        e.modelId,
        e.spheres ?? "?",
        e.boxes ?? "?",
        e.vertices ?? "?",
        e.faces ?? "?",
        e.classification,
        [e.classificationNote, e.problems.join("; ")].filter(Boolean).join(" — "),
      ]),
    ),
  );
  lines.push("## Pencarian COL4 per arsip");
  lines.push("");
  lines.push(
    mdTable(
      ["Arsip", "Ada", "Ter-scan", "Entry IMG", "Entry .col", "COLL", "COL2", "COL3", "COL4"],
      report.archives.map((a) => [
        a.archive,
        a.exists ? "ya" : "TIDAK",
        a.scanned ? "ya" : "TIDAK",
        a.imgEntries,
        a.colEntries,
        a.byMagic.COLL ?? 0,
        a.byMagic.COL2 ?? 0,
        a.byMagic.COL3 ?? 0,
        a.byMagic.COL4 ?? 0,
      ]),
    ),
  );
  if (s.col4Total > 0) {
    lines.push("### Entry COL4 yang ditemukan (riset dibuka lagi dengan sampel nyata)");
    lines.push("");
    lines.push(
      mdTable(
        ["Arsip", "Entry .col", "Model", "Offset", "Ukuran entry"],
        report.archives.flatMap((a) => a.col4.map((c) => [a.archive, c.entry, c.model, c.offset, c.entryBytes])),
      ),
    );
  }
  if (report.resyncEvents.length > 0) {
    lines.push("## Resync walk (desync entry korup)");
    lines.push("");
    lines.push(
      mdTable(
        ["Sumber", "Desync di offset", "Magic tidak dikenal", "Lanjut di offset", "Byte dilewati"],
        report.resyncEvents.map((r) => [r.source, r.desyncOffset, r.unknownMagic, r.resumedOffset, r.skippedBytes]),
      ),
    );
  }
  const knownCorrupt = report.collEntries.filter((e) => e.classification === "known-corrupt");
  if (knownCorrupt.length > 0) {
    lines.push("## Entry known-corrupt (korup di file asli, bukan kegagalan parser)");
    lines.push("");
    lines.push(
      "Entry berikut korup di `peds.col` asli dan terdokumentasi (COLL_COL4_RESEARCH.md §6). " +
        "Parser melaporkannya malformed tanpa geometri dan tidak memperbaikinya diam-diam; " +
        "mereka tidak dihitung tiling ok.",
    );
    lines.push("");
    for (const e of knownCorrupt) lines.push(`- ${e.source} '${e.name}': ${e.classificationNote}`);
    lines.push("");
  }
  if (report.problems.length > 0) {
    lines.push("## Masalah");
    lines.push("");
    for (const p of report.problems) lines.push(`- ${p}`);
    lines.push("");
  }
  lines.push("## Arti hasil");
  lines.push("");
  lines.push(
    report.passed
      ? "Seluruh populasi COLL yang tidak korup lulus tiling exact dengan layout terkoreksi, entry korup " +
          "asli peds.col terklasifikasi known-corrupt dengan pola yang cocok, walk mencapai akhir file, " +
          "dan COL4 tidak ditemukan di 6 arsip ter-discovery: klaim dukungan COLL v1 terbukti korpus " +
          "untuk entry yang tidak korup, COL4 tetap unsupported (tidak ada sampel di instalasi ini)."
      : "Validasi belum lulus — lihat masalah di atas. Klaim dukungan COLL v1 belum terbukti dan/atau " +
          "pencarian COL4 belum lengkap; kirim laporan ini apa adanya untuk ditindaklanjuti.",
  );
  lines.push("");
  return lines.join("\n");
}

await runMain("validate-coll-col4", async () => {
  const gtaDir = flags["gta-dir"];
  if (!existsSync(gtaDir) || !statSync(gtaDir).isDirectory()) {
    throw new PrereqError(`--gta-dir tidak ditemukan / bukan direktori: ${gtaDir}`);
  }
  const collDir = join(gtaDir, "models", "coll");
  if (!existsSync(collDir) || !statSync(collDir).isDirectory()) {
    throw new PrereqError(`models/coll tidak ditemukan di instalasi: ${collDir}`);
  }

  const problems = [];
  const collFiles = readdirSync(collDir)
    .filter((name) => name.toLowerCase().endsWith(".col"))
    .sort((a, b) => a.localeCompare(b));
  const legacyEntries = [];
  const fileReports = [];
  const resyncEvents = [];
  for (const name of collFiles) {
    const buf = readFileSync(join(collDir, name));
    const walk = walkColBuffer(buf, `models/coll/${name}`);
    problems.push(...walk.problems);
    resyncEvents.push(...walk.resyncEvents);
    fileReports.push({
      file: `models/coll/${name}`,
      fileBytes: buf.length,
      walkedBytes: walk.walkedBytes,
      paddingBytes: walk.paddingBytes,
      entries: walk.entries.length,
      byMagic: walk.entries.reduce((acc, e) => ({ ...acc, [e.magic]: (acc[e.magic] ?? 0) + 1 }), {}),
    });
    legacyEntries.push(...walk.entries);
  }
  const legacyColl = legacyEntries.filter((e) => e.magic === "COLL");
  const legacyCol4 = legacyEntries.filter((e) => e.magic === "COL4");

  const archives = ARCHIVES.map((relativePath) => scanArchive(gtaDir, relativePath));
  for (const archive of archives) {
    problems.push(...archive.problems);
    resyncEvents.push(...archive.resyncEvents);
  }
  const imgColl = archives.flatMap((a) => a.coll);
  const collEntries = [...legacyColl, ...imgColl];
  const col4Total =
    legacyCol4.length + archives.reduce((sum, a) => sum + (a.byMagic.COL4 ?? 0), 0);

  for (const entry of collEntries) {
    // Known-corrupt entries are reported in their own section; only
    // malformed entries outside the documented corruption patterns fail
    // the validation.
    if (entry.classification === "malformed") {
      problems.push(`COLL ${entry.source} model '${entry.name}': ${entry.problems.join("; ")}`);
    }
  }
  if (collEntries.length === 0) {
    problems.push("populasi COLL kosong: tidak ada entry COLL yang bisa membuktikan layout");
  }
  const archivesScanned = archives.filter((a) => a.scanned).length;
  if (archivesScanned < archives.length) {
    problems.push(`pencarian COL4 belum lengkap: ${archivesScanned}/${archives.length} arsip ter-scan`);
  }
  if (col4Total > 0) {
    problems.push(`COL4 ditemukan ${col4Total} entry: status unsupported tetap, riset dibuka lagi dengan sampel nyata`);
  }

  const sum = (key) => collEntries.reduce((total, e) => total + (e[key] ?? 0), 0);
  const report = {
    generatedAt: new Date().toISOString(),
    gtaDir,
    passed: problems.length === 0,
    summary: {
      collFiles: collFiles.length,
      collEntriesLegacy: legacyColl.length,
      collEntriesInImg: imgColl.length,
      collEntriesTotal: collEntries.length,
      collTilingOk: collEntries.filter((e) => e.tilingOk).length,
      collKnownCorrupt: collEntries.filter((e) => e.classification === "known-corrupt").length,
      collMalformed: collEntries.filter((e) => e.classification === "malformed").length,
      resyncEvents: resyncEvents.length,
      totalSpheres: sum("spheres"),
      totalBoxes: sum("boxes"),
      totalVertices: sum("vertices"),
      totalFaces: sum("faces"),
      verticesOutsideBBox: sum("verticesOutsideBBox"),
      archivesScanned,
      archivesTotal: archives.length,
      col4Total,
    },
    collFiles: fileReports,
    collEntries,
    resyncEvents,
    archives,
    problems,
  };

  const jsonPath = writeJson(resolve(VALIDATION_DIR, "coll-col4-validation.json"), report);
  const mdPath = resolve(REPO_ROOT, "COLL_COL4_VALIDATION_REPORT.md");
  writeFileSync(mdPath, buildMarkdown(report));

  const s = report.summary;
  console.log(
    `COLL: ${s.collTilingOk}/${s.collEntriesTotal} tiling exact, ${s.collKnownCorrupt} known-corrupt, ` +
      `${s.collMalformed} malformed lain (legacy ${s.collEntriesLegacy}, di IMG ${s.collEntriesInImg}); ` +
      `sphere/box/vertex/face ${s.totalSpheres}/${s.totalBoxes}/${s.totalVertices}/${s.totalFaces}; ` +
      `resync ${s.resyncEvents}`,
  );
  console.log(`COL4: ${s.col4Total} entry; arsip ter-scan ${s.archivesScanned}/${s.archivesTotal}`);
  for (const p of problems) console.log(`  MASALAH: ${p}`);
  console.log(`Laporan: ${jsonPath}`);
  console.log(`Laporan: ${mdPath}`);
  console.log(report.passed ? "LULUS (exit 0)" : "GAGAL (exit 1)");
  return report.passed ? 0 : 1;
});
