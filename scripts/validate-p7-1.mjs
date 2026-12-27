// Phase 7 P7-1 — Windows validation of index correctness (CDP, real app).
//
// One command proves, on Bent's real installation, the three things the
// P7-1a/1b/1c/1d fixture tests cannot:
//   (1) COL link pair (body-valid, header-only) + malformed against the
//       Phase 6 baseline of 10,662 header-counted links, after
//       backfill_col_index + relink_col_relations, with the delta
//       decomposed and explained (index population must sum exactly,
//       stored resolved must equal body-valid after relink).
//   (2) The six cross-archive name conflicts (barrier.txd, changeme.txd,
//       kbmiscfrn1.txd, lawest1.txd, coach.dff, coach.txd) read from the
//       resolver-winner archive: winner/losers + reason from
//       resolver_report, SHA-256 of every copy read directly (read-only)
//       from the archive files at the resolver's offset/size, the app's
//       own decode path (decode_txd_entry / decode_dff_entry /
//       texture_browser) fingerprinted against winner vs loser TXD
//       texture tables, coach.dff model_details archive provenance, and
//       ensure_glb producing a winner-keyed <entry>.<hash>.glb cache file
//       (legacy cache counts recorded, nothing deleted).
//   (3) A partial rescan/batch subset does not clear stale coverage of
//       other categories: rescan the smallest already-scanned archive
//       plus re-import only one IDE category's files in one
//       img_scan_batch; every other category holding definitions must
//       still be stale afterwards (batch result, discovery report and
//       resolver evidence cross-checked).
//
// Side effects, stated plainly — this works on the running app's real
// database and there is no read-only way to prove (3): staleness only
// changes when a real scan/import runs. Mutations, in order:
//   backfill + relink (COL index/relations recomputed), coach.dff GLB
//   cache conversion (cache directory only), one archive rescan + one
//   category's IDE re-import (same files, same content), then a restore
//   batch re-importing only the IDE sources that were already imported
//   completed in the initial snapshot, so stale flags return as close
//   to the pre-run state as the rules allow without importing opt-in
//   samp/unreferenced files that were never imported. The initial
//   snapshot is whatever the database holds when the run starts: after
//   the first Windows run (fcad307) Bent's DB already contains the
//   opt-in definitions that run's restore imported (16,161 definitions,
//   not the earlier 14,706), and this script neither hides that nor
//   claims to restore the older count. "unknown" can never
//   be selected by a batch flag, so if it holds definitions it honestly
//   stays stale after the restore — that is reported, not hidden, and
//   no data is lost: relations are recomputed from the same files.
//   Scan/import run rows are added and the IDE discovery snapshot is
//   refreshed from gta.dat. Scenes are never touched, GTA
//   assets are only read, nothing is downloaded or deleted, and any
//   path under SERVER_SAMP_CEF is refused before anything runs.
//   --skip-restore leaves the post-subset stale state in place instead
//   (still honest, clearable later by a full batch in the app).
//
// Exit codes: 0 all three proofs passed · 1 validation ran and found
// problems (JSON + Markdown report written) · 2 prerequisite missing
// (CDP unreachable, empty index/definitions, no scanned archive, subset
// proof impossible, forbidden path, bad arguments; NO report written).

import { createHash } from "node:crypto";
import { closeSync, openSync, readSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  REPO_ROOT,
  VALIDATION_DIR,
  PrereqError,
  connectCdp,
  parseFlags,
  runMain,
  writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPath } from "./lib-guard.mjs";

const DEFAULT_GTA_ROOT = "D:\\GTA\\GTA SAMP ORI";
const BASELINE = 10662;
const CONFLICT_NAMES = [
  "barrier.txd",
  "changeme.txd",
  "kbmiscfrn1.txd",
  "lawest1.txd",
  "coach.dff",
  "coach.txd",
];
const CATEGORIES = ["map", "core", "gameplay", "samp", "unreferenced", "unknown"];

