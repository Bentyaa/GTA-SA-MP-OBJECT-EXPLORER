// Phase 5 — IDE catalogue coverage report (Windows, via CDP).
//
// Discovers IDE files from gta.dat (ide_discover), imports each existing file
// in the map/core/gameplay categories (import_ide_file, one by one; a failure
// on one file is recorded and the rest continue), then reads ide_coverage and
// writes validation/ide-coverage.json + IDE_COVERAGE_REPORT.md.
//
// GTA assets are only read by the backend; this script never touches them.
//
// Usage:
//   node scripts/ide-coverage-report.mjs [--gta-dat <path>] [--include-samp]
//                                        [--include-unreferenced] [--no-import]
//
// Exit codes: 0 ok · 1 at least one import error · 2 prerequisite missing
// (CDP unreachable / bad arguments; no report written).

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

const USAGE = `ide-coverage-report.mjs — laporan cakupan katalog IDE Phase 5 (CDP)

Usage:
  node scripts/ide-coverage-report.mjs [flags]

Flags:
  --gta-dat <path>        Path gta.dat instalasi GTA
                          (default D:\\GTA\\GTA SAMP ORI\\data\\gta.dat, env GTA_DAT)
  --include-samp          Ikut impor kategori samp (SAMP\\SAMP.ide). Default: tidak.
  --include-unreferenced  Ikut impor file .ide kategori unreferenced. Default: dilewati.
  --no-import             Hanya discovery + coverage dari DB saat ini, tanpa impor.
${CDP_USAGE}

Kategori yang diimpor secara default: map, core, gameplay (file yang exists).
Hasil: validation/ide-coverage.json + IDE_COVERAGE_REPORT.md.
Exit 1 bila ada import error; exit 2 bila prasyarat (CDP) tidak terpenuhi.`;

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
    "no-import": { type: "boolean", default: false },
  },
  USAGE,
);

