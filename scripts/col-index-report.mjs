// Phase 6 (P6-2) + Phase 7 (P7-1a/1d) — COL content index report (Windows, CDP).
//
// Flow: col_link_report (before) -> backfill_col_index -> relink_col_relations
// -> col_link_report (after) -> validation/col-index.json + COL_INDEX_REPORT.md.
// Backfill reads each .col entry at the offset/size the IMG scan recorded
// (no full rescan); relink recomputes COL relations from the index (no IDE
// re-import needed, though re-import also works). Both are idempotent.
// GTA assets are only read; the app database changes (index + relations).
// Scenes are never touched. --report-only performs no mutation.
// P7-1a: indexing validates every model body; resolved counts body-valid
// only and links are reported as the pair (body-valid, header-only) plus
// malformed against the Phase 6 baseline of 10,662 header-counted links.
// P7-1d: one corrupt header is a per-model malformed row, the COL entry
// size limit is a single stated 64 MiB everywhere, and backfill holds
// one entry payload in memory at a time.
//
// Usage:
//   node scripts/col-index-report.mjs [--report-only] [--skip-relink]
//     [--model <entry.dff>] [--gta-dat <path>]
//
// --model measures model_details for one DFF before/after (index path vs
// legacy scan) and records its provenance. --gta-dat refreshes the IDE
// discovery snapshot first so the opt-in classification can be checked.
//
// Exit codes: 0 ok · 1 validation problem (backfill failures, or COL link
// still 0 with definitions present; report still written) · 2 prerequisite
// missing (CDP unreachable / bad arguments; no report written).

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

const USAGE = `col-index-report.mjs — indeks isi COL + relasi aset P6-2/P7-1a (CDP)

Usage:
  node scripts/col-index-report.mjs [flags]

Flags:
  --report-only     Hanya laporan sebelum (tanpa backfill/relink, DB tidak berubah).
  --skip-relink     Backfill saja; relasi COL baru terhitung setelah re-impor IDE.
  --model <dff>     Entry DFF contoh, mis. bar_gatebar01.dff: ukur model_details
                    sebelum/sesudah + catat provenance-nya.
  --gta-dat <path>  Segarkan snapshot discovery IDE dari gta.dat ini dulu
                    (untuk klasifikasi opt-in DFF tanpa IDE).
${CDP_USAGE}

Default: laporan sebelum -> backfill indeks COL -> relink relasi COL ->
laporan sesudah. Hasil: validation/col-index.json + COL_INDEX_REPORT.md.
Exit 1 bila ada entry gagal di-backfill atau link COL tetap 0 padahal ada
definisi IDE; exit 2 bila prasyarat (CDP) tidak terpenuhi dan tidak ada
laporan yang ditulis.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    "report-only": { type: "boolean", default: false },
    "skip-relink": { type: "boolean", default: false },
    model: { type: "string", default: "" },
    "gta-dat": { type: "string", default: "", env: "GTA_DAT" },
  },
  USAGE,
);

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

function countsText(map) {
  const entries = Object.entries(map ?? {}).sort((a, b) => b[1] - a[1]);
  return entries.length ? entries.map(([k, v]) => `${k} ${v}`).join(" · ") : "-";
}

function pairText(r) {
  if (!r) return "-";
  const bodyValid = r.colLinkBodyValid ?? r.colResolved ?? 0;
  const headerOnly = r.colLinkHeaderOnly ?? 0;
  const malformed = r.colLinkMalformed ?? 0;
  const baseline = r.phase6BaselineColLink ?? 10662;
  return (
    `(body-valid, header-saja) = (${bodyValid}, ${headerOnly}) + malformed ${malformed}; ` +
    `baseline Phase 6 ${baseline} (body-valid ${bodyValid - baseline}, pasangan ${bodyValid + headerOnly - baseline})`
  );
}

function reportSection(title, r) {
  if (!r) return [`## ${title}`, "", "Tidak dijalankan.", ""];
  const lines = [`## ${title}`, ""];
  lines.push(
    `- Indeks COL: **${r.indexModels} model** dari ${r.colEntriesIndexed}/${r.colEntriesTotal} entry .col` +
      `${r.indexEmpty ? " (**KOSONG**)" : ""}; per magic: ${countsText(r.byMagic)}; ` +
      `body-valid ${r.indexBodyValidModels ?? "-"}, header-saja ${r.indexHeaderOnlyModels ?? "-"}, ` +
      `malformed ${r.indexMalformedModels ?? "-"} (unsupported ${r.unsupportedIndexedModels}); ` +
      `status entry: ${countsText(r.colEntryStatusCounts)}; batas entry COL ${r.colEntryByteLimit ?? 64 * 1024 * 1024} byte (64 MiB, tunggal P7-1d)`,
  );
  lines.push(
    `- Link COL live: **${pairText(r)}** dari ${r.definitions} definisi; ` +
      `resolved tersimpan ${r.colResolved}, unresolved ${r.colUnresolved}`,
  );
  lines.push(`- Tingkat resolusi COL: ${countsText(r.byResolution)}`);
  lines.push(`- Unresolved per alasan: ${countsText(r.unresolvedByReason)}`);
  lines.push(`- Tingkat resolusi TXD (relasi beku): ${countsText(r.txdByResolution)}`);
  lines.push("");
  lines.push("### Arsip COL terindeks");
  lines.push("");
  lines.push(
    mdTable(
      ["Arsip", "Entry .col", "Terindeks", "Model", "Body-valid", "Header-saja", "Malformed", "Unsupported"],
      (r.archives ?? []).map((a) => [
        a.archiveLabel || a.archivePath,
        a.colEntries,
        a.colEntriesIndexed,
        a.modelsIndexed,
        a.bodyValidModels ?? "-",
        a.headerOnlyModels ?? "-",
        a.malformedModels ?? "-",
        a.unsupportedModels,
      ]),
    ),
  );
  const sample = (label, rows) => {
    if (!rows?.length) return;
    lines.push(`### ${label} (sample ${rows.length})`);
    lines.push("");
    lines.push(
      mdTable(
        ["Model ID", "Model", "IDE", "Resolusi", "Provenance"],
        rows.slice(0, 20).map((c) => [
          c.modelId,
          c.modelName,
          `${c.ideFile}:${c.lineNo} (${c.section})`,
          c.resolution,
          c.provenance,
        ]),
      ),
    );
  };
  sample(`Konflik nama-vs-ID (total ${r.conflictTotal})`, r.conflictSample);
  sample("Header-saja (belum divalidasi body-nya)", r.headerOnlySample);
  sample("Malformed (header/body korup, termasuk known-corrupt)", r.malformedSample);
  sample("Unsupported (COL4)", r.unsupportedSample);
  sample("Tidak ada di indeks", r.notInIndexSample);

  const u = r.unresolvedDff;
  lines.push(`### DFF tanpa definisi IDE: ${u.total} (klasifikasi saja, tanpa pemberian Model ID)`);
  lines.push("");
  lines.push(
    `- Per kelas: ${countsText(u.byClass)} · pemeriksaan opt-in: ${u.optInCheck} ` +
      `(file diperiksa ${u.optInFilesChecked}, tidak terbaca ${u.optInFilesUnreadable})` +
      `${u.itemsTruncated ? " · daftar item terpotong di JSON" : ""}`,
  );
  lines.push("");
  lines.push(
    mdTable(
      ["DFF", "Arsip", "Kelas", "Detail"],
      (u.items ?? [])
        .slice(0, 60)
        .map((i) => [i.entryName, (i.archives ?? []).join(", "), i.classification, i.detail]),
    ),
  );
  if ((u.items ?? []).length > 60) {
    lines.push(`_(menampilkan 60 dari ${u.items.length}; lengkap di JSON)_`);
    lines.push("");
  }
  return lines;
}

