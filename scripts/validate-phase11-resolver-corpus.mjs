// P11-6/P11-7 resolver diagnostic + corpus validation — Windows (CDP 9222).
// Read-only: corpus_report + corpus_benchmark + model_diagnostic sampel
// nyata, dan konsistensi pemenang diagnostic vs model_details (winner
// tidak berubah). Tidak membuat/menghapus scene, tidak mengubah data.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, parseFlags, runMain, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const SAMPLES = ["bistrobar.dff", "a51_radar_scan.dff", "bar_gatebar01.dff", "coach.dff"];

const USAGE = `validate-phase11-resolver-corpus.mjs — validasi P11-6/P11-7 (CDP)
Usage: npm run validate:phase11-resolver-corpus [-- flags]
Flags:
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
Read-only: tidak ada scene/data yang diubah.
Hasil: validation/phase11-resolver-corpus-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase11-resolver-corpus", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: corpus_report agregat index nyata, corpus_benchmark 100/500/1000, model_diagnostic ${SAMPLES.join(", ")}, pemenang diagnostic == model_details, screenshot.`);
  process.exit(0);
}

await runMain("validate-phase11-resolver-corpus", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let screenshot = null;

  const corpus = await cdp.invoke("corpus_report").catch((e) => {
    throw new PrereqError(`corpus_report gagal (build belum memuat P11-6/P11-7?): ${e.message ?? e}`);
  });
  checks.corpusDefinitions = corpus.definitions > 0;
  checks.corpusEntries = corpus.entriesTotal > 0;
  checks.corpusColClasses =
    corpus.colBodyValid + corpus.colHeaderOnly + corpus.colMalformed +
      corpus.colUnsupported === corpus.colIndexModels;
  checks.previewFailuresNull = corpus.previewFailures === null;
  notes.push(
    `corpus: definisi=${corpus.definitions} unik=${corpus.uniqueModelIds} duplikatId=${corpus.duplicateModelIds} ` +
    `entry=${corpus.entriesTotal} konflikNama=${corpus.entryConflictNames} boundsInvalid=${corpus.entriesInvalidBounds}`,
  );
  notes.push(
    `COL index=${corpus.colIndexModels} bodyValid=${corpus.colBodyValid} headerOnly=${corpus.colHeaderOnly} ` +
    `malformed=${corpus.colMalformed} unsupported=${corpus.colUnsupported}`,
  );
  notes.push(
    `hilang DFF=${corpus.missingDff} TXD=${corpus.missingTxd} COL=${corpus.missingCol} lengkap=${corpus.definitionsComplete} ` +
    `konversiGagal=${corpus.conversionFailures} waktu=${corpus.processingMs}ms batch=${corpus.batchSize}`,
  );

  const bench = await cdp.invoke("corpus_benchmark");
  checks.benchmarkRows = Array.isArray(bench) && bench.length === 3 &&
    bench.every((r) => r.decisionsPerSecond > 0);
  for (const r of bench ?? []) {
    notes.push(`benchmark sintetis ${r.assets} aset: ${r.decisionMs.toFixed(2)}ms, ${Math.round(r.decisionsPerSecond)} keputusan/detik`);
  }

  for (const entry of SAMPLES) {
    const diag = await cdp.invoke("model_diagnostic", { entryName: entry });
    const details = await cdp.invoke("model_details", { entryName: entry });
    const key = entry.replace(/[^a-z0-9]/gi, "_");
    checks[`diag_${key}`] = Boolean(diag) && Array.isArray(diag.missing) &&
      Array.isArray(diag.conflicts) && Array.isArray(diag.unsupported);
    // Winner unchanged: diagnostic DFF/TXD archive == model_details.
    checks[`winner_${key}`] =
      (diag.dff?.chosen.archiveLabel ?? null) === (details.dffArchiveLabel ?? null) &&
      (diag.txd?.chosen.archiveLabel ?? null) === (details.txdArchiveLabel ?? null) &&
      (diag.txdResolution ?? null) === (details.txdResolution ?? null);
    notes.push(
      `${entry}: ide=${diag.ide ? `${diag.ide.chosen.modelName}#${diag.ide.chosen.modelId} faktor=${diag.ide.decidingFactor} kalah=${diag.ide.losers.length}` : "tidak ada"} ` +
      `dff=${diag.dff?.chosen.archiveLabel ?? "-"} txd=${diag.txd?.chosen.archiveLabel ?? "-"}(${diag.txdResolution ?? "-"}) col=${diag.col?.status ?? "-"} ` +
      `hilang=${diag.missing.length} konflik=${diag.conflicts.length} unsupported=${diag.unsupported.length}`,
    );
  }

  screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "phase11-resolver-corpus.png"));
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  for (const note of notes) console.log(`catatan: ${note}`);
  const report = { checks, notes, failures: failures.length, screenshot, corpus, bench };
  const json = resolve(VALIDATION_DIR, "phase11-resolver-corpus-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
