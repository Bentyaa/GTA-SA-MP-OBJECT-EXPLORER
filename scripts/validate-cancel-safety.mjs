// Phase 6 — cancel-safety validation on Windows (CDP, real app path).
//
// Proves the cancel-safety fix (staging in memory + single-transaction
// swap) through the running application, not manual clicking:
//   snapshot -> start IMG rescan -> cancel mid-scan via cancel_import ->
//   snapshot must be identical; same pattern for IDE re-import.
//
// Snapshot = asset_overview counts (scan-run/log rows excluded: a
// cancelled run is recorded honestly, so those rows legitimately grow)
// + col_link_report + resolver_report + ide_coverage, deep-compared.
// Run-metadata fields are excluded explicitly and only those:
// ide_coverage sources[].lastStatus (status of the latest scan_runs row
// per source; a cancelled re-import honestly flips it to "cancelled")
// and sources[].lastScanAt (asset_sources timestamp, touched only by a
// completed swap). Counts, definitions, links and resolver decisions
// are all still required to be identical.
//
// Cancel race: the scan/import invoke is started without awaiting, then
// cancel_import is invoked repeatedly until the run settles. If a run
// still completes (cancel landed too late), it replaced the data with
// the same archive/file content and the attempt is retried (bounded).
// A run that never reports "cancelled" is a validation failure (exit 1),
// never silently treated as proof.
//
// Side effects, stated plainly: this works on the running app's real
// database. A cancelled run must not change indexed data — that is
// exactly what is proven. A completed attempt (cancel too late)
// re-scans/re-imports the same file, replacing rows with identical
// content. GTA assets are only read; nothing is downloaded or deleted.
//
// Requires scan/import commands to run off the main thread
// (#[tauri::command(async)]); synchronous Tauri commands run on the main
// thread and a cancel invoke could never land while a scan blocks it.
//
// Exit codes: 0 both cancellations proven with identical snapshots ·
// 1 validation ran and failed (report written) · 2 prerequisite missing
// (CDP unreachable, empty index, target not scanned before; no report).

import { writeFileSync } from "node:fs";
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

const DEFAULT_IMG = "D:\\GTA\\GTA SAMP ORI\\models\\gta3.img";

const USAGE = `validate-cancel-safety.mjs — bukti cancel-safety Phase 6 lewat aplikasi nyata (CDP)

Usage:
  node scripts/validate-cancel-safety.mjs [flags]

Flags:
  --img <path>       Arsip IMG yang di-rescan lalu dibatalkan di tengah
                     (default ${DEFAULT_IMG}).
  --ide-file <path>  File IDE yang di-re-import lalu dibatalkan di tengah
                     (default: sumber IDE dengan definisi terbanyak di DB).
  --attempts <n>     Maksimum percobaan per target bila cancel terlambat
                     mendarat dan run terlanjur completed (default 8).
${CDP_USAGE}

Prasyarat: aplikasi berjalan dengan port debugging 9222 (lihat di atas),
arsip target dan IDE sudah pernah ter-scan/impor completed sebelumnya.

Efek samping: script bekerja pada database aplikasi yang berjalan.
Run yang dibatalkan tidak boleh mengubah data terindeks — itu yang
dibuktikan. Percobaan yang terlanjur completed me-rescan/re-impor file
yang sama dengan isi identik. Aset GTA hanya dibaca, tidak ada yang
dihapus atau diunduh, D:\\SERVER_SAMP_CEF ditolak.

Hasil: validation/cancel-safety-validation.json +
CANCEL_SAFETY_VALIDATION_REPORT.md. Exit 0 lulus, 1 gagal (laporan
tetap ditulis), 2 prasyarat tidak terpenuhi (tidak ada laporan).`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    img: { type: "string", default: DEFAULT_IMG, env: "GTA_IMG" },
    "ide-file": { type: "string", default: "" },
    attempts: { type: "number", default: 8 },
  },
  USAGE,
);

// Shared canonical guard (P7-6): exact segment, junction/symlink-aware,
// exit 2 (previously a plain Error here exited 1). Applied to --img,
// --ide-file, and the DB-recorded target paths before any rescan/import.
function guardPath(label, path) {
  assertNoForbiddenPath(label, path);
}