function buildMarkdown(report) {
  const lines = [];
  lines.push("# COL_INDEX_REPORT.md — Indeks isi COL & relasi aset (P6-2, status body P7-1a)");
  lines.push("");
  lines.push(
    `> Status: **dijalankan** ${report.generatedAt} lewat CDP (aplikasi Tauri di Windows). ` +
      "Aset GTA hanya dibaca dan tidak diubah; " +
      (report.flags.reportOnly
        ? "run ini --report-only, database aplikasi tidak berubah. "
        : "database aplikasi berubah (indeks COL + relasi COL dihitung ulang). ") +
      "Scene tidak disentuh.",
  );
  lines.push("");
  lines.push("## Provenance");
  lines.push("");
  lines.push(`- Waktu run (UTC): ${report.generatedAt}`);
  lines.push(
    `- Flag: report-only=${report.flags.reportOnly}, skip-relink=${report.flags.skipRelink}, ` +
      `model=${report.flags.model || "-"}, gta-dat=${report.flags.gtaDat || "-"}`,
  );
  if (report.backfill) {
    const b = report.backfill;
    lines.push(
      `- Backfill: ${b.modelsIndexed} model dari ${b.colEntriesIndexed}/${b.colEntriesChecked} entry .col ` +
        `(body-valid ${b.bodyValidModels ?? "-"}, header-saja ${b.headerOnlyModels ?? "-"}, malformed ${b.malformedModels ?? "-"}), ` +
        `gagal ${b.colEntriesFailed}, unsupported ${b.unsupportedModels}, per magic ${countsText(b.byMagic)}, ` +
        `status entry ${countsText(b.entryStatusCounts)}, batas ${b.colEntryByteLimit ?? 64 * 1024 * 1024} byte, ${b.durationMs} ms`,
    );
    for (const e of b.errors ?? []) lines.push(`  - error backfill: ${e}`);
  }
  if (report.relink) {
    const s = report.relink;
    lines.push(
      `- Relink: link COL body-valid ${s.colResolvedBefore} → ${s.colResolvedAfter} dari ${s.definitions} definisi; ` +
        `pasangan (body-valid, header-saja) = (${s.colLinkBodyValid ?? s.colResolvedAfter}, ${s.colLinkHeaderOnly ?? 0}) ` +
        `+ malformed ${s.colLinkMalformed ?? 0} terhadap baseline Phase 6 ${s.phase6BaselineColLink ?? 10662} ` +
        `(pasangan ${s.colLinkPairDeltaVsBaseline ?? "-"}); ` +
        `konflik ${s.conflicts}, unsupported ${s.unsupported}, tidak di indeks ${s.notInIndex}, ${s.durationMs} ms`,
    );
  }
  lines.push("");
  lines.push(...reportSection("Laporan sebelum", report.before));
  if (report.after) lines.push(...reportSection("Laporan sesudah", report.after));

  if (report.modelSample) {
    const m = report.modelSample;
    lines.push(`## Contoh model_details: ${m.entryName}`);
    lines.push("");
    lines.push(
      `- Waktu model_details: sebelum ${m.beforeMs ?? "-"} ms, sesudah ${m.afterMs ?? "-"} ms ` +
        "(sebelum bisa memakai scan header legacy bila indeks kosong; sesudah harus jalur indeks)",
    );
    const d = m.after ?? m.before;
    if (d) {
      lines.push(
        `- Model ID ${d.modelId ?? "-"} · IDE ${d.ideFile ?? "-"} section ${d.section ?? "-"} baris ${d.ideLineNo ?? "-"} ` +
          `(${d.ideDefinitions} definisi senama)`,
      );
      lines.push(`- DFF: ${d.entryName} di ${d.dffArchiveLabel ?? "-"} (${d.dffArchive ?? "-"})`);
      lines.push(
        `- TXD: ${d.txdName ?? "-"} di ${d.txdArchiveLabel ?? "-"} · tingkat ${d.txdResolution ?? "-"}`,
      );
      lines.push(
        `- COL: ${d.colEntry ?? "-"} di ${d.colArchiveLabel ?? "-"} · resolusi ${d.colResolution ?? "-"} · ` +
          `model ${d.colModelName ?? "-"} header #${d.colHeaderModelId ?? "-"} ${d.colMagic ?? ""} ${d.colBodyStatus ?? ""}`,
      );
      if (d.colProvenance) lines.push(`- Provenance COL: ${d.colProvenance}`);
      if (d.colConflict) lines.push(`- **Konflik COL:** ${d.colConflict}`);
    }
    lines.push("");
    lines.push(
      "Screenshot provenance: buka model ini di 3D Viewer, periksa blok Provenance + Collision " +
        "di Inspector, lalu screenshot manual dan kirim balik bersama JSON ini.",
    );
    lines.push("");
  }

  lines.push("## Cara menjalankan ulang");
  lines.push("");
  lines.push("```powershell");
  lines.push("$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'");
  lines.push("# jalankan aplikasi Tauri, lalu:");
  lines.push("node scripts/col-index-report.mjs --model <entry.dff> --gta-dat \"D:\\...\\data\\gta.dat\"");
  lines.push("# opsional: --report-only (tanpa mutasi), --skip-relink (backfill saja)");
  lines.push("```");
  lines.push("");
  lines.push("Hasil mentah: `validation/col-index.json`.");
  lines.push("");
  return lines.join("\n");
}