const IMPORT_CATEGORIES = new Set(["map", "core", "gameplay"]);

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
  const d = report.discovery;
  const c = report.coverage;
  const lines = [];
  lines.push("# IDE_COVERAGE_REPORT.md — Cakupan katalog IDE (Phase 5)");
  lines.push("");
  lines.push(
    `> Status: **dijalankan** ${report.generatedAt} terhadap \`${report.gtaDat}\` ` +
      `lewat CDP (aplikasi Tauri di Windows). Angka di bawah berasal dari ` +
      `\`ide_discover\` / \`import_ide_file\` / \`ide_coverage\` pada run ini.`,
  );
  lines.push("");
  lines.push("## Provenance");
  lines.push("");
  lines.push(`- Waktu run (UTC): ${report.generatedAt}`);
  lines.push(`- gta.dat: \`${report.gtaDat}\``);
  lines.push(`- Install root (discovery): \`${d.installRoot ?? "-"}\``);
  lines.push(`- Discovery id: ${d.id ?? "-"} (dibuat ${d.createdAt ?? "-"})`);
  lines.push(
    `- Flag: include-samp=${report.flags.includeSamp}, ` +
      `include-unreferenced=${report.flags.includeUnreferenced}, no-import=${report.flags.noImport}`,
  );
  lines.push("- Aset GTA hanya dibaca; tidak ada file GTA yang diubah.");
  lines.push("");
  lines.push("## Discovery");
  lines.push("");
  lines.push(`- Referensi IDE di gta.dat: ${d.totalRefs} (ditemukan ${d.foundRefs}, hilang ${d.missingRefs})`);
  lines.push(
    `- File kandidat: ${d.summary?.filesTotal ?? d.files.length} ` +
      `(ada di disk ${d.summary?.filesExisting ?? d.files.filter((f) => f.exists).length})`,
  );
  const byCat = d.summary?.filesByCategory ?? {};
  const defsByCat = d.summary?.defsByCategory ?? {};
  lines.push(
    `- Per kategori (file / definisi model ter-parse): ` +
      Object.keys(byCat).sort().map((k) => `${k} ${byCat[k]}/${defsByCat[k] ?? 0}`).join(", "),
  );
  if (d.summary?.declaredMissing?.length) {
    lines.push(`- Dideklarasikan gta.dat tapi tidak ditemukan: ${d.summary.declaredMissing.join(", ")}`);
  }
  lines.push("");
  lines.push(
    mdTable(
      ["File", "Kategori", "Declared by", "Ada", "Definisi", "Line error", "Duplikat", "Sudah diimpor (baris)"],
      d.files.map((f) => [
        f.relativePath,
        f.category,
        f.declaredBy,
        f.exists ? "ya" : "tidak",
        f.modelDefs,
        f.lineErrors,
        f.duplicateRows,
        f.imported ? `${f.importedRows}` : "belum",
      ]),
    ),
  );
  lines.push("## Impor per file");
  lines.push("");
  if (report.flags.noImport) {
    lines.push("Impor dilewati (--no-import); coverage di bawah mencerminkan DB sebelum run ini.");
    lines.push("");
  } else {
    lines.push(
      mdTable(
        ["File", "Kategori", "Hasil", "Model diimpor", "DFF/TXD/COL ter-link", "Invalid", "Duplikat ID", "Error"],
        report.imports.map((i) => [
          i.relativePath,
          i.category,
          i.skipped ? `dilewati (${i.skipReason})` : i.error ? "ERROR" : "ok",
          i.result?.modelsImported ?? "-",
          i.result ? `${i.result.dffLinked}/${i.result.txdLinked}/${i.result.colLinked}` : "-",
          i.result?.invalidLines ?? "-",
          i.result?.duplicateModelIds ?? "-",
          i.error ?? "-",
        ]),
      ),
    );
  }
  lines.push("## Coverage (DB setelah impor)");
  lines.push("");
  lines.push(`- File sumber IDE di DB: ${c.sources.length}`);
  lines.push(`- Definisi model (baris): ${c.definitions}`);
  lines.push(`- Model ID unik: ${c.uniqueModelIds} (rentang ${c.idMin ?? "-"}…${c.idMax ?? "-"})`);
  lines.push(`- Baris duplikat: ${c.duplicateRows}; Model ID duplikat (lintas/dalam file): ${c.duplicateIdsTotal}`);
  lines.push(`- Ter-link DFF ${c.dffResolved}, TXD ${c.txdResolved}, COL ${c.colResolved}`);
  lines.push(`- Missing DFF: ${c.missingDffCount} · Missing TXD: ${c.missingTxdCount} · Missing COL: ${c.missingColCount}`);
  lines.push(
    `- DFF di IMG: ${c.dffTotal}, punya baris IDE ${c.dffWithIde}, ` +
      `tanpa IDE (unresolved) ${c.unresolvedDffCount}, coverage ${Number(c.coveragePct).toFixed(2)}%`,
  );
  lines.push("");
  lines.push("### Per source");
  lines.push("");
  lines.push(
    mdTable(
      ["Source", "Baris model", "DFF", "TXD", "COL", "Scan terakhir", "Status"],
      c.sources.map((s) => [s.label || s.path, s.modelRows, s.dffResolved, s.txdResolved, s.colResolved, s.lastScanAt ?? "-", s.lastStatus ?? "-"]),
    ),
  );
  if (c.missingBySource?.length) {
    lines.push("### Missing per source");
    lines.push("");
    lines.push(
      mdTable(
        ["File", "Missing DFF", "Missing TXD", "Missing COL"],
        c.missingBySource.map((m) => [m.file, m.missingDff, m.missingTxd, m.missingCol]),
      ),
    );
  }
  if (c.duplicateIds?.length) {
    lines.push(`### Model ID duplikat (menampilkan ${c.duplicateIds.length} dari ${c.duplicateIdsTotal})`);
    lines.push("");
    lines.push(
      mdTable(
        ["Model ID", "Entri"],
        c.duplicateIds.map((dup) => [
          dup.modelId,
          dup.entries.map((e) => `${e.file} [${e.section}] ${e.modelName}`).join("; "),
        ]),
      ),
    );
  }
  const sampleTable = (title, sample, total) => {
    if (!sample?.length) return;
    lines.push(`### ${title} (sample ${sample.length} dari ${total})`);
    lines.push("");
    lines.push(
      mdTable(
        ["Model ID", "Model", "TXD", "File", "Section"],
        sample.map((m) => [m.modelId, m.modelName, m.txdName, m.file, m.section]),
      ),
    );
  };
  sampleTable("Missing DFF", c.missingDffSample, c.missingDffCount);
  sampleTable("Missing TXD", c.missingTxdSample, c.missingTxdCount);
  sampleTable("Missing COL", c.missingColSample, c.missingColCount);
  if (c.unresolvedDffSample?.length) {
    lines.push(`### DFF tanpa IDE (sample ${c.unresolvedDffSample.length} dari ${c.unresolvedDffCount})`);
    lines.push("");
    lines.push(c.unresolvedDffSample.map((n) => `- ${n}`).join("\n"));
    lines.push("");
  }
  lines.push("## Cara menjalankan ulang");
  lines.push("");
  lines.push("```powershell");
  lines.push("$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'");
  lines.push("# jalankan aplikasi Tauri, lalu:");
  lines.push("node scripts/ide-coverage-report.mjs");
  lines.push("# opsional: --include-samp untuk SAMP\\SAMP.ide, --no-import untuk laporan saja");
  lines.push("```");
  lines.push("");
  lines.push("Hasil mentah: `validation/ide-coverage.json`.");
  lines.push("");
  return lines.join("\n");
}