const normPath = (p) => String(p).replace(/\\/g, "/").toLowerCase();
const baseName = (p) => normPath(p).split("/").filter(Boolean).at(-1) ?? "";

/**
 * Resolve a requested target against paths recorded in the DB.
 * Exact normalized-path match wins; otherwise basename case-insensitive
 * (same fallback as P6-1 discovery: sources were recorded under a
 * different path spelling than the one requested). The recorded path is
 * what gets rescanned/re-imported, so before/after snapshots compare the
 * same source row. Returns null when nothing matches; throws PrereqError
 * listing candidates when a basename matches several distinct paths.
 */
function resolveRecordedPath(recordedPaths, requested, label) {
  const unique = [...new Set(recordedPaths.filter(Boolean))];
  const exact = unique.find((p) => normPath(p) === normPath(requested));
  if (exact) return exact;
  const byBase = unique.filter((p) => baseName(p) === baseName(requested));
  if (byBase.length === 1) return byBase[0];
  if (byBase.length > 1) {
    throw new PrereqError(
      `${label} ambigu: basename "${baseName(requested)}" cocok dengan ` +
        `${byBase.length} path tercatat di database:\n` +
        byBase.map((p) => `  - ${p}`).join("\n") +
        "\nSebutkan path persis salah satunya. Tidak ada laporan yang ditulis.",
    );
  }
  return null;
}

function prereqNotRecorded(label, requested, recordedPaths) {
  const unique = [...new Set(recordedPaths.filter(Boolean))];
  return new PrereqError(
    `${label} belum pernah ter-scan/impor completed di database ini: ${requested}. ` +
      (unique.length
        ? `Path tercatat di database:\n${unique.map((p) => `  - ${p}`).join("\n")}\n`
        : "Tidak ada path tercatat di database. ") +
      "Scan/impor sampai selesai dulu, lalu ulangi. Tidak ada laporan yang ditulis.",
  );
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((k) => [k, canonical(value[k])]),
    );
  }
  return value;
}

