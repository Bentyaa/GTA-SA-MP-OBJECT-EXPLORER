// Phase 6 (P6-3) — Model ID resolver + precedence report (Windows, CDP).
//
// Flow: resolver_report + col_link_report + ide_coverage (before)
// -> relink_col_relations (name-first COL relations; no IDE re-import
// needed) -> same three reports (after) -> resolver_report again
// (determinism check) -> validation/resolver.json + RESOLVER_REPORT.md.
//
// What it proves on real assets:
// * COL conflicts left after name-first (target 0; former conflicts
//   resolve at the name tier with the header discrepancy recorded),
// * COL link before/after,
// * every duplicate Model ID (86 expected) with winner + deciding
//   factor + losers still stored,
// * the 6 known cross-archive entry-name conflicts with winner + reason,
// * coverage numbers baseline vs after.
//
// --gta-dat refreshes the IDE discovery snapshot first (category +
// discovery-order evidence). --report-only mutates nothing (stored COL
// relations may then still show P6-2 conflicts; that is reported, and
// the live name-first summary shows the resolver outcome regardless).
//
// Exit codes: 0 ok · 1 validation problem (report still written) ·
// 2 prerequisite missing (CDP unreachable, no IDE definitions, empty
// COL index, bad arguments; no report written).

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  PrereqError,
  REPO_ROOT,
  VALIDATION_DIR,
  connectCdp,
  parseFlags,
  runMain,
  writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPath } from "./lib-guard.mjs";

const USAGE = `resolver-report.mjs — resolver Model ID + precedence Phase 6 P6-3 (CDP)

Usage:
  node scripts/resolver-report.mjs [flags]

Flags:
  --report-only     Hanya laporan (tanpa relink, DB tidak berubah).
  --skip-relink     Sama seperti --report-only untuk relasi COL tersimpan.
  --gta-dat <path>  Segarkan snapshot discovery IDE dari gta.dat ini dulu
                    (bukti kategori + urutan discovery).
${CDP_USAGE}

Default: laporan sebelum -> relink COL nama-dulu -> laporan sesudah ->
cek determinisme. Hasil: validation/resolver.json + RESOLVER_REPORT.md.
Exit 1 bila konflik COL tersisa > 0 setelah relink, keputusan duplikat
tidak lengkap, bentrok nama yang dikenal hilang, atau determinisme
gagal; exit 2 bila prasyarat tidak terpenuhi (CDP, definisi IDE kosong,
indeks COL kosong) dan tidak ada laporan yang ditulis.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    "report-only": { type: "boolean", default: false },
    "skip-relink": { type: "boolean", default: false },
    "gta-dat": { type: "string", default: "", env: "GTA_DAT" },
  },
  USAGE,
);

// The 6 cross-archive conflicts proven in P6-1 (gta_int vs gta3,
// player vs gta3). Missing one means an archive is not scanned or the
// data changed; reported as a validation problem with the reason.
const EXPECTED_ENTRY_CONFLICTS = [
  "barrier.txd",
  "changeme.txd",
  "kbmiscfrn1.txd",
  "lawest1.txd",
  "coach.dff",
  "coach.txd",
];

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

function defText(d) {
  return `${d.modelName} (${d.fileName}:${d.lineNo}, ${d.category}, relasi ${d.completeness}/3${d.relationsStale ? " BASI/stale" : ""})`;
}

function snapshotSection(title, snap) {
  if (!snap) return [`## ${title}`, "", "Tidak dijalankan.", ""];
  const r = snap.resolver;
  const c = snap.col;
  const cov = snap.coverage;
  const lines = [`## ${title}`, ""];
  lines.push(`- Bukti resolver: ${r.evidence.note}`);
  lines.push(
    `- Kategori relasi frozen basi (P7-1c): ${
      r.evidence.staleCategories?.length ? r.evidence.staleCategories.join(", ") : "tidak ada"
    }`,
  );
  lines.push(
    `- Kategori definisi: ${countsText(r.evidence.definitionsByCategory)} ` +
      `(sumber bukti: ${countsText(r.evidence.categorySources)})`,
  );
  lines.push(
    `- Coverage: definisi ${cov.definitions}, Model ID unik ${cov.uniqueModelIds}, ` +
      `DFF ${cov.dffResolved}, TXD ${cov.txdResolved}, COL ${cov.colResolved}; ` +
      `duplikat Model ID ${cov.duplicateIdsTotal} (${cov.duplicateRows} baris)`,
  );
  lines.push(
    `- COL tersimpan: link ${c.colResolved}/${c.definitions}, tingkat ${countsText(c.byResolution)}, ` +
      `konflik tersisa ${c.conflictTotal}; indeks body-valid ${c.indexBodyValidModels ?? "-"}, ` +
      `header-saja ${c.indexHeaderOnlyModels ?? "-"}, malformed ${c.indexMalformedModels ?? "-"}`,
  );
  lines.push(
    `- COL live nama-dulu (dihitung ulang dari indeks): pasangan (body-valid, header-saja) = ` +
      `(${r.colLive.bodyValid ?? r.colLive.resolved}, ${r.colLive.headerOnly ?? 0}) + malformed ${r.colLive.malformed ?? 0} ` +
      `dari ${r.colLive.definitions} definisi terhadap baseline Phase 6 ${r.colLive.phase6BaselineColLink ?? 10662} ` +
      `(body-valid ${r.colLive.bodyValidDeltaVsBaseline ?? "-"}, pasangan ${r.colLive.pairDeltaVsBaseline ?? "-"}), ` +
      `tingkat ${countsText(r.colLive.byStatus)}, selisih header ${r.colLive.headerMismatch}, ` +
      `ID menunjuk model lain ${r.colLive.idPointsElsewhere}, nama multi-model ${r.colLive.nameMultipleDistinct}, ` +
      `unsupported ${r.colLive.unsupported}, tidak di indeks ${r.colLive.notInIndex}`,
  );
  lines.push(
    `- Keputusan duplikat: ${r.duplicateDecisions.length}/${r.duplicateIdsTotal} tercatat, ` +
      `faktor penentu: ${countsText(r.decidingFactors)}`,
  );
  lines.push(`- Bentrok nama antar-arsip: ${r.entryConflictTotal}`);
  lines.push("");
  return lines;
}