const USAGE = `validate-p7-1.mjs — validasi Windows P7-1 korektnes indeks (CDP)

Usage:
  node scripts/validate-p7-1.mjs [flags]

Flags:
  --gta-root <path>  Root instalasi GTA (default ${DEFAULT_GTA_ROOT});
                     gta.dat diambil dari <root>\\data\\gta.dat.
  --skip-restore     Lewati batch pemulihan sesudah bukti subset;
                     keadaan stale sesudah batch subset dibiarkan apa
                     adanya (jujur, bisa dibersihkan batch penuh di
                     aplikasi). Default: dipulihkan sebisa mungkin.
${CDP_USAGE}

Satu perintah membuktikan di instalasi asli:
  (1) pasangan link COL (body-valid, header-saja) + malformed terhadap
      baseline Phase 6 10.662 sesudah backfill + relink, selisih
      diuraikan; populasi indeks harus berjumlah persis dan resolved
      tersimpan harus sama dengan body-valid;
  (2) enam nama bentrok barrier.txd, changeme.txd, kbmiscfrn1.txd,
      lawest1.txd, coach.dff, coach.txd membaca arsip winner resolver
      (SHA-256 tiap salinan dibaca langsung read-only dari file arsip,
      fingerprint tekstur jalur decode aplikasi dibandingkan winner vs
      loser, provenance coach + cache GLB berkunci winner);
  (3) rescan satu arsip terkecil yang sudah ter-scan + re-impor IDE
      satu kategori saja (batch subset) tidak membersihkan stale
      kategori lain yang memegang definisi.

Efek samping (dinyatakan apa adanya): script bekerja pada database
aplikasi yang berjalan — bukti (3) tidak bisa read-only karena stale
hanya berubah saat scan/impor nyata berjalan. Urutan mutasi: backfill
+ relink COL, konversi cache GLB coach.dff (hanya direktori cache),
rescan 1 arsip + re-impor IDE 1 kategori (file sama, isi sama), lalu
batch pemulihan me-re-impor hanya source IDE yang pada snapshot awal
sudah terimpor completed, agar stale kembali sedekat mungkin ke
keadaan awal tanpa mengimpor file opt-in samp/unreferenced yang belum
pernah terimpor. Snapshot awal adalah isi database saat run dimulai:
sesudah run Windows pertama (fcad307) database Bent sudah memuat
definisi opt-in yang terimpor pemulihan run itu (16.161 definisi,
bukan 14.706 sebelumnya), dan script ini tidak menyembunyikan itu
maupun mengklaim memulihkan hitungan lama. Kategori unknown tidak
bisa dipilih flag
batch mana pun, jadi bila ia memegang definisi ia tetap stale sesudah
pemulihan — dilaporkan apa adanya, tidak ada data hilang (relasi
dihitung ulang dari file yang sama). Baris run scan/impor bertambah
dan snapshot discovery IDE disegarkan dari gta.dat.
Scene tidak disentuh, aset GTA hanya dibaca, tidak ada unduhan atau
penghapusan, path D:\\SERVER_SAMP_CEF ditolak sebelum apa pun jalan.

Hasil: validation/p7-1-validation.json +
PHASE_7_P7_1_VALIDATION_REPORT.md. Exit 0 lulus, 1 gagal (laporan
tetap ditulis), 2 prasyarat tidak terpenuhi (tidak ada laporan).`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    "gta-root": { type: "string", default: DEFAULT_GTA_ROOT, env: "GTA_ROOT" },
    "skip-restore": { type: "boolean", default: false },
  },
  USAGE,
);

// Shared canonical guard (P7-6): exact segment, junction/symlink-aware,
// exit 2. Applied to --gta-root, the derived gta.dat, and every
// discovery/archive path before it is read or sent to the app.
function guardPath(label, path) {
  assertNoForbiddenPath(label, path);
}

const normPath = (p) => String(p).replace(/\\/g, "/").toLowerCase();
const baseName = (p) => normPath(p).split("/").filter(Boolean).at(-1) ?? "";
const countsText = (map) => {
  const entries = Object.entries(map ?? {}).sort((a, b) => b[1] - a[1]);
  return entries.length ? entries.map(([k, v]) => `${k} ${v}`).join(" · ") : "-";
};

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