function diffPaths(a, b, path = "", out = []) {
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  if (
    a && b && typeof a === "object" && typeof b === "object" &&
    Array.isArray(a) === Array.isArray(b)
  ) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) diffPaths(a[k], b[k], path ? `${path}.${k}` : k, out);
    return out;
  }
  out.push(`${path}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
  return out;
}

async function snapshot(cdp) {
  const overview = await cdp.invoke("asset_overview");
  const {
    scans: _scans,
    logs: _logs,
    sources,
    ...counts
  } = overview;
  const coverage = await cdp.invoke("ide_coverage");
  return canonical({
    overviewCounts: counts,
    // Source identity without last-scan timestamps (a cancelled run may
    // legitimately touch run/log rows, never the indexed data).
    sources: (sources ?? []).map(({ id, path, kind, label }) => ({ id, path, kind, label })),
    col: await cdp.invoke("col_link_report"),
    resolver: await cdp.invoke("resolver_report"),
    coverage: {
      ...coverage,
      // Run metadata, excluded explicitly: lastStatus is the status of
      // the newest scan_runs row for the source (ide_catalog coverage
      // query), so a cancelled re-import flips it to "cancelled" without
      // touching indexed data; lastScanAt is the asset_sources timestamp
      // a completed swap updates. Every count on the source row
      // (modelRows, dff/txd/colResolved) stays in the comparison.
      sources: (coverage.sources ?? []).map(
        ({ lastStatus: _lastStatus, lastScanAt: _lastScanAt, ...source }) => source,
      ),
    },
  });
}

/**
 * Start `cmd` in the page without awaiting, hammer cancel_import until it
 * settles, then return its summary. Runs entirely through the app's real
 * invoke path — the same commands the UI buttons call.
 */
async function runWithCancel(cdp, cmd, path) {
  return cdp.eval(`(async () => {
    const inv = window.__TAURI_INTERNALS__.invoke;
    let settled = false;
    const started = performance.now();
    const run = inv(${JSON.stringify(cmd)}, { path: ${JSON.stringify(path)} })
      .then((v) => ({ ok: true, value: v }), (e) => ({ ok: false, error: String(e && e.message ? e.message : e) }))
      .finally(() => { settled = true; });
    let cancels = 0;
    while (!settled) {
      try { await inv("cancel_import"); cancels += 1; } catch {}
      await new Promise((r) => setTimeout(r, 2));
    }
    const result = await run;
    return { ...result, cancels, wallMs: Math.round(performance.now() - started) };
  })()`);
}

async function cancelTarget(cdp, { label, cmd, path, before, attempts }) {
  const tries = [];
  for (let i = 1; i <= attempts; i += 1) {
    const res = await runWithCancel(cdp, cmd, path);
    const summary = res.ok ? res.value : null;
    tries.push({
      attempt: i,
      status: summary?.status ?? "error",
      error: res.ok ? null : res.error,
      cancelsSent: res.cancels,
      wallMs: res.wallMs,
      durationMs: summary?.durationMs ?? null,
      entriesSeen: summary?.entriesSeen ?? null,
      entriesAccepted: summary?.entriesAccepted ?? null,
      modelsImported: summary?.modelsImported ?? null,
      warnings: summary?.warnings ?? [],
    });
    console.log(
      `${label} percobaan ${i}: status=${tries.at(-1).status} ` +
        `(${res.wallMs} ms, ${res.cancels} cancel terkirim)`,
    );
    if (summary?.status === "cancelled") {
      const after = await snapshot(cdp);
      const diffs = diffPaths(before, after);
      return { label, path, attempts: tries, cancelled: true, identical: diffs.length === 0, diffs: diffs.slice(0, 50) };
    }
    if (!res.ok) break;
  }
  const after = await snapshot(cdp);
  const diffs = diffPaths(before, after);
  return { label, path, attempts: tries, cancelled: false, identical: diffs.length === 0, diffs: diffs.slice(0, 50) };
}

function buildMarkdown(report) {
  const lines = [
    "# CANCEL_SAFETY_VALIDATION_REPORT.md — Validasi cancel-safety Phase 6",
    "",
    `> Dijalankan ${report.generatedAt} lewat CDP (aplikasi Tauri di Windows). ` +
      `Hasil: **${report.passed ? "LULUS" : "GAGAL"}**. Aset GTA hanya dibaca; ` +
      "script bekerja pada database aplikasi yang berjalan — run yang " +
      "dibatalkan tidak boleh mengubah data terindeks, dan itulah yang " +
      "dibandingkan. Baris run/log cancelled memang bertambah dan " +
      "dikecualikan dari snapshot, begitu pula metadata run per sumber " +
      "(`coverage.sources[].lastStatus` dan `lastScanAt`: status run " +
      "terakhir memang berubah menjadi cancelled). Counts, definisi, " +
      "link, dan keputusan resolver tetap dituntut identik.",
    "",
    "## Snapshot awal",
    "",
    `- Entry IMG terindeks: ${report.before.overviewCounts.imgEntries}`,
    `- Definisi IDE: ${report.before.overviewCounts.ideModels} ` +
      `(duplikat ${report.before.overviewCounts.ideDuplicates})`,
    `- Link COL: ${report.before.col.colResolved}/${report.before.col.definitions}, ` +
      `indeks COL ${report.before.col.indexModels} model`,
    `- Keputusan duplikat resolver: ${report.before.resolver.duplicateDecisions.length}` +
      `/${report.before.resolver.duplicateIdsTotal}`,
    "",
  ];
  for (const t of report.targets) {
    lines.push(`## ${t.label}: \`${t.path}\``, "");
    lines.push(
      `- Dibatalkan di tengah: **${t.cancelled ? "ya" : "TIDAK"}** ` +
        `(${t.attempts.length} percobaan: ${t.attempts.map((a) => a.status).join(", ")})`,
    );
    lines.push(`- Snapshot sesudah identik dengan sebelum: **${t.identical ? "ya" : "TIDAK"}**`);
    for (const d of t.diffs) lines.push(`  - selisih: ${d}`);
    lines.push("");
  }
  lines.push(
    "## Arti hasil",
    "",
    report.passed
      ? "Pembatalan nyata lewat jalur aplikasi terbukti mempertahankan " +
        "indeks lama secara utuh untuk IMG rescan dan IDE re-import."
      : "Validasi belum lulus — lihat status percobaan dan selisih di atas. " +
        "Kirim laporan ini apa adanya untuk ditindaklanjuti.",
    "",
    "Hasil mentah: `validation/cancel-safety-validation.json`.",
    "",
  );
  return lines.join("\n");
}

