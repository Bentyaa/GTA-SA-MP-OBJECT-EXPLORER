// Phase 6 (P6-1) — IMG discovery + scan batch report (Windows, via CDP).
//
// Flow: img_discover (read-only listing) -> ide_discover -> pick existing IDE
// files in map/core/gameplay (+ samp/unreferenced only with explicit opt-in)
// -> img_scan_batch (backend scans IMG archives first, then re-imports IDE)
// -> validation/img-discovery.json + IMG_DISCOVERY_REPORT.md.
//
// GTA assets are only read by the backend; the app database changes when a
// scan/import runs. Scenes are never touched. --discover-only performs no
// scan and no import.
//
// Usage:
//   node scripts/img-discovery-report.mjs [--gta-dat <path>] [--include-samp]
//     [--include-unreferenced] [--discover-only] [--scan-all] [--rescan-all]
//
// Default scan selection: existing archives that were never scanned.
// --scan-all makes that explicit (all existing, not-yet-scanned archives).
// --rescan-all scans every existing archive again, including scanned ones.
//
// Exit codes: 0 ok · 1 at least one scan/import error (report still written)
// · 2 prerequisite missing (CDP unreachable / bad arguments; no report).

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  REPO_ROOT,
  VALIDATION_DIR,
  connectCdp,
  parseFlags,
  runMain,
  writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPath } from "./lib-guard.mjs";