function buildMarkdown(report) {
  const lines = [];
  lines.push("# RESOLVER_REPORT.md — Model ID resolver & precedence (Phase 6 P6-3)");
  lines.push("");
  lines.push(
    `> Status: **dijalankan** ${report.generatedAt} lewat CDP (aplikasi Tauri di Windows). ` +
      "Aset GTA hanya dibaca dan tidak diubah; " +
      (report.flags.reportOnly || report.flags.skipRelink
        ? "run ini tanpa relink, database aplikasi tidak berubah. "
        : "database aplikasi berubah hanya pada relasi COL (relink nama-dulu). ") +
      "Definisi duplikat dan entry kalah tidak dihapus; scene tidak disentuh.",
  );
  lines.push("");
  lines.push("## Aturan (keputusan Bent)");
  lines.push("");
  lines.push(
    "1. COL nama-dulu: nama model cocok persis di indeks COL dipakai walau header ID " +
      "berbeda (selisih tercatat); header ID hanya bila nama tidak ketemu.",
  );
  lines.push(
    "2. Duplikat Model ID / bentrok nama antar-arsip: (a) kategori IDE " +
      "map/core/gameplay di atas samp/unreferenced, (b) kelengkapan relasi " +
      "DFF/TXD/COL, (c) urutan discovery gta.dat, (d) penentu stabil file+baris " +
      "(entry: path arsip+index). Yang kalah tetap tersimpan dan terlihat.",
  );
  lines.push("");
  lines.push("## Provenance");
  lines.push("");
  lines.push(`- Waktu run (UTC): ${report.generatedAt}`);
  lines.push(
    `- Flag: report-only=${report.flags.reportOnly}, skip-relink=${report.flags.skipRelink}, ` +
      `gta-dat=${report.flags.gtaDat || "-"}`,
  );
  if (report.relink) {
    const s = report.relink;
    lines.push(
      `- Relink: link COL body-valid ${s.colResolvedBefore} → ${s.colResolvedAfter} dari ${s.definitions} definisi ` +
        `(header-saja ${s.colLinkHeaderOnly ?? 0}, malformed ${s.colLinkMalformed ?? 0}, baseline Phase 6 ${s.phase6BaselineColLink ?? 10662}); ` +
        `konflik tersisa ${s.conflicts}, selisih header ${s.headerMismatch}, ` +
        `ID menunjuk model lain ${s.idPointsElsewhere}, nama multi-model ${s.nameMultipleDistinct}, ` +
        `unsupported ${s.unsupported}, tidak di indeks ${s.notInIndex}, ${s.durationMs} ms`,
    );
  }
  lines.push(
    `- Determinisme: resolver_report dijalankan dua kali dari keadaan sama, ` +
      `keputusan ${report.determinism.identical ? "**identik**" : "**BERBEDA**"} ` +
      `(${report.determinism.duplicateDecisions} keputusan duplikat, ` +
      `${report.determinism.entryConflicts} bentrok entry dibandingkan)`,
  );
  for (const problem of report.problems) lines.push(`- **Masalah:** ${problem}`);
  lines.push("");
  lines.push(...snapshotSection("Baseline (sebelum)", report.before));
  if (report.after) lines.push(...snapshotSection("Sesudah", report.after));

  const final = report.after ?? report.before;
  lines.push("## Keputusan duplikat Model ID (semua)");
  lines.push("");
  lines.push(
    mdTable(
      ["Model ID", "Pemenang", "Faktor", "Yang kalah (tetap tersimpan)", "Alasan"],
      final.resolver.duplicateDecisions.map((d) => [
        d.modelId,
        defText(d.chosen),
        d.decidingFactor,
        d.losers.map(defText).join("; "),
        d.reason,
      ]),
    ),
  );
  lines.push("## Bentrok nama entry antar-arsip (semua)");
  lines.push("");
  lines.push(
    mdTable(
      ["Entry", "Pemenang", "Faktor", "Kandidat lain", "Alasan"],
      final.resolver.entryConflicts.map((d) => [
        d.name,
        `${d.chosen.archiveLabel} (${d.chosen.archivePath})`,
        d.decidingFactor,
        d.losers.map((l) => l.archiveLabel).join(", "),
        d.reason,
      ]),
    ),
  );
  lines.push("## Cara menjalankan ulang");
  lines.push("");
  lines.push("```powershell");
  lines.push("$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'");
  lines.push("# jalankan aplikasi Tauri, lalu:");
  lines.push('node scripts/resolver-report.mjs --gta-dat "D:\\...\\data\\gta.dat"');
  lines.push("# opsional: --report-only (tanpa mutasi)");
  lines.push("```");
  lines.push("");
  lines.push("Hasil mentah: `validation/resolver.json`.");
  lines.push("");
  return lines.join("\n");
}