async function timedModelDetails(cdp, entryName) {
  const started = Date.now();
  const details = await cdp.invoke("model_details", { entryName });
  return { details, ms: Date.now() - started };
}

await runMain("col-index-report", async () => {
  assertNoForbiddenPath("--gta-dat", flags["gta-dat"]);
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  try {
    let ideDiscovery = null;
    if (flags["gta-dat"]) {
      ideDiscovery = await cdp.invoke("ide_discover", { path: flags["gta-dat"] });
      for (const file of ideDiscovery.files ?? []) {
        assertNoForbiddenPath("file IDE discovery", file.path);
      }
      console.log(
        `discovery IDE disegarkan: ${ideDiscovery.files?.length ?? 0} file kandidat (snapshot #${ideDiscovery.id})`,
      );
    }

    const before = await cdp.invoke("col_link_report");
    console.log(
      `sebelum: indeks ${before.indexModels} model, link COL ${pairText(before)}/${before.definitions} definisi, ` +
        `konflik ${before.conflictTotal}, DFF tanpa IDE ${before.unresolvedDff.total}`,
    );

    let modelBefore = null;
    let modelBeforeMs = null;
    if (flags.model) {
      const timed = await timedModelDetails(cdp, flags.model);
      modelBefore = timed.details;
      modelBeforeMs = timed.ms;
      console.log(
        `model_details sebelum: ${flags.model} ${modelBeforeMs} ms, COL ${modelBefore.colEntry ?? "-"} ` +
          `(${modelBefore.colResolution ?? "-"})`,
      );
    }

    let backfill = null;
    let relink = null;
    let after = null;
    let errors = 0;
    if (!flags["report-only"]) {
      backfill = await cdp.invoke("backfill_col_index");
      console.log(
        `backfill: ${backfill.modelsIndexed} model dari ${backfill.colEntriesIndexed}/${backfill.colEntriesChecked} entry .col ` +
          `(body-valid ${backfill.bodyValidModels ?? "-"}, header-saja ${backfill.headerOnlyModels ?? "-"}, malformed ${backfill.malformedModels ?? "-"}), ` +
          `gagal ${backfill.colEntriesFailed}, ${backfill.durationMs} ms`,
      );
      for (const e of backfill.errors ?? []) console.log(`  error: ${e}`);
      errors += backfill.colEntriesFailed;
      if (backfill.colEntriesChecked > 0 && backfill.modelsIndexed === 0) errors += 1;

      if (!flags["skip-relink"]) {
        relink = await cdp.invoke("relink_col_relations");
        console.log(
          `relink: link COL body-valid ${relink.colResolvedBefore} -> ${relink.colResolvedAfter}/${relink.definitions} ` +
            `(header-saja ${relink.colLinkHeaderOnly ?? 0}, malformed ${relink.colLinkMalformed ?? 0}, baseline ${relink.phase6BaselineColLink ?? 10662}), ` +
            `konflik ${relink.conflicts}, unsupported ${relink.unsupported}, tidak di indeks ${relink.notInIndex}`,
        );
      }
      after = await cdp.invoke("col_link_report");
      console.log(
        `sesudah: indeks ${after.indexModels} model, link COL ${pairText(after)}/${after.definitions} definisi, ` +
          `konflik ${after.conflictTotal}, DFF tanpa IDE ${after.unresolvedDff.total} ` +
          `(${countsText(after.unresolvedDff.byClass)})`,
      );
      if (
        after.definitions > 0 &&
        (after.colLinkBodyValid ?? after.colResolved) === 0 &&
        (after.colLinkHeaderOnly ?? 0) === 0 &&
        !flags["skip-relink"]
      ) {
        console.log("PERINGATAN: link COL body-valid+header-saja tetap 0 padahal ada definisi IDE");
        errors += 1;
      }
    }

    let modelAfter = null;
    let modelAfterMs = null;
    if (flags.model && !flags["report-only"]) {
      const timed = await timedModelDetails(cdp, flags.model);
      modelAfter = timed.details;
      modelAfterMs = timed.ms;
      console.log(
        `model_details sesudah: ${flags.model} ${modelAfterMs} ms, COL ${modelAfter.colEntry ?? "-"} ` +
          `di ${modelAfter.colArchiveLabel ?? "-"} (${modelAfter.colResolution ?? "-"})`,
      );
    }

    const full = {
      generatedAt: new Date().toISOString(),
      flags: {
        reportOnly: flags["report-only"],
        skipRelink: flags["skip-relink"],
        model: flags.model,
        gtaDat: flags["gta-dat"],
      },
      ideDiscovery,
      before,
      backfill,
      relink,
      after,
      modelSample: flags.model
        ? {
            entryName: flags.model,
            before: modelBefore,
            beforeMs: modelBeforeMs,
            after: modelAfter,
            afterMs: modelAfterMs,
          }
        : null,
      errorCount: errors,
    };

    const jsonPath = writeJson(resolve(VALIDATION_DIR, "col-index.json"), full);
    const mdPath = resolve(REPO_ROOT, "COL_INDEX_REPORT.md");
    writeFileSync(mdPath, buildMarkdown(full));

    console.log(
      JSON.stringify(
        {
          indexModelsBefore: before.indexModels,
          indexModelsAfter: after?.indexModels ?? null,
          colResolvedBefore: before.colResolved,
          colResolvedAfter: after?.colResolved ?? null,
          colLinkPairBefore: pairText(before),
          colLinkPairAfter: after ? pairText(after) : null,
          definitions: (after ?? before).definitions,
          conflicts: (after ?? before).conflictTotal,
          unresolvedByReason: (after ?? before).unresolvedByReason,
          unresolvedDff: (after ?? before).unresolvedDff.total,
          unresolvedDffByClass: (after ?? before).unresolvedDff.byClass,
          errors,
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