const USAGE = `img-discovery-report.mjs — laporan discovery IMG Phase 6 (CDP)

Usage:
  node scripts/img-discovery-report.mjs [flags]

Flags:
  --gta-dat <path>        Path gta.dat instalasi GTA
                          (default D:\\GTA\\GTA SAMP ORI\\data\\gta.dat, env GTA_DAT)
  --include-samp          Ikutkan kategori samp (opt-in). Default: tidak.
  --include-unreferenced  Ikutkan kategori unreferenced (opt-in). Default: tidak.
  --discover-only         Hanya discovery + laporan, tanpa scan/impor.
  --scan-all              Scan semua arsip exists yang belum pernah di-scan
                          (eksplisit; ini juga perilaku default).
  --rescan-all            Scan ulang SEMUA arsip exists, termasuk yang sudah di-scan.
${CDP_USAGE}

Default: scan arsip exists yang belum pernah di-scan saja, lalu re-impor IDE
kategori map/core/gameplay yang exists (samp/unreferenced hanya dengan opt-in).
Hasil: validation/img-discovery.json + IMG_DISCOVERY_REPORT.md.
Exit 1 bila ada scan/import error; exit 2 bila prasyarat (CDP) tidak terpenuhi
dan tidak ada laporan yang ditulis.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    "gta-dat": {
      type: "string",
      default: "D:\\GTA\\GTA SAMP ORI\\data\\gta.dat",
      env: "GTA_DAT",
    },
    "include-samp": { type: "boolean", default: false },
    "include-unreferenced": { type: "boolean", default: false },
    "discover-only": { type: "boolean", default: false },
    "scan-all": { type: "boolean", default: false },
    "rescan-all": { type: "boolean", default: false },
  },
  USAGE,
);

const IDE_CATEGORIES = new Set(["map", "core", "gameplay"]);
if (flags["include-samp"]) IDE_CATEGORIES.add("samp");
if (flags["include-unreferenced"]) IDE_CATEGORIES.add("unreferenced");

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

function fmtBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function buildMarkdown(report) {
  const d = report.discovery;
  const r = report.report;
  const before = report.reportBefore;
  const lines = [];
  lines.push("# IMG_DISCOVERY_REPORT.md — Discovery & scan arsip IMG (Phase 6)");
  lines.push("");
  lines.push(
    `> Status: **dijalankan** ${report.generatedAt} terhadap \`${report.gtaDat}\` ` +
      `lewat CDP (aplikasi Tauri di Windows). Aset GTA hanya dibaca dan tidak diubah; ` +
      (report.flags.discoverOnly
        ? "run ini --discover-only, jadi tidak ada scan/impor dan database aplikasi tidak berubah oleh scan/impor. "
        : "database aplikasi berubah karena scan arsip dan re-impor IDE pada run ini. ") +
      "Scene tidak disentuh.",
  );
  lines.push("");
  lines.push("## Provenance");
  lines.push("");
  lines.push(`- Waktu run (UTC): ${report.generatedAt}`);
  lines.push(`- gta.dat: \`${report.gtaDat}\``);
  lines.push(`- Install root (discovery): \`${d.installRoot ?? "-"}\``);
  lines.push(
    `- Flag: include-samp=${report.flags.includeSamp}, ` +
      `include-unreferenced=${report.flags.includeUnreferenced}, ` +
      `discover-only=${report.flags.discoverOnly}, scan-all=${report.flags.scanAll}, ` +
      `rescan-all=${report.flags.rescanAll}`,
  );
  lines.push(
    `- Kategori IDE yang diikutkan (opt-in eksplisit): ${[...IDE_CATEGORIES].join(", ")}` +
      (r?.categoriesIncluded?.length
        ? `; menurut laporan backend: ${r.categoriesIncluded.join(", ")}`
        : ""),
  );
  lines.push(
    `- Coverage basi (stale): discovery=${d.coverageStale}` +
      (d.staleReason ? ` (${d.staleReason})` : "") +
      (r ? `; laporan=${r.coverageStale}${r.staleReason ? ` (${r.staleReason})` : ""}` : ""),
  );
  const staleCats = (r?.staleCategories ?? d.staleCategories ?? [])
    .filter((c) => c.stale)
    .map((c) => c.category);
  lines.push(
    `- Kategori basi (P7-1c): ${staleCats.length ? staleCats.join(", ") : "tidak ada"}` +
      " (kategori hanya bersih bila semua IDE-nya diimpor ulang setelah scan IMG terakhir)",
  );
  if (r) {
    lines.push(
      `- Definisi terhitung (kategori terpilih): ${r.definitionsIncluded ?? "-"}; ` +
        `di luar kategori terpilih: ${r.definitionsExcluded ?? "-"}`,
    );
  }
  if (d.declaredMissing?.length) {
    lines.push(`- Dideklarasikan gta.dat tapi tidak ditemukan: ${d.declaredMissing.join(", ")}`);
  }
  lines.push("");
  lines.push("## Arsip IMG terdeteksi (discovery, sebelum scan run ini)");
  lines.push("");
  lines.push(
    mdTable(
      ["Arsip", "Declared by", "Ada", "Ukuran", "Sudah di-scan", "Status scan terakhir", "Scan terakhir", "Entry"],
      (d.archives ?? []).map((a) => [
        a.relativePath,
        a.declaredBy,
        a.exists ? "ya" : "tidak",
        a.exists ? fmtBytes(a.sizeBytes) : "-",
        a.scanned ? "ya" : "belum",
        a.lastScanStatus ?? "-",
        a.lastScanAt ?? "-",
        a.scanned ? a.entryCount : "-",
      ]),
    ),
  );

  lines.push("## Scan + re-impor IDE");
  lines.push("");
  if (report.flags.discoverOnly) {
    lines.push("Dilewati (--discover-only): tidak ada scan arsip dan tidak ada impor IDE pada run ini.");
    lines.push("");
  } else if (report.batch) {
    const b = report.batch;
    lines.push(`- Arsip dipilih untuk scan: ${report.selectedImgPaths.length}`);
    lines.push(`- File IDE dipilih untuk re-impor: ${report.selectedIdePaths.length}`);
    lines.push(`- Berhenti sebelum re-impor IDE: ${b.stoppedBeforeIde}`);
    lines.push(
      `- Coverage basi setelah batch: ${b.coverageStale}` +
        (b.staleCategories?.some((c) => c.stale)
          ? ` (kategori: ${b.staleCategories.filter((c) => c.stale).map((c) => c.category).join(", ")})`
          : ""),
    );
    lines.push("");
    lines.push(
      mdTable(
        ["Jenis", "Path", "Hasil", "Ringkasan", "Error"],
        [
          ...b.scans.map((s) => [
            "IMG",
            s.path,
            s.ok ? "ok" : "ERROR",
            s.summary
              ? `${s.summary.entriesAccepted} entry, ${s.summary.duplicates} duplikat, ${s.summary.outOfBounds} out-of-bounds, ${s.summary.durationMs} ms`
              : "-",
            s.error ?? "-",
          ]),
          ...b.ideImports.map((s) => [
            "IDE",
            s.path,
            s.ok ? "ok" : "ERROR",
            s.summary
              ? `${s.summary.modelsImported} model, link DFF/TXD/COL ${s.summary.dffLinked}/${s.summary.txdLinked}/${s.summary.colLinked}`
              : "-",
            s.error ?? "-",
          ]),
        ],
      ),
    );
  }

  if (r) {
    lines.push("## Laporan discovery (setelah run ini)");
    lines.push("");
    if (before && !report.flags.discoverOnly) {
      lines.push("### Resolved/missing sebelum → sesudah");
      lines.push("");
      lines.push(
        mdTable(
          ["", "DFF resolved", "DFF missing", "TXD resolved", "TXD missing"],
          [
            ["Sebelum batch", before.dffResolved, before.dffMissing, before.txdResolved, before.txdMissing],
            ["Sesudah batch", r.dffResolved, r.dffMissing, r.txdResolved, r.txdMissing],
          ],
        ),
      );
    } else {
      lines.push(
        `- DFF resolved ${r.dffResolved}, missing ${r.dffMissing}; ` +
          `TXD resolved ${r.txdResolved}, missing ${r.txdMissing}`,
      );
      lines.push("");
    }
    lines.push("### Arsip terpindai per ekstensi");
    lines.push("");
    lines.push(
      mdTable(
        ["Arsip", "Status scan terakhir", "Entry (completed)", "Entry parsial", "Per ekstensi"],
        (r.archives ?? []).map((a) => [
          a.label || a.path,
          a.status ?? "-",
          a.entries,
          a.partialEntries ?? 0,
          Object.entries(a.byExtension ?? {})
            .sort((x, y) => y[1] - x[1])
            .map(([ext, n]) => `${ext} ${n}`)
            .join(", ") || "-",
        ]),
      ),
    );
    lines.push(`### Baru ter-resolve (${r.newlyResolved?.length ?? 0})`);
    lines.push("");
    if (r.newlyResolved?.length) {
      lines.push(
        mdTable(
          ["Jenis", "Nama", "File IDE"],
          r.newlyResolved.slice(0, 100).map((n) => [n.kind, n.name, n.ideFile]),
        ),
      );
      if (r.newlyResolved.length > 100) {
        lines.push(`_(menampilkan 100 dari ${r.newlyResolved.length}; lengkap di JSON)_`);
        lines.push("");
      }
    } else {
      lines.push("Tidak ada yang baru ter-resolve pada run ini.");
      lines.push("");
    }

    const missing = r.missing ?? [];
    lines.push(`### Missing (menampilkan ${missing.length} dari total ${r.missingTotal})`);
    lines.push("");
    if (missing.length) {
      const byIde = new Map();
      for (const m of missing) byIde.set(m.ideFile, (byIde.get(m.ideFile) ?? 0) + 1);
      lines.push("Per file IDE (dari sample yang dikembalikan backend; total sebenarnya di atas):");
      lines.push("");
      lines.push(
        mdTable(
          ["File IDE", "Missing pada sample"],
          [...byIde.entries()].sort((a, b) => b[1] - a[1]),
        ),
      );
      lines.push(
        mdTable(
          ["Jenis", "Nama", "Model ID", "Model", "File IDE", "Klasifikasi"],
          missing
            .slice(0, 100)
            .map((m) => [m.kind, m.name, m.modelId, m.modelName, m.ideFile, m.classification]),
        ),
      );
    }

    const conflicts = r.nameConflicts ?? [];
    lines.push(
      `### Bentrok nama antar-arsip (menampilkan ${conflicts.length} dari total ${r.nameConflictTotal})`,
    );
    lines.push("");
    if (conflicts.length) {
      lines.push(
        mdTable(
          ["Nama", "Arsip"],
          conflicts.slice(0, 100).map((c) => [c.name, (c.archives ?? []).join(", ")]),
        ),
      );
    } else {
      lines.push("Tidak ada bentrok nama yang dilaporkan.");
      lines.push("");
    }
  }

  lines.push("## Cara menjalankan ulang");
  lines.push("");
  lines.push("```powershell");
  lines.push("$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'");
  lines.push("# jalankan aplikasi Tauri, lalu:");
  lines.push("node scripts/img-discovery-report.mjs");
  lines.push("# opsional: --discover-only, --include-samp, --include-unreferenced, --rescan-all");
  lines.push("```");
  lines.push("");
  lines.push("Hasil mentah: `validation/img-discovery.json`.");
  lines.push("");
  return lines.join("\n");
}