await runMain("validate-cancel-safety", async () => {
  guardPath("--img", flags.img);
  if (flags["ide-file"]) guardPath("--ide-file", flags["ide-file"]);
  if (!Number.isInteger(flags.attempts) || flags.attempts < 1) {
    throw new Error(`--attempts harus bilangan bulat >= 1, dapat: ${flags.attempts}`);
  }
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  try {
    const before = await snapshot(cdp);
    if (before.overviewCounts.imgEntries === 0 || before.coverage.definitions === 0) {
      throw new PrereqError(
        "indeks masih kosong (belum ada entry IMG / definisi IDE completed); " +
          "scan dan impor dulu, lalu ulangi. Tidak ada laporan yang ditulis.",
      );
    }
    const imgRecorded = before.sources
      .filter((s) => s.kind === "img")
      .map((s) => s.path);
    const imgPath = resolveRecordedPath(imgRecorded, flags.img, "arsip target");
    if (!imgPath) {
      throw prereqNotRecorded("arsip target", flags.img, imgRecorded);
    }
    if (imgPath !== flags.img) {
      console.log(`target IMG: ${imgPath} (path tercatat di DB, diminta ${flags.img})`);
    }
    guardPath("target IMG", imgPath);
    const ideRecorded = [
      ...(before.coverage.sources ?? []).map((s) => s.path),
      ...before.sources.filter((s) => s.kind === "ide").map((s) => s.path),
    ];
    let idePath = flags["ide-file"];
    if (!idePath) {
      const largest = [...(before.coverage.sources ?? [])]
        .sort((a, b) => b.modelRows - a.modelRows)[0];
      if (!largest) {
          throw prereqNotRecorded("target IDE", "(default)", ideRecorded);
      }
      idePath = largest.path;
      console.log(`target IDE: ${idePath} (${largest.modelRows} definisi, terbanyak)`);
    } else {
      const resolved = resolveRecordedPath(ideRecorded, idePath, "target IDE");
      if (!resolved) {
        throw prereqNotRecorded("target IDE", idePath, ideRecorded);
      }
      if (resolved !== idePath) {
        console.log(`target IDE: ${resolved} (path tercatat di DB, diminta ${idePath})`);
      }
      idePath = resolved;
    }
    guardPath("target IDE", idePath);

    const img = await cancelTarget(cdp, {
      label: "IMG rescan", cmd: "scan_img_archive", path: imgPath,
      before, attempts: flags.attempts,
    });
    const ide = await cancelTarget(cdp, {
      label: "IDE re-import", cmd: "import_ide_file", path: idePath,
      before, attempts: flags.attempts,
    });
    const passed = img.cancelled && img.identical && ide.cancelled && ide.identical;
    const report = {
      generatedAt: new Date().toISOString(),
      flags: { img: imgPath, imgRequested: flags.img, ideFile: idePath, attempts: flags.attempts },
      excludedRunMetadata: [
        "asset_overview.scans", "asset_overview.logs",
        "coverage.sources[].lastStatus", "coverage.sources[].lastScanAt",
      ],
      before,
      targets: [img, ide],
      passed,
    };
    const jsonPath = writeJson(resolve(VALIDATION_DIR, "cancel-safety-validation.json"), report);
    const mdPath = resolve(REPO_ROOT, "CANCEL_SAFETY_VALIDATION_REPORT.md");
    writeFileSync(mdPath, buildMarkdown(report));
    console.log(`Laporan: ${jsonPath}`);
    console.log(`Laporan: ${mdPath}`);
    console.log(passed ? "LULUS (exit 0)" : "GAGAL (exit 1)");
    return passed ? 0 : 1;
  } finally {
    cdp.close();
  }
});
