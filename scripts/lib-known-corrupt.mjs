// P7-6 (audit risiko 11) — known-corrupt COLL identity for
// validate-coll-col4.mjs, as pure logic so it is regression-testable.
//
// The documented corruption lives in exactly one proven file: Bent's
// models/coll/peds.col as validated 2026-12-27 (COLL_COL4_RESEARCH.md
// §6, COLL_COL4_VALIDATION_REPORT.md): 21.477 byte, 30 entry COLL,
// 6 known-corrupt (cop/playert/mwat + missing-byte male01/fatmale02/
// b_wom1), 3 resync. Classification therefore requires the exact source
// `models/coll/peds.col` — a copy under another name, inside an IMG, or
// an extra same-pattern entry must NOT pass silently: it classifies as
// malformed, and knownCorruptProblems() additionally asserts the file
// identity and the exact known-corrupt population, so duplicates or a
// different peds.col fail loudly instead of being absorbed.

/**
 * Entry korup asli peds.col yang terdokumentasi (COLL_COL4_RESEARCH.md
 * §6): pola masalahnya harus cocok, bukan sekadar namanya, supaya
 * kegagalan parser baru tidak tertutup klasifikasi ini.
 */
export const KNOWN_CORRUPT_PEDS = [
  { name: "cop", pattern: /array box COLL/, note: "box count 133 korup (0x85) + indeks face korup di file asli" },
  { name: "playert", pattern: /mereferensikan vertex/, note: "indeks face korup di file asli" },
  { name: "mwat", pattern: /mereferensikan vertex/, note: "indeks face + material korup di file asli" },
  // Entry missing-byte: nama terbaca bergeser dan bisa berimbuhan byte
  // sampah sesudah prefix terdokumentasi (korpus Bent 27 Des 2026:
  // 'fatmale02\x02xÿÿÿÿ\x80\x070' bounding non-finite), jadi cocokkan
  // prefix nama + sumber peds.col persis + pola masalah bounding. Entry
  // sehat tidak pernah kena: tilingOk dikembalikan "ok" sebelum
  // klasifikasi ini. Jumlah per identitas ditegaskan terpisah di
  // knownCorruptProblems, jadi entry ekstra berprefix sama tetap gagal.
  { name: "male01", namePrefix: true, pattern: /bounding COLL non-finite|section unknown COLL|tiling|melewati akhir entry/, note: "header kehilangan satu byte di file asli" },
  { name: "fatmale02", namePrefix: true, pattern: /bounding COLL non-finite|section unknown COLL|tiling|melewati akhir entry/, note: "header kehilangan satu byte di file asli" },
  { name: "b_wom1", namePrefix: true, pattern: /bounding COLL non-finite|section unknown COLL|tiling|melewati akhir entry/, note: "header kehilangan satu byte di file asli" },
];

/** Identitas peds.col yang terbukti (run Bent 2026-12-27, exit 0). */
export const EXPECTED_PEDS_COL = {
  source: "models/coll/peds.col",
  fileBytes: 21477,
  entries: 30,
  knownCorrupt: 6,
};

function isExpectedPedsSource(source) {
  return String(source ?? "").toLowerCase() === EXPECTED_PEDS_COL.source;
}

/** Classify one COLL row: ok / known-corrupt (exact source+identity+pattern) / malformed. */
export function classifyCollEntry(row) {
  if (row.tilingOk) return { classification: "ok", classificationNote: "" };
  const known = KNOWN_CORRUPT_PEDS.find(
    (k) =>
      (k.namePrefix ? row.name.startsWith(k.name) : row.name === k.name) &&
      isExpectedPedsSource(row.source) &&
      row.problems.some((msg) => k.pattern.test(msg)),
  );
  if (known) return { classification: "known-corrupt", classificationNote: known.note };
  return { classification: "malformed", classificationNote: "" };
}

/**
 * Assert the proven peds.col identity + known-corrupt population.
 * fileReports: [{file, fileBytes, entries}] for models/coll/*.col;
 * collEntries: classified COLL rows from every source.
 * Returns a list of problem strings (empty = identity as proven).
 */
export function knownCorruptProblems({ fileReports, collEntries }) {
  const problems = [];
  const pedsFiles = (fileReports ?? []).filter(
    (f) => String(f.file).toLowerCase().split("/").at(-1) === "peds.col",
  );
  if (pedsFiles.length !== 1) {
    problems.push(
      `identitas peds.col: diharapkan tepat 1 file ${EXPECTED_PEDS_COL.source}, ` +
        `ditemukan ${pedsFiles.length}` +
        (pedsFiles.length > 0 ? ` (${pedsFiles.map((f) => f.file).join(", ")})` : "") +
        "; known-corrupt tidak ditegaskan terhadap file lain",
    );
  } else {
    const [peds] = pedsFiles;
    if (!isExpectedPedsSource(peds.file)) {
      problems.push(
        `identitas peds.col: sumber ${peds.file} bukan ${EXPECTED_PEDS_COL.source} persis`,
      );
    }
    if (peds.fileBytes !== EXPECTED_PEDS_COL.fileBytes) {
      problems.push(
        `identitas peds.col: ukuran ${peds.fileBytes} byte, diharapkan ` +
          `${EXPECTED_PEDS_COL.fileBytes} byte (file terbukti 2026-12-27); ` +
          "file berbeda tidak diasumsikan korup-dikenal yang sama",
      );
    }
    if (peds.entries !== EXPECTED_PEDS_COL.entries) {
      problems.push(
        `identitas peds.col: ${peds.entries} entry, diharapkan ${EXPECTED_PEDS_COL.entries} entry COLL`,
      );
    }
  }

  const known = (collEntries ?? []).filter((e) => e.classification === "known-corrupt");
  if (known.length !== EXPECTED_PEDS_COL.knownCorrupt) {
    problems.push(
      `populasi known-corrupt: ${known.length} entry, diharapkan tepat ` +
        `${EXPECTED_PEDS_COL.knownCorrupt} (${KNOWN_CORRUPT_PEDS.map((k) => k.name).join(", ")})`,
    );
  }
  for (const spec of KNOWN_CORRUPT_PEDS) {
    const matches = known.filter((e) =>
      spec.namePrefix ? e.name.startsWith(spec.name) : e.name === spec.name,
    );
    if (matches.length !== 1) {
      problems.push(
        `identitas known-corrupt '${spec.name}': ditemukan ${matches.length} entry, diharapkan tepat 1`,
      );
    }
  }
  for (const entry of known) {
    if (!isExpectedPedsSource(entry.source)) {
      problems.push(
        `known-corrupt '${entry.name}' berasal dari ${entry.source}, bukan ${EXPECTED_PEDS_COL.source} persis`,
      );
    }
  }
  return problems;
}