await runMain("img-discovery-report", async () => {
  assertNoForbiddenPath("--gta-dat", flags["gta-dat"]);
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  try {
    const discovery = await cdp.invoke("img_discover", { path: flags["gta-dat"] });
    const archives = discovery.archives ?? [];
    for (const archive of archives) assertNoForbiddenPath("arsip discovery", archive.path);

    let batch = null;
    let reportBefore = null;
    let report = null;
    let selectedImgPaths = [];
    let selectedIdePaths = [];
    let ideDiscovery = null;
    let errors = 0;

    if (flags["discover-only"]) {
      report = await cdp.invoke("img_discovery_report", {
        includeSamp: flags["include-samp"],
        includeUnreferenced: flags["include-unreferenced"],
      });
    } else {
      reportBefore = await cdp.invoke("img_discovery_report", {
        includeSamp: flags["include-samp"],
        includeUnreferenced: flags["include-unreferenced"],
      });
      ideDiscovery = await cdp.invoke("ide_discover", { path: flags["gta-dat"] });
      for (const file of ideDiscovery.files ?? []) {
        assertNoForbiddenPath("file IDE discovery", file.path);
      }
      selectedIdePaths = (ideDiscovery.files ?? [])
        .filter((f) => f.exists && IDE_CATEGORIES.has(f.category))
        .map((f) => f.path);
      selectedImgPaths = archives
        .filter((a) => a.exists && (flags["rescan-all"] || !a.scanned))
        .map((a) => a.path);
      console.log(
        `discovery: ${archives.length} arsip (${archives.filter((a) => a.exists).length} ada, ` +
          `${archives.filter((a) => a.scanned).length} sudah di-scan); ` +
          `scan ${selectedImgPaths.length} arsip, re-impor ${selectedIdePaths.length} IDE ` +
          `(kategori ${[...IDE_CATEGORIES].join("/")})`,
      );
      batch = await cdp.invoke("img_scan_batch", {
        imgPaths: selectedImgPaths,
        idePaths: selectedIdePaths,
        includeSamp: flags["include-samp"],
        includeUnreferenced: flags["include-unreferenced"],
      });
      report = batch.report;
      errors =
        batch.scans.filter((s) => !s.ok).length +
        batch.ideImports.filter((s) => !s.ok).length +
        (batch.stoppedBeforeIde ? 1 : 0);
      for (const s of batch.scans) {
        console.log(
          s.ok
            ? `scan ok   ${s.path}: ${s.summary?.entriesAccepted ?? "?"} entry`
            : `scan GAGAL ${s.path}: ${s.error}`,
        );
      }
      for (const s of batch.ideImports) {
        console.log(
          s.ok
            ? `impor ok  ${s.path}: ${s.summary?.modelsImported ?? "?"} model`
            : `impor GAGAL ${s.path}: ${s.error}`,
        );
      }
    }

    const full = {
      generatedAt: new Date().toISOString(),
      gtaDat: flags["gta-dat"],
      flags: {
        includeSamp: flags["include-samp"],
        includeUnreferenced: flags["include-unreferenced"],
        discoverOnly: flags["discover-only"],
        scanAll: flags["scan-all"],
        rescanAll: flags["rescan-all"],
      },
      ideCategoriesIncluded: [...IDE_CATEGORIES],
      discovery,
      ideDiscovery,
      selectedImgPaths,
      selectedIdePaths,
      reportBefore,
      batch,
      report,
      errorCount: errors,
    };

    const jsonPath = writeJson(resolve(VALIDATION_DIR, "img-discovery.json"), full);
    const mdPath = resolve(REPO_ROOT, "IMG_DISCOVERY_REPORT.md");
    writeFileSync(mdPath, buildMarkdown(full));

    console.log(
      JSON.stringify(
        {
          archivesDiscovered: archives.length,
          archivesExisting: archives.filter((a) => a.exists).length,
          archivesScannedBefore: archives.filter((a) => a.scanned).length,
          selectedForScan: selectedImgPaths.length,
          ideSelected: selectedIdePaths.length,
          discoverOnly: flags["discover-only"],
          errors,
          coverageStale: report?.coverageStale ?? discovery.coverageStale,
          dffResolved: report?.dffResolved,
          dffMissing: report?.dffMissing,
          txdResolved: report?.txdResolved,
          txdMissing: report?.txdMissing,
          newlyResolved: report?.newlyResolved?.length ?? 0,
          missingTotal: report?.missingTotal,
          nameConflictTotal: report?.nameConflictTotal,
          json: jsonPath,
          markdown: mdPath,
        },
        null,
        2,
      ),
    );
    return errors > 0 ? 1 : 0;
  } finally {
    cdp.close();
  }
});
