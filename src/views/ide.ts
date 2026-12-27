// Phase 5: IDE Catalog view — discovery from gta.dat, batch import with
// per-file progress/cancel, and coverage of the Model ID catalogue.

import {
  assetOverview,
  cancelImport,
  exportResolverReport,
  ideCoverage,
  ideDiscover,
  ideLatestDiscovery,
  importIdeFile,
  resolverDecisions,
} from "../lib/api";
import type { ViewContext } from "../lib/context";
import { formatBytes, formatNumber, formatTimestamp, truncate } from "../lib/format";
import type {
  IdeCandidateFile,
  IdeCoverage,
  IdeDiscovery,
  IdeImportSummary,
  ResolverPage,
} from "../lib/types";
import { el, icon, replace } from "../ui/dom";
import { exportWithOverwriteDialog } from "../lib/export-file";
import { queueViewerEntry } from "../lib/pending-viewer";

interface ProgressRow {
  name: string;
  state: "running" | "ok" | "failed" | "cancelled";
  detail: string;
}

const CATEGORY_LABEL: Record<string, string> = {
  map: "map (gta.dat)",
  core: "core",
  gameplay: "gameplay",
  samp: "samp",
  unreferenced: "unreferenced",
};

function suggestPathFromImg(imgPath: string): string {
  const normalized = imgPath.replace(/\//g, "\\");
  const modelsIdx = normalized.toLowerCase().lastIndexOf("\\models\\");
  if (modelsIdx > 0) {
    return `${normalized.slice(0, modelsIdx)}\\data\\gta.dat`;
  }
  return "";
}

export function renderIdeCatalog(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Katalog IDE lengkap — discovery, impor batch, dan coverage Model ID");

  const state: {
    discovery: IdeDiscovery | null;
    coverage: IdeCoverage | null;
    resolver: ResolverPage | null;
    resolverOffset: number;
    resolverNote: string;
    selected: Set<string>;
    importing: boolean;
    cancelRequested: boolean;
    progress: ProgressRow[];
    lastRun: { files: number; ok: number; failed: number; models: number; dff: number; txd: number; col: number; invalid: number } | null;
  } = {
    discovery: null,
    coverage: null,
    resolver: null,
    resolverOffset: 0,
    resolverNote: "",
    selected: new Set(),
    importing: false,
    cancelRequested: false,
    progress: [],
    lastRun: null,
  };

  // ------------------------------------------------------------------- DOM
  const pathInput = el("input", {
    class: "input mono",
    type: "text",
    placeholder: "D:\\GTA\\...\\data\\gta.dat",
    "aria-label": "Path gta.dat",
    spellcheck: "false",
    autocomplete: "off",
  });
  const discoverButton = el(
    "button",
    { class: "btn btn--accent", type: "button", onclick: () => void runDiscover() },
    icon("search", 14),
    el("span", { text: "Discover IDE" }),
  );
  const discoveryHost = el("div", { class: "ide-discovery" });
  const progressHost = el("div", { class: "ide-progress" });
  const coverageHost = el("div", { class: "ide-coverage" });

  const root = el(
    "div",
    { class: "view ide-view" },
    el(
      "section",
      { class: "panel" },
      el(
        "div",
        { class: "panel-head" },
        icon("database", 15),
        el("h2", { class: "panel-title", text: "IDE Discovery" }),
        el("span", { class: "panel-hint", text: "gta.dat → semua file IDE" }),
      ),
      el(
        "div",
        { class: "panel-body stack" },
        el(
          "div",
          { class: "form-row" },
          el("div", { class: "form-label", text: "Path file gta.dat (folder data instalasi GTA SA)" }),
          el("div", { class: "form-inline" }, pathInput, discoverButton),
        ),
        discoveryHost,
        progressHost,
      ),
    ),
    el(
      "section",
      { class: "panel" },
      el(
        "div",
        { class: "panel-head" },
        icon("layers", 15),
        el("h2", { class: "panel-title", text: "IDE Coverage" }),
        el("span", { class: "panel-hint", text: "Model ID vs arsip IMG terpindai" }),
      ),
      el("div", { class: "panel-body stack" }, coverageHost),
    ),
  );
  replace(container, root);

  // -------------------------------------------------------------- rendering
  function renderDiscovery(): void {
    const d = state.discovery;
    if (!d) {
      replace(
        discoveryHost,
        el("div", {
          class: "notice notice--info",
          text: "Belum ada hasil discovery. Masukkan path data/gta.dat lalu klik Discover IDE.",
        }),
      );
      return;
    }
    const rows = d.files.map((file) => fileRow(file));
    const missing = d.summary.declaredMissing;
    replace(
      discoveryHost,
      el(
        "div",
        { class: "kv" },
        el("dt", { text: "Install root" }),
        el("dd", { class: "mono", text: d.installRoot }),
        el("dt", { text: "Snapshot" }),
        el("dd", { text: `#${d.id} · ${formatTimestamp(d.createdAt)}` }),
        el("dt", { text: "Referensi gta.dat" }),
        el("dd", {
          text: `${formatNumber(d.totalRefs)} baris IDE · ${formatNumber(d.foundRefs)} ditemukan · ${formatNumber(d.missingRefs)} hilang`,
        }),
      ),
      missing.length > 0
        ? el(
            "div",
            { class: "notice notice--warning" },
            icon("alert", 16),
            el(
              "div",
              {},
              el("div", { class: "notice-title", text: "IDE direferensikan tapi tidak ada di disk" }),
              el("div", { class: "notice-text", text: missing.join(", ") }),
            ),
          )
        : null,
      el("div", { class: "form-label", text: `Kandidat file IDE (${formatNumber(d.files.length)})` }),
      el("div", { class: "model-list model-list--tall ide-file-list" }, ...rows),
      renderImportBar(),
    );
  }

  function fileRow(file: IdeCandidateFile): HTMLElement {
    const checkbox = el("input", {
      type: "checkbox",
      checked: state.selected.has(file.path),
      disabled: !file.exists || state.importing,
      "aria-label": `Pilih ${file.relativePath}`,
    });
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) state.selected.add(file.path);
      else state.selected.delete(file.path);
      renderDiscovery();
    });
    const status = !file.exists
      ? el("span", { class: "cat-chip cat-chip--warn", text: "tidak ada" })
      : file.parseError
        ? el("span", { class: "cat-chip cat-chip--warn", text: `error: ${truncate(file.parseError, 40)}` })
        : file.imported
          ? el("span", {
              class: "cat-chip",
              text: `diimpor ${formatNumber(file.importedRows)} · ${formatTimestamp(file.lastImportedAt ?? "")}`,
            })
          : el("span", { class: "cat-chip cat-chip--warn", text: "belum diimpor" });
    return el(
      "label",
      { class: "model-row ide-file-row" },
      checkbox,
      el("span", { class: "cat-chip", text: CATEGORY_LABEL[file.category] ?? file.category }),
      el(
        "span",
        { class: "model-row-main" },
        el("span", { class: "model-row-name", text: file.relativePath }),
        el(
          "span",
          { class: "model-row-sub" },
          el("span", { text: `${formatNumber(file.modelDefs)} model` }),
          file.lineErrors > 0 ? el("span", { text: `${file.lineErrors} baris invalid` }) : null,
          file.duplicateRows > 0 ? el("span", { text: `${file.duplicateRows} duplikat internal` }) : null,
          el("span", { text: formatBytes(file.sizeBytes) }),
          el("span", { text: `via ${file.declaredBy}` }),
        ),
      ),
      status,
    );
  }

  function renderImportBar(): HTMLElement {
    const d = state.discovery;
    if (!d) return el("div", {});
    const count = d.files.filter((f) => f.exists && state.selected.has(f.path)).length;
    return el(
      "div",
      { class: "ide-import-bar" },
      el("button", {
        class: "btn btn--compact",
        type: "button",
        disabled: state.importing,
        text: "Pilih semua map + core",
        onclick: () => {
          state.selected.clear();
          for (const f of d.files) {
            if (f.exists && (f.category === "map" || f.category === "core")) state.selected.add(f.path);
          }
          renderDiscovery();
        },
      }),
      el("button", {
        class: "btn btn--ghost btn--compact",
        type: "button",
        disabled: state.importing,
        text: "Pilih semua yang ada",
        onclick: () => {
          for (const f of d.files) if (f.exists) state.selected.add(f.path);
          renderDiscovery();
        },
      }),
      el("button", {
        class: "btn btn--ghost btn--compact",
        type: "button",
        disabled: state.importing,
        text: "Kosongkan",
        onclick: () => {
          state.selected.clear();
          renderDiscovery();
        },
      }),
      el("button", {
        class: "btn btn--accent btn--compact",
        type: "button",
        disabled: state.importing || count === 0,
        text: state.importing ? "Mengimpor…" : `Impor ${count} file IDE`,
        onclick: () => void runImport(),
      }),
      state.importing
        ? el("button", {
            class: "btn btn--danger btn--compact",
            type: "button",
            text: state.cancelRequested ? "Membatalkan…" : "Batalkan",
            disabled: state.cancelRequested,
            onclick: () => {
              state.cancelRequested = true;
              void cancelImport();
              renderProgress();
              renderDiscovery();
            },
          })
        : el("span", {
            class: "panel-hint",
            text: "Impor replace per file sumber; record sumber lain tidak tersentuh.",
          }),
    );
  }

  function renderProgress(): void {
    if (state.progress.length === 0 && !state.lastRun) {
      replace(progressHost);
      return;
    }
    const rows = state.progress.map((row) =>
      el(
        "div",
        { class: "ide-progress-row" },
        el("span", {
          class: row.state === "ok" ? "cat-chip" : "cat-chip cat-chip--warn",
          text: row.state === "ok" ? "ok" : row.state === "running" ? "…" : row.state,
        }),
        el("span", { class: "ide-progress-name", text: row.name }),
        el("span", { class: "ide-progress-detail", text: row.detail }),
      ),
    );
    const run = state.lastRun;
    replace(
      progressHost,
      run
        ? el("div", {
            class: "notice notice--info",
            text: `Selesai: ${run.ok}/${run.files} file berhasil, ${run.failed} gagal · ${formatNumber(run.models)} definisi · DFF ${formatNumber(run.dff)} · TXD ${formatNumber(run.txd)} · COL ${formatNumber(run.col)} · baris invalid ${formatNumber(run.invalid)}`,
          })
        : null,
      el("div", { class: "ide-progress-list" }, ...rows),
    );
  }

  function statCard(label: string, value: string, hint: string, accent = false): HTMLElement {
    return el(
      "div",
      { class: "card" },
      el("div", { class: "card-label", text: label }),
      el("div", { class: accent ? "card-value card-value--accent" : "card-value", text: value }),
      el("div", { class: "card-hint", text: hint }),
    );
  }

  const RESOLVER_PAGE_SIZE = 10;

  async function loadResolverPage(offset: number): Promise<void> {
    try {
      state.resolver = await resolverDecisions(RESOLVER_PAGE_SIZE, offset);
      state.resolverOffset = state.resolver.offset;
    } catch {
      state.resolver = null;
    }
    renderCoverage();
  }

  function renderResolverBlock(duplicateTotal: number): HTMLElement | null {
    const page = state.resolver;
    if (duplicateTotal === 0 && (!page || page.entryConflictTotal === 0)) return null;
    const children: (HTMLElement | null)[] = [
      el("div", {
        class: "form-label",
        text: `Resolver P6-3 — duplikat Model ID (${formatNumber(duplicateTotal)}), definisi kalah tetap tersimpan`,
      }),
    ];
    if (!page) {
      children.push(
        el("div", { class: "notice notice--info", text: "Keputusan resolver belum dimuat." }),
      );
      return el("div", {}, ...children.filter(Boolean));
    }
    children.push(el("div", { class: "notice-text", text: page.evidence.note }));
    const rows = page.items.flatMap((decision) => {
      const all = [
        { def: decision.chosen, chosen: true },
        ...decision.losers.map((def) => ({ def, chosen: false })),
      ];
      return all.map(({ def, chosen }, idx) =>
        el(
          "tr",
          {},
          el("td", { class: "mono", text: idx === 0 ? `#${decision.modelId}` : "" }),
          el("td", {}, el("span", {
            class: chosen ? "cat-chip" : "cat-chip cat-chip--warn",
            text: chosen ? "terpilih" : "kalah (tetap ada)",
          })),
          el("td", { class: "cell-name", text: `${def.fileName}:${def.lineNo}` }),
          el("td", { class: "mono", text: def.section }),
          el("td", { text: def.modelName }),
          el("td", { text: def.txdName }),
          el("td", { class: "mono", text: def.category }),
          el("td", {
            class: "mono",
            text: def.relationsStale ? `${def.completeness}/3 (basi)` : `${def.completeness}/3`,
            title: def.relationsStale
              ? "Relasi frozen kategori ini basi (stale): belum diimpor ulang sejak scan IMG terakhir"
              : "",
          }),
          el("td", { text: idx === 0 ? `${decision.decidingFactor} — ${decision.reason}` : "" }),
        ),
      );
    });
    children.push(
      el(
        "div",
        { class: "table-wrap table-wrap--short" },
        el(
          "table",
          { class: "data-table" },
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", { text: "Model ID" }),
              el("th", { text: "Keputusan" }),
              el("th", { text: "File:baris" }),
              el("th", { text: "Section" }),
              el("th", { text: "Nama" }),
              el("th", { text: "TXD" }),
              el("th", { text: "Kategori" }),
              el("th", { text: "Relasi" }),
              el("th", { text: "Alasan (faktor penentu)" }),
            ),
          ),
          el("tbody", {}, ...rows),
        ),
      ),
    );
    const from = page.total === 0 ? 0 : page.offset + 1;
    const to = Math.min(page.offset + page.items.length, page.total);
    children.push(
      el(
        "div",
        { class: "form-actions" },
        el("button", {
          class: "btn btn--ghost btn--compact",
          type: "button",
          disabled: page.offset === 0,
          text: "← Sebelumnya",
          onclick: () => void loadResolverPage(Math.max(0, page.offset - RESOLVER_PAGE_SIZE)),
        }),
        el("span", {
          class: "panel-hint",
          text: `${formatNumber(from)}–${formatNumber(to)} dari ${formatNumber(page.total)} Model ID duplikat`,
        }),
        el("button", {
          class: "btn btn--ghost btn--compact",
          type: "button",
          disabled: to >= page.total,
          text: "Berikutnya →",
          onclick: () => void loadResolverPage(page.offset + RESOLVER_PAGE_SIZE),
        }),
        el("button", {
          class: "btn btn--compact",
          type: "button",
          text: "Ekspor semua keputusan (JSON)",
          onclick: () => {
            void (async () => {
              try {
                const path = await exportWithOverwriteDialog("resolver-report.json",
                  (name, ow, sz, ms) => exportResolverReport(name, ow, sz, ms));
                state.resolverNote = path === null
                  ? "Ekspor dibatalkan, file lama tidak diubah."
                  : `Laporan resolver lengkap ditulis ke ${path}`;
              } catch (error) {
                state.resolverNote = `Ekspor gagal: ${error instanceof Error ? error.message : String(error)}`;
              }
              renderCoverage();
            })();
          },
        }),
      ),
    );
    if (state.resolverNote) {
      children.push(el("div", { class: "notice-text", text: state.resolverNote }));
    }
    if (page.entryConflictTotal > 0) {
      children.push(
        el("div", {
          class: "form-label",
          text: `Bentrok nama entry antar-arsip (${formatNumber(page.entryConflictTotal)})`,
        }),
        el(
          "div",
          { class: "table-wrap table-wrap--short" },
          el(
            "table",
            { class: "data-table" },
            el(
              "thead",
              {},
              el(
                "tr",
                {},
                el("th", { text: "Entry" }),
                el("th", { text: "Pemenang" }),
                el("th", { text: "Kandidat lain" }),
                el("th", { text: "Alasan" }),
              ),
            ),
            el(
              "tbody",
              {},
              ...page.entryConflicts.map((conflict) =>
                el(
                  "tr",
                  {},
                  el("td", { class: "mono", text: conflict.name }),
                  el("td", { text: conflict.chosen.archiveLabel }),
                  el("td", {
                    text: conflict.losers.map((l) => l.archiveLabel).join(", ") || "—",
                  }),
                  el("td", { text: `${conflict.decidingFactor} — ${conflict.reason}` }),
                ),
              ),
            ),
          ),
        ),
      );
    }
    return el("div", {}, ...children.filter(Boolean));
  }

  function renderCoverage(): void {
    const c = state.coverage;
    if (!c) {
      replace(coverageHost, el("div", { class: "notice notice--info", text: "Coverage belum dimuat." }));
      return;
    }
    if (c.sources.length === 0) {
      replace(
        coverageHost,
        el("div", {
          class: "notice notice--info",
          text: "Belum ada file IDE diimpor ke database. Jalankan discovery lalu impor.",
        }),
      );
      return;
    }
    const cards = el(
      "div",
      { class: "grid-cards" },
      statCard("Sumber IDE", formatNumber(c.sources.length), "file di database"),
      statCard("Definisi", formatNumber(c.definitions), "baris model IDE"),
      statCard(
        "Model ID unik",
        formatNumber(c.uniqueModelIds),
        c.idMin !== null && c.idMax !== null ? `rentang ${formatNumber(c.idMin)}–${formatNumber(c.idMax)}` : "—",
        true,
      ),
      statCard(
        "Duplikat Model ID",
        formatNumber(c.duplicateIdsTotal),
        `${formatNumber(c.duplicateRows)} baris terlibat`,
      ),
      statCard(
        "DFF ter-resolve",
        `${formatNumber(c.dffResolved)} / ${formatNumber(c.definitions)}`,
        `missing DFF ${formatNumber(c.missingDffCount)}`,
      ),
      statCard(
        "TXD ter-resolve",
        `${formatNumber(c.txdResolved)} / ${formatNumber(c.definitions)}`,
        `missing TXD ${formatNumber(c.missingTxdCount)}`,
      ),
      statCard("COL ter-resolve", formatNumber(c.colResolved), `missing COL ${formatNumber(c.missingColCount)}`),
      statCard(
        "Coverage DFF",
        `${c.coveragePct.toFixed(1)} %`,
        `${formatNumber(c.dffWithIde)} / ${formatNumber(c.dffTotal)} DFF punya Model ID`,
        true,
      ),
      statCard("DFF tanpa IDE", formatNumber(c.unresolvedDffCount), "tidak diberi Model ID"),
    );

    const dupBlock = renderResolverBlock(c.duplicateIdsTotal);

    const missingBlock =
      c.missingDffSample.length > 0
        ? el(
            "div",
            {},
            el("div", {
              class: "form-label",
              text: `Missing DFF (${formatNumber(c.missingDffCount)} definisi, sample ${c.missingDffSample.length})`,
            }),
            el(
              "div",
              { class: "table-wrap table-wrap--short" },
              el(
                "table",
                { class: "data-table" },
                el(
                  "thead",
                  {},
                  el(
                    "tr",
                    {},
                    el("th", { text: "Model ID" }),
                    el("th", { text: "Model" }),
                    el("th", { text: "TXD" }),
                    el("th", { text: "IDE file" }),
                  ),
                ),
                el(
                  "tbody",
                  {},
                  ...c.missingDffSample.slice(0, 40).map((m) =>
                    el(
                      "tr",
                      {},
                      el("td", { class: "mono", text: `#${m.modelId}` }),
                      el("td", { text: m.modelName }),
                      el("td", { text: m.txdName }),
                      el("td", { class: "cell-name", text: m.file }),
                    ),
                  ),
                ),
              ),
            ),
          )
        : null;

    const unresolvedBlock =
      c.unresolvedDffSample.length > 0
        ? el(
            "div",
            {},
            el("div", {
              class: "form-label",
              text: `DFF tanpa definisi IDE (${formatNumber(c.unresolvedDffCount)}, sample ${c.unresolvedDffSample.length})`,
            }),
            el(
              "div",
              { class: "ide-chip-list" },
              ...c.unresolvedDffSample.slice(0, 60).map((name) =>
                el("button", {
                  class: "cat-chip",
                  type: "button",
                  title: `Buka ${name} di 3D Viewer (DFF ada, definisi IDE tidak ada)`,
                  text: name,
                  onclick: () => {
                    queueViewerEntry(name);
                    ctx.navigate("viewer");
                  },
                }),
              ),
            ),
          )
        : null;

    const sourceRows = c.sources
      .slice()
      .sort((a, b) => b.modelRows - a.modelRows)
      .map((s) =>
        el(
          "tr",
          {},
          el("td", { class: "cell-name", text: truncate(s.label, 30) }),
          el("td", { class: "mono", text: formatNumber(s.modelRows) }),
          el("td", {
            class: "mono",
            text: `${formatNumber(s.dffResolved)} / ${formatNumber(s.txdResolved)} / ${formatNumber(s.colResolved)}`,
          }),
          el("td", { class: "mono", text: formatTimestamp(s.lastScanAt ?? "") }),
          el("td", {}, el("span", { class: s.lastStatus === "completed" ? "cat-chip" : "cat-chip cat-chip--warn", text: s.lastStatus ?? "belum" })),
        ),
      );

    replace(
      coverageHost,
      cards,
      dupBlock,
      missingBlock,
      unresolvedBlock,
      el("div", { class: "form-label", text: `Sumber IDE (${formatNumber(c.sources.length)})` }),
      el(
        "div",
        { class: "table-wrap table-wrap--short" },
        el(
          "table",
          { class: "data-table" },
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", { text: "File" }),
              el("th", { text: "Baris" }),
              el("th", { text: "DFF/TXD/COL" }),
              el("th", { text: "Import terakhir" }),
              el("th", { text: "Status" }),
            ),
          ),
          el("tbody", {}, ...sourceRows),
        ),
      ),
    );
  }


  // ----------------------------------------------------------------- actions
  function defaultSelection(d: IdeDiscovery): Set<string> {
    const set = new Set<string>();
    for (const f of d.files) {
      if (f.exists && (f.category === "map" || f.category === "core")) set.add(f.path);
    }
    return set;
  }

  async function refreshData(discoverAgain: boolean): Promise<void> {
    try {
      state.coverage = await ideCoverage();
    } catch {
      // coverage stays at the previous value
    }
    try {
      state.resolver = await resolverDecisions(RESOLVER_PAGE_SIZE, state.resolverOffset);
    } catch {
      // resolver block stays at the previous value
    }
    if (discoverAgain && pathInput.value.trim()) {
      try {
        state.discovery = await ideDiscover(pathInput.value.trim());
        state.selected = defaultSelection(state.discovery);
      } catch {
        // keep previous discovery on refresh failure
      }
    } else if (!state.discovery) {
      try {
        state.discovery = await ideLatestDiscovery();
        if (state.discovery) state.selected = defaultSelection(state.discovery);
      } catch {
        // ignore
      }
    }
    renderDiscovery();
    renderProgress();
    renderCoverage();
  }

  async function runDiscover(): Promise<void> {
    const path = pathInput.value.trim();
    if (!path) {
      replace(discoveryHost, el("div", { class: "notice notice--danger", text: "Isi path gta.dat terlebih dahulu." }));
      return;
    }
    discoverButton.disabled = true;
    try {
      state.discovery = await ideDiscover(path);
      state.selected = defaultSelection(state.discovery);
      renderDiscovery();
    } catch (error) {
      state.discovery = null;
      replace(
        discoveryHost,
        el(
          "div",
          { class: "notice notice--danger" },
          icon("alert", 16),
          el("div", {}, el("div", { class: "notice-title", text: "Discovery gagal" }), el("div", { class: "notice-text", text: error instanceof Error ? error.message : String(error) })),
        ),
      );
    } finally {
      discoverButton.disabled = false;
    }
    await refreshData(false);
  }

  async function runImport(): Promise<void> {
    const d = state.discovery;
    if (!d || state.importing) return;
    const targets = d.files.filter((f) => f.exists && state.selected.has(f.path));
    if (targets.length === 0) return;
    state.importing = true;
    state.cancelRequested = false;
    state.progress = [];
    state.lastRun = null;
    renderDiscovery();
    const totals = { files: targets.length, ok: 0, failed: 0, models: 0, dff: 0, txd: 0, col: 0, invalid: 0 };
    for (const file of targets) {
      if (state.cancelRequested) break;
      const row: ProgressRow = { name: truncate(file.relativePath, 46), state: "running", detail: "mengimpor…" };
      state.progress.push(row);
      renderProgress();
      try {
        const res: IdeImportSummary = await importIdeFile(file.path);
        if (res.status === "cancelled") {
          row.state = "cancelled";
          row.detail = "dibatalkan";
          totals.failed += 1;
          break;
        }
        if (res.status !== "completed") {
          row.state = "failed";
          row.detail = `status ${res.status}`;
          totals.failed += 1;
        } else {
          row.state = "ok";
          row.detail = `${formatNumber(res.modelsImported)} model · DFF ${formatNumber(res.dffLinked)} · TXD ${formatNumber(res.txdLinked)} · COL ${formatNumber(res.colLinked)} (header-saja ${formatNumber(res.colHeaderOnly)}, malformed ${formatNumber(res.colMalformed)}) · invalid ${formatNumber(res.invalidLines)} · ${res.durationMs} ms`;
          totals.ok += 1;
          totals.models += res.modelsImported;
          totals.dff += res.dffLinked;
          totals.txd += res.txdLinked;
          totals.col += res.colLinked;
          totals.invalid += res.invalidLines;
        }
      } catch (error) {
        row.state = "failed";
        row.detail = error instanceof Error ? error.message : String(error);
        totals.failed += 1;
      }
      renderProgress();
    }
    state.importing = false;
    state.lastRun = totals;
    await refreshData(true);
    renderProgress();
  }

  async function init(): Promise<void> {
    try {
      state.discovery = await ideLatestDiscovery();
      if (state.discovery) {
        state.selected = defaultSelection(state.discovery);
        pathInput.value = state.discovery.gtaDat;
      } else {
        const overview = await assetOverview();
        const imgSource = overview.sources.find((s) => s.kind === "img");
        if (imgSource) pathInput.value = suggestPathFromImg(imgSource.path);
      }
    } catch {
      // optional initial info
    }
    await refreshData(false);
  }

  void ctx;
  void init();
}