/** Read exactly size bytes at offset from a file, read-only. */
function readSlice(path, offset, size) {
  guardPath("arsip", path);
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(size);
    const read = readSync(fd, buf, 0, size, offset);
    return buf.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/**
 * Minimal TXD texture-table fingerprint, mirroring the Rust parser
 * (assets/txd.rs): root chunk 0x16, TextureNative 0x15 children, raster
 * struct 0x01 >= 92 bytes: platform u32, flags u32, name[32], mask[32],
 * rasterFormat u32, d3dFormat u32, width u16, height u16, depth u8,
 * levels u8, rasterType u8, compression u8, dataSize u32.
 * Returns null when the payload does not parse sanely — the caller then
 * reports the fingerprint as unavailable instead of guessing.
 */
function txdFingerprint(buf) {
  const chunkAt = (off, end) => {
    if (off + 12 > end || off + 12 > buf.length) return null;
    const kind = buf.readUInt32LE(off);
    const size = buf.readUInt32LE(off + 4);
    const dataStart = off + 12;
    const dataEnd = dataStart + size;
    if (dataEnd > end || dataEnd > buf.length) return null;
    return { kind, size, dataStart, dataEnd };
  };
  const children = (parent) => {
    const out = [];
    let off = parent.dataStart;
    while (off + 12 <= parent.dataEnd) {
      const c = chunkAt(off, parent.dataEnd);
      if (!c) return null;
      out.push(c);
      off = c.dataEnd;
    }
    return out;
  };
  const name32 = (off) => {
    const raw = buf.subarray(off, off + 32);
    const nul = raw.indexOf(0);
    const text = raw.subarray(0, nul === -1 ? 32 : nul).toString("latin1");
    return /^[\x20-\x7e]*$/.test(text) ? text : null;
  };
  const root = chunkAt(0, buf.length);
  if (!root || root.kind !== 0x16) return null;
  const kids = children(root);
  if (!kids) return null;
  const items = [];
  for (const kid of kids.filter((k) => k.kind === 0x15)) {
    const sub = children(kid);
    if (!sub) return null;
    for (const s of sub) {
      if (s.kind !== 0x01 || s.size < 92) continue;
      const d = s.dataStart;
      const name = name32(d + 8);
      const maskName = name32(d + 40);
      const width = buf.readUInt16LE(d + 80);
      const height = buf.readUInt16LE(d + 82);
      if (name === null || maskName === null || width === 0 || height === 0) return null;
      items.push({
        name,
        maskName,
        width,
        height,
        depth: buf[d + 84],
        levels: buf[d + 85],
        d3dFormat: `0x${buf.readUInt32LE(d + 76).toString(16).toUpperCase()}`,
        dataSize: buf.readUInt32LE(d + 88),
      });
    }
  }
  return items.length ? items : null;
}

const fingerprintText = (items) =>
  items
    ? items
        .map((i) => `${i.name}|${i.maskName}|${i.width}x${i.height}|d${i.depth}|l${i.levels}|${i.d3dFormat}|${i.dataSize}`)
        .join(";")
    : null;

async function snapshot(cdp, label) {
  const [col, resolver, coverage, discoveryReport] = [
    await cdp.invoke("col_link_report"),
    await cdp.invoke("resolver_report"),
    await cdp.invoke("ide_coverage"),
    await cdp.invoke("img_discovery_report", { includeSamp: true, includeUnreferenced: true }),
  ];
  const stale = (discoveryReport.staleCategories ?? [])
    .filter((c) => c.stale)
    .map((c) => c.category)
    .sort();
  const snap = { label, col, resolver, coverage, discoveryReport, staleCategories: stale };
  console.log(
    `[${label}] definisi ${coverage.definitions}, link COL (body-valid, header-saja) = ` +
      `(${col.colLinkBodyValid}, ${col.colLinkHeaderOnly}) + malformed ${col.colLinkMalformed}, ` +
      `indeks ${col.indexModels} model, bentrok entry ${resolver.entryConflictTotal}, ` +
      `stale: ${stale.length ? stale.join(", ") : "tidak ada"}`,
  );
  return snap;
}

function colPair(col) {
  return {
    bodyValid: col.colLinkBodyValid,
    headerOnly: col.colLinkHeaderOnly,
    malformed: col.colLinkMalformed,
    baseline: col.phase6BaselineColLink ?? BASELINE,
    bodyValidDelta: col.colLinkBodyValid - (col.phase6BaselineColLink ?? BASELINE),
    pairDelta: col.colLinkBodyValid + col.colLinkHeaderOnly - (col.phase6BaselineColLink ?? BASELINE),
  };
}

async function proveCol(cdp, before, problems) {
  const backfill = await cdp.invoke("backfill_col_index");
  console.log(
    `backfill: ${backfill.modelsIndexed} model dari ${backfill.colEntriesIndexed}/${backfill.colEntriesChecked} entry .col ` +
      `(body-valid ${backfill.bodyValidModels}, header-saja ${backfill.headerOnlyModels}, malformed ${backfill.malformedModels}), ` +
      `gagal ${backfill.colEntriesFailed}, ${backfill.durationMs} ms`,
  );
  for (const e of backfill.errors ?? []) console.log(`  error backfill: ${e}`);
  if (backfill.colEntriesFailed > 0) {
    problems.push(`backfill: ${backfill.colEntriesFailed} entry .col gagal (lihat errors di JSON)`);
  }
  const relink = await cdp.invoke("relink_col_relations");
  console.log(
    `relink: link COL body-valid ${relink.colResolvedBefore} -> ${relink.colResolvedAfter}/${relink.definitions} ` +
      `(header-saja ${relink.colLinkHeaderOnly}, malformed ${relink.colLinkMalformed}, baseline ${relink.phase6BaselineColLink ?? BASELINE})`,
  );
  const after = await snapshot(cdp, "sesudah backfill+relink");
  const col = after.col;
  const pair = colPair(col);
  const populationSum =
    col.indexBodyValidModels + col.indexHeaderOnlyModels + col.indexMalformedModels;
  if (populationSum !== col.indexModels) {
    problems.push(
      `populasi indeks COL tidak berjumlah persis: body-valid ${col.indexBodyValidModels} + ` +
        `header-saja ${col.indexHeaderOnlyModels} + malformed ${col.indexMalformedModels} = ` +
        `${populationSum} != indexModels ${col.indexModels}`,
    );
  }
  if (col.colResolved !== pair.bodyValid) {
    problems.push(
      `resolved tersimpan ${col.colResolved} != body-valid live ${pair.bodyValid} sesudah relink ` +
        "(resolved hanya boleh menghitung body-valid)",
    );
  }
  if (pair.baseline !== BASELINE) {
    problems.push(`baseline backend ${pair.baseline} != baseline Phase 6 ${BASELINE}`);
  }
  if (pair.bodyValid === 0 && pair.headerOnly === 0) {
    problems.push("link COL body-valid+header-saja tetap 0 padahal ada definisi IDE");
  }
  const explanation =
    `Baseline Phase 6 ${pair.baseline} menghitung link dari header saja. Sekarang pasangan ` +
    `(body-valid, header-saja) = (${pair.bodyValid}, ${pair.headerOnly}) + malformed ${pair.malformed}: ` +
    `selisih pasangan ${pair.pairDelta >= 0 ? "+" : ""}${pair.pairDelta} adalah perubahan jumlah link ` +
    `yang headernya terbaca; selisih body-valid ${pair.bodyValidDelta >= 0 ? "+" : ""}${pair.bodyValidDelta} ` +
    `= selisih pasangan dikurangi ${pair.headerOnly} link header-saja yang body-nya belum/tidak ` +
    `tervalidasi (termasuk unsupported COL4 ${col.unsupportedIndexedModels} model terindeks). ` +
    `${pair.malformed} link menunjuk model malformed (header/body korup, termasuk COLL known-corrupt ` +
    `bila ter-link) dan tidak lagi dihitung resolved.`;
  return { backfill, relink, after, pair, populationSum, explanation };
}

async function proveConflicts(cdp, snap, problems) {
  const byName = new Map(
    (snap.resolver.entryConflicts ?? []).map((d) => [d.name.toLowerCase(), d]),
  );
  const results = [];
  for (const name of CONFLICT_NAMES) {
    const decision = byName.get(name);
    if (!decision) {
      problems.push(
        `bentrok nama tidak ditemukan di resolver: ${name} (arsip belum ter-scan atau data berubah)`,
      );
      results.push({ name, found: false });
      continue;
    }
    const copies = [];
    for (const [role, cand] of [
      ["winner", decision.chosen],
      ...decision.losers.map((l) => ["loser", l]),
    ]) {
      let sha = null;
      let readError = null;
      let fingerprint = null;
      try {
        const buf = readSlice(cand.archivePath, cand.offsetBytes, cand.sizeBytes);
        if (buf.length !== cand.sizeBytes) {
          readError = `terbaca ${buf.length} dari ${cand.sizeBytes} byte`;
        } else {
          sha = sha256(buf);
          if (name.endsWith(".txd")) fingerprint = txdFingerprint(buf);
        }
      } catch (e) {
        readError = String(e?.message ?? e);
      }
      copies.push({
        role,
        archivePath: cand.archivePath,
        archiveLabel: cand.archiveLabel,
        offsetBytes: cand.offsetBytes,
        sizeBytes: cand.sizeBytes,
        sha256: sha,
        readError,
        fingerprint,
      });
      if (readError) problems.push(`${name} salinan ${role} (${cand.archiveLabel}): ${readError}`);
    }
    const winner = copies[0];
    const losers = copies.slice(1);
    const identicalToWinner = losers.map((l) => l.sha256 !== null && l.sha256 === winner.sha256);

    // The app's own read path for this entry name.
    let appRead = null;
    try {
      if (name.endsWith(".txd")) {
        const decode = await cdp.invoke("decode_txd_entry", { entryName: name });
        const browser = await cdp.invoke("texture_browser", {
          txdEntry: name,
          query: "",
          limit: 500,
          offset: 0,
        });
        appRead = { decode, textureBrowserTotal: browser.total };
        if (browser.total !== decode.textures) {
          problems.push(
            `${name}: texture_browser total ${browser.total} != decode_txd_entry textures ${decode.textures}`,
          );
        }
        // Fingerprint verdict: app decode items vs winner/loser tables.
        const appItems = (decode.items ?? []).map((i) => ({
          name: i.name,
          maskName: i.maskName,
          width: i.width,
          height: i.height,
          depth: i.depth,
          levels: i.levels,
          d3dFormat: i.d3dFormat,
          dataSize: i.dataSize,
        }));
        const appText = fingerprintText(appItems);
        const winnerText = fingerprintText(winner.fingerprint);
        const loserTexts = losers.map((l) => fingerprintText(l.fingerprint));
        let verdict;
        if (!winnerText || loserTexts.some((t) => t === null)) {
          verdict = "fingerprint tidak tersedia untuk semua salinan; asal byte dibuktikan hash + provenance saja";
        } else if (loserTexts.every((t) => t === winnerText)) {
          verdict = "tabel tekstur winner dan loser identik; asal byte tidak terbedakan dari isi, provenance winner yang berlaku";
        } else if (appText === winnerText) {
          verdict = "decode aplikasi cocok persis tabel tekstur winner dan berbeda dari loser";
        } else if (loserTexts.includes(appText)) {
          verdict = "decode aplikasi cocok tabel tekstur LOSER";
          problems.push(`${name}: jalur baca aplikasi membaca salinan loser, bukan winner`);
        } else {
          verdict = "decode aplikasi tidak cocok tabel winner maupun loser";
          problems.push(`${name}: fingerprint decode aplikasi tidak cocok winner maupun loser`);
        }
        appRead.fingerprintVerdict = verdict;
      } else {
        appRead = { decode: await cdp.invoke("decode_dff_entry", { entryName: name }) };
      }
    } catch (e) {
      problems.push(`${name}: jalur baca aplikasi gagal: ${e?.message ?? e}`);
      appRead = { error: String(e?.message ?? e) };
    }
    console.log(
      `${name}: winner ${winner.archiveLabel} (${winner.sizeBytes} byte, sha256 ${winner.sha256?.slice(0, 12) ?? "-"}…), ` +
        `${losers.length} loser (${losers.map((l) => l.archiveLabel).join(", ")}), ` +
        `identik isi dengan winner: ${identicalToWinner.map(String).join(", ") || "-"}` +
        (appRead?.fingerprintVerdict ? `; ${appRead.fingerprintVerdict}` : ""),
    );
    results.push({
      name,
      found: true,
      decidingFactor: decision.decidingFactor,
      reason: decision.reason,
      copies,
      identicalToWinner,
      appRead,
    });
  }

  // coach.dff provenance + winner-keyed GLB cache.
  const coachDff = results.find((r) => r.name === "coach.dff");
  const coachTxd = results.find((r) => r.name === "coach.txd");
  const cacheBefore = await cdp.invoke("glb_cache_info");
  const detailsBefore = await cdp.invoke("model_details", { entryName: "coach.dff" });
  let ensure = null;
  let detailsAfter = null;
  try {
    ensure = await cdp.invoke("ensure_glb", { entryName: "coach.dff" });
    detailsAfter = await cdp.invoke("model_details", { entryName: "coach.dff" });
  } catch (e) {
    problems.push(`ensure_glb coach.dff gagal: ${e?.message ?? e}`);
  }
  const cacheAfter = await cdp.invoke("glb_cache_info");
  const winnerPath = (r) => r?.copies?.[0]?.archivePath ?? null;
  if (coachDff?.found && normPath(detailsBefore.dffArchive ?? "") !== normPath(winnerPath(coachDff))) {
    problems.push(
      `coach.dff model_details dffArchive ${detailsBefore.dffArchive} != winner resolver ${winnerPath(coachDff)}`,
    );
  }
  if (
    coachTxd?.found &&
    (detailsBefore.txdName ?? "").toLowerCase() === "coach" &&
    normPath(detailsBefore.txdArchive ?? "") !== normPath(winnerPath(coachTxd))
  ) {
    problems.push(
      `coach.txd model_details txdArchive ${detailsBefore.txdArchive} != winner resolver ${winnerPath(coachTxd)}`,
    );
  }
  const glbBase = baseName(ensure?.glbPath ?? detailsAfter?.glbPath ?? "");
  const glbKeyed = /^coach\.dff\.[0-9a-f]{32}\.glb$/.test(glbBase);
  if (ensure && !glbKeyed) {
    problems.push(
      `cache GLB coach bukan nama berkunci winner coach.dff.<32 hex>.glb: ${ensure.glbPath}`,
    );
  }
  console.log(
    `coach.dff: dffArchive ${detailsBefore.dffArchiveLabel ?? detailsBefore.dffArchive}, ` +
      `txd ${detailsBefore.txdName} di ${detailsBefore.txdArchiveLabel ?? detailsBefore.txdArchive} ` +
      `(tier ${detailsBefore.txdResolution}), GLB ${glbBase || "-"} ` +
      `(berkunci winner: ${glbKeyed}), cache legacy ${cacheBefore.legacyEntries} entri/` +
      `${cacheBefore.legacyBytes} byte -> ${cacheAfter.legacyEntries}/${cacheAfter.legacyBytes}`,
  );
  return {
    results,
    coach: { detailsBefore, ensure, detailsAfter, glbBase, glbKeyed, cacheBefore, cacheAfter },
  };
}

async function proveSubset(cdp, plan, problems) {
  const { archive, subsetCategory, subsetIdePaths, otherCategories } = plan;
  const batch = await cdp.invoke("img_scan_batch", {
    imgPaths: [archive.path],
    idePaths: subsetIdePaths,
    includeSamp: false,
    includeUnreferenced: false,
  });
  const scan = batch.scans?.[0];
  console.log(
    `batch subset: rescan ${archive.relativePath} ok=${scan?.ok}, re-impor ${subsetIdePaths.length} IDE ` +
      `kategori ${subsetCategory} (${batch.ideImports.filter((i) => i.ok).length} ok), ` +
      `stoppedBeforeIde=${batch.stoppedBeforeIde}`,
  );
  if (!scan?.ok || batch.stoppedBeforeIde) {
    problems.push(
      `batch subset: rescan ${archive.path} tidak completed (${scan?.error ?? "stoppedBeforeIde"}); ` +
        "bukti stale tidak berlaku",
    );
  }
  for (const imp of batch.ideImports ?? []) {
    if (!imp.ok) problems.push(`batch subset: impor IDE gagal ${imp.path}: ${imp.error}`);
  }
  const after = await snapshot(cdp, "sesudah batch subset");
  const staleAfter = new Set(after.staleCategories);
  const batchStale = new Set(
    (batch.staleCategories ?? []).filter((c) => c.stale).map((c) => c.category),
  );
  const resolverStale = new Set(after.resolver.evidence.staleCategories ?? []);
  for (const cat of otherCategories) {
    if (!staleAfter.has(cat)) {
      problems.push(
        `batch subset membersihkan stale kategori ${cat} padahal IDE-nya tidak diimpor ulang`,
      );
    }
    if (!batchStale.has(cat) || !resolverStale.has(cat)) {
      problems.push(
        `stale kategori ${cat} tidak konsisten antar laporan (batch=${batchStale.has(cat)}, ` +
          `discovery=${staleAfter.has(cat)}, resolver=${resolverStale.has(cat)})`,
      );
    }
  }
  console.log(
    `stale sesudah batch subset: ${after.staleCategories.join(", ") || "tidak ada"} ` +
      `(kategori subset ${subsetCategory}: ${staleAfter.has(subsetCategory) ? "tetap stale" : "bersih"}; ` +
      `yang wajib tetap stale: ${otherCategories.join(", ")})`,
  );
  return { batch, after };
}

async function restore(cdp, plan, before, afterSubset, problems) {
  const batch = await cdp.invoke("img_scan_batch", {
    imgPaths: [],
    idePaths: plan.restoreIdePaths,
    includeSamp: plan.restoreCategories.includes("samp"),
    includeUnreferenced: plan.restoreCategories.includes("unreferenced"),
  });
  const failed = (batch.ideImports ?? []).filter((i) => !i.ok);
  console.log(
    `batch pemulihan: re-impor ${plan.restoreIdePaths.length} IDE yang sebelumnya terimpor completed, ` +
      `${batch.ideImports.length - failed.length} ok, ${failed.length} gagal`,
  );
  for (const f of failed) problems.push(`pemulihan: impor IDE gagal ${f.path}: ${f.error}`);
  const after = await snapshot(cdp, "sesudah pemulihan");
  // Categories whose every previously-imported IDE file re-imported ok
  // must be clean.
  const okPaths = new Set(
    (batch.ideImports ?? []).filter((i) => i.ok).map((i) => normPath(i.path)),
  );
  const fullyReimported = CATEGORIES.filter((cat) => {
    const files = plan.importedIdeByCategory[cat] ?? [];
    return files.length > 0 && files.every((p) => okPaths.has(normPath(p)));
  });
  for (const cat of fullyReimported) {
    if (after.staleCategories.includes(cat)) {
      problems.push(
        `pemulihan: kategori ${cat} tetap stale padahal semua IDE-nya diimpor ulang completed`,
      );
    }
  }
  // Data counts must not move between subset batch and restore: same files.
  const counts = (s) => ({
    definitions: s.coverage.definitions,
    colPair: colPair(s.col),
    indexModels: s.col.indexModels,
    entryConflicts: s.resolver.entryConflictTotal,
  });
  const a = counts(afterSubset);
  const b = counts(after);
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    problems.push(
      `pemulihan mengubah hitungan data: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`,
    );
  }
  const stillStale = after.staleCategories.filter((c) => !before.staleCategories.includes(c));
  console.log(
    `stale sesudah pemulihan: ${after.staleCategories.join(", ") || "tidak ada"} ` +
      `(sebelum run: ${before.staleCategories.join(", ") || "tidak ada"}; ` +
      `baru stale dan tidak bisa dipulihkan flag batch: ${stillStale.join(", ") || "tidak ada"})`,
  );
  return { batch, after, fullyReimported, stillStaleVsBefore: stillStale, countsBefore: a, countsAfter: b };
}