async function takeSnapshot(cdp) {
  const [resolver, col, coverage] = [
    await cdp.invoke("resolver_report"),
    await cdp.invoke("col_link_report"),
    await cdp.invoke("ide_coverage"),
  ];
  return { resolver, col, coverage };
}

await runMain("resolver-report", async () => {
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

    const before = await takeSnapshot(cdp);
    // Prerequisites: without P6-1/P6-2 data there is nothing honest to
    // report; exit 2 and write nothing.
    if (before.coverage.definitions === 0) {
      throw new PrereqError(
        "belum ada definisi IDE di database; jalankan discovery + impor IDE (P6-1) dulu. " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    if (before.col.indexEmpty || before.col.indexModels === 0) {
      throw new PrereqError(
        "indeks COL kosong; jalankan backfill indeks COL (P6-2) dulu. " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    console.log(
      `sebelum: definisi ${before.coverage.definitions}, duplikat ${before.resolver.duplicateIdsTotal}, ` +
        `link COL tersimpan ${before.col.colResolved}, konflik tersisa ${before.col.conflictTotal}, ` +
        `live nama-dulu resolved ${before.resolver.colLive.resolved} ` +
        `(selisih header ${before.resolver.colLive.headerMismatch})`,
    );

    let relink = null;
    let after = null;
    const problems = [];
    if (!flags["report-only"] && !flags["skip-relink"]) {
      relink = await cdp.invoke("relink_col_relations");
      console.log(
        `relink: link COL body-valid ${relink.colResolvedBefore} -> ${relink.colResolvedAfter}/${relink.definitions} ` +
          `(header-saja ${relink.colLinkHeaderOnly ?? 0}, malformed ${relink.colLinkMalformed ?? 0}), ` +
          `konflik tersisa ${relink.conflicts}, selisih header ${relink.headerMismatch}`,
      );
      after = await takeSnapshot(cdp);
      console.log(
        `sesudah: link COL tersimpan ${after.col.colResolved}, konflik tersisa ${after.col.conflictTotal}, ` +
          `duplikat ${after.resolver.duplicateIdsTotal}, bentrok entry ${after.resolver.entryConflictTotal}`,
      );
    }

    const final = after ?? before;

    // Determinism: same state must produce byte-identical decisions.
    const again = await cdp.invoke("resolver_report");
    const decisionsOf = (r) =>
      JSON.stringify({ d: r.duplicateDecisions, e: r.entryConflicts, f: r.decidingFactors });
    const identical = decisionsOf(again) === decisionsOf(final.resolver);
    if (!identical) problems.push("keputusan resolver tidak deterministik antara dua run");

    if (relink && final.col.conflictTotal > 0) {
      problems.push(
        `konflik COL tersisa ${final.col.conflictTotal} setelah relink nama-dulu (target 0)`,
      );
    }
    if (final.resolver.duplicateDecisions.length !== final.resolver.duplicateIdsTotal) {
      problems.push(
        `keputusan duplikat tercatat ${final.resolver.duplicateDecisions.length} dari ` +
          `${final.resolver.duplicateIdsTotal} Model ID duplikat`,
      );
    }
    if (final.resolver.duplicateIdsTotal !== final.coverage.duplicateIdsTotal) {
      problems.push(
        `jumlah duplikat resolver ${final.resolver.duplicateIdsTotal} != coverage ` +
          `${final.coverage.duplicateIdsTotal}`,
      );
    }
    const conflictNames = new Set(final.resolver.entryConflicts.map((d) => d.name.toLowerCase()));
    for (const expected of EXPECTED_ENTRY_CONFLICTS) {
      if (!conflictNames.has(expected)) {
        problems.push(
          `bentrok nama yang dikenal tidak ditemukan: ${expected} ` +
            "(arsip belum ter-scan atau data berubah; periksa scan gta3/gta_int/player)",
        );
      }
    }
    // Losers must still exist: duplicate rows in coverage must cover
    // every winner + loser in the decisions.
    const decisionRows = final.resolver.duplicateDecisions.reduce(
      (sum, d) => sum + 1 + d.losers.length,
      0,
    );
    if (decisionRows !== final.coverage.duplicateRows) {
      problems.push(
        `baris duplikat dalam keputusan ${decisionRows} != coverage ${final.coverage.duplicateRows} ` +
          "(definisi kalah harus tetap tersimpan)",
      );
    }

    const full = {
      generatedAt: new Date().toISOString(),
      flags: {
        reportOnly: flags["report-only"],
        skipRelink: flags["skip-relink"],
        gtaDat: flags["gta-dat"],
      },
      ideDiscovery,
      before,
      relink,
      after,
      determinism: {
        identical,
        duplicateDecisions: final.resolver.duplicateDecisions.length,
        entryConflicts: final.resolver.entryConflicts.length,
      },
      problems,
      errorCount: problems.length,
    };

    const jsonPath = writeJson(resolve(VALIDATION_DIR, "resolver.json"), full);
    const mdPath = resolve(REPO_ROOT, "RESOLVER_REPORT.md");
    writeFileSync(mdPath, buildMarkdown(full));

    console.log(
      JSON.stringify(
        {
          definitions: final.coverage.definitions,
          duplicateIds: final.resolver.duplicateIdsTotal,
          decidingFactors: final.resolver.decidingFactors,
          entryConflicts: final.resolver.entryConflictTotal,
          colResolvedBefore: before.col.colResolved,
          colResolvedAfter: after?.col.colResolved ?? null,
          colConflictsBefore: before.col.conflictTotal,
          colConflictsAfter: after?.col.conflictTotal ?? null,
          headerMismatch: final.resolver.colLive.headerMismatch,
          idPointsElsewhere: final.resolver.colLive.idPointsElsewhere,
          coverageBefore: before.coverage,
          coverageAfter: after?.coverage ?? null,
          determinismIdentical: identical,
          problems,
          json: jsonPath,
          markdown: mdPath,
        },
        null,
        2,
      ),
    );
    return problems.length > 0 ? 1 : 0;
  } finally {
    cdp.close();
  }
});