await runMain("ide-coverage-report", async () => {
  assertNoForbiddenPath("--gta-dat", flags["gta-dat"]);
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  try {
    const discovery = await cdp.invoke("ide_discover", { path: flags["gta-dat"] });
    const files = discovery.files ?? [];
    for (const file of files) assertNoForbiddenPath("file IDE discovery", file.path);

    const imports = [];
    let importErrors = 0;
    for (const file of files) {
      const entry = {
        path: file.path,
        relativePath: file.relativePath,
        category: file.category,
        exists: file.exists,
        skipped: false,
        skipReason: null,
        result: null,
        error: null,
      };
      const categoryAllowed =
        IMPORT_CATEGORIES.has(file.category) ||
        (file.category === "samp" && flags["include-samp"]) ||
        (file.category === "unreferenced" && flags["include-unreferenced"]);
      if (flags["no-import"]) {
        entry.skipped = true;
        entry.skipReason = "--no-import";
      } else if (!file.exists) {
        entry.skipped = true;
        entry.skipReason = "file tidak ada di disk";
      } else if (!categoryAllowed) {
        entry.skipped = true;
        entry.skipReason =
          file.category === "samp"
            ? "kategori samp (pakai --include-samp)"
            : file.category === "unreferenced"
              ? "kategori unreferenced (pakai --include-unreferenced)"
              : `kategori ${file.category} tidak diimpor`;
      } else {
        try {
          entry.result = await cdp.invoke("import_ide_file", { path: file.path });
          console.log(
            `impor ok  ${file.relativePath}: ${entry.result.modelsImported} model, ` +
              `link DFF/TXD/COL ${entry.result.dffLinked}/${entry.result.txdLinked}/${entry.result.colLinked}`,
          );
        } catch (error) {
          entry.error = String(error?.message ?? error);
          importErrors += 1;
          console.error(`impor GAGAL ${file.relativePath}: ${entry.error} (lanjut ke file berikutnya)`);
        }
      }
      imports.push(entry);
    }

    const coverage = await cdp.invoke("ide_coverage", {});

    const report = {
      generatedAt: new Date().toISOString(),
      gtaDat: flags["gta-dat"],
      flags: {
        includeSamp: flags["include-samp"],
        includeUnreferenced: flags["include-unreferenced"],
        noImport: flags["no-import"],
      },
      discovery,
      imports,
      importErrorCount: importErrors,
      coverage,
    };

    const jsonPath = writeJson(resolve(VALIDATION_DIR, "ide-coverage.json"), report);
    const mdPath = resolve(REPO_ROOT, "IDE_COVERAGE_REPORT.md");
    writeFileSync(mdPath, buildMarkdown(report));

    console.log(
      JSON.stringify(
        {
          filesDiscovered: files.length,
          filesExisting: files.filter((f) => f.exists).length,
          imported: imports.filter((i) => i.result).length,
          skipped: imports.filter((i) => i.skipped).length,
          importErrors,
          definitions: coverage.definitions,
          uniqueModelIds: coverage.uniqueModelIds,
          duplicateIdsTotal: coverage.duplicateIdsTotal,
          missingDff: coverage.missingDffCount,
          missingTxd: coverage.missingTxdCount,
          missingCol: coverage.missingColCount,
          unresolvedDff: coverage.unresolvedDffCount,
          coveragePct: coverage.coveragePct,
          json: jsonPath,
          markdown: mdPath,
        },
        null,
        2,
      ),
    );
    return importErrors > 0 ? 1 : 0;
  } finally {
    cdp.close();
  }
});