function buildMarkdown(report) {
  const lines = [
    "# PHASE_7_P7_1_VALIDATION_REPORT.md — Validasi Windows P7-1",
    "",
    `> Dijalankan ${report.generatedAt} lewat CDP (aplikasi Tauri di Windows) ` +
      `terhadap \`${report.gtaDat}\`. Hasil: **${report.passed ? "LULUS" : "GAGAL"}**. ` +
      "Aset GTA hanya dibaca; database aplikasi berubah sesuai urutan yang " +
      "dinyatakan di kepala script (backfill+relink, cache GLB coach, rescan " +
      "1 arsip + re-impor IDE 1 kategori, lalu batch pemulihan source " +
      "yang sebelumnya terimpor completed" +
      (report.flags.skipRestore ? " — DILEWATI lewat --skip-restore" : "") +
      "). Scene tidak disentuh, tidak ada yang dihapus/diunduh.",
    "",
  ];
  for (const p of report.problems) lines.push(`- **Masalah:** ${p}`);
  if (report.problems.length) lines.push("");

  const c = report.col;
  lines.push("## (1) Pasangan link COL terhadap baseline 10.662", "");
  lines.push(
    `- Sebelum: (body-valid, header-saja) = (${c.pairBefore.bodyValid}, ${c.pairBefore.headerOnly}) ` +
      `+ malformed ${c.pairBefore.malformed}; indeks ${report.snapshots.before.col.indexModels} model ` +
      `(body-valid ${report.snapshots.before.col.indexBodyValidModels}, header-saja ` +
      `${report.snapshots.before.col.indexHeaderOnlyModels}, malformed ` +
      `${report.snapshots.before.col.indexMalformedModels}).`,
  );
  lines.push(
    `- Backfill: ${c.backfill.modelsIndexed} model dari ${c.backfill.colEntriesIndexed}/` +
      `${c.backfill.colEntriesChecked} entry .col (body-valid ${c.backfill.bodyValidModels}, ` +
      `header-saja ${c.backfill.headerOnlyModels}, malformed ${c.backfill.malformedModels}), ` +
      `gagal ${c.backfill.colEntriesFailed}, status entry ${countsText(c.backfill.entryStatusCounts)}, ` +
      `${c.backfill.durationMs} ms.`,
  );
  lines.push(
    `- Relink: body-valid ${c.relink.colResolvedBefore} → ${c.relink.colResolvedAfter}/` +
      `${c.relink.definitions} definisi (header-saja ${c.relink.colLinkHeaderOnly}, malformed ` +
      `${c.relink.colLinkMalformed}, konflik ${c.relink.conflicts}).`,
  );
  lines.push(
    `- Sesudah: **(body-valid, header-saja) = (${c.pair.bodyValid}, ${c.pair.headerOnly}) + ` +
      `malformed ${c.pair.malformed}** dari ${report.snapshots.afterCol.col.definitions} definisi; ` +
      `resolved tersimpan ${report.snapshots.afterCol.col.colResolved}; populasi indeks ` +
      `${report.snapshots.afterCol.col.indexBodyValidModels} + ` +
      `${report.snapshots.afterCol.col.indexHeaderOnlyModels} + ` +
      `${report.snapshots.afterCol.col.indexMalformedModels} = ${c.populationSum} ` +
      `(indexModels ${report.snapshots.afterCol.col.indexModels}); per magic ` +
      `${countsText(report.snapshots.afterCol.col.byMagic)}; tingkat ` +
      `${countsText(report.snapshots.afterCol.col.byResolution)}.`,
  );
  lines.push(`- Penjelasan selisih: ${c.explanation}`, "");

  lines.push("## (2) Enam nama bentrok membaca winner", "");
  lines.push(
    mdTable(
      ["Entry", "Winner (arsip asal byte)", "Loser", "Faktor", "SHA-256 winner", "Isi loser = winner?", "Verdict jalur baca aplikasi"],
      report.conflicts.results.map((r) =>
        r.found
          ? [
              r.name,
              `${r.copies[0].archiveLabel} (${r.copies[0].archivePath})`,
              r.copies.slice(1).map((l) => l.archiveLabel).join(", "),
              r.decidingFactor,
              r.copies[0].sha256 ? `${r.copies[0].sha256.slice(0, 16)}…` : "-",
              r.identicalToWinner.map(String).join(", "),
              r.appRead?.fingerprintVerdict ?? (r.appRead?.error ?? "decode ok"),
            ]
          : [r.name, "TIDAK DITEMUKAN", "-", "-", "-", "-", "-"],
      ),
    ),
  );
  const coach = report.conflicts.coach;
  lines.push(
    `- coach.dff provenance: DFF di ${coach.detailsBefore.dffArchiveLabel ?? "-"} ` +
      `(${coach.detailsBefore.dffArchive ?? "-"}), TXD ${coach.detailsBefore.txdName ?? "-"} di ` +
      `${coach.detailsBefore.txdArchiveLabel ?? "-"} (tier ${coach.detailsBefore.txdResolution ?? "-"}), ` +
      `COL ${coach.detailsBefore.colResolution ?? "-"}.`,
  );
  lines.push(
    `- Cache GLB coach: \`${coach.glbBase || "-"}\` (berkunci winner: ${coach.glbKeyed}); ` +
      `cache legacy pra-P7-1b ${coach.cacheBefore.legacyEntries} entri/${coach.cacheBefore.legacyBytes} byte ` +
      `sebelum, ${coach.cacheAfter.legacyEntries}/${coach.cacheAfter.legacyBytes} sesudah ` +
      "(tidak dihapus; hanya clear eksplisit yang menghapus).",
  );
  lines.push("");

  const s = report.subset;
  lines.push("## (3) Batch subset tidak membersihkan stale kategori lain", "");
  lines.push(
    `- Rescan arsip terkecil yang sudah ter-scan: \`${s.plan.archive.path}\` ` +
      `(${s.plan.archive.sizeBytes} byte); re-impor hanya ${s.plan.subsetIdePaths.length} file IDE ` +
      `kategori ${s.plan.subsetCategory}.`,
  );
  lines.push(
    `- Definisi per kategori: ${countsText(report.snapshots.before.resolver.evidence.definitionsByCategory)}.`,
  );
  lines.push(
    `- Stale sebelum: ${report.snapshots.before.staleCategories.join(", ") || "tidak ada"}; ` +
      `sesudah batch subset: **${report.snapshots.afterSubset.staleCategories.join(", ") || "tidak ada"}** ` +
      `(wajib tetap stale: ${s.plan.otherCategories.join(", ")}).`,
  );
  if (report.restore) {
    lines.push(
      `- Pemulihan: re-impor ${report.restore.batch.ideImports.length} IDE yang sebelumnya terimpor completed; ` +
        `kategori terimpor penuh ${report.restore.fullyReimported.join(", ") || "-"}; stale sesudah ` +
        `pemulihan: ${report.snapshots.afterRestore.staleCategories.join(", ") || "tidak ada"}; ` +
        `yang baru stale vs sebelum run (unknown tidak bisa dipilih flag batch): ` +
        `${report.restore.stillStaleVsBefore.join(", ") || "tidak ada"}. Hitungan data subset→pemulihan ` +
        "tidak berubah (diperiksa script).",
    );
  } else {
    lines.push("- Pemulihan dilewati (--skip-restore); keadaan stale di atas dibiarkan apa adanya.");
  }
  lines.push(
    "",
    "## Cara menjalankan ulang",
    "",
    "```powershell",
    "$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'",
    "# jalankan aplikasi Tauri (build branch phase7-planning), lalu dari root repo:",
    "node scripts/validate-p7-1.mjs",
    "```",
    "",
    "Hasil mentah: `validation/p7-1-validation.json`.",
    "",
  );
  return lines.join("\n");
}

await runMain("validate-p7-1", async () => {
  guardPath("--gta-root", flags["gta-root"]);
  const sep = flags["gta-root"].includes("\\") ? "\\" : "/";
  const gtaDat = `${flags["gta-root"].replace(/[\\/]+$/, "")}${sep}data${sep}gta.dat`;
  guardPath("gta.dat", gtaDat);
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  try {
    const before = await snapshot(cdp, "sebelum");
    // Prerequisites first, before any mutation: nothing honest to prove
    // on an empty index, and exit 2 writes no report.
    if (before.coverage.definitions === 0) {
      throw new PrereqError(
        "belum ada definisi IDE di database; jalankan discovery + impor IDE dulu. " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    if (before.col.indexEmpty || before.col.indexModels === 0) {
      throw new PrereqError(
        "indeks COL kosong; scan arsip IMG dulu (backfill butuh entry .col terindeks). " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    const imgDiscovery = await cdp.invoke("img_discover", { path: gtaDat });
    const ideDiscovery = await cdp.invoke("ide_discover", { path: gtaDat });
    for (const a of imgDiscovery.archives ?? []) guardPath("arsip discovery", a.path);
    for (const f of ideDiscovery.files ?? []) guardPath("file IDE discovery", f.path);
    const scanned = (imgDiscovery.archives ?? [])
      .filter((a) => a.exists && a.scanned)
      .sort((a, b) => a.sizeBytes - b.sizeBytes);
    if (scanned.length === 0) {
      throw new PrereqError(
        "tidak ada arsip IMG yang exists dan sudah ter-scan; scan dulu, lalu ulangi. " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    const ideFilesByCategory = Object.fromEntries(
      CATEGORIES.map((cat) => [
        cat,
        (ideDiscovery.files ?? [])
          .filter((f) => f.exists && f.category === cat)
          .map((f) => f.path),
      ]),
    );
    // Only sources already imported completed in the initial snapshot may
    // be re-imported by subset/restore: importing a never-imported opt-in
    // file would change definition counts (first Windows run: 14,706 ->
    // 16,161) instead of restoring the pre-run state.
    const importedIdeByCategory = Object.fromEntries(
      CATEGORIES.map((cat) => [
        cat,
        (ideDiscovery.files ?? [])
          .filter(
            (f) =>
              f.exists &&
              f.category === cat &&
              f.imported &&
              f.lastScanStatus === "completed",
          )
          .map((f) => f.path),
      ]),
    );
    const restoreIdePaths = CATEGORIES.flatMap((cat) => importedIdeByCategory[cat]);
    const restoreCategories = CATEGORIES.filter(
      (cat) => importedIdeByCategory[cat].length > 0,
    );
    const definitionsByCategory = before.resolver.evidence.definitionsByCategory ?? {};
    const subsetCandidates = ["map", "core", "gameplay"]
      .filter(
        (cat) => (definitionsByCategory[cat] ?? 0) > 0 && importedIdeByCategory[cat].length > 0,
      )
      .sort((a, b) => importedIdeByCategory[a].length - importedIdeByCategory[b].length);
    const subsetCategory = subsetCandidates[0];
    const otherCategories = CATEGORIES.filter(
      (cat) => cat !== subsetCategory && (definitionsByCategory[cat] ?? 0) > 0,
    );
    if (!subsetCategory || otherCategories.length < 2) {
      throw new PrereqError(
        `bukti batch subset tidak bisa dirancang: kategori subset=${subsetCategory ?? "-"}, ` +
          `kategori lain berdefinisi=${otherCategories.join(", ") || "-"} ` +
          `(definisi per kategori: ${countsText(definitionsByCategory)}). ` +
          "Tidak ada laporan yang ditulis.",
      );
    }
    const plan = {
      archive: scanned[0],
      subsetCategory,
      subsetIdePaths: importedIdeByCategory[subsetCategory],
      otherCategories,
      ideFilesByCategory,
      importedIdeByCategory,
      restoreIdePaths,
      restoreCategories,
    };
    console.log(
      `rencana subset: rescan ${plan.archive.relativePath} (${plan.archive.sizeBytes} byte, terkecil ter-scan), ` +
        `re-impor ${plan.subsetIdePaths.length} IDE kategori ${subsetCategory}; ` +
        `wajib tetap stale: ${otherCategories.join(", ")}; pemulihan ${plan.restoreIdePaths.length} IDE terimpor sebelumnya` +
        (flags["skip-restore"] ? " (dilewati)" : ""),
    );

    const problems = [];
    const col = await proveCol(cdp, before, problems);
    const conflicts = await proveConflicts(cdp, col.after, problems);
    const subset = await proveSubset(cdp, plan, problems);
    const restoreResult = flags["skip-restore"]
      ? null
      : await restore(cdp, plan, before, subset.after, problems);

    const report = {
      generatedAt: new Date().toISOString(),
      gtaRoot: flags["gta-root"],
      gtaDat,
      flags: { skipRestore: flags["skip-restore"] },
      snapshots: {
        before,
        afterCol: col.after,
        afterSubset: subset.after,
        afterRestore: restoreResult?.after ?? null,
      },
      col: {
        pairBefore: colPair(before.col),
        backfill: col.backfill,
        relink: col.relink,
        pair: col.pair,
        populationSum: col.populationSum,
        explanation: col.explanation,
      },
      conflicts,
      subset: { plan, batch: subset.batch },
      restore: restoreResult
        ? {
            batch: restoreResult.batch,
            fullyReimported: restoreResult.fullyReimported,
            stillStaleVsBefore: restoreResult.stillStaleVsBefore,
            countsBefore: restoreResult.countsBefore,
            countsAfter: restoreResult.countsAfter,
          }
        : null,
      imgDiscovery,
      ideDiscovery,
      problems,
      passed: problems.length === 0,
    };
    const jsonPath = writeJson(resolve(VALIDATION_DIR, "p7-1-validation.json"), report);
    const mdPath = resolve(REPO_ROOT, "PHASE_7_P7_1_VALIDATION_REPORT.md");
    writeFileSync(mdPath, buildMarkdown(report));
    console.log(`Laporan: ${jsonPath}`);
    console.log(`Laporan: ${mdPath}`);
    for (const p of problems) console.log(`MASALAH: ${p}`);
    console.log(report.passed ? "LULUS (exit 0)" : "GAGAL (exit 1)");
    return report.passed ? 0 : 1;
  } finally {
    cdp.close();
  }
});
